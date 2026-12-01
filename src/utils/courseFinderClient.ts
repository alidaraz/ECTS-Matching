import { GoogleGenAI } from '@google/genai';
import {
  getBackupGeminiKeysHeader,
  loadBackupGeminiKeysRaw,
  parseApiKeyList,
} from './apiKeys';
import {
  CascadeExhaustedError,
  DEFAULT_CASCADE_TIERS,
  OCR_STAGE1_CASCADE_TIERS,
  executeWithKeyRotationAndModelCascade,
} from './geminiCascade';
import { parseGeminiError } from './geminiErrors';
import { safeParseLlmJson } from './jsonParse';
import {
  MAX_TRANSCRIPT_PAGES_PER_BATCH,
  STAGE1_CHUNK_PACING_MS,
  buildCompactProfileFromSavedEvalSummary,
  buildGeminiDocumentParts,
  buildTranscriptExtractionBatches,
  formatTransparentExtractionError,
  mergeCvAndTranscriptProfiles,
  mergeTranscriptChunkExtractions,
  normalizePartialExtractedProfile,
  normalizeTranscriptFileList,
  type ExtractionFailureDetail,
  type PartialExtractedProfile,
  type SavedEvalSummaryLike,
  type UploadedDocLike,
} from './profileExtractionHelpers';
import type {
  CompactApplicantProfile,
  CourseFinderDetectedProfile,
  CourseFinderFilters,
  CourseFinderProgramRecommendation,
  CourseFinderResult,
  CourseFinderUploadedFile,
} from '../types/courseFinder';

export const CONTAINER_WAKEUP_DELAY_MS = 3500;
export const CONTAINER_WAKEUP_MAX_RETRIES = 3;
export const AUTO_RESUME_BACKOFF_MS = [6000, 12000, 18000];

export interface AutoResumeInfo {
  secondsLeft: number;
  attempt: number;
  maxAttempts: number;
  statusCode: number;
  message: string;
}

export interface FetchWakeupOptions {
  maxRetries?: number;
  delayMs?: number;
  autoResumeDelaysMs?: number[];
  countdownStepMs?: number;
  fetchImpl?: typeof fetch;
  sleepImpl?: (ms: number) => Promise<void>;
  onWakeupRetry?: (attempt: number, maxRetries: number) => void;
  onAutoResume?: (info: AutoResumeInfo) => void;
}

/**
 * Detects Google AI Studio / Cloud Run preview container wake-up splash pages
 * (e.g. HTML starting with `<` or containing `"Starting Server..."`) BEFORE calling JSON.parse.
 */
export function isHtmlContainerWakeupResponse(
  rawText: string,
  contentType?: string | null,
): boolean {
  const trimmed = (rawText ?? '').trimStart();
  if (trimmed.startsWith('<')) return true;
  if (/starting\s+server/i.test(trimmed)) return true;
  if (/<!doctype\s+html|<html[\s>]/i.test(trimmed)) return true;
  if (contentType && contentType.toLowerCase().includes('text/html')) return true;
  return false;
}

async function waitWithAutoResumeCountdown(params: {
  totalMs: number;
  attempt: number;
  maxAttempts: number;
  statusCode: number;
  stepMs: number;
  sleepFn: (ms: number) => Promise<void>;
  onAutoResume?: (info: AutoResumeInfo) => void;
}): Promise<void> {
  const { totalMs, attempt, maxAttempts, statusCode, stepMs, sleepFn, onAutoResume } = params;
  const totalSeconds = Math.max(1, Math.ceil(totalMs / 1000));

  if (!onAutoResume || stepMs <= 0 || totalMs <= stepMs) {
    onAutoResume?.({
      secondsLeft: totalSeconds,
      attempt,
      maxAttempts,
      statusCode,
      message: `High demand — auto-resuming in ${totalSeconds}s...`,
    });
    await sleepFn(totalMs);
    return;
  }

  let remainingMs = totalMs;
  while (remainingMs > 0) {
    const secs = Math.max(1, Math.ceil(remainingMs / 1000));
    onAutoResume({
      secondsLeft: secs,
      attempt,
      maxAttempts,
      statusCode,
      message: `High demand — auto-resuming in ${secs}s...`,
    });
    const chunk = Math.min(stepMs, remainingMs);
    await sleepFn(chunk);
    remainingMs -= chunk;
  }
}

/**
 * Wraps fetch + JSON parsing so:
 * 1. Preview container wake-up HTML (`<...` / `"Starting Server..."`) waits 3.5s and retries up to 3×.
 * 2. Transient HTTP `429 RESOURCE_EXHAUSTED` or `503 UNAVAILABLE` responses automatically trigger
 *    calm exponential auto-resume backoff (`6s -> 12s -> 18s`) with live countdown status callbacks
 *    instead of failing immediately with a red error banner.
 */
