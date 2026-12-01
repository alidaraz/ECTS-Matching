import type { CompactApplicantProfile, IntakeDocumentMode } from '../types/courseFinder';

export const MAX_TRANSCRIPT_PAGES_PER_BATCH = 3;
export const STAGE1_CHUNK_PACING_MS = 4000;

export interface UploadedDocLike {
  name?: string;
  mimeType?: string;
  dataBase64?: string;
  extractedText?: string;
  compressedPages?: Array<{ mimeType?: string; dataBase64?: string }>;
}

export type GeminiContentPart =
  | { text: string }
  | { inlineData: { mimeType: string; data: string } };

export interface TranscriptExtractionBatch {
  batchIndex: number;
  totalBatches: number;
  label: string;
  pageCount: number;
  parts: GeminiContentPart[];
}

export interface PartialExtractedProfile {
  studentName?: string;
  applicantName?: string;
  degreeTitle?: string;
  university?: string;
  cgpaOrPercentage?: string;
  gradingScale?: string;
  graduationYear?: string;
  studyGapYears?: string;
  degreeCompletionStatus?: string;
  topSubjectsWithCredits?: string[];
  workExperienceRoles?: string[];
  technicalSkills?: string[];
  recommendedLevel?: string;
  estimatedGermanGrade?: string;
  totalEctsEstimate?: number;
}

export interface SavedEvalSummaryLike {
  studentName?: string;
  programTitle?: string;
  institutionName?: string;
  institutionCountry?: string;
  credentialLevel?: string;
  graduationDate?: string;
  weightedGpa?: number;
  aggregateMarksPercentage?: number | null;
  convertedLocalGradeLabel?: string;
  totalConvertedCredits?: number;
  subjectBreakdown?: Array<{
    subjectArea?: string;
    ects?: number;
  }>;
}

export interface ExtractionFailureDetail {
  source: string;
  detail: string;
  statusCode?: number;
  code?: string;
}

/**
 * Strips any `data:<mime>;base64,` prefix and stray whitespace from a base64 payload
 * so Gemini `inlineData.data` always receives clean raw base64.
 */
export function stripBase64DataUrlPrefix(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const stripped = trimmed.replace(/^data:[^;]+;base64,/i, '');
  return stripped.replace(/\s+/g, '');
}

/**
 * Splits an array of compressed JPEG pages into safe chunks (default max 4 pages per API call).
 */
export function chunkCompressedPages<T>(
  pages: T[],
  maxPerChunk = MAX_TRANSCRIPT_PAGES_PER_BATCH,
): T[][] {
  if (!Array.isArray(pages) || pages.length === 0) return [];
  const size = Math.max(1, Math.floor(maxPerChunk));
  const chunks: T[][] = [];
  for (let i = 0; i < pages.length; i += size) {
    chunks.push(pages.slice(i, i + size));
  }
  return chunks;
}

/**
 * Builds Gemini `contents.parts` entries for an uploaded document while strictly enforcing:
 * - Every compressed JPEG page ALWAYS uses `inlineData: { mimeType: "image/jpeg", data }`
 *   (never inheriting `application/pdf` from the parent File).
 * - Any `data:...;base64,` prefix is cleanly stripped before sending to `inlineData`.
 * - Optional page subset slicing (`pageOffset`, `pageLimit`) supports 4-page batching.
 */
