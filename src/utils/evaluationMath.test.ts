import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateModifiedBavarianGrade,
  computeBenchmarkCredits,
  deduplicateRepeatedCourses,
  formatLocalGradeForCountry,
  gpa4ToBavarianGrade,
  isNonGradedPassCourse,
  marksToBavarianGrade,
  NON_GRADED_PASS_LABEL,
  recalculateEvaluation,
  scaleUniqueCoursesToBenchmark,
} from './evaluationMath';
import type { CourseItem, EvaluationReport } from '../types/evaluation';
import { JURISDICTIONS } from '../data/jurisdictions';

test('jurisdictions catalog includes USA, Saudi Arabia, and 50 European EHEA countries', () => {
  const eheaCount = JURISDICTIONS.filter((j) => j.region === 'EHEA (Europe)').length;
  assert.equal(eheaCount, 50);
  assert.ok(JURISDICTIONS.some((j) => j.name === 'United States'));
  assert.ok(JURISDICTIONS.some((j) => j.name === 'Saudi Arabia'));
  assert.ok(JURISDICTIONS.some((j) => j.name === 'Russia'));
  assert.ok(JURISDICTIONS.some((j) => j.name === 'Belarus'));
  assert.equal(JURISDICTIONS.length, 52);
});

test('Modified Bavarian Formula computes exact German CGPA-based and Marks-based grades', () => {
  assert.equal(calculateModifiedBavarianGrade(100, 100, 40), 1.0);
  assert.equal(calculateModifiedBavarianGrade(40, 100, 40), 4.0);
  assert.equal(calculateModifiedBavarianGrade(35, 100, 40), 5.0);
  assert.equal(gpa4ToBavarianGrade(2.99), 2.01);
  assert.equal(marksToBavarianGrade(66.04, 40, 100), 2.7);
});

test('computeBenchmarkCredits returns accurate EHEA ECTS and US Semester Credits', () => {
  assert.equal(computeBenchmarkCredits('bachelor-4', 4, 'ECTS'), 240);
  assert.equal(computeBenchmarkCredits('bachelor-3', 3, 'ECTS'), 180);
  assert.equal(computeBenchmarkCredits('master', 2, 'ECTS'), 120);
  assert.equal(computeBenchmarkCredits('bachelor-4', 4, 'US Semester Credits'), 120);
  assert.equal(computeBenchmarkCredits('bachelor-3', 3, 'US Semester Credits'), 90);
});

test('formatLocalGradeForCountry adapts output to target jurisdiction', () => {
  assert.match(formatLocalGradeForCountry(3.7, 'Germany'), /1\.30 \(Sehr Gut\)/);
  assert.equal(formatLocalGradeForCountry(3.7, 'United States'), '3.70 / 4.00');
  assert.match(formatLocalGradeForCountry(3.8, 'United Kingdom'), /First-Class Honours/);
});