export async function fetchJsonWithWakeupRetry<T = Record<string, unknown>>(
  url: string,
  init: RequestInit,
  options?: FetchWakeupOptions,
): Promise<{ ok: boolean; status: number; statusText: string; data: T }> {
  const maxRetries = options?.maxRetries ?? CONTAINER_WAKEUP_MAX_RETRIES;
  const delayMs = options?.delayMs ?? CONTAINER_WAKEUP_DELAY_MS;
  const autoResumeDelays = options?.autoResumeDelaysMs ?? AUTO_RESUME_BACKOFF_MS;
  const countdownStepMs = options?.countdownStepMs ?? 1000;
  const fetchFn = options?.fetchImpl ?? fetch;
  const sleepFn =
    options?.sleepImpl ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

  let wakeupAttempt = 0;
  let autoResumeAttempt = 0;

  while (true) {
    const resp = await fetchFn(url, init);
    const rawText = await resp.text();
    const contentType = resp.headers?.get?.('content-type') ?? null;

    if (isHtmlContainerWakeupResponse(rawText, contentType)) {
      if (wakeupAttempt < maxRetries) {
        wakeupAttempt += 1;
        options?.onWakeupRetry?.(wakeupAttempt, maxRetries);
        await sleepFn(delayMs);
        continue;
      }
      throw new Error(
        `Preview server is waking up ("Starting Server...") after ${maxRetries} automatic retries. Please click retry in a few seconds.`,
      );
    }

    let parsed: Record<string, unknown> = {};
    if (rawText.trim()) {
      try {
        parsed = JSON.parse(rawText) as Record<string, unknown>;
      } catch {
        if (resp.status === 429 || resp.status === 503 || resp.status === 502 || resp.status === 504) {
          if (autoResumeAttempt < autoResumeDelays.length) {
            const backoffMs = autoResumeDelays[autoResumeAttempt];
            autoResumeAttempt += 1;
            await waitWithAutoResumeCountdown({
              totalMs: backoffMs,
              attempt: autoResumeAttempt,
              maxAttempts: autoResumeDelays.length,
              statusCode: resp.status,
              stepMs: countdownStepMs,
              sleepFn,
              onAutoResume: options?.onAutoResume,
            });
            continue;
          }
        }
        if (!resp.ok) {
          throw new Error(
            `HTTP ${resp.status} ${resp.statusText || 'Error'} — Unexpected non-JSON response.`,
          );
        }
        throw new Error('Server returned an invalid JSON payload.');
      }
    }

    const isRateLimitedOrBusy =
      resp.status === 429 ||
      resp.status === 503 ||
      resp.status === 502 ||
      resp.status === 504 ||
      parsed.rateLimited === true ||
      parsed.code === 'RESOURCE_EXHAUSTED' ||
      parsed.code === 'UNAVAILABLE';

    if (!resp.ok && isRateLimitedOrBusy && autoResumeAttempt < autoResumeDelays.length) {
      const backoffMs = autoResumeDelays[autoResumeAttempt];
      autoResumeAttempt += 1;
      await waitWithAutoResumeCountdown({
        totalMs: backoffMs,
        attempt: autoResumeAttempt,
        maxAttempts: autoResumeDelays.length,
        statusCode: resp.status || 429,
        stepMs: countdownStepMs,
        sleepFn,
        onAutoResume: options?.onAutoResume,
      });
      continue;
    }

    if (!resp.ok) {
      const explicitError =
        typeof parsed.error === 'string' && parsed.error.trim()
          ? parsed.error.trim()
          : `HTTP ${resp.status} ${resp.statusText || 'Request failed'}`;
      throw new Error(explicitError);
    }

    return {
      ok: resp.ok,
      status: resp.status,
      statusText: resp.statusText,
      data: parsed as T,
    };
  }
}

/**
 * Resolves browser-accessible Gemini API keys from:
 * 1. User's configured API key rotation in localStorage (`zynome_backup_gemini_keys_v1`)
 * 2. Optional `import.meta.env.VITE_GEMINI_API_KEY` (if explicitly provided as a Vite client env var)
 */
export function resolveClientSideGeminiKeys(
  explicitViteKey?: string,
  backupKeysRaw?: string,
): string[] {
  let viteKey = explicitViteKey;
  if (viteKey === undefined) {
    try {
      const metaEnv = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
      viteKey = metaEnv?.VITE_GEMINI_API_KEY ?? '';
    } catch {
      viteKey = '';
    }
  }
  const storedRaw = backupKeysRaw !== undefined ? backupKeysRaw : loadBackupGeminiKeysRaw();
  return parseApiKeyList([storedRaw, viteKey].filter(Boolean).join(','));
}

function buildSafeClientModelConfig<T extends Record<string, unknown>>(model: string, config: T): T {
  if (!model.startsWith('gemini-4-')) return config;
  const cleaned = { ...config };
  delete cleaned.temperature;
  delete cleaned.topP;
  delete cleaned.topK;
  delete cleaned.candidateCount;
  return cleaned;
}

function classifyClientFailure(source: string, err: unknown): ExtractionFailureDetail {
  if (err instanceof CascadeExhaustedError) {
    return {
      source,
      statusCode: err.statusCode,
      code: err.code,
      detail: err.message,
    };
  }
  const parsed = parseGeminiError(err);
  return {
    source,
    statusCode: parsed.statusCode,
    code: parsed.status,
    detail: parsed.userMessage,
  };
}

