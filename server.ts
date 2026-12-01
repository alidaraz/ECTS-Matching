import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { fileURLToPath } from 'url';
import { GoogleGenAI, Type } from '@google/genai';
import { JURISDICTIONS } from './src/data/jurisdictions.ts';
import { parseGeminiError } from './src/utils/geminiErrors.ts';
import { safeParseLlmJson } from './src/utils/jsonParse.ts';
import {
  CascadeExhaustedError,
  DEFAULT_CASCADE_TIERS,
  MULTIMODAL_CASCADE_TIERS,
  OCR_STAGE1_CASCADE_TIERS,
  executeWithKeyRotationAndModelCascade,
  fetchCleanMarkdownViaJina,
  resolveKeyPool,
} from './src/utils/geminiCascade.ts';
import {
  MAX_TRANSCRIPT_PAGES_PER_BATCH,
  STAGE1_CHUNK_PACING_MS,
  buildCompactProfileFromSavedEvalSummary,
  buildGeminiDocumentParts,
  buildTranscriptExtractionBatches,
  formatTransparentExtractionError,
  mergeCvAndTranscriptProfiles,
  mergeEvaluationChunkResults,
  mergeTranscriptChunkExtractions,
  normalizePartialExtractedProfile,
  normalizeTranscriptFileList,
  type ExtractionFailureDetail,
  type PartialExtractedProfile,
  type UploadedDocLike,
} from './src/utils/profileExtractionHelpers.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);

function createGeminiClient(apiKey: string): GoogleGenAI {
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

/**
 * Strips deprecated sampling parameters (temperature, topP, topK, candidateCount)
 * when cascading onto Gemini 4 models so fallback tiers never fail with HTTP 400.
 */
function buildSafeModelConfig<T extends Record<string, unknown>>(model: string, config: T): T {
  if (!model.startsWith('gemini-4-')) return config;
  const cleaned = { ...config };
  delete cleaned.temperature;
  delete cleaned.topP;
  delete cleaned.topK;
  delete cleaned.candidateCount;
  return cleaned;
}

function getRequestKeyPool(req: express.Request): string[] {
  return resolveKeyPool(
    req.header('X-Zynome-Backup-Keys'),
    process.env.GEMINI_API_KEY,
    process.env.GEMINI_API_KEYS,
  );
}

function formatErrorResponse(err: unknown): {
  statusCode: number;
  body: { error: string; code: string; rateLimited?: boolean };
} {
  if (err instanceof CascadeExhaustedError) {
    return {
      statusCode: err.statusCode,
      body: {
        error: err.message,
        code: err.code,
        rateLimited: err.allRateLimited || err.statusCode === 429 || err.statusCode === 503,
      },
    };
  }
  const parsed = parseGeminiError(err);
  return {
    statusCode: parsed.statusCode,
    body: {
      error: parsed.userMessage,
      code: parsed.status,
      rateLimited: parsed.statusCode === 429 || parsed.statusCode === 503,
    },
  };
}

function formatCompactCourseList(courses: unknown): string {
  const list = Array.isArray(courses) ? courses : [];
  const compact = list.map((raw: Record<string, unknown>) => ({
    code: String(raw.code ?? raw.courseCode ?? '').trim(),
    title: String(raw.title ?? raw.courseTitle ?? '').trim(),
    ects: Number(Number(raw.ects ?? raw.convertedCredits ?? 0).toFixed(1)),
    group: String(raw.group ?? raw.subjectArea ?? '').trim(),
  }));
  return JSON.stringify(compact);
}

const app = express();
app.use(express.json({ limit: '50mb' }));

app.get('/api/health', (_req, res) => {
  res.json({ ok: true });
});

app.post('/api/verify-institution', async (req, res) => {
  try {
    const { institutionName, institutionCountry, targetCountry, credentialLevel } =
      req.body ?? {};
    if (!institutionName) {
      return res.status(400).json({ error: 'institutionName is required.' });
    }

    const keys = getRequestKeyPool(req);
    const prompt = `Verify the official academic accreditation and international recognition status of "${institutionName}"${
      institutionCountry ? ` in ${institutionCountry}` : ''
    } for evaluating a "${credentialLevel || 'Bachelor'}" credential toward "${
      targetCountry || 'Germany'
    }".
Check IAU World Higher Education Database (WHED), KMK Anabin (H+/H-/H+/- status if relevant), national Ministry of Higher Education / HEC / CHEA recognition, and applicable qualification frameworks (EQF/NQF/US equivalency).
Provide a concise 3-4 sentence authoritative summary of recognition status and framework mapping.`;

    const { result: response, modelUsed } = await executeWithKeyRotationAndModelCascade({
      keys,
      tiers: DEFAULT_CASCADE_TIERS,
      runAttempt: ({ apiKey, model }) =>
        createGeminiClient(apiKey).models.generateContent({
          model,
          contents: prompt,
        }),
    });

    res.json({
      summary: (response.text ?? '').trim(),
      sources: [],
      modelUsed,
    });
  } catch (err: unknown) {
    const { statusCode, body } = formatErrorResponse(err);
    if (statusCode >= 500) {
      console.error(`verify-institution failed (${statusCode}): ${body.error}`);
    }
    res.status(statusCode).json(body);
  }
});

function normalizeDetectionSource(
  raw: unknown,
): 'Extracted from URL/Criteria' | 'AI-Estimated (Verify on Portal)' {
  const text = String(raw || '').toLowerCase();
  if (text.includes('extract') || text.includes('url')) {
    return 'Extracted from URL/Criteria';
  }
  return 'AI-Estimated (Verify on Portal)';
}

function isValidHttpUrl(candidate: string): boolean {
  try {
    const parsed = new URL(candidate);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function resolveCountryName(
  rawCountry: unknown,
  fallbackCountry: string,
  validMap: Map<string, string>,
): string {
  const raw = String(rawCountry || '').trim();
  if (raw) {
    const exact = validMap.get(raw.toLowerCase());
    if (exact) return exact;
    if (raw.toLowerCase() === 'uk' || raw.toLowerCase().includes('united kingdom')) {
      return 'United Kingdom';
    }
    if (raw.toLowerCase() === 'usa' || raw.toLowerCase().includes('united states')) {
      return 'United States';
    }
  }
  return validMap.get(fallbackCountry.toLowerCase()) || 'Germany';
}

function isPortalPlaceholderServer(raw: string): boolean {
  const clean = raw.trim();
  if (!clean) return true;
  return /^(?:check\s*(?:official\s*)?portal|verify(?:\s+on)?\s*(?:official\s*)?portal|see\s*(?:official\s*)?portal|tbd|tba|n\/a|none|unknown|varies)$/i.test(
    clean,
  );
}

function sanitizeConciseTagServer(raw: unknown, maxLen = 45, fallback = ''): string {
  const text = String(raw || '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/(?:\.{2,}|…)+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[\s,;:\-–—·/|(\[]+$/g, '')
    .trim();
  if (!text || isPortalPlaceholderServer(text)) return fallback;
  if (text.length <= maxLen) return text;

  const firstClause = text.split(/(?<=[.!?])\s+/)[0]?.trim() || text;
  if (firstClause.length <= maxLen) {
    return firstClause.replace(/[\s,;:\-–—·/|(\[]+$/g, '').trim();
  }

  const clauses = text
    .split(/\s*(?:·|;|\||—)\s*/)
    .map((c) => c.trim())
    .filter(Boolean);
  if (clauses.length > 1 && clauses[0].length <= maxLen) {
    let acc = clauses[0];
    for (let i = 1; i < clauses.length; i += 1) {
      const next = `${acc} · ${clauses[i]}`;
      if (next.length <= maxLen) {
        acc = next;
      } else {
        break;
      }
    }
    return acc.replace(/[\s,;:\-–—·/|(\[]+$/g, '').trim();
  }

  const words = text.split(' ');
  let built = '';
  for (const word of words) {
    const next = built ? `${built} ${word}` : word;
    if (next.length > maxLen) break;
    built = next;
  }

  let cleaned = (built || words[0])
    .replace(/\s+(?:and|or|for|of|with|in|to|at|via|by|from|the|a|an|on|per|before|until)$/i, '')
    .replace(/[\s,;:\-–—·/|(\[]+$/g, '')
    .trim();
  const openParens = (cleaned.match(/\(/g) || []).length;
  const closeParens = (cleaned.match(/\)/g) || []).length;
  if (openParens > closeParens) {
    cleaned = cleaned.replace(/\s*\([^)]*$/, '').trim();
  }
  return cleaned || fallback;
}

function sanitizeLanguageTagServer(raw: unknown): string {
  const text = String(raw || '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/(?:\.{2,}|…)+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text || isPortalPlaceholderServer(text)) return 'Check Official Portal';
  if (text.length <= 45) return sanitizeConciseTagServer(text, 45, 'Check Official Portal');
  const tokens: string[] = [];
  const ielts = text.match(/ielts\s*(?:academic)?\s*[:\-]?\s*(\d(?:\.\d)?)/i);
  const toefl = text.match(/toefl\s*(?:ibt)?\s*[:\-]?\s*(\d{2,3})/i);
  const cefr = text.match(/\b(A1|A2|B1|B2|C1|C2)\b/i);
  const noGerman = /no\s+german|german\s+(?:not\s+required|optional)/i.test(text);
  if (ielts) tokens.push(`IELTS ${ielts[1]}`);
  if (toefl && tokens.length < 2) tokens.push(`TOEFL ${toefl[1]}`);
  if (cefr && tokens.length < 2) tokens.push(`CEFR ${cefr[1].toUpperCase()}`);
  if (tokens.length > 0) {
    const joined = `${tokens.join(' / ')}${noGerman ? ' (No German)' : ''}`;
    return sanitizeConciseTagServer(joined, 45, 'Check Official Portal');
  }
  return sanitizeConciseTagServer(text, 45, 'Check Official Portal');
}

const SINGLE_ELIGIBILITY_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    universityName: { type: Type.STRING },
    programTitle: { type: Type.STRING },
    targetProgramName: { type: Type.STRING },
    targetCountry: { type: Type.STRING },
    languageRequirement: {
      type: Type.STRING,
      description: 'STRICT concise tag max 40 chars, e.g. "IELTS 6.5 / CEFR B2" or "IELTS 5.5 / B2 (No German)". No sentences.',
    },
    moiMentioned: { type: Type.BOOLEAN },
    intakeLabel: { type: Type.STRING, description: 'Short intake label max 24 chars, or empty string if unknown' },
    applicationOpens: {
      type: Type.STRING,
      description: 'Short date max 16 chars (e.g. "15 May") or "" if unavailable. NEVER output "Check Portal".',
    },
    applicationDeadline: {
      type: Type.STRING,
      description: 'STRICT concise deadline tag max 40 chars, e.g. "15 Jul (Win) · 15 Jan (Sum)" or "Check Official Portal".',
    },
    submissionPortal: { type: Type.STRING, description: 'Short portal name max 28 chars, e.g. "Via Uni-Assist" or "Direct Portal"' },
    tuitionSummary: { type: Type.STRING, description: 'Short tuition tag max 35 chars, e.g. "€0 Tuition · ~€315/sem"' },
    admissionType: {
      type: Type.STRING,
      description: 'nc-free or nc-restricted',
    },
    admissionTypeSource: {
      type: Type.STRING,
      description: 'Extracted from URL/Criteria or AI-Estimated (Verify on Portal)',
    },
    minGradeCutoff: {
      type: Type.STRING,
      description: 'Minimum local grade cutoff formatted for the target country scale',
    },
    cutoffSource: {
      type: Type.STRING,
      description: 'Extracted from URL/Criteria or AI-Estimated (Verify on Portal)',
    },
    requirements: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          subjectName: { type: Type.STRING },
          requiredEcts: { type: Type.NUMBER },
          keywords: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
          matchedCourseCodes: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
        },
        required: ['subjectName', 'requiredEcts', 'keywords', 'matchedCourseCodes'],
      },
    },
  },
  required: [
    'universityName',
    'programTitle',
    'targetProgramName',
    'targetCountry',
    'languageRequirement',
    'moiMentioned',
    'intakeLabel',
    'applicationOpens',
    'applicationDeadline',
    'submissionPortal',
    'tuitionSummary',
    'admissionType',
    'admissionTypeSource',
    'minGradeCutoff',
    'cutoffSource',
    'requirements',
  ],
};

app.post('/api/eligibility-audit', async (req, res) => {
  try {
    const { programUrl, targetProgramName, targetCountry, criteriaText, courses } = req.body ?? {};
    const cleanUrl = typeof programUrl === 'string' ? programUrl.trim() : '';
    const cleanCriteria = typeof criteriaText === 'string' ? criteriaText.trim() : '';

    if (cleanUrl && !isValidHttpUrl(cleanUrl)) {
      return res.status(400).json({
        error: 'Please enter a valid http:// or https:// Official Program / Admission Page URL.',
      });
    }

    if (!cleanUrl && !cleanCriteria) {
      return res.status(400).json({
        error:
          'Please enter an Official Program / Admission Page URL or paste admission criteria text before extracting.',
      });
    }

    const fallbackCountry = String(targetCountry || 'Germany').trim() || 'Germany';
    const validJurisdictionByLower = new Map<string, string>(
      JURISDICTIONS.map((j) => [j.name.toLowerCase(), j.name]),
    );
    const courseList = Array.isArray(courses) ? courses : [];
    const compactCoursesJson = formatCompactCourseList(courseList);

    // Zero-Grounding-Quota URL Fetch via Jina Reader (8-second AbortController timeout)
    let fetchedPageMarkdown = '';
    if (cleanUrl) {
      const jina = await fetchCleanMarkdownViaJina(cleanUrl, 8000, 14000);
      if (jina.ok) {
        fetchedPageMarkdown = jina.markdown;
      }
    }

    const buildPrompt = (mode: 'full' | 'lightweight') => `You are a European and international university admissions credential evaluator.

${cleanUrl ? `Official Program / Admission Page URL: ${cleanUrl}\n` : ''}User-Provided Program Label (may be blank): ${String(targetProgramName || '(Auto-detect from URL/Criteria)')}
Current Target Country Selection: ${fallbackCountry}

${
  mode === 'full' && fetchedPageMarkdown
    ? `Fetched Program Webpage Markdown Excerpt:\n"""\n${fetchedPageMarkdown}\n"""\n`
    : ''
}${
  cleanCriteria
    ? `Additional / Backup Admission Criteria Text:\n"""\n${cleanCriteria}\n"""`
    : 'Additional / Backup Admission Criteria Text: (None provided — use the webpage excerpt, URL path keywords, and academic admissions knowledge)'
}

Student Unique Passed Courses JSON ([{code,title,ects,group}]):
${compactCoursesJson}

Instructions:
1. Extract strictly concise, standardized institutional metadata (NO multi-sentence paragraphs):
   - universityName (official institution name, e.g., "University of Bonn")
   - programTitle (official degree & program title, e.g., "M.Sc. Computer Science")
   - targetCountry (exact English country name matching EHEA / USA / Saudi Arabia, e.g., "Germany", "Italy", "Netherlands", "United Kingdom", "France", "Austria", "Sweden", "Switzerland"; detect from URL/content or default to "${fallbackCountry}").
   - languageRequirement: STRICT concise tag (max 35–42 chars, NO sentences), e.g., "IELTS 6.5 / CEFR B2" or "IELTS 5.5 / B2 (No German)". If unavailable, output "Check Official Portal".
   - moiMentioned (boolean: true if Medium of Instruction exemption is mentioned).
   - intakeLabel: short label (e.g., "Winter 2026/27") or "" if unavailable.
   - applicationOpens: short date (e.g., "15 May") or "" if unavailable (NEVER write "Check Portal" here).
   - applicationDeadline: STRICT concise deadline summary (max 35–42 chars), e.g., "15 Jul (Win) · 15 Jan (Sum)" or "31 May (Win) · 15 Dec (Sum)". If dates are unavailable, output "Check Official Portal" once.
   - submissionPortal (e.g., "Via Uni-Assist", "Direct Portal", "Studielink", "UCAS").
   - tuitionSummary (concise tag max 35 chars, e.g., "€0 Tuition · ~€315/sem" or "Check Official Portal").
2. Determine admissionType ("nc-free" or "nc-restricted") and admissionTypeSource ("Extracted from URL/Criteria" if stated in page/text, else "AI-Estimated (Verify on Portal)").
3. Determine minGradeCutoff in targetCountry's local scale (e.g. "2.50" DE/AT, "2:1" UK, "24/30" IT, "7.5/10" NL, "12.0/20" FR, "3.00" US/SA) and cutoffSource ("Extracted from URL/Criteria" or "AI-Estimated (Verify on Portal)").
4. Extract subject-specific ECTS prerequisites in requirements (convert 1 US credit = 2 ECTS, 2 UK CATS = 1 ECTS). If no exact breakdown is listed, create 1–3 realistic core discipline buckets (e.g., 60 ECTS core / 18 ECTS quantitative).
5. For each bucket, provide 4-8 concise keywords/CIP prefixes and put matching course codes from the Student Courses JSON into matchedCourseCodes. NEVER duplicate a course code across buckets and NEVER invent codes.`;

    const keys = getRequestKeyPool(req);
    const { result: response, modelUsed } = await executeWithKeyRotationAndModelCascade({
      keys,
      tiers: DEFAULT_CASCADE_TIERS,
      runAttempt: ({ apiKey, model, mode }) =>
        createGeminiClient(apiKey).models.generateContent({
          model,
          contents: buildPrompt(mode),
          config: {
            systemInstruction:
              'You are an exact academic prerequisite parser, admissions deadline & IELTS extractor, and course mapper. Return strict JSON matching the schema with ultra-concise tags (max 42 chars for languageRequirement and applicationDeadline) and never duplicate course codes across buckets.',
            responseMimeType: 'application/json',
            responseSchema: SINGLE_ELIGIBILITY_SCHEMA,
          },
        }),
    });

    const parsed = safeParseLlmJson<Record<string, unknown>>(response.text ?? '{}');
    const rawReqs = Array.isArray(parsed.requirements) ? parsed.requirements : [];

    const assignedTokens = new Set<string>();
    const normalizedRequirements = rawReqs.map(
      (reqItem: Record<string, unknown>, index: number) => {
        const rawCodes = Array.isArray(reqItem.matchedCourseCodes)
          ? reqItem.matchedCourseCodes
          : Array.isArray(reqItem.matchedCourseIds)
          ? reqItem.matchedCourseIds
          : [];
        const uniqueCodes: string[] = [];
        for (const item of rawCodes) {
          const token = String(item || '').trim();
          const key = token.toLowerCase();
          if (token && !assignedTokens.has(key)) {
            assignedTokens.add(key);
            uniqueCodes.push(token);
          }
        }

        return {
          id: `req-${Date.now()}-${index + 1}`,
          subjectName: String(reqItem.subjectName || `Subject Area ${index + 1}`),
          requiredEcts: Math.max(0, Number(reqItem.requiredEcts) || 0),
          keywords: Array.isArray(reqItem.keywords)
            ? reqItem.keywords.map((k) => String(k)).filter(Boolean)
            : [],
          matchedCourseCodes: uniqueCodes,
          matchedCourseIds: uniqueCodes,
        };
      },
    );

    const detectedAdmissionType =
      String(parsed.admissionType || '').toLowerCase() === 'nc-restricted'
        ? 'nc-restricted'
        : 'nc-free';
    const detectedCutoff = String(parsed.minGradeCutoff || '').trim();
    const resolvedCountry = resolveCountryName(
      parsed.targetCountry,
      fallbackCountry,
      validJurisdictionByLower,
    );

    const universityName = String(parsed.universityName || '').trim();
    const programTitle = String(parsed.programTitle || '').trim();
    const fallbackCombined =
      [universityName, programTitle].filter(Boolean).join(' — ') ||
      String(parsed.targetProgramName || targetProgramName || '');

    const cleanOpens = sanitizeConciseTagServer(parsed.applicationOpens, 22, '');
    const cleanDeadline = sanitizeConciseTagServer(
      parsed.applicationDeadline,
      45,
      cleanOpens ? '' : 'Check Official Portal',
    );

    res.json({
      universityName,
      programTitle,
      targetProgramName: fallbackCombined,
      targetCountry: resolvedCountry,
      languageRequirement: sanitizeLanguageTagServer(parsed.languageRequirement),
      moiMentioned: Boolean(parsed.moiMentioned),
      intakeLabel: sanitizeConciseTagServer(parsed.intakeLabel, 24, ''),
      applicationOpens: cleanOpens,
      applicationDeadline: cleanDeadline,
      submissionPortal: sanitizeConciseTagServer(parsed.submissionPortal, 28, ''),
      tuitionSummary: sanitizeConciseTagServer(parsed.tuitionSummary, 38, ''),
      admissionType: detectedAdmissionType,
      admissionTypeSource: normalizeDetectionSource(parsed.admissionTypeSource),
      minGradeCutoff: detectedCutoff,
      cutoffSource: detectedCutoff
        ? normalizeDetectionSource(parsed.cutoffSource)
        : undefined,
      requirements: normalizedRequirements,
      modelUsed,
    });
  } catch (err: unknown) {
    const { statusCode, body } = formatErrorResponse(err);
    if (statusCode >= 500) {
      console.error(`eligibility-audit failed (${statusCode}): ${body.error}`);
    }
    res.status(statusCode).json(body);
  }
});

const BULK_ELIGIBILITY_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    universities: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          universityName: { type: Type.STRING },
          programTitle: { type: Type.STRING },
          programUrl: { type: Type.STRING },
          targetCountry: { type: Type.STRING },
          languageRequirement: {
            type: Type.STRING,
            description: 'STRICT concise tag max 40 chars, e.g. "IELTS 6.5 / CEFR B2"',
          },
          moiMentioned: { type: Type.BOOLEAN },
          intakeLabel: { type: Type.STRING },
          applicationOpens: { type: Type.STRING, description: 'Short date or "" if unknown' },
          applicationDeadline: {
            type: Type.STRING,
            description: 'STRICT concise deadline tag max 40 chars, e.g. "15 Jul (Win) · 15 Jan (Sum)" or "Check Official Portal"',
          },
          submissionPortal: { type: Type.STRING },
          tuitionSummary: { type: Type.STRING },
          admissionType: {
            type: Type.STRING,
            description: 'nc-free or nc-restricted',
          },
          admissionTypeSource: {
            type: Type.STRING,
            description: 'Extracted from URL/Criteria or AI-Estimated (Verify on Portal)',
          },
          minGradeCutoff: { type: Type.STRING },
          cutoffSource: {
            type: Type.STRING,
            description: 'Extracted from URL/Criteria or AI-Estimated (Verify on Portal)',
          },
          rawCriteriaText: { type: Type.STRING },
          requirements: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                subjectName: { type: Type.STRING },
                requiredEcts: { type: Type.NUMBER },
                keywords: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                },
                matchedCourseCodes: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                },
              },
              required: ['subjectName', 'requiredEcts', 'keywords', 'matchedCourseCodes'],
            },
          },
        },
        required: [
          'universityName',
          'programTitle',
          'targetCountry',
          'languageRequirement',
          'moiMentioned',
          'intakeLabel',
          'applicationOpens',
          'applicationDeadline',
          'submissionPortal',
          'tuitionSummary',
          'admissionType',
          'admissionTypeSource',
          'minGradeCutoff',
          'cutoffSource',
          'rawCriteriaText',
          'requirements',
        ],
      },
    },
  },
  required: ['universities'],
};

