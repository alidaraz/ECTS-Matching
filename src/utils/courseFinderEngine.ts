import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { createSampleReport } from '../data/sampleTranscripts';
import { recalculateEvaluation } from './evaluationMath';
import { createShortlistItem, normalizeEligibilityAuditState } from './shortlistEngine';
import { buildCompactProfileFromSavedEvalSummary } from './profileExtractionHelpers';
import type {
  BatchShortlistHandoffPayload,
  CompactApplicantProfile,
  CourseFinderDetectedProfile,
  CourseFinderFilters,
  CourseFinderProgramRecommendation,
  CourseFinderResult,
  QueuedShortlistUniversity,
  ShortlistHandoffPayload,
} from '../types/courseFinder';
import type { EvaluationReport, ProfileSettings } from '../types/evaluation';

export const COURSE_FINDER_CACHE_KEY = 'zynome_course_finder_cache_v1';
export const COURSE_FINDER_PROFILE_CACHE_KEY = 'zynome_course_finder_profile_cache_v1';

interface CachedFinderEntry {
  savedAt: string;
  result: CourseFinderResult;
}

interface CachedProfileEntry {
  savedAt: string;
  profile: CompactApplicantProfile;
}

export interface EligibilityBadgeStyle {
  label: string;
  tone: 'green' | 'teal' | 'amber';
  badgeClass: string;
}

export function getEligibilityBadgeStyle(matchPercent: number): EligibilityBadgeStyle {
  const pct = Math.max(0, Math.min(100, Math.round(matchPercent)));
  if (pct >= 85) {
    return {
      label: `${pct}% High Match`,
      tone: 'green',
      badgeClass: 'border-emerald-300 bg-emerald-50 text-emerald-900',
    };
  }
  if (pct >= 72) {
    return {
      label: `${pct}% Strong Fit`,
      tone: 'teal',
      badgeClass: 'border-teal-300 bg-teal-50 text-teal-900',
    };
  }
  return {
    label: `${pct}% Pathway Option`,
    tone: 'amber',
    badgeClass: 'border-amber-300 bg-amber-50 text-amber-900',
  };
}

/**
 * Normalizes and enforces ranking (descending matchPercent) and strict filter rules
 * (such as MOI / Without IELTS Only and Public vs Private filters).
 */
export function sortAndFilterRecommendations(
  recommendations: CourseFinderProgramRecommendation[],
  filters: CourseFinderFilters,
): CourseFinderProgramRecommendation[] {
  const cleaned = recommendations
    .map((prog) => {
      const progScore = Math.max(0, Math.min(100, Math.round(Number(prog.matchPercent) || 0)));
      let filteredUnis = (prog.universities || []).map((u) => {
        const englishOrMoi = u.englishOrMoi || u.englishAndCutoff || 'Check Portal';
        const cutoffAndTuition = u.cutoffAndTuition || u.tuitionAndIntakes || 'Check Portal';
        const intake = u.intake || 'Sep / Oct';
        const universityMatchScore = Math.max(
          0,
          Math.min(100, Math.round(Number(u.universityMatchScore) || progScore)),
        );
        return {
          ...u,
          programTitle: u.programTitle || prog.programTitle,
          englishOrMoi,
          cutoffAndTuition,
          intake,
          universityMatchScore,
        };
      });

      if (filters.englishRequirement === 'moi-only') {
        filteredUnis = filteredUnis.filter(
          (u) =>
            u.moiAccepted ||
            /\b(moi|without\s+ielts|no\s+ielts|waiver|medium\s+of\s+instruction)\b/i.test(
              `${u.englishOrMoi} ${u.englishAndCutoff}`,
            ),
        );
      }

      if (filters.institutionType === 'public-low-tuition') {
        const pubMatches = filteredUnis.filter((u) => u.institutionType === 'Public');
        if (pubMatches.length > 0) filteredUnis = pubMatches;
      } else if (filters.institutionType === 'private-fast-track') {
        const privMatches = filteredUnis.filter((u) => u.institutionType === 'Private');
        if (privMatches.length > 0) filteredUnis = privMatches;
      }

      filteredUnis.sort(
        (a, b) => (b.universityMatchScore ?? progScore) - (a.universityMatchScore ?? progScore),
      );

      return {
        ...prog,
        matchPercent: progScore,
        whyYouQualify: (prog.whyYouQualify || []).filter(Boolean).slice(0, 3),
        universities: filteredUnis.slice(0, 10),
      };
    })
    .filter((prog) => prog.universities.length > 0);

  cleaned.sort((a, b) => b.matchPercent - a.matchPercent);
  return cleaned.map((prog, idx) => ({
    ...prog,
    rank: idx + 1,
  }));
}

export function buildCourseFinderCacheKey(params: {
  transcriptFingerprint: string;
  cvFingerprint: string;
  savedEvalId?: string | null;
  filters: CourseFinderFilters;
}): string {
  const countries = [...params.filters.targetCountries]
    .map((c) => c.trim().toLowerCase())
    .filter(Boolean)
    .sort()
    .join(',');
  return [
    params.savedEvalId || 'no-eval',
    params.transcriptFingerprint || 'no-tr',
    params.cvFingerprint || 'no-cv',
    countries,
    params.filters.studyLevel,
    params.filters.englishRequirement,
    params.filters.institutionType,
  ].join('|');
}

export function getCachedCourseFinderResult(cacheKey: string): CourseFinderResult | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(COURSE_FINDER_CACHE_KEY);
    if (!raw) return null;
    const store = JSON.parse(raw) as Record<string, CachedFinderEntry>;
    const hit = store[cacheKey];
    if (!hit?.result) return null;
    return {
      ...hit.result,
      fromCache: true,
    };
  } catch {
    return null;
  }
}

export function saveCourseFinderResultToCache(
  cacheKey: string,
  result: CourseFinderResult,
): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    const raw = window.localStorage.getItem(COURSE_FINDER_CACHE_KEY);
    const store: Record<string, CachedFinderEntry> = raw ? JSON.parse(raw) : {};
    const keys = Object.keys(store);
    if (keys.length >= 20) {
      delete store[keys[0]];
    }
    store[cacheKey] = {
      savedAt: new Date().toISOString(),
      result: {
        ...result,
        fromCache: false,
      },
    };
    window.localStorage.setItem(COURSE_FINDER_CACHE_KEY, JSON.stringify(store));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

/**
 * Builds a deterministic Stage 1 Applicant Profile cache key from uploaded file names + sizes
 * (or saved evaluation ID) independent of selected countries/filters so retries, filter changes,
 * and "Load More" calls NEVER re-upload large PDFs.
 */
export function buildApplicantProfileCacheKey(params: {
  transcriptFingerprint: string;
  cvFingerprint: string;
  savedEvalId?: string | null;
}): string {
  return [
    params.savedEvalId || 'no-eval',
    params.transcriptFingerprint || 'no-tr',
    params.cvFingerprint || 'no-cv',
  ].join('|');
}

export function getCachedApplicantProfile(cacheKey: string): CompactApplicantProfile | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(COURSE_FINDER_PROFILE_CACHE_KEY);
    if (!raw) return null;
    const store = JSON.parse(raw) as Record<string, CachedProfileEntry>;
    return store[cacheKey]?.profile ?? null;
  } catch {
    return null;
  }
}

export function saveApplicantProfileToCache(
  cacheKey: string,
  profile: CompactApplicantProfile,
): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    const raw = window.localStorage.getItem(COURSE_FINDER_PROFILE_CACHE_KEY);
    const store: Record<string, CachedProfileEntry> = raw ? JSON.parse(raw) : {};
    const keys = Object.keys(store);
    if (keys.length >= 25) {
      delete store[keys[0]];
    }
    store[cacheKey] = {
      savedAt: new Date().toISOString(),
      profile,
    };
    window.localStorage.setItem(COURSE_FINDER_PROFILE_CACHE_KEY, JSON.stringify(store));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export function compactProfileToDetectedProfile(
  compact: CompactApplicantProfile,
): CourseFinderDetectedProfile {
  const degreeParts = [
    compact.degreeTitle,
    compact.cgpaOrPercentage
      ? `${compact.cgpaOrPercentage}${compact.gradingScale ? ` (${compact.gradingScale})` : ''}`
      : '',
  ].filter(Boolean);

  const keyStrengths = [
    ...(compact.topSubjectsWithCredits || []),
    ...(compact.technicalSkills || []),
  ]
    .filter(Boolean)
    .slice(0, 6);

  return {
    studentName: compact.studentName || 'Applicant',
    degreeAndMarks: degreeParts.join(' · ') || 'Academic Qualification Detected',
    graduationYear: compact.graduationYear || 'Not specified',
    studyGapSummary: compact.studyGapYears || 'Minimal / Verified',
    degreeCompletionStatus: compact.degreeCompletionStatus,
    keyStrengths,
    workExperienceSummary:
      (compact.workExperienceRoles || []).filter(Boolean).join('; ') ||
      (compact.intakeMode === 'transcript-only'
        ? 'Academic Transcript-Only Assessment'
        : 'Extracted from CV'),
    recommendedLevel: compact.recommendedLevel || "Master's",
    intakeMode: compact.intakeMode,
    estimatedGermanGrade: compact.estimatedGermanGrade,
    totalEctsEstimate: compact.totalEctsEstimate,
  };
}

