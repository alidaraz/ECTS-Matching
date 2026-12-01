import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AI_BUZZWORD_BLACKLIST,
  auditVerifiedReceiptsCited,
  buildDossierFromSavedEvaluation,
  countWords,
  createSampleLetterStudioSession,
  getDefaultSelectedUniversityIds,
  scanForAiCliches,
} from './letterStudioEngine';
import {
  buildCleanPlainTextLetter,
  buildCleanWordDocHtml,
  buildLetterFilename,
  generateCleanLetterPdf,
} from './letterStudioExport';
import { createSampleReport } from '../data/sampleTranscripts';

test('scanForAiCliches detects all 15 blacklisted AI buzzwords case-insensitively and passes clean prose', () => {
  const sampleText =
    'Since childhood, I had an unwavering passion to delve into the ever-evolving realm of cutting-edge systems. Furthermore, this tapestry is a testament and beacon to foster paramount excellence. Moreover, in conclusion, it is worth noting my skills.';
  const scan = scanForAiCliches(sampleText);
  assert.equal(scan.count, AI_BUZZWORD_BLACKLIST.length);
  for (const term of AI_BUZZWORD_BLACKLIST) {
    assert.ok(scan.matches.includes(term), `Expected scanner to detect "${term}"`);
  }

  const cleanSession = createSampleLetterStudioSession('motivation-letter');
  for (const letter of cleanSession.letters) {
    const cleanScan = scanForAiCliches(letter.body);
    assert.equal(
      cleanScan.count,
      0,
      `Sample letter for ${letter.universityName} should have 0 AI clichés, found: ${cleanScan.matches.join(', ')}`,
    );
  }
});

test('getDefaultSelectedUniversityIds selects SAFE and BORDERLINE by default and toggles HIGH_RISK', () => {
  const { dossier } = createSampleLetterStudioSession();
  const defaultSelected = getDefaultSelectedUniversityIds(dossier.universities, false);
  assert.deepEqual(defaultSelected, ['demo-tu-berlin', 'demo-kit']);

  const withHighRisk = getDefaultSelectedUniversityIds(dossier.universities, true);
  assert.deepEqual(withHighRisk, ['demo-tu-berlin', 'demo-kit', 'demo-eth']);
});

test('auditVerifiedReceiptsCited counts exact course codes, companies, and tools cited in letter body', () => {
  const { dossier, letters } = createSampleLetterStudioSession();
  const tuAudit = auditVerifiedReceiptsCited(letters[0].body, dossier, letters[0].citedReceipts);
  assert.ok(tuAudit.count >= 8, `Expected >= 8 receipts cited, got ${tuAudit.count}`);
  assert.ok(tuAudit.matchedReceipts.includes('CS-499'));
  assert.ok(tuAudit.matchedReceipts.includes('NordicCloud Labs Islamabad'));

  const kitAudit = auditVerifiedReceiptsCited(letters[1].body, dossier, letters[1].citedReceipts);
  assert.ok(kitAudit.count >= 10, `Expected >= 10 receipts cited, got ${kitAudit.count}`);
  assert.ok(kitAudit.matchedReceipts.includes('MATH-222'));
  assert.ok(kitAudit.matchedReceipts.includes('CS-250'));
});

test('buildDossierFromSavedEvaluation converts a saved Zynome report with shortlist tiers cleanly', () => {
  const report = createSampleReport('course-by-course');
  report.eligibilityAudit = {
    targetProgramName: 'Shortlist',
    rawCriteriaText: '',
    includeInPdf: false,
    requirements: [],
    shortlist: [
      {
        id: 'uni-safe',
        universityName: 'University of Bologna',
        programTitle: 'M.Sc. Artificial Intelligence',
        targetCountry: 'Italy',
        admissionType: 'nc-free',
        minGradeCutoff: '24/30',
        rawCriteriaText: '',
        requirements: [
          {
            id: 'r-1',
            subjectName: 'Computer Science',
            requiredEcts: 60,
            keywords: ['CS'],
            matchedCourseIds: ['c-1', 'c-3', 'c-10', 'c-12', 'c-13'],
          },
        ],
      },
      {
        id: 'uni-risk',
        universityName: 'University of Oxford',
        programTitle: 'M.Sc. Economics',
        targetCountry: 'United Kingdom',
        admissionType: 'nc-restricted',
        minGradeCutoff: '1st',
        rawCriteriaText: '',
        requirements: [
          {
            id: 'r-2',
            subjectName: 'Economics',
            requiredEcts: 60,
            keywords: ['ECON'],
            matchedCourseIds: [],
          },
        ],
      },
    ],
  };

  const dossier = buildDossierFromSavedEvaluation(report);
  assert.equal(dossier.applicant.fullName, report.studentName);
  assert.equal(dossier.applicant.totalEcts, 240);
  assert.equal(dossier.universities.length, 2);
  assert.equal(dossier.universities[0].tier, 'SAFE');
  assert.equal(dossier.universities[1].tier, 'HIGH_RISK');
  assert.deepEqual(getDefaultSelectedUniversityIds(dossier.universities, false), ['uni-safe']);
});

test('Clean Portal Export (.doc, plain text, and A4 PDF) contains ZERO Zynome Scholar branding or watermarks', () => {
  const { letters } = createSampleLetterStudioSession('motivation-letter');
  const letter = letters[0];

  assert.equal(
    buildLetterFilename(letter, 'doc'),
    'Motivation_Letter_Amina_Tariq_Al-Mansoor_Technische_Universit_t_Berlin.doc',
  );

  const plain = buildCleanPlainTextLetter(letter);
  assert.doesNotMatch(plain, /zynome/i);
  assert.match(plain, /Amina Tariq Al-Mansoor/);
  assert.ok(countWords(letter.body) >= 250);

  const wordHtml = buildCleanWordDocHtml(letter);
  assert.doesNotMatch(wordHtml, /zynome/i);
  assert.match(wordHtml, /Georgia, "Times New Roman", serif/);
  assert.match(wordHtml, /11pt/);
  assert.match(wordHtml, /Amina Tariq Al-Mansoor/);

  const pdfDoc = generateCleanLetterPdf(letter);
  assert.ok(pdfDoc.getNumberOfPages() >= 1);
  const rawPdf = pdfDoc.output('datauristring');
  assert.ok(rawPdf.length > 1500);
  const decodedPdf = Buffer.from(rawPdf.split(',')[1], 'base64').toString('latin1');
  assert.doesNotMatch(decodedPdf, /zynome/i);
});