function isRawDocxNeedingServerExtraction(doc: UploadedDocLike | null | undefined): boolean {
  if (!doc || doc.extractedText || (Array.isArray(doc.compressedPages) && doc.compressedPages.length > 0)) {
    return false;
  }
  const name = String(doc.name || '');
  const mime = String(doc.mimeType || '').toLowerCase();
  return Boolean(doc.dataBase64) && (/\.docx?$/i.test(name) || mime.includes('wordprocessingml'));
}

function sanitizeConciseTagClient(val: unknown, maxLen: number, fallback: string): string {
  const cleaned = String(val ?? '')
    .replace(/\s+/g, ' ')
    .replace(/\.{2,}$/, '')
    .trim();
  if (!cleaned) return fallback;
  if (cleaned.length <= maxLen) return cleaned;
  const cut = cleaned.slice(0, maxLen);
  const lastSpace = cut.lastIndexOf(' ');
  return (lastSpace > maxLen * 0.55 ? cut.slice(0, lastSpace) : cut).trim() || fallback;
}

const sleepMs = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Direct client-side `@google/genai` Stage 1 profile extraction:
 * - Uses `gemini-2.5-flash-lite` first (`OCR_STAGE1_CASCADE_TIERS`) to preserve `gemini-2.5-flash` quota for Stage 2.
 * - Supports multi-file Semester DMCs (1st–8th semester, partial/ongoing, or consolidated transcripts).
 * - Batches visual pages/files at MAX 3 pages per call with a 2.5s pacing delay between consecutive chunks.
 * - Guarantees partial success: if CV OR at least 1 DMC batch succeeds, Stage 2 proceeds cleanly.
 */