export function buildGeminiDocumentParts(
  doc: UploadedDocLike | null | undefined,
  label: string,
  options?: {
    docxTextExtractor?: (base64: string) => string;
    pageSlice?: Array<{ mimeType?: string; dataBase64?: string }>;
    pageRangeLabel?: string;
    maxPages?: number;
  },
): GeminiContentPart[] {
  if (!doc) return [];
  const parts: GeminiContentPart[] = [];

  // If caller explicitly passed a chunked JPEG page slice (e.g. pages 1–4 or 5–8)
  if (Array.isArray(options?.pageSlice) && options.pageSlice.length > 0) {
    const validSlice = options.pageSlice
      .map((p) => stripBase64DataUrlPrefix(p?.dataBase64))
      .filter(Boolean);
    if (validSlice.length > 0) {
      const rangeNote = options.pageRangeLabel ? ` (${options.pageRangeLabel})` : '';
      parts.push({
        text: `${label}${rangeNote} — ${validSlice.length} compressed JPEG ${
          validSlice.length === 1 ? 'page' : 'pages'
        } attached below:`,
      });
      for (const cleanData of validSlice) {
        parts.push({
          inlineData: {
            mimeType: 'image/jpeg',
            data: cleanData,
          },
        });
      }
      return parts;
    }
  }

  const extractedText = typeof doc.extractedText === 'string' ? doc.extractedText.trim() : '';
  if (extractedText) {
    parts.push({
      text: `${label} (OPTIMIZED EXTRACTED TEXT):\n${extractedText.slice(0, 28000)}`,
    });
    return parts;
  }

  const compressedPages = Array.isArray(doc.compressedPages)
    ? doc.compressedPages
        .map((p) => stripBase64DataUrlPrefix(p?.dataBase64))
        .filter(Boolean)
    : [];
  if (compressedPages.length > 0) {
    const cap = options?.maxPages ?? 12;
    const limited = compressedPages.slice(0, cap);
    parts.push({
      text: `${label} (${limited.length} compressed JPEG ${
        limited.length === 1 ? 'page' : 'pages'
      } attached below):`,
    });
    for (const cleanData of limited) {
      parts.push({
        inlineData: {
          mimeType: 'image/jpeg',
          data: cleanData,
        },
      });
    }
    return parts;
  }

  const name = String(doc.name || '');
  const rawMime = String(doc.mimeType || '').trim().toLowerCase();
  const cleanBase64 = stripBase64DataUrlPrefix(doc.dataBase64);
  if (!cleanBase64) return parts;

  const isDocx = /\.docx?$/i.test(name) || rawMime.includes('wordprocessingml');
  if (isDocx && options?.docxTextExtractor) {
    const docxText = options.docxTextExtractor(cleanBase64);
    if (docxText) {
      parts.push({
        text: `${label} (EXTRACTED DOCX TEXT):\n${docxText.slice(0, 28000)}`,
      });
      return parts;
    }
  }

  // Infer safe IANA MIME type if browser left it blank or generic octet-stream
  let resolvedMime = rawMime;
  if (!resolvedMime || resolvedMime === 'application/octet-stream') {
    if (/\.pdf$/i.test(name)) resolvedMime = 'application/pdf';
    else if (/\.png$/i.test(name)) resolvedMime = 'image/png';
    else if (/\.webp$/i.test(name)) resolvedMime = 'image/webp';
    else if (/\.jpe?g$/i.test(name)) resolvedMime = 'image/jpeg';
    else resolvedMime = 'application/pdf';
  }

  parts.push({
    inlineData: {
      mimeType: resolvedMime,
      data: cleanBase64,
    },
  });
  return parts;
}

/**
 * Normalizes either a multi-file Semester DMC array (`transcriptFiles`) or legacy single
 * `transcriptFile` into a clean, non-empty array of readable uploaded documents.
 */
export function normalizeTranscriptFileList(
  transcriptFiles?: Array<UploadedDocLike | null | undefined> | null,
  legacySingleFile?: UploadedDocLike | null,
): UploadedDocLike[] {
  const candidates: Array<UploadedDocLike | null | undefined> = [];
  if (Array.isArray(transcriptFiles) && transcriptFiles.length > 0) {
    candidates.push(...transcriptFiles);
  } else if (legacySingleFile) {
    candidates.push(legacySingleFile);
  }
  return candidates.filter((doc): doc is UploadedDocLike =>
    Boolean(
      doc &&
        ((typeof doc.extractedText === 'string' && doc.extractedText.trim().length > 0) ||
          (Array.isArray(doc.compressedPages) &&
            doc.compressedPages.some((p) => Boolean(stripBase64DataUrlPrefix(p?.dataBase64)))) ||
          Boolean(stripBase64DataUrlPrefix(doc.dataBase64))),
    ),
  );
}

/**
 * Flattens one or more uploaded Semester DMCs / consolidated transcripts into paced,
 * quota-safe extraction batches containing AT MOST `maxPagesPerBatch` (default 3) visual
 * pages/files per API call. Text-only DMCs are combined into compact text batches.
 */
