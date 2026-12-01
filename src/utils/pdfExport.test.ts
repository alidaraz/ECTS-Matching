import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildKpiBoxesForReport,
  buildPdfFilename,
  generateEvaluationPdf,
} from './pdfExport';
import { createSampleReport } from '../data/sampleTranscripts';
import { DEFAULT_PROFILE } from './storage';

test('buildPdfFilename generates clean filename with ID, student, and country', () => {
  const sample = createSampleReport('course-by-course');
  assert.match(sample.id, /^ZYN-2026-\d{4}$/);
  sample.id = 'ZYN-2026-1001';
  const filename = buildPdfFilename(sample);
  assert.equal(filename, 'ZYN-2026-1001_Amina_Tariq_Al-Mansoor_Germany.pdf');
  assert.equal(DEFAULT_PROFILE.organizationName, 'Zynome Scholar');
  assert.equal(DEFAULT_PROFILE.counselorName, 'Ali Daraz');
  assert.equal(
    DEFAULT_PROFILE.counselorTitle,
    'Founder & Lead Academic Advisor, Zynome Scholar',
  );
  assert.equal(DEFAULT_PROFILE.customFooterText, 'Credential Intelligence · By Zynome Core');
  assert.equal(DEFAULT_PROFILE.logoMonogram, 'ZS');
});

test('buildKpiBoxesForReport always returns the 4 canonical Page 1 KPI cards across service types', () => {
  for (const serviceType of ['course-by-course', 'gpa', 'ects'] as const) {
    const sample = createSampleReport(serviceType);
    const boxes = buildKpiBoxesForReport(sample);
    assert.equal(boxes.length, 4);
    assert.equal(boxes[0].label, 'Target Equivalency');
    assert.match(boxes[0].value, /EQF Level 6 · B\.Sc\./);
    assert.equal(boxes[1].label, 'Total Converted Credits');
    assert.equal(
      boxes[1].value,
      serviceType === 'gpa' ? '120.0 US Semester Credits' : '240.0 ECTS',
    );
    assert.match(boxes[1].subtext, /128\.0 unique/);
    assert.match(boxes[1].subtext, /4\.0 sup\./);
    assert.match(boxes[1].subtext, /EHEA: 240 ECTS Equivalent/);
    assert.equal(boxes[2].label, 'Cumulative Local Grade');
    if (sample.targetCountry === 'Germany') {
      assert.match(boxes[2].subtext, /CGPA-based/);
      assert.match(boxes[2].subtext, /Marks-based/);
    }
    assert.equal(boxes[3].label, 'Credit-Weighted & Core GPA');
    assert.match(boxes[3].value, /\/ 4\.00$/);
    assert.match(boxes[3].subtext, /Core Major:/);
  }
});

test('generateEvaluationPdf produces a valid A4 PDF document with custom profile footer and superseded rows', () => {
  const sample = createSampleReport('course-by-course');
  assert.equal(sample.metrics.supersededCourseCount, 1);
  assert.equal(sample.metrics.totalConvertedCredits, 240);
  const customProfile = {
    ...DEFAULT_PROFILE,
    organizationName: 'EuroGrad Credential Services',
    counselorName: 'Prof. Lukas Weber',
    customFooterText: 'Custom A4 Branding Footer · Verified Advisory',
  };

  const doc = generateEvaluationPdf(sample, customProfile);
  const pageSize = doc.internal.pageSize;
  assert.equal(Math.round(pageSize.getWidth()), 210);
  assert.equal(Math.round(pageSize.getHeight()), 297);
  assert.ok(doc.getNumberOfPages() >= 1);

  const output = doc.output('arraybuffer');
  assert.ok(output.byteLength > 2000);
});

test('generateEvaluationPdf renders optional Eligibility Audit when includeInPdf is true', () => {
  const sample = createSampleReport('course-by-course');
  sample.eligibilityAudit = {
    targetProgramName: 'University of Bonn — M.Sc. Computer Science',
    rawCriteriaText: '60 ECTS Computer Science, 18 ECTS Mathematics',
    includeInPdf: true,
    requirements: [
      {
        id: 'req-1',
        subjectName: 'Computer Science & Software Engineering',
        requiredEcts: 60,
        keywords: ['CS'],
        matchedCourseIds: ['c-1', 'c-3', 'c-10', 'c-12', 'c-13'],
      },
      {
        id: 'req-2',
        subjectName: 'Mathematics & Statistics',
        requiredEcts: 18,
        keywords: ['MATH'],
        matchedCourseIds: ['c-2', 'c-4', 'c-8'],
      },
    ],
  };

  const doc = generateEvaluationPdf(sample, DEFAULT_PROFILE);
  assert.ok(doc.getNumberOfPages() >= 1);
  const output = doc.output('arraybuffer');
  assert.ok(output.byteLength > 2500);

  const rawText = doc.output('datauristring');
  assert.ok(rawText.length > 2500);
});