async function extractCompactProfileDirectClient(params: {
  keys: string[];
  transcriptFiles: CourseFinderUploadedFile[];
  cvFile: CourseFinderUploadedFile | null;
  savedEvaluationSummary: SavedEvalSummaryLike | null;
  onStatus?: (msg: string) => void;
}): Promise<{
  compactProfile: CompactApplicantProfile;
  modelUsed: string;
  partialWarning?: string;
}> {
  const { keys, transcriptFiles, cvFile, savedEvaluationSummary, onStatus } = params;
  const currentYear = new Date().getFullYear();

  const validTranscriptFiles = normalizeTranscriptFileList(transcriptFiles);
  const hasTranscriptFile = validTranscriptFiles.length > 0;
  const hasSavedEval = Boolean(savedEvaluationSummary && savedEvaluationSummary.studentName);
  const hasCv = Boolean(
    cvFile &&
      (cvFile.extractedText ||
        (Array.isArray(cvFile.compressedPages) && cvFile.compressedPages.length > 0) ||
        cvFile.dataBase64),
  );

  const requestedIntakeMode: 'transcript-only' | 'cv-only' | 'combined' =
    (hasTranscriptFile || hasSavedEval) && hasCv
      ? 'combined'
      : hasTranscriptFile || hasSavedEval
        ? 'transcript-only'
        : 'cv-only';

  const savedEvalProfile = hasSavedEval && savedEvaluationSummary
    ? buildCompactProfileFromSavedEvalSummary(
        savedEvaluationSummary,
        requestedIntakeMode,
        currentYear,
      )
    : null;

  if (savedEvalProfile && !hasTranscriptFile && !hasCv) {
    return { compactProfile: savedEvalProfile, modelUsed: 'instant-saved-eval' };
  }

  const failures: ExtractionFailureDetail[] = [];
  const modelsUsed = new Set<string>();
  let stage1CallsMade = 0;

  const runDirectOcrJsonCall = async (
    callParts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }>,
  ): Promise<PartialExtractedProfile> => {
    if (stage1CallsMade > 0) {
      await sleepMs(STAGE1_CHUNK_PACING_MS);
    }
    stage1CallsMade += 1;

    const { result: response, modelUsed } = await executeWithKeyRotationAndModelCascade({
      keys,
      tiers: OCR_STAGE1_CASCADE_TIERS,
      onRetryDelay: ({ delayMs }) => {
        onStatus?.(`High demand — auto-resuming in ${Math.max(1, Math.ceil(delayMs / 1000))}s...`);
      },
      runAttempt: ({ apiKey, model }) =>
        new GoogleGenAI({ apiKey }).models.generateContent({
          model,
          contents: [{ role: 'user', parts: callParts }],
          config: buildSafeClientModelConfig(model, {
            responseMimeType: 'application/json',
            temperature: 0.15,
            maxOutputTokens: 2048,
          }),
        }),
    });
    if (modelUsed) modelsUsed.add(modelUsed);
    const raw = safeParseLlmJson<Record<string, unknown>>(response.text ?? '');
    return normalizePartialExtractedProfile(raw);
  };

  // Step A: CV isolated fast call (flash-lite first)
  let cvPartial: PartialExtractedProfile | null = null;
  if (hasCv && cvFile) {
    try {
      onStatus?.('Stage 1/2: Extracting CV / Resume profile (fast OCR)...');
      const cvPrompt = `You are an international admissions analyst for Zynome Scholar.
Extract a compact JSON profile from ONLY the student's CV / Resume below.
If a field (like CGPA) is not mentioned in the CV, omit it or return an empty string/array — NEVER fail or invent data.
CURRENT YEAR FOR STUDY GAP CALCULATION: ${currentYear}

Return strictly valid JSON with these optional keys:
{
  "applicantName": "Full name or Applicant",
  "degreeTitle": "Highest degree title & major (e.g. B.Sc. Computer Science)",
  "university": "Awarding university & country",
  "cgpaOrPercentage": "CGPA or percentage if listed in CV, otherwise empty string",
  "gradingScale": "Scale if listed, otherwise empty string",
  "graduationYear": "4-digit graduation year or Expected YYYY / In Progress",
  "studyGapYears": "Crisp study gap summary relative to ${currentYear}",
  "degreeCompletionStatus": "e.g. Completed or In Progress (6 Semesters Completed) if ongoing",
  "workExperienceRoles": ["Up to 5 concise work/internship roles with duration"],
  "technicalSkills": ["Up to 8 core technical, analytical, or domain skills"],
  "recommendedLevel": "Logical next degree level (e.g. Master's or Bachelor's)"
}`;
      const builtCv = buildGeminiDocumentParts(cvFile, 'STUDENT CV / RESUME', {
        maxPages: MAX_TRANSCRIPT_PAGES_PER_BATCH,
      });
      if (builtCv.length === 0) throw new Error('CV file payload was empty after decoding.');
      cvPartial = await runDirectOcrJsonCall([{ text: cvPrompt }, ...builtCv]);
    } catch (err: unknown) {
      failures.push(classifyClientFailure('CV / Resume', err));
    }
  }

  // Step B: Multi-DMC / Multi-Page Transcript in safe 3-page paced batches (2.5s pacing)
  let transcriptPartial: PartialExtractedProfile | null = null;
  if (hasTranscriptFile) {
    const trPrompt = `You are an international credential evaluator for Zynome Scholar.
Extract a compact JSON academic summary from the provided Academic Transcript / Semester DMC pages.
If the uploaded DMCs cover fewer than 8 semesters (e.g. 1st to 6th or 7th semester for an ongoing/final-year student), extract all completed courses, credits, and cumulative CGPA so far, and explicitly set "degreeCompletionStatus" to "In Progress (X Semesters Completed)" (replacing X with the highest completed semester shown).
If a field is not visible on these pages, omit it or return an empty string/array — NEVER invent data.
CURRENT YEAR: ${currentYear}
TOTAL UPLOADED DMC FILES: ${validTranscriptFiles.length}

Return strictly valid JSON with these optional keys:
{
  "studentName": "Full student name if shown",
  "degreeTitle": "Exact degree title & major if shown",
  "university": "Awarding institution name & country if shown",
  "cgpaOrPercentage": "Exact cumulative CGPA and/or percentage marks so far if shown",
  "gradingScale": "Original grading scale (e.g. 4.0 GPA, 100% Marks, 10.0 CGPA)",
  "graduationYear": "4-digit graduation year or In Progress (Expected YYYY)",
  "degreeCompletionStatus": "Completed OR In Progress (X Semesters Completed)",
  "topSubjectsWithCredits": ["Up to 8 major subject clusters or core courses with credits/ECTS from these pages"],
  "recommendedLevel": "Logical next study level (e.g. Master's Direct Consecutive or Bachelor's)",
  "estimatedGermanGrade": "Estimated German Modified Bavarian grade if computable",
  "totalEctsEstimate": 180
}`;

    const batches = buildTranscriptExtractionBatches(validTranscriptFiles, {
      maxPagesPerBatch: MAX_TRANSCRIPT_PAGES_PER_BATCH,
    });
    const chunkResults: PartialExtractedProfile[] = [];

    for (const batch of batches) {
      onStatus?.(
        batches.length > 1
          ? `Stage 1/2: Reading DMC batch ${batch.batchIndex}/${batch.totalBatches} (${batch.pageCount} ${
              batch.pageCount === 1 ? 'page' : 'pages'
            })...`
          : `Stage 1/2: Extracting academic transcript profile...`,
      );
      try {
        const batchParts = [
          {
            text: `${trPrompt}\n\nNOTE: This is batch ${batch.batchIndex} of ${batch.totalBatches} (${batch.label}). Extract all subjects, credits, semester numbers, and cumulative grades visible here.`,
          },
          ...batch.parts,
        ];
        chunkResults.push(await runDirectOcrJsonCall(batchParts));
      } catch (err: unknown) {
        failures.push(classifyClientFailure(`DMC Batch ${batch.batchIndex}/${batch.totalBatches}`, err));
      }
    }

    if (chunkResults.length > 0) {
      transcriptPartial = mergeTranscriptChunkExtractions(chunkResults);
    }
  }

  // Step C: Merge + Graceful Partial Fallback or Transparent Error
  if (!cvPartial && !transcriptPartial && !savedEvalProfile) {
    throw new Error(formatTransparentExtractionError(failures));
  }

  const effectiveIntakeMode: 'transcript-only' | 'cv-only' | 'combined' =
    (transcriptPartial || savedEvalProfile) && cvPartial
      ? 'combined'
      : transcriptPartial || savedEvalProfile
        ? 'transcript-only'
        : 'cv-only';

  const compactProfile = mergeCvAndTranscriptProfiles({
    cvPartial,
    transcriptPartial,
    savedEvalProfile,
    intakeMode: effectiveIntakeMode,
  });

  let partialWarning: string | undefined;
  if (failures.length > 0) {
    const succeededLabels: string[] = [];
    if (savedEvalProfile) succeededLabels.push('Saved Evaluation');
    if (transcriptPartial) succeededLabels.push('Semester DMCs / Transcript');
    if (cvPartial) succeededLabels.push('CV / Resume');
    partialWarning = `Proceeded using your ${succeededLabels.join(' + ')} — partial document warning: ${formatTransparentExtractionError(failures)}`;
  }

  return {
    compactProfile,
    modelUsed: Array.from(modelsUsed).join(' + ') || 'direct-client-genai',
    partialWarning,
  };
}