export function buildTranscriptExtractionBatches(
  transcriptFiles: UploadedDocLike[],
  options?: {
    maxPagesPerBatch?: number;
    docxTextExtractor?: (base64: string) => string;
  },
): TranscriptExtractionBatch[] {
  const maxPerBatch = Math.max(1, Math.floor(options?.maxPagesPerBatch ?? MAX_TRANSCRIPT_PAGES_PER_BATCH));
  const validFiles = normalizeTranscriptFileList(transcriptFiles);
  if (validFiles.length === 0) return [];

  const textEntries: Array<{ fileName: string; text: string }> = [];
  const visualItems: Array<{ fileName: string; part: GeminiContentPart; sourceDesc: string }> = [];

  for (let i = 0; i < validFiles.length; i += 1) {
    const doc = validFiles[i];
    const fileName = String(doc.name || `Semester DMC #${i + 1}`).trim();
    const extractedText = typeof doc.extractedText === 'string' ? doc.extractedText.trim() : '';

    if (extractedText) {
      textEntries.push({ fileName, text: extractedText.slice(0, 14000) });
      continue;
    }

    const compressedPages = Array.isArray(doc.compressedPages)
      ? doc.compressedPages
          .map((p) => stripBase64DataUrlPrefix(p?.dataBase64))
          .filter(Boolean)
      : [];

    if (compressedPages.length > 0) {
      compressedPages.forEach((cleanData, pageIdx) => {
        visualItems.push({
          fileName,
          sourceDesc:
            compressedPages.length > 1
              ? `${fileName} (Page ${pageIdx + 1}/${compressedPages.length})`
              : fileName,
          part: {
            inlineData: {
              mimeType: 'image/jpeg',
              data: cleanData,
            },
          },
        });
      });
      continue;
    }

    const built = buildGeminiDocumentParts(doc, `ACADEMIC DMC: ${fileName}`, {
      docxTextExtractor: options?.docxTextExtractor,
    });
    for (const part of built) {
      if ('text' in part) {
        textEntries.push({ fileName, text: part.text });
      } else {
        visualItems.push({
          fileName,
          sourceDesc: fileName,
          part,
        });
      }
    }
  }

  const rawBatches: Array<{ label: string; pageCount: number; parts: GeminiContentPart[] }> = [];

  // Combine extracted-text DMCs cleanly (up to 3 text DMCs or ~24k chars per call)
  if (textEntries.length > 0) {
    let currentTextParts: string[] = [];
    let currentNames: string[] = [];
    let currentChars = 0;

    const flushTextBatch = () => {
      if (currentTextParts.length === 0) return;
      rawBatches.push({
        label:
          currentNames.length === 1
            ? currentNames[0]
            : `${currentNames.length} Text DMCs (${currentNames[0]} … ${currentNames[currentNames.length - 1]})`,
        pageCount: currentNames.length,
        parts: [{ text: currentTextParts.join('\n\n') }],
      });
      currentTextParts = [];
      currentNames = [];
      currentChars = 0;
    };

    for (const entry of textEntries) {
      const block = `=== DOCUMENT: ${entry.fileName} ===\n${entry.text}`;
      if (
        currentTextParts.length > 0 &&
        (currentTextParts.length >= maxPerBatch || currentChars + block.length > 24000)
      ) {
        flushTextBatch();
      }
      currentTextParts.push(block);
      currentNames.push(entry.fileName);
      currentChars += block.length;
    }
    flushTextBatch();
  }

  // Group visual pages / DMC PDFs / mobile photos into chunks of max 3 per call
  if (visualItems.length > 0) {
    const chunks = chunkCompressedPages(visualItems, maxPerBatch);
    let pageCursor = 1;
    for (const chunk of chunks) {
      const startPage = pageCursor;
      const endPage = pageCursor + chunk.length - 1;
      pageCursor += chunk.length;
      const uniqueFiles = Array.from(new Set(chunk.map((item) => item.fileName)));
      const label =
        validFiles.length > 1
          ? `DMCs/Pages ${startPage}–${endPage} of ${visualItems.length} (${uniqueFiles.join(', ')})`
          : `Pages ${startPage}–${endPage} of ${visualItems.length}`;
      const batchParts: GeminiContentPart[] = [
        {
          text: `ACADEMIC TRANSCRIPT / SEMESTER DMCs — ${label} (${chunk.length} ${
            chunk.length === 1 ? 'page' : 'pages'
          } attached below):`,
        },
        ...chunk.map((item) => item.part),
      ];
      rawBatches.push({
        label,
        pageCount: chunk.length,
        parts: batchParts,
      });
    }
  }

  const totalBatches = rawBatches.length;
  return rawBatches.map((b, idx) => ({
    batchIndex: idx + 1,
    totalBatches,
    label: b.label,
    pageCount: b.pageCount,
    parts: b.parts,
  }));
}

