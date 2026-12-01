import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_PROFILE,
  sanitizeCachedEvaluation,
  sanitizeCachedProfile,
} from './storage';
import { createSampleReport } from '../data/sampleTranscripts';

test('sanitizeCachedProfile overrides legacy INDIMA and Dr. Elena Rostova values with Zynome Scholar defaults', () => {
  const legacyCached = {
    organizationName: 'INDIMA Open Credential Advisory',
    counselorName: 'Dr. Elena Rostova',
    counselorTitle: 'Senior Academic Credential Evaluator',
    customFooterText:
      'Prepared via INDIMA Open Academic Credential Evaluation Framework · Advisory Equivalency Analysis',
    logoMonogram: 'IO',
  };

  const migrated = sanitizeCachedProfile(legacyCached);
  assert.deepEqual(migrated, DEFAULT_PROFILE);
  assert.equal(migrated.organizationName, 'Zynome Scholar');
  assert.equal(migrated.counselorName, 'Ali Daraz');
  assert.equal(migrated.counselorTitle, 'Founder & Lead Academic Advisor, Zynome Scholar');
  assert.equal(migrated.customFooterText, 'Credential Intelligence · By Zynome Core');
  assert.equal(migrated.logoMonogram, 'ZS');
});

test('sanitizeCachedProfile preserves genuinely custom non-legacy profile edits', () => {
  const custom = {
    organizationName: 'Berlin Academic Registry',
    counselorName: 'Prof. Lukas Weber',
    counselorTitle: 'Director of Admissions',
    customFooterText: 'Custom Verification Footer',
    logoMonogram: 'BAR',
  };

  const result = sanitizeCachedProfile(custom);
  assert.deepEqual(result, custom);
});

test('sanitizeCachedEvaluation migrates legacy IND- IDs to ZYN-', () => {
  const sample = createSampleReport('course-by-course');
  sample.id = 'IND-2026-4411';
  sample.evaluatorNotes = 'Generated via INDIMA Open workflow';

  const migrated = sanitizeCachedEvaluation(sample);
  assert.equal(migrated.id, 'ZYN-2026-4411');
  assert.equal(migrated.evaluatorNotes, 'Generated via Zynome Scholar workflow');
});

test('sanitizeCachedEvaluation strips cached internal API rate-limit warnings', () => {
  const sample = createSampleReport('course-by-course');
  sample.evaluatorNotes =
    'Standard conversion applied. (Note: Live web search verification was skipped due to API rate limits; click "Verify Institution (Search)" to retry.)';
  const cleaned = sanitizeCachedEvaluation(sample);
  assert.equal(cleaned.evaluatorNotes, 'Standard conversion applied.');
});
