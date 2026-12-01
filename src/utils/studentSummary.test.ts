import test from 'node:test';
import assert from 'node:assert/strict';
import { buildStudentExecutiveSummary } from './studentSummary';
import { createSampleReport } from '../data/sampleTranscripts';
import type { EvaluationReport } from '../types/evaluation';

test('buildStudentExecutiveSummary produces Student Executive Brief with 30-Second Profile Snapshot Table and Best-Fit Majors', () => {
  const sample = createSampleReport('course-by-course');
  const summary = buildStudentExecutiveSummary(sample);

  assert.equal(summary.heading, 'Student Executive Brief & Admission Roadmap');
  assert.match(summary.degreeStatusSentence, /4-year/);
  assert.match(summary.degreeStatusSentence, /Anabin H\+/);
  assert.match(summary.degreeStatusSentence, /240 ECTS/);
  assert.doesNotMatch(summary.degreeStatusSentence, /CIP|SCED|11\.0701/);

  // 30-Second Profile Snapshot Table has 4 core dimensions
  assert.equal(summary.profileSnapshot.length, 4);
  assert.equal(summary.profileSnapshot[0].metric, 'Degree & Recognition');
  assert.match(summary.profileSnapshot[0].standing, /EQF Level 6/);
  assert.equal(summary.profileSnapshot[1].metric, 'Credit Standing');
  assert.match(summary.profileSnapshot[1].standing, /240\.0 ECTS/);
  assert.equal(summary.profileSnapshot[2].metric, 'Grade Standing');
  assert.equal(summary.profileSnapshot[3].metric, 'Overall Strategy');

  // Grade 1.40 falls into Strong Competitive Profile (1.00 - 1.80)
  assert.equal(summary.gradeStrength.tierTitle, 'Strong Competitive Profile');
  assert.match(summary.gradeStrength.advice, /NC-restricted/);

  // Strongest subjects should list top 3 without CIP codes + suggested Master's majors
  assert.equal(summary.strongestSubjects.items.length, 3);
  assert.equal(summary.strongestSubjects.items[0].subjectArea, 'Computer & Information Sciences');
  assert.match(summary.strongestSubjects.items[0].creditsLabel, /206\.3 ECTS/);
  assert.ok(summary.strongestSubjects.suggestedPrograms.length >= 2);
  assert.doesNotMatch(summary.strongestSubjects.explanation, /CIP|SCED/);

  // Mandatory 3-Step Checklist
  assert.equal(summary.checklist.length, 3);
  assert.match(summary.checklist[0].detail, /Grading Scale/);
  assert.match(summary.checklist[2].detail, /Uni-Assist|portal/i);
});

test('buildStudentExecutiveSummary selects correct grade tiers including dual CGPA/Marks split rule and Dual-Scale Alert', () => {
  const base = createSampleReport('course-by-course');

  // Tier 1.81 - 2.40 -> Solid Admission Profile
  const solidReport: EvaluationReport = {
    ...base,
    metrics: {
      ...base.metrics,
      germanCgpaBasedGrade: 2.1,
      germanMarksBasedGrade: 2.35,
    },
  };
  const solidSummary = buildStudentExecutiveSummary(solidReport);
  assert.equal(solidSummary.gradeStrength.tierTitle, 'Solid Admission Profile');
  assert.match(solidSummary.gradeStrength.advice, /standard 2\.50 university cutoffs/);

  // Dual split rule: CGPA 2.01 (<2.50) while Marks 2.70 (>2.50) -> Strategic Selection Required + Dual-Scale Alert
  const splitReport: EvaluationReport = {
    ...base,
    metrics: {
      ...base.metrics,
      germanCgpaBasedGrade: 2.01,
      germanMarksBasedGrade: 2.7,
    },
  };
  const splitSummary = buildStudentExecutiveSummary(splitReport);
  assert.equal(splitSummary.gradeStrength.tierTitle, 'Strategic Selection Required');
  assert.equal(splitSummary.gradeStrength.isDualScaleAlert, true);
  assert.match(splitSummary.profileSnapshot[2].standing, /Dual-Scale Alert/);
  assert.match(splitSummary.gradeStrength.advice, /evaluate using CGPA rather than raw percentage marks/);

  // Direct 2.41 - 3.00 -> Strategic Selection Required
  const midLowReport: EvaluationReport = {
    ...base,
    metrics: {
      ...base.metrics,
      germanCgpaBasedGrade: 2.65,
      germanMarksBasedGrade: null,
    },
  };
  const midLowSummary = buildStudentExecutiveSummary(midLowReport);
  assert.equal(midLowSummary.gradeStrength.tierTitle, 'Strategic Selection Required');
});

test('buildStudentExecutiveSummary tailors checklist to Target Program Eligibility Audit findings', () => {
  const base = createSampleReport('course-by-course');

  // Case A: Borderline module present
  const borderlineReport: EvaluationReport = {
    ...base,
    eligibilityAudit: {
      targetProgramName: 'University of Bonn — M.Sc. Computer Science',
      rawCriteriaText: '',
      includeInPdf: false,
      requirements: [
        {
          id: 'req-math',
          subjectName: 'Mathematics & Quantitative Methods',
          requiredEcts: 18,
          keywords: ['math'],
          matchedCourseIds: ['c-2', 'c-4', 'c-8'], // 16.8 ECTS -> BORDERLINE
        },
      ],
    },
  };
  const borderlineSummary = buildStudentExecutiveSummary(borderlineReport);
  assert.match(borderlineSummary.checklist[1].detail, /Course Descriptions \/ Module Handbooks/);
  assert.match(borderlineSummary.checklist[2].detail, /University of Bonn/);
  assert.match(borderlineSummary.checklist[2].detail, /Mathematics & Quantitative Methods/);

  // Case B: All requirements fulfilled
  const fulfilledReport: EvaluationReport = {
    ...base,
    eligibilityAudit: {
      targetProgramName: 'TUM — M.Sc. Informatics',
      rawCriteriaText: '',
      includeInPdf: true,
      requirements: [
        {
          id: 'req-cs',
          subjectName: 'Computer Science',
          requiredEcts: 60,
          keywords: ['computer'],
          matchedCourseIds: ['c-1', 'c-13'], // > 60 ECTS
        },
      ],
    },
  };
  const fulfilledSummary = buildStudentExecutiveSummary(fulfilledReport);
  assert.match(fulfilledSummary.checklist[2].detail, /all 1 of 1 subject-specific ECTS requirements/);
  assert.match(fulfilledSummary.checklist[2].detail, /TUM — M\.Sc\. Informatics/);
});