function isPlaceholderValue(val: string | undefined | null): boolean {
  if (!val) return true;
  const normalized = val.trim().toLowerCase();
  return (
    !normalized ||
    normalized === 'not specified' ||
    normalized === 'unknown' ||
    normalized === 'n/a' ||
    normalized === 'none' ||
    normalized === 'null' ||
    normalized === 'undefined' ||
    normalized === 'applicant' ||
    normalized === 'academic degree' ||
    normalized === 'institution' ||
    normalized === 'standard scale'
  );
}

function pickBestString(candidates: Array<string | undefined | null>, fallback: string): string {
  for (const c of candidates) {
    if (typeof c === 'string' && !isPlaceholderValue(c)) {
      return c.trim();
    }
  }
  for (const c of candidates) {
    if (typeof c === 'string' && c.trim()) {
      return c.trim();
    }
  }
  return fallback;
}

function mergeUniqueStrings(lists: Array<string[] | undefined>, maxItems: number): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const list of lists) {
    if (!Array.isArray(list)) continue;
    for (const raw of list) {
      const cleaned = String(raw || '').trim();
      if (!cleaned) continue;
      const key = cleaned.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(cleaned);
      if (out.length >= maxItems) return out;
    }
  }
  return out;
}

/**
 * Normalizes a raw parsed JSON object from Gemini into a clean `PartialExtractedProfile`,
 * tolerating alternate field names (e.g., `applicantName` vs `studentName`, `cgpa` vs `cgpaOrPercentage`).
 */
export function normalizePartialExtractedProfile(
  raw: Record<string, unknown> | null | undefined,
): PartialExtractedProfile {
  if (!raw || typeof raw !== 'object') return {};

  const toStringList = (val: unknown, limit: number): string[] => {
    if (Array.isArray(val)) {
      return val.map((item) => String(item ?? '').trim()).filter(Boolean).slice(0, limit);
    }
    if (typeof val === 'string' && val.trim()) {
      return val
        .split(/[,;\n]+/)
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, limit);
    }
    return [];
  };

  const str = (val: unknown): string | undefined => {
    if (typeof val === 'string' && val.trim()) return val.trim();
    if (typeof val === 'number' && Number.isFinite(val)) return String(val);
    return undefined;
  };

  const rawEcts = Number(raw.totalEctsEstimate ?? raw.totalEcts ?? raw.ectsEstimate);

  return {
    studentName: str(raw.studentName ?? raw.applicantName ?? raw.fullName ?? raw.name),
    degreeTitle: str(raw.degreeTitle ?? raw.degree ?? raw.programTitle ?? raw.qualification),
    university: str(raw.university ?? raw.institution ?? raw.institutionName),
    cgpaOrPercentage: str(raw.cgpaOrPercentage ?? raw.cgpa ?? raw.gpa ?? raw.percentage ?? raw.marks),
    gradingScale: str(raw.gradingScale ?? raw.scale),
    graduationYear: str(raw.graduationYear ?? raw.gradYear ?? raw.conferralYear),
    studyGapYears: str(raw.studyGapYears ?? raw.studyGap ?? raw.gapSummary),
    degreeCompletionStatus: str(
      raw.degreeCompletionStatus ?? raw.completionStatus ?? raw.enrollmentStatus,
    ),
    topSubjectsWithCredits: toStringList(
      raw.topSubjectsWithCredits ?? raw.subjects ?? raw.coreSubjects ?? raw.courses,
      12,
    ),
    workExperienceRoles: toStringList(
      raw.workExperienceRoles ?? raw.workExperience ?? raw.experience,
      8,
    ),
    technicalSkills: toStringList(raw.technicalSkills ?? raw.skills, 12),
    recommendedLevel: str(raw.recommendedLevel ?? raw.targetLevel ?? raw.nextLevel),
    estimatedGermanGrade: str(raw.estimatedGermanGrade ?? raw.germanGrade),
    totalEctsEstimate: Number.isFinite(rawEcts) && rawEcts > 0 ? rawEcts : undefined,
  };
}

/**
 * Merges multiple transcript / semester DMC chunk extractions into one
 * consolidated transcript profile without losing subjects, credits, ongoing status, or final-page CGPA.
 */
