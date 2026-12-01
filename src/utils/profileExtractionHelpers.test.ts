import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_TRANSCRIPT_PAGES_PER_BATCH,
  STAGE1_CHUNK_PACING_MS,
  buildCompactProfileFromSavedEvalSummary,
  buildGeminiDocumentParts,
  buildTranscriptExtractionBatches,
  chunkCompressedPages,
  formatTransparentExtractionError,
  mergeCvAndTranscriptProfiles,
  mergeEvaluationChunkResults,
  mergeTranscriptChunkExtractions,
  normalizePartialExtractedProfile,
  stripBase64DataUrlPrefix,
} from './profileExtractionHelpers.ts';

test('stripBase64DataUrlPrefix removes JPEG, PDF, and PNG data-URL prefixes cleanly', () => {
  assert.equal(
    stripBase64DataUrlPrefix('data:image/jpeg;base64,/9j/4AAQSkZJRg=='),
    '/9j/4AAQSkZJRg==',
  );
  assert.equal(
    stripBase64DataUrlPrefix('data:application/pdf;base64,JVBERi0xLjQK \n'),
    'JVBERi0xLjQK',
  );
  assert.equal(stripBase64DataUrlPrefix('  YWJjMTIz  '), 'YWJjMTIz');
  assert.equal(stripBase64DataUrlPrefix(''), '');
});

test('buildGeminiDocumentParts forces mimeType image/jpeg for all compressed JPEG pages and never inherits application/pdf', () => {
  const parts = buildGeminiDocumentParts(
    {
      name: 'Transcript_8pages.pdf',
      mimeType: 'application/pdf',
      dataBase64: '',
      compressedPages: [
        { mimeType: 'application/pdf', dataBase64: 'data:image/jpeg;base64,AAAA1111' },
        { dataBase64: 'data:application/pdf;base64,BBBB2222' },
        { mimeType: 'image/jpeg', dataBase64: 'CCCC3333' },
      ],
    },
    'ACADEMIC TRANSCRIPT',
  );

  const inlineParts = parts.filter((p) => 'inlineData' in p);
  assert.equal(inlineParts.length, 3);
  for (const part of inlineParts) {
    if ('inlineData' in part) {
      assert.equal(part.inlineData.mimeType, 'image/jpeg');
      assert.ok(!part.inlineData.data.startsWith('data:'));
    }
  }
  assert.equal(
    'inlineData' in inlineParts[0] ? inlineParts[0].inlineData.data : '',
    'AAAA1111',
  );
  assert.equal(
    'inlineData' in inlineParts[1] ? inlineParts[1].inlineData.data : '',
    'BBBB2222',
  );
});

test('chunkCompressedPages & buildTranscriptExtractionBatches split 8 Semester DMCs into 3 paced calls of max 3 pages each', () => {
  assert.equal(MAX_TRANSCRIPT_PAGES_PER_BATCH, 3);
  assert.equal(STAGE1_CHUNK_PACING_MS, 4000);

  const eightSemesterDmcs = Array.from({ length: 8 }, (_, i) => ({
    name: `Sem_${i + 1}_DMC.jpg`,
    mimeType: 'image/jpeg',
    compressedPages: [{ mimeType: 'image/jpeg', dataBase64: `data:image/jpeg;base64,DMC_PAGE_${i + 1}` }],
  }));

  const batches = buildTranscriptExtractionBatches(eightSemesterDmcs);
  assert.equal(batches.length, 3);
  assert.deepEqual(
    batches.map((b) => b.pageCount),
    [3, 3, 2],
  );
  assert.equal(batches[0].batchIndex, 1);
  assert.equal(batches[0].totalBatches, 3);

  // Every compressed page across all batches strictly uses image/jpeg with no data: prefix
  for (const batch of batches) {
    const inlineParts = batch.parts.filter((p) => 'inlineData' in p);
    assert.ok(inlineParts.length <= 3);
    for (const p of inlineParts) {
      if ('inlineData' in p) {
        assert.equal(p.inlineData.mimeType, 'image/jpeg');
        assert.ok(!p.inlineData.data.startsWith('data:'));
      }
    }
  }

  const tenPages = Array.from({ length: 10 }, (_, i) => ({ dataBase64: `P${i}` }));
  const chunks10 = chunkCompressedPages(tenPages);
  assert.deepEqual(
    chunks10.map((c) => c.length),
    [3, 3, 3, 1],
  );
});