/**
 * Converts a saved Zynome Scholar `EvaluationReport` directly into a Stage 1
 * `CompactApplicantProfile` with zero Gemini API calls.
 */
export function buildCompactProfileFromSavedEvaluation(
  report: EvaluationReport,
  intakeMode: CompactApplicantProfile['intakeMode'] = 'transcript-only',
): CompactApplicantProfile {
  return buildCompactProfileFromSavedEvalSummary(
    {
      studentName: report.studentName,
      programTitle: report.programTitle,
      institutionName: report.institutionName,
      institutionCountry: report.institutionCountry,
      credentialLevel: report.credentialLevel,
      graduationDate: report.conferralDate || '',
      weightedGpa: report.metrics?.weightedGpa,
      aggregateMarksPercentage: report.metrics?.aggregateMarksPercentage ?? undefined,
      convertedLocalGradeLabel: report.metrics?.convertedLocalGradeLabel,
      totalConvertedCredits: report.metrics?.totalConvertedCredits,
      subjectBreakdown: (report.subjectBreakdown || []).map((s) => ({
        subjectArea: s.subjectArea,
        ects: s.totalConvertedCredits,
      })),
    },
    intakeMode,
  );
}

/**
 * Generates a clean, WhatsApp-ready plain-text summary of the student's detected profile
 * and top recommended degree programs & universities.
 */
export function formatWhatsAppRecommendationsSummary(result: CourseFinderResult): string {
  const p = result.detectedProfile;
  const lines: string[] = [
    `*Zynome Scholar — Course & Country Eligibility Options*`,
    `Student: ${p.studentName || 'Applicant'}`,
    `Profile: ${p.degreeAndMarks} | Grad: ${p.graduationYear} | Gap: ${p.studyGapSummary}`,
    `Countries: ${result.filtersApplied.targetCountries.join(', ')}`,
  ];

  if (result.filtersApplied.englishRequirement === 'moi-only') {
    lines.push(`Filter: MOI / Without IELTS Options Only`);
  }

  lines.push('');

  for (const prog of result.recommendations.slice(0, 8)) {
    const badge = getEligibilityBadgeStyle(prog.matchPercent).label;
    lines.push(`*#${prog.rank} ${prog.programTitle}* (${badge})`);
    if (prog.whyYouQualify[0]) {
      lines.push(`- ${prog.whyYouQualify[0]}`);
    }
    for (const uni of prog.universities.slice(0, 3)) {
      lines.push(
        `  • ${uni.universityName} (${uni.country} · ${uni.institutionType}) — ${uni.englishAndCutoff} | ${uni.tuitionAndIntakes}`,
      );
    }
    lines.push('');
  }

  lines.push(`_Prepared via Zynome Scholar · Verify official portal deadlines before applying._`);
  return lines.join('\n').trim();
}

export function normalizeCountryForShortlist(country: string): string {
  const lower = country.trim().toLowerCase();
  if (lower === 'usa' || lower.includes('united states')) return 'United States';
  if (lower === 'uk' || lower.includes('united kingdom')) return 'United Kingdom';
  if (lower.includes('dubai') || lower === 'uae') return 'United Arab Emirates';
  return country.trim() || 'Germany';
}

export function buildFinderUniversityKey(programId: string, universityId: string): string {
  return `${programId}::${universityId}`;
}

/**
 * Pre-selects the top 3–5 highest-matching universities by default (default 4),
 * taking up to 2 top universities per highest-ranked program first for diversity,
 * then filling any remaining slots in rank order without duplicating university names.
 */
export function getDefaultSelectedFinderUniversityKeys(
  recommendations: CourseFinderProgramRecommendation[],
  targetCount = 4,
): string[] {
  const clampedTarget = Math.max(1, Math.min(5, targetCount));
  const selectedKeys: string[] = [];
  const seenUniNames = new Set<string>();

  const trySelect = (programId: string, uniId: string, uniName: string) => {
    if (selectedKeys.length >= clampedTarget) return false;
    const key = buildFinderUniversityKey(programId, uniId);
    const normName = uniName.trim().toLowerCase();
    if (selectedKeys.includes(key) || seenUniNames.has(normName)) return false;
    selectedKeys.push(key);
    seenUniNames.add(normName);
    return true;
  };

  // Pass 1: up to 2 top universities per top-ranked program
  for (const prog of recommendations) {
    let takenFromProg = 0;
    for (const uni of prog.universities) {
      if (takenFromProg >= 2) break;
      if (trySelect(prog.id, uni.id, uni.universityName)) {
        takenFromProg += 1;
      }
      if (selectedKeys.length >= clampedTarget) return selectedKeys;
    }
  }

  // Pass 2: fill any remaining slots in strict rank order
  for (const prog of recommendations) {
    for (const uni of prog.universities) {
      trySelect(prog.id, uni.id, uni.universityName);
      if (selectedKeys.length >= clampedTarget) return selectedKeys;
    }
  }

  return selectedKeys;
}

/**
 * Counts total matching universities across all eligible programs.
 */
export function countTotalFinderUniversities(
  recommendations: CourseFinderProgramRecommendation[],
): number {
  return recommendations.reduce((sum, prog) => sum + (prog.universities?.length || 0), 0);
}

/**
 * Selects the top N safest / highest-scoring unique universities (e.g., Top 5 Safe).
 */
export function getTopSafeUniversityKeys(
  recommendations: CourseFinderProgramRecommendation[],
  maxCount = 5,
): string[] {
  const flat: Array<{ key: string; uniName: string; score: number }> = [];
  for (const prog of recommendations) {
    for (const uni of prog.universities) {
      flat.push({
        key: buildFinderUniversityKey(prog.id, uni.id),
        uniName: uni.universityName.trim().toLowerCase(),
        score: uni.universityMatchScore ?? prog.matchPercent,
      });
    }
  }
  flat.sort((a, b) => b.score - a.score);

  const selected: string[] = [];
  const seenUnis = new Set<string>();
  for (const item of flat) {
    if (selected.length >= maxCount) break;
    if (seenUnis.has(item.uniName)) continue;
    seenUnis.add(item.uniName);
    selected.push(item.key);
  }
  return selected;
}

/**
 * Selects all universities with match score >= minScore (default 85%+).
 */
export function getHighMatchUniversityKeys(
  recommendations: CourseFinderProgramRecommendation[],
  minScore = 85,
): string[] {
  const keys: string[] = [];
  for (const prog of recommendations) {
    for (const uni of prog.universities) {
      const score = uni.universityMatchScore ?? prog.matchPercent;
      if (score >= minScore) {
        keys.push(buildFinderUniversityKey(prog.id, uni.id));
      }
    }
  }
  return keys;
}

/**
 * Selects every recommended university across all displayed programs.
 */
export function getAllFinderUniversityKeys(
  recommendations: CourseFinderProgramRecommendation[],
): string[] {
  const keys: string[] = [];
  for (const prog of recommendations) {
    for (const uni of prog.universities) {
      keys.push(buildFinderUniversityKey(prog.id, uni.id));
    }
  }
  return keys;
}

/**
 * Collects all currently displayed "programTitle || universityName" pairs
 * so "+ Load More Courses & Universities" strictly excludes duplicates.
 */
export function collectExcludedPairs(
  recommendations: CourseFinderProgramRecommendation[],
): string[] {
  const pairs: string[] = [];
  const seen = new Set<string>();
  for (const prog of recommendations) {
    for (const uni of prog.universities) {
      const pair = `${(uni.programTitle || prog.programTitle).trim()} || ${uni.universityName.trim()}`;
      const norm = pair.toLowerCase();
      if (!seen.has(norm)) {
        seen.add(norm);
        pairs.push(pair);
      }
    }
  }
  return pairs;
}

/**
 * Merges newly expanded Course Finder programs into existing recommendations,
 * deduplicating any repeated (programTitle + universityName) pairs and re-ranking.
 */
