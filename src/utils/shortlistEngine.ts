import {
  computeEligibilityScorecard,
  enforceUniqueCourseAssignments,
  type EligibilityScorecardSummary,
} from './eligibilityAudit';
import {
  convertCountryProfile,
  evaluateGradeAgainstCutoff,
  type CountryGradeProfile,
  type CutoffEvaluationResult,
} from './gradingEngine';
import type {
  AdmissionType,
  EligibilityAuditState,
  EvaluationReport,
  ShortlistVerdictTier,
  UniversityShortlistItem,
} from '../types/evaluation';

export interface EvaluatedShortlistRow {
  rank: number;
  isConfigured: boolean;
  item: UniversityShortlistItem;
  scorecard: EligibilityScorecardSummary;
  countryProfile: CountryGradeProfile;
  cutoffResult: CutoffEvaluationResult;
  subjectMatchSummary: string;
  riskFlags: string[];
  readinessScore: number | null;
  verdictTier: ShortlistVerdictTier;
  verdictBadgeLabel: string;
}

export interface ShortlistPortfolioBuckets {
  safeApplications: EvaluatedShortlistRow[];
  borderlineApplications: EvaluatedShortlistRow[];
  notRecommendedApplications: EvaluatedShortlistRow[];
}

export interface ShortlistComparisonMatrix {
  rows: EvaluatedShortlistRow[];
  allItems: EvaluatedShortlistRow[];
  portfolio: ShortlistPortfolioBuckets;
}

export function createShortlistItem(
  defaultCountry = 'Germany',
  partial?: Partial<UniversityShortlistItem>,
): UniversityShortlistItem {
  return {
    id: partial?.id || `uni-${Date.now()}-${Math.floor(100 + Math.random() * 899)}`,
    universityName: partial?.universityName ?? '',
    programTitle: partial?.programTitle ?? '',
    programUrl: partial?.programUrl ?? '',
    targetCountry: partial?.targetCountry || defaultCountry || 'Germany',
    admissionType: partial?.admissionType || 'auto',
    admissionTypeSource: partial?.admissionTypeSource,
    minGradeCutoff: partial?.minGradeCutoff ?? '',
    cutoffSource: partial?.cutoffSource,
    languageRequirement: partial?.languageRequirement ?? '',
    moiMentioned: Boolean(partial?.moiMentioned),
    intakeLabel: partial?.intakeLabel ?? '',
    applicationOpens: partial?.applicationOpens ?? '',
    applicationDeadline: partial?.applicationDeadline ?? '',
    submissionPortal: partial?.submissionPortal ?? '',
    tuitionSummary: partial?.tuitionSummary ?? '',
    matchOrigin: partial?.matchOrigin,
    cachedAt: partial?.cachedAt,
    rawCriteriaText: partial?.rawCriteriaText ?? '',
    requirements: Array.isArray(partial?.requirements) ? partial.requirements : [],
  };
}

const PORTAL_PLACEHOLDER_PATTERN =
  /^(?:check\s*(?:official\s*)?portal|verify(?:\s+on)?\s*(?:official\s*)?portal|see\s*(?:official\s*)?portal|next\s+available\s+intake|tbd|tba|n\/a|none|unknown|varies(?:\s+by\s+intake)?)$/i;

export function isPortalPlaceholder(value?: string): boolean {
  const clean = (value || '').trim();
  if (!clean) return true;
  return PORTAL_PLACEHOLDER_PATTERN.test(clean);
}

/**
 * Normalizes verbose paragraphs into a concise standardized institutional tag (<= maxLen)
 * strictly on clean clause or word boundaries — never slicing mid-word and never appending "..." or "…".
 */