test('mergeTranscriptChunkExtractions preserves ongoing degreeCompletionStatus across partial 6-semester DMCs', () => {
  const chunk1 = normalizePartialExtractedProfile({
    studentName: 'Ali Daraz',
    degreeTitle: 'B.Sc. Computer Science',
    university: 'FAST NUCES',
    cgpaOrPercentage: 'Not specified',
    topSubjectsWithCredits: ['Programming Fundamentals (4 Cr)', 'Calculus I (3 Cr)'],
  });
  const chunk2 = normalizePartialExtractedProfile({
    studentName: 'Applicant',
    cgpaOrPercentage: '3.48 / 4.00',
    gradingScale: '4.00 Scale',
    graduationYear: 'In Progress (Expected 2027)',
    degreeCompletionStatus: 'In Progress (6 Semesters Completed)',
    topSubjectsWithCredits: ['Calculus I (3 Cr)', 'Machine Learning (3 Cr)', 'Operating Systems (3 Cr)'],
    totalEctsEstimate: 180,
  });

  const merged = mergeTranscriptChunkExtractions([chunk1, chunk2]);
  assert.equal(merged.studentName, 'Ali Daraz');
  assert.equal(merged.degreeTitle, 'B.Sc. Computer Science');
  assert.equal(merged.cgpaOrPercentage, '3.48 / 4.00');
  assert.equal(merged.degreeCompletionStatus, 'In Progress (6 Semesters Completed)');
  assert.equal(merged.totalEctsEstimate, 180);
  assert.equal(merged.topSubjectsWithCredits?.length, 4);
  assert.ok(merged.topSubjectsWithCredits?.includes('Machine Learning (3 Cr)'));

  const finalProfile = mergeCvAndTranscriptProfiles({
    transcriptPartial: merged,
    intakeMode: 'transcript-only',
  });
  assert.equal(finalProfile.degreeCompletionStatus, 'In Progress (6 Semesters Completed)');
});

test('mergeCvAndTranscriptProfiles combines CV work experience/skills with Transcript GPA/subjects and supports partial fallback', () => {
  const cv = normalizePartialExtractedProfile({
    applicantName: 'Ali Daraz',
    degreeTitle: 'BS Computer Science',
    graduationYear: '2022',
    studyGapYears: '3 years (full-time software engineer)',
    workExperienceRoles: ['Senior Software Engineer — FinTech (2 yrs)', 'Backend Developer (1 yr)'],
    technicalSkills: ['TypeScript', 'Python', 'PostgreSQL', 'Docker'],
  });
  const transcript = normalizePartialExtractedProfile({
    studentName: 'Ali Daraz',
    degreeTitle: 'Bachelor of Science in Computer Science (4 Years)',
    university: 'COMSATS University',
    cgpaOrPercentage: '3.35 / 4.00 (81%)',
    gradingScale: '4.00 GPA',
    topSubjectsWithCredits: ['Algorithms (~18 ECTS)', 'Databases (~14 ECTS)'],
    estimatedGermanGrade: '1.98 (Gut)',
    totalEctsEstimate: 240,
  });

  const combined = mergeCvAndTranscriptProfiles({
    cvPartial: cv,
    transcriptPartial: transcript,
    intakeMode: 'combined',
  });
  assert.equal(combined.studentName, 'Ali Daraz');
  assert.equal(combined.cgpaOrPercentage, '3.35 / 4.00 (81%)');
  assert.equal(combined.studyGapYears, '3 years (full-time software engineer)');
  assert.equal(combined.workExperienceRoles.length, 2);
  assert.equal(combined.topSubjectsWithCredits.length, 2);

  // Graceful fallback when Transcript failed and only CV succeeded
  const cvFallback = mergeCvAndTranscriptProfiles({
    cvPartial: cv,
    transcriptPartial: null,
    intakeMode: 'cv-only',
  });
  assert.equal(cvFallback.studentName, 'Ali Daraz');
  assert.equal(cvFallback.cgpaOrPercentage, 'Not specified in CV');
  assert.equal(cvFallback.workExperienceRoles.length, 2);
});

