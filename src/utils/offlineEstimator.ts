import {
  enforceUniqueCourseAssignments,
  getEligibleTranscriptCourses,
  matchCoursesToRequirements,
} from './eligibilityAudit';
import type {
  AdmissionType,
  CompactTranscriptCourse,
  CourseItem,
  EligibilityRequirement,
  UniversityShortlistItem,
} from '../types/evaluation';

/**
 * Compresses deduplicated passed transcript courses to a minimal ~70% smaller
 * JSON payload: [{ code, title, ects, group }].
 */
export function compressTranscriptCourses(
  courses: CourseItem[],
): CompactTranscriptCourse[] {
  return getEligibleTranscriptCourses(courses).map((c) => ({
    code: c.courseCode.trim(),
    title: c.courseTitle.trim(),
    ects: Number(c.convertedCredits.toFixed(1)),
    group: c.subjectArea.trim(),
  }));
}

/**
 * Maps AI-returned course codes (or legacy course IDs) back to unique valid CourseItem IDs.
 */
export function mapCodesOrIdsToCourseIds(
  codesOrIds: string[],
  eligibleCourses: CourseItem[],
  alreadyAssigned: Set<string>,
): string[] {
  const byId = new Map<string, CourseItem>();
  const byCode = new Map<string, CourseItem>();
  const byLooseCode = new Map<string, CourseItem>();

  for (const c of eligibleCourses) {
    byId.set(c.id, c);
    const exactCode = c.courseCode.trim().toLowerCase();
    if (exactCode && !byCode.has(exactCode)) {
      byCode.set(exactCode, c);
    }
    const looseCode = exactCode.replace(/[^a-z0-9]/g, '');
    if (looseCode && !byLooseCode.has(looseCode)) {
      byLooseCode.set(looseCode, c);
    }
  }

  const matchedIds: string[] = [];
  for (const raw of codesOrIds) {
    const token = String(raw || '').trim();
    if (!token) continue;
    const lowered = token.toLowerCase();
    const loose = lowered.replace(/[^a-z0-9]/g, '');
    const course =
      byId.get(token) || byCode.get(lowered) || (loose ? byLooseCode.get(loose) : undefined);
    if (course && !alreadyAssigned.has(course.id)) {
      alreadyAssigned.add(course.id);
      matchedIds.push(course.id);
    }
  }
  return matchedIds;
}

const DOMAIN_COUNTRY_HINTS: Array<{ pattern: RegExp; country: string }> = [
  { pattern: /\.de(?:\/|$)/i, country: 'Germany' },
  { pattern: /\.at(?:\/|$)/i, country: 'Austria' },
  { pattern: /\.it(?:\/|$)/i, country: 'Italy' },
  { pattern: /\.nl(?:\/|$)/i, country: 'Netherlands' },
  { pattern: /\.fr(?:\/|$)/i, country: 'France' },
  { pattern: /\.ac\.uk(?:\/|$)|\.uk(?:\/|$)/i, country: 'United Kingdom' },
  { pattern: /\.ch(?:\/|$)/i, country: 'Switzerland' },
  { pattern: /\.se(?:\/|$)/i, country: 'Sweden' },
  { pattern: /\.no(?:\/|$)/i, country: 'Norway' },
  { pattern: /\.fi(?:\/|$)/i, country: 'Finland' },
  { pattern: /\.dk(?:\/|$)/i, country: 'Denmark' },
  { pattern: /\.be(?:\/|$)/i, country: 'Belgium' },
  { pattern: /\.es(?:\/|$)/i, country: 'Spain' },
  { pattern: /\.pt(?:\/|$)/i, country: 'Portugal' },
  { pattern: /\.pl(?:\/|$)/i, country: 'Poland' },
  { pattern: /\.cz(?:\/|$)/i, country: 'Czechia' },
  { pattern: /\.ie(?:\/|$)/i, country: 'Ireland' },
  { pattern: /\.edu(?:\/|$)/i, country: 'United States' },
];