app.post('/api/eligibility-audit-bulk', async (req, res) => {
  try {
    const { bulkText, courses, defaultCountry } = req.body ?? {};
    const cleanBulk = typeof bulkText === 'string' ? bulkText.trim() : '';

    if (!cleanBulk) {
      return res.status(400).json({
        error:
          'Please paste official program URLs or admission requirements for 2–8 universities before running bulk extraction.',
      });
    }

    const fallbackCountry = String(defaultCountry || 'Germany');
    const validJurisdictionByLower = new Map<string, string>(
      JURISDICTIONS.map((j) => [j.name.toLowerCase(), j.name]),
    );
    const compactCoursesJson = formatCompactCourseList(courses);

    // Fetch clean markdown via Jina Reader for any embedded URLs (up to 8, 8s timeout each)
    const foundUrls = Array.from(
      new Set((cleanBulk.match(/https?:\/\/[^\s"'<>)]+/gi) ?? []).slice(0, 8)),
    );
    let fetchedUrlExcerpts = '';
    if (foundUrls.length > 0) {
      const results = await Promise.all(
        foundUrls.map(async (u) => ({
          url: u,
          res: await fetchCleanMarkdownViaJina(u, 8000, 4000),
        })),
      );
      fetchedUrlExcerpts = results
        .filter((r) => r.res.ok)
        .map((r) => `--- URL: ${r.url} ---\n${r.res.markdown}`)
        .join('\n\n');
    }

    const buildBulkPrompt = (mode: 'full' | 'lightweight') => `You are a European and international university admissions credential evaluator.

Bulk Target University URLs and/or Admission Requirements Text (contains 1 to 8 target universities/programs):
"""
${cleanBulk}
"""
${
  mode === 'full' && fetchedUrlExcerpts
    ? `\nFetched Webpage Markdown Excerpts:\n"""\n${fetchedUrlExcerpts}\n"""\n`
    : ''
}
Default Country if omitted for a university: ${fallbackCountry}

Student Unique Passed Courses JSON ([{code,title,ects,group}]):
${compactCoursesJson}

Instructions:
1. Split the pasted input into separate target university/program entries (up to 8 universities).
2. For each university entry extract strictly concise institutional tags (NO multi-sentence paragraphs):
   - universityName, programTitle, programUrl (if present, else ""), targetCountry (exact English name matching EHEA / USA / Saudi Arabia; default "${fallbackCountry}").
   - languageRequirement: STRICT concise tag max 35–42 chars (e.g., "IELTS 6.5 / CEFR B2" or "IELTS 5.5 / B2 (No German)"). Output "Check Official Portal" if unavailable.
   - moiMentioned (boolean), intakeLabel (short or ""), applicationOpens (short date or "" — NEVER write "Check Portal"), applicationDeadline (max 35–42 chars e.g. "15 Jul (Win) · 15 Jan (Sum)" or "Check Official Portal"), submissionPortal, tuitionSummary.
   - admissionType ("nc-restricted" or "nc-free") and admissionTypeSource ("Extracted from URL/Criteria" or "AI-Estimated (Verify on Portal)").
   - minGradeCutoff formatted in targetCountry's local scale and cutoffSource ("Extracted from URL/Criteria" or "AI-Estimated (Verify on Portal)").
   - rawCriteriaText (brief excerpt for that university).
   - requirements: subject-specific ECTS buckets (1 US credit = 2 ECTS, 2 UK CATS = 1 ECTS), 4-8 keywords/CIP prefixes, and matchedCourseCodes from the Student Courses JSON (NEVER duplicate a course code within the same university).`;

    const keys = getRequestKeyPool(req);
    const { result: response, modelUsed } = await executeWithKeyRotationAndModelCascade({
      keys,
      tiers: DEFAULT_CASCADE_TIERS,
      runAttempt: ({ apiKey, model, mode }) =>
        createGeminiClient(apiKey).models.generateContent({
          model,
          contents: buildBulkPrompt(mode),
          config: {
            systemInstruction:
              'You are an exact multi-university admissions prerequisite parser, IELTS/deadline extractor, cutoff detector, and course mapper. Return strict JSON matching the schema with ultra-concise tags (max 42 chars for languageRequirement and applicationDeadline).',
            responseMimeType: 'application/json',
            responseSchema: BULK_ELIGIBILITY_SCHEMA,
          },
        }),
    });

    const parsed = safeParseLlmJson<Record<string, unknown>>(response.text ?? '{}');
    const rawUnis = Array.isArray(parsed.universities) ? parsed.universities.slice(0, 8) : [];
    const ts = Date.now();

    const normalizedUniversities = rawUnis.map(
      (uni: Record<string, unknown>, uniIndex: number) => {
        const validatedCountry = resolveCountryName(
          uni.targetCountry,
          fallbackCountry,
          validJurisdictionByLower,
        );

        const assignedInUni = new Set<string>();
        const rawReqs = Array.isArray(uni.requirements) ? uni.requirements : [];

        const requirements = rawReqs.map(
          (reqItem: Record<string, unknown>, reqIndex: number) => {
            const rawCodes = Array.isArray(reqItem.matchedCourseCodes)
              ? reqItem.matchedCourseCodes
              : Array.isArray(reqItem.matchedCourseIds)
              ? reqItem.matchedCourseIds
              : [];
            const uniqueCodes: string[] = [];
            for (const item of rawCodes) {
              const token = String(item || '').trim();
              const key = token.toLowerCase();
              if (token && !assignedInUni.has(key)) {
                assignedInUni.add(key);
                uniqueCodes.push(token);
              }
            }

            return {
              id: `req-${ts}-${uniIndex + 1}-${reqIndex + 1}`,
              subjectName: String(reqItem.subjectName || `Subject Area ${reqIndex + 1}`),
              requiredEcts: Math.max(0, Number(reqItem.requiredEcts) || 0),
              keywords: Array.isArray(reqItem.keywords)
                ? reqItem.keywords.map((k) => String(k)).filter(Boolean)
                : [],
              matchedCourseCodes: uniqueCodes,
              matchedCourseIds: uniqueCodes,
            };
          },
        );

        const cutoff = String(uni.minGradeCutoff || '').trim();
        const extractedUrl = String(uni.programUrl || '').trim();
        const cleanOpens = sanitizeConciseTagServer(uni.applicationOpens, 22, '');
        const cleanDeadline = sanitizeConciseTagServer(
          uni.applicationDeadline,
          45,
          cleanOpens ? '' : 'Check Official Portal',
        );

        return {
          id: `uni-${ts}-${uniIndex + 1}`,
          universityName: String(uni.universityName || `Target University ${uniIndex + 1}`),
          programTitle: String(uni.programTitle || 'Target Graduate Program'),
          programUrl: isValidHttpUrl(extractedUrl) ? extractedUrl : '',
          targetCountry: validatedCountry,
          languageRequirement: sanitizeLanguageTagServer(uni.languageRequirement),
          moiMentioned: Boolean(uni.moiMentioned),
          intakeLabel: sanitizeConciseTagServer(uni.intakeLabel, 24, ''),
          applicationOpens: cleanOpens,
          applicationDeadline: cleanDeadline,
          submissionPortal: sanitizeConciseTagServer(uni.submissionPortal, 28, ''),
          tuitionSummary: sanitizeConciseTagServer(uni.tuitionSummary, 38, ''),
          admissionType:
            String(uni.admissionType || '').toLowerCase() === 'nc-restricted'
              ? 'nc-restricted'
              : 'nc-free',
          admissionTypeSource: normalizeDetectionSource(uni.admissionTypeSource),
          minGradeCutoff: cutoff,
          cutoffSource: cutoff ? normalizeDetectionSource(uni.cutoffSource) : undefined,
          rawCriteriaText: String(uni.rawCriteriaText || ''),
          matchOrigin: 'api',
          requirements,
        };
      },
    );

    res.json({ universities: normalizedUniversities, modelUsed });
  } catch (err: unknown) {
    const { statusCode, body } = formatErrorResponse(err);
    if (statusCode >= 500) {
      console.error(`eligibility-audit-bulk failed (${statusCode}): ${body.error}`);
    }
    res.status(statusCode).json(body);
  }
});

app.post('/api/evaluate', async (req, res) => {
  try {
    const { files, config } = req.body ?? {};

    if (!Array.isArray(files) || files.length === 0) {
      return res
        .status(400)
        .json({ error: 'At least one transcript or credential document must be uploaded.' });
    }

    const targetCountry = String(config?.targetCountry || 'Germany');
    const credentialLevel = String(config?.credentialLevel || 'bachelor-4');
    const durationYears = Number(config?.durationYears || 4);
    const serviceType = String(config?.serviceType || 'course-by-course');

    const keys = getRequestKeyPool(req);

    // Split uploaded transcripts / semester DMCs into quota-safe batches (max 3 visual pages per call;
    // text-first extracted PDFs are combined into compact text-only batches for ~90% token reduction).
    const extractionBatches = buildTranscriptExtractionBatches(files as UploadedDocLike[], {
      maxPagesPerBatch: MAX_TRANSCRIPT_PAGES_PER_BATCH,
      docxTextExtractor: extractPlainTextFromDocxBase64,
    });

    if (extractionBatches.length === 0) {
      return res
        .status(400)
        .json({ error: 'Uploaded transcript files contained no readable text or image data.' });
    }

    const isSecondary = credentialLevel === 'secondary';
    const isUsOrSaudi =
      targetCountry === 'United States' || targetCountry === 'Saudi Arabia';
    const targetCreditUnit = isUsOrSaudi ? 'US Semester Credits' : 'ECTS';

    const evaluationResponseSchema = {
      type: Type.OBJECT,
      properties: {
        studentName: { type: Type.STRING },
        studentId: { type: Type.STRING },
        institutionName: { type: Type.STRING },
        institutionCountry: { type: Type.STRING },
        institutionStatus: {
          type: Type.STRING,
          description: 'Recognized, Conditionally Recognized, or Unverified',
        },
        recognitionDetails: { type: Type.STRING },
        conferralDate: { type: Type.STRING },
        programTitle: { type: Type.STRING },
        officialReportedSummary: {
          type: Type.OBJECT,
          properties: {
            reportedCgpa: { type: Type.NUMBER, nullable: true },
            reportedMaxGpa: { type: Type.NUMBER, nullable: true },
            reportedAggregatePercentage: { type: Type.NUMBER, nullable: true },
            reportedMinPassingPercentage: { type: Type.NUMBER, nullable: true },
          },
        },
        qualificationFramework: {
          type: Type.OBJECT,
          properties: {
            eqfLevel: { type: Type.STRING },
            localDegreeTitle: { type: Type.STRING },
            nqfMapping: { type: Type.STRING },
            eheaCompliance: {
              type: Type.STRING,
              description: 'Compliant, Partial, or Review Required',
            },
            equivalencyStatement: { type: Type.STRING },
          },
          required: [
            'eqfLevel',
            'localDegreeTitle',
            'nqfMapping',
            'eheaCompliance',
            'equivalencyStatement',
          ],
        },
        gradingScaleSummary: {
          type: Type.OBJECT,
          properties: {
            sourceScaleName: { type: Type.STRING },
            sourceMaxGrade: { type: Type.NUMBER },
            sourceMinPassingGrade: { type: Type.NUMBER },
            targetScaleName: { type: Type.STRING },
            conversionFormulaUsed: { type: Type.STRING },
          },
          required: [
            'sourceScaleName',
            'sourceMaxGrade',
            'sourceMinPassingGrade',
            'targetScaleName',
            'conversionFormulaUsed',
          ],
        },
        evaluatorNotes: { type: Type.STRING },
        courses: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              courseCode: { type: Type.STRING },
              courseTitle: { type: Type.STRING },
              originalTitle: { type: Type.STRING },
              term: { type: Type.STRING },
              classificationSystem: {
                type: Type.STRING,
                description: 'CIP or SCED',
              },
              classificationCode: { type: Type.STRING },
              subjectArea: { type: Type.STRING },
              isCoreSubject: { type: Type.BOOLEAN },
              isRepeatedAttempt: { type: Type.BOOLEAN },
              originalCredits: { type: Type.NUMBER },
              convertedCredits: { type: Type.NUMBER },
              originalGrade: { type: Type.STRING },
              marksObtained: { type: Type.NUMBER, nullable: true },
              maxMarks: { type: Type.NUMBER, nullable: true },
              gradePoints4Scale: { type: Type.NUMBER },
              convertedLocalGrade: { type: Type.STRING },
            },
            required: [
              'courseCode',
              'courseTitle',
              'classificationSystem',
              'classificationCode',
              'subjectArea',
              'isCoreSubject',
              'originalCredits',
              'convertedCredits',
              'originalGrade',
              'gradePoints4Scale',
              'convertedLocalGrade',
            ],
          },
        },
      },
      required: [
        'studentName',
        'institutionName',
        'institutionCountry',
        'institutionStatus',
        'recognitionDetails',
        'conferralDate',
        'programTitle',
        'qualificationFramework',
        'gradingScaleSummary',
        'evaluatorNotes',
        'courses',
      ],
    };

    const baseExtractionPrompt = `You are a senior international academic credential evaluator (following Lisbon Recognition Convention, EHEA/Bologna, AACRAO EDGE, and KMK Anabin standards).

Perform a complete ${serviceType} evaluation of the attached academic credential document(s) for target jurisdiction: ${targetCountry}.
Configured Credential Level: ${credentialLevel}
Configured Standard Program Duration: ${durationYears} years
Target Credit Unit: ${targetCreditUnit}

Strict Instructions:
1. Extract studentName, studentId (if visible, else ""), institutionName, institutionCountry, conferralDate (or "In Progress (X Semesters Completed)" if uploaded DMCs cover fewer than the full program duration, e.g. 6 or 7 out of 8 semesters), and programTitle.
   - ONGOING / PARTIAL SEMESTER DMCs: Multiple individual Semester DMCs (e.g., Semesters 1–6 or 1–7 out of 8) may be uploaded. Extract ALL completed courses, credits, and cumulative CGPA/percentage across every attached DMC without inventing missing future semesters, and clearly note "In Progress (X Semesters Completed)" in conferralDate and evaluatorNotes.
2. Assess institutionStatus: "Recognized", "Conditionally Recognized", or "Unverified", and explain in recognitionDetails using WHED/Anabin/national accreditation standards.
3. Map qualificationFramework:
   - eqfLevel (e.g. "EQF Level 6" for Bachelor, "EQF Level 7" for Master, "EQF Level 4" for Secondary, "EQF Level 8" for PhD)
   - localDegreeTitle (target country equivalent title in ${targetCountry})
   - nqfMapping (e.g., Bologna Cycle / DQR / US Equivalency / SAQF)
   - eheaCompliance: "Compliant", "Partial", or "Review Required"
   - equivalencyStatement: Formal 2-sentence equivalency determination.
4. Extract officialReportedSummary from the summary/footer/legend of the transcript (if printed; otherwise null):
   - reportedCgpa: official cumulative GPA printed at the bottom of the transcript (number or null)
   - reportedMaxGpa: maximum GPA scale printed on the transcript (e.g. 4.0, 5.0, 10.0, or null)
   - reportedAggregatePercentage: official aggregate percentage or total obtained/max marks % printed on the transcript (number or null)
   - reportedMinPassingPercentage: minimum passing marks percentage from the transcript legend (e.g. 40, 50, 60; default null if unclear)
5. Extract EVERY SINGLE COURSE visible across the attached pages/DMCs into the courses array (DO NOT omit initial failed/low attempts when a course is repeated later — include BOTH the initial attempt and the repeated attempt so local deduplication can badge superseded attempts transparently):
   - Translate non-English course titles to clear English in courseTitle (put original title in originalTitle if translated).
   - Assign ${isSecondary ? 'SCED (School Courses for the Exchange of Data, 5-digit code)' : 'CIP 2020 (Classification of Instructional Programs, XX.XXXX)'} in classificationCode and set classificationSystem to "${isSecondary ? 'SCED' : 'CIP'}".
   - Assign a standardized subjectArea (e.g., "Computer & Information Sciences", "Mathematics & Statistics", "Biological & Biomedical Sciences", "Physical Sciences", "Engineering & Technology", "Humanities & Social Sciences", "Business & Economics").
   - Mark isCoreSubject = true for major/core discipline courses and false for general education/electives.
   - Mark isRepeatedAttempt = true if the transcript explicitly labels or repeats a course code taken in an earlier term, else false.
   - Extract originalCredits (if transcript shows hours/periods or no credit value, derive standard weight; never leave NaN).
   - Compute convertedCredits in ${targetCreditUnit} (for a ${durationYears}-year program, scale proportionally so unique passed credits equal ${isUsOrSaudi ? '120 US Semester Credits (or 30/year)' : '240 ECTS (or 60/year)'}; set 0 for failed/superseded attempts).
   - Extract originalGrade string, marksObtained (number or null), maxMarks (number or null).
   - Compute gradePoints4Scale accurately on a 0.00–4.00 US scale (A/A+ = 4.0, A- = 3.7, B+ = 3.3 or 3.5 per transcript legend, B = 3.0, C = 2.0, D = 1.0, F = 0.0, or proportional from percentage/marks).
   - Compute convertedLocalGrade formatted for ${targetCountry} (e.g., Modified Bavarian 1.00–5.00 for Germany, 18–30 for Italy, 0–20 for France, A–F / 4.00 for USA/Saudi Arabia).`;

    // Paced chunked extraction on gemini-2.5-flash-lite first (4s pacing between multi-page chunks)
    const batchPayloads: Array<Record<string, unknown>> = [];
    const modelsUsed = new Set<string>();
    const batchWarnings: string[] = [];
    let lastFatalError: unknown = null;

    for (let i = 0; i < extractionBatches.length; i += 1) {
      const batch = extractionBatches[i];
      if (i > 0) {
        await new Promise((resolve) => setTimeout(resolve, STAGE1_CHUNK_PACING_MS));
      }

      const batchPrompt =
        extractionBatches.length > 1
          ? `${baseExtractionPrompt}\n\nBATCH CONTEXT: This is batch ${batch.batchIndex} of ${batch.totalBatches} (${batch.label}). Extract EVERY course visible on these pages accurately; local JavaScript will merge all batches and compute final cumulative GPA & ECTS.`
          : baseExtractionPrompt;

      try {
        const { result: extractionResponse, modelUsed: batchModel } =
          await executeWithKeyRotationAndModelCascade({
            keys,
            tiers: OCR_STAGE1_CASCADE_TIERS,
            runAttempt: ({ apiKey, model }) =>
              createGeminiClient(apiKey).models.generateContent({
                model,
                contents: {
                  parts: [...batch.parts, { text: batchPrompt }],
                },
                config: buildSafeModelConfig(model, {
                  systemInstruction:
                    'You are an exact, structured academic credential evaluation engine. Extract every course line item accurately without omitting repeated course attempts or fabricating grades.',
                  responseMimeType: 'application/json',
                  responseSchema: evaluationResponseSchema,
                }),
              }),
          });
        if (batchModel) modelsUsed.add(batchModel);
        const batchParsed = safeParseLlmJson<Record<string, unknown>>(
          extractionResponse.text ?? '{}',
        );
        batchPayloads.push(batchParsed);
      } catch (batchErr: unknown) {
        lastFatalError = batchErr;
        batchWarnings.push(`Batch ${batch.batchIndex}/${batch.totalBatches} skipped due to temporary API pressure.`);
        if (extractionBatches.length === 1) {
          throw batchErr;
        }
      }
    }

    if (batchPayloads.length === 0) {
      throw lastFatalError ?? new Error('Unable to extract courses from the uploaded credential.');
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const parsed = mergeEvaluationChunkResults(batchPayloads) as Record<string, any>;
    const modelUsed = Array.from(modelsUsed).join(' + ') || 'gemini-2.5-flash-lite';
    if (batchWarnings.length > 0) {
      parsed.evaluatorNotes = `${String(parsed.evaluatorNotes || '').trim()} ${batchWarnings.join(' ')}`.trim();
    }
    const groundingSources: Array<{ title: string; url: string }> = [];
    const verifiedRecognitionSummary = String(parsed.recognitionDetails || '');

    const normalizedCourses = Array.isArray(parsed.courses)
      ? parsed.courses.map((course: Record<string, unknown>, idx: number) => ({
          id: `course-${idx + 1}-${Date.now()}`,
          courseCode: String(course.courseCode || `CRS-${idx + 1}`),
          courseTitle: String(course.courseTitle || 'Untitled Course'),
          originalTitle: course.originalTitle ? String(course.originalTitle) : undefined,
          term: course.term ? String(course.term) : undefined,
          classificationSystem:
            course.classificationSystem === 'SCED' ? 'SCED' : 'CIP',
          classificationCode: String(course.classificationCode || (isSecondary ? '01001' : '30.0000')),
          subjectArea: String(course.subjectArea || 'General Academic Studies'),
          isCoreSubject: Boolean(course.isCoreSubject),
          isRepeatedAttempt: Boolean(course.isRepeatedAttempt),
          originalCredits: Number(course.originalCredits) || 0,
          convertedCredits: Number(course.convertedCredits) || 0,
          originalGrade: String(course.originalGrade || 'P'),
          marksObtained:
            course.marksObtained !== null && course.marksObtained !== undefined
              ? Number(course.marksObtained)
              : null,
          maxMarks:
            course.maxMarks !== null && course.maxMarks !== undefined
              ? Number(course.maxMarks)
              : null,
          gradePoints4Scale: Math.max(0, Math.min(4.0, Number(course.gradePoints4Scale) || 0)),
          convertedLocalGrade: String(course.convertedLocalGrade || 'N/A'),
        }))
      : [];

    const rawSummary = parsed.officialReportedSummary ?? {};
    const officialReportedSummary = {
      reportedCgpa:
        typeof rawSummary.reportedCgpa === 'number' && Number.isFinite(rawSummary.reportedCgpa)
          ? rawSummary.reportedCgpa
          : null,
      reportedMaxGpa:
        typeof rawSummary.reportedMaxGpa === 'number' && Number.isFinite(rawSummary.reportedMaxGpa)
          ? rawSummary.reportedMaxGpa
          : null,
      reportedAggregatePercentage:
        typeof rawSummary.reportedAggregatePercentage === 'number' &&
        Number.isFinite(rawSummary.reportedAggregatePercentage)
          ? rawSummary.reportedAggregatePercentage
          : null,
      reportedMinPassingPercentage:
        typeof rawSummary.reportedMinPassingPercentage === 'number' &&
        Number.isFinite(rawSummary.reportedMinPassingPercentage)
          ? rawSummary.reportedMinPassingPercentage
          : null,
    };

    const reportPayload = {
      id: `ZYN-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 8999)}`,
      createdAt: new Date().toISOString(),
      serviceType,
      targetCountry,
      credentialLevel,
      durationYears,
      studentName: String(parsed.studentName || 'Applicant'),
      studentId: parsed.studentId ? String(parsed.studentId) : '',
      institutionName: String(parsed.institutionName || 'Issuing Institution'),
      institutionCountry: String(parsed.institutionCountry || 'Unknown'),
      institutionStatus:
        parsed.institutionStatus === 'Conditionally Recognized' ||
        parsed.institutionStatus === 'Unverified'
          ? parsed.institutionStatus
          : 'Recognized',
      recognitionDetails: verifiedRecognitionSummary,
      conferralDate: String(parsed.conferralDate || 'Not Specified'),
      programTitle: String(parsed.programTitle || 'Academic Credential'),
      officialReportedSummary,
      hasManualEdits: false,
      qualificationFramework: {
        eqfLevel: String(parsed.qualificationFramework?.eqfLevel || 'EQF Level 6'),
        localDegreeTitle: String(
          parsed.qualificationFramework?.localDegreeTitle || `${targetCountry} Equivalency`,
        ),
        nqfMapping: String(parsed.qualificationFramework?.nqfMapping || 'National Framework'),
        eheaCompliance:
          parsed.qualificationFramework?.eheaCompliance === 'Partial' ||
          parsed.qualificationFramework?.eheaCompliance === 'Review Required'
            ? parsed.qualificationFramework.eheaCompliance
            : 'Compliant',
        equivalencyStatement: String(
          parsed.qualificationFramework?.equivalencyStatement || '',
        ),
      },
      gradingScaleSummary: {
        sourceScaleName: String(parsed.gradingScaleSummary?.sourceScaleName || 'Institutional Scale'),
        sourceMaxGrade: Number(parsed.gradingScaleSummary?.sourceMaxGrade) || 4.0,
        sourceMinPassingGrade: Number(parsed.gradingScaleSummary?.sourceMinPassingGrade) || 1.0,
        targetScaleName: String(parsed.gradingScaleSummary?.targetScaleName || targetCountry),
        conversionFormulaUsed: String(
          parsed.gradingScaleSummary?.conversionFormulaUsed || 'Standard Proportional Conversion',
        ),
      },
      courses: normalizedCourses,
      subjectBreakdown: [],
      groundingSources,
      evaluatorNotes: String(parsed.evaluatorNotes || ''),
      metrics: {
        unweightedGpa: 0,
        weightedGpa: 0,
        reconciledCgpa: 0,
        coreMajorGpa: 0,
        aggregateMarksPercentage: null,
        convertedLocalGradeLabel: '',
        germanCgpaBasedGrade: null,
        germanMarksBasedGrade: null,
        germanDualGradeSummary: '',
        totalOriginalCredits: 0,
        totalUniqueCredits: 0,
        supersededCourseCount: 0,
        supersededOriginalCredits: 0,
        totalConvertedCredits: 0,
        benchmarkCredits: 240,
        creditUnitLabel: targetCreditUnit,
        creditConversionRatio: 1,
        eheaBenchmarkStatus: '',
      },
    };

    res.json({ report: reportPayload, modelUsed });
  } catch (err: unknown) {
    const { statusCode, body } = formatErrorResponse(err);
    if (statusCode >= 500) {
      console.error(`evaluate failed (${statusCode}): ${body.error}`);
    }
    res.status(statusCode).json(body);
  }
});

// ---------------------------------------------------------------------------
// SOP, Motivation Letter & Cover Letter Studio (2-Pass Humanized Engine)
// ---------------------------------------------------------------------------

const LETTER_STUDIO_BLACKLIST: string[] = [
  'delve',
  'tapestry',
  'testament',
  'beacon',
  'ever-evolving',
  'cutting-edge',
  'realm',
  'foster',
  'paramount',
  'unwavering passion',
  'since childhood',
  'furthermore',
  'moreover',
  'in conclusion',
  'it is worth noting',
];

const NARRATIVE_HOOK_ANGLES: string[] = [
  'Technical Project & Systems Thesis Angle',
  'Industry Experience & Production Impact Angle',
  'Academic Progression & Foundational Coursework Angle',
  'Cross-Disciplinary Problem-Solving Angle',
  'Research Methodology & Quantitative Rigor Angle',
];

function scrubBlacklistedPhrasesServer(text: string): string {
  let out = String(text || '');
  const replacements: Array<[RegExp, string]> = [
    [/\bdelve\b/gi, 'examine'],
    [/\btapestry\b/gi, 'combination'],
    [/\btestament\b/gi, 'evidence'],
    [/\bbeacon\b/gi, 'model'],
    [/\bever-evolving\b/gi, 'rapidly changing'],
    [/\bcutting-edge\b/gi, 'modern'],
    [/\brealm\b/gi, 'field'],
    [/\bfoster\b/gi, 'build'],
    [/\bparamount\b/gi, 'central'],
    [/\bunwavering passion\b/gi, 'sustained focus'],
    [/\bsince childhood\b/gi, 'over the past several years'],
    [/\bfurthermore,?\s*/gi, 'In addition, '],
    [/\bmoreover,?\s*/gi, 'Beyond this, '],
    [/\bin conclusion,?\s*/gi, 'Taken together, '],
    [/\bit is worth noting that\s*/gi, 'Specifically, '],
    [/\bit is worth noting,?\s*/gi, 'Specifically, '],
  ];
  for (const [pattern, replacement] of replacements) {
    out = out.replace(pattern, replacement);
  }
  return out.replace(/[ \t]{2,}/g, ' ').trim();
}

function getFormatWordTarget(format: string): {
  title: string;
  style: string;
  minWords: number;
  maxWords: number;
} {
  if (format === 'sop') {
    return {
      title: 'Statement of Purpose (SOP)',
      style: 'Research & Career Trajectory Style',
      minWords: 850,
      maxWords: 1000,
    };
  }
  if (format === 'cover-letter') {
    return {
      title: 'Application Cover Letter',
      style: 'Concise Executive Summary',
      minWords: 350,
      maxWords: 450,
    };
  }
  return {
    title: 'Motivation Letter',
    style: 'European / German Academic Style',
    minWords: 650,
    maxWords: 850,
  };
}

function buildTierPositioningBrief(uni: Record<string, unknown>): string {
  const tier = String(uni.tier || 'SAFE').toUpperCase();
  const riskFlags = Array.isArray(uni.riskFlags)
    ? uni.riskFlags.map((f) => String(f)).filter(Boolean)
    : [];
  const modules = Array.isArray(uni.requiredModules) ? uni.requiredModules : [];
  const borderlineOrDeficit = modules
    .filter((m: Record<string, unknown>) => String(m.status || '').toUpperCase() !== 'ELIGIBLE')
    .map(
      (m: Record<string, unknown>) =>
        `${String(m.subjectName || 'Module')} (earned ${Number(m.earnedEcts || 0)} / required ${Number(m.requiredEcts || 0)} ECTS)`,
    );

  if (tier === 'BORDERLINE') {
    return [
      'TIER STRATEGY: BORDERLINE / GREY — CHANCE-MAXIMIZING DEFENSE MODE.',
      'Proactively neutralize every flagged risk without ever sounding apologetic or defensive:',
      riskFlags.length > 0 ? `- Flagged Risks to Neutralize: ${riskFlags.join('; ')}.` : '',
      borderlineOrDeficit.length > 0
        ? `- Borderline/Close Module Areas: ${borderlineOrDeficit.join('; ')}. Explicitly bridge these credits by citing concrete course codes, final-year thesis scope, or applied work/project deliverables that prove equivalent mastery.`
        : '',
      '- If NC Competitive is flagged, foreground ranked academic highlights, capstone deliverables, and concrete technical execution.',
      '- If Dual-Scale Grade Risk is flagged, contextualize rigorous institutional grading alongside verified CGPA/strong core major performance.',
    ]
      .filter(Boolean)
      .join('\n');
  }

  if (tier === 'HIGH_RISK') {
    return [
      'TIER STRATEGY: HIGH RISK / RED — BRIDGE & EQUIVALENCE DEFENSE MODE.',
      'Directly and transparently address subject-credit or cutoff gaps by presenting verifiable adjacent coursework, thesis depth, certifications, and applied industry output, and indicate readiness to complete conditional bridge modules if required by the examination board.',
      riskFlags.length > 0 ? `- Flagged Risks: ${riskFlags.join('; ')}.` : '',
      borderlineOrDeficit.length > 0
        ? `- Gap Areas: ${borderlineOrDeficit.join('; ')}.`
        : '',
    ]
      .filter(Boolean)
      .join('\n');
  }

  return [
    'TIER STRATEGY: SAFE / GREEN — ACADEMIC ALIGNMENT MODE.',
    'Write with composed, understated confidence. Emphasize clean ECTS and local grade qualification, direct curriculum fit with this specific department, and concrete readiness to contribute to research seminars and advanced labs.',
  ].join('\n');
}

app.post('/api/letter-studio/extract-dossier', async (req, res) => {
  try {
    const { masterPdfFile, supportingFiles, baseDossier } = req.body ?? {};
    const hasMaster = Boolean(masterPdfFile?.dataBase64 && masterPdfFile?.mimeType);
    const supportList = Array.isArray(supportingFiles)
      ? supportingFiles.filter((f: Record<string, unknown>) => f?.dataBase64 && f?.mimeType)
      : [];

    if (!hasMaster && !baseDossier) {
      return res.status(400).json({
        error:
          'Provide either a Zynome Master Evaluation PDF or select a saved evaluation from My Evaluations.',
      });
    }

    // If user chose a saved evaluation and uploaded zero extra files, return it immediately with 0 API calls.
    if (!hasMaster && baseDossier && supportList.length === 0) {
      return res.json({ dossier: baseDossier, modelUsed: 'local-saved-evaluation' });
    }

    const keys = getRequestKeyPool(req);
    const parts: Array<
      { text: string } | { inlineData: { mimeType: string; data: string } }
    > = [];

    const extractionPrompt = `You are a precision academic dossier extractor for graduate admissions.
Inspect the attached student documents carefully and extract ONLY verifiable, concrete facts directly present in the documents. Never invent grades, employers, thesis titles, or course codes.

${
  baseDossier
    ? `BASE EVALUATION DATA ALREADY KNOWN (preserve and enrich with new facts from supporting documents — do NOT drop shortlisted universities):\n${JSON.stringify(baseDossier)}\n`
    : 'A Zynome Scholar Master Evaluation PDF is attached. Extract the full student academic profile (name, degree, university, CGPA, local converted grade, total ECTS, subject strengths, notable course codes with titles/ECTS/grades) AND every shortlisted target university table row (university name, program title, country, tier SAFE/BORDERLINE/HIGH_RISK, readiness score 0-100, risk flags, required module ECTS rows, local grade comparison, language requirement, deadline summary).'
}

From any attached supporting documents (CV/Resume, Degree Certificates, Transcripts, Experience Letters, Internship Certificates, Awards), extract:
- Contact info (email, phone, city/country if printed)
- Final Year Project / Thesis title & technical scope
- Work experiences & internships (exact role, exact company name, dates/period, concrete measurable deliverables)
- Technical tools / frameworks / lab instruments
- Certifications & academic awards
- A flat list of exact verifiable "evidenceReceipts" strings (course codes like CS-401, company names, thesis title, certification names, awards, tools) so every claim in downstream letters can be audited.

Return strictly valid JSON matching the schema.`;

    parts.push({ text: extractionPrompt });

    if (hasMaster) {
      parts.push({
        inlineData: {
          mimeType: String(masterPdfFile.mimeType),
          data: String(masterPdfFile.dataBase64),
        },
      });
    }

    for (const file of supportList.slice(0, 8)) {
      parts.push({
        inlineData: {
          mimeType: String(file.mimeType),
          data: String(file.dataBase64),
        },
      });
    }

    const dossierSchema = {
      type: Type.OBJECT,
      properties: {
        applicant: {
          type: Type.OBJECT,
          properties: {
            fullName: { type: Type.STRING },
            email: { type: Type.STRING },
            phone: { type: Type.STRING },
            location: { type: Type.STRING },
            degreeTitle: { type: Type.STRING },
            universityName: { type: Type.STRING },
            institutionCountry: { type: Type.STRING },
            cgpa: { type: Type.STRING },
            localConvertedGrade: { type: Type.STRING },
            totalEcts: { type: Type.NUMBER },
            fypOrThesisTitle: { type: Type.STRING },
            subjectStrengths: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  subjectArea: { type: Type.STRING },
                  ects: { type: Type.NUMBER },
                  localGrade: { type: Type.STRING },
                },
                required: ['subjectArea', 'ects', 'localGrade'],
              },
            },
            keyCourses: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  code: { type: Type.STRING },
                  title: { type: Type.STRING },
                  ects: { type: Type.NUMBER },
                  grade: { type: Type.STRING },
                  subjectArea: { type: Type.STRING },
                },
                required: ['code', 'title', 'ects', 'grade', 'subjectArea'],
              },
            },
            workExperiences: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  role: { type: Type.STRING },
                  company: { type: Type.STRING },
                  period: { type: Type.STRING },
                  highlights: { type: Type.ARRAY, items: { type: Type.STRING } },
                },
                required: ['role', 'company', 'period', 'highlights'],
              },
            },
            certifications: { type: Type.ARRAY, items: { type: Type.STRING } },
            technicalTools: { type: Type.ARRAY, items: { type: Type.STRING } },
            awards: { type: Type.ARRAY, items: { type: Type.STRING } },
          },
          required: ['fullName', 'degreeTitle', 'universityName'],
        },
        universities: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              universityName: { type: Type.STRING },
              programTitle: { type: Type.STRING },
              country: { type: Type.STRING },
              tier: { type: Type.STRING },
              readinessScore: { type: Type.NUMBER },
              riskFlags: { type: Type.ARRAY, items: { type: Type.STRING } },
              localGradeComparison: { type: Type.STRING },
              languageRequirement: { type: Type.STRING },
              deadlineSummary: { type: Type.STRING },
              requiredModules: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    subjectName: { type: Type.STRING },
                    requiredEcts: { type: Type.NUMBER },
                    earnedEcts: { type: Type.NUMBER },
                    status: { type: Type.STRING },
                  },
                  required: ['subjectName', 'requiredEcts', 'earnedEcts', 'status'],
                },
              },
            },
            required: ['universityName', 'programTitle', 'country', 'tier', 'readinessScore'],
          },
        },
        evidenceReceipts: { type: Type.ARRAY, items: { type: Type.STRING } },
      },
      required: ['applicant', 'universities', 'evidenceReceipts'],
    };

    const { result: response, modelUsed } = await executeWithKeyRotationAndModelCascade({
      keys,
      tiers: MULTIMODAL_CASCADE_TIERS,
      runAttempt: ({ apiKey, model }) =>
        createGeminiClient(apiKey).models.generateContent({
          model,
          contents: [{ role: 'user', parts }],
          config: buildSafeModelConfig(model, {
            responseMimeType: 'application/json',
            responseSchema: dossierSchema,
            temperature: 0.15,
          }),
        }),
    });

    const parsed = safeParseLlmJson<Record<string, unknown>>(response.text ?? '{}');
    const extractedApplicant = (parsed.applicant as Record<string, unknown>) || {};
    const baseApplicant = (baseDossier?.applicant as Record<string, unknown>) || {};

    const mergedApplicant = {
      fullName: String(extractedApplicant.fullName || baseApplicant.fullName || 'Applicant'),
      email: String(extractedApplicant.email || baseApplicant.email || ''),
      phone: String(extractedApplicant.phone || baseApplicant.phone || ''),
      location: String(extractedApplicant.location || baseApplicant.location || ''),
      degreeTitle: String(extractedApplicant.degreeTitle || baseApplicant.degreeTitle || ''),
      universityName: String(
        extractedApplicant.universityName || baseApplicant.universityName || '',
      ),
      institutionCountry: String(
        extractedApplicant.institutionCountry || baseApplicant.institutionCountry || '',
      ),
      cgpa: String(extractedApplicant.cgpa || baseApplicant.cgpa || ''),
      localConvertedGrade: String(
        extractedApplicant.localConvertedGrade || baseApplicant.localConvertedGrade || '',
      ),
      totalEcts: Number(extractedApplicant.totalEcts || baseApplicant.totalEcts || 0),
      subjectStrengths:
        Array.isArray(extractedApplicant.subjectStrengths) &&
        extractedApplicant.subjectStrengths.length > 0
          ? extractedApplicant.subjectStrengths
          : Array.isArray(baseApplicant.subjectStrengths)
            ? baseApplicant.subjectStrengths
            : [],
      keyCourses:
        Array.isArray(extractedApplicant.keyCourses) && extractedApplicant.keyCourses.length > 0
          ? extractedApplicant.keyCourses
          : Array.isArray(baseApplicant.keyCourses)
            ? baseApplicant.keyCourses
            : [],
      fypOrThesisTitle: String(
        extractedApplicant.fypOrThesisTitle || baseApplicant.fypOrThesisTitle || '',
      ),
      workExperiences: Array.isArray(extractedApplicant.workExperiences)
        ? extractedApplicant.workExperiences
        : Array.isArray(baseApplicant.workExperiences)
          ? baseApplicant.workExperiences
          : [],
      certifications: Array.isArray(extractedApplicant.certifications)
        ? extractedApplicant.certifications
        : Array.isArray(baseApplicant.certifications)
          ? baseApplicant.certifications
          : [],
      technicalTools: Array.isArray(extractedApplicant.technicalTools)
        ? extractedApplicant.technicalTools
        : Array.isArray(baseApplicant.technicalTools)
          ? baseApplicant.technicalTools
          : [],
      awards: Array.isArray(extractedApplicant.awards)
        ? extractedApplicant.awards
        : Array.isArray(baseApplicant.awards)
          ? baseApplicant.awards
          : [],
    };

    const rawUnis =
      Array.isArray(baseDossier?.universities) && baseDossier.universities.length > 0 && !hasMaster
        ? baseDossier.universities
        : Array.isArray(parsed.universities)
          ? parsed.universities
          : [];

    const normalizedUnis = rawUnis.map((u: Record<string, unknown>, idx: number) => {
      const score = Number(u.readinessScore ?? 80);
      const rawTier = String(u.tier || '').toUpperCase();
      const tier =
        rawTier === 'SAFE' || rawTier === 'BORDERLINE' || rawTier === 'HIGH_RISK'
          ? rawTier
          : score >= 90
            ? 'SAFE'
            : score >= 65
              ? 'BORDERLINE'
              : 'HIGH_RISK';
      return {
        id: String(u.id || `uni-${idx + 1}`),
        rank: Number(u.rank || idx + 1),
        universityName: String(u.universityName || `Target University ${idx + 1}`),
        programTitle: String(u.programTitle || 'Graduate Degree Program'),
        country: String(u.country || 'Germany'),
        tier,
        readinessScore: Math.max(0, Math.min(100, Math.round(score))),
        riskFlags: Array.isArray(u.riskFlags) ? u.riskFlags.map(String) : [],
        requiredModules: Array.isArray(u.requiredModules) ? u.requiredModules : [],
        localGradeComparison: String(u.localGradeComparison || ''),
        languageRequirement: String(u.languageRequirement || ''),
        deadlineSummary: String(u.deadlineSummary || ''),
      };
    });

    const mergedReceipts = Array.from(
      new Set([
        ...(Array.isArray(baseDossier?.evidenceReceipts)
          ? baseDossier.evidenceReceipts.map(String)
          : []),
        ...(Array.isArray(parsed.evidenceReceipts) ? parsed.evidenceReceipts.map(String) : []),
      ]),
    ).filter(Boolean);

    res.json({
      dossier: {
        sourceLabel: hasMaster
          ? `Uploaded Master PDF (${String(masterPdfFile.name || 'Master Report.pdf')})`
          : String(baseDossier?.sourceLabel || 'Saved Evaluation'),
        applicant: mergedApplicant,
        universities: normalizedUnis,
        evidenceReceipts: mergedReceipts,
      },
      modelUsed,
    });
  } catch (err: unknown) {
    const { statusCode, body } = formatErrorResponse(err);
    if (statusCode >= 500) {
      console.error(`letter-studio/extract-dossier failed (${statusCode}): ${body.error}`);
    }
    res.status(statusCode).json(body);
  }
});

