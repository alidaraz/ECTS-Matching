import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildTranscriptFilesFingerprint,
  getCachedExtractedEvaluation,
  retargetCachedEvaluation,
  saveExtractedEvaluationToCache,
} from './evaluationCache';
import { createSampleReport } from '../data/sampleTranscripts';

function createMemoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
  };
}

test('buildTranscriptFilesFingerprint is deterministic and order-independent across multi-DMC uploads', () => {
  const fpA = buildTranscriptFilesFingerprint([
    { name: 'Sem_2_DMC.pdf', sizeBytes: 420100 },
    { name: 'Sem_1_DMC.pdf', sizeBytes: 380500 },
  ]);
  const fpB = buildTranscriptFilesFingerprint([
    { name: 'sem_1_dmc.pdf', sizeBytes: 380500 },
    { name: 'SEM_2_DMC.PDF', sizeBytes: 420100 },
  ]);
  assert.equal(fpA, fpB);
  assert.equal(fpA, 'sem_1_dmc.pdf::380500|sem_2_dmc.pdf::420100');
});

test('saveExtractedEvaluationToCache & getCachedExtractedEvaluation round-trip extracted courses cleanly', () => {
  const storage = createMemoryStorage();
  const sample = createSampleReport('course-by-course');
  const fp = buildTranscriptFilesFingerprint([{ name: 'Transcript.pdf', sizeBytes: 512000 }]);

  assert.equal(getCachedExtractedEvaluation(fp, storage), null);
  saveExtractedEvaluationToCache(fp, sample, storage);

  const loaded = getCachedExtractedEvaluation(fp, storage);
  assert.ok(loaded);
  assert.equal(loaded.studentName, sample.studentName);
  assert.equal(loaded.courses.length, sample.courses.length);
});

test('retargetCachedEvaluation switches target country locally (Germany -> UK -> USA) with 0 API calls and accurate credit scaling', () => {
  const germanyReport = createSampleReport('course-by-course');

  // Switch Germany -> United Kingdom
  const ukReport = retargetCachedEvaluation(germanyReport, {
    serviceType: 'course-by-course',
    targetCountry: 'United Kingdom',
    credentialLevel: 'bachelor-4',
    durationYears: 4,
  });
  assert.equal(ukReport.targetCountry, 'United Kingdom');
  assert.equal(ukReport.metrics.creditUnitLabel, 'ECTS');
  assert.equal(ukReport.metrics.benchmarkCredits, 240);
  assert.match(ukReport.metrics.convertedLocalGradeLabel, /Honours|2:1|2:2|First-Class/i);
  assert.match(ukReport.gradingScaleSummary.targetScaleName, /UK Honours/i);
  assert.match(ukReport.qualificationFramework.localDegreeTitle, /United Kingdom/i);
  assert.ok(!/German/i.test(ukReport.qualificationFramework.localDegreeTitle));

  // Switch Germany -> United States (120 US Semester Credits, 4.00 scale)
  const usReport = retargetCachedEvaluation(germanyReport, {
    serviceType: 'gpa',
    targetCountry: 'United States',
    credentialLevel: 'bachelor-4',
    durationYears: 4,
  });
  assert.equal(usReport.targetCountry, 'United States');
  assert.equal(usReport.metrics.creditUnitLabel, 'US Semester Credits');
  assert.equal(usReport.metrics.benchmarkCredits, 120);
  assert.equal(usReport.metrics.totalConvertedCredits, 120);
  assert.match(usReport.metrics.convertedLocalGradeLabel, /\/ 4\.00/);
});