/**
 * Direct client-side `@google/genai` Stage 2 course & university matching (Batch 1, Batch 2, or Load More).
 */
async function recommendCoursesDirectClient(params: {
  keys: string[];
  compactProfile: CompactApplicantProfile;
  filters: CourseFinderFilters;
  batchMode: 'batch-1' | 'batch-2' | 'expand-more';
  excludePairs: string[];
  existingProfile: CourseFinderDetectedProfile | null;
  onStatus?: (msg: string) => void;
}): Promise<CourseFinderResult> {
  const { keys, compactProfile, filters, batchMode, excludePairs, existingProfile, onStatus } =
    params;
  const targetCountries = filters.targetCountries.filter(Boolean);
  const currentYear = new Date().getFullYear();

  const englishRule =
    filters.englishRequirement === 'moi-only'
      ? `STRICT ENGLISH RULE: ONLY recommend degree programs & universities that explicitly accept a Medium of Instruction (MOI) letter, English-taught prior degree waiver, or No IELTS pathway.`
      : `ENGLISH RULE: Prioritize standard English-taught programs (IELTS 6.0–6.5 / TOEFL iBT 80–90) and note MOI waiver availability when applicable.`;

  const institutionRule =
    filters.institutionType === 'public-low-tuition'
      ? `INSTITUTION RULE: Prioritize Public / Tuition-Free or Low-Tuition state universities.`
      : filters.institutionType === 'private-fast-track'
        ? `INSTITUTION RULE: Prioritize Private / Fast-Track / Applied Sciences universities with flexible admissions.`
        : `INSTITUTION RULE: Provide a balanced mix of realistic Public (low-tuition) and strong Private / Applied universities.`;

  const levelRule =
    filters.studyLevel === 'bachelor-foundation'
      ? `LEVEL RULE: Recommend Bachelor's or Foundation / Pathway degree programs.`
      : filters.studyLevel === 'master'
        ? `LEVEL RULE: Recommend Master's (M.Sc., M.Eng., M.A., MBA, or Conversion Master's) programs.`
        : `LEVEL RULE: Auto-detect logical next level (High School -> Bachelor's; Bachelor's -> Master's).`;

  const cleanExclude = excludePairs.slice(0, 260);
  const volumeInstruction =
    batchMode === 'batch-1'
      ? `VOLUME & DENSITY TARGET (BATCH 1 — TOP HIGHEST-ELIGIBILITY OPTIONS):
- Return **8 to 10 distinct eligible degree programs** spread across ALL selected countries (${targetCountries.join(', ')}), prioritizing the highest-probability matches first.
- Under EACH program, return **6 to 8 real, distinct matching universities** strictly inside the selected countries (sorted strictly highest to lowest universityMatchScore).`
      : `VOLUME & DENSITY TARGET (${batchMode === 'batch-2' ? 'BATCH 2 — ADDITIONAL DISTINCT OPTIONS' : 'LOAD MORE — EXPANDED OPTIONS'}):
- Return **8 to 10 ADDITIONAL distinct eligible degree programs** (adjacent specializations, interdisciplinary tracks, or additional strong destinations) across ${targetCountries.join(', ')}.
- Under EACH program, return **6 to 8 NEW matching universities** NOT already listed below.
- DO NOT REPEAT any of these already-shown program/university pairs:
${cleanExclude.map((p) => `  - ${p}`).join('\n')}`;

  const prompt = `You are a Senior International Admissions Strategist for Zynome Scholar.
Generate realistic, accurate degree program and university recommendations using the compact Stage 1 Applicant Profile JSON below.

CURRENT YEAR: ${currentYear}
TARGET COUNTRIES (STRICT — ONLY RECOMMEND UNIVERSITIES IN THESE COUNTRIES): ${targetCountries.join(', ')}
${levelRule}
${englishRule}
${institutionRule}

STAGE 1 COMPACT APPLICANT PROFILE JSON:
${JSON.stringify(compactProfile)}

${volumeInstruction}

CONCISE HIGH-DENSITY OUTPUT RULES:
1. Populate \`detectedProfile\` cleanly from the applicant profile. If the applicant's degree is ongoing/incomplete (e.g., 6 or 7 semesters completed out of 8), preserve \`degreeCompletionStatus\` (e.g. "In Progress (6 Semesters Completed)") and match upcoming Master's / Bachelor's intakes that accept provisional / final-year applications.
2. Realistic Admissions Filtering: If grades are modest or there is an unexplained multi-year gap, elevate realistic high-acceptance universities, conversion degrees, and pathway programs.
3. For each program provide:
   - \`programTitle\`: Distinct degree cluster title
   - \`eligibilityScore\`: Integer 50–99 (sorted strictly descending)
   - \`degreeLevel\`: Short tag (e.g., "Master's (Direct)")
   - \`whyYouQualify\`: EXACTLY 2 crisp evidence-backed bullets (max 135 chars each)
   - \`universities\`: 6 to 8 concise real university objects strictly inside the selected target countries:
     - \`universityName\`, \`programTitle\`, \`country\`, \`institutionType\` ("Public" or "Private"), \`englishOrMoi\` (max 24 chars), \`cutoffAndTuition\` (max 34 chars), \`intake\` (max 18 chars), \`universityMatchScore\` (50–99), \`minGradeCutoff\`, \`admissionType\` ("nc-free" | "nc-restricted" | "auto").

Return strictly valid compact JSON matching { "detectedProfile": { "studentName", "degreeAndMarks", "graduationYear", "studyGapSummary", "degreeCompletionStatus", "keyStrengths": [], "workExperienceSummary", "recommendedLevel", "estimatedGermanGrade", "totalEctsEstimate" }, "recommendations": [ { "programTitle", "eligibilityScore", "degreeLevel", "whyYouQualify": [], "studyGapOrMoiNote", "universities": [ { "universityName", "programTitle", "country", "institutionType", "englishOrMoi", "cutoffAndTuition", "intake", "universityMatchScore", "minGradeCutoff", "admissionType" } ] } ] } without markdown fences.`;

  const { result: response, modelUsed } = await executeWithKeyRotationAndModelCascade({
    keys,
    tiers: DEFAULT_CASCADE_TIERS,
    onRetryDelay: ({ delayMs }) => {
      onStatus?.(`High demand — auto-resuming in ${Math.max(1, Math.ceil(delayMs / 1000))}s...`);
    },
    runAttempt: ({ apiKey, model }) =>
      new GoogleGenAI({ apiKey }).models.generateContent({
        model,
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        config: buildSafeClientModelConfig(model, {
          responseMimeType: 'application/json',
          temperature: batchMode === 'batch-1' ? 0.25 : 0.35,
          maxOutputTokens: 16384,
        }),
      }),
  });

  const parsed = safeParseLlmJson<Record<string, unknown>>(response.text ?? '{}');
  const rawProfile = (parsed.detectedProfile as Record<string, unknown>) || {};
  const rawRecs = Array.isArray(parsed.recommendations) ? parsed.recommendations : [];
  const excludedSet = new Set(cleanExclude.map((p) => p.toLowerCase()));
  const batchStamp = Date.now().toString(36);

  const recommendations: CourseFinderProgramRecommendation[] = rawRecs
    .map((rec: Record<string, unknown>, pIdx: number) => {
      const progTitle = String(rec.programTitle || `Recommended Program ${pIdx + 1}`).trim();
      const progScore = Math.max(
        50,
        Math.min(99, Math.round(Number(rec.eligibilityScore ?? rec.matchPercent) || 78)),
      );
      const rawUnis = Array.isArray(rec.universities) ? rec.universities : [];

      let unis = rawUnis
        .map((u: Record<string, unknown>, uIdx: number) => {
          const uniName = String(u.universityName || '').trim();
          if (!uniName) return null;
          const specificTitle = String(u.programTitle || progTitle).trim();
          const pairKey = `${specificTitle.toLowerCase()} || ${uniName.toLowerCase()}`;
          const clusterPairKey = `${progTitle.toLowerCase()} || ${uniName.toLowerCase()}`;
          if (excludedSet.has(pairKey) || excludedSet.has(clusterPairKey)) return null;

          const rawType = String(u.institutionType || '').toLowerCase();
          const rawAdm = String(u.admissionType || '').toLowerCase();
          const englishOrMoi = sanitizeConciseTagClient(
            u.englishOrMoi ?? u.englishAndCutoff,
            32,
            'Check Portal',
          );
          const cutoffAndTuition = sanitizeConciseTagClient(
            u.cutoffAndTuition ?? u.tuitionAndIntakes,
            44,
            'Check Portal',
          );
          const intake = sanitizeConciseTagClient(u.intake, 22, 'Sep / Oct');
          const uniScore = Math.max(
            45,
            Math.min(99, Math.round(Number(u.universityMatchScore) || progScore)),
          );
          const moiFlag =
            Boolean(u.moiAccepted) ||
            /\b(moi|without\s+ielts|no\s+ielts|waiver)\b/i.test(englishOrMoi);
          const extractedCutoff =
            String(u.minGradeCutoff || '').trim() ||
            (cutoffAndTuition.match(/(?:Cutoff|Min)\s+([0-9.:/%A-Za-z-]+)/i)?.[1] ?? '');

          return {
            id: `cf-u-${batchStamp}-${pIdx + 1}-${uIdx + 1}`,
            universityName: uniName,
            programTitle: specificTitle,
            country: String(u.country || targetCountries[0]).trim(),
            institutionType: rawType.includes('priv') ? ('Private' as const) : ('Public' as const),
            englishOrMoi,
            cutoffAndTuition,
            intake,
            universityMatchScore: uniScore,
            englishAndCutoff: `${englishOrMoi}${extractedCutoff ? ` · ${extractedCutoff}` : ''}`,
            moiAccepted: moiFlag,
            tuitionAndIntakes: `${cutoffAndTuition} · ${intake}`,
            minGradeCutoff: extractedCutoff,
            admissionType:
              rawAdm === 'nc-free' || rawAdm === 'nc-restricted'
                ? (rawAdm as 'nc-free' | 'nc-restricted')
                : ('auto' as const),
          };
        })
        .filter((item): item is NonNullable<typeof item> => item !== null)
        .sort((a, b) => b.universityMatchScore - a.universityMatchScore);

      if (filters.englishRequirement === 'moi-only') {
        unis = unis.filter((u) => u.moiAccepted);
      }
      if (filters.institutionType === 'public-low-tuition') {
        const pub = unis.filter((u) => u.institutionType === 'Public');
        if (pub.length > 0) unis = pub;
      } else if (filters.institutionType === 'private-fast-track') {
        const priv = unis.filter((u) => u.institutionType === 'Private');
        if (priv.length > 0) unis = priv;
      }

      return {
        id: `cf-p-${batchStamp}-${pIdx + 1}`,
        rank: pIdx + 1,
        programTitle: progTitle,
        matchPercent: progScore,
        degreeLevel: String(rec.degreeLevel || "Master's").trim(),
        whyYouQualify: Array.isArray(rec.whyYouQualify)
          ? rec.whyYouQualify.map(String).filter(Boolean).slice(0, 2)
          : [],
        studyGapOrMoiNote: rec.studyGapOrMoiNote ? String(rec.studyGapOrMoiNote).trim() : '',
        universities: unis.slice(0, 10),
      };
    })
    .filter((r) => r.universities.length > 0)
    .sort((a, b) => b.matchPercent - a.matchPercent)
    .map((r, idx) => ({ ...r, rank: idx + 1 }));

  const fallbackDegreeAndMarks = [
    compactProfile.degreeTitle,
    compactProfile.cgpaOrPercentage
      ? `${compactProfile.cgpaOrPercentage}${compactProfile.gradingScale ? ` (${compactProfile.gradingScale})` : ''}`
      : '',
  ]
    .filter(Boolean)
    .join(' · ');

  const fallbackStrengths = [
    ...(compactProfile.topSubjectsWithCredits || []),
    ...(compactProfile.technicalSkills || []),
  ].slice(0, 6);

  return {
    generatedAt: new Date().toISOString(),
    fromCache: false,
    modelUsed,
    filtersApplied: filters,
    compactProfile,
    detectedProfile: {
      studentName: String(
        rawProfile.studentName ||
          compactProfile.studentName ||
          existingProfile?.studentName ||
          'Applicant',
      ),
      degreeAndMarks: String(
        rawProfile.degreeAndMarks ||
          fallbackDegreeAndMarks ||
          existingProfile?.degreeAndMarks ||
          'Academic Qualification Detected',
      ),
      graduationYear: String(
        rawProfile.graduationYear ||
          compactProfile.graduationYear ||
          existingProfile?.graduationYear ||
          'Not specified',
      ),
      studyGapSummary: String(
        rawProfile.studyGapSummary ||
          compactProfile.studyGapYears ||
          existingProfile?.studyGapSummary ||
          'Minimal / Verified',
      ),
      degreeCompletionStatus: rawProfile.degreeCompletionStatus
        ? String(rawProfile.degreeCompletionStatus).trim()
        : compactProfile.degreeCompletionStatus || existingProfile?.degreeCompletionStatus,
      keyStrengths:
        Array.isArray(rawProfile.keyStrengths) && rawProfile.keyStrengths.length > 0
          ? rawProfile.keyStrengths.map(String).filter(Boolean).slice(0, 6)
          : fallbackStrengths.length > 0
            ? fallbackStrengths
            : existingProfile?.keyStrengths || [],
      workExperienceSummary: String(
        rawProfile.workExperienceSummary ||
          (compactProfile.workExperienceRoles || []).join('; ') ||
          existingProfile?.workExperienceSummary ||
          'Extracted from uploaded documents',
      ),
      recommendedLevel: String(
        rawProfile.recommendedLevel ||
          compactProfile.recommendedLevel ||
          existingProfile?.recommendedLevel ||
          "Master's",
      ),
      intakeMode: compactProfile.intakeMode,
      estimatedGermanGrade: rawProfile.estimatedGermanGrade
        ? String(rawProfile.estimatedGermanGrade)
        : compactProfile.estimatedGermanGrade,
      totalEctsEstimate:
        Number(rawProfile.totalEctsEstimate) || compactProfile.totalEctsEstimate,
    },
    recommendations,
  };
}