function inferCountryFromInput(url: string, text: string, fallback: string): string {
  for (const rule of DOMAIN_COUNTRY_HINTS) {
    if (rule.pattern.test(url)) return rule.country;
  }
  const combined = `${url} ${text}`.toLowerCase();
  if (/\bgermany\b|\bgerman\b|\buni-assist\b|\bbavarian\b/.test(combined)) return 'Germany';
  if (/\bitaly\b|\bitalian\b|\bpolitecnico\b|\bbologna\b/.test(combined)) return 'Italy';
  if (/\bnetherlands\b|\bdutch\b|\bstudielink\b|\btu delft\b|\buva\b/.test(combined)) {
    return 'Netherlands';
  }
  if (/\bunited kingdom\b|\buk\b|\bcats\b|\bhonours\b|\b2:1\b/.test(combined)) {
    return 'United Kingdom';
  }
  if (/\bfrance\b|\bfrench\b|\bcampus france\b/.test(combined)) return 'France';
  if (/\baustria\b|\bvienna\b|\bwien\b/.test(combined)) return 'Austria';
  if (/\bsweden\b|\bswedish\b|\buniversityadmissions\.se\b/.test(combined)) return 'Sweden';
  if (/\bswitzerland\b|\beth zurich\b|\bepfl\b/.test(combined)) return 'Switzerland';
  return fallback || 'Germany';
}

function inferTitleFromUrl(url: string): { universityName: string; programTitle: string } {
  try {
    const parsed = new URL(url);
    const hostParts = parsed.hostname
      .replace(/^www\./i, '')
      .split('.')
      .filter((p) => p && !['de', 'en', 'edu', 'ac', 'uk', 'it', 'nl', 'fr', 'at', 'org', 'com'].includes(p));
    const uniSlug = hostParts[0] || '';
    const universityName = uniSlug
      ? uniSlug
          .replace(/^uni-/, 'University of ')
          .replace(/^tu-/, 'TU ')
          .replace(/-/g, ' ')
          .replace(/\b\w/g, (ch) => ch.toUpperCase())
      : '';

    const segments = parsed.pathname
      .split('/')
      .map((s) => decodeURIComponent(s).trim())
      .filter(
        (s) =>
          s.length > 2 &&
          !/^(en|de|studying|study|degree-programs|master-programs|masters|admissions|programs|courses|index\.html?)$/i.test(
            s,
          ),
      );
    const lastSeg = segments[segments.length - 1] || '';
    const programTitle = lastSeg
      ? lastSeg
          .replace(/\.(html?|php|aspx)$/i, '')
          .replace(/[-_]+/g, ' ')
          .replace(/\b\w/g, (ch) => ch.toUpperCase())
      : '';

    return { universityName, programTitle };
  } catch {
    return { universityName: '', programTitle: '' };
  }
}

function defaultCutoffForCountry(country: string): string {
  const lower = country.toLowerCase();
  if (lower === 'germany' || lower === 'austria') return '2.50';
  if (lower === 'united kingdom') return '2:1';
  if (lower === 'italy') return '24/30';
  if (lower === 'netherlands' || lower === 'belgium') return '7.0/10';
  if (lower === 'france') return '12.0/20';
  if (lower === 'united states' || lower === 'saudi arabia') return '3.00';
  return '2.50';
}

function extractExplicitLanguage(text: string): { languageRequirement: string; moiMentioned: boolean } {
  const moiMentioned = /\bmoi\b|medium of instruction/i.test(text);
  const ieltsMatch = text.match(/ielts\s*(?:academic)?\s*[:\-]?\s*(\d(?:\.\d)?)/i);
  const toeflMatch = text.match(/toefl\s*(?:ibt)?\s*[:\-]?\s*(\d{2,3})/i);
  const cefrMatch = text.match(/\b(B2|C1|C2)\b\s*(?:english|german|french|italian)?/i);

  if (ieltsMatch && toeflMatch) {
    return { languageRequirement: `IELTS ${ieltsMatch[1]} / TOEFL ${toeflMatch[1]}`, moiMentioned };
  }
  if (ieltsMatch) {
    return { languageRequirement: `IELTS ${ieltsMatch[1]} / CEFR B2`, moiMentioned };
  }
  if (toeflMatch) {
    return { languageRequirement: `TOEFL iBT ${toeflMatch[1]}`, moiMentioned };
  }
  if (cefrMatch) {
    return { languageRequirement: `CEFR ${cefrMatch[1].toUpperCase()} Required`, moiMentioned };
  }
  return { languageRequirement: 'IELTS 6.5 / CEFR B2', moiMentioned };
}

