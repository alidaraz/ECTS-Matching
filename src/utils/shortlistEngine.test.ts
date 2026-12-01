import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildShortlistComparisonMatrix,
  createShortlistItem,
  formatLanguageSummary,
  formatTimelineSummary,
  normalizeEligibilityAuditState,
} from './shortlistEngine';
import { createSampleReport } from '../data/sampleTranscripts';

test('normalizeEligibilityAuditState migrates legacy single-program eligibilityAudit cleanly', () => {
  const normalized = normalizeEligibilityAuditState(
    {
      targetProgramName: 'University of Bonn — M.Sc. Computer Science',
      rawCriteriaText: '60 ECTS CS',
      includeInPdf: false,
      requirements: [
        {
          id: 'req-1',
          subjectName: 'Computer Science',
          requiredEcts: 60,
          keywords: ['CS'],
          matchedCourseIds: ['c-1', 'c-13'],
        },
      ],
    },
    'Germany',
  );

  assert.equal(normalized.shortlist?.length, 1);
  assert.equal(normalized.shortlist?.[0].universityName, 'University of Bonn');
  assert.equal(normalized.shortlist?.[0].programTitle, 'M.Sc. Computer Science');
  assert.equal(normalized.shortlist?.[0].targetCountry, 'Germany');
});

test('buildShortlistComparisonMatrix auto-ranks SAFE, BORDERLINE, and HIGH RISK universities with country-specific conversions', () => {
  const sample = createSampleReport('course-by-course');

  // 1. Safe Italy Bologna (all CS modules met + 28.4/30 > 24/30 cutoff)
  const bologna = createShortlistItem('Italy', {
    id: 'uni-bologna',
    universityName: 'University of Bologna',
    programTitle: 'M.Sc. Artificial Intelligence',
    targetCountry: 'Italy',
    admissionType: 'nc-free',
    minGradeCutoff: '24/30',
    requirements: [
      {
        id: 'req-b1',
        subjectName: 'Computer Science',
        requiredEcts: 60,
        keywords: ['computer'],
        matchedCourseIds: ['c-1', 'c-3', 'c-10', 'c-12', 'c-13'],
      },
    ],
  });

  // 2. Borderline Germany Bonn (Math 16.8 / 18 -> -1.2 ECTS Borderline -> Syllabus Proof Needed)
  const bonn = createShortlistItem('Germany', {
    id: 'uni-bonn',
    universityName: 'University of Bonn',
    programTitle: 'M.Sc. Computer Science',
    targetCountry: 'Germany',
    admissionType: 'nc-free',
    minGradeCutoff: '2.50',
    requirements: [
      {
        id: 'req-g1',
        subjectName: 'Mathematics & Quantitative Methods',
        requiredEcts: 18,
        keywords: ['math'],
        matchedCourseIds: ['c-2', 'c-4', 'c-8'], // 16.8 ECTS
      },
    ],
  });

  // 3. High Risk UK Oxford (requires 60 ECTS Economics -> 0.0 earned -> DEFICIT + UK 1st cutoff missed)
  const oxford = createShortlistItem('United Kingdom', {
    id: 'uni-oxford',
    universityName: 'University of Oxford',
    programTitle: 'M.Sc. Economics',
    targetCountry: 'United Kingdom',
    admissionType: 'nc-restricted',
    minGradeCutoff: '1st',
    requirements: [
      {
        id: 'req-u1',
        subjectName: 'Economics',
        requiredEcts: 60,
        keywords: ['economics'],
        matchedCourseIds: [],
      },
    ],
  });

  const report = {
    ...sample,
    eligibilityAudit: {
      targetProgramName: '',
      rawCriteriaText: '',
      includeInPdf: false,
      requirements: [],
      shortlist: [oxford, bonn, bologna], // Intentionally unsorted input
    },
  };

  const matrix = buildShortlistComparisonMatrix(report);
  assert.equal(matrix.rows.length, 3);

  // Rank #1 should be Bologna (SAFE)
  assert.equal(matrix.rows[0].rank, 1);
  assert.equal(matrix.rows[0].item.universityName, 'University of Bologna');
  assert.equal(matrix.rows[0].verdictTier, 'SAFE');
  assert.equal(matrix.rows[0].verdictBadgeLabel, 'SAFE / HIGH CHANCE');
  assert.ok(matrix.rows[0].readinessScore !== null && matrix.rows[0].readinessScore >= 90);
  assert.match(matrix.rows[0].cutoffResult.comparisonDisplay, /IT 28\.4\/30 \/ Cutoff 24\/30/);

  // Rank #2 should be Bonn (BORDERLINE)
  assert.equal(matrix.rows[1].rank, 2);
  assert.equal(matrix.rows[1].item.universityName, 'University of Bonn');
  assert.equal(matrix.rows[1].verdictTier, 'BORDERLINE');
  assert.ok(
    matrix.rows[1].readinessScore !== null &&
      matrix.rows[1].readinessScore >= 65 &&
      matrix.rows[1].readinessScore <= 89,
  );
  assert.ok(matrix.rows[1].riskFlags.includes('Syllabus Proof Needed'));

  // Rank #3 should be Oxford (HIGH RISK / SKIP)
  assert.equal(matrix.rows[2].rank, 3);
  assert.equal(matrix.rows[2].item.universityName, 'University of Oxford');
  assert.equal(matrix.rows[2].verdictTier, 'HIGH_RISK');
  assert.ok(matrix.rows[2].readinessScore !== null && matrix.rows[2].readinessScore < 65);
  assert.equal(matrix.rows[2].countryProfile.localEquivalentCredits, 480); // 240 ECTS * 2 CATS
  assert.ok(matrix.rows[2].riskFlags.includes('Subject ECTS Deficit'));
  assert.ok(matrix.rows[2].riskFlags.includes('Grade Below Cutoff'));

  // Portfolio buckets
  assert.equal(matrix.portfolio.safeApplications.length, 1);
  assert.equal(matrix.portfolio.borderlineApplications.length, 1);
  assert.equal(matrix.portfolio.notRecommendedApplications.length, 1);
});

