import type {
  CourseItem,
  CredentialLevel,
  EvaluationReport,
  SubjectAreaSummary,
} from '../types/evaluation';
import { getJurisdictionByName } from '../data/jurisdictions';

export function roundTo(value: number, decimals: number): number {
  const factor = Math.pow(10, decimals);
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

/**
 * Modified Bavarian Formula (used in Germany & several EU admissions offices):
 * Grade = 1 + 3 * (Nmax - Nd) / (Nmax - Nmin)
 * Clamped to [1.0, 5.0]. Values below Nmin fail (5.0).
 */
export function calculateModifiedBavarianGrade(
  obtained: number,
  maxGrade: number,
  minPassingGrade: number,
): number {
  if (maxGrade <= minPassingGrade) {
    return 4.0;
  }
  if (obtained < minPassingGrade) {
    return 5.0;
  }
  if (obtained >= maxGrade) {
    return 1.0;
  }
  const raw = 1 + (3 * (maxGrade - obtained)) / (maxGrade - minPassingGrade);
  return roundTo(Math.min(5.0, Math.max(1.0, raw)), 2);
}

/**
 * Convert a 4.0 GPA value to German Modified Bavarian scale (1.0–5.0)
 * where Nmax = 4.0 and Nmin = 1.0 (minimum passing D).
 */
export function gpa4ToBavarianGrade(gpa4: number, maxGpa = 4.0, minPassGpa = 1.0): number {
  return calculateModifiedBavarianGrade(gpa4, maxGpa, minPassGpa);
}

export function marksToBavarianGrade(
  obtainedPercentage: number,
  minPassingPercentage = 40,
  maxPercentage = 100,
): number {
  return calculateModifiedBavarianGrade(
    obtainedPercentage,
    maxPercentage,
    minPassingPercentage,
  );
}

export function formatBavarianDescriptor(grade: number): string {
  if (grade <= 1.5) return `${grade.toFixed(2)} (Sehr Gut)`;
  if (grade <= 2.5) return `${grade.toFixed(2)} (Gut)`;
  if (grade <= 3.5) return `${grade.toFixed(2)} (Befriedigend)`;
  if (grade <= 4.0) return `${grade.toFixed(2)} (Ausreichend)`;
  return `${grade.toFixed(2)} (Nicht Bestanden)`;
}

export function formatLocalGradeForCountry(
  gpa4: number,
  targetCountry: string,
): string {
  const clamped = Math.max(0, Math.min(4.0, gpa4));
  const country = targetCountry.toLowerCase();

  if (country === 'germany' || country === 'austria') {
    return formatBavarianDescriptor(gpa4ToBavarianGrade(clamped));
  }
  if (country === 'italy' || country === 'san marino') {
    const itScore = clamped < 1.0 ? 15 : roundTo(18 + ((clamped - 1.0) / 3.0) * 12, 1);
    return `${itScore.toFixed(1)} / 30`;
  }
  if (country === 'france' || country === 'belgium' || country === 'monaco') {
    const frScore = roundTo(10 + ((Math.max(1.0, clamped) - 1.0) / 3.0) * 10, 1);
    return `${frScore.toFixed(1)} / 20`;
  }
  if (country === 'netherlands') {
    const nlScore = roundTo(5.5 + ((Math.max(1.0, clamped) - 1.0) / 3.0) * 4.5, 1);
    return `${nlScore.toFixed(1)} / 10`;
  }
  if (country === 'united kingdom') {
    if (clamped >= 3.7) return `First-Class Honours (${clamped.toFixed(2)})`;
    if (clamped >= 3.3) return `Upper Second-Class 2:1 (${clamped.toFixed(2)})`;
    if (clamped >= 2.7) return `Lower Second-Class 2:2 (${clamped.toFixed(2)})`;
    if (clamped >= 2.0) return `Third-Class Honours (${clamped.toFixed(2)})`;
    return `Below Honours (${clamped.toFixed(2)})`;
  }
  if (country === 'switzerland') {
    const chScore = roundTo(4.0 + ((Math.max(1.0, clamped) - 1.0) / 3.0) * 2.0, 2);
    return `${chScore.toFixed(2)} / 6.0`;
  }
  return `${clamped.toFixed(2)} / 4.00`;
}

export function computeBenchmarkCredits(
  credentialLevel: CredentialLevel,
  durationYears: number,
  creditUnitLabel: 'ECTS' | 'US Semester Credits',
): number {
  const safeYears = Math.max(1, Math.min(8, durationYears || 4));
  if (creditUnitLabel === 'ECTS') {
    if (credentialLevel === 'secondary') return roundTo(safeYears * 60, 0);
    if (credentialLevel === 'bachelor-3') return 180;
    if (credentialLevel === 'bachelor-4') return 240;
    if (credentialLevel === 'master') return safeYears === 1 ? 60 : 120;
    if (credentialLevel === 'phd') return 180;
    return safeYears * 60;
  }

  // US Semester Credits / Saudi Credits
  if (credentialLevel === 'secondary') return 24;
  if (credentialLevel === 'bachelor-3') return 90;
  if (credentialLevel === 'bachelor-4') return 120;
  if (credentialLevel === 'master') return safeYears === 1 ? 30 : 60;
  if (credentialLevel === 'phd') return 90;
  return safeYears * 30;
}

export const NON_GRADED_PASS_LABEL = 'Pass (Non-Graded)';

const NON_GRADED_PASS_PATTERN =
  /^(?:pass(?:ed)?|p|ps|cr|credit|sat(?:isfactory)?|s|exempt|ex|comp(?:leted)?|pass\s*\(non-graded\))$/i;

/**
 * Identifies non-graded Pass/Satisfactory courses (e.g. "Pass", "P", "CR", "S")
 * that earn degree credits/ECTS but are excluded from weighted/unweighted CGPA.
 */
export function isNonGradedPassCourse(
  course: Pick<CourseItem, 'originalGrade' | 'convertedLocalGrade'>,
): boolean {
  const orig = (course.originalGrade || '').trim();
  const conv = (course.convertedLocalGrade || '').trim();
  return NON_GRADED_PASS_PATTERN.test(orig) || NON_GRADED_PASS_PATTERN.test(conv);
}

function normalizeCourseCode(code: string): string {
  return code.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/**
 * Deduplicate repeated course attempts by normalized course code:
 * Keeps ALL rows visible, marking earlier/lower attempts as `isSuperseded: true`
 * with `0.0` counted converted credits so only the latest/highest attempt counts
 * toward Total Unique Credits, Cumulative GPA, Subject Area Breakdown, and Total ECTS.
 */
export function deduplicateRepeatedCourses(courses: CourseItem[]): CourseItem[] {
  const groups = new Map<string, number[]>();

  courses.forEach((course, index) => {
    const normCode = normalizeCourseCode(course.courseCode || '');
    if (!normCode) return;
    const indices = groups.get(normCode) ?? [];
    indices.push(index);
    groups.set(normCode, indices);
  });

  const winnerIndexByCode = new Map<string, number>();

  for (const [normCode, indices] of groups.entries()) {
    if (indices.length <= 1) continue;
    // Choose highest gradePoints4Scale (treating non-graded Pass as above Fail 0.0); on tie, latest chronological attempt
    let bestIdx = indices[0];
    const effectiveRank = (c: CourseItem): number =>
      isNonGradedPassCourse(c) ? Math.max(c.gradePoints4Scale, 1.5) : c.gradePoints4Scale;

    for (const idx of indices) {
      const candidate = courses[idx];
      const currentBest = courses[bestIdx];
      const candScore = effectiveRank(candidate);
      const bestScore = effectiveRank(currentBest);
      if (candScore > bestScore || (candScore === bestScore && idx > bestIdx)) {
        bestIdx = idx;
      }
    }
    winnerIndexByCode.set(normCode, bestIdx);
  }

  return courses.map((course, index) => {
    const normCode = normalizeCourseCode(course.courseCode || '');
    const winnerIdx = normCode ? winnerIndexByCode.get(normCode) : undefined;
    const isDuplicateSuperseded = winnerIdx !== undefined && winnerIdx !== index;

    if (isDuplicateSuperseded) {
      return {
        ...course,
        isSuperseded: true,
        supersededReason: 'Superseded / Not Counted in CGPA',
        convertedCredits: 0,
      };
    }

    return {
      ...course,
      isSuperseded: false,
      supersededReason: undefined,
    };
  });
}

/**
 * Scales unique passed degree credits proportionally to the exact standard target benchmark
 * at 2-decimal precision (e.g., 3.0 / 132 Cr -> 5.45 ECTS) using largest-remainder apportionment
 * so rounding residuals never distort any individual course while totals equal benchmark exactly.
 * Non-graded Pass courses count toward total ECTS; superseded rows receive 0.00.
 */
export function scaleUniqueCoursesToBenchmark(
  courses: CourseItem[],
  benchmarkCredits: number,
): CourseItem[] {
  const deduped = deduplicateRepeatedCourses(courses);
  const eligibleIndices: number[] = [];

  deduped.forEach((c, idx) => {
    const isPassed = c.gradePoints4Scale > 0 || isNonGradedPassCourse(c);
    if (!c.isSuperseded && c.originalCredits > 0 && isPassed) {
      eligibleIndices.push(idx);
    }
  });

  // Fallback: if no passed rows detected, use all non-superseded with credits > 0
  if (eligibleIndices.length === 0) {
    deduped.forEach((c, idx) => {
      if (!c.isSuperseded && c.originalCredits > 0) {
        eligibleIndices.push(idx);
      }
    });
  }

  const totalEligibleOriginal = eligibleIndices.reduce(
    (sum, idx) => sum + deduped[idx].originalCredits,
    0,
  );

  if (totalEligibleOriginal <= 0 || benchmarkCredits <= 0) {
    return deduped;
  }

  const eligibleSet = new Set(eligibleIndices);
  const targetHundredths = Math.round(benchmarkCredits * 100);

  // Direct 2-decimal proportional formula: round((origCredits / totalUniquePassedCredits) * totalTargetEcts, 2)
  // with ±0.01 residual balancing so every row stays within ±0.01 of exact proportion and sums exactly to target.
  const allocations = eligibleIndices.map((idx) => {
    const exactHundredths =
      (deduped[idx].originalCredits / totalEligibleOriginal) * targetHundredths;
    const rounded = Math.round(exactHundredths);
    const residual = exactHundredths - rounded;
    return { idx, hundredths: rounded, residual };
  });

  const sumRounded = allocations.reduce((sum, a) => sum + a.hundredths, 0);
  const diffHundredths = targetHundredths - sumRounded;

  if (diffHundredths > 0) {
    const sortedForAdd = [...allocations].sort((a, b) => {
      if (Math.abs(b.residual - a.residual) > 1e-9) {
        return b.residual - a.residual;
      }
      return b.idx - a.idx;
    });
    for (let i = 0; i < diffHundredths; i += 1) {
      sortedForAdd[i % sortedForAdd.length].hundredths += 1;
    }
  } else if (diffHundredths < 0) {
    const sortedForSub = [...allocations].sort((a, b) => {
      if (Math.abs(a.residual - b.residual) > 1e-9) {
        return a.residual - b.residual;
      }
      return b.idx - a.idx;
    });
    for (let i = 0; i < Math.abs(diffHundredths); i += 1) {
      const target = sortedForSub[i % sortedForSub.length];
      if (target.hundredths > 0) {
        target.hundredths -= 1;
      }
    }
  }

  const convertedByIdx = new Map<number, number>();
  allocations.forEach((a) => {
    convertedByIdx.set(a.idx, roundTo(a.hundredths / 100, 2));
  });

  return deduped.map((c, idx) => {
    if (c.isSuperseded || !eligibleSet.has(idx)) {
      return { ...c, convertedCredits: 0 };
    }
    return {
      ...c,
      convertedCredits: convertedByIdx.get(idx) ?? 0,
    };
  });
}

export function buildSubjectBreakdown(
  courses: CourseItem[],
  targetCountry: string,
): SubjectAreaSummary[] {
  const activeCourses = courses.filter((c) => !c.isSuperseded);
  const groups = new Map<
    string,
    {
      classificationSystem: 'CIP' | 'SCED';
      courseCount: number;
      gradedCourseCount: number;
      totalOriginalCredits: number;
      totalConvertedCredits: number;
      weightedPoints: number;
      gradedWeight: number;
      gpaSum: number;
    }
  >();

  for (const course of activeCourses) {
    const key = course.subjectArea.trim() || 'General Academic Studies';
    const existing = groups.get(key) ?? {
      classificationSystem: course.classificationSystem,
      courseCount: 0,
      gradedCourseCount: 0,
      totalOriginalCredits: 0,
      totalConvertedCredits: 0,
      weightedPoints: 0,
      gradedWeight: 0,
      gpaSum: 0,
    };

    const isPassOnly = isNonGradedPassCourse(course);
    const weight =
      course.convertedCredits > 0
        ? course.convertedCredits
        : Math.max(course.originalCredits, 1);

    existing.courseCount += 1;
    existing.totalOriginalCredits += Number(course.originalCredits) || 0;
    existing.totalConvertedCredits += Number(course.convertedCredits) || 0;

    if (!isPassOnly) {
      existing.gradedCourseCount += 1;
      existing.weightedPoints += (Number(course.gradePoints4Scale) || 0) * weight;
      existing.gradedWeight += weight;
      existing.gpaSum += Number(course.gradePoints4Scale) || 0;
    }

    groups.set(key, existing);
  }

  const summaries: SubjectAreaSummary[] = [];
  for (const [subjectArea, agg] of groups.entries()) {
    const hasGraded = agg.gradedCourseCount > 0;
    const subjectGpa = hasGraded
      ? agg.gradedWeight > 0
        ? roundTo(agg.weightedPoints / agg.gradedWeight, 2)
        : roundTo(agg.gpaSum / Math.max(1, agg.gradedCourseCount), 2)
      : 0;

    summaries.push({
      subjectArea,
      classificationSystem: agg.classificationSystem,
      courseCount: agg.courseCount,
      totalOriginalCredits: roundTo(agg.totalOriginalCredits, 1),
      totalConvertedCredits: roundTo(agg.totalConvertedCredits, 1),
      subjectGpa4Scale: subjectGpa,
      subjectLocalGrade: hasGraded
        ? formatLocalGradeForCountry(subjectGpa, targetCountry)
        : NON_GRADED_PASS_LABEL,
    });
  }

  return summaries.sort((a, b) => b.totalConvertedCredits - a.totalConvertedCredits);
}

export function recalculateEvaluation(
  report: EvaluationReport,
  options?: { scaleToBenchmark?: boolean },
): EvaluationReport {
  const sanitized = report.courses.map((c) => {
    const passOnly = isNonGradedPassCourse(c);
    return {
      ...c,
      originalCredits: Math.max(0, Number(c.originalCredits) || 0),
      convertedCredits: Math.max(0, Number(c.convertedCredits) || 0),
      gradePoints4Scale: passOnly
        ? 0
        : Math.max(0, Math.min(4.0, Number(c.gradePoints4Scale) || 0)),
      convertedLocalGrade: passOnly ? NON_GRADED_PASS_LABEL : c.convertedLocalGrade,
    };
  });

  const jurisdiction = getJurisdictionByName(report.targetCountry);
  const creditUnitLabel = jurisdiction.creditUnit;
  const benchmarkCredits = computeBenchmarkCredits(
    report.credentialLevel,
    report.durationYears,
    creditUnitLabel,
  );

  const courses = options?.scaleToBenchmark
    ? scaleUniqueCoursesToBenchmark(sanitized, benchmarkCredits)
    : deduplicateRepeatedCourses(sanitized);

  const activeCourses = courses.filter((c) => !c.isSuperseded);
  const gradedActiveCourses = activeCourses.filter((c) => !isNonGradedPassCourse(c));
  const supersededCourses = courses.filter((c) => c.isSuperseded);

  const totalOriginalCredits = roundTo(
    courses.reduce((sum, c) => sum + c.originalCredits, 0),
    1,
  );
  const totalUniqueCredits = roundTo(
    activeCourses.reduce((sum, c) => sum + c.originalCredits, 0),
    1,
  );
  const supersededOriginalCredits = roundTo(
    supersededCourses.reduce((sum, c) => sum + c.originalCredits, 0),
    1,
  );
  const totalConvertedCredits = roundTo(
    activeCourses.reduce((sum, c) => sum + c.convertedCredits, 0),
    1,
  );

  const unweightedGpa =
    gradedActiveCourses.length > 0
      ? roundTo(
          gradedActiveCourses.reduce((sum, c) => sum + c.gradePoints4Scale, 0) /
            gradedActiveCourses.length,
          2,
        )
      : 0;

  // Credit-weighted GPA over unique graded active courses (Pass/Non-Graded courses excluded from CGPA)
  const gpaWeightSum = gradedActiveCourses.reduce(
    (sum, c) => sum + (c.originalCredits > 0 ? c.originalCredits : 1),
    0,
  );
  const weightedGpa =
    gpaWeightSum > 0
      ? roundTo(
          gradedActiveCourses.reduce(
            (sum, c) =>
              sum + c.gradePoints4Scale * (c.originalCredits > 0 ? c.originalCredits : 1),
            0,
          ) / gpaWeightSum,
          2,
        )
      : unweightedGpa;

  // Reconcile against official reported CGPA when available and no manual inline edits occurred
  const reportedCgpa = report.officialReportedSummary?.reportedCgpa;
  const reconciledCgpa =
    !report.hasManualEdits &&
    typeof reportedCgpa === 'number' &&
    Number.isFinite(reportedCgpa) &&
    reportedCgpa > 0
      ? roundTo(reportedCgpa, 2)
      : weightedGpa;

  const coreCourses = gradedActiveCourses.filter((c) => c.isCoreSubject);
  const coreSource = coreCourses.length > 0 ? coreCourses : gradedActiveCourses;
  const coreWeight = coreSource.reduce(
    (sum, c) => sum + (c.originalCredits > 0 ? c.originalCredits : 1),
    0,
  );
  const coreMajorGpa =
    coreWeight > 0
      ? roundTo(
          coreSource.reduce(
            (sum, c) =>
              sum + c.gradePoints4Scale * (c.originalCredits > 0 ? c.originalCredits : 1),
            0,
          ) / coreWeight,
          2,
        )
      : reconciledCgpa;

  // Compute Aggregate Marks % from official summary or active courses with marksObtained/maxMarks
  let aggregateMarksPercentage: number | null = null;
  const reportedPct = report.officialReportedSummary?.reportedAggregatePercentage;
  if (
    !report.hasManualEdits &&
    typeof reportedPct === 'number' &&
    Number.isFinite(reportedPct) &&
    reportedPct > 0
  ) {
    aggregateMarksPercentage = roundTo(reportedPct, 2);
  } else {
    const markedCourses = activeCourses.filter(
      (c) =>
        typeof c.marksObtained === 'number' &&
        typeof c.maxMarks === 'number' &&
        (c.maxMarks ?? 0) > 0,
    );
    if (markedCourses.length > 0) {
      const totalObtained = markedCourses.reduce(
        (sum, c) => sum + (c.marksObtained ?? 0),
        0,
      );
      const totalMax = markedCourses.reduce((sum, c) => sum + (c.maxMarks ?? 0), 0);
      if (totalMax > 0) {
        aggregateMarksPercentage = roundTo((totalObtained / totalMax) * 100, 2);
      }
    }
  }

  // Dual German Modified Bavarian Formula (CGPA-based & Marks-based)
  const minPassPct = report.officialReportedSummary?.reportedMinPassingPercentage ?? 40;
  const maxGpaScale = report.officialReportedSummary?.reportedMaxGpa ?? 4.0;
  const minPassGpa =
    report.gradingScaleSummary.sourceMaxGrade <= 5 &&
    report.gradingScaleSummary.sourceMinPassingGrade > 0
      ? report.gradingScaleSummary.sourceMinPassingGrade
      : 1.0;

  const germanCgpaBasedGrade = gpa4ToBavarianGrade(
    reconciledCgpa,
    maxGpaScale,
    minPassGpa,
  );
  const germanMarksBasedGrade =
    aggregateMarksPercentage !== null
      ? marksToBavarianGrade(aggregateMarksPercentage, minPassPct, 100)
      : null;

  const germanDualGradeSummary =
    germanMarksBasedGrade !== null
      ? `${germanCgpaBasedGrade.toFixed(2)} (CGPA-based) · ${germanMarksBasedGrade.toFixed(
          2,
        )} (Marks-based @ ${minPassPct}% pass)`
      : `${germanCgpaBasedGrade.toFixed(2)} (CGPA-based)`;

  const creditConversionRatio =
    totalUniqueCredits > 0
      ? roundTo(totalConvertedCredits / totalUniqueCredits, 2)
      : 1.0;

  const meetsBenchmark = totalConvertedCredits >= benchmarkCredits * 0.95;
  const standardLabel =
    creditUnitLabel === 'ECTS' ? 'EHEA Standard' : 'Jurisdiction Credit Standard';
  const eheaBenchmarkStatus = `${totalConvertedCredits.toFixed(1)} / ${benchmarkCredits} ${creditUnitLabel} — ${
    meetsBenchmark
      ? `Meets ${standardLabel}`
      : `Below ${standardLabel} (${Math.max(0, roundTo(benchmarkCredits - totalConvertedCredits, 1))} short)`
  }`;

  const subjectBreakdown = buildSubjectBreakdown(courses, report.targetCountry);

  return {
    ...report,
    courses,
    subjectBreakdown,
    metrics: {
      unweightedGpa,
      weightedGpa: reconciledCgpa,
      reconciledCgpa,
      coreMajorGpa,
      aggregateMarksPercentage,
      convertedLocalGradeLabel: formatLocalGradeForCountry(
        reconciledCgpa,
        report.targetCountry,
      ),
      germanCgpaBasedGrade,
      germanMarksBasedGrade,
      germanDualGradeSummary,
      totalOriginalCredits,
      totalUniqueCredits,
      supersededCourseCount: supersededCourses.length,
      supersededOriginalCredits,
      totalConvertedCredits,
      benchmarkCredits,
      creditUnitLabel,
      creditConversionRatio,
      eheaBenchmarkStatus,
    },
  };
}

export function formatEheaEquivalentLabel(report: EvaluationReport): string {
  const rawEcts =
    report.metrics.creditUnitLabel === 'ECTS'
      ? report.metrics.totalConvertedCredits
      : report.metrics.totalConvertedCredits * 2;
  const rounded = roundTo(rawEcts, 1);
  const formatted = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
  return `EHEA: ${formatted} ECTS Equivalent`;
}

export function formatEquivalencyHeadline(report: EvaluationReport): string {
  const eqf = (report.qualificationFramework.eqfLevel || 'EQF Level 6').trim();
  const title = (report.qualificationFramework.localDegreeTitle || '').trim();
  let shortDeg = '';
  if (/\bb\.?\s*sc\.?(?![a-z])|bachelor of science/i.test(title)) {
    shortDeg = 'B.Sc.';
  } else if (/\bb\.?\s*eng\.?(?![a-z])|bachelor of engineering/i.test(title)) {
    shortDeg = 'B.Eng.';
  } else if (/\bb\.?\s*a\.?(?![a-z])|bachelor of arts/i.test(title)) {
    shortDeg = 'B.A.';
  } else if (/\bm\.?\s*sc\.?(?![a-z])|master of science/i.test(title)) {
    shortDeg = 'M.Sc.';
  } else if (/\bm\.?\s*eng\.?(?![a-z])|master of engineering/i.test(title)) {
    shortDeg = 'M.Eng.';
  } else if (/\bm\.?\s*a\.?(?![a-z])|master of arts/i.test(title)) {
    shortDeg = 'M.A.';
  } else if (/\bph\.?\s*d\.?(?![a-z])|doctor/i.test(title)) {
    shortDeg = 'Ph.D.';
  } else if (/bachelor/i.test(title)) {
    shortDeg = 'B.Sc.';
  } else if (/master/i.test(title)) {
    shortDeg = 'M.Sc.';
  } else if (report.credentialLevel === 'secondary') {
    shortDeg = 'Secondary';
  }
  return shortDeg ? `${eqf} · ${shortDeg}` : eqf;
}