export function condenseTag(raw: string, maxLen = 45): string {
  const singleLine = raw
    .replace(/[\r\n]+/g, ' ')
    .replace(/(?:\.{2,}|…)+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[\s,;:\-–—·/|(\[]+$/g, '')
    .trim();
  if (!singleLine) return '';
  if (singleLine.length <= maxLen) return singleLine;

  // Prefer first concise clause before a sentence break if it fits cleanly
  const firstSentence = singleLine.split(/(?<=[.!?])\s+/)[0]?.trim() || singleLine;
  if (firstSentence.length <= maxLen) {
    return firstSentence.replace(/[\s,;:\-–—·/|(\[]+$/g, '').trim();
  }

  // Try accumulating complete delimiter-separated clauses
  const clauses = singleLine
    .split(/\s*(?:·|;|\||—)\s*/)
    .map((c) => c.trim())
    .filter(Boolean);
  if (clauses.length > 1 && clauses[0].length <= maxLen) {
    let acc = clauses[0];
    for (let i = 1; i < clauses.length; i += 1) {
      const next = `${acc} · ${clauses[i]}`;
      if (next.length <= maxLen) {
        acc = next;
      } else {
        break;
      }
    }
    return acc.replace(/[\s,;:\-–—·/|(\[]+$/g, '').trim();
  }

  // Fall back to clean word-boundary trimming (never cut inside a word, never add ellipsis)
  const words = singleLine.split(' ');
  let built = '';
  for (const word of words) {
    const candidate = built ? `${built} ${word}` : word;
    if (candidate.length > maxLen) break;
    built = candidate;
  }

  let cleaned = (built || words[0]).trim();
  // Remove dangling trailing connectors/punctuation left at the end of a trimmed phrase
  cleaned = cleaned
    .replace(/\s+(?:and|or|for|of|with|in|to|at|via|by|from|the|a|an|on|per|before|until)$/i, '')
    .replace(/[\s,;:\-–—·/|(\[]+$/g, '')
    .trim();

  // Close any unclosed opening parenthesis cleanly by removing trailing partial parenthetical
  const openParens = (cleaned.match(/\(/g) || []).length;
  const closeParens = (cleaned.match(/\)/g) || []).length;
  if (openParens > closeParens) {
    cleaned = cleaned.replace(/\s*\([^)]*$/, '').trim();
  }

  return cleaned;
}

export function formatLanguageSummary(item: UniversityShortlistItem): string {
  const raw = (item.languageRequirement || '')
    .replace(/(?:\.{2,}|…)+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!raw || isPortalPlaceholder(raw)) {
    return item.moiMentioned ? 'MOI Accepted · Check Portal' : 'Check Official Portal';
  }

  let base = raw;
  // Condense multi-sentence language walls into standardized IELTS / TOEFL / CEFR tag
  if (raw.length > 45) {
    const tokens: string[] = [];
    const ielts = raw.match(/ielts\s*(?:academic)?\s*[:\-]?\s*(\d(?:\.\d)?)/i);
    const toefl = raw.match(/toefl\s*(?:ibt)?\s*[:\-]?\s*(\d{2,3})/i);
    const cefr = raw.match(/\b(A1|A2|B1|B2|C1|C2)\b/i);
    const noGerman = /no\s+german|german\s+(?:not\s+required|optional)/i.test(raw);
    if (ielts) tokens.push(`IELTS ${ielts[1]}`);
    if (toefl && tokens.length < 2) tokens.push(`TOEFL ${toefl[1]}`);
    if (cefr && tokens.length < 2) tokens.push(`CEFR ${cefr[1].toUpperCase()}`);
    if (tokens.length > 0) {
      base = `${tokens.join(' / ')}${noGerman ? ' (No German)' : ''}`;
    } else {
      base = condenseTag(raw, 45);
    }
  }

  if (item.moiMentioned && !/\bmoi\b|medium of instruction/i.test(base)) {
    const withMoi = `${base} · MOI noted`;
    return withMoi.length <= 45 ? withMoi : condenseTag(`${base} · MOI`, 45);
  }
  return condenseTag(base, 45);
}

function extractConciseDeadlineTokens(raw: string): string {
  const monthPat =
    '(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)';
  const dateRegex = new RegExp(
    `\\b(?:(\\d{1,2})\\s+(${monthPat})|(${monthPat})\\s+(\\d{1,2}))\\b`,
    'gi',
  );
  const matches: string[] = [];
  let m: RegExpExecArray | null = dateRegex.exec(raw);
  while (m && matches.length < 2) {
    const day = m[1] || m[4];
    const mon = (m[2] || m[3]).slice(0, 3);
    const formatted = `${day} ${mon.charAt(0).toUpperCase()}${mon.slice(1).toLowerCase()}`;
    if (!matches.includes(formatted)) {
      matches.push(formatted);
    }
    m = dateRegex.exec(raw);
  }
  return matches.join(' · ');
}

export function formatTimelineSummary(item: UniversityShortlistItem): string {
  const opensRaw = (item.applicationOpens || '').replace(/(?:\.{2,}|…)+/g, ' ').trim();
  const deadlineRaw = (item.applicationDeadline || '').replace(/(?:\.{2,}|…)+/g, ' ').trim();
  const intakeRaw = (item.intakeLabel || '').replace(/(?:\.{2,}|…)+/g, ' ').trim();

  const opens = isPortalPlaceholder(opensRaw) ? '' : condenseTag(opensRaw, 22);
  let deadline = '';
  if (!isPortalPlaceholder(deadlineRaw)) {
    if (deadlineRaw.length > 45) {
      const extractedDates = extractConciseDeadlineTokens(deadlineRaw);
      deadline = extractedDates || condenseTag(deadlineRaw, 45);
    } else {
      deadline = condenseTag(deadlineRaw, 45);
    }
  }
  const intake = isPortalPlaceholder(intakeRaw) ? '' : condenseTag(intakeRaw, 24);

  if (opens && deadline) {
    const combined = `Opens ${opens} · Deadline ${deadline}`;
    if (combined.length <= 45) return combined;
    const compact = `${opens} – ${deadline}`;
    return compact.length <= 45 ? compact : condenseTag(deadline, 45);
  }
  if (deadline) {
    // If already formatted as a concise standardized deadline tag (e.g. "15 Jul (Win) · 15 Jan (Sum)")
    if (/\((?:win|sum|fall|spr)/i.test(deadline) || deadline.includes('·')) {
      return condenseTag(deadline, 45);
    }
    const base = `Deadline ${deadline}${intake ? ` (${intake})` : ''}`;
    return base.length <= 45 ? base : condenseTag(`Deadline ${deadline}`, 45);
  }
  if (opens) {
    const base = `Opens ${opens}${intake ? ` (${intake})` : ''}`;
    return base.length <= 45 ? base : condenseTag(`Opens ${opens}`, 45);
  }
  if (intake) {
    return condenseTag(`${intake} · Check Official Portal`, 45);
  }
  return 'Check Official Portal';
}

function normalizeAdmissionType(value: unknown): AdmissionType {
  if (value === 'nc-restricted') return 'nc-restricted';
  if (value === 'nc-free') return 'nc-free';
  return 'auto';
}

export function normalizeEligibilityAuditState(
  audit: EligibilityAuditState | undefined,
  defaultCountry = 'Germany',
): EligibilityAuditState {
  if (!audit) {
    return {
      targetProgramName: '',
      rawCriteriaText: '',
      includeInPdf: false,
      requirements: [],
      shortlist: [],
    };
  }

  if (Array.isArray(audit.shortlist)) {
    return {
      ...audit,
      shortlist: audit.shortlist.map((item) => ({
        ...item,
        programUrl: item.programUrl ?? '',
        targetCountry: item.targetCountry || defaultCountry,
        admissionType: normalizeAdmissionType(item.admissionType),
        admissionTypeSource: item.admissionTypeSource,
        minGradeCutoff: item.minGradeCutoff ?? '',
        cutoffSource: item.cutoffSource,
        languageRequirement: item.languageRequirement ?? '',
        moiMentioned: Boolean(item.moiMentioned),
        intakeLabel: item.intakeLabel ?? '',
        applicationOpens: item.applicationOpens ?? '',
        applicationDeadline: item.applicationDeadline ?? '',
        submissionPortal: item.submissionPortal ?? '',
        tuitionSummary: item.tuitionSummary ?? '',
        matchOrigin: item.matchOrigin,
        cachedAt: item.cachedAt,
        rawCriteriaText: item.rawCriteriaText ?? '',
        requirements: Array.isArray(item.requirements) ? item.requirements : [],
      })),
    };
  }

  // Migrate legacy single-program eligibilityAudit state seamlessly into shortlist
  const hasLegacyContent =
    Boolean(audit.targetProgramName?.trim()) ||
    Boolean(audit.rawCriteriaText?.trim()) ||
    (Array.isArray(audit.requirements) && audit.requirements.length > 0);

  if (!hasLegacyContent) {
    return {
      ...audit,
      shortlist: [],
    };
  }

  const parts = (audit.targetProgramName || '').split(/\s+[—–-]\s+/);
  const universityName = parts[0]?.trim() || 'Target University';
  const programTitle = parts.slice(1).join(' — ').trim() || audit.targetProgramName || '';

  return {
    ...audit,
    shortlist: [
      createShortlistItem(defaultCountry, {
        id: 'uni-legacy-1',
        universityName,
        programTitle,
        targetCountry: defaultCountry,
        admissionType: 'auto',
        minGradeCutoff: '',
        rawCriteriaText: audit.rawCriteriaText || '',
        requirements: audit.requirements || [],
      }),
    ],
  };
}

export function getVerdictBadgeLabel(tier: ShortlistVerdictTier): string {
  if (tier === 'PENDING') return 'Awaiting Criteria';
  if (tier === 'SAFE') return 'SAFE / HIGH CHANCE';
  if (tier === 'BORDERLINE') return 'BORDERLINE / ACTION NEEDED';
  return 'HIGH RISK / SKIP';
}

export function evaluateUniversityShortlistItem(
  item: UniversityShortlistItem,
  report: EvaluationReport,
): Omit<EvaluatedShortlistRow, 'rank'> {
  const dedupedReqs = enforceUniqueCourseAssignments(report.courses, item.requirements);
  const scorecard = computeEligibilityScorecard(report.courses, dedupedReqs);
  const countryProfile = convertCountryProfile(report.metrics, item.targetCountry);
  const cutoffResult = evaluateGradeAgainstCutoff(countryProfile, item.minGradeCutoff);

  const isConfigured = scorecard.rows.length > 0;
  if (!isConfigured) {
    return {
      isConfigured: false,
      item: {
        ...item,
        requirements: dedupedReqs,
      },
      scorecard,
      countryProfile,
      cutoffResult,
      subjectMatchSummary: 'Paste admission criteria or add subject rules to evaluate',
      riskFlags: [],
      readinessScore: null,
      verdictTier: 'PENDING',
      verdictBadgeLabel: getVerdictBadgeLabel('PENDING'),
    };
  }

  const riskFlags: string[] = [];

  // 1. Compute base subject readiness score
  let score = 95;
  let subjectMatchSummary = 'No subject rules added yet';

  const ratioSum = scorecard.rows.reduce((sum, r) => {
    if (r.requirement.requiredEcts <= 0) return sum + 1;
    return sum + Math.min(1, r.earnedEcts / r.requirement.requiredEcts);
  }, 0);
  const avgRatio = ratioSum / scorecard.rows.length;

  if (scorecard.deficitCount > 0) {
    const worstDeficit = [...scorecard.rows]
      .filter((r) => r.status === 'DEFICIT')
      .sort((a, b) => a.deltaEcts - b.deltaEcts)[0];
    subjectMatchSummary = `${worstDeficit.deltaEcts.toFixed(1)} ECTS Deficit in ${worstDeficit.requirement.subjectName}`;
    score = Math.min(62, Math.round(avgRatio * 75));
    riskFlags.push('Subject ECTS Deficit');
  } else if (scorecard.borderlineCount > 0) {
    const firstBorderline = scorecard.rows.find((r) => r.status === 'BORDERLINE');
    subjectMatchSummary = firstBorderline
      ? `${firstBorderline.deltaEcts.toFixed(1)} ECTS Borderline in ${firstBorderline.requirement.subjectName}`
      : `${scorecard.fulfilledCount}/${scorecard.rows.length} Fulfilled (${scorecard.borderlineCount} Borderline)`;
    score = Math.max(70, Math.min(86, Math.round(avgRatio * 90) - scorecard.borderlineCount * 3));
    riskFlags.push('Syllabus Proof Needed');
  } else {
    subjectMatchSummary = `${scorecard.fulfilledCount}/${scorecard.rows.length} Modules Fulfilled`;
    score = 98;
  }

  // 2. Grade cutoff & dual-scale adjustments
  if (cutoffResult.hasDualScaleRisk) {
    riskFlags.push('Dual-Scale Risk');
    score = Math.min(score - 12, 82);
  }

  if (cutoffResult.meetsCutoff === false) {
    if (cutoffResult.isBorderlineCutoff) {
      riskFlags.push('Borderline Grade Cutoff');
      score = Math.min(score - 18, 76);
    } else {
      riskFlags.push('Grade Below Cutoff');
      score = Math.min(score - 35, 52);
    }
  }

  // 3. Admission type & NC competitiveness ('auto' remains neutral until detected/chosen)
  if (item.admissionType === 'nc-restricted') {
    riskFlags.push('NC Competitive');
    const gpa = report.metrics.weightedGpa || 0;
    if (gpa < 3.0) {
      score = Math.min(score - 10, 79);
    } else if (gpa < 3.4) {
      score = Math.min(score - 4, 88);
    }
  }

  // 4. Institution recognition risk
  if (report.institutionStatus !== 'Recognized') {
    riskFlags.push('Recognition Check');
    score = Math.min(score - 15, 78);
  }

  const readinessScore = Math.max(0, Math.min(100, Math.round(score)));
  const verdictTier: ShortlistVerdictTier =
    readinessScore >= 90 ? 'SAFE' : readinessScore >= 65 ? 'BORDERLINE' : 'HIGH_RISK';

  return {
    isConfigured: true,
    item: {
      ...item,
      requirements: dedupedReqs,
    },
    scorecard,
    countryProfile,
    cutoffResult,
    subjectMatchSummary,
    riskFlags,
    readinessScore,
    verdictTier,
    verdictBadgeLabel: getVerdictBadgeLabel(verdictTier),
  };
}

export function buildShortlistComparisonMatrix(
  report: EvaluationReport,
): ShortlistComparisonMatrix {
  const normalized = normalizeEligibilityAuditState(
    report.eligibilityAudit,
    report.targetCountry,
  );
  const shortlist = normalized.shortlist ?? [];

  const evaluatedAll = shortlist.map((item) => evaluateUniversityShortlistItem(item, report));
  const configured = evaluatedAll.filter((r) => r.isConfigured);
  configured.sort((a, b) => {
    const scoreA = a.readinessScore ?? -1;
    const scoreB = b.readinessScore ?? -1;
    if (scoreB !== scoreA) {
      return scoreB - scoreA;
    }
    return b.scorecard.fulfilledCount - a.scorecard.fulfilledCount;
  });

  const rows: EvaluatedShortlistRow[] = configured.map((row, idx) => ({
    ...row,
    rank: idx + 1,
  }));

  const rankMap = new Map<string, number>();
  rows.forEach((r) => rankMap.set(r.item.id, r.rank));

  const allItems: EvaluatedShortlistRow[] = evaluatedAll.map((row) => ({
    ...row,
    rank: rankMap.get(row.item.id) ?? 0,
  }));

  return {
    rows,
    allItems,
    portfolio: {
      safeApplications: rows.filter((r) => r.verdictTier === 'SAFE'),
      borderlineApplications: rows.filter((r) => r.verdictTier === 'BORDERLINE'),
      notRecommendedApplications: rows.filter((r) => r.verdictTier === 'HIGH_RISK'),
    },
  };
}

export function formatAdmissionTypeLabel(type: AdmissionType): string {
  if (type === 'auto') return 'Auto-Detect by AI';
  return type === 'nc-restricted' ? 'NC-Restricted / Competitive' : 'NC-Free / Open Admission';
}
