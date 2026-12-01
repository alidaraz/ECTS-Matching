import test from 'node:test';
import assert from 'node:assert/strict';
import {
  convertCountryProfile,
  evaluateGradeAgainstCutoff,
} from './gradingEngine';
import { createSampleReport } from '../data/sampleTranscripts';

test('convertCountryProfile computes native scales for Germany, Italy, Netherlands, France, UK CATS, Russia ZET, and Nordic EHEA', () => {
  const sample = createSampleReport('course-by-course');

  // Germany: dual CGPA & Marks + 240 ECTS
  const de = convertCountryProfile(sample.metrics, 'Germany');
  assert.equal(de.countryCode, 'DE');
  assert.equal(de.isLowerBetter, true);
  assert.equal(de.primaryGradeLabel, 'DE 1.40');
  assert.match(de.secondaryGradeLabel, /CGPA 1\.40/);
  assert.match(de.secondaryGradeLabel, /Marks 1\.78/);

  // Italy: 30-point scale + /110 final mark
  const it = convertCountryProfile(sample.metrics, 'Italy');
  assert.equal(it.countryCode, 'IT');
  assert.equal(it.isLowerBetter, false);
  assert.match(it.primaryGradeLabel, /IT 28\.4\/30/);
  assert.match(it.secondaryGradeLabel, /104\/110/);

  // Netherlands: 1.0 - 10.0 scale
  const nl = convertCountryProfile(sample.metrics, 'Netherlands');
  assert.match(nl.primaryGradeLabel, /NL 9\.4\/10/);

  // France: 0.0 - 20.0 scale
  const fr = convertCountryProfile(sample.metrics, 'France');
  assert.match(fr.primaryGradeLabel, /FR 18\.7\/20/);

  // UK: Honours + 2 CATS = 1 ECTS (240 ECTS -> 480 CATS)
  const uk = convertCountryProfile(sample.metrics, 'United Kingdom');
  assert.equal(uk.creditUnitName, 'CATS');
  assert.equal(uk.localEquivalentCredits, 480);
  assert.match(uk.primaryGradeLabel, /2:1 \(Upper Second\)/);
  assert.match(uk.creditConversionNote, /480 CATS/);

  // Russia: 1 ZET = 1 ECTS
  const ru = convertCountryProfile(sample.metrics, 'Russia');
  assert.equal(ru.creditUnitName, 'ZET');
  assert.equal(ru.localEquivalentCredits, 240);
  assert.match(ru.creditConversionNote, /240\.0 ZET/);

  // Sweden: ECTS A-F grading scale
  const se = convertCountryProfile(sample.metrics, 'Sweden');
  assert.match(se.primaryGradeLabel, /SE ECTS B/);
});

test('evaluateGradeAgainstCutoff handles German dual-scale risk and Italian /30 or /110 cutoffs', () => {
  const sample = createSampleReport('course-by-course');
  const dualRiskMetrics = {
    ...sample.metrics,
    weightedGpa: 2.99,
    germanCgpaBasedGrade: 2.01,
    germanMarksBasedGrade: 2.7,
  };

  const de = convertCountryProfile(dualRiskMetrics, 'Germany');
  const deCutoff = evaluateGradeAgainstCutoff(de, '2.50');
  assert.equal(deCutoff.meetsCutoff, true);
  assert.equal(deCutoff.hasDualScaleRisk, true);
  assert.equal(deCutoff.comparisonDisplay, 'DE 2.01 / Cutoff 2.50');

  const it = convertCountryProfile(sample.metrics, 'Italy');
  const itCutoff = evaluateGradeAgainstCutoff(it, '24/30');
  assert.equal(itCutoff.meetsCutoff, true);

  const uk = convertCountryProfile(sample.metrics, 'United Kingdom');
  const ukCutoffFirst = evaluateGradeAgainstCutoff(uk, '1st');
  assert.equal(ukCutoffFirst.meetsCutoff, false);
  const ukCutoff21 = evaluateGradeAgainstCutoff(uk, '2:1');
  assert.equal(ukCutoff21.meetsCutoff, true);
});
