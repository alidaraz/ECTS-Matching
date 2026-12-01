import test from 'node:test';
import assert from 'node:assert/strict';
import {
  attachQueuedUniversitiesToReport,
  buildApplicantProfileCacheKey,
  buildCourseFinderCacheKey,
  buildEvaluationReportFromBatchFinderHandoff,
  buildEvaluationReportFromFinderHandoff,
  chunkItemsIntoBatches,
  collectExcludedPairs,
  collectSelectedQueuedUniversities,
  compactProfileToDetectedProfile,
  countTotalFinderUniversities,
  createSampleCourseFinderSession,
  createSampleCvOnlyCourseFinderSession,
  createSampleExpandedPrograms,
  formatWhatsAppRecommendationsSummary,
  generateCourseFinderOptionsPdf,
  getAllFinderUniversityKeys,
  getDefaultSelectedFinderUniversityKeys,
  getEligibilityBadgeStyle,
  getHighMatchUniversityKeys,
  getTopSafeUniversityKeys,
  mergeExpandedRecommendations,
  sortAndFilterRecommendations,
} from './courseFinderEngine';
import { DEFAULT_PROFILE } from './storage';
import { createSampleReport } from '../data/sampleTranscripts';

test('getEligibilityBadgeStyle maps High Match (green), Strong Fit (teal), and Pathway Option (amber)', () => {
  const high = getEligibilityBadgeStyle(95);
  assert.equal(high.tone, 'green');
  assert.equal(high.label, '95% High Match');

  const strong = getEligibilityBadgeStyle(80);
  assert.equal(strong.tone, 'teal');
  assert.equal(strong.label, '80% Strong Fit');

  const pathway = getEligibilityBadgeStyle(68);
  assert.equal(pathway.tone, 'amber');
  assert.equal(pathway.label, '68% Pathway Option');
});

test('sortAndFilterRecommendations sorts descending and strictly enforces MOI-only filter', () => {
  const full = createSampleCourseFinderSession({
    englishRequirement: 'ielts-available',
  });
  // Verify descending sort order
  for (let i = 1; i < full.recommendations.length; i += 1) {
    assert.ok(
      full.recommendations[i - 1].matchPercent >= full.recommendations[i].matchPercent,
      'Recommendations must be sorted highest to lowest matchPercent',
    );
    assert.equal(full.recommendations[i].rank, i + 1);
  }

  // Strictly enforce MOI-only filter
  const moiOnly = sortAndFilterRecommendations(full.recommendations, {
    ...full.filtersApplied,
    englishRequirement: 'moi-only',
  });
  assert.ok(moiOnly.length >= 4, 'Expected MOI-compatible programs to remain');
  for (const prog of moiOnly) {
    for (const uni of prog.universities) {
      assert.equal(
        uni.moiAccepted,
        true,
        `University ${uni.universityName} should not appear under MOI-only filter`,
      );
    }
  }
});

test('buildCourseFinderCacheKey is deterministic and order-insensitive for targetCountries', () => {
  const keyA = buildCourseFinderCacheKey({
    transcriptFingerprint: 'abc:1024',
    cvFingerprint: 'cv:2048',
    savedEvalId: null,
    filters: {
      targetCountries: ['Italy', 'Germany', 'United Kingdom'],
      studyLevel: 'master',
      englishRequirement: 'moi-only',
      institutionType: 'public-low-tuition',
    },
  });
  const keyB = buildCourseFinderCacheKey({
    transcriptFingerprint: 'abc:1024',
    cvFingerprint: 'cv:2048',
    savedEvalId: null,
    filters: {
      targetCountries: ['United Kingdom', 'Germany', 'Italy'],
      studyLevel: 'master',
      englishRequirement: 'moi-only',
      institutionType: 'public-low-tuition',
    },
  });
  assert.equal(keyA, keyB);
});