test('generateEvaluationPdf renders multi-country shortlist comparison matrix and portfolio strategy when includeInPdf is true', () => {
  const sample = createSampleReport('course-by-course');
  sample.eligibilityAudit = {
    targetProgramName: 'Multi-University Shortlist',
    rawCriteriaText: '',
    includeInPdf: true,
    requirements: [],
    shortlist: [
      {
        id: 'uni-it',
        universityName: 'Politecnico di Milano',
        programTitle: 'M.Sc. Computer Science',
        programUrl: 'https://www.polimi.it/en/programs/cs',
        targetCountry: 'Italy',
        admissionType: 'nc-free',
        minGradeCutoff: '24/30',
        languageRequirement: 'IELTS 6.0',
        applicationOpens: 'Jan 15',
        applicationDeadline: 'Mar 15',
        submissionPortal: 'Direct Portal',
        rawCriteriaText: '',
        requirements: [
          {
            id: 'r-it-1',
            subjectName: 'Computer Science',
            requiredEcts: 60,
            keywords: ['CS'],
            matchedCourseIds: ['c-1', 'c-3', 'c-10', 'c-12', 'c-13'],
          },
        ],
      },
      {
        id: 'uni-uk',
        universityName: 'University of Edinburgh',
        programTitle: 'MSc Data Science',
        programUrl: 'https://www.ed.ac.uk/studying/postgraduate/data-science',
        targetCountry: 'United Kingdom',
        admissionType: 'nc-restricted',
        minGradeCutoff: '1st',
        languageRequirement: 'IELTS 7.0 (min 6.5)',
        applicationOpens: 'Oct 01',
        applicationDeadline: 'Mar 31',
        submissionPortal: 'Direct Portal',
        rawCriteriaText: '',
        requirements: [
          {
            id: 'r-uk-1',
            subjectName: 'Economics',
            requiredEcts: 40,
            keywords: ['ECON'],
            matchedCourseIds: [],
          },
        ],
      },
    ],
  };

  const doc = generateEvaluationPdf(sample, DEFAULT_PROFILE);
  assert.ok(doc.getNumberOfPages() >= 3);
  const output = doc.output('arraybuffer');
  assert.ok(output.byteLength > 3000);
});

test('generateEvaluationPdf supports Pass (Non-Graded) courses, 2-decimal ECTS, and WES/ZAB multi-page cover + brief layout', () => {
  const sample = createSampleReport('course-by-course');
  sample.courses = [
    ...sample.courses,
    {
      id: 'c-pass',
      courseCode: 'SEM-400',
      courseTitle: 'Ethics & Professional Seminar',
      classificationSystem: 'CIP',
      classificationCode: '30.0000',
      subjectArea: 'General Studies',
      isCoreSubject: false,
      originalCredits: 2,
      convertedCredits: 3.75,
      originalGrade: 'Pass',
      gradePoints4Scale: 0,
      convertedLocalGrade: 'Pass (Non-Graded)',
    },
  ];
  sample.eligibilityAudit = {
    targetProgramName: 'University of Bonn — M.Sc. Computer Science',
    rawCriteriaText: '',
    includeInPdf: true,
    showMatchedCoursesInPrint: false,
    requirements: [],
    shortlist: [
      {
        id: 'uni-bonn',
        universityName: 'University of Bonn',
        programTitle: 'M.Sc. Computer Science',
        targetCountry: 'Germany',
        admissionType: 'nc-free',
        minGradeCutoff: '2.50',
        languageRequirement: 'IELTS 6.5 / CEFR B2',
        applicationOpens: '',
        applicationDeadline: '15 Jul (Win) · 15 Jan (Sum)',
        submissionPortal: 'Direct Portal',
        rawCriteriaText: '',
        requirements: [
          {
            id: 'req-cs',
            subjectName: 'Computer Science',
            requiredEcts: 60,
            keywords: ['CS'],
            matchedCourseIds: ['c-1', 'c-3', 'c-10', 'c-12', 'c-13'],
          },
        ],
      },
    ],
  };

  const doc = generateEvaluationPdf(sample, DEFAULT_PROFILE);
  // Page 1 Cover + Page 2 Shortlist + Page 3 Courses + Page 4 Executive Brief
  assert.ok(doc.getNumberOfPages() >= 4);
  const output = doc.output('arraybuffer');
  assert.ok(output.byteLength > 3500);
});