test('buildStudentExecutiveSummary groups multi-university shortlist with explicit IELTS & Deadlines', () => {
  const base = createSampleReport('course-by-course');
  const report: EvaluationReport = {
    ...base,
    eligibilityAudit: {
      targetProgramName: '',
      rawCriteriaText: '',
      includeInPdf: true,
      requirements: [],
      shortlist: [
        {
          id: 'u1',
          universityName: 'University of Bologna',
          programTitle: 'M.Sc. AI',
          programUrl: 'https://corsi.unibo.it/2cycle/ArtificialIntelligence',
          targetCountry: 'Italy',
          admissionType: 'nc-free',
          minGradeCutoff: '24/30',
          languageRequirement: 'IELTS 6.0 / B2 English',
          applicationOpens: 'Jan 15',
          applicationDeadline: 'May 30',
          submissionPortal: 'Direct Portal (Studenti Online)',
          rawCriteriaText: '',
          requirements: [
            {
              id: 'r1',
              subjectName: 'Computer Science',
              requiredEcts: 60,
              keywords: ['computer'],
              matchedCourseIds: ['c-1', 'c-3', 'c-10', 'c-12', 'c-13'],
            },
          ],
        },
        {
          id: 'u2',
          universityName: 'University of Bonn',
          programTitle: 'M.Sc. CS',
          targetCountry: 'Germany',
          admissionType: 'nc-free',
          minGradeCutoff: '2.50',
          languageRequirement: 'IELTS 6.5 (min 6.0)',
          applicationOpens: 'May 15',
          applicationDeadline: 'Jul 15',
          submissionPortal: 'Via Uni-Assist',
          rawCriteriaText: '',
          requirements: [
            {
              id: 'r2',
              subjectName: 'Mathematics',
              requiredEcts: 18,
              keywords: ['math'],
              matchedCourseIds: ['c-2', 'c-4', 'c-8'], // 16.8 -> Borderline
            },
          ],
        },
        {
          id: 'u3',
          universityName: 'LSE',
          programTitle: 'M.Sc. Economics',
          targetCountry: 'United Kingdom',
          admissionType: 'nc-restricted',
          minGradeCutoff: '1st',
          languageRequirement: 'IELTS 7.0',
          applicationDeadline: 'Rolling / Mar 15',
          submissionPortal: 'Direct Portal',
          rawCriteriaText: '',
          requirements: [
            {
              id: 'r3',
              subjectName: 'Economics',
              requiredEcts: 60,
              keywords: ['economics'],
              matchedCourseIds: [],
            },
          ],
        },
      ],
    },
  };

  const summary = buildStudentExecutiveSummary(report);
  assert.equal(summary.portfolioStrategy.hasShortlist, true);
  assert.equal(summary.portfolioStrategy.safeApplications.length, 1);
  assert.equal(summary.portfolioStrategy.borderlineApplications.length, 1);
  assert.equal(summary.portfolioStrategy.notRecommendedApplications.length, 1);
  assert.match(summary.portfolioStrategy.safeApplications[0].label, /University of Bologna/);
  assert.match(summary.portfolioStrategy.safeApplications[0].languageSummary, /IELTS 6\.0/);
  assert.match(summary.portfolioStrategy.safeApplications[0].deadlineSummary, /Deadline May 30/);
  assert.match(summary.portfolioStrategy.borderlineApplications[0].label, /University of Bonn/);
  assert.match(summary.portfolioStrategy.borderlineApplications[0].languageSummary, /IELTS 6\.5/);
  assert.match(summary.portfolioStrategy.borderlineApplications[0].deadlineSummary, /Deadline Jul 15/);
  assert.match(summary.portfolioStrategy.notRecommendedApplications[0].label, /LSE/);
  assert.match(summary.checklist[2].detail, /3 shortlisted universities/);
});

test('buildStudentExecutiveSummary excludes Awaiting Criteria universities from portfolio strategy', () => {
  const base = createSampleReport('course-by-course');
  const summary = buildStudentExecutiveSummary({
    ...base,
    eligibilityAudit: {
      targetProgramName: '',
      rawCriteriaText: '',
      includeInPdf: false,
      requirements: [],
      shortlist: [
        {
          id: 'u-pending',
          universityName: 'LMU Munich',
          programTitle: 'M.Sc. Statistics',
          targetCountry: 'Germany',
          admissionType: 'auto',
          minGradeCutoff: '',
          rawCriteriaText: '',
          requirements: [],
        },
      ],
    },
  });

  assert.equal(summary.portfolioStrategy.hasShortlist, false);
  assert.equal(summary.portfolioStrategy.safeApplications.length, 0);
  assert.equal(summary.portfolioStrategy.borderlineApplications.length, 0);
  assert.equal(summary.portfolioStrategy.notRecommendedApplications.length, 0);
});
