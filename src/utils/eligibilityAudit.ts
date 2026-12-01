import type {
  CourseItem,
  EligibilityAuditState,
  EligibilityRequirement,
  EligibilityStatus,
} from '../types/evaluation';
import { isNonGradedPassCourse, roundTo } from './evaluationMath';

export interface EvaluatedRequirementRow {
  requirement: EligibilityRequirement;
  matchedCourses: CourseItem[];
  earnedEcts: number;
  deltaEcts: number;
  status: EligibilityStatus;
  deltaLabel: string;
  statusLabel: string;
}

export interface EligibilityScorecardSummary {
  rows: EvaluatedRequirementRow[];
  totalRequiredEcts: number;
  totalEarnedEcts: number;
  fulfilledCount: number;
  borderlineCount: number;
  deficitCount: number;
  overallStatus: EligibilityStatus | 'PENDING';
  verdictHeadline: string;
}

export function createDefaultEligibilityAudit(): EligibilityAuditState {
  return {
    targetProgramName: '',
    rawCriteriaText: '',
    includeInPdf: false,
    showMatchedCoursesInPrint: false,
    requirements: [],
  };
}

/**
 * Returns only unique passed transcript courses eligible for ECTS eligibility counting.
 * Includes non-graded Pass courses and excludes superseded earlier attempts and failed (F) courses.
 */
export function getEligibleTranscriptCourses(courses: CourseItem[]): CourseItem[] {
  const passed = courses.filter(
    (c) =>
      !c.isSuperseded &&
      c.convertedCredits > 0 &&
      (c.gradePoints4Scale > 0 || isNonGradedPassCourse(c)),
  );
  if (passed.length > 0) {
    return passed;
  }
  return courses.filter((c) => !c.isSuperseded && c.convertedCredits > 0);
}

/**
 * Scores how well a course matches a requirement bucket using keywords, CIP/SCED codes,
 * subjectArea, and courseTitle. Higher score wins so each course is counted once.
 */
function scoreCourseMatch(course: CourseItem, req: EligibilityRequirement): number {
  const haystack = [
    course.courseTitle,
    course.originalTitle || '',
    course.courseCode,
    course.subjectArea,
    course.classificationCode,
  ]
    .join(' ')
    .toLowerCase();

  let score = 0;
  const terms = new Set<string>();

  req.keywords.forEach((kw) => {
    const clean = kw.trim().toLowerCase();
    if (clean.length >= 2) terms.add(clean);
  });

  req.subjectName
    .split(/[\s/,&()\-–]+/)
    .map((w) => w.trim().toLowerCase())
    .filter(
      (w) =>
        w.length >= 3 &&
        ![
          'and',
          'the',
          'for',
          'with',
          'studies',
          'science',
          'sciences',
          'methods',
          'applied',
          'general',
        ].includes(w),
    )
    .forEach((w) => terms.add(w));

  const matchesTerm = (target: string, term: string): boolean => {
    if (/^[a-z]{2,3}$/.test(term)) {
      return new RegExp(`\\b${term}\\b`, 'i').test(target);
    }
    return target.toLowerCase().includes(term);
  };

  for (const term of terms) {
    if (course.classificationCode.toLowerCase().startsWith(term)) {
      score += 5;
    } else if (matchesTerm(course.subjectArea, term)) {
      score += 3;
    } else if (matchesTerm(haystack, term)) {
      score += 2;
    }
  }

  return score;
}

/**
 * Automatically maps each eligible passed course to at most ONE requirement bucket
 * based on keyword, CIP/SCED code, and subject title similarity.
 */
export function matchCoursesToRequirements(
  courses: CourseItem[],
  requirements: EligibilityRequirement[],
): EligibilityRequirement[] {
  const eligibleCourses = getEligibleTranscriptCourses(courses);
  const buckets = new Map<string, string[]>();
  requirements.forEach((req) => buckets.set(req.id, []));

  for (const course of eligibleCourses) {
    let bestReqId: string | null = null;
    let bestScore = 0;

    for (const req of requirements) {
      const score = scoreCourseMatch(course, req);
      if (score > bestScore) {
        bestScore = score;
        bestReqId = req.id;
      }
    }

    if (bestReqId && bestScore > 0) {
      buckets.get(bestReqId)?.push(course.id);
    }
  }

  return requirements.map((req) => ({
    ...req,
    matchedCourseIds: buckets.get(req.id) ?? [],
  }));
}

/**
 * Deduplicates course IDs across buckets so no single passed course's ECTS
 * is ever double-counted across multiple requirement buckets.
 */
export function enforceUniqueCourseAssignments(
  courses: CourseItem[],
  requirements: EligibilityRequirement[],
): EligibilityRequirement[] {
  const validIds = new Set(getEligibleTranscriptCourses(courses).map((c) => c.id));
  const assigned = new Set<string>();

  return requirements.map((req) => {
    const nextIds: string[] = [];
    for (const cid of req.matchedCourseIds) {
      if (validIds.has(cid) && !assigned.has(cid)) {
        assigned.add(cid);
        nextIds.push(cid);
      }
    }
    return {
      ...req,
      matchedCourseIds: nextIds,
    };
  });
}