function extractExplicitDeadline(text: string): {
  applicationOpens: string;
  applicationDeadline: string;
  intakeLabel: string;
} {
  const deadlineMatch = text.match(
    /(?:deadline|apply\s+by|closes?)\s*[:\-]?\s*([A-Z][a-z]{2,8}\s+\d{1,2}|\d{1,2}\s+[A-Z][a-z]{2,8})/i,
  );
  const opensMatch = text.match(
    /(?:opens?|starts?)\s*[:\-]?\s*([A-Z][a-z]{2,8}\s+\d{1,2}|\d{1,2}\s+[A-Z][a-z]{2,8})/i,
  );
  const intakeMatch = text.match(/(?:winter|summer|fall|autumn|spring)\s*(?:semester|intake)?\s*20\d{2}(?:\/\d{2})?/i);

  return {
    applicationOpens: opensMatch ? opensMatch[1].trim() : '',
    applicationDeadline: deadlineMatch ? deadlineMatch[1].trim() : 'Check Official Portal',
    intakeLabel: intakeMatch ? intakeMatch[0].trim() : '',
  };
}

function extractExplicitEctsBuckets(text: string): Array<{
  subjectName: string;
  requiredEcts: number;
  keywords: string[];
}> {
  const results: Array<{ subjectName: string; requiredEcts: number; keywords: string[] }> = [];
  const seen = new Set<string>();
  const pattern =
    /(\d{1,3})\s*(?:ects|cp|credit\s*points?)\s*(?:in|of|from)?\s*([A-Za-z][A-Za-z\s,&/\-]{1,46}?)(?=\s+(?:and|or)\s+\d|\s*[.,;:\n]|$)/gi;
  let match: RegExpExecArray | null;

  while ((match = pattern.exec(text)) !== null && results.length < 5) {
    const ects = Number(match[1]);
    const rawSubject = match[2]
      .replace(/[.,;:\n].*$/, '')
      .replace(/\b(?:minimum|required|must|at\s+least)\b.*$/i, '')
      .replace(/\s+(?:and|or)\s*$/i, '')
      .trim();

    if (ects >= 3 && ects <= 180 && rawSubject.length >= 3) {
      const key = rawSubject.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        const kw = rawSubject
          .split(/[\s,/&-]+/)
          .map((w) => w.trim().toLowerCase())
          .filter((w) => w.length >= 3);
        results.push({
          subjectName: rawSubject,
          requiredEcts: ects,
          keywords: kw.length > 0 ? kw : [key],
        });
      }
    }
  }

  return results;
}

/**
 * Deterministic client-side academic rule estimator triggered ONLY when all Gemini API
 * models/keys are temporarily rate-limited (429 / 503). Matches the student's top CIP
 * subject groups against standard European Master's 60/18 ECTS rules so the counselor
 * never hits a dead-end red 429 error.
 */