/**
 * Unified Stage 1 caller for Course Finder:
 * - Supports multi-file Semester DMCs (`transcriptFiles[]`) or legacy single `transcriptFile`.
 * - Uses direct client-side `@google/genai` SDK when browser keys are configured (zero `/api` proxy).
 * - Falls back cleanly to `/api/course-finder/extract-profile` with automatic 3.5s × 3 retry
 *   on sandbox `"Starting Server..."` HTML responses when using server-side `Settings > Secrets`.
 */
export async function executeCourseFinderStage1(params: {
  transcriptFiles?: CourseFinderUploadedFile[];
  transcriptFile?: CourseFinderUploadedFile | null;
  cvFile: CourseFinderUploadedFile | null;
  savedEvaluationSummary: SavedEvalSummaryLike | null;
  onStatus?: (msg: string) => void;
}): Promise<{
  compactProfile: CompactApplicantProfile;
  modelUsed?: string;
  partialWarning?: string;
}> {
  const normalizedTranscripts: CourseFinderUploadedFile[] =
    Array.isArray(params.transcriptFiles) && params.transcriptFiles.length > 0
      ? params.transcriptFiles
      : params.transcriptFile
        ? [params.transcriptFile]
        : [];

  const clientKeys = resolveClientSideGeminiKeys();
  const needsServerDocx =
    normalizedTranscripts.some((f) => isRawDocxNeedingServerExtraction(f)) ||
    isRawDocxNeedingServerExtraction(params.cvFile);

  if (clientKeys.length > 0 && !needsServerDocx) {
    return extractCompactProfileDirectClient({
      keys: clientKeys,
      transcriptFiles: normalizedTranscripts,
      cvFile: params.cvFile,
      savedEvaluationSummary: params.savedEvaluationSummary,
      onStatus: params.onStatus,
    });
  }

  const { data } = await fetchJsonWithWakeupRetry<{
    compactProfile?: CompactApplicantProfile;
    modelUsed?: string;
    partialWarning?: string;
    error?: string;
  }>(
    '/api/course-finder/extract-profile',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...getBackupGeminiKeysHeader(),
      },
      body: JSON.stringify({
        transcriptFiles: normalizedTranscripts,
        transcriptFile: normalizedTranscripts[0] ?? null,
        cvFile: params.cvFile,
        savedEvaluationSummary: params.savedEvaluationSummary,
      }),
    },
    {
      onWakeupRetry: (attempt, max) => {
        params.onStatus?.(
          `Preview server waking up — automatically retrying Stage 1 (${attempt}/${max})...`,
        );
      },
      onAutoResume: ({ message }) => {
        params.onStatus?.(message);
      },
    },
  );

  if (!data?.compactProfile) {
    throw new Error(data?.error || 'Stage 1 returned an empty applicant profile payload.');
  }

  return {
    compactProfile: data.compactProfile,
    modelUsed: data.modelUsed,
    partialWarning: data.partialWarning,
  };
}