/**
 * Counselor Override: Assigns (or moves) a course into targetReqId, removing it
 * from any previous bucket so its ECTS is counted exactly once.
 */
export function assignCourseToBucket(
  requirements: EligibilityRequirement[],
  courseId: string,
  targetReqId: string,
): EligibilityRequirement[] {
  return requirements.map((req) => {
    const filtered = req.matchedCourseIds.filter((id) => id !== courseId);
    if (req.id === targetReqId) {
      return {
        ...req,
        matchedCourseIds: [...filtered, courseId],
      };
    }
    return {
      ...req,
      matchedCourseIds: filtered,
    };
  });
}

export function removeCourseFromBucket(
  requirements: EligibilityRequirement[],
  courseId: string,
  reqId: string,
): EligibilityRequirement[] {
  return requirements.map((req) =>
    req.id === reqId
      ? {
          ...req,
          matchedCourseIds: req.matchedCourseIds.filter((id) => id !== courseId),
        }
      : req,
  );
}

export function computeEligibilityScorecard(
  courses: CourseItem[],
  requirements: EligibilityRequirement[],
): EligibilityScorecardSummary {
  const eligibleCourses = getEligibleTranscriptCourses(courses);
  const courseById = new Map(eligibleCourses.map((c) => [c.id, c]));

  const rows: EvaluatedRequirementRow[] = requirements.map((req) => {
    const matchedCourses: CourseItem[] = [];
    for (const cid of req.matchedCourseIds) {
      const course = courseById.get(cid);
      if (course) matchedCourses.push(course);
    }

    const earnedEcts = roundTo(
      matchedCourses.reduce((sum, c) => sum + c.convertedCredits, 0),
      1,
    );
    const requiredEcts = roundTo(Math.max(0, Number(req.requiredEcts) || 0), 1);
    const deltaEcts = roundTo(earnedEcts - requiredEcts, 1);

    let status: EligibilityStatus;
    let deltaLabel: string;
    let statusLabel: string;

    if (deltaEcts >= 0) {
      status = 'ELIGIBLE';
      deltaLabel = `+${deltaEcts.toFixed(1)} ECTS Surplus`;
      statusLabel = 'ELIGIBLE';
    } else if (Math.abs(deltaEcts) <= 3.0) {
      status = 'BORDERLINE';
      deltaLabel = `-${Math.abs(deltaEcts).toFixed(1)} ECTS Short — Check Course Syllabus`;
      statusLabel = 'BORDERLINE';
    } else {
      status = 'DEFICIT';
      deltaLabel = `-${Math.abs(deltaEcts).toFixed(1)} ECTS Short`;
      statusLabel = 'DEFICIT';
    }

    return {
      requirement: {
        ...req,
        requiredEcts,
      },
      matchedCourses,
      earnedEcts,
      deltaEcts,
      status,
      deltaLabel,
      statusLabel,
    };
  });

  const totalRequiredEcts = roundTo(
    rows.reduce((sum, r) => sum + r.requirement.requiredEcts, 0),
    1,
  );
  const totalEarnedEcts = roundTo(
    rows.reduce((sum, r) => sum + r.earnedEcts, 0),
    1,
  );
  const fulfilledCount = rows.filter((r) => r.status === 'ELIGIBLE').length;
  const borderlineCount = rows.filter((r) => r.status === 'BORDERLINE').length;
  const deficitCount = rows.filter((r) => r.status === 'DEFICIT').length;
  const totalCount = rows.length;

  if (totalCount === 0) {
    return {
      rows,
      totalRequiredEcts: 0,
      totalEarnedEcts: 0,
      fulfilledCount: 0,
      borderlineCount: 0,
      deficitCount: 0,
      overallStatus: 'PENDING',
      verdictHeadline: 'Add or extract subject requirements to evaluate program eligibility.',
    };
  }

  let overallStatus: EligibilityStatus;
  let verdictHeadline: string;

  if (deficitCount === 0 && borderlineCount === 0) {
    overallStatus = 'ELIGIBLE';
    verdictHeadline = `Meets All Subject-Specific ECTS Prerequisites (${fulfilledCount}/${totalCount} Modules Fulfilled)`;
  } else if (deficitCount === 0) {
    overallStatus = 'BORDERLINE';
    verdictHeadline = `Borderline Subject ECTS Match (${borderlineCount} ${
      borderlineCount === 1 ? 'Module' : 'Modules'
    } Within 3.0 ECTS — Syllabus Review Recommended)`;
  } else {
    overallStatus = 'DEFICIT';
    verdictHeadline = `Subject Credit Deficit Detected in ${deficitCount} ${
      deficitCount === 1 ? 'Module' : 'Modules'
    }${borderlineCount > 0 ? ` (${borderlineCount} Borderline)` : ''}`;
  }

  return {
    rows,
    totalRequiredEcts,
    totalEarnedEcts,
    fulfilledCount,
    borderlineCount,
    deficitCount,
    overallStatus,
    verdictHeadline,
  };
}