test('buildCompactProfileFromSavedEvalSummary converts saved evaluation to compact profile with zero API calls', () => {
  const profile = buildCompactProfileFromSavedEvalSummary(
    {
      studentName: 'Sara Malik',
      programTitle: 'B.Sc. Software Engineering',
      institutionName: 'NUST Islamabad',
      institutionCountry: 'Pakistan',
      credentialLevel: 'Bachelor',
      graduationDate: 'June 2023',
      weightedGpa: 3.52,
      aggregateMarksPercentage: 84.5,
      convertedLocalGradeLabel: '1.72 (Gut)',
      totalConvertedCredits: 240,
      subjectBreakdown: [
        { subjectArea: 'Computer Science', ects: 120 },
        { subjectArea: 'Mathematics', ects: 36 },
      ],
    },
    'transcript-only',
    2026,
  );

  assert.equal(profile.studentName, 'Sara Malik');
  assert.equal(profile.cgpaOrPercentage, '3.52/4.00 (84.5%)');
  assert.equal(profile.graduationYear, '2023');
  assert.equal(profile.totalEctsEstimate, 240);
  assert.equal(profile.topSubjectsWithCredits[0], 'Computer Science (120.0 ECTS)');
});

test('formatTransparentExtractionError preserves underlying API quota, key, and format diagnostics', () => {
  const msg = formatTransparentExtractionError([
    {
      source: 'CV',
      statusCode: 429,
      code: 'RESOURCE_EXHAUSTED',
      detail: 'Quota exceeded for gemini-2.5-flash.',
    },
    {
      source: 'Transcript (Pages 1–4)',
      statusCode: 400,
      code: 'INVALID_ARGUMENT',
      detail: 'Unsupported MIME type application/pdf for image part.',
    },
  ]);

  assert.ok(msg.includes('API Quota / Rate Limit (429)'));
  assert.ok(msg.includes('Quota exceeded for gemini-2.5-flash.'));
  assert.ok(msg.includes('File Format / Request Error (400)'));
  assert.ok(msg.includes('Unsupported MIME type'));
});

test('mergeEvaluationChunkResults combines courses across paced DMC chunks and keeps final cumulative CGPA', () => {
  const merged = mergeEvaluationChunkResults([
    {
      studentName: 'Hamza Tariq',
      institutionName: 'NUST Islamabad',
      institutionCountry: 'Pakistan',
      programTitle: 'B.Sc. Computer Science',
      conferralDate: 'In Progress',
      officialReportedSummary: { reportedCgpa: 3.25, reportedMaxGpa: 4.0 },
      qualificationFramework: { eqfLevel: 'EQF Level 6', localDegreeTitle: 'B.Sc. Informatik' },
      gradingScaleSummary: { sourceScaleName: '4.0 GPA', sourceMaxGrade: 4.0, sourceMinPassingGrade: 1.0 },
      courses: [
        { courseCode: 'CS101', courseTitle: 'Programming Fundamentals', originalCredits: 3, gradePoints4Scale: 3.7 },
        { courseCode: 'MATH101', courseTitle: 'Calculus I', originalCredits: 3, gradePoints4Scale: 3.3 },
      ],
      evaluatorNotes: 'Semesters 1–3 verified.',
    },
    {
      studentName: 'Applicant',
      conferralDate: 'June 2025',
      officialReportedSummary: { reportedCgpa: 3.62, reportedAggregatePercentage: 84.5 },
      courses: [
        { courseCode: 'CS401', courseTitle: 'Machine Learning', originalCredits: 3, gradePoints4Scale: 4.0 },
      ],
      evaluatorNotes: 'Semesters 4–8 verified.',
    },
  ]);

  assert.equal(merged.studentName, 'Hamza Tariq');
  assert.equal(merged.conferralDate, 'June 2025');
  assert.equal((merged.courses as unknown[]).length, 3);
  assert.deepEqual(merged.officialReportedSummary, {
    reportedCgpa: 3.62,
    reportedMaxGpa: 4.0,
    reportedAggregatePercentage: 84.5,
  });
  assert.match(String(merged.evaluatorNotes), /Semesters 1–3 verified/);
  assert.match(String(merged.evaluatorNotes), /Semesters 4–8 verified/);
});