export function mergeTranscriptChunkExtractions(
  chunks: PartialExtractedProfile[],
): PartialExtractedProfile {
  if (chunks.length === 0) return {};
  if (chunks.length === 1) return chunks[0];

  // Final pages/semesters often carry cumulative CGPA/percentage and completion status
  const reversed = [...chunks].reverse();

  const ectsValues = chunks
    .map((c) => c.totalEctsEstimate)
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0);

  return {
    studentName: pickBestString(chunks.map((c) => c.studentName), ''),
    degreeTitle: pickBestString(chunks.map((c) => c.degreeTitle), ''),
    university: pickBestString(chunks.map((c) => c.university), ''),
    cgpaOrPercentage: pickBestString(reversed.map((c) => c.cgpaOrPercentage), ''),
    gradingScale: pickBestString(reversed.map((c) => c.gradingScale), ''),
    graduationYear: pickBestString(reversed.map((c) => c.graduationYear), ''),
    studyGapYears: pickBestString(chunks.map((c) => c.studyGapYears), ''),
    degreeCompletionStatus:
      pickBestString(reversed.map((c) => c.degreeCompletionStatus), '') || undefined,
    topSubjectsWithCredits: mergeUniqueStrings(
      chunks.map((c) => c.topSubjectsWithCredits),
      10,
    ),
    workExperienceRoles: mergeUniqueStrings(
      chunks.map((c) => c.workExperienceRoles),
      5,
    ),
    technicalSkills: mergeUniqueStrings(
      chunks.map((c) => c.technicalSkills),
      8,
    ),
    recommendedLevel: pickBestString(chunks.map((c) => c.recommendedLevel), ''),
    estimatedGermanGrade:
      pickBestString(reversed.map((c) => c.estimatedGermanGrade), '') || undefined,
    totalEctsEstimate: ectsValues.length > 0 ? Math.max(...ectsValues) : undefined,
  };
}

/**
 * Builds a complete `CompactApplicantProfile` directly from a saved evaluation summary
 * with zero Gemini API calls.
 */
export function buildCompactProfileFromSavedEvalSummary(
  summary: SavedEvalSummaryLike,
  intakeMode: IntakeDocumentMode = 'transcript-only',
  currentYear = new Date().getFullYear(),
): CompactApplicantProfile {
  const subjects = Array.isArray(summary.subjectBreakdown)
    ? summary.subjectBreakdown
        .slice(0, 8)
        .map(
          (s) => `${String(s.subjectArea || 'Core')} (${Number(s.ects || 0).toFixed(1)} ECTS)`,
        )
    : [];

  const gradStr = String(summary.graduationDate || '').trim();
  const gradYearMatch = gradStr.match(/\b(19|20)\d{2}\b/);
  const gradYear = gradYearMatch ? gradYearMatch[0] : gradStr || 'Not specified';
  const gapYears = gradYearMatch ? Math.max(0, currentYear - Number(gradYearMatch[0])) : 0;

  const cgpaOrPercentage =
    typeof summary.weightedGpa === 'number' && summary.weightedGpa > 0
      ? `${summary.weightedGpa.toFixed(2)}/4.00${
          typeof summary.aggregateMarksPercentage === 'number' &&
          summary.aggregateMarksPercentage > 0
            ? ` (${summary.aggregateMarksPercentage.toFixed(1)}%)`
            : ''
        }`
      : String(summary.convertedLocalGradeLabel || 'Verified');

  const isMaster = String(summary.credentialLevel || '')
    .toLowerCase()
    .includes('master');

  return {
    studentName: String(summary.studentName || 'Applicant').trim(),
    degreeTitle: String(summary.programTitle || 'Academic Degree').trim(),
    university: String(summary.institutionName || 'Recognized Institution').trim(),
    cgpaOrPercentage,
    gradingScale: String(summary.institutionCountry || 'International Scale').trim(),
    graduationYear: gradYear,
    studyGapYears:
      gapYears <= 1 ? '0–1 year (fresh graduate)' : `${gapYears} years since graduation`,
    topSubjectsWithCredits: subjects,
    workExperienceRoles: [],
    technicalSkills: subjects.slice(0, 4),
    recommendedLevel: isMaster ? 'PhD / Second Master' : "Master's (Direct Consecutive)",
    estimatedGermanGrade: summary.convertedLocalGradeLabel
      ? String(summary.convertedLocalGradeLabel).trim()
      : undefined,
    totalEctsEstimate:
      typeof summary.totalConvertedCredits === 'number' && summary.totalConvertedCredits > 0
        ? summary.totalConvertedCredits
        : 180,
    intakeMode,
  };
}