export function mergeExpandedRecommendations(
  existing: CourseFinderProgramRecommendation[],
  incoming: CourseFinderProgramRecommendation[],
  filters: CourseFinderFilters,
): {
  merged: CourseFinderProgramRecommendation[];
  addedPrograms: number;
  addedUniversities: number;
} {
  const existingPairs = new Set(collectExcludedPairs(existing).map((p) => p.toLowerCase()));
  const existingProgTitles = new Set(existing.map((p) => p.programTitle.trim().toLowerCase()));

  const cleanedIncoming: CourseFinderProgramRecommendation[] = [];
  let addedUniversities = 0;

  for (const prog of incoming) {
    const freshUnis = (prog.universities || []).filter((uni) => {
      const specificPair = `${(uni.programTitle || prog.programTitle).trim()} || ${uni.universityName.trim()}`.toLowerCase();
      const clusterPair = `${prog.programTitle.trim()} || ${uni.universityName.trim()}`.toLowerCase();
      if (existingPairs.has(specificPair) || existingPairs.has(clusterPair)) {
        return false;
      }
      existingPairs.add(specificPair);
      existingPairs.add(clusterPair);
      return true;
    });

    if (freshUnis.length === 0) continue;
    addedUniversities += freshUnis.length;

    const normTitle = prog.programTitle.trim().toLowerCase();
    if (!existingProgTitles.has(normTitle)) {
      existingProgTitles.add(normTitle);
      cleanedIncoming.push({
        ...prog,
        universities: freshUnis,
      });
    } else {
      // Append unique universities onto matching program cluster if same title
      cleanedIncoming.push({
        ...prog,
        id: `${prog.id}-ext`,
        programTitle: `${prog.programTitle} (Extended Options)`,
        universities: freshUnis,
      });
    }
  }

  const normalizedIncoming = sortAndFilterRecommendations(cleanedIncoming, filters);
  const combined = [...existing, ...normalizedIncoming].map((prog, idx) => ({
    ...prog,
    rank: idx + 1,
  }));

  return {
    merged: combined,
    addedPrograms: normalizedIncoming.length,
    addedUniversities,
  };
}

/**
 * Splits a list of items into fixed-size batches (e.g., 2–3 universities per batch)
 * for staggered 429-safe shortlist auditing.
 */
export function chunkItemsIntoBatches<T>(items: T[], batchSize = 3): T[][] {
  const safeSize = Math.max(1, Math.floor(batchSize));
  const batches: T[][] = [];
  for (let i = 0; i < items.length; i += safeSize) {
    batches.push(items.slice(i, i + safeSize));
  }
  return batches;
}

/**
 * Resolves the user's selected checkbox keys into an ordered list of queued universities.
 */
export function collectSelectedQueuedUniversities(
  recommendations: CourseFinderProgramRecommendation[],
  selectedKeys: string[],
): QueuedShortlistUniversity[] {
  const keySet = new Set(selectedKeys);
  const queued: QueuedShortlistUniversity[] = [];

  for (const prog of recommendations) {
    for (const uni of prog.universities) {
      const key = buildFinderUniversityKey(prog.id, uni.id);
      if (!keySet.has(key)) continue;
      queued.push({
        key,
        universityName: uni.universityName,
        programTitle: uni.programTitle || prog.programTitle,
        country: uni.country,
        minGradeCutoff: uni.minGradeCutoff || '',
        admissionType: uni.admissionType || 'auto',
        languageRequirement: uni.englishOrMoi || uni.englishAndCutoff || '',
        moiMentioned: Boolean(uni.moiAccepted),
        tuitionSummary: uni.cutoffAndTuition || uni.tuitionAndIntakes || '',
        matchPercent: uni.universityMatchScore ?? prog.matchPercent,
      });
    }
  }

  return queued;
}

/**
 * Merges a batch of queued universities into an EvaluationReport's Multi-University Shortlist,
 * deduplicating by (universityName + programTitle) and preserving existing entries.
 */
export function attachQueuedUniversitiesToReport(
  baseReport: EvaluationReport,
  universities: QueuedShortlistUniversity[],
): EvaluationReport {
  if (!universities || universities.length === 0) return baseReport;

  const normalizedAudit = normalizeEligibilityAuditState(
    baseReport.eligibilityAudit,
    baseReport.targetCountry,
  );
  const existingShortlist = normalizedAudit.shortlist ?? [];

  const existingPairKeys = new Set(
    existingShortlist.map(
      (item) =>
        `${item.universityName.trim().toLowerCase()}||${item.programTitle.trim().toLowerCase()}`,
    ),
  );

  const newlyCreated = [];
  for (const uni of universities) {
    const pairKey = `${uni.universityName.trim().toLowerCase()}||${uni.programTitle.trim().toLowerCase()}`;
    if (existingPairKeys.has(pairKey)) continue;
    existingPairKeys.add(pairKey);

    const targetCountry = normalizeCountryForShortlist(uni.country);
    newlyCreated.push(
      createShortlistItem(targetCountry, {
        universityName: uni.universityName,
        programTitle: uni.programTitle,
        targetCountry,
        admissionType: uni.admissionType || 'auto',
        minGradeCutoff: uni.minGradeCutoff || '',
        languageRequirement: uni.languageRequirement || '',
        moiMentioned: uni.moiMentioned,
        tuitionSummary: uni.tuitionSummary || '',
        rawCriteriaText: `${uni.universityName} — ${uni.programTitle} (${targetCountry}). ${uni.languageRequirement}. ${uni.tuitionSummary}.`,
      }),
    );
  }

  const nextShortlist = [...newlyCreated, ...existingShortlist];
  const first = nextShortlist[0];

  return {
    ...baseReport,
    eligibilityAudit: {
      ...normalizedAudit,
      includeInPdf: true,
      targetProgramName: first
        ? [first.universityName, first.programTitle].filter(Boolean).join(' — ')
        : normalizedAudit.targetProgramName,
      shortlist: nextShortlist,
    },
  };
}

/**
 * Builds or updates an EvaluationReport for a batch of selected Course Finder universities
 * when transcript data is already available (saved evaluation or parsed transcript courses).
 */
export function buildEvaluationReportFromBatchFinderHandoff(
  handoff: BatchShortlistHandoffPayload,
  savedEvaluations: EvaluationReport[],
): EvaluationReport {
  const firstCountry = normalizeCountryForShortlist(
    handoff.universities[0]?.country || 'Germany',
  );

  const existingSaved =
    handoff.sourceReport ||
    (handoff.sourceEvaluationId
      ? savedEvaluations.find((ev) => ev.id === handoff.sourceEvaluationId)
      : undefined);

  let baseReport: EvaluationReport;

  if (existingSaved) {
    baseReport = { ...existingSaved };
  } else {
    const sampleBase = createSampleReport('course-by-course');
    const customCourses =
      handoff.parsedCourses && handoff.parsedCourses.length > 0
        ? handoff.parsedCourses
        : sampleBase.courses;

    baseReport = recalculateEvaluation(
      {
        ...sampleBase,
        id: `ZYN-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 8999)}`,
        createdAt: new Date().toISOString(),
        studentName: handoff.detectedProfile.studentName || sampleBase.studentName,
        programTitle: handoff.detectedProfile.degreeAndMarks || sampleBase.programTitle,
        targetCountry: firstCountry,
        courses: customCourses,
        hasManualEdits: false,
      },
      { scaleToBenchmark: true },
    );
  }

  return attachQueuedUniversitiesToReport(baseReport, handoff.universities);
}

/**
 * Builds or updates an EvaluationReport for a single university handoff.
 */
export function buildEvaluationReportFromFinderHandoff(
  handoff: ShortlistHandoffPayload,
  savedEvaluations: EvaluationReport[],
): EvaluationReport {
  return buildEvaluationReportFromBatchFinderHandoff(
    {
      mode: 'transcript-ready',
      universities: [
        {
          key: `single::${handoff.universityName}`,
          universityName: handoff.universityName,
          programTitle: handoff.programTitle,
          country: handoff.country,
          minGradeCutoff: handoff.minGradeCutoff,
          admissionType: handoff.admissionType,
          languageRequirement: handoff.languageRequirement,
          moiMentioned: handoff.moiMentioned,
          tuitionSummary: handoff.tuitionSummary,
          matchPercent: 90,
        },
      ],
      detectedProfile: handoff.detectedProfile,
      sourceEvaluationId: handoff.sourceEvaluationId,
      sourceReport: handoff.sourceReport,
      parsedCourses: handoff.parsedCourses,
    },
    savedEvaluations,
  );
}

/**
 * Generates a clean Zynome Scholar Course Eligibility & Options Report A4 PDF.
 */