/**
 * Unified Stage 2 caller for Course Finder (Batch 1, Batch 2, Load More):
 * - Uses direct client-side `@google/genai` SDK when browser keys are configured (zero `/api` proxy).
 * - Falls back cleanly to `/api/course-finder/recommend` with automatic 3.5s × 3 wakeup retry
 *   and calm 6s -> 12s -> 18s auto-resume backoff on 429/503.
 */
export async function executeCourseFinderStage2(params: {
  compactProfile: CompactApplicantProfile;
  filters: CourseFinderFilters;
  batchMode: 'batch-1' | 'batch-2' | 'expand-more';
  excludePairs?: string[];
  existingProfile: CourseFinderDetectedProfile | null;
  savedEvalId?: string | null;
  onStatus?: (msg: string) => void;
}): Promise<CourseFinderResult> {
  const clientKeys = resolveClientSideGeminiKeys();
  if (clientKeys.length > 0) {
    return recommendCoursesDirectClient({
      keys: clientKeys,
      compactProfile: params.compactProfile,
      filters: params.filters,
      batchMode: params.batchMode,
      excludePairs: params.excludePairs ?? [],
      existingProfile: params.existingProfile,
      onStatus: params.onStatus,
    });
  }

  const { data } = await fetchJsonWithWakeupRetry<{
    result?: CourseFinderResult;
    error?: string;
  }>(
    '/api/course-finder/recommend',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...getBackupGeminiKeysHeader(),
      },
      body: JSON.stringify({
        compactProfile: params.compactProfile,
        filters: params.filters,
        batchMode: params.batchMode,
        expandMore: params.batchMode === 'expand-more',
        excludePairs: params.excludePairs ?? [],
        existingProfile: params.existingProfile,
        savedEvaluationSummary: params.savedEvalId ? { id: params.savedEvalId } : null,
      }),
    },
    {
      onWakeupRetry: (attempt, max) => {
        params.onStatus?.(
          `Preview server waking up — automatically retrying course matching (${attempt}/${max})...`,
        );
      },
      onAutoResume: ({ message }) => {
        params.onStatus?.(message);
      },
    },
  );

  if (!data?.result) {
    throw new Error(data?.error || 'Course matching returned an empty result payload.');
  }

  return data.result;
}
