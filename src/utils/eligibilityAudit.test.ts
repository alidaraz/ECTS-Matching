import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assignCourseToBucket,
  computeEligibilityScorecard,
  enforceUniqueCourseAssignments,
  getEligibleTranscriptCourses,
  matchCoursesToRequirements,
  removeCourseFromBucket,
} from './eligibilityAudit';
import { createSampleReport } from '../data/sampleTranscripts';
import type { EligibilityRequirement } from '../types/evaluation';

test('getEligibleTranscriptCourses excludes superseded and failed attempts', () => {
  const sample = createSampleReport('course-by-course');
  const eligible = getEligibleTranscriptCourses(sample.courses);

  assert.equal(sample.courses.length, 14);
  assert.equal(eligible.length, 13);
  assert.ok(!eligible.some((c) => c.id === 'c-5-init'));
  assert.ok(eligible.some((c) => c.id === 'c-5'));
});

test('matchCoursesToRequirements assigns each passed course once and computes ELIGIBLE / BORDERLINE / DEFICIT', () => {
  const sample = createSampleReport('course-by-course');
  const requirements: EligibilityRequirement[] = [
    {
      id: 'req-cs',
      subjectName: 'Computer Science & Programming',
      requiredEcts: 60,
      keywords: ['11.', '14.09', 'programming', 'operating systems', 'machine learning', 'computer'],
      matchedCourseIds: [],
    },
    {
      id: 'req-math',
      subjectName: 'Mathematics & Statistics',
      requiredEcts: 18,
      keywords: ['27.', 'calculus', 'linear algebra', 'probability', 'statistics'],
      matchedCourseIds: [],
    },
    {
      id: 'req-econ',
      subjectName: 'Economics & Business',
      requiredEcts: 20,
      keywords: ['52.', 'economics', 'microeconomics', 'macroeconomics'],
      matchedCourseIds: [],
    },
  ];

  const matched = matchCoursesToRequirements(sample.courses, requirements);
  const scorecard = computeEligibilityScorecard(sample.courses, matched);

  assert.equal(scorecard.rows.length, 3);
  assert.equal(scorecard.rows[0].status, 'ELIGIBLE');
  assert.match(scorecard.rows[0].deltaLabel, /\+.*ECTS Surplus/);
  assert.ok(!scorecard.rows[0].matchedCourses.some((c) => c.courseCode === 'HUM-201'));

  // Math earned in sample under 2-decimal apportionment is 5.63 + 5.63 + 5.62 = 16.88 -> 16.9 ECTS vs 18.0 required -> -1.1 ECTS -> BORDERLINE!
  assert.equal(scorecard.rows[1].earnedEcts, 16.9);
  assert.equal(scorecard.rows[1].status, 'BORDERLINE');
  assert.equal(scorecard.rows[1].deltaLabel, '-1.1 ECTS Short — Check Course Syllabus');

  // Economics earned is 0.0 vs 20.0 -> DEFICIT
  assert.equal(scorecard.rows[2].status, 'DEFICIT');
  assert.equal(scorecard.rows[2].deltaLabel, '-20.0 ECTS Short');

  assert.equal(scorecard.overallStatus, 'DEFICIT');
  assert.match(scorecard.verdictHeadline, /Subject Credit Deficit Detected in 1 Module/);
});

test('assignCourseToBucket moves a course between buckets without double counting and updates status live', () => {
  const sample = createSampleReport('course-by-course');
  const initial: EligibilityRequirement[] = [
    {
      id: 'req-cs',
      subjectName: 'Computer Science',
      requiredEcts: 150,
      keywords: ['11.', '14.09', 'computer'],
      matchedCourseIds: [],
    },
    {
      id: 'req-math',
      subjectName: 'Mathematics & Quantitative Methods',
      requiredEcts: 18,
      keywords: ['27.', 'calculus', 'algebra', 'probability'],
      matchedCourseIds: [],
    },
  ];

  const matched = matchCoursesToRequirements(sample.courses, initial);
  const before = computeEligibilityScorecard(sample.courses, matched);
  assert.equal(before.rows[1].status, 'BORDERLINE');

  // Reassign BIO-210 (Computational Biology, 5.6 ECTS) into Mathematics & Quantitative Methods
  const reassigned = assignCourseToBucket(matched, 'c-9', 'req-math');
  const deduped = enforceUniqueCourseAssignments(sample.courses, reassigned);

  // Confirm c-9 appears in at most one bucket
  const occurrences = deduped.filter((r) => r.matchedCourseIds.includes('c-9')).length;
  assert.equal(occurrences, 1);

  const after = computeEligibilityScorecard(sample.courses, deduped);
  assert.equal(after.rows[1].earnedEcts, 22.5);
  assert.equal(after.rows[1].status, 'ELIGIBLE');
  assert.equal(after.overallStatus, 'ELIGIBLE');
  assert.equal(
    after.verdictHeadline,
    'Meets All Subject-Specific ECTS Prerequisites (2/2 Modules Fulfilled)',
  );

  // Remove c-9 and confirm it reverts cleanly
  const removed = removeCourseFromBucket(deduped, 'c-9', 'req-math');
  const reverted = computeEligibilityScorecard(sample.courses, removed);
  assert.equal(reverted.rows[1].earnedEcts, 16.9);
  assert.equal(reverted.rows[1].status, 'BORDERLINE');
});