app.post('/api/letter-studio/generate-letters', async (req, res) => {
  try {
    const { dossier, selectedUniversityIds, format, targetIntake, customInstructions } =
      req.body ?? {};
    if (!dossier?.applicant || !Array.isArray(dossier?.universities)) {
      return res.status(400).json({ error: 'A valid extracted dossier is required.' });
    }

    const idSet = new Set(
      Array.isArray(selectedUniversityIds) ? selectedUniversityIds.map(String) : [],
    );
    const targetUnis = dossier.universities.filter((u: Record<string, unknown>) =>
      idSet.size > 0 ? idSet.has(String(u.id)) : String(u.tier) !== 'HIGH_RISK',
    );

    if (targetUnis.length === 0) {
      return res.status(400).json({
        error: 'Select at least one target university to generate letters.',
      });
    }

    const keys = getRequestKeyPool(req);
    const fmt = getFormatWordTarget(String(format || 'motivation-letter'));
    const todayLabel = new Date().toLocaleDateString('en-GB', {
      day: '2-digit',
      month: 'long',
      year: 'numeric',
    });

    const letterSchema = {
      type: Type.OBJECT,
      properties: {
        narrativeAngle: { type: Type.STRING },
        strategyApplied: { type: Type.STRING },
        subjectLine: { type: Type.STRING },
        addresseeBlock: { type: Type.STRING },
        salutation: { type: Type.STRING },
        body: { type: Type.STRING },
        signOff: { type: Type.STRING },
        citedReceipts: { type: Type.ARRAY, items: { type: Type.STRING } },
      },
      required: [
        'narrativeAngle',
        'strategyApplied',
        'subjectLine',
        'addresseeBlock',
        'salutation',
        'body',
        'signOff',
        'citedReceipts',
      ],
    };

    const generatedLetters: Array<Record<string, unknown>> = [];
    const usedOpeningHooks: string[] = [];

    for (let i = 0; i < targetUnis.length; i += 1) {
      const uni = targetUnis[i] as Record<string, unknown>;
      const assignedAngle = NARRATIVE_HOOK_ANGLES[i % NARRATIVE_HOOK_ANGLES.length];
      const tierBrief = buildTierPositioningBrief(uni);

      const prompt = `You are a senior European & international graduate admissions writer ghostwriting a genuinely human, anti-plagiarism, evidence-backed ${fmt.title} (${fmt.style}) for ONE specific university application.

TARGET UNIVERSITY (#${Number(uni.rank || i + 1)}):
- University: ${String(uni.universityName)}
- Program: ${String(uni.programTitle)}
- Country: ${String(uni.country)}
- Shortlist Tier: ${String(uni.tier)} (${Number(uni.readinessScore || 0)}% readiness)
- Local Grade Comparison: ${String(uni.localGradeComparison || 'See applicant profile')}
- Language Requirement: ${String(uni.languageRequirement || 'Not specified')}
- Required Subject Modules: ${JSON.stringify(uni.requiredModules || [])}
- Risk Flags: ${JSON.stringify(uni.riskFlags || [])}
${targetIntake ? `- Target Intake: ${String(targetIntake)}` : ''}
${customInstructions ? `- Student Custom Instructions: ${String(customInstructions)}` : ''}

${tierBrief}

ASSIGNED NARRATIVE ANGLE (MUST BE DISTINCT FROM OTHER UNIVERSITIES):
Use "${assignedAngle}" as your opening hook and narrative spine.
${
  usedOpeningHooks.length > 0
    ? `Do NOT repeat or mirror the opening sentence pattern of prior letters: ${JSON.stringify(usedOpeningHooks)}`
    : ''
}

VERIFIED STUDENT DOSSIER (USE ONLY THESE FACTS — ZERO FABRICATION):
${JSON.stringify(dossier.applicant)}
VERIFIED RECEIPTS AVAILABLE:
${JSON.stringify(dossier.evidenceReceipts || [])}

STRICT HUMANIZATION & ANTI-AI WRITING RULES:
1. WORD COUNT: Write ${fmt.minWords} to ${fmt.maxWords} words in the "body" field, broken into 4 to 6 crisp paragraphs separated by double newlines (\\n\\n).
2. HIGH BURSTINESS & HUMAN CADENCE: Deliberately mix short, punchy sentences (7–12 words) with rich analytical sentences (22–30 words). Write in grounded, active first-person voice ("I built...", "During my third semester...", "In CS-301...").
3. HARD BLACKLIST (ZERO TOLERANCE — NEVER USE ANY OF THESE WORDS OR PHRASES):
   ${LETTER_STUDIO_BLACKLIST.map((w) => `"${w}"`).join(', ')}.
4. RECEIPT-BACKED CLAIMS ONLY: Every competence claim must cite an exact course code, ECTS count, project/thesis title, company name, or measurable deliverable from the dossier. List every exact cited token in "citedReceipts".
5. CLEAN APPLICANT VOICE: Never mention "Zynome Scholar", "Zynome Core", "AI", or "Evaluation Report". Refer naturally to academic transcripts, ECTS equivalents, or converted grades as an applicant submitting to an admissions committee.
6. FORMAL LETTER STRUCTURE:
   - "subjectLine": Concise portal-ready subject line including program title and intake (if provided).
   - "addresseeBlock": 2–3 lines for Admissions Committee, Department, University, Country.
   - "salutation": e.g., "Dear Members of the Admissions Committee,"
   - "signOff": e.g., "Sincerely," (do not repeat applicant name inside signOff; UI renders name below).
   - "strategyApplied": 1 crisp sentence summarizing the positioning strategy applied for this university's tier.

Return strictly valid JSON.`;

      const { result: response, modelUsed } = await executeWithKeyRotationAndModelCascade({
        keys,
        tiers: DEFAULT_CASCADE_TIERS,
        runAttempt: ({ apiKey, model }) =>
          createGeminiClient(apiKey).models.generateContent({
            model,
            contents: prompt,
            config: buildSafeModelConfig(model, {
              responseMimeType: 'application/json',
              responseSchema: letterSchema,
              temperature: 0.65,
            }),
          }),
      });

      const parsed = safeParseLlmJson<Record<string, unknown>>(response.text ?? '{}');
      const cleanBody = scrubBlacklistedPhrasesServer(String(parsed.body || ''));
      const firstSentence = cleanBody.split(/(?<=[.!?])\s+/)[0] || '';
      if (firstSentence) usedOpeningHooks.push(firstSentence.slice(0, 120));

      generatedLetters.push({
        universityId: String(uni.id || `uni-${i + 1}`),
        rank: Number(uni.rank || i + 1),
        universityName: String(uni.universityName),
        programTitle: String(uni.programTitle),
        country: String(uni.country),
        tier: String(uni.tier || 'SAFE'),
        readinessScore: Number(uni.readinessScore || 0),
        format: String(format || 'motivation-letter'),
        narrativeAngle: String(parsed.narrativeAngle || assignedAngle),
        strategyApplied: String(
          parsed.strategyApplied ||
            (uni.tier === 'BORDERLINE'
              ? 'Chance-Maximizing Defense Mode: Bridges borderline requirements with verified course & project evidence.'
              : 'Academic Alignment Mode: Positions verified ECTS & grade qualifications against program specialization.'),
        ),
        subjectLine: scrubBlacklistedPhrasesServer(
          String(
            parsed.subjectLine ||
              `Application for ${String(uni.programTitle)}${targetIntake ? ` (${String(targetIntake)})` : ''}`,
          ),
        ),
        addresseeBlock: String(
          parsed.addresseeBlock ||
            `Admissions Committee\n${String(uni.universityName)}\n${String(uni.country)}`,
        ),
        salutation: String(parsed.salutation || 'Dear Members of the Admissions Committee,'),
        body: cleanBody,
        signOff: String(parsed.signOff || 'Sincerely,'),
        contactHeader: {
          fullName: String(dossier.applicant.fullName || 'Applicant Name'),
          email: String(dossier.applicant.email || ''),
          phone: String(dossier.applicant.phone || ''),
          location: String(dossier.applicant.location || dossier.applicant.institutionCountry || ''),
          dateLabel: todayLabel,
        },
        citedReceipts: Array.isArray(parsed.citedReceipts)
          ? parsed.citedReceipts.map(String).filter(Boolean)
          : [],
        modelUsed,
      });
    }

    res.json({ letters: generatedLetters });
  } catch (err: unknown) {
    const { statusCode, body } = formatErrorResponse(err);
    if (statusCode >= 500) {
      console.error(`letter-studio/generate-letters failed (${statusCode}): ${body.error}`);
    }
    res.status(statusCode).json(body);
  }
});