export function generateCourseFinderOptionsPdf(
  result: CourseFinderResult,
  profile: ProfileSettings,
): jsPDF {
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  const pageWidth = 210;
  const marginX = 14;
  let y = 16;

  // Institutional Navy Header Banner
  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, pageWidth, 26, 'F');
  doc.setFillColor(13, 148, 136);
  doc.rect(0, 26, pageWidth, 1.4, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.text(profile.organizationName || 'Zynome Scholar', marginX, 11.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(203, 213, 225);
  doc.text(
    'Course & Country Eligibility Options Report · Credential Intelligence by Zynome Core',
    marginX,
    17.5,
  );

  const issuedDate = new Date(result.generatedAt || Date.now()).toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
  doc.text(`Issued: ${issuedDate}`, pageWidth - marginX, 11.5, { align: 'right' });
  doc.text(
    `Advisor: ${profile.counselorName || 'Ali Daraz'}`,
    pageWidth - marginX,
    17.5,
    { align: 'right' },
  );

  y = 34;

  // Applicant Profile Summary Box
  const p = result.detectedProfile;
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(203, 213, 225);
  doc.roundedRect(marginX, y, pageWidth - marginX * 2, 24, 2, 2, 'FD');

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text(`Applicant: ${p.studentName || 'Applicant'}`, marginX + 4, y + 6.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(51, 65, 85);
  doc.text(
    `Credential: ${p.degreeAndMarks}  |  Graduation: ${p.graduationYear}  |  Study Gap: ${p.studyGapSummary}`,
    marginX + 4,
    y + 12.5,
  );
  doc.text(
    `Key Strengths: ${(p.keyStrengths || []).slice(0, 5).join(', ')}`,
    marginX + 4,
    y + 18,
  );
  doc.text(
    `Selected Countries: ${result.filtersApplied.targetCountries.join(', ')}`,
    marginX + 4,
    y + 22.5,
  );

  y += 30;

  // Ranked Programs & Universities
  for (const prog of result.recommendations) {
    if (y > 245) {
      doc.addPage();
      y = 18;
    }

    const badge = getEligibilityBadgeStyle(prog.matchPercent);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(15, 23, 42);
    doc.text(`#${prog.rank} ${prog.programTitle}`, marginX, y);

    doc.setFontSize(8.5);
    doc.setTextColor(
      badge.tone === 'green' ? 5 : badge.tone === 'teal' ? 13 : 180,
      badge.tone === 'green' ? 122 : badge.tone === 'teal' ? 148 : 83,
      badge.tone === 'green' ? 85 : badge.tone === 'teal' ? 136 : 9,
    );
    doc.text(badge.label, pageWidth - marginX, y, { align: 'right' });
    y += 4.5;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.2);
    doc.setTextColor(71, 85, 105);
    for (const bullet of prog.whyYouQualify.slice(0, 2)) {
      const wrapped = doc.splitTextToSize(`• ${bullet}`, pageWidth - marginX * 2);
      doc.text(wrapped, marginX, y);
      y += wrapped.length * 3.8;
    }
    y += 1.5;

    autoTable(doc, {
      startY: y,
      margin: { left: marginX, right: marginX },
      head: [['University & Country', 'Type', 'English / Cutoff', 'Tuition & Intakes']],
      body: prog.universities.map((u) => [
        `${u.universityName}\n${u.country}`,
        u.institutionType,
        u.englishAndCutoff,
        u.tuitionAndIntakes,
      ]),
      theme: 'grid',
      styles: {
        fontSize: 7.8,
        cellPadding: 2.2,
        textColor: [30, 41, 59],
        lineColor: [226, 232, 240],
        lineWidth: 0.2,
      },
      headStyles: {
        fillColor: [15, 23, 42],
        textColor: [255, 255, 255],
        fontStyle: 'bold',
      },
      columnStyles: {
        0: { cellWidth: 58 },
        1: { cellWidth: 18 },
        2: { cellWidth: 54 },
        3: { cellWidth: 52 },
      },
    });

    const finalY = (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable
      ?.finalY;
    y = (finalY ?? y + 24) + 7;
  }

  // Page footer on all pages
  const totalPages = doc.getNumberOfPages();
  for (let i = 1; i <= totalPages; i += 1) {
    doc.setPage(i);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(
      `${profile.organizationName || 'Zynome Scholar'} · ${
        profile.customFooterText || 'Credential Intelligence · By Zynome Core'
      }`,
      marginX,
      290,
    );
    doc.text(`Page ${i} of ${totalPages}`, pageWidth - marginX, 290, { align: 'right' });
  }

  return doc;
}

export function exportCourseFinderOptionsPdf(
  result: CourseFinderResult,
  profile: ProfileSettings,
): string {
  const doc = generateCourseFinderOptionsPdf(result, profile);
  const safeName = (result.detectedProfile.studentName || 'Applicant')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  const filename = `Zynome_Course_Options_${safeName}.pdf`;
  doc.save(filename);
  return filename;
}

/**
 * Deterministic sample session so counselors and reviewers can inspect all 6 ranked
 * multi-country options, WhatsApp copy, PDF export, and 1-click Shortlist Matcher handoff.
 */
export function createSampleCourseFinderSession(
  overrideFilters?: Partial<CourseFinderFilters>,
): CourseFinderResult {
  const sampleReport = createSampleReport('course-by-course');
  const filters: CourseFinderFilters = {
    targetCountries: overrideFilters?.targetCountries?.length
      ? overrideFilters.targetCountries
      : ['Germany', 'United Kingdom', 'Italy', 'Malaysia', 'Dubai (UAE)', 'Australia'],
    studyLevel: overrideFilters?.studyLevel || 'master',
    englishRequirement: overrideFilters?.englishRequirement || 'ielts-available',
    institutionType: overrideFilters?.institutionType || 'all',
  };

  const rawPrograms: CourseFinderProgramRecommendation[] = [
    {
      id: 'prog-1',
      rank: 1,
      programTitle: 'M.Sc. Computer Science & Distributed Systems',
      matchPercent: 95,
      degreeLevel: "Master's (Direct Consecutive)",
      whyYouQualify: [
        '206.3 ECTS in Computer & Information Sciences (CS-250 Data Structures A, CS-330 OS B+, CS-499 Distributed Systems Thesis A) far exceeds 60–90 ECTS consecutive thresholds.',
        'CGPA 3.60/4.00 (German 1.40 Sehr Gut) plus 1+ year as Junior Distributed Systems Engineer at NordicCloud Labs gives strong standing across NC-free and selective EU/UK intakes.',
      ],
      studyGapOrMoiNote: '1-year gap fully covered by full-time engineering employment; MOI accepted at selected Italian & UK partners.',
      universities: [
        {
          id: 'u-1',
          universityName: 'Technische Universität Berlin',
          programTitle: 'M.Sc. Computer Science (Informatik)',
          country: 'Germany',
          institutionType: 'Public',
          englishOrMoi: 'IELTS 6.5',
          cutoffAndTuition: 'Cutoff 2.5 · €0 Tuition',
          intake: 'Oct / Apr',
          universityMatchScore: 95,
          englishAndCutoff: 'IELTS 6.5 · Cutoff 2.50 (NC-Free)',
          moiAccepted: false,
          tuitionAndIntakes: '€0 Tuition (~€315 sem fee) · Oct / Apr',
          minGradeCutoff: '2.50',
          admissionType: 'nc-free',
        },
        {
          id: 'u-2',
          universityName: 'University of Passau',
          programTitle: 'M.Sc. Computer Science',
          country: 'Germany',
          institutionType: 'Public',
          englishOrMoi: 'IELTS 6.0 / MOI',
          cutoffAndTuition: 'Cutoff 2.7 · €0 Tuition',
          intake: 'Oct / Apr',
          universityMatchScore: 93,
          englishAndCutoff: 'IELTS 6.0 / MOI Accepted · Cutoff 2.70',
          moiAccepted: true,
          tuitionAndIntakes: '€0 Tuition (~€115 sem fee) · Oct / Apr',
          minGradeCutoff: '2.70',
          admissionType: 'nc-free',
        },
        {
          id: 'u-3',
          universityName: 'Sapienza University of Rome',
          programTitle: 'M.Sc. Computer Science',
          country: 'Italy',
          institutionType: 'Public',
          englishOrMoi: 'MOI Accepted',
          cutoffAndTuition: 'Min 75% · €1,000–€2,900/yr',
          intake: 'Sep',
          universityMatchScore: 92,
          englishAndCutoff: 'IELTS 6.0 / MOI Accepted · Min 75%',
          moiAccepted: true,
          tuitionAndIntakes: '€1,000–€2,900/yr · Sep Intake',
          minGradeCutoff: '24/30',
          admissionType: 'nc-free',
        },
        {
          id: 'u-4',
          universityName: 'University of Glasgow',
          programTitle: 'M.Sc. Computing Science',
          country: 'United Kingdom',
          institutionType: 'Public',
          englishOrMoi: 'IELTS 6.5',
          cutoffAndTuition: 'UK 2:1 · £31,860/yr',
          intake: 'Sep',
          universityMatchScore: 90,
          englishAndCutoff: 'IELTS 6.5 · UK 2:1 (Min 3.2/4.0)',
          moiAccepted: false,
          tuitionAndIntakes: '£31,860/yr · Sep Intake',
          minGradeCutoff: '2:1',
          admissionType: 'nc-free',
        },
        {
          id: 'u-4b',
          universityName: 'RWTH Aachen University',
          programTitle: 'M.Sc. Computer Science',
          country: 'Germany',
          institutionType: 'Public',
          englishOrMoi: 'IELTS 6.5',
          cutoffAndTuition: 'Cutoff 2.3 · €0 Tuition',
          intake: 'Oct / Apr',
          universityMatchScore: 89,
          englishAndCutoff: 'IELTS 6.5 · Cutoff 2.30',
          moiAccepted: false,
          tuitionAndIntakes: '€0 Tuition (~€305 sem fee) · Oct / Apr',
          minGradeCutoff: '2.30',
          admissionType: 'nc-free',
        },
        {
          id: 'u-4c',
          universityName: 'University of Padua',
          programTitle: 'M.Sc. Computer Science',
          country: 'Italy',
          institutionType: 'Public',
          englishOrMoi: 'MOI Accepted',
          cutoffAndTuition: 'Min 70% · €2,600/yr',
          intake: 'Sep',
          universityMatchScore: 88,
          englishAndCutoff: 'MOI Accepted · Min 70%',
          moiAccepted: true,
          tuitionAndIntakes: '€2,600/yr · Sep Intake',
          minGradeCutoff: '23/30',
          admissionType: 'nc-free',
        },
      ],
    },
    {
      id: 'prog-2',
      rank: 2,
      programTitle: 'M.Sc. Artificial Intelligence & Data Engineering',
      matchPercent: 91,
      degreeLevel: "Master's (Direct Consecutive)",
      whyYouQualify: [
        'Grade A in CS-471 Machine Learning & Neural Architectures combined with 16.9 ECTS in Mathematics & Statistics (MATH-222 Linear Algebra A, MATH-361 Probability B+).',
        'Applied PyTorch edge-vision internship at CARE Engineering Research Center (94.2% F1 benchmark) strengthens admission essays and research lab fit.',
      ],
      studyGapOrMoiNote: 'High acceptance rate across public European & Malaysian AI departments with zero gap penalty.',
      universities: [
        {
          id: 'u-5',
          universityName: 'University of Bologna',
          programTitle: 'M.Sc. Artificial Intelligence',
          country: 'Italy',
          institutionType: 'Public',
          englishOrMoi: 'MOI Accepted',
          cutoffAndTuition: 'Min 24/30 · €1,500–€3,000/yr',
          intake: 'Sep',
          universityMatchScore: 91,
          englishAndCutoff: 'IELTS 6.0 / MOI Accepted · Min 24/30',
          moiAccepted: true,
          tuitionAndIntakes: '€1,500–€3,000/yr · Sep Intake',
          minGradeCutoff: '24/30',
          admissionType: 'nc-free',
        },
        {
          id: 'u-6',
          universityName: 'FAU Erlangen-Nürnberg',
          programTitle: 'M.Sc. Artificial Intelligence',
          country: 'Germany',
          institutionType: 'Public',
          englishOrMoi: 'IELTS 6.0 / MOI',
          cutoffAndTuition: 'Cutoff 2.5 · €0 Tuition',
          intake: 'Oct / Apr',
          universityMatchScore: 90,
          englishAndCutoff: 'IELTS 6.0 / MOI Accepted · Cutoff 2.50',
          moiAccepted: true,
          tuitionAndIntakes: '€0 Tuition (~€72 sem fee) · Oct / Apr',
          minGradeCutoff: '2.50',
          admissionType: 'nc-free',
        },
        {
          id: 'u-7',
          universityName: 'Universiti Malaya (UM)',
          programTitle: 'Master of Artificial Intelligence',
          country: 'Malaysia',
          institutionType: 'Public',
          englishOrMoi: 'MOI Accepted',
          cutoffAndTuition: 'Min 3.0 CGPA · MYR 34,000',
          intake: 'Oct / Mar',
          universityMatchScore: 89,
          englishAndCutoff: 'IELTS 6.0 / MOI Accepted · Min 3.00 CGPA',
          moiAccepted: true,
          tuitionAndIntakes: 'MYR 34,000 total (~$7,600) · Oct / Mar',
          minGradeCutoff: '3.00',
          admissionType: 'nc-free',
        },
        {
          id: 'u-7b',
          universityName: 'Politecnico di Milano',
          programTitle: 'M.Sc. Computer Science & Engineering (AI Track)',
          country: 'Italy',
          institutionType: 'Public',
          englishOrMoi: 'IELTS 6.0',
          cutoffAndTuition: 'Min 75% · €3,900/yr',
          intake: 'Sep / Feb',
          universityMatchScore: 88,
          englishAndCutoff: 'IELTS 6.0 · Min 75%',
          moiAccepted: false,
          tuitionAndIntakes: '€3,900/yr · Sep / Feb',
          minGradeCutoff: '25/30',
          admissionType: 'nc-restricted',
        },
        {
          id: 'u-7c',
          universityName: 'University of Leeds',
          programTitle: 'M.Sc. Data Science and Analytics',
          country: 'United Kingdom',
          institutionType: 'Public',
          englishOrMoi: 'IELTS 6.5',
          cutoffAndTuition: 'UK 2:1 · £31,000/yr',
          intake: 'Sep',
          universityMatchScore: 87,
          englishAndCutoff: 'IELTS 6.5 · UK 2:1',
          moiAccepted: false,
          tuitionAndIntakes: '£31,000/yr · Sep',
          minGradeCutoff: '2:1',
          admissionType: 'nc-free',
        },
        {
          id: 'u-7d',
          universityName: 'BTU Cottbus-Senftenberg',
          programTitle: 'M.Sc. Artificial Intelligence',
          country: 'Germany',
          institutionType: 'Public',
          englishOrMoi: 'IELTS 6.0',
          cutoffAndTuition: 'Cutoff 2.7 · €0 Tuition',
          intake: 'Oct / Apr',
          universityMatchScore: 86,
          englishAndCutoff: 'IELTS 6.0 · Cutoff 2.70',
          moiAccepted: false,
          tuitionAndIntakes: '€0 Tuition (~€320 sem fee) · Oct / Apr',
          minGradeCutoff: '2.70',
          admissionType: 'nc-free',
        },
      ],
    },
    {
      id: 'prog-3',
      rank: 3,
      programTitle: 'M.Sc. Software Engineering & Cloud Architecture',
      matchPercent: 86,
      degreeLevel: "Master's (Direct & Applied)",
      whyYouQualify: [
        'AWS Certified Solutions Architect credential and production Go/Kubernetes/PostgreSQL telemetry pipeline (38% p99 latency drop) map directly to applied software tracks.',
        '240.0 ECTS honours duration satisfies both 1-year UK/Dubai Master and 2-year German/Australian coursework entry rules.',
      ],
      universities: [
        {
          id: 'u-8',
          universityName: 'Heriot-Watt University Dubai',
          programTitle: 'M.Sc. Software Engineering',
          country: 'Dubai (UAE)',
          institutionType: 'Private',
          englishOrMoi: 'MOI Accepted',
          cutoffAndTuition: 'Min 55% · AED 69,500/yr',
          intake: 'Sep / Jan',
          universityMatchScore: 87,
          englishAndCutoff: 'MOI Accepted / IELTS 6.0 · Min 55%',
          moiAccepted: true,
          tuitionAndIntakes: 'AED 69,500/yr · Sep / Jan',
          minGradeCutoff: '2:2',
          admissionType: 'nc-free',
        },
        {
          id: 'u-9',
          universityName: 'University of Hertfordshire',
          programTitle: 'M.Sc. Software Engineering',
          country: 'United Kingdom',
          institutionType: 'Public',
          englishOrMoi: 'MOI Accepted',
          cutoffAndTuition: 'Min 55% · £16,450/yr',
          intake: 'Sep / Jan',
          universityMatchScore: 86,
          englishAndCutoff: 'MOI Accepted / IELTS 6.0 · Min 55%',
          moiAccepted: true,
          tuitionAndIntakes: '£16,450/yr · Sep / Jan',
          minGradeCutoff: '2:2',
          admissionType: 'nc-free',
        },
        {
          id: 'u-10',
          universityName: 'RMIT University Melbourne',
          programTitle: 'Master of Information Technology (Cloud)',
          country: 'Australia',
          institutionType: 'Public',
          englishOrMoi: 'IELTS 6.5',
          cutoffAndTuition: 'Min 65% · AUD 42,240/yr',
          intake: 'Feb / Jul',
          universityMatchScore: 85,
          englishAndCutoff: 'IELTS 6.5 · Min 65% / 2.8 CGPA',
          moiAccepted: false,
          tuitionAndIntakes: 'AUD 42,240/yr · Feb / Jul',
          minGradeCutoff: '2.80',
          admissionType: 'nc-free',
        },
        {
          id: 'u-10b',
          universityName: 'University of Stuttgart',
          programTitle: 'M.Sc. Software Engineering',
          country: 'Germany',
          institutionType: 'Public',
          englishOrMoi: 'IELTS 6.5',
          cutoffAndTuition: 'Cutoff 2.5 · €3,000/yr',
          intake: 'Oct / Apr',
          universityMatchScore: 84,
          englishAndCutoff: 'IELTS 6.5 · Cutoff 2.50',
          moiAccepted: false,
          tuitionAndIntakes: '€3,000/yr · Oct / Apr',
          minGradeCutoff: '2.50',
          admissionType: 'nc-free',
        },
        {
          id: 'u-10c',
          universityName: 'Universiti Teknologi Malaysia (UTM)',
          programTitle: 'Master of Software Engineering',
          country: 'Malaysia',
          institutionType: 'Public',
          englishOrMoi: 'MOI Accepted',
          cutoffAndTuition: 'Min 2.75 CGPA · MYR 28,000',
          intake: 'Oct / Mar',
          universityMatchScore: 84,
          englishAndCutoff: 'MOI Accepted · Min 2.75 CGPA',
          moiAccepted: true,
          tuitionAndIntakes: 'MYR 28,000 total · Oct / Mar',
          minGradeCutoff: '2.75',
          admissionType: 'nc-free',
        },
        {
          id: 'u-10d',
          universityName: 'Deakin University Melbourne',
          programTitle: 'Master of Applied Software Engineering',
          country: 'Australia',
          institutionType: 'Public',
          englishOrMoi: 'IELTS 6.5',
          cutoffAndTuition: 'Min 60% · AUD 39,400/yr',
          intake: 'Mar / Jul',
          universityMatchScore: 83,
          englishAndCutoff: 'IELTS 6.5 · Min 60%',
          moiAccepted: false,
          tuitionAndIntakes: 'AUD 39,400/yr · Mar / Jul',
          minGradeCutoff: '2.60',
          admissionType: 'nc-free',
        },
      ],
    },
    {
      id: 'prog-4',
      rank: 4,
      programTitle: 'M.Sc. Engineering Management & Digital Operations',
      matchPercent: 81,
      degreeLevel: "Master's (Interdisciplinary)",
      whyYouQualify: [
        'Blends technical B.Sc. Computer Science rigor (3.60 CGPA) with real industry delivery metrics from NordicCloud Labs.',
        'Welcomes applicants with 1–5 years of post-graduation work experience and offers flexible MOI and January/May/September intakes.',
      ],
      universities: [
        {
          id: 'u-11',
          universityName: 'Coventry University',
          programTitle: 'M.Sc. Engineering Project Management',
          country: 'United Kingdom',
          institutionType: 'Public',
          englishOrMoi: 'MOI Accepted',
          cutoffAndTuition: 'Min 55% · £18,600/yr',
          intake: 'Sep / Jan / May',
          universityMatchScore: 83,
          englishAndCutoff: 'MOI Accepted / IELTS 6.5 · Min 55%',
          moiAccepted: true,
          tuitionAndIntakes: '£18,600/yr · Sep / Jan / May',
          minGradeCutoff: '2:2',
          admissionType: 'nc-free',
        },
        {
          id: 'u-12',
          universityName: 'Middlesex University Dubai',
          programTitle: 'M.Sc. Engineering Management',
          country: 'Dubai (UAE)',
          institutionType: 'Private',
          englishOrMoi: 'MOI Accepted',
          cutoffAndTuition: 'Min 55% · AED 62,000/yr',
          intake: 'Sep / Jan',
          universityMatchScore: 82,
          englishAndCutoff: 'MOI Accepted / IELTS 6.0 · Min 55%',
          moiAccepted: true,
          tuitionAndIntakes: 'AED 62,000/yr · Sep / Jan',
          minGradeCutoff: '2:2',
          admissionType: 'nc-free',
        },
        {
          id: 'u-13',
          universityName: 'Asia Pacific University (APU)',
          programTitle: 'M.Sc. Technology Management',
          country: 'Malaysia',
          institutionType: 'Private',
          englishOrMoi: 'MOI Accepted',
          cutoffAndTuition: 'Min 2.5 CGPA · MYR 39,000',
          intake: 'Rolling',
          universityMatchScore: 81,
          englishAndCutoff: 'MOI Accepted / IELTS 6.0 · Min 2.50 CGPA',
          moiAccepted: true,
          tuitionAndIntakes: 'MYR 39,000 total (~$8,700) · Rolling',
          minGradeCutoff: '2.50',
          admissionType: 'nc-free',
        },
        {
          id: 'u-13b',
          universityName: 'University of Greenwich',
          programTitle: 'M.Sc. Engineering Management',
          country: 'United Kingdom',
          institutionType: 'Public',
          englishOrMoi: 'MOI Accepted',
          cutoffAndTuition: 'Min 55% · £17,450/yr',
          intake: 'Sep / Jan',
          universityMatchScore: 80,
          englishAndCutoff: 'MOI Accepted · Min 55%',
          moiAccepted: true,
          tuitionAndIntakes: '£17,450/yr · Sep / Jan',
          minGradeCutoff: '2:2',
          admissionType: 'nc-free',
        },
        {
          id: 'u-13c',
          universityName: 'Politecnico di Torino',
          programTitle: 'M.Sc. Engineering and Management',
          country: 'Italy',
          institutionType: 'Public',
          englishOrMoi: 'IELTS 5.5',
          cutoffAndTuition: 'Min 70% · €2,600/yr',
          intake: 'Sep',
          universityMatchScore: 79,
          englishAndCutoff: 'IELTS 5.5 · Min 70%',
          moiAccepted: false,
          tuitionAndIntakes: '€2,600/yr · Sep',
          minGradeCutoff: '24/30',
          admissionType: 'nc-free',
        },
        {
          id: 'u-13d',
          universityName: 'Swinburne University of Technology',
          programTitle: 'Master of Engineering Science (Management)',
          country: 'Australia',
          institutionType: 'Public',
          englishOrMoi: 'IELTS 6.5',
          cutoffAndTuition: 'Min 60% · AUD 40,800/yr',
          intake: 'Feb / Aug',
          universityMatchScore: 78,
          englishAndCutoff: 'IELTS 6.5 · Min 60%',
          moiAccepted: false,
          tuitionAndIntakes: 'AUD 40,800/yr · Feb / Aug',
          minGradeCutoff: '2.60',
          admissionType: 'nc-free',
        },
      ],
    },
    {
      id: 'prog-5',
      rank: 5,
      programTitle: 'M.Sc. Bioinformatics & Computational Biology',
      matchPercent: 77,
      degreeLevel: "Master's (Interdisciplinary)",
      whyYouQualify: [
        'Earned Grade A in BIO-210 Computational Biology & Bioinformatics alongside strong Python, PyTorch, and statistical modeling credits.',
        'Ideal secondary niche with lower NC competition than pure Computer Science in Germany and Italy.',
      ],
      universities: [
        {
          id: 'u-14',
          universityName: 'Saarland University',
          programTitle: 'M.Sc. Bioinformatics',
          country: 'Germany',
          institutionType: 'Public',
          englishOrMoi: 'IELTS 6.5',
          cutoffAndTuition: 'Cutoff 2.5 · €0 Tuition',
          intake: 'Oct / Apr',
          universityMatchScore: 79,
          englishAndCutoff: 'IELTS 6.5 · Cutoff 2.50 (Subject Match)',
          moiAccepted: false,
          tuitionAndIntakes: '€0 Tuition (~€300 sem fee) · Oct / Apr',
          minGradeCutoff: '2.50',
          admissionType: 'nc-restricted',
        },
        {
          id: 'u-15',
          universityName: 'University of Milan',
          programTitle: 'M.Sc. Bioinformatics for Computational Genomics',
          country: 'Italy',
          institutionType: 'Public',
          englishOrMoi: 'MOI Accepted',
          cutoffAndTuition: 'Min 23/30 · €1,200–€2,600/yr',
          intake: 'Sep',
          universityMatchScore: 78,
          englishAndCutoff: 'IELTS 6.0 / MOI Accepted · Min 23/30',
          moiAccepted: true,
          tuitionAndIntakes: '€1,200–€2,600/yr · Sep Intake',
          minGradeCutoff: '23/30',
          admissionType: 'nc-free',
        },
        {
          id: 'u-16',
          universityName: 'University of Queensland',
          programTitle: 'Master of Bioinformatics',
          country: 'Australia',
          institutionType: 'Public',
          englishOrMoi: 'IELTS 6.5',
          cutoffAndTuition: 'Min 3.0 CGPA · AUD 48,160/yr',
          intake: 'Feb / Jul',
          universityMatchScore: 77,
          englishAndCutoff: 'IELTS 6.5 · Min 3.00 CGPA',
          moiAccepted: false,
          tuitionAndIntakes: 'AUD 48,160/yr · Feb / Jul',
          minGradeCutoff: '3.00',
          admissionType: 'nc-free',
        },
        {
          id: 'u-16b',
          universityName: 'University of Tübingen',
          programTitle: 'M.Sc. Bioinformatics',
          country: 'Germany',
          institutionType: 'Public',
          englishOrMoi: 'IELTS 6.5',
          cutoffAndTuition: 'Cutoff 2.5 · €3,000/yr',
          intake: 'Oct / Apr',
          universityMatchScore: 76,
          englishAndCutoff: 'IELTS 6.5 · Cutoff 2.50',
          moiAccepted: false,
          tuitionAndIntakes: '€3,000/yr · Oct / Apr',
          minGradeCutoff: '2.50',
          admissionType: 'nc-free',
        },
        {
          id: 'u-16c',
          universityName: 'University of Birmingham',
          programTitle: 'M.Sc. Bioinformatics',
          country: 'United Kingdom',
          institutionType: 'Public',
          englishOrMoi: 'IELTS 6.5',
          cutoffAndTuition: 'UK 2:1 · £29,340/yr',
          intake: 'Sep',
          universityMatchScore: 75,
          englishAndCutoff: 'IELTS 6.5 · UK 2:1',
          moiAccepted: false,
          tuitionAndIntakes: '£29,340/yr · Sep',
          minGradeCutoff: '2:1',
          admissionType: 'nc-free',
        },
        {
          id: 'u-16d',
          universityName: 'University of Verona',
          programTitle: 'M.Sc. Medical Bioinformatics',
          country: 'Italy',
          institutionType: 'Public',
          englishOrMoi: 'MOI Accepted',
          cutoffAndTuition: 'Min 70% · €1,800/yr',
          intake: 'Sep',
          universityMatchScore: 74,
          englishAndCutoff: 'MOI Accepted · Min 70%',
          moiAccepted: true,
          tuitionAndIntakes: '€1,800/yr · Sep',
          minGradeCutoff: '23/30',
          admissionType: 'nc-free',
        },
      ],
    },
    {
      id: 'prog-6',
      rank: 6,
      programTitle: 'M.Sc. Technology Management & Applied Analytics (Fast-Track Pathway)',
      matchPercent: 69,
      degreeLevel: "Master's (Conversion / Pathway)",
      whyYouQualify: [
        'Fast-track admission with MOI waivers and rolling intakes—ideal safety hedge if applying late or bridging toward European/Gulf tech management roles.',
        'Accepts diverse computing and engineering backgrounds with minimal prerequisite module friction.',
      ],
      universities: [
        {
          id: 'u-17',
          universityName: 'SRH Berlin University of Applied Sciences',
          programTitle: 'M.Sc. Computer Science — Big Data & AI',
          country: 'Germany',
          institutionType: 'Private',
          englishOrMoi: 'MOI Accepted',
          cutoffAndTuition: 'Flexible · €11,500/yr',
          intake: 'Oct / Apr',
          universityMatchScore: 71,
          englishAndCutoff: 'MOI Accepted / IELTS 6.5 · Flexible Cutoff',
          moiAccepted: true,
          tuitionAndIntakes: '€11,500/yr · Oct / Apr',
          minGradeCutoff: '3.00',
          admissionType: 'nc-free',
        },
        {
          id: 'u-18',
          universityName: 'University of Wollongong in Dubai (UOWD)',
          programTitle: 'Master of Information Technology Management',
          country: 'Dubai (UAE)',
          institutionType: 'Private',
          englishOrMoi: 'MOI Accepted',
          cutoffAndTuition: 'Min 2.5 CGPA · AED 74,000',
          intake: 'Sep / Jan / May',
          universityMatchScore: 70,
          englishAndCutoff: 'MOI Accepted / IELTS 6.0 · Min 2.50 CGPA',
          moiAccepted: true,
          tuitionAndIntakes: 'AED 74,000 total · Sep / Jan / May',
          minGradeCutoff: '2.50',
          admissionType: 'nc-free',
        },
        {
          id: 'u-19',
          universityName: 'Taylor’s University',
          programTitle: 'Master of Applied Computing',
          country: 'Malaysia',
          institutionType: 'Private',
          englishOrMoi: 'MOI Accepted',
          cutoffAndTuition: 'Min 2.5 CGPA · MYR 46,000',
          intake: 'Feb / Jun / Sep',
          universityMatchScore: 69,
          englishAndCutoff: 'MOI Accepted / IELTS 6.0 · Min 2.50 CGPA',
          moiAccepted: true,
          tuitionAndIntakes: 'MYR 46,000 total · Feb / Jun / Sep',
          minGradeCutoff: '2.50',
          admissionType: 'nc-free',
        },
        {
          id: 'u-19b',
          universityName: 'GISMA University of Applied Sciences',
          programTitle: 'M.Sc. Data Science, AI & Digital Business',
          country: 'Germany',
          institutionType: 'Private',
          englishOrMoi: 'MOI Accepted',
          cutoffAndTuition: 'Min 55% · €15,500/yr',
          intake: 'Oct / Jan / Apr',
          universityMatchScore: 68,
          englishAndCutoff: 'MOI Accepted · Min 55%',
          moiAccepted: true,
          tuitionAndIntakes: '€15,500/yr · Oct / Jan / Apr',
          minGradeCutoff: '3.00',
          admissionType: 'nc-free',
        },
        {
          id: 'u-19c',
          universityName: 'University of East London',
          programTitle: 'M.Sc. Computing & Applied Analytics',
          country: 'United Kingdom',
          institutionType: 'Public',
          englishOrMoi: 'MOI Accepted',
          cutoffAndTuition: 'Min 55% · £15,960/yr',
          intake: 'Sep / Jan / May',
          universityMatchScore: 67,
          englishAndCutoff: 'MOI Accepted · Min 55%',
          moiAccepted: true,
          tuitionAndIntakes: '£15,960/yr · Sep / Jan / May',
          minGradeCutoff: '2:2',
          admissionType: 'nc-free',
        },
        {
          id: 'u-19d',
          universityName: 'Torrens University Australia',
          programTitle: 'Master of Software Engineering (Cloud)',
          country: 'Australia',
          institutionType: 'Private',
          englishOrMoi: 'IELTS 6.5',
          cutoffAndTuition: 'Min 55% · AUD 31,400/yr',
          intake: 'Feb / Jun / Sep',
          universityMatchScore: 66,
          englishAndCutoff: 'IELTS 6.5 · Min 55%',
          moiAccepted: false,
          tuitionAndIntakes: 'AUD 31,400/yr · Feb / Jun / Sep',
          minGradeCutoff: '2.50',
          admissionType: 'nc-free',
        },
      ],
    },
  ];

  const recommendations = sortAndFilterRecommendations(rawPrograms, filters);

  return {
    generatedAt: new Date().toISOString(),
    fromCache: false,
    modelUsed: 'demo-preview',
    filtersApplied: filters,
    detectedProfile: {
      studentName: sampleReport.studentName,
      degreeAndMarks: 'B.Sc. Computer Science (4-Year Honours) · 3.60 / 4.00 CGPA (84.5%)',
      graduationYear: '2025',
      studyGapSummary: '1 Year (Employed Full-Time · Zero Unexplained Gap)',
      keyStrengths: [
        'Distributed Systems (206.3 ECTS CS)',
        'Machine Learning & PyTorch',
        'Linear Algebra & Statistics (16.9 ECTS)',
        'Go / Kubernetes Production Telemetry',
      ],
      workExperienceSummary:
        'Junior Distributed Systems Engineer at NordicCloud Labs (Jul 2025–Present) + ML Intern at CARE',
      recommendedLevel: "Master's (Direct Consecutive & Applied)",
      intakeMode: 'combined',
      estimatedGermanGrade: '1.40 (Sehr Gut)',
      totalEctsEstimate: 240.0,
    },
    recommendations,
    parsedCourses: sampleReport.courses,
  };
}

/**
 * Deterministic expansion batch for demo preview when "+ Load More Courses & Universities"
 * is clicked without a live uploaded document.
 */
export function createSampleExpandedPrograms(
  batchIndex = 1,
): CourseFinderProgramRecommendation[] {
  const suffix = `exp${batchIndex}`;
  return [
    {
      id: `prog-${suffix}-1`,
      rank: 7,
      programTitle: 'M.Sc. Cybersecurity & Network Defense',
      matchPercent: 84,
      degreeLevel: "Master's (Direct Consecutive)",
      whyYouQualify: [
        'Strong Operating Systems (CS-330 B+), Computer Networks & Distributed Systems thesis meet EU/UK cybersecurity prerequisite credits.',
        'Production telemetry & cloud infrastructure security experience at NordicCloud Labs boosts practical lab readiness.',
      ],
      universities: [
        {
          id: `u-${suffix}-1`,
          universityName: 'TU Darmstadt',
          programTitle: 'M.Sc. IT Security',
          country: 'Germany',
          institutionType: 'Public',
          englishOrMoi: 'IELTS 6.5',
          cutoffAndTuition: 'Cutoff 2.5 · €0 Tuition',
          intake: 'Oct / Apr',
          universityMatchScore: 86,
          englishAndCutoff: 'IELTS 6.5 · Cutoff 2.50',
          moiAccepted: false,
          tuitionAndIntakes: '€0 Tuition · Oct / Apr',
          minGradeCutoff: '2.50',
          admissionType: 'nc-free',
        },
        {
          id: `u-${suffix}-2`,
          universityName: 'University of Trento',
          programTitle: 'M.Sc. Cybersecurity',
          country: 'Italy',
          institutionType: 'Public',
          englishOrMoi: 'MOI Accepted',
          cutoffAndTuition: 'Min 75% · €1,500–€3,300/yr',
          intake: 'Sep',
          universityMatchScore: 85,
          englishAndCutoff: 'MOI Accepted · Min 75%',
          moiAccepted: true,
          tuitionAndIntakes: '€1,500–€3,300/yr · Sep',
          minGradeCutoff: '24/30',
          admissionType: 'nc-free',
        },
        {
          id: `u-${suffix}-3`,
          universityName: 'University of Southampton',
          programTitle: 'M.Sc. Cyber Security',
          country: 'United Kingdom',
          institutionType: 'Public',
          englishOrMoi: 'IELTS 6.5',
          cutoffAndTuition: 'UK 2:1 · £31,500/yr',
          intake: 'Sep',
          universityMatchScore: 84,
          englishAndCutoff: 'IELTS 6.5 · UK 2:1',
          moiAccepted: false,
          tuitionAndIntakes: '£31,500/yr · Sep',
          minGradeCutoff: '2:1',
          admissionType: 'nc-free',
        },
        {
          id: `u-${suffix}-4`,
          universityName: 'Monash University Malaysia',
          programTitle: 'Master of Cybersecurity',
          country: 'Malaysia',
          institutionType: 'Private',
          englishOrMoi: 'MOI Accepted',
          cutoffAndTuition: 'Min 2.75 CGPA · MYR 52,000',
          intake: 'Feb / Jul',
          universityMatchScore: 83,
          englishAndCutoff: 'MOI Accepted · Min 2.75 CGPA',
          moiAccepted: true,
          tuitionAndIntakes: 'MYR 52,000 total · Feb / Jul',
          minGradeCutoff: '2.75',
          admissionType: 'nc-free',
        },
        {
          id: `u-${suffix}-5`,
          universityName: 'Macquarie University Sydney',
          programTitle: 'Master of Cyber Security',
          country: 'Australia',
          institutionType: 'Public',
          englishOrMoi: 'IELTS 6.5',
          cutoffAndTuition: 'Min 65% · AUD 43,400/yr',
          intake: 'Feb / Jul',
          universityMatchScore: 82,
          englishAndCutoff: 'IELTS 6.5 · Min 65%',
          moiAccepted: false,
          tuitionAndIntakes: 'AUD 43,400/yr · Feb / Jul',
          minGradeCutoff: '2.70',
          admissionType: 'nc-free',
        },
        {
          id: `u-${suffix}-6`,
          universityName: 'Rochester Institute of Technology Dubai',
          programTitle: 'M.Sc. Computing Security',
          country: 'Dubai (UAE)',
          institutionType: 'Private',
          englishOrMoi: 'MOI Accepted',
          cutoffAndTuition: 'Min 2.8 CGPA · AED 78,000',
          intake: 'Sep / Jan',
          universityMatchScore: 81,
          englishAndCutoff: 'MOI Accepted · Min 2.80 CGPA',
          moiAccepted: true,
          tuitionAndIntakes: 'AED 78,000 total · Sep / Jan',
          minGradeCutoff: '2.80',
          admissionType: 'nc-free',
        },
      ],
    },
    {
      id: `prog-${suffix}-2`,
      rank: 8,
      programTitle: 'M.Sc. Human-Centered Computing & Interactive Systems',
      matchPercent: 79,
      degreeLevel: "Master's (Applied)",
      whyYouQualify: [
        'Full 240.0 ECTS honours CS foundation covers software engineering, algorithms, and systems design.',
        'Lower applicant-to-seat competition across German & Italian public technical faculties.',
      ],
      universities: [
        {
          id: `u-${suffix}-7`,
          universityName: 'University of Siegen',
          programTitle: 'M.Sc. Human Computer Interaction',
          country: 'Germany',
          institutionType: 'Public',
          englishOrMoi: 'IELTS 6.0 / MOI',
          cutoffAndTuition: 'Cutoff 2.7 · €0 Tuition',
          intake: 'Oct / Apr',
          universityMatchScore: 81,
          englishAndCutoff: 'IELTS 6.0 / MOI · Cutoff 2.70',
          moiAccepted: true,
          tuitionAndIntakes: '€0 Tuition · Oct / Apr',
          minGradeCutoff: '2.70',
          admissionType: 'nc-free',
        },
        {
          id: `u-${suffix}-8`,
          universityName: 'University of Pisa',
          programTitle: 'M.Sc. Computer Science & Networking',
          country: 'Italy',
          institutionType: 'Public',
          englishOrMoi: 'MOI Accepted',
          cutoffAndTuition: 'Min 70% · €2,400/yr',
          intake: 'Sep',
          universityMatchScore: 80,
          englishAndCutoff: 'MOI Accepted · Min 70%',
          moiAccepted: true,
          tuitionAndIntakes: '€2,400/yr · Sep',
          minGradeCutoff: '23/30',
          admissionType: 'nc-free',
        },
        {
          id: `u-${suffix}-9`,
          universityName: 'University of York',
          programTitle: 'M.Sc. Human-Centred Interactive Technologies',
          country: 'United Kingdom',
          institutionType: 'Public',
          englishOrMoi: 'IELTS 6.5',
          cutoffAndTuition: 'UK 2:1 · £28,800/yr',
          intake: 'Sep',
          universityMatchScore: 79,
          englishAndCutoff: 'IELTS 6.5 · UK 2:1',
          moiAccepted: false,
          tuitionAndIntakes: '£28,800/yr · Sep',
          minGradeCutoff: '2:1',
          admissionType: 'nc-free',
        },
        {
          id: `u-${suffix}-10`,
          universityName: 'Universiti Sains Malaysia (USM)',
          programTitle: 'M.Sc. Computer Science (Interactive Media)',
          country: 'Malaysia',
          institutionType: 'Public',
          englishOrMoi: 'MOI Accepted',
          cutoffAndTuition: 'Min 2.75 CGPA · MYR 26,000',
          intake: 'Oct / Mar',
          universityMatchScore: 78,
          englishAndCutoff: 'MOI Accepted · Min 2.75 CGPA',
          moiAccepted: true,
          tuitionAndIntakes: 'MYR 26,000 total · Oct / Mar',
          minGradeCutoff: '2.75',
          admissionType: 'nc-free',
        },
        {
          id: `u-${suffix}-11`,
          universityName: 'Queensland University of Technology (QUT)',
          programTitle: 'Master of Information Technology (CS)',
          country: 'Australia',
          institutionType: 'Public',
          englishOrMoi: 'IELTS 6.5',
          cutoffAndTuition: 'Min 60% · AUD 38,600/yr',
          intake: 'Feb / Jul',
          universityMatchScore: 77,
          englishAndCutoff: 'IELTS 6.5 · Min 60%',
          moiAccepted: false,
          tuitionAndIntakes: 'AUD 38,600/yr · Feb / Jul',
          minGradeCutoff: '2.60',
          admissionType: 'nc-free',
        },
        {
          id: `u-${suffix}-12`,
          universityName: 'University of Birmingham Dubai',
          programTitle: 'M.Sc. Computer Science',
          country: 'Dubai (UAE)',
          institutionType: 'Private',
          englishOrMoi: 'MOI Accepted',
          cutoffAndTuition: 'UK 2:1 · AED 135,000',
          intake: 'Sep',
          universityMatchScore: 76,
          englishAndCutoff: 'MOI Accepted · UK 2:1',
          moiAccepted: true,
          tuitionAndIntakes: 'AED 135,000 · Sep',
          minGradeCutoff: '2:1',
          admissionType: 'nc-free',
        },
      ],
    },
  ];
}

/**
 * Deterministic CV-Only sample session (no transcript uploaded yet) to verify
 * Case B: queueing selected universities and transitioning to EvaluationWizard with banner.
 */
export function createSampleCvOnlyCourseFinderSession(
  overrideFilters?: Partial<CourseFinderFilters>,
): CourseFinderResult {
  const base = createSampleCourseFinderSession(overrideFilters);
  return {
    ...base,
    parsedCourses: undefined,
    sourceEvaluationId: undefined,
    detectedProfile: {
      ...base.detectedProfile,
      intakeMode: 'cv-only',
    },
  };
}