test('deduplicateRepeatedCourses keeps all rows visible, marks superseded attempts, and scales 139 unique credits to exact 240.0 ECTS', () => {
  const rawCourses: CourseItem[] = [
    {
      id: '1',
      courseCode: 'ENG-301',
      courseTitle: 'Engineering Thermodynamics (Initial Attempt)',
      classificationSystem: 'CIP',
      classificationCode: '14.1901',
      subjectArea: 'Engineering',
      isCoreSubject: true,
      originalCredits: 3,
      convertedCredits: 5.2,
      originalGrade: 'F',
      gradePoints4Scale: 0.0,
      convertedLocalGrade: '5.00',
    },
    {
      id: '2',
      courseCode: 'ENG-301',
      courseTitle: 'Engineering Thermodynamics (Repeated Attempt)',
      classificationSystem: 'CIP',
      classificationCode: '14.1901',
      subjectArea: 'Engineering',
      isCoreSubject: true,
      originalCredits: 3,
      convertedCredits: 5.2,
      originalGrade: 'B',
      gradePoints4Scale: 3.0,
      convertedLocalGrade: '2.00',
    },
    {
      id: '3',
      courseCode: 'STAT-501',
      courseTitle: 'Applied Statistics (Initial Attempt)',
      classificationSystem: 'CIP',
      classificationCode: '27.0501',
      subjectArea: 'Mathematics & Statistics',
      isCoreSubject: false,
      originalCredits: 3,
      convertedCredits: 5.2,
      originalGrade: 'D',
      gradePoints4Scale: 1.0,
      convertedLocalGrade: '4.00',
    },
    {
      id: '4',
      courseCode: 'STAT-501',
      courseTitle: 'Applied Statistics (Repeated Attempt)',
      classificationSystem: 'CIP',
      classificationCode: '27.0501',
      subjectArea: 'Mathematics & Statistics',
      isCoreSubject: false,
      originalCredits: 3,
      convertedCredits: 5.2,
      originalGrade: 'A',
      gradePoints4Scale: 4.0,
      convertedLocalGrade: '1.00',
    },
    {
      id: '5',
      courseCode: 'ARE-404',
      courseTitle: 'Core Engineering Sequence (Consolidated 133 Credits)',
      classificationSystem: 'CIP',
      classificationCode: '14.0101',
      subjectArea: 'Engineering',
      isCoreSubject: true,
      originalCredits: 133,
      convertedCredits: 233.0,
      originalGrade: 'B',
      gradePoints4Scale: 3.0,
      convertedLocalGrade: '2.00',
    },
  ];

  const deduped = deduplicateRepeatedCourses(rawCourses);
  assert.equal(deduped.length, 5);
  assert.equal(deduped[0].isSuperseded, true);
  assert.equal(deduped[0].convertedCredits, 0);
  assert.equal(deduped[1].isSuperseded, false);
  assert.equal(deduped[2].isSuperseded, true);
  assert.equal(deduped[2].convertedCredits, 0);
  assert.equal(deduped[3].isSuperseded, false);

  const scaled = scaleUniqueCoursesToBenchmark(rawCourses, 240);
  const totalEcts = scaled.reduce((s, c) => s + c.convertedCredits, 0);
  assert.equal(Math.round(totalEcts * 10) / 10, 240.0);
});