app.post('/api/letter-studio/refine-letter', async (req, res) => {
  try {
    const { letter, dossier, action, customInstructions } = req.body ?? {};
    if (!letter?.body || !dossier?.applicant || !action) {
      return res.status(400).json({ error: 'letter, dossier, and action are required.' });
    }

    const keys = getRequestKeyPool(req);
    const actionDirectives: Record<string, string> = {
      're-humanize':
        'Completely vary the opening hook, sentence cadence, and paragraph transitions. Keep all factual receipts intact while increasing natural burstiness (alternating 7–12 word sentences with 22–28 word analytical sentences) and grounded active first-person tone.',
      'emphasize-experience':
        'Shift narrative weight toward verified internships, industry roles, production deliverables, and technical tools from the dossier, showing how applied engineering/work output directly prepares the applicant for graduate-level coursework.',
      'more-research':
        'Shift narrative weight toward the final-year thesis/research project, quantitative methodology, core foundational courses, and specific research-lab readiness at this university.',
      'shorten-one-page':
        'Tighten the entire letter into a crisp, high-impact single-page A4 draft (strictly 380–460 words) without dropping key verified course codes, grade/ECTS standing, or tier-defense points.',
    };

    const directive =
      actionDirectives[String(action)] || actionDirectives['re-humanize'];

    const refineSchema = {
      type: Type.OBJECT,
      properties: {
        narrativeAngle: { type: Type.STRING },
        strategyApplied: { type: Type.STRING },
        subjectLine: { type: Type.STRING },
        body: { type: Type.STRING },
        citedReceipts: { type: Type.ARRAY, items: { type: Type.STRING } },
      },
      required: ['narrativeAngle', 'strategyApplied', 'subjectLine', 'body', 'citedReceipts'],
    };

    const prompt = `Refine the following graduate admissions letter for ${String(letter.universityName)} — ${String(letter.programTitle)} (${String(letter.country)}, Tier: ${String(letter.tier)}).

REFINEMENT DIRECTIVE:
${directive}
${customInstructions ? `Additional student instructions: ${String(customInstructions)}` : ''}

CURRENT LETTER:
Subject: ${String(letter.subjectLine || '')}
Body:
${String(letter.body)}

VERIFIED STUDENT DOSSIER (DO NOT INVENT ANY NEW FACTS):
${JSON.stringify(dossier.applicant)}
AVAILABLE RECEIPTS:
${JSON.stringify(dossier.evidenceReceipts || [])}

HARD RULES:
- ZERO tolerance for these blacklisted AI buzzwords: ${LETTER_STUDIO_BLACKLIST.map((w) => `"${w}"`).join(', ')}.
- Never mention "Zynome Scholar", "Zynome Core", or "AI".
- Preserve accurate course codes, ECTS, employers, thesis title, and deliverables.
- Return strictly valid JSON.`;

    const { result: response, modelUsed } = await executeWithKeyRotationAndModelCascade({
      keys,
      tiers: DEFAULT_CASCADE_TIERS,
      runAttempt: ({ apiKey, model }) =>
        createGeminiClient(apiKey).models.generateContent({
          model,
          contents: prompt,
          config: buildSafeModelConfig(model, {
            responseMimeType: 'application/json',
            responseSchema: refineSchema,
            temperature: 0.6,
          }),
        }),
    });

    const parsed = safeParseLlmJson<Record<string, unknown>>(response.text ?? '{}');
    const cleanBody = scrubBlacklistedPhrasesServer(String(parsed.body || letter.body));

    res.json({
      letter: {
        ...letter,
        narrativeAngle: String(parsed.narrativeAngle || letter.narrativeAngle),
        strategyApplied: String(parsed.strategyApplied || letter.strategyApplied),
        subjectLine: scrubBlacklistedPhrasesServer(
          String(parsed.subjectLine || letter.subjectLine),
        ),
        body: cleanBody,
        citedReceipts: Array.isArray(parsed.citedReceipts)
          ? parsed.citedReceipts.map(String).filter(Boolean)
          : letter.citedReceipts || [],
        modelUsed,
      },
      modelUsed,
    });
  } catch (err: unknown) {
    const { statusCode, body } = formatErrorResponse(err);
    if (statusCode >= 500) {
      console.error(`letter-studio/refine-letter failed (${statusCode}): ${body.error}`);
    }
    res.status(statusCode).json(body);
  }
});