test('unconfigured universities default to Auto-Detect, display Awaiting Criteria, and are excluded from matrix and portfolio', () => {
  const sample = createSampleReport('course-by-course');
  const pendingUni = createShortlistItem('Germany', {
    id: 'uni-pending',
    universityName: 'RWTH Aachen',
    programTitle: 'M.Sc. Data Science',
  });

  assert.equal(pendingUni.admissionType, 'auto');
  assert.equal(pendingUni.minGradeCutoff, '');

  const configuredUni = createShortlistItem('Germany', {
    id: 'uni-configured',
    universityName: 'TU Munich',
    programTitle: 'M.Sc. Informatics',
    admissionType: 'nc-free',
    requirements: [
      {
        id: 'req-cs',
        subjectName: 'Computer Science',
        requiredEcts: 60,
        keywords: ['computer'],
        matchedCourseIds: ['c-1', 'c-3', 'c-10', 'c-12', 'c-13'],
      },
    ],
  });

  const matrix = buildShortlistComparisonMatrix({
    ...sample,
    eligibilityAudit: {
      targetProgramName: '',
      rawCriteriaText: '',
      includeInPdf: false,
      requirements: [],
      shortlist: [pendingUni, configuredUni],
    },
  });

  // Master matrix and portfolio strictly exclude Awaiting Criteria universities
  assert.equal(matrix.rows.length, 1);
  assert.equal(matrix.rows[0].item.id, 'uni-configured');
  assert.equal(matrix.portfolio.safeApplications.length, 1);
  assert.equal(matrix.portfolio.borderlineApplications.length, 0);
  assert.equal(matrix.portfolio.notRecommendedApplications.length, 0);

  // allItems still contains both so the detail card stack renders the pending card
  assert.equal(matrix.allItems.length, 2);
  const pendingEvaluated = matrix.allItems.find((r) => r.item.id === 'uni-pending');
  assert.ok(pendingEvaluated);
  assert.equal(pendingEvaluated.isConfigured, false);
  assert.equal(pendingEvaluated.verdictTier, 'PENDING');
  assert.equal(pendingEvaluated.verdictBadgeLabel, 'Awaiting Criteria');
  assert.equal(pendingEvaluated.readinessScore, null);
});

test('shortlistEngine preserves URL, language/MOI, timeline, and portal metadata and formats compact summaries', () => {
  const item = createShortlistItem('Germany', {
    universityName: 'University of Bonn',
    programTitle: 'M.Sc. Computer Science',
    programUrl: 'https://www.uni-bonn.de/en/studying/cs',
    languageRequirement: 'IELTS 6.5 (min 6.0)',
    moiMentioned: true,
    intakeLabel: 'Winter Semester 2026/27',
    applicationOpens: 'May 15',
    applicationDeadline: 'Jul 15',
    submissionPortal: 'Via Uni-Assist',
    tuitionSummary: '€0 Tuition · ~€315/sem',
  });

  const normalized = normalizeEligibilityAuditState(
    {
      targetProgramName: '',
      rawCriteriaText: '',
      includeInPdf: false,
      requirements: [],
      shortlist: [item],
    },
    'Germany',
  );

  const saved = normalized.shortlist?.[0];
  assert.ok(saved);
  assert.equal(saved.programUrl, 'https://www.uni-bonn.de/en/studying/cs');
  assert.equal(saved.submissionPortal, 'Via Uni-Assist');
  assert.equal(formatLanguageSummary(saved), 'IELTS 6.5 (min 6.0) · MOI noted');
  assert.equal(formatTimelineSummary(saved), 'Opens May 15 · Deadline Jul 15');
});

test('formatLanguageSummary and formatTimelineSummary enforce concise tags and deduplicate Check Official Portal', () => {
  const verboseItem = createShortlistItem('Germany', {
    universityName: 'University of Bonn',
    programTitle: 'M.Sc. Computer Science',
    languageRequirement:
      'Applicants must provide official proof of English proficiency at CEFR level B2 via IELTS Academic 6.5 overall or TOEFL iBT 80 before enrollment',
    applicationOpens: 'Check Portal',
    applicationDeadline: 'Check Official Portal',
  });

  const lang = formatLanguageSummary(verboseItem);
  assert.ok(lang.length <= 45, `Expected concise language tag <= 45 chars, got "${lang}" (${lang.length})`);

  const timeline = formatTimelineSummary(verboseItem);
  assert.equal(timeline, 'Check Official Portal');
  assert.doesNotMatch(timeline, /Opens Check Portal/i);
});

test('formatLanguageSummary and formatTimelineSummary strip ellipses and never truncate mid-word', () => {
  const truncatedInputs = createShortlistItem('Germany', {
    universityName: 'University of Göttingen',
    programTitle: 'M.Sc. Sustainable International Agriculture',
    languageRequirement: 'English proficiency proof required for internat...',
    applicationDeadline: 'Application deadline for non-EU students is 15 May for Winter semester and 15 November for Summer…',
  });

  const lang = formatLanguageSummary(truncatedInputs);
  const timeline = formatTimelineSummary(truncatedInputs);

  assert.doesNotMatch(lang, /\.{2,}|…/);
  assert.doesNotMatch(timeline, /\.{2,}|…/);
  assert.ok(lang.length <= 45);
  assert.ok(timeline.length <= 45);
  assert.match(timeline, /15 May/);
  assert.match(timeline, /15 Nov/);
});