test('formatWhatsAppRecommendationsSummary generates clean plain-text message with courses and universities', () => {
  const session = createSampleCourseFinderSession();
  const text = formatWhatsAppRecommendationsSummary(session);
  assert.match(text, /Zynome Scholar/);
  assert.match(text, /#1 M\.Sc\. Computer Science & Distributed Systems/);
  assert.match(text, /Technische Universität Berlin/);
  assert.match(text, /95% High Match/);
});

test('generateCourseFinderOptionsPdf produces a valid branded A4 Zynome Scholar PDF', () => {
  const session = createSampleCourseFinderSession();
  const doc = generateCourseFinderOptionsPdf(session, DEFAULT_PROFILE);
  assert.ok(doc.getNumberOfPages() >= 1);
  const uri = doc.output('datauristring');
  assert.ok(uri.length > 2000);
});

test('buildEvaluationReportFromFinderHandoff injects clicked university into Multi-University Shortlist', () => {
  const saved = createSampleReport('course-by-course');
  const session = createSampleCourseFinderSession();
  const targetUni = session.recommendations[0].universities[0];

  const handoffReport = buildEvaluationReportFromFinderHandoff(
    {
      universityName: targetUni.universityName,
      programTitle: session.recommendations[0].programTitle,
      country: targetUni.country,
      minGradeCutoff: targetUni.minGradeCutoff,
      admissionType: targetUni.admissionType,
      languageRequirement: targetUni.englishAndCutoff,
      moiMentioned: targetUni.moiAccepted,
      tuitionSummary: targetUni.tuitionAndIntakes,
      sourceEvaluationId: saved.id,
      detectedProfile: session.detectedProfile,
      parsedCourses: session.parsedCourses,
    },
    [saved],
  );

  assert.equal(handoffReport.id, saved.id);
  const shortlist = handoffReport.eligibilityAudit?.shortlist ?? [];
  assert.equal(shortlist.length, 1);
  assert.equal(shortlist[0].universityName, 'Technische Universität Berlin');
  assert.equal(shortlist[0].programTitle, 'M.Sc. Computer Science & Distributed Systems');
  assert.equal(shortlist[0].targetCountry, 'Germany');
});

test('getDefaultSelectedFinderUniversityKeys pre-selects top 4 unique universities across highest-matching programs', () => {
  const session = createSampleCourseFinderSession();
  const keys = getDefaultSelectedFinderUniversityKeys(session.recommendations, 4);
  assert.equal(keys.length, 4);
  const queued = collectSelectedQueuedUniversities(session.recommendations, keys);
  assert.equal(queued.length, 4);
  assert.equal(queued[0].universityName, 'Technische Universität Berlin');
  assert.equal(queued[1].universityName, 'University of Passau');
  assert.equal(queued[2].universityName, 'University of Bologna');
  assert.equal(queued[3].universityName, 'FAU Erlangen-Nürnberg');
});

test('buildEvaluationReportFromBatchFinderHandoff injects all selected universities without duplicates', () => {
  const saved = createSampleReport('course-by-course');
  const session = createSampleCourseFinderSession();
  const keys = getDefaultSelectedFinderUniversityKeys(session.recommendations, 4);
  const queued = collectSelectedQueuedUniversities(session.recommendations, keys);

  const batchReport = buildEvaluationReportFromBatchFinderHandoff(
    {
      mode: 'transcript-ready',
      universities: queued,
      detectedProfile: session.detectedProfile,
      sourceEvaluationId: saved.id,
      parsedCourses: session.parsedCourses,
    },
    [saved],
  );

  const shortlist = batchReport.eligibilityAudit?.shortlist ?? [];
  assert.equal(shortlist.length, 4);
  assert.equal(batchReport.eligibilityAudit?.includeInPdf, true);

  // Re-attaching the exact same universities does not duplicate entries
  const deduped = attachQueuedUniversitiesToReport(batchReport, queued);
  assert.equal(deduped.eligibilityAudit?.shortlist?.length, 4);
});

test('createSampleCvOnlyCourseFinderSession models Case B (cv-only, no parsed courses)', () => {
  const cvSession = createSampleCvOnlyCourseFinderSession();
  assert.equal(cvSession.detectedProfile.intakeMode, 'cv-only');
  assert.equal(cvSession.parsedCourses, undefined);
  assert.ok(cvSession.recommendations.length >= 4);
});

test('Bulk selection helpers compute Top 5 Safe, High-Match (85%+), and Select All counts accurately', () => {
  const session = createSampleCourseFinderSession();
  const totalUnis = countTotalFinderUniversities(session.recommendations);
  assert.equal(totalUnis, 36); // 6 programs x 6 universities each

  const top5 = getTopSafeUniversityKeys(session.recommendations, 5);
  assert.equal(top5.length, 5);

  const highMatch = getHighMatchUniversityKeys(session.recommendations, 85);
  assert.ok(highMatch.length >= 10 && highMatch.length < totalUnis);

  const allKeys = getAllFinderUniversityKeys(session.recommendations);
  assert.equal(allKeys.length, totalUnis);
});

test('mergeExpandedRecommendations appends distinct programs/universities and excludes duplicates', () => {
  const session = createSampleCourseFinderSession();
  const initialCount = countTotalFinderUniversities(session.recommendations);
  const excludedBefore = collectExcludedPairs(session.recommendations);
  assert.equal(excludedBefore.length, initialCount);

  const expansion = createSampleExpandedPrograms(1);
  const { merged, addedPrograms, addedUniversities } = mergeExpandedRecommendations(
    session.recommendations,
    expansion,
    session.filtersApplied,
  );
  assert.equal(addedPrograms, 2);
  assert.equal(addedUniversities, 12);
  assert.equal(merged.length, session.recommendations.length + 2);
  assert.equal(countTotalFinderUniversities(merged), initialCount + 12);

  // Re-merging the exact same expansion batch adds 0 duplicates
  const secondPass = mergeExpandedRecommendations(merged, expansion, session.filtersApplied);
  assert.equal(secondPass.addedPrograms, 0);
  assert.equal(secondPass.addedUniversities, 0);
});

test('chunkItemsIntoBatches splits large shortlist queues into staggered batches of 3', () => {
  const batches = chunkItemsIntoBatches([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 3);
  assert.deepEqual(batches, [[1, 2, 3], [4, 5, 6], [7, 8, 9], [10]]);
});

test('buildApplicantProfileCacheKey & compactProfileToDetectedProfile decouple Stage 1 profile from country filters', () => {
  const key1 = buildApplicantProfileCacheKey({
    transcriptFingerprint: 'transcript_14mb.pdf:14500000',
    cvFingerprint: 'cv.pdf:520000',
    savedEvalId: null,
  });
  const key2 = buildApplicantProfileCacheKey({
    transcriptFingerprint: 'transcript_14mb.pdf:14500000',
    cvFingerprint: 'cv.pdf:520000',
    savedEvalId: null,
  });
  assert.equal(key1, key2);

  const detected = compactProfileToDetectedProfile({
    studentName: 'Amina Tariq',
    degreeTitle: 'B.Sc. Computer Science',
    university: 'NUST Islamabad',
    cgpaOrPercentage: '3.60/4.00',
    gradingScale: '4.0 Scale',
    graduationYear: '2025',
    studyGapYears: '1 year (employed full-time)',
    topSubjectsWithCredits: ['Computer Science (120 ECTS)', 'Mathematics (30 ECTS)'],
    workExperienceRoles: ['Junior Distributed Systems Engineer at NordicCloud Labs (1 yr)'],
    technicalSkills: ['Go', 'Kubernetes', 'PyTorch'],
    recommendedLevel: "Master's (Direct Consecutive)",
    estimatedGermanGrade: '1.40 (Sehr Gut)',
    totalEctsEstimate: 240,
    intakeMode: 'combined',
  });

  assert.equal(detected.studentName, 'Amina Tariq');
  assert.match(detected.degreeAndMarks, /B\.Sc\. Computer Science/);
  assert.match(detected.degreeAndMarks, /3\.60\/4\.00/);
  assert.equal(detected.keyStrengths.length, 5);
  assert.match(detected.workExperienceSummary, /NordicCloud Labs/);
});