// ---------------------------------------------------------------------------
// AI Course & Country Eligibility Finder (Transcript / CV / Combined Engine)
// ---------------------------------------------------------------------------

function extractPlainTextFromDocxBase64(dataBase64: string): string {
  try {
    const buf = Buffer.from(dataBase64, 'base64');
    // Scan ZIP local file headers (PK\x03\x04) for word/document.xml
    let offset = 0;
    while (offset + 30 < buf.length) {
      if (
        buf[offset] === 0x50 &&
        buf[offset + 1] === 0x4b &&
        buf[offset + 2] === 0x03 &&
        buf[offset + 3] === 0x04
      ) {
        const compressionMethod = buf.readUInt16LE(offset + 8);
        const compressedSize = buf.readUInt32LE(offset + 18);
        const fileNameLength = buf.readUInt16LE(offset + 26);
        const extraFieldLength = buf.readUInt16LE(offset + 28);
        const nameStart = offset + 30;
        const fileName = buf.toString('utf8', nameStart, nameStart + fileNameLength);
        const dataStart = nameStart + fileNameLength + extraFieldLength;

        if (fileName === 'word/document.xml' && compressedSize > 0 && dataStart + compressedSize <= buf.length) {
          const slice = buf.subarray(dataStart, dataStart + compressedSize);
          const xmlBuffer =
            compressionMethod === 8
              ? zlib.inflateRawSync(slice)
              : compressionMethod === 0
                ? slice
                : null;
          if (xmlBuffer) {
            const xml = xmlBuffer.toString('utf8');
            return xml
              .replace(/<w:p[^>]*>/g, '\n')
              .replace(/<[^>]+>/g, ' ')
              .replace(/&amp;/g, '&')
              .replace(/&lt;/g, '<')
              .replace(/&gt;/g, '>')
              .replace(/&quot;/g, '"')
              .replace(/[ \t]{2,}/g, ' ')
              .replace(/\n{3,}/g, '\n\n')
              .trim()
              .slice(0, 24000);
          }
        }
        offset = compressedSize > 0 ? dataStart + compressedSize : offset + 4;
      } else {
        offset += 1;
      }
    }
  } catch {
    // Fallback below if zip structure uses data descriptors
  }
  return '';
}