/**
 * Merges Step A (CV extraction) and Step B (Transcript / Saved Eval extraction)
 * into a unified `CompactApplicantProfile`, preferring authoritative Transcript data
 * for grades/subjects/ECTS and CV data for work experience, technical skills, and study gap.
 */
export function mergeCvAndTranscriptProfiles(params: {
  cvPartial?: PartialExtractedProfile | null;
  transcriptPartial?: PartialExtractedProfile | null;
  savedEvalProfile?: CompactApplicantProfile | null;
  intakeMode: IntakeDocumentMode;
}): CompactApplicantProfile {
  const { cvPartial, transcriptPartial, savedEvalProfile, intakeMode } = params;
  const tr = transcriptPartial ?? {};
  const cv = cvPartial ?? {};
  const sv = savedEvalProfile ?? null;

  const totalEctsEstimate =
    tr.totalEctsEstimate ?? sv?.totalEctsEstimate ?? cv.totalEctsEstimate ?? undefined;

  const estimatedGermanGrade = pickBestString(
    [tr.estimatedGermanGrade, sv?.estimatedGermanGrade, cv.estimatedGermanGrade],
    '',
  );

  const degreeCompletionStatus = pickBestString(
    [tr.degreeCompletionStatus, sv?.degreeCompletionStatus, cv.degreeCompletionStatus],
    '',
  );

  return {
    studentName: pickBestString(
      [tr.studentName, sv?.studentName, cv.studentName, cv.applicantName],
      'Applicant',
    ),
    degreeTitle: pickBestString(
      [tr.degreeTitle, sv?.degreeTitle, cv.degreeTitle],
      'Academic Degree',
    ),
    university: pickBestString(
      [tr.university, sv?.university, cv.university],
      'Recognized Institution',
    ),
    cgpaOrPercentage: pickBestString(
      [tr.cgpaOrPercentage, sv?.cgpaOrPercentage, cv.cgpaOrPercentage],
      'Not specified in CV',
    ),
    gradingScale: pickBestString(
      [tr.gradingScale, sv?.gradingScale, cv.gradingScale],
      'Standard Scale',
    ),
    graduationYear: pickBestString(
      [cv.graduationYear, tr.graduationYear, sv?.graduationYear],
      'Not specified',
    ),
    studyGapYears: pickBestString(
      [cv.studyGapYears, tr.studyGapYears, sv?.studyGapYears],
      'Minimal / Verified',
    ),
    degreeCompletionStatus: degreeCompletionStatus || undefined,
    topSubjectsWithCredits: mergeUniqueStrings(
      [tr.topSubjectsWithCredits, sv?.topSubjectsWithCredits, cv.topSubjectsWithCredits],
      8,
    ),
    workExperienceRoles: mergeUniqueStrings(
      [cv.workExperienceRoles, tr.workExperienceRoles, sv?.workExperienceRoles],
      5,
    ),
    technicalSkills: mergeUniqueStrings(
      [cv.technicalSkills, tr.technicalSkills, sv?.technicalSkills],
      8,
    ),
    recommendedLevel: pickBestString(
      [tr.recommendedLevel, sv?.recommendedLevel, cv.recommendedLevel],
      "Master's",
    ),
    estimatedGermanGrade: estimatedGermanGrade || undefined,
    totalEctsEstimate,
    intakeMode,
  };
}

/**
 * Produces a transparent, counselor-readable diagnostic error message surfacing
 * the real underlying API/quota/key/file-format reason rather than a blind generic string.
 */
export function formatTransparentExtractionError(
  failures: ExtractionFailureDetail[],
): string {
  if (failures.length === 0) {
    return 'Profile extraction failed: No readable document data was received.';
  }
  const summaryParts = failures.map((f) => {
    const tag =
      f.statusCode === 429 || f.code === 'RESOURCE_EXHAUSTED'
        ? 'API Quota / Rate Limit (429)'
        : f.statusCode === 503 || f.code === 'UNAVAILABLE'
          ? 'Gemini Service Busy (503)'
          : f.statusCode === 401 ||
              f.statusCode === 403 ||
              f.code === 'MISSING_API_KEY' ||
              f.code === 'PERMISSION_DENIED'
            ? 'API Key / Auth Error'
            : f.statusCode === 400 || f.code === 'INVALID_ARGUMENT'
              ? 'File Format / Request Error (400)'
              : f.code
                ? `${f.code}${f.statusCode ? ` (${f.statusCode})` : ''}`
                : 'Extraction Error';
    const cleanDetail = (f.detail || '').trim().replace(/\s+/g, ' ');
    return `${f.source} [${tag}]: ${cleanDetail || 'Upstream request failed'}`;
  });
  return summaryParts.join(' | ');
}

