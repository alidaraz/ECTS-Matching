import type { EvaluationReport, ProfileSettings } from '../types/evaluation';

const EVALUATIONS_STORAGE_KEY = 'indima_open_evaluations_v1';
const PROFILE_STORAGE_KEY = 'indima_open_profile_v1';

export const DEFAULT_PROFILE: ProfileSettings = {
  organizationName: 'Zynome Scholar',
  counselorName: 'Ali Daraz',
  counselorTitle: 'Founder & Lead Academic Advisor, Zynome Scholar',
  customFooterText: 'Credential Intelligence · By Zynome Core',
  logoMonogram: 'ZS',
};

function hasLegacyBranding(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  return /indima|elena\s+rostova/i.test(value);
}

/**
 * Overrides any cached legacy INDIMA / Dr. Elena Rostova branding strings
 * with the hardcoded Zynome Scholar defaults.
 */
export function sanitizeCachedProfile(raw: unknown): ProfileSettings {
  if (!raw || typeof raw !== 'object') {
    return DEFAULT_PROFILE;
  }
  const obj = raw as Partial<ProfileSettings>;
  const isLegacyProfile =
    hasLegacyBranding(obj.organizationName) ||
    hasLegacyBranding(obj.counselorName) ||
    hasLegacyBranding(obj.counselorTitle) ||
    hasLegacyBranding(obj.customFooterText) ||
    obj.logoMonogram === 'IO';

  return {
    organizationName:
      !obj.organizationName || hasLegacyBranding(obj.organizationName)
        ? DEFAULT_PROFILE.organizationName
        : obj.organizationName,
    counselorName:
      !obj.counselorName || hasLegacyBranding(obj.counselorName)
        ? DEFAULT_PROFILE.counselorName
        : obj.counselorName,
    counselorTitle:
      !obj.counselorTitle ||
      hasLegacyBranding(obj.counselorTitle) ||
      (isLegacyProfile && obj.counselorTitle === 'Senior Academic Credential Evaluator')
        ? DEFAULT_PROFILE.counselorTitle
        : obj.counselorTitle,
    customFooterText:
      !obj.customFooterText || hasLegacyBranding(obj.customFooterText)
        ? DEFAULT_PROFILE.customFooterText
        : obj.customFooterText,
    logoMonogram:
      !obj.logoMonogram || obj.logoMonogram === 'IO' || hasLegacyBranding(obj.logoMonogram)
        ? DEFAULT_PROFILE.logoMonogram
        : obj.logoMonogram,
  };
}

function stripInternalApiWarnings(text: string): string {
  return text
    .replace(
      /\s*\(Note:\s*Live web search verification was skipped(?:[^)(]|\([^)]*\))*\)/gi,
      '',
    )
    .replace(/INDIMA(\s+Open)?/gi, 'Zynome Scholar')
    .trim();
}

export function sanitizeCachedEvaluation(report: EvaluationReport): EvaluationReport {
  const nextId =
    typeof report.id === 'string' && report.id.startsWith('IND-')
      ? report.id.replace(/^IND-/, 'ZYN-')
      : report.id;
  const nextNotes =
    typeof report.evaluatorNotes === 'string'
      ? stripInternalApiWarnings(report.evaluatorNotes)
      : report.evaluatorNotes;
  const nextRecognition =
    typeof report.recognitionDetails === 'string'
      ? stripInternalApiWarnings(report.recognitionDetails)
      : report.recognitionDetails;

  if (
    nextId === report.id &&
    nextNotes === report.evaluatorNotes &&
    nextRecognition === report.recognitionDetails
  ) {
    return report;
  }

  return {
    ...report,
    id: nextId,
    evaluatorNotes: nextNotes,
    recognitionDetails: nextRecognition,
  };
}

export function loadSavedEvaluations(): EvaluationReport[] {
  try {
    const raw = window.localStorage.getItem(EVALUATIONS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    let changed = false;
    const sanitized = parsed.map((item) => {
      const next = sanitizeCachedEvaluation(item as EvaluationReport);
      if (next !== item) changed = true;
      return next;
    });
    if (changed) {
      window.localStorage.setItem(EVALUATIONS_STORAGE_KEY, JSON.stringify(sanitized));
    }
    return sanitized;
  } catch {
    return [];
  }
}

export function saveEvaluationToStorage(report: EvaluationReport): EvaluationReport[] {
  const existing = loadSavedEvaluations();
  const sanitized = sanitizeCachedEvaluation(report);
  const idx = existing.findIndex((item) => item.id === sanitized.id);
  const next =
    idx >= 0
      ? existing.map((item, i) => (i === idx ? sanitized : item))
      : [sanitized, ...existing];
  window.localStorage.setItem(EVALUATIONS_STORAGE_KEY, JSON.stringify(next));
  return next;
}

export function deleteEvaluationFromStorage(id: string): EvaluationReport[] {
  const existing = loadSavedEvaluations();
  const next = existing.filter((item) => item.id !== id);
  window.localStorage.setItem(EVALUATIONS_STORAGE_KEY, JSON.stringify(next));
  return next;
}

export function loadProfileSettings(): ProfileSettings {
  try {
    const raw = window.localStorage.getItem(PROFILE_STORAGE_KEY);
    if (!raw) return DEFAULT_PROFILE;
    const parsed = JSON.parse(raw);
    const sanitized = sanitizeCachedProfile(parsed);
    if (JSON.stringify(parsed) !== JSON.stringify(sanitized)) {
      window.localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(sanitized));
    }
    return sanitized;
  } catch {
    return DEFAULT_PROFILE;
  }
}

export function saveProfileSettings(profile: ProfileSettings): ProfileSettings {
  const sanitized = sanitizeCachedProfile(profile);
  window.localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(sanitized));
  return sanitized;
}