test('recalculateEvaluation reconciles official reported CGPA and aggregate marks % into dual German grades', () => {
  const mockReport: EvaluationReport = {
    id: 'ZYN-TEST-001',
    createdAt: '2026-11-16T00:00:00.000Z',
    serviceType: 'course-by-course',
    targetCountry: 'Germany',
    credentialLevel: 'bachelor-4',
    durationYears: 4,
    studentName: 'Test Student',
    institutionName: 'Test University',
    institutionCountry: 'Pakistan',
    institutionStatus: 'Recognized',
    recognitionDetails: 'HEC Recognized',
    conferralDate: '2025-06-15',
    programTitle: 'B.Sc. Engineering',
    officialReportedSummary: {
      reportedCgpa: 2.99,
      reportedMaxGpa: 4.0,
      reportedAggregatePercentage: 66.04,
      reportedMinPassingPercentage: 40,
    },
    qualificationFramework: {
      eqfLevel: 'EQF Level 6',
      localDegreeTitle: 'German Bachelor of Science',
      nqfMapping: 'DQR Level 6',
      eheaCompliance: 'Compliant',
      equivalencyStatement: 'Comparable to German Bachelor.',
    },
    gradingScaleSummary: {
      sourceScaleName: '4.0 Scale',
      sourceMaxGrade: 4.0,
      sourceMinPassingGrade: 1.0,
      targetScaleName: 'German 1.0–5.0',
      conversionFormulaUsed: 'Modified Bavarian Formula',
    },
    metrics: {
      unweightedGpa: 0,
      weightedGpa: 0,
      reconciledCgpa: 0,
      coreMajorGpa: 0,
      aggregateMarksPercentage: null,
      convertedLocalGradeLabel: '',
      germanCgpaBasedGrade: null,
      germanMarksBasedGrade: null,
      germanDualGradeSummary: '',
      totalOriginalCredits: 0,
      totalUniqueCredits: 0,
      supersededCourseCount: 0,
      supersededOriginalCredits: 0,
      totalConvertedCredits: 0,
      benchmarkCredits: 240,
      creditUnitLabel: 'ECTS',
      creditConversionRatio: 1,
      eheaBenchmarkStatus: '',
    },
    courses: [
      {
        id: '1',
        courseCode: 'ENG-301',
        courseTitle: 'Thermodynamics (Initial)',
        classificationSystem: 'CIP',
        classificationCode: '14.1901',
        subjectArea: 'Engineering',
        isCoreSubject: true,
        originalCredits: 3,
        convertedCredits: 0,
        originalGrade: 'F',
        marksObtained: 32,
        maxMarks: 100,
        gradePoints4Scale: 0.0,
        convertedLocalGrade: '5.00',
      },
      {
        id: '2',
        courseCode: 'ENG-301',
        courseTitle: 'Thermodynamics (Repeated)',
        classificationSystem: 'CIP',
        classificationCode: '14.1901',
        subjectArea: 'Engineering',
        isCoreSubject: true,
        originalCredits: 3,
        convertedCredits: 5.2,
        originalGrade: 'B',
        marksObtained: 66,
        maxMarks: 100,
        gradePoints4Scale: 3.0,
        convertedLocalGrade: '2.00',
      },
      {
        id: '3',
        courseCode: 'ARE-404',
        courseTitle: 'Capstone & Core (Consolidated)',
        classificationSystem: 'CIP',
        classificationCode: '14.0101',
        subjectArea: 'Engineering',
        isCoreSubject: true,
        originalCredits: 136,
        convertedCredits: 234.8,
        originalGrade: 'B',
        marksObtained: 6604,
        maxMarks: 10000,
        gradePoints4Scale: 3.0,
        convertedLocalGrade: '2.00',
      },
    ],
    subjectBreakdown: [],
    groundingSources: [],
    evaluatorNotes: 'Test notes',
  };

  const result = recalculateEvaluation(mockReport, { scaleToBenchmark: true });
  assert.equal(result.metrics.totalUniqueCredits, 139);
  assert.equal(result.metrics.supersededCourseCount, 1);
  assert.equal(result.metrics.totalConvertedCredits, 240);
  assert.equal(result.metrics.reconciledCgpa, 2.99);
  assert.equal(result.metrics.aggregateMarksPercentage, 66.04);
  assert.equal(result.metrics.germanCgpaBasedGrade, 2.01);
  assert.equal(result.metrics.germanMarksBasedGrade, 2.7);
  assert.equal(
    result.metrics.germanDualGradeSummary,
    '2.01 (CGPA-based) · 2.70 (Marks-based @ 40% pass)',
  );
  assert.equal(result.subjectBreakdown.length, 1);
  assert.equal(result.subjectBreakdown[0].courseCount, 2);
});

test('scaleUniqueCoursesToBenchmark uses 2-decimal Hamilton apportionment with zero final-course distortion', () => {
  const courses44: CourseItem[] = Array.from({ length: 44 }, (_, idx) => ({
    id: `c-${idx + 1}`,
    courseCode: `CS${101 + idx}`,
    courseTitle: `Computer Science Module ${idx + 1}`,
    classificationSystem: 'CIP',
    classificationCode: '11.0701',
    subjectArea: 'Computer Science',
    isCoreSubject: true,
    originalCredits: 3,
    convertedCredits: 0,
    originalGrade: 'A-',
    gradePoints4Scale: 3.7,
    convertedLocalGrade: '1.30',
  }));

  const scaled = scaleUniqueCoursesToBenchmark(courses44, 240);
  const sum = Math.round(scaled.reduce((acc, c) => acc + c.convertedCredits, 0) * 100) / 100;
  assert.equal(sum, 240.0);

  // Every 3-credit course out of 132 credits must be 5.45 or 5.46 (never distorted to 3.7)
  for (const c of scaled) {
    assert.ok(
      c.convertedCredits === 5.45 || c.convertedCredits === 5.46,
      `Expected 5.45 or 5.46 ECTS for ${c.courseCode}, got ${c.convertedCredits}`,
    );
  }

  // 3 equal courses totaling 9 credits scaled to 100 ECTS -> 33.33, 33.33, 33.34 (±0.01 on final row)
  const threeCourses: CourseItem[] = [0, 1, 2].map((i) => ({
    ...courses44[0],
    id: `t-${i}`,
    courseCode: `T${i + 1}`,
    originalCredits: 3,
  }));
  const scaledThree = scaleUniqueCoursesToBenchmark(threeCourses, 100);
  assert.deepEqual(
    scaledThree.map((c) => c.convertedCredits),
    [33.33, 33.33, 33.34],
  );
});