function appendUploadedDocParts(
  parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }>,
  doc: Record<string, unknown> | null | undefined,
  label: string,
): boolean {
  const docParts = buildGeminiDocumentParts(doc as UploadedDocLike | null | undefined, label, {
    docxTextExtractor: extractPlainTextFromDocxBase64,
  });
  if (docParts.length === 0) return false;
  parts.push(...docParts);
  return true;
}

function classifyExtractionFailure(source: string, err: unknown): ExtractionFailureDetail {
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

// ============================================================================
// STAGE 1: DECOUPLED COMPACT APPLICANT PROFILE EXTRACTION (MULTI-DMC + PACING)
// ============================================================================
const serverSleepMs = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

app.post('/api/course-finder/extract-profile', async (req, res) => {
  try {
    const { transcriptFiles, transcriptFile, cvFile, savedEvaluationSummary } = req.body ?? {};

    const validTranscriptFiles = normalizeTranscriptFileList(
      Array.isArray(transcriptFiles) ? (transcriptFiles as UploadedDocLike[]) : null,
      (transcriptFile ?? null) as UploadedDocLike | null,
    );
    const typedCv = (cvFile ?? null) as UploadedDocLike | null;

    const hasTranscriptFile = validTranscriptFiles.length > 0;
    const hasSavedEval = Boolean(savedEvaluationSummary && savedEvaluationSummary.studentName);
    const hasTranscript = hasTranscriptFile || hasSavedEval;
    const hasCv = Boolean(
      typedCv &&
        (typedCv.extractedText ||
          (Array.isArray(typedCv.compressedPages) && typedCv.compressedPages.length > 0) ||
          typedCv.dataBase64),
    );

    if (!hasTranscript && !hasCv) {
      return res.status(400).json({
        error:
          'Upload an Academic Transcript / Semester DMC, a CV / Resume, or import a saved evaluation first.',
      });
    }

    const requestedIntakeMode: 'transcript-only' | 'cv-only' | 'combined' =
      hasTranscript && hasCv ? 'combined' : hasTranscript ? 'transcript-only' : 'cv-only';

    const currentYear = new Date().getFullYear();

    // Zero-API fast path when importing an already-evaluated Zynome report with no extra CV/file
    const savedEvalProfile = hasSavedEval
      ? buildCompactProfileFromSavedEvalSummary(
          savedEvaluationSummary,
          requestedIntakeMode,
          currentYear,
        )
      : null;

    if (savedEvalProfile && !hasTranscriptFile && !hasCv) {
      return res.json({
        compactProfile: savedEvalProfile,
        modelUsed: 'instant-saved-eval',
      });
    }

    const keys = getRequestKeyPool(req);
    const failures: ExtractionFailureDetail[] = [];
    const modelsUsed = new Set<string>();
    let stage1CallsMade = 0;

    // Helper: fast Stage 1 OCR/profile extraction using flash-lite first + 2.5s pacing between chunks
    const runJsonProfileCall = async (
      callParts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }>,
    ): Promise<PartialExtractedProfile> => {
      if (stage1CallsMade > 0) {
        await serverSleepMs(STAGE1_CHUNK_PACING_MS);
      }
      stage1CallsMade += 1;

      const { result: response, modelUsed } = await executeWithKeyRotationAndModelCascade({
        keys,
        tiers: OCR_STAGE1_CASCADE_TIERS,
        runAttempt: ({ apiKey, model }) =>
          createGeminiClient(apiKey).models.generateContent({
            model,
            contents: [{ role: 'user', parts: callParts }],
            config: buildSafeModelConfig(model, {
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

    // ------------------------------------------------------------------------
    // STEP A — EXTRACT CV FIRST (IF UPLOADED, ISOLATED FAST CALL)
    // ------------------------------------------------------------------------
    let cvPartial: PartialExtractedProfile | null = null;
    if (hasCv && typedCv) {
      try {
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
  "graduationYear": "4-digit graduation year or In Progress (Expected YYYY)",
  "studyGapYears": "Crisp study gap summary relative to ${currentYear} (e.g. 2 years — employed full-time)",
  "degreeCompletionStatus": "e.g. Completed or In Progress (6 Semesters Completed) if ongoing",
  "workExperienceRoles": ["Up to 5 concise work/internship roles with duration"],
  "technicalSkills": ["Up to 8 core technical, analytical, or domain skills"],
  "recommendedLevel": "Logical next degree level (e.g. Master's or Bachelor's)"
}`;

        const cvParts: Array<
          { text: string } | { inlineData: { mimeType: string; data: string } }
        > = [{ text: cvPrompt }];
        const builtCvParts = buildGeminiDocumentParts(typedCv, 'STUDENT CV / RESUME', {
          docxTextExtractor: extractPlainTextFromDocxBase64,
          maxPages: MAX_TRANSCRIPT_PAGES_PER_BATCH,
        });
        if (builtCvParts.length === 0) {
          throw new Error('CV file payload was empty after decoding.');
        }
        cvParts.push(...builtCvParts);
        cvPartial = await runJsonProfileCall(cvParts);
      } catch (err: unknown) {
        const failure = classifyExtractionFailure('CV / Resume', err);
        console.warn(`Stage 1 Step A (CV) failed: ${failure.detail}`);
        failures.push(failure);
      }
    }

    // ------------------------------------------------------------------------
    // STEP B — EXTRACT MULTI-DMC / TRANSCRIPT IN SAFE 3-PAGE PACED BATCHES
    // ------------------------------------------------------------------------
    let transcriptPartial: PartialExtractedProfile | null = null;
    if (hasTranscriptFile) {
      const transcriptBasePrompt = `You are an international credential evaluator for Zynome Scholar.
Extract a compact JSON academic summary from the provided Academic Transcript / Semester DMC pages.
If the uploaded DMCs cover fewer than 8 semesters (e.g. Semesters 1–6 or 1–7 for a final-year / ongoing student), extract all completed courses, credits, and cumulative CGPA so far, and explicitly set "degreeCompletionStatus" to "In Progress (X Semesters Completed)" (replacing X with the highest completed semester shown).
If a field is not visible on these pages, omit it or return an empty string/array — NEVER invent data.
CURRENT YEAR: ${currentYear}
TOTAL UPLOADED DMC FILES: ${validTranscriptFiles.length}

Return strictly valid JSON with these optional keys:
{
  "studentName": "Full student name if shown",
  "degreeTitle": "Exact degree title & major if shown",
  "university": "Awarding institution name & country if shown",
  "cgpaOrPercentage": "Exact cumulative CGPA and/or percentage marks so far if shown (e.g. 3.45/4.00 or 78.5%)",
  "gradingScale": "Original grading scale (e.g. 4.0 GPA, 100% Marks, 10.0 CGPA)",
  "graduationYear": "4-digit graduation/conferral year or In Progress (Expected YYYY)",
  "degreeCompletionStatus": "Completed OR In Progress (X Semesters Completed)",
  "topSubjectsWithCredits": ["Up to 8 major subject clusters or core courses with credits/ECTS from these pages"],
  "recommendedLevel": "Logical next study level (e.g. Master's Direct Consecutive)",
  "estimatedGermanGrade": "Estimated German Modified Bavarian grade if computable (e.g. 1.85 Gut)",
  "totalEctsEstimate": 180
}`;

      const batches = buildTranscriptExtractionBatches(validTranscriptFiles, {
        maxPagesPerBatch: MAX_TRANSCRIPT_PAGES_PER_BATCH,
        docxTextExtractor: extractPlainTextFromDocxBase64,
      });
      const chunkResults: PartialExtractedProfile[] = [];

      for (const batch of batches) {
        try {
          const batchParts: Array<
            { text: string } | { inlineData: { mimeType: string; data: string } }
          > = [
            {
              text: `${transcriptBasePrompt}\n\nNOTE: This is batch ${batch.batchIndex} of ${batch.totalBatches} (${batch.label}). Extract all subjects, credits, semester numbers, and cumulative grades visible here.`,
            },
            ...batch.parts,
          ];
          const chunkData = await runJsonProfileCall(batchParts);
          chunkResults.push(chunkData);
        } catch (err: unknown) {
          const failure = classifyExtractionFailure(
            `DMC Batch ${batch.batchIndex}/${batch.totalBatches} (${batch.label})`,
            err,
          );
          console.warn(`Stage 1 Step B (${batch.label}) failed: ${failure.detail}`);
          failures.push(failure);
        }
      }

      if (chunkResults.length > 0) {
        transcriptPartial = mergeTranscriptChunkExtractions(chunkResults);
      }
    }

    // ------------------------------------------------------------------------
    // STEP C — MERGE & GRACEFUL PARTIAL FALLBACK OR TRANSPARENT ERROR
    // ------------------------------------------------------------------------
    const hasAnySuccess = Boolean(cvPartial || transcriptPartial || savedEvalProfile);
    if (!hasAnySuccess) {
      const primaryFailure = failures[0];
      const statusCode =
        failures.find((f) => f.statusCode === 401 || f.statusCode === 403)?.statusCode ??
        failures.find((f) => f.statusCode === 429)?.statusCode ??
        failures.find((f) => f.statusCode === 503)?.statusCode ??
        primaryFailure?.statusCode ??
        500;
      const transparentError = formatTransparentExtractionError(failures);
      console.error(`course-finder/extract-profile failed (${statusCode}): ${transparentError}`);
      return res.status(statusCode).json({
        error: transparentError,
        code: primaryFailure?.code || 'EXTRACTION_FAILED',
        rateLimited: statusCode === 429 || statusCode === 503,
        details: failures,
      });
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
      const failedSummary = formatTransparentExtractionError(failures);
      partialWarning = `Proceeded using your ${succeededLabels.join(' + ')} — partial document warning: ${failedSummary}`;
    }

    res.json({
      compactProfile,
      modelUsed: Array.from(modelsUsed).join(' + ') || 'instant-saved-eval',
      partialWarning,
    });
  } catch (err: unknown) {
    const { statusCode, body } = formatErrorResponse(err);
    if (statusCode >= 500) {
      console.error(`course-finder/extract-profile failed (${statusCode}): ${body.error}`);
    }
    res.status(statusCode).json(body);
  }
});

// ============================================================================
// STAGE 2: FAST 2-BATCH COURSE & UNIVERSITY EXPANSION (COMPACT PROFILE JSON)
// ============================================================================
app.post('/api/course-finder/recommend', async (req, res) => {
  try {
    const {
      compactProfile = null,
      transcriptFile,
      cvFile,
      savedEvaluationSummary,
      filters,
      batchMode = 'batch-1',
      expandMore = false,
      excludePairs = [],
      existingProfile = null,
    } = req.body ?? {};

    const hasCompactProfile = Boolean(compactProfile && compactProfile.degreeTitle);
    const hasTranscriptFile = Boolean(
      transcriptFile &&
        (transcriptFile.extractedText ||
          (Array.isArray(transcriptFile.compressedPages) &&
            transcriptFile.compressedPages.length > 0) ||
          (transcriptFile.dataBase64 && transcriptFile.mimeType)),
    );
    const hasSavedEval = Boolean(savedEvaluationSummary && savedEvaluationSummary.studentName);
    const hasTranscript = hasTranscriptFile || hasSavedEval;
    const hasCv = Boolean(
      cvFile &&
        (cvFile.extractedText ||
          (Array.isArray(cvFile.compressedPages) && cvFile.compressedPages.length > 0) ||
          (cvFile.dataBase64 && cvFile.mimeType)),
    );
    const hasExistingProfile = Boolean(existingProfile && existingProfile.degreeAndMarks);

    if (!hasCompactProfile && !hasTranscript && !hasCv && !hasExistingProfile) {
      return res.status(400).json({
        error:
          'Upload an Academic Transcript / Marksheet, a CV / Resume, or import a saved evaluation to run Course & Country Eligibility Finder.',
      });
    }

    const targetCountries: string[] = Array.isArray(filters?.targetCountries)
      ? filters.targetCountries.map((c: unknown) => String(c || '').trim()).filter(Boolean)
      : [];

    if (targetCountries.length === 0) {
      return res.status(400).json({
        error: 'Select at least one target country before searching for eligible courses.',
      });
    }

    const studyLevel = String(filters?.studyLevel || 'auto');
    const englishRequirement = String(filters?.englishRequirement || 'ielts-available');
    const institutionType = String(filters?.institutionType || 'all');

    const effectiveBatchMode: 'batch-1' | 'batch-2' | 'expand-more' =
      expandMore || batchMode === 'expand-more'
        ? 'expand-more'
        : batchMode === 'batch-2'
          ? 'batch-2'
          : 'batch-1';

    const intakeMode: 'transcript-only' | 'cv-only' | 'combined' =
      (compactProfile?.intakeMode as 'transcript-only' | 'cv-only' | 'combined') ||
      (hasTranscript && hasCv
        ? 'combined'
        : hasTranscript
          ? 'transcript-only'
          : hasCv
            ? 'cv-only'
            : (existingProfile?.intakeMode as 'transcript-only' | 'cv-only' | 'combined') ||
              'combined');

    const cleanExcludePairs: string[] = Array.isArray(excludePairs)
      ? excludePairs
          .map((p: unknown) => String(p || '').trim())
          .filter(Boolean)
          .slice(0, 320)
      : [];

    const keys = getRequestKeyPool(req);
    const parts: Array<
      { text: string } | { inlineData: { mimeType: string; data: string } }
    > = [];

    const modeGuidance =
      intakeMode === 'transcript-only'
        ? 'MODE: TRANSCRIPT-ONLY. Prioritize consecutive degree programs with maximum subject-credit (ECTS) overlap and realistic grade cutoffs matching the student transcript.'
        : intakeMode === 'cv-only'
          ? 'MODE: CV-ONLY. Prioritize work-experience-aligned and conversion programs (e.g., M.Sc. Management, MBA, Engineering Management, Project Management, Computing Conversion, Applied Data Analytics) suited to the graduation timeline, study gap, and career trajectory.'
          : 'MODE: TRANSCRIPT + CV COMBINED. Blend verified academic subject credits & grades with professional experience, internships, and technical tools to unlock both specialized consecutive programs and strong interdisciplinary/management options.';

    const levelLabel =
      studyLevel === 'bachelor-foundation'
        ? "Bachelor's / Foundation / International Year One"
        : studyLevel === 'master'
          ? "Master's (Direct Consecutive & Conversion)"
          : 'Auto-Detect Next Logical Academic Level from the profile';

    const englishGuidance =
      englishRequirement === 'moi-only'
        ? 'STRICT ENGLISH RULE: ONLY recommend universities and programs that realistically accept Medium of Instruction (MOI) / IELTS waivers or offer Without-IELTS admission pathways. Put "MOI Accepted" or "No IELTS" in englishOrMoi and set moiAccepted=true.'
        : 'ENGLISH RULE: IELTS / PTE / TOEFL is available; include both standard IELTS/PTE programs and MOI-friendly options where applicable.';

    const institutionGuidance =
      institutionType === 'public-low-tuition'
        ? 'INSTITUTION RULE: Prioritize Public / Low-Tuition universities (e.g., German/Austrian/Italian/Nordic/Malaysian public institutions).'
        : institutionType === 'private-fast-track'
          ? 'INSTITUTION RULE: Prioritize Private / Fast-Track / Rolling-Intake pathway universities suited for flexible entry or gap justification.'
          : 'INSTITUTION RULE: Include a balanced mix of Public and Private universities across the selected countries.';

    const currentYear = new Date().getFullYear();

    const volumeInstruction =
      effectiveBatchMode === 'batch-1'
        ? `STAGE 2 — BATCH 1 (TOP HIGHEST-ELIGIBILITY PROGRAMS): Return **8 to 10 distinct highest-eligibility degree programs** spanning the selected target countries, and **6 to 8 matching real universities under each program**, sorted strictly descending by \`eligibilityScore\` (55–99) and \`universityMatchScore\` (55–99).`
        : `STAGE 2 — ${effectiveBatchMode === 'batch-2' ? 'BATCH 2 (COMPLEMENTARY PROGRAMS)' : 'EXPANSION SCAN'}: Return **8 to 10 ADDITIONAL distinct eligible degree programs** across the selected countries, with **6 to 8 matching real universities under each program**, sorted strictly descending by \`eligibilityScore\` (50–99).
CRITICAL EXCLUSION LIST — DO NOT REPEAT ANY OF THESE ALREADY-SHOWN "Program || University" PAIRS OR DUPLICATE THE SAME PROGRAM TITLES:
${cleanExcludePairs.join('\n') || 'None'}
Discover fresh adjacent specializations, regional public universities, interdisciplinary tracks, and conversion pathways across all selected countries.`;

    const prompt = `You are a senior international admissions counselor for Zynome Scholar running a fast, structured multi-country course & university eligibility scan.

${modeGuidance}
TARGET COUNTRIES (ONLY recommend universities strictly inside these countries): ${targetCountries.join(', ')}
TARGET STUDY LEVEL: ${levelLabel}
${englishGuidance}
${institutionGuidance}
CURRENT YEAR FOR STUDY GAP CALCULATION: ${currentYear}

${
  hasCompactProfile
    ? `COMPACT STAGE-1 APPLICANT PROFILE (VERIFIED JSON — NO RAW FILES NEEDED):\n${JSON.stringify(compactProfile)}\n`
    : ''
}
${
  !hasCompactProfile && hasSavedEval
    ? `IMPORTED EVALUATION RECORD:\n${JSON.stringify(savedEvaluationSummary)}\n`
    : ''
}
${
  !hasCompactProfile && hasExistingProfile
    ? `PREVIOUSLY DETECTED STUDENT PROFILE:\n${JSON.stringify(existingProfile)}\n`
    : ''
}

${volumeInstruction}

CONCISE HIGH-DENSITY OUTPUT RULES (CRITICAL — FAST & ZERO TRUNCATION):
1. Populate \`detectedProfile\` cleanly from the applicant profile. If the student's degree is ongoing/incomplete (e.g., 6 or 7 semesters completed out of 8), preserve \`degreeCompletionStatus\` (e.g., "In Progress (6 Semesters Completed)") and match upcoming Master's/Bachelor's programs accepting provisional / final-year applications.
2. Realistic Admissions Filtering: If the applicant has modest grades (<65% / <2.8 CGPA / worse than German 2.5) OR an unexplained multi-year gap (>3 years), elevate realistic high-acceptance universities, conversion degrees, and pathway programs instead of unattainable NC-restricted cutoffs.
3. For each program provide:
   - \`programTitle\`: Distinct degree cluster title (e.g., "M.Sc. Computer Science & Distributed Systems")
   - \`eligibilityScore\`: Integer 50–99 (sorted strictly descending)
   - \`degreeLevel\`: Short tag (e.g., "Master's (Direct)" or "Master's (Conversion)")
   - \`whyYouQualify\`: EXACTLY 2 crisp, evidence-backed bullet strings (max 135 chars each) citing specific subjects, marks, or work roles from the profile.
   - \`universities\`: 6 to 8 concise real university objects strictly inside the selected target countries:
     - \`universityName\`: Official university name
     - \`programTitle\`: Specific degree title offered at that exact university
     - \`country\`: Must match one of the selected countries
     - \`institutionType\`: "Public" or "Private"
     - \`englishOrMoi\`: Max 24 chars (e.g., "IELTS 6.5", "MOI Accepted", "No IELTS")
     - \`cutoffAndTuition\`: Max 34 chars (e.g., "Cutoff 2.5 · €0 Tuition", "Min 55% · £16,450/yr")
     - \`intake\`: Max 18 chars (e.g., "Oct / Apr", "Sep / Jan")
     - \`universityMatchScore\`: Integer 50–99 (sorted strictly descending inside each program)
     - \`minGradeCutoff\`: Short cutoff value (e.g., "2.50", "2:2", "24/30")
     - \`admissionType\`: "nc-free", "nc-restricted", or "auto"

Return strictly valid compact JSON matching { "detectedProfile": { "studentName", "degreeAndMarks", "graduationYear", "studyGapSummary", "degreeCompletionStatus", "keyStrengths": [], "workExperienceSummary", "recommendedLevel", "estimatedGermanGrade", "totalEctsEstimate" }, "recommendations": [ { "programTitle", "eligibilityScore", "degreeLevel", "whyYouQualify": [], "studyGapOrMoiNote", "universities": [ { "universityName", "programTitle", "country", "institutionType", "englishOrMoi", "cutoffAndTuition", "intake", "universityMatchScore", "minGradeCutoff", "admissionType" } ] } ] } without markdown fences.`;

    parts.push({ text: prompt });

    // Only attach document payloads if Stage 1 compactProfile was NOT supplied (legacy fallback)
    if (!hasCompactProfile && effectiveBatchMode === 'batch-1') {
      if (hasTranscriptFile) {
        appendUploadedDocParts(parts, transcriptFile, 'ACADEMIC TRANSCRIPT');
      }
      if (hasCv) {
        appendUploadedDocParts(parts, cvFile, 'CV / RESUME');
      }
    }

    const usesMultimodal = parts.some((p) => 'inlineData' in p);

    const { result: response, modelUsed } = await executeWithKeyRotationAndModelCascade({
      keys,
      tiers: usesMultimodal ? MULTIMODAL_CASCADE_TIERS : DEFAULT_CASCADE_TIERS,
      runAttempt: ({ apiKey, model }) =>
        createGeminiClient(apiKey).models.generateContent({
          model,
          contents: [{ role: 'user', parts }],
          config: buildSafeModelConfig(model, {
            responseMimeType: 'application/json',
            temperature: effectiveBatchMode === 'batch-1' ? 0.25 : 0.35,
            maxOutputTokens: 16384,
          }),
        }),
    });

    const parsed = safeParseLlmJson<Record<string, unknown>>(response.text ?? '{}');
    const rawProfile = (parsed.detectedProfile as Record<string, unknown>) || {};
    const rawRecs = Array.isArray(parsed.recommendations) ? parsed.recommendations : [];
    const excludedSet = new Set(cleanExcludePairs.map((p) => p.toLowerCase()));
    const batchStamp = Date.now().toString(36);

    const normalizedRecs = rawRecs
      .map((rec: Record<string, unknown>, pIdx: number) => {
        const progTitle = String(rec.programTitle || `Recommended Program ${pIdx + 1}`).trim();
        const progScore = Math.max(
          45,
          Math.min(
            99,
            Math.round(Number(rec.eligibilityScore ?? rec.matchPercent) || 75),
          ),
        );
        const rawUnis = Array.isArray(rec.universities) ? rec.universities : [];

        let unis = rawUnis
          .map((u: Record<string, unknown>, uIdx: number) => {
            const uniName = String(u.universityName || '').trim();
            if (!uniName) return null;
            const specificTitle = String(u.programTitle || progTitle).trim();
            const pairKey = `${specificTitle.toLowerCase()} || ${uniName.toLowerCase()}`;
            const clusterPairKey = `${progTitle.toLowerCase()} || ${uniName.toLowerCase()}`;
            if (excludedSet.has(pairKey) || excludedSet.has(clusterPairKey)) {
              return null;
            }

            const rawType = String(u.institutionType || '').toLowerCase();
            const rawAdm = String(u.admissionType || '').toLowerCase();
            const englishOrMoi = sanitizeConciseTagServer(
              u.englishOrMoi ?? u.englishAndCutoff,
              32,
              'Check Portal',
            );
            const cutoffAndTuition = sanitizeConciseTagServer(
              u.cutoffAndTuition ?? u.tuitionAndIntakes,
              44,
              'Check Portal',
            );
            const intake = sanitizeConciseTagServer(u.intake, 22, 'Sep / Oct');
            const uniScore = Math.max(
              45,
              Math.min(
                99,
                Math.round(Number(u.universityMatchScore) || progScore),
              ),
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
              institutionType: rawType.includes('priv')
                ? ('Private' as const)
                : ('Public' as const),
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
                  ? rawAdm
                  : ('auto' as const),
            };
          })
          .filter((item): item is NonNullable<typeof item> => item !== null)
          .sort((a, b) => b.universityMatchScore - a.universityMatchScore);

        if (englishRequirement === 'moi-only') {
          unis = unis.filter((u) => u.moiAccepted);
        }
        if (institutionType === 'public-low-tuition') {
          const pub = unis.filter((u) => u.institutionType === 'Public');
          if (pub.length > 0) unis = pub;
        } else if (institutionType === 'private-fast-track') {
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
          studyGapOrMoiNote: rec.studyGapOrMoiNote
            ? String(rec.studyGapOrMoiNote).trim()
            : '',
          universities: unis.slice(0, 10),
        };
      })
      .filter((r) => r.universities.length > 0)
      .sort((a, b) => b.matchPercent - a.matchPercent)
      .map((r, idx) => ({ ...r, rank: idx + 1 }));

    const fallbackDegreeAndMarks = compactProfile
      ? [
          compactProfile.degreeTitle,
          compactProfile.cgpaOrPercentage
            ? `${compactProfile.cgpaOrPercentage}${compactProfile.gradingScale ? ` (${compactProfile.gradingScale})` : ''}`
            : '',
        ]
          .filter(Boolean)
          .join(' · ')
      : '';

    const fallbackStrengths = compactProfile
      ? [
          ...(Array.isArray(compactProfile.topSubjectsWithCredits)
            ? compactProfile.topSubjectsWithCredits
            : []),
          ...(Array.isArray(compactProfile.technicalSkills) ? compactProfile.technicalSkills : []),
        ].slice(0, 6)
      : [];

    res.json({
      result: {
        generatedAt: new Date().toISOString(),
        fromCache: false,
        modelUsed,
        filtersApplied: {
          targetCountries,
          studyLevel,
          englishRequirement,
          institutionType,
        },
        compactProfile: compactProfile || undefined,
        detectedProfile: {
          studentName: String(
            rawProfile.studentName ||
              compactProfile?.studentName ||
              existingProfile?.studentName ||
              savedEvaluationSummary?.studentName ||
              'Applicant',
          ),
          degreeAndMarks: String(
            rawProfile.degreeAndMarks ||
              fallbackDegreeAndMarks ||
              existingProfile?.degreeAndMarks ||
              savedEvaluationSummary?.programTitle ||
              'Academic Qualification Detected',
          ),
          graduationYear: String(
            rawProfile.graduationYear ||
              compactProfile?.graduationYear ||
              existingProfile?.graduationYear ||
              'Not specified',
          ),
          studyGapSummary: String(
            rawProfile.studyGapSummary ||
              compactProfile?.studyGapYears ||
              existingProfile?.studyGapSummary ||
              'Minimal / Verified',
          ),
          degreeCompletionStatus: rawProfile.degreeCompletionStatus
            ? String(rawProfile.degreeCompletionStatus).trim()
            : compactProfile?.degreeCompletionStatus ||
              existingProfile?.degreeCompletionStatus ||
              undefined,
          keyStrengths:
            Array.isArray(rawProfile.keyStrengths) && rawProfile.keyStrengths.length > 0
              ? rawProfile.keyStrengths.map(String).filter(Boolean).slice(0, 6)
              : fallbackStrengths.length > 0
                ? fallbackStrengths
                : Array.isArray(existingProfile?.keyStrengths)
                  ? existingProfile.keyStrengths
                  : [],
          workExperienceSummary: String(
            rawProfile.workExperienceSummary ||
              (Array.isArray(compactProfile?.workExperienceRoles) &&
              compactProfile.workExperienceRoles.length > 0
                ? compactProfile.workExperienceRoles.join('; ')
                : '') ||
              existingProfile?.workExperienceSummary ||
              (intakeMode === 'transcript-only'
                ? 'Academic Transcript-Only Assessment'
                : 'Extracted from CV'),
          ),
          recommendedLevel: String(
            rawProfile.recommendedLevel ||
              compactProfile?.recommendedLevel ||
              existingProfile?.recommendedLevel ||
              "Master's",
          ),
          intakeMode,
          estimatedGermanGrade: rawProfile.estimatedGermanGrade
            ? String(rawProfile.estimatedGermanGrade)
            : compactProfile?.estimatedGermanGrade || existingProfile?.estimatedGermanGrade,
          totalEctsEstimate:
            Number(rawProfile.totalEctsEstimate) ||
            compactProfile?.totalEctsEstimate ||
            existingProfile?.totalEctsEstimate ||
            undefined,
        },
        recommendations: normalizedRecs,
        sourceEvaluationId: savedEvaluationSummary?.id || undefined,
      },
      modelUsed,
    });
  } catch (err: unknown) {
    const { statusCode, body } = formatErrorResponse(err);
    if (statusCode >= 500) {
      console.error(`course-finder/recommend failed (${statusCode}): ${body.error}`);
    }
    res.status(statusCode).json(body);
  }
});

async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Zynome Scholar server running on http://localhost:${PORT}`);
  });
}

startServer();