export function estimateOfflineProgramCriteria(params: {
  programUrl?: string;
  universityName?: string;
  programTitle?: string;
  targetCountry?: string;
  criteriaText?: string;
  courses: CourseItem[];
}): Partial<UniversityShortlistItem> {
  const cleanUrl = (params.programUrl || '').trim();
  const cleanCriteria = (params.criteriaText || '').trim();
  const inferred = cleanUrl ? inferTitleFromUrl(cleanUrl) : { universityName: '', programTitle: '' };

  const universityName = (params.universityName || '').trim() || inferred.universityName || 'Target University';
  const programTitle = (params.programTitle || '').trim() || inferred.programTitle || "Master's Program";
  const targetCountry = inferCountryFromInput(
    cleanUrl,
    `${universityName} ${programTitle} ${cleanCriteria}`,
    params.targetCountry || 'Germany',
  );

  const combinedText = `${universityName} ${programTitle} ${cleanUrl} ${cleanCriteria}`;
  const admissionType: AdmissionType =
    /\bnc[-\s]*restricted\b|numerus\s+clausus|limited\s+(?:seats|quota|places)|selective|competitive/i.test(
      combinedText,
    )
      ? 'nc-restricted'
      : 'nc-free';

  const cutoffMatch = cleanCriteria.match(
    /(?:cutoff|grade|gpa|minimum|better\s+than)\s*[:\-]?\s*(\d(?:\.\d{1,2})?(?:\/(?:4|10|20|30|110))?|2:1|2:2|1st)/i,
  );
  const minGradeCutoff = cutoffMatch ? cutoffMatch[1] : defaultCutoffForCountry(targetCountry);

  const { languageRequirement, moiMentioned } = extractExplicitLanguage(cleanCriteria);
  const { applicationOpens, applicationDeadline, intakeLabel } = extractExplicitDeadline(cleanCriteria);
  const submissionPortal = /uni-assist/i.test(combinedText)
    ? 'Via Uni-Assist'
    : /studielink/i.test(combinedText)
    ? 'Studielink'
    : /ucas/i.test(combinedText)
    ? 'UCAS'
    : 'Direct Portal (Verify)';

  // 1. Try explicit ECTS rules parsed from pasted criteria text
  const explicitBuckets = extractExplicitEctsBuckets(cleanCriteria);
  const ts = Date.now();
  let draftRequirements: EligibilityRequirement[] = [];

  if (explicitBuckets.length > 0) {
    draftRequirements = explicitBuckets.map((b, idx) => ({
      id: `req-offline-${ts}-${idx + 1}`,
      subjectName: b.subjectName,
      requiredEcts: b.requiredEcts,
      keywords: b.keywords,
      matchedCourseIds: [],
    }));
  } else {
    // 2. Standard European Master's 60 ECTS Core + 18 ECTS Quantitative/Methods estimate
    // anchored to the student's top CIP subject areas
    const eligible = getEligibleTranscriptCourses(params.courses);
    const groupTotals = new Map<string, { ects: number; cipPrefixes: Set<string> }>();
    for (const c of eligible) {
      const group = c.subjectArea || 'Core Academic Discipline';
      const entry = groupTotals.get(group) || { ects: 0, cipPrefixes: new Set<string>() };
      entry.ects += c.convertedCredits;
      const cipPrefix = c.classificationCode?.split('.')[0];
      if (cipPrefix) entry.cipPrefixes.add(`${cipPrefix}.`);
      groupTotals.set(group, entry);
    }

    const sortedGroups = [...groupTotals.entries()].sort((a, b) => b[1].ects - a[1].ects);
    const primaryGroup = sortedGroups[0];
    const secondaryGroup = sortedGroups[1];

    const primaryName = primaryGroup ? primaryGroup[0] : 'Core Major Discipline';
    const primaryKeywords = [
      ...primaryName
        .toLowerCase()
        .split(/[\s,&/\-]+/)
        .filter((w) => w.length >= 3),
      ...(primaryGroup ? Array.from(primaryGroup[1].cipPrefixes) : []),
    ];

    const secondaryName = secondaryGroup
      ? secondaryGroup[0]
      : 'Quantitative, Research & Analytical Methods';
    const secondaryKeywords = [
      ...secondaryName
        .toLowerCase()
        .split(/[\s,&/\-]+/)
        .filter((w) => w.length >= 3),
      ...(secondaryGroup ? Array.from(secondaryGroup[1].cipPrefixes) : []),
      'math',
      'statistics',
      'research',
      'methods',
      '27.',
    ];

    draftRequirements = [
      {
        id: `req-offline-${ts}-1`,
        subjectName: `${primaryName} (Core Discipline — Std. 60 ECTS Rule)`,
        requiredEcts: 60,
        keywords: Array.from(new Set(primaryKeywords)),
        matchedCourseIds: [],
      },
      {
        id: `req-offline-${ts}-2`,
        subjectName: `${secondaryName} (Quantitative / Methods — Std. 18 ECTS Rule)`,
        requiredEcts: 18,
        keywords: Array.from(new Set(secondaryKeywords)),
        matchedCourseIds: [],
      },
    ];
  }

  const matched = enforceUniqueCourseAssignments(
    params.courses,
    matchCoursesToRequirements(params.courses, draftRequirements),
  );

  return {
    universityName: (params.universityName || '').trim() || universityName,
    programTitle: (params.programTitle || '').trim() || programTitle,
    targetCountry,
    admissionType,
    admissionTypeSource: 'Offline Academic Estimate',
    minGradeCutoff,
    cutoffSource: 'Offline Academic Estimate',
    languageRequirement,
    moiMentioned,
    intakeLabel,
    applicationOpens,
    applicationDeadline,
    submissionPortal,
    tuitionSummary: targetCountry === 'Germany' ? 'Public Tuition-Free (Verify Semester Fee)' : 'Check Portal',
    matchOrigin: 'offline-estimate',
    requirements: matched,
  };
}