test('non-graded Pass courses count toward total ECTS and unique credits but are excluded from GPA', () => {
  const report: EvaluationReport = {
    id: 'ZYN-TEST-PASS',
    createdAt: '2026-11-16T00:00:00.000Z',
    serviceType: 'course-by-course',
    targetCountry: 'Germany',
    credentialLevel: 'bachelor-4',
    durationYears: 4,
    studentName: 'Pass Student',
    institutionName: 'Test University',
    institutionCountry: 'Pakistan',
    institutionStatus: 'Recognized',
    recognitionDetails: 'HEC Recognized',
    conferralDate: '2025-06-15',
    programTitle: 'B.S. Computer Science',
    qualificationFramework: {
      eqfLevel: 'EQF Level 6',
      localDegreeTitle: 'German Bachelor of Science',
      nqfMapping: 'DQR Level 6',
      eheaCompliance: 'Compliant',
      equivalencyStatement: 'Comparable to German Bachelor.',
    },
    gradingScaleSummary: {
      sourceScaleName: '4.0 Scale',
      sourceMaxGrade: 4.0,
      sourceMinPassingGrade: 1.0,
      targetScaleName: 'German 1.0–5.0',
      conversionFormulaUsed: 'Modified Bavarian Formula',
    },
    metrics: {
      unweightedGpa: 0,
      weightedGpa: 0,
      reconciledCgpa: 0,
      coreMajorGpa: 0,
      aggregateMarksPercentage: null,
      convertedLocalGradeLabel: '',
      germanCgpaBasedGrade: null,
      germanMarksBasedGrade: null,
      germanDualGradeSummary: '',
      totalOriginalCredits: 0,
      totalUniqueCredits: 0,
      supersededCourseCount: 0,
      supersededOriginalCredits: 0,
      totalConvertedCredits: 0,
      benchmarkCredits: 240,
      creditUnitLabel: 'ECTS',
      creditConversionRatio: 1,
      eheaBenchmarkStatus: '',
    },
    courses: [
      {
        id: 'g-1',
        courseCode: 'CS-101',
        courseTitle: 'Algorithms',
        classificationSystem: 'CIP',
        classificationCode: '11.0701',
        subjectArea: 'Computer Science',
        isCoreSubject: true,
        originalCredits: 120,
        convertedCredits: 0,
        originalGrade: 'A',
        gradePoints4Scale: 4.0,
        convertedLocalGrade: '1.00',
      },
      {
        id: 'p-1',
        courseCode: 'ISL-101',
        courseTitle: 'Community Service & Seminar',
        classificationSystem: 'CIP',
        classificationCode: '30.0000',
        subjectArea: 'General Studies',
        isCoreSubject: false,
        originalCredits: 12,
        convertedCredits: 0,
        originalGrade: 'Pass',
        gradePoints4Scale: 0.0,
        convertedLocalGrade: '5.00',
      },
    ],
    subjectBreakdown: [],
    groundingSources: [],
    evaluatorNotes: '',
  };

  const result = recalculateEvaluation(report, { scaleToBenchmark: true });
  const passCourse = result.courses.find((c) => c.id === 'p-1')!;
  assert.equal(isNonGradedPassCourse(passCourse), true);
  assert.equal(passCourse.convertedLocalGrade, NON_GRADED_PASS_LABEL);
  assert.equal(result.metrics.totalUniqueCredits, 132);
  assert.equal(result.metrics.totalConvertedCredits, 240.0);
  // GPA must remain 4.00 (not dragged down by 0.0 on the Pass course)
  assert.equal(result.metrics.weightedGpa, 4.0);
  assert.equal(result.metrics.unweightedGpa, 4.0);
  const genGroup = result.subjectBreakdown.find((g) => g.subjectArea === 'General Studies')!;
  assert.equal(genGroup.subjectLocalGrade, NON_GRADED_PASS_LABEL);
});
