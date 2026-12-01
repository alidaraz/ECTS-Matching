import type { EvaluationReport, EvaluationWizardConfig } from '../types/evaluation';
import { getJurisdictionByName } from '../data/jurisdictions';
import { recalculateEvaluation } from './evaluationMath';

export const EVALUATION_EXTRACTION_CACHE_KEY = 'zynome_extracted_eval_cache_v1';
const MAX_CACHED_TRANSCRIPTS = 10;

interface CachedExtractionEntry {
  fingerprint: string;
  cachedAt: string;
  report: EvaluationReport;
}

/**
 * Builds a deterministic fingerprint from uploaded transcript / semester DMC file names and sizes
 * so re-running or switching target countries reuses the extracted course list with 0 API calls.
 */
export function buildTranscriptFilesFingerprint(
  files: Array<{ name: string; sizeBytes?: number; size?: number }>,
): string {
  if (!Array.isArray(files) || files.length === 0) return '';
  return files
    .map((f) => {
      const cleanName = String(f.name || '').trim().toLowerCase();
      const size = Number(f.sizeBytes ?? f.size ?? 0);
      return `${cleanName}::${Number.isFinite(size) ? size : 0}`;
    })
    .sort()
    .join('|');
}

function readCacheStore(
  storage?: Pick<Storage, 'getItem'> | null,
): Record<string, CachedExtractionEntry> {
  const targetStorage =
    storage ?? (typeof window !== 'undefined' ? window.localStorage : null);
  if (!targetStorage) return {};
  try {
    const raw = targetStorage.getItem(EVALUATION_EXTRACTION_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, CachedExtractionEntry>;
    }
  } catch {
    // Ignore corrupted cache safely
  }
  return {};
}

export function getCachedExtractedEvaluation(
  fingerprint: string,
  storage?: Pick<Storage, 'getItem'> | null,
): EvaluationReport | null {
  if (!fingerprint) return null;
  const store = readCacheStore(storage);
  const entry = store[fingerprint];
  if (!entry || !entry.report || !Array.isArray(entry.report.courses) || entry.report.courses.length === 0) {
    return null;
  }
  return entry.report;
}

export function saveExtractedEvaluationToCache(
  fingerprint: string,
  report: EvaluationReport,
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null,
): void {
  if (!fingerprint || !report || !Array.isArray(report.courses) || report.courses.length === 0) {
    return;
  }
  const targetStorage =
    storage ?? (typeof window !== 'undefined' ? window.localStorage : null);
  if (!targetStorage) return;

  try {
    const store = readCacheStore(targetStorage);
    store[fingerprint] = {
      fingerprint,
      cachedAt: new Date().toISOString(),
      report: {
        ...report,
        // Strip heavy shortlist/audit overrides so cached base transcript stays lightweight
        eligibilityAudit: undefined,
      },
    };

    // Prune oldest entries if exceeding cap
    const keys = Object.keys(store);
    if (keys.length > MAX_CACHED_TRANSCRIPTS) {
      keys
        .sort((a, b) =>
          String(store[a].cachedAt || '').localeCompare(String(store[b].cachedAt || '')),
        )
        .slice(0, keys.length - MAX_CACHED_TRANSCRIPTS)
        .forEach((oldestKey) => {
          delete store[oldestKey];
        });
    }

    targetStorage.setItem(EVALUATION_EXTRACTION_CACHE_KEY, JSON.stringify(store));
  } catch {
    // Ignore localStorage quota exceeded cleanly
  }
}

function formatRetargetedLocalDegreeTitle(
  targetCountry: string,
  credentialLevel: EvaluationWizardConfig['credentialLevel'],
  programTitle: string,
): string {
  const cleanProgram = programTitle.trim();
  if (credentialLevel === 'secondary') {
    return `${targetCountry} Secondary Education Equivalency`;
  }
  if (credentialLevel === 'master') {
    return `${targetCountry} Master's Degree Equivalency (${cleanProgram || 'M.Sc.'})`;
  }
  if (credentialLevel === 'phd') {
    return `${targetCountry} Doctoral Degree (Ph.D.) Equivalency`;
  }
  const hasBSc = /\b(b\.?\s*sc\.?|science|computer|engineering|math|physics|biology|chemistry|data)/i.test(
    cleanProgram,
  );
  const shortLabel = hasBSc ? 'Bachelor of Science (B.Sc.)' : 'Bachelor Degree';
  return `${targetCountry} ${shortLabel} Equivalency`;
}

/**
 * Retargets a cached extracted transcript report to any target country, credential level,
 * duration, or service type and recalculates 100% locally in JavaScript (0 Gemini API calls):
 * GPA, 2-decimal proportional ECTS/US Credit scaling, repeated-course deduplication,
 * German Modified Bavarian dual grades, and CIP/SCED subject grouping.
 */
export function retargetCachedEvaluation(
  cached: EvaluationReport,
  config: EvaluationWizardConfig,
): EvaluationReport {
  const jurisdiction = getJurisdictionByName(config.targetCountry);
  const sameCountry =
    cached.targetCountry.trim().toLowerCase() === config.targetCountry.trim().toLowerCase();

  const updatedReport: EvaluationReport = {
    ...cached,
    id: `ZYN-${Date.now().toString(36).toUpperCase()}`,
    createdAt: new Date().toISOString(),
    serviceType: config.serviceType,
    targetCountry: config.targetCountry,
    credentialLevel: config.credentialLevel,
    durationYears: config.durationYears,
    hasManualEdits: false,
    gradingScaleSummary: {
      ...cached.gradingScaleSummary,
      targetScaleName: jurisdiction.gradingScale,
      conversionFormulaUsed:
        config.targetCountry.toLowerCase() === 'germany'
          ? 'Modified Bavarian Formula (1 + 3 * (Nmax - Nd) / (Nmax - Nmin))'
          : `Standard ${jurisdiction.name} (${jurisdiction.gradingScale}) Conversion`,
    },
    qualificationFramework: {
      ...cached.qualificationFramework,
      localDegreeTitle: sameCountry
        ? cached.qualificationFramework.localDegreeTitle
        : formatRetargetedLocalDegreeTitle(
            jurisdiction.name,
            config.credentialLevel,
            cached.programTitle,
          ),
      nqfMapping: jurisdiction.frameworkName,
      equivalencyStatement: sameCountry
        ? cached.qualificationFramework.equivalencyStatement
        : `${cached.programTitle} (${cached.institutionCountry}) evaluated against ${jurisdiction.name} ${jurisdiction.frameworkName} benchmarks (${jurisdiction.creditUnit}).`,
    },
    eligibilityAudit: sameCountry ? cached.eligibilityAudit : undefined,
  };

  return recalculateEvaluation(updatedReport, { scaleToBenchmark: true });
}