/**
 * Merges multiple chunked `/api/evaluate` JSON responses (e.g. 1st–8th semester scanned DMCs
 * processed in paced 2–3 page batches on `gemini-2.5-flash-lite`) into a single unified raw
 * evaluation payload before local deterministic GPA/ECTS calculation.
 */
export function mergeEvaluationChunkResults(
  chunks: Array<Record<string, unknown>>,
): Record<string, unknown> {
  if (chunks.length === 0) return {};
  if (chunks.length === 1) return chunks[0];

  const reversed = [...chunks].reverse();
  const strOrEmpty = (val: unknown): string => (typeof val === 'string' ? val.trim() : '');

  const pickField = (
    list: Array<Record<string, unknown>>,
    key: string,
    fallback = '',
  ): string => pickBestString(list.map((c) => strOrEmpty(c[key])), fallback);

  // Merge courses chronologically across all batches (preserving repeated attempts for local dedup)
  const mergedCourses: unknown[] = [];
  for (const chunk of chunks) {
    if (Array.isArray(chunk.courses)) {
      for (const course of chunk.courses) {
        if (course && typeof course === 'object') {
          mergedCourses.push(course);
        }
      }
    }
  }

  // Prefer officialReportedSummary from later/final chunks (final semesters carry cumulative CGPA)
  const mergedOfficialSummary: Record<string, unknown> = {};
  for (const field of [
    'reportedCgpa',
    'reportedMaxGpa',
    'reportedAggregatePercentage',
    'reportedMinPassingPercentage',
  ]) {
    for (const chunk of reversed) {
      const summary = chunk.officialReportedSummary as Record<string, unknown> | undefined;
      const num = Number(summary?.[field]);
      if (summary && summary[field] !== null && summary[field] !== undefined && Number.isFinite(num) && num > 0) {
        mergedOfficialSummary[field] = num;
        break;
      }
    }
  }

  // Merge qualificationFramework & gradingScaleSummary from earliest populated chunk
  const firstQf =
    chunks.find((c) => c.qualificationFramework && typeof c.qualificationFramework === 'object')
      ?.qualificationFramework ?? {};
  const firstGs =
    chunks.find((c) => c.gradingScaleSummary && typeof c.gradingScaleSummary === 'object')
      ?.gradingScaleSummary ?? {};

  // Deduplicate groundingSources by URL
  const seenUrls = new Set<string>();
  const groundingSources: Array<{ title: string; url: string }> = [];
  for (const chunk of chunks) {
    if (!Array.isArray(chunk.groundingSources)) continue;
    for (const src of chunk.groundingSources) {
      if (!src || typeof src !== 'object') continue;
      const url = strOrEmpty((src as Record<string, unknown>).url);
      if (!url || seenUrls.has(url)) continue;
      seenUrls.add(url);
      groundingSources.push({
        title: strOrEmpty((src as Record<string, unknown>).title) || url,
        url,
      });
    }
  }

  const notes = chunks
    .map((c) => strOrEmpty(c.evaluatorNotes))
    .filter(Boolean);
  const uniqueNotes = Array.from(new Set(notes));

  return {
    ...chunks[0],
    studentName: pickField(chunks, 'studentName', 'Student'),
    studentId: pickField(chunks, 'studentId', ''),
    institutionName: pickField(chunks, 'institutionName', 'Higher Education Institution'),
    institutionCountry: pickField(chunks, 'institutionCountry', 'International'),
    institutionStatus: pickField(chunks, 'institutionStatus', 'Recognized'),
    recognitionDetails: pickField(chunks, 'recognitionDetails', ''),
    conferralDate: pickField(reversed, 'conferralDate', 'Verified on Transcript'),
    programTitle: pickField(chunks, 'programTitle', 'Academic Degree Program'),
    officialReportedSummary:
      Object.keys(mergedOfficialSummary).length > 0 ? mergedOfficialSummary : undefined,
    qualificationFramework: firstQf,
    gradingScaleSummary: firstGs,
    courses: mergedCourses,
    groundingSources,
    evaluatorNotes: uniqueNotes.join(' ').trim(),
  };
}
