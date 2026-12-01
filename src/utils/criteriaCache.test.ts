import test from 'node:test';
import assert from 'node:assert/strict';
import {
  UNI_CRITERIA_CACHE_KEY,
  applyCachedCriteriaToStudent,
  clearUniversityCriteriaCache,
  getCachedCriteriaCount,
  lookupCachedUniversityCriteria,
  normalizeProgramCacheKey,
  normalizeUrlCacheKey,
  saveUniversityCriteriaToCache,
  type StorageLike,
} from './criteriaCache';
import type { CourseItem } from '../types/evaluation';

function createMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (k) => (map.has(k) ? map.get(k)! : null),
    setItem: (k, v) => {
      map.set(k, v);
    },
    removeItem: (k) => {
      map.delete(k);
    },
  };
}

const sampleCourses: CourseItem[] = [
  {
    id: 'c1',
    courseCode: 'CS-101',
    courseTitle: 'Algorithms and Data Structures',
    classificationSystem: 'CIP',
    classificationCode: '11.0701',
    subjectArea: 'Computer & Information Sciences',
    originalCredits: 4,
    convertedCredits: 32,
    originalGrade: 'A',
    gradePoints4Scale: 4.0,
    convertedLocalGrade: '1.00',
  },
  {
    id: 'c2',
    courseCode: 'MATH-201',
    courseTitle: 'Linear Algebra and Probability Statistics',
    classificationSystem: 'CIP',
    classificationCode: '27.0101',
    subjectArea: 'Mathematics & Statistics',
    originalCredits: 3,
    convertedCredits: 24,
    originalGrade: 'A-',
    gradePoints4Scale: 3.7,
    convertedLocalGrade: '1.30',
  },
];

test('normalizeUrlCacheKey strips www, trailing slashes, hashes, and UTM params', () => {
  const a = normalizeUrlCacheKey(
    'https://www.uni-bonn.de/en/studying/masters/cs/?utm_source=google&lang=en#requirements',
  );
  const b = normalizeUrlCacheKey('https://uni-bonn.de/en/studying/masters/cs?lang=en');
  assert.equal(a, b);
  assert.equal(a, 'url:uni-bonn.de/en/studying/masters/cs?lang=en');
  assert.equal(normalizeUrlCacheKey('not-a-url'), null);
});

test('normalizeProgramCacheKey builds stable key from university, program, and country', () => {
  const k1 = normalizeProgramCacheKey('University of Bonn', 'M.Sc. Computer Science', 'Germany');
  const k2 = normalizeProgramCacheKey('  university   of bonn ', 'M Sc Computer Science!', 'germany');
  assert.equal(k1, k2);
  assert.equal(k1, 'prog:university of bonn|m sc computer science|germany');
});

test('saveUniversityCriteriaToCache persists under zynome_uni_criteria_cache_v1 and matches new student locally', () => {
  const storage = createMemoryStorage();

  saveUniversityCriteriaToCache(
    {
      universityName: 'University of Bonn',
      programTitle: 'M.Sc. Computer Science',
      programUrl: 'https://www.uni-bonn.de/en/studying/masters/cs/',
      targetCountry: 'Germany',
      admissionType: 'nc-free',
      admissionTypeSource: 'Extracted from URL/Criteria',
      minGradeCutoff: '2.50',
      cutoffSource: 'Extracted from URL/Criteria',
      languageRequirement: 'IELTS 6.5 (min 6.0)',
      moiMentioned: false,
      intakeLabel: 'Winter 2026/27',
      applicationOpens: 'May 1',
      applicationDeadline: 'July 15',
      submissionPortal: 'Direct Portal',
      tuitionSummary: '€0 Tuition · ~€315/sem fee',
      requirements: [
        {
          subjectName: 'Computer Science Core',
          requiredEcts: 30,
          keywords: ['algorithms', '11.'],
        },
        {
          subjectName: 'Mathematics & Statistics',
          requiredEcts: 18,
          keywords: ['linear algebra', 'statistics', '27.'],
        },
      ],
    },
    storage,
  );

  assert.ok(storage.getItem(UNI_CRITERIA_CACHE_KEY));
  assert.equal(getCachedCriteriaCount(storage), 1);

  // Hit by normalized URL
  const hitByUrl = lookupCachedUniversityCriteria(
    { programUrl: 'https://uni-bonn.de/en/studying/masters/cs?utm_medium=cpc' },
    storage,
  );
  assert.ok(hitByUrl);
  assert.equal(hitByUrl.languageRequirement, 'IELTS 6.5 (min 6.0)');

  // Hit by university + program + country even without URL
  const hitByName = lookupCachedUniversityCriteria(
    {
      universityName: 'University of Bonn',
      programTitle: 'M.Sc. Computer Science',
      targetCountry: 'Germany',
    },
    storage,
  );
  assert.ok(hitByName);

  // Apply locally to a student in 0ms
  const patch = applyCachedCriteriaToStudent(hitByUrl, sampleCourses);
  assert.equal(patch.matchOrigin, 'cache');
  assert.equal(patch.requirements?.length, 2);
  assert.deepEqual(patch.requirements?.[0].matchedCourseIds, ['c1']);
  assert.deepEqual(patch.requirements?.[1].matchedCourseIds, ['c2']);

  clearUniversityCriteriaCache(storage);
  assert.equal(getCachedCriteriaCount(storage), 0);
});