/**
 * Splits a multi-university bulk paste into 1–8 offline-estimated shortlist cards
 * when all API models are rate-limited.
 */
export function estimateOfflineBulkUniversities(
  bulkText: string,
  defaultCountry: string,
  courses: CourseItem[],
): UniversityShortlistItem[] {
  const rawBlocks = bulkText
    .split(/\n\s*\n|(?=\n?\s*\d+[\).]\s+)/)
    .map((b) => b.replace(/^\s*\d+[\).]\s*/, '').trim())
    .filter((b) => b.length >= 6)
    .slice(0, 8);

  const blocks = rawBlocks.length > 0 ? rawBlocks : [bulkText.trim()];
  const ts = Date.now();

  return blocks.map((block, idx) => {
    const urlMatch = block.match(/https?:\/\/[^\s"'<>)]+/i);
    const programUrl = urlMatch ? urlMatch[0] : '';
    const firstLine = block.split('\n')[0].replace(programUrl, '').trim();
    const parts = firstLine.split(/\s+[—–\-:]\s+/);
    const universityName = parts[0]?.replace(/[()]/g, '').trim() || '';
    const programTitle = parts[1]?.replace(/[()]/g, '').trim() || '';

    const estimate = estimateOfflineProgramCriteria({
      programUrl,
      universityName,
      programTitle,
      targetCountry: defaultCountry,
      criteriaText: block,
      courses,
    });

    return {
      id: `uni-offline-${ts}-${idx + 1}`,
      universityName: estimate.universityName || `Target University ${idx + 1}`,
      programTitle: estimate.programTitle || "Master's Program",
      programUrl,
      targetCountry: estimate.targetCountry || defaultCountry,
      admissionType: estimate.admissionType || 'nc-free',
      admissionTypeSource: 'Offline Academic Estimate',
      minGradeCutoff: estimate.minGradeCutoff || '',
      cutoffSource: 'Offline Academic Estimate',
      languageRequirement: estimate.languageRequirement || 'Verify on Portal',
      moiMentioned: Boolean(estimate.moiMentioned),
      intakeLabel: estimate.intakeLabel || '',
      applicationOpens: estimate.applicationOpens || 'Check Portal',
      applicationDeadline: estimate.applicationDeadline || 'Check Portal',
      submissionPortal: estimate.submissionPortal || 'Check Portal',
      tuitionSummary: estimate.tuitionSummary || '',
      matchOrigin: 'offline-estimate',
      rawCriteriaText: block,
      requirements: estimate.requirements || [],
    };
  });
}
