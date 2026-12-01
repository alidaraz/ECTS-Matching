import test from 'node:test';
import assert from 'node:assert/strict';
import {
  compressTranscriptCourses,
  estimateOfflineBulkUniversities,
  estimateOfflineProgramCriteria,
  mapCodesOrIdsToCourseIds,
} from './offlineEstimator';
import type { CourseItem } from '../types/evaluation';

const mockTranscript: CourseItem[] = [
  {
    id: 'c-fail',
    courseCode: 'CS-101',
    courseTitle: 'Programming Fundamentals',
    classificationSystem: 'CIP',
    classificationCode: '11.0201',
    subjectArea: 'Computer & Information Sciences',
    isSuperseded: true,
    originalCredits: 3,
    convertedCredits: 0,
    originalGrade: 'F',
    gradePoints4Scale: 0,
    convertedLocalGrade: '5.00',
  },
  {
    id: 'c-pass-1',
    courseCode: 'CS-101',
    courseTitle: 'Programming Fundamentals',
    classificationSystem: 'CIP',
    classificationCode: '11.0201',
    subjectArea: 'Computer & Information Sciences',
    originalCredits: 3,
    convertedCredits: 40,
    originalGrade: 'A',
    gradePoints4Scale: 4.0,
    convertedLocalGrade: '1.00',
  },
  {
    id: 'c-pass-2',
    courseCode: 'CS-302',
    courseTitle: 'Machine Learning & Artificial Intelligence',
    classificationSystem: 'CIP',
    classificationCode: '11.0102',
    subjectArea: 'Computer & Information Sciences',
    originalCredits: 3,
    convertedCredits: 30,
    originalGrade: 'A-',
    gradePoints4Scale: 3.7,
    convertedLocalGrade: '1.30',
  },
  {
    id: 'c-math-1',
    courseCode: 'MATH-204',
    courseTitle: 'Probability & Statistics',
    classificationSystem: 'CIP',
    classificationCode: '27.0501',
    subjectArea: 'Mathematics & Statistics',
    originalCredits: 3,
    convertedCredits: 22,
    originalGrade: 'B+',
    gradePoints4Scale: 3.3,
    convertedLocalGrade: '1.70',
  },
];

test('compressTranscriptCourses outputs deduplicated passed courses as [{ code, title, ects, group }]', () => {
  const compressed = compressTranscriptCourses(mockTranscript);
  assert.equal(compressed.length, 3);
  assert.deepEqual(compressed[0], {
    code: 'CS-101',
    title: 'Programming Fundamentals',
    ects: 40,
    group: 'Computer & Information Sciences',
  });
});

test('mapCodesOrIdsToCourseIds maps course codes cleanly without duplicating IDs', () => {
  const eligible = mockTranscript.filter((c) => !c.isSuperseded);
  const assigned = new Set<string>();
  const bucket1 = mapCodesOrIdsToCourseIds(['CS-101', 'cs 302', 'CS-101'], eligible, assigned);
  const bucket2 = mapCodesOrIdsToCourseIds(['CS-101', 'MATH-204'], eligible, assigned);
  assert.deepEqual(bucket1, ['c-pass-1', 'c-pass-2']);
  assert.deepEqual(bucket2, ['c-math-1']);
});

test('estimateOfflineProgramCriteria applies standard 60/18 European Master rules when criteria text is empty', () => {
  const estimate = estimateOfflineProgramCriteria({
    programUrl: 'https://www.uni-bonn.de/en/studying/masters/computer-science',
    targetCountry: 'Germany',
    courses: mockTranscript,
  });

  assert.equal(estimate.matchOrigin, 'offline-estimate');
  assert.equal(estimate.targetCountry, 'Germany');
  assert.equal(estimate.requirements?.length, 2);
  assert.equal(estimate.requirements?.[0].requiredEcts, 60);
  assert.equal(estimate.requirements?.[1].requiredEcts, 18);
  assert.ok((estimate.requirements?.[0].matchedCourseIds.length ?? 0) >= 1);
  assert.ok((estimate.requirements?.[1].matchedCourseIds.length ?? 0) >= 1);
});

test('estimateOfflineProgramCriteria parses explicit ECTS, IELTS, portal, and deadlines from backup text', () => {
  const estimate = estimateOfflineProgramCriteria({
    universityName: 'TU Munich',
    programTitle: 'M.Sc. Informatics',
    targetCountry: 'Germany',
    criteriaText:
      'NC-Restricted. Apply via Uni-Assist. Minimum grade 2.20. IELTS 6.5 required. Deadline May 31. Requires 45 ECTS in Computer Science and 20 ECTS in Mathematics.',
    courses: mockTranscript,
  });

  assert.equal(estimate.admissionType, 'nc-restricted');
  assert.equal(estimate.submissionPortal, 'Via Uni-Assist');
  assert.equal(estimate.languageRequirement, 'IELTS 6.5 / CEFR B2');
  assert.equal(estimate.applicationDeadline, 'May 31');
  assert.equal(estimate.requirements?.length, 2);
  assert.equal(estimate.requirements?.[0].requiredEcts, 45);
  assert.equal(estimate.requirements?.[1].requiredEcts, 20);
});

test('estimateOfflineBulkUniversities creates offline cards for multi-university paste on 429', () => {
  const bulk = `1) https://www.uni-bonn.de/en/studying/masters/computer-science
2) Politecnico di Milano (Italy) — M.Sc. Computer Science: IELTS 6.0, 60 ECTS Computer Science`;
  const list = estimateOfflineBulkUniversities(bulk, 'Germany', mockTranscript);
  assert.equal(list.length, 2);
  assert.equal(list[0].matchOrigin, 'offline-estimate');
  assert.equal(list[1].targetCountry, 'Italy');
  assert.equal(list[1].languageRequirement, 'IELTS 6.0 / CEFR B2');
});
