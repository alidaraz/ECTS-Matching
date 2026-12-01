import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  FileCheck2,
  FilePenLine,
  FileText,
  FolderCheck,
  Loader2,
  Plus,
  Printer,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  UploadCloud,
} from 'lucide-react';
import { getBackupGeminiKeysHeader } from '../utils/apiKeys';
import {
  auditVerifiedReceiptsCited,
  buildDossierFromSavedEvaluation,
  countWords,
  createSampleLetterStudioSession,
  getDefaultSelectedUniversityIds,
  getTierBadgeCopy,
  scanForAiCliches,
} from '../utils/letterStudioEngine';
import {
  buildCleanPlainTextLetter,
  downloadCleanWordDoc,
  exportCleanLetterPdf,
} from '../utils/letterStudioExport';
import {
  LETTER_FORMAT_OPTIONS,
  type ExtractedLetterDossier,
  type ExtractedTargetUniversity,
  type GeneratedUniversityLetter,
  type LetterFormat,
  type LetterRefinementAction,
  type LetterUniversityTier,
  type StudioUploadedFile,
} from '../types/letterStudio';
import type { EvaluationReport } from '../types/evaluation';

interface LetterStudioViewProps {
  savedEvaluations: EvaluationReport[];
  autoLoadDemo?: boolean;
  onBackHome: () => void;
}

const REFINEMENT_ACTIONS: Array<{
  id: LetterRefinementAction;
  label: string;
}> = [
  { id: 're-humanize', label: 'Re-Humanize / Vary Structure' },
  { id: 'emphasize-experience', label: 'Emphasize Work Experience' },
  { id: 'more-research', label: 'Make More Research-Focused' },
  { id: 'shorten-one-page', label: 'Shorten to 1 Page' },
];

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function readFileAsBase64(file: File): Promise<StudioUploadedFile> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const commaIdx = result.indexOf(',');
      const base64 = commaIdx >= 0 ? result.slice(commaIdx + 1) : result;
      resolve({
        id: `file-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        name: file.name,
        mimeType: file.type || 'application/pdf',
        sizeBytes: file.size,
        dataBase64: base64,
      });
    };
    reader.onerror = () => reject(new Error(`Could not read ${file.name}`));
    reader.readAsDataURL(file);
  });
}

function ensureSignOffHasName(signOff: string, fullName: string): string {
  const cleanSignOff = (signOff || 'Sincerely,').trim();
  const cleanName = (fullName || '').trim();
  if (!cleanName) return cleanSignOff;
  if (cleanSignOff.toLowerCase().includes(cleanName.toLowerCase())) {
    return cleanSignOff;
  }
  return `${cleanSignOff}\n${cleanName}`;
}

function scrubClichesClient(text: string): string {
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
  let out = text;
  for (const [pattern, replacement] of replacements) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

export const LetterStudioView: React.FC<LetterStudioViewProps> = ({
  savedEvaluations,
  autoLoadDemo = false,
  onBackHome,
}) => {
  const [stage, setStage] = useState<'intake' | 'studio'>('intake');

  // Input 1: Master PDF OR Saved Evaluation
  const [masterPdfFile, setMasterPdfFile] = useState<StudioUploadedFile | null>(null);
  const [selectedSavedEvalId, setSelectedSavedEvalId] = useState<string | null>(null);

  // Input 2: Supporting Docs
  const [supportingFiles, setSupportingFiles] = useState<StudioUploadedFile[]>([]);

  // Input 3: Document Format
  const [format, setFormat] = useState<LetterFormat>('motivation-letter');

  // Input 4: Target Intake & Custom Instructions
  const [targetIntake, setTargetIntake] = useState<string>('Winter Semester 2026/27');
  const [customInstructions, setCustomInstructions] = useState<string>('');

  // Extracted Dossier + Input 5: Shortlist Tier Filter
  const [dossier, setDossier] = useState<ExtractedLetterDossier | null>(null);
  const [includeHighRisk, setIncludeHighRisk] = useState<boolean>(false);
  const [selectedUniIds, setSelectedUniIds] = useState<string[]>([]);

  // Optional manual target university adder
  const [showAddUniForm, setShowAddUniForm] = useState<boolean>(false);
  const [customUniName, setCustomUniName] = useState<string>('');
  const [customProgramTitle, setCustomProgramTitle] = useState<string>('');
  const [customCountry, setCustomCountry] = useState<string>('Germany');
  const [customTier, setCustomTier] = useState<LetterUniversityTier>('SAFE');

  // Generated Letters & Studio Editor State
  const [letters, setLetters] = useState<GeneratedUniversityLetter[]>([]);
  const [activeUniversityId, setActiveUniversityId] = useState<string>('');
  const [showReceiptsDrawer, setShowReceiptsDrawer] = useState<boolean>(false);

  // Async Execution / Feedback States
  const [busyPass, setBusyPass] = useState<null | 'pass1' | 'pass2'>(null);
  const [refiningAction, setRefiningAction] = useState<LetterRefinementAction | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const masterInputRef = useRef<HTMLInputElement | null>(null);
  const supportingInputRef = useRef<HTMLInputElement | null>(null);

  // Auto-load sample demo session when ?studioDemo=1 is requested
  useEffect(() => {
    if (!autoLoadDemo) return;
    const demo = createSampleLetterStudioSession('motivation-letter');
    setDossier(demo.dossier);
    setSelectedUniIds(getDefaultSelectedUniversityIds(demo.dossier.universities, false));
    setLetters(demo.letters);
    setActiveUniversityId(demo.letters[0]?.universityId ?? '');
    setStage('studio');
  }, [autoLoadDemo]);

  const showToast = (msg: string) => {
    setToastMessage(msg);
    window.setTimeout(() => {
      setToastMessage((prev) => (prev === msg ? null : prev));
    }, 2800);
  };

  const handleLoadSampleDemo = () => {
    setErrorMessage(null);
    const demo = createSampleLetterStudioSession(format);
    setMasterPdfFile(null);
    setSelectedSavedEvalId(null);
    setSupportingFiles([]);
    setDossier(demo.dossier);
    setIncludeHighRisk(false);
    setSelectedUniIds(getDefaultSelectedUniversityIds(demo.dossier.universities, false));
    setLetters(demo.letters);
    setActiveUniversityId(demo.letters[0]?.universityId ?? '');
    setStage('studio');
  };

  const handleSelectSavedEvaluation = (report: EvaluationReport) => {
    setErrorMessage(null);
    setMasterPdfFile(null);
    setSelectedSavedEvalId(report.id);
    const built = buildDossierFromSavedEvaluation(report);
    setDossier(built);
    setIncludeHighRisk(false);
    setSelectedUniIds(getDefaultSelectedUniversityIds(built.universities, false));
  };

  const handleMasterPdfUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMessage(null);
    try {
      const encoded = await readFileAsBase64(file);
      setMasterPdfFile(encoded);
      setSelectedSavedEvalId(null);
      setDossier(null);
      setSelectedUniIds([]);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to read Master PDF.');
    } finally {
      e.target.value = '';
    }
  };

  const handleSupportingUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;
    setErrorMessage(null);
    try {
      const encodedList = await Promise.all(files.slice(0, 8).map(readFileAsBase64));
      setSupportingFiles((prev) => [...prev, ...encodedList].slice(0, 8));
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to read supporting files.');
    } finally {
      e.target.value = '';
    }
  };

  const handleToggleIncludeHighRisk = (checked: boolean) => {
    setIncludeHighRisk(checked);
    if (!dossier) return;
    const highRiskIds = dossier.universities
      .filter((u) => u.tier === 'HIGH_RISK')
      .map((u) => u.id);
    setSelectedUniIds((prev) => {
      if (checked) {
        return Array.from(new Set([...prev, ...highRiskIds]));
      }
      return prev.filter((id) => !highRiskIds.includes(id));
    });
  };

  const handleToggleUniversity = (uniId: string) => {
    setSelectedUniIds((prev) =>
      prev.includes(uniId) ? prev.filter((id) => id !== uniId) : [...prev, uniId],
    );
  };

  const handleAddCustomUniversity = (e: React.FormEvent) => {
    e.preventDefault();
    const uniName = customUniName.trim();
    const progTitle = customProgramTitle.trim();
    if (!uniName || !progTitle) return;

    const newUni: ExtractedTargetUniversity = {
      id: `custom-uni-${Date.now()}`,
      rank: (dossier?.universities.length ?? 0) + 1,
      universityName: uniName,
      programTitle: progTitle,
      country: customCountry.trim() || 'Germany',
      tier: customTier,
      readinessScore: customTier === 'SAFE' ? 92 : customTier === 'BORDERLINE' ? 78 : 55,
      riskFlags:
        customTier === 'BORDERLINE'
          ? ['Borderline ECTS / Syllabus Proof']
          : customTier === 'HIGH_RISK'
            ? ['Subject ECTS Deficit']
            : [],
      requiredModules: [],
      localGradeComparison: dossier?.applicant.localConvertedGrade || '',
      languageRequirement: 'IELTS 6.5 / CEFR B2',
      deadlineSummary: 'Check Official Portal',
    };

    if (dossier) {
      setDossier({
        ...dossier,
        universities: [...dossier.universities, newUni],
      });
      setSelectedUniIds((prev) => [...prev, newUni.id]);
      if (customTier === 'HIGH_RISK') setIncludeHighRisk(true);
    }

    setCustomUniName('');
    setCustomProgramTitle('');
    setShowAddUniForm(false);
  };

  const buildApiHeaders = (): Record<string, string> => ({
    'Content-Type': 'application/json',
    ...getBackupGeminiKeysHeader(),
  });

  const runPass1Extraction = async (): Promise<ExtractedLetterDossier | null> => {
    const hasMaster = Boolean(masterPdfFile);
    const hasBaseDossier = Boolean(dossier);
    if (!hasMaster && !hasBaseDossier) {
      setErrorMessage(
        'Upload your Zynome Master Evaluation PDF or select a saved evaluation from My Evaluations first.',
      );
      return null;
    }

    // If saved evaluation is loaded and no Master PDF or extra supporting files were added, reuse locally
    if (!hasMaster && hasBaseDossier && supportingFiles.length === 0) {
      return dossier;
    }

    setBusyPass('pass1');
    try {
      const resp = await fetch('/api/letter-studio/extract-dossier', {
        method: 'POST',
        headers: buildApiHeaders(),
        body: JSON.stringify({
          masterPdfFile,
          supportingFiles,
          baseDossier: hasMaster ? null : dossier,
        }),
      });
      const payload = await resp.json();
      if (!resp.ok) {
        throw new Error(payload?.error || 'Could not extract student dossier from uploaded files.');
      }
      const extracted = payload.dossier as ExtractedLetterDossier;
      setDossier(extracted);
      const defaultIds = getDefaultSelectedUniversityIds(extracted.universities, includeHighRisk);
      setSelectedUniIds(defaultIds);
      return extracted;
    } finally {
      setBusyPass(null);
    }
  };

  const handleExtractPreviewOnly = async () => {
    setErrorMessage(null);
    try {
      const extracted = await runPass1Extraction();
      if (extracted) {
        showToast(
          `Extracted ${extracted.universities.length} target ${
            extracted.universities.length === 1 ? 'university' : 'universities'
          } & ${extracted.evidenceReceipts.length} verified receipts.`,
        );
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Extraction failed.');
    }
  };

  const handleGenerateLetters = async () => {
    setErrorMessage(null);
    try {
      let workingDossier = dossier;
      const needsPass1 = Boolean(masterPdfFile && !dossier) || supportingFiles.length > 0;
      if (!workingDossier || needsPass1) {
        workingDossier = await runPass1Extraction();
      }
      if (!workingDossier) return;

      const effectiveSelectedIds =
        selectedUniIds.length > 0
          ? selectedUniIds.filter((id) => workingDossier!.universities.some((u) => u.id === id))
          : getDefaultSelectedUniversityIds(workingDossier.universities, includeHighRisk);

      if (effectiveSelectedIds.length === 0) {
        setErrorMessage(
          'Select at least one target university in Input 5 (or enable High-Risk universities) to generate letters.',
        );
        return;
      }

      setSelectedUniIds(effectiveSelectedIds);
      setBusyPass('pass2');

      const resp = await fetch('/api/letter-studio/generate-letters', {
        method: 'POST',
        headers: buildApiHeaders(),
        body: JSON.stringify({
          dossier: workingDossier,
          selectedUniversityIds: effectiveSelectedIds,
          format,
          targetIntake: targetIntake.trim(),
          customInstructions: customInstructions.trim(),
        }),
      });
      const payload = await resp.json();
      if (!resp.ok) {
        throw new Error(payload?.error || 'Failed to generate tailored university letters.');
      }

      const nextLetters = (payload.letters as GeneratedUniversityLetter[]).map((item) => ({
        ...item,
        signOff: ensureSignOffHasName(item.signOff, item.contactHeader?.fullName || ''),
      }));

      if (nextLetters.length === 0) {
        throw new Error('No letters were returned. Please verify your selected universities.');
      }

      setLetters(nextLetters);
      setActiveUniversityId(nextLetters[0].universityId);
      setStage('studio');
      showToast(
        `Generated ${nextLetters.length} tailored ${
          nextLetters.length === 1 ? 'letter' : 'letters'
        }.`,
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Letter generation failed.');
    } finally {
      setBusyPass(null);
    }
  };

  const activeLetter = useMemo(
    () => letters.find((l) => l.universityId === activeUniversityId) ?? letters[0] ?? null,
    [letters, activeUniversityId],
  );

  const updateActiveLetter = (
    updater: (prev: GeneratedUniversityLetter) => GeneratedUniversityLetter,
  ) => {
    if (!activeLetter) return;
    setLetters((prev) =>
      prev.map((item) =>
        item.universityId === activeLetter.universityId ? updater(item) : item,
      ),
    );
  };

  const activeWordCount = useMemo(
    () => (activeLetter ? countWords(activeLetter.body) : 0),
    [activeLetter],
  );

  const activeClicheScan = useMemo(() => {
    if (!activeLetter) return { count: 0, matches: [] };
    return scanForAiCliches(`${activeLetter.subjectLine}\n${activeLetter.body}`);
  }, [activeLetter]);

  const activeReceiptAudit = useMemo(() => {
    if (!activeLetter || !dossier) return { count: 0, matchedReceipts: [] };
    return auditVerifiedReceiptsCited(
      activeLetter.body,
      dossier,
      activeLetter.citedReceipts,
    );
  }, [activeLetter, dossier]);

  const handleOneClickRefine = async (action: LetterRefinementAction) => {
    if (!activeLetter || !dossier) return;
    setErrorMessage(null);
    setRefiningAction(action);
    try {
      const resp = await fetch('/api/letter-studio/refine-letter', {
        method: 'POST',
        headers: buildApiHeaders(),
        body: JSON.stringify({
          letter: activeLetter,
          dossier,
          action,
          customInstructions: customInstructions.trim(),
        }),
      });
      const payload = await resp.json();
      if (!resp.ok) {
        throw new Error(payload?.error || 'Refinement failed.');
      }
      const updated = payload.letter as GeneratedUniversityLetter;
      updateActiveLetter((prev) => ({
        ...prev,
        narrativeAngle: updated.narrativeAngle || prev.narrativeAngle,
        strategyApplied: updated.strategyApplied || prev.strategyApplied,
        subjectLine: updated.subjectLine || prev.subjectLine,
        body: updated.body || prev.body,
        citedReceipts: updated.citedReceipts || prev.citedReceipts,
        modelUsed: updated.modelUsed || prev.modelUsed,
      }));
      showToast('Letter refined with verified student facts preserved.');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Refinement failed.');
    } finally {
      setRefiningAction(null);
    }
  };

  const handleAutoScrubCliches = () => {
    if (!activeLetter) return;
    updateActiveLetter((prev) => ({
      ...prev,
      subjectLine: scrubClichesClient(prev.subjectLine),
      body: scrubClichesClient(prev.body),
    }));
    showToast('Replaced detected robotic phrases with direct language.');
  };

  const handleCopyCleanText = async () => {
    if (!activeLetter) return;
    const text = buildCleanPlainTextLetter(activeLetter);
    try {
      await navigator.clipboard.writeText(text);
      showToast('Clean applicant letter copied to clipboard (zero branding).');
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
      showToast('Clean applicant letter copied to clipboard.');
    }
  };

  const handleDownloadWord = () => {
    if (!activeLetter) return;
    const filename = downloadCleanWordDoc(activeLetter);
    showToast(`Downloaded ${filename}`);
  };

  const handleDownloadCleanPdf = () => {
    if (!activeLetter) return;
    const filename = exportCleanLetterPdf(activeLetter);
    showToast(`Saved clean A4 PDF: ${filename}`);
  };

  const safeCount = dossier
    ? dossier.universities.filter((u) => u.tier === 'SAFE').length
    : 0;
  const borderlineCount = dossier
    ? dossier.universities.filter((u) => u.tier === 'BORDERLINE').length
    : 0;
  const highRiskCount = dossier
    ? dossier.universities.filter((u) => u.tier === 'HIGH_RISK').length
    : 0;

  const canGenerate = Boolean(
    (masterPdfFile || dossier) &&
      !busyPass &&
      (dossier ? selectedUniIds.length > 0 : true),
  );

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 space-y-6">
      {/* Studio Top Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <button
            type="button"
            onClick={onBackHome}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-900 transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Back to Home</span>
          </button>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#0F172A]">
            SOP, Motivation Letter &amp; Cover Letter Studio
          </h1>
          <p className="text-sm text-slate-600 max-w-3xl">
            Generate humanized, receipt-backed, university-specific admission letters from your
            Zynome Master Evaluation PDF and supporting credentials — exported on clean applicant
            letterhead with zero platform branding.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {letters.length > 0 && (
            <div
              role="tablist"
              aria-label="Letter Studio Workspace Mode"
              className="inline-flex items-center rounded-xl border border-slate-200 bg-white p-1"
            >
              <button
                type="button"
                role="tab"
                aria-selected={stage === 'intake'}
                onClick={() => setStage('intake')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                  stage === 'intake'
                    ? 'bg-[#0F172A] text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                1. Intake &amp; Shortlist
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={stage === 'studio'}
                onClick={() => setStage('studio')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap inline-flex items-center gap-1.5 ${
                  stage === 'studio'
                    ? 'bg-[#0D9488] text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <span>2. Letter Studio</span>
                <span className="font-mono-tabular px-1.5 py-0.5 rounded bg-black/15 text-[11px]">
                  {letters.length}
                </span>
              </button>
            </div>
          )}

          {stage === 'intake' && (
            <button
              type="button"
              onClick={handleLoadSampleDemo}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border border-slate-300 bg-white text-xs sm:text-sm font-semibold text-slate-800 hover:bg-slate-50 transition-colors whitespace-nowrap"
            >
              <Sparkles className="w-4 h-4 text-[#0D9488]" aria-hidden="true" />
              <span>Load Sample Studio Demo</span>
            </button>
          )}
        </div>
      </div>

      {/* Inline Toast / Error Banners */}
      {toastMessage && (
        <div
          role="status"
          className="flex items-center gap-2.5 px-4 py-3 rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-900 text-sm font-medium"
        >
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" aria-hidden="true" />
          <span>{toastMessage}</span>
        </div>
      )}

      {errorMessage && (
        <div
          role="alert"
          className="flex items-start gap-2.5 px-4 py-3 rounded-xl border border-red-200 bg-red-50 text-red-900 text-sm"
        >
          <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{errorMessage}</span>
        </div>
      )}

      {/* 2-Pass Active Loading Banner */}
      {busyPass && (
        <div
          role="status"
          aria-live="polite"
          className="bg-white border border-teal-200 rounded-2xl p-6 space-y-4"
        >
          <div className="flex items-center gap-3">
            <Loader2 className="w-5 h-5 text-[#0D9488] animate-spin shrink-0" aria-hidden="true" />
            <div>
              <h2 className="text-sm font-bold text-[#0F172A]">
                {busyPass === 'pass1'
                  ? 'Pass 1 of 2 — Extracting Verifiable Facts, Courses & Shortlist Tiers'
                  : 'Pass 2 of 2 — Writing Tier-Aligned, Humanized University Letters'}
              </h2>
              <p className="text-xs text-slate-600">
                {busyPass === 'pass1'
                  ? 'Reading your Master Evaluation PDF and supporting documents with zero fabrication...'
                  : 'Tailoring distinct opening angles, defending borderline modules, and scanning against AI clichés...'}
              </p>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div
              className={`px-3.5 py-2.5 rounded-xl border flex items-center gap-2 ${
                busyPass === 'pass1'
                  ? 'border-teal-300 bg-teal-50/70 text-teal-950 font-semibold'
                  : 'border-emerald-200 bg-emerald-50 text-emerald-900 font-medium'
              }`}
            >
              {busyPass === 'pass1' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#0D9488]" />
              ) : (
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
              )}
              <span>Pass 1: Structured Fact &amp; Evidence Extraction</span>
            </div>
            <div
              className={`px-3.5 py-2.5 rounded-xl border flex items-center gap-2 ${
                busyPass === 'pass2'
                  ? 'border-teal-300 bg-teal-50/70 text-teal-950 font-semibold'
                  : 'border-slate-200 bg-slate-50 text-slate-500'
              }`}
            >
              {busyPass === 'pass2' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#0D9488]" />
              ) : (
                <FilePenLine className="w-3.5 h-3.5 text-slate-400" />
              )}
              <span>Pass 2: University-Specific Humanized Drafting</span>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* STAGE 1: STRUCTURED 5-INPUT INTAKE WORKSPACE                          */}
      {/* ===================================================================== */}
      {stage === 'intake' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-stretch">
            {/* INPUT 1: Master Evaluation PDF OR Saved Evaluation */}
            <section className="bg-white border border-slate-200 rounded-2xl p-6 flex flex-col justify-between gap-4">
              <div className="space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <span className="text-[11px] font-bold uppercase tracking-wider text-[#0D9488]">
                      Input 1 · Required
                    </span>
                    <h2 className="text-base font-bold text-[#0F172A] mt-0.5">
                      Zynome Master Evaluation PDF
                    </h2>
                    <p className="text-xs text-slate-600 mt-0.5">
                      Upload your exported Zynome Scholar Master PDF or import a saved evaluation in 1 click.
                    </p>
                  </div>
                  {(masterPdfFile || dossier) && (
                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-lg whitespace-nowrap">
                      <Check className="w-3.5 h-3.5" />
                      Ready
                    </span>
                  )}
                </div>

                <input
                  ref={masterInputRef}
                  type="file"
                  accept="application/pdf"
                  onChange={handleMasterPdfUpload}
                  tabIndex={-1}
                  aria-hidden="true"
                  className="hidden"
                  id="letter-studio-master-pdf"
                />

                <button
                  type="button"
                  onClick={() => masterInputRef.current?.click()}
                  className="w-full border border-dashed border-slate-300 hover:border-[#0D9488] rounded-xl p-5 text-center bg-slate-50/70 hover:bg-teal-50/30 transition-colors cursor-pointer"
                >
                  <UploadCloud className="w-6 h-6 text-[#0D9488] mx-auto mb-2" aria-hidden="true" />
                  <div className="text-sm font-semibold text-slate-900">
                    {masterPdfFile
                      ? `Uploaded: ${masterPdfFile.name}`
                      : 'Upload Zynome Master Evaluation PDF'}
                  </div>
                  <div className="text-xs text-slate-500 mt-0.5">
                    {masterPdfFile
                      ? `${formatBytes(masterPdfFile.sizeBytes)} · Click to replace PDF`
                      : 'Reads verified ECTS, converted grades, courses & university shortlist'}
                  </div>
                </button>

                {masterPdfFile && (
                  <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 text-xs">
                    <div className="flex items-center gap-2 min-w-0">
                      <FileCheck2 className="w-4 h-4 text-[#0D9488] shrink-0" />
                      <span className="font-medium text-slate-800 truncate">
                        {masterPdfFile.name}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={Boolean(busyPass)}
                        onClick={handleExtractPreviewOnly}
                        className="text-[#0D9488] hover:text-[#0F766E] font-semibold whitespace-nowrap"
                      >
                        Scan Shortlist Now
                      </button>
                      <button
                        type="button"
                        aria-label="Remove Master PDF"
                        onClick={() => {
                          setMasterPdfFile(null);
                          setDossier(null);
                          setSelectedUniIds([]);
                        }}
                        className="text-slate-400 hover:text-red-600 p-1"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* 1-Click Saved Evaluations Picker */}
              <div className="pt-3 border-t border-slate-100 space-y-2.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-700 inline-flex items-center gap-1.5">
                    <FolderCheck className="w-3.5 h-3.5 text-[#0D9488]" />
                    Or Select from My Evaluations (1-Click)
                  </span>
                  <span className="text-slate-400 font-mono-tabular">
                    {savedEvaluations.length} saved
                  </span>
                </div>

                {savedEvaluations.length === 0 ? (
                  <p className="text-xs text-slate-500 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2.5">
                    No saved evaluations yet. Upload a Zynome Master PDF above, save a report from
                    the Evaluation Engine, or click <strong>Load Sample Studio Demo</strong>.
                  </p>
                ) : (
                  <div className="space-y-1.5 max-h-44 overflow-y-auto pr-1">
                    {savedEvaluations.map((ev) => {
                      const isSelected = selectedSavedEvalId === ev.id;
                      const uniCount = ev.eligibilityAudit?.shortlist?.length ?? 0;
                      return (
                        <button
                          key={ev.id}
                          type="button"
                          onClick={() => handleSelectSavedEvaluation(ev)}
                          className={`w-full text-left px-3 py-2.5 rounded-xl border transition-colors flex items-center justify-between gap-3 ${
                            isSelected
                              ? 'border-[#0D9488] bg-teal-50/50 text-slate-900'
                              : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-800'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="text-xs font-bold truncate">{ev.studentName}</div>
                            <div className="text-[11px] text-slate-500 truncate">
                              {ev.programTitle} · {ev.metrics.totalConvertedCredits.toFixed(1)} ECTS ·{' '}
                              {ev.metrics.convertedLocalGradeLabel}
                            </div>
                          </div>
                          <span className="text-[11px] font-semibold font-mono-tabular px-2 py-0.5 rounded bg-slate-100 text-slate-700 shrink-0">
                            {uniCount} {uniCount === 1 ? 'uni' : 'unis'}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </section>

            {/* INPUT 2: Supporting Student Documents (Multi-File Dropzone) */}
            <section className="bg-white border border-slate-200 rounded-2xl p-6 flex flex-col justify-between gap-4">
              <div className="space-y-4">
                <div>
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    Input 2 · Optional Multi-File Upload
                  </span>
                  <h2 className="text-base font-bold text-[#0F172A] mt-0.5">
                    Supporting Student Documents
                  </h2>
                  <p className="text-xs text-slate-600 mt-0.5">
                    Drop CV/Resume, Degree Certificates, Experience Letters, Internships, Transcripts
                    or Awards together (PDF &amp; images) so letters cite real receipts.
                  </p>
                </div>

                <input
                  ref={supportingInputRef}
                  type="file"
                  accept="application/pdf,image/*"
                  multiple
                  onChange={handleSupportingUpload}
                  tabIndex={-1}
                  aria-hidden="true"
                  className="hidden"
                  id="letter-studio-supporting-docs"
                />

                <button
                  type="button"
                  onClick={() => supportingInputRef.current?.click()}
                  className="w-full border border-dashed border-slate-300 hover:border-[#0D9488] rounded-xl p-5 text-center bg-slate-50/70 hover:bg-teal-50/30 transition-colors cursor-pointer"
                >
                  <UploadCloud className="w-6 h-6 text-slate-500 mx-auto mb-2" aria-hidden="true" />
                  <div className="text-sm font-semibold text-slate-900">
                    Drop Supporting PDFs &amp; Images (Up to 8 Files)
                  </div>
                  <div className="text-xs text-slate-500 mt-0.5">
                    Degrees · Transcripts · Experience Letters · Internships · CV · Awards
                  </div>
                </button>
              </div>

              {supportingFiles.length > 0 ? (
                <ul className="space-y-1.5 max-h-44 overflow-y-auto pt-3 border-t border-slate-100">
                  {supportingFiles.map((file) => (
                    <li
                      key={file.id}
                      className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 text-xs"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <FileText className="w-4 h-4 text-[#0D9488] shrink-0" />
                        <span className="font-medium text-slate-800 truncate">{file.name}</span>
                        <span className="text-slate-400 font-mono-tabular shrink-0">
                          {formatBytes(file.sizeBytes)}
                        </span>
                      </div>
                      <button
                        type="button"
                        aria-label={`Remove ${file.name}`}
                        onClick={() =>
                          setSupportingFiles((prev) => prev.filter((item) => item.id !== file.id))
                        }
                        className="text-slate-400 hover:text-red-600 p-1 shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="pt-3 border-t border-slate-100">
                  <div className="text-xs text-slate-500 bg-slate-50 border border-slate-200 rounded-lg px-3.5 py-2.5">
                    Tip: Adding a CV and internship letter lets the studio weave exact employer
                    names, project metrics, and thesis scope into every university draft.
                  </div>
                </div>
              )}
            </section>
          </div>

          {/* INPUT 3: Document Format Selector */}
          <section className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4">
            <div>
              <span className="text-[11px] font-bold uppercase tracking-wider text-[#0D9488]">
                Input 3 · Document Format
              </span>
              <h2 className="text-base font-bold text-[#0F172A] mt-0.5">
                Choose Letter Format &amp; Academic Style
              </h2>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-stretch">
              {LETTER_FORMAT_OPTIONS.map((opt) => {
                const selected = format === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => setFormat(opt.id)}
                    className={`text-left rounded-xl border p-4 transition-colors flex flex-col justify-between gap-3 ${
                      selected
                        ? 'border-[#0D9488] bg-teal-50/50 ring-1 ring-[#0D9488]'
                        : 'border-slate-200 bg-white hover:bg-slate-50'
                    }`}
                  >
                    <div className="space-y-1.5">
                      <div className="text-sm font-bold text-[#0F172A] leading-snug">
                        {opt.title}
                      </div>
                      <div className="text-xs font-semibold text-[#0D9488]">{opt.styleLabel}</div>
                      <p className="text-xs text-slate-600 leading-relaxed pt-1">
                        {opt.description}
                      </p>
                    </div>
                    <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-[11px]">
                      <span className="text-slate-500">Target length</span>
                      <span className="font-semibold font-mono-tabular px-2 py-0.5 rounded bg-slate-100 text-slate-700">
                        {opt.wordRangeLabel}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </section>

          {/* INPUT 4 & INPUT 5 */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* INPUT 4: Target Intake & Custom Instructions */}
            <section className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl p-6 space-y-4">
              <div>
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Input 4 · Optional Guidance
                </span>
                <h2 className="text-base font-bold text-[#0F172A] mt-0.5">
                  Target Intake &amp; Custom Instructions
                </h2>
              </div>

              <div className="space-y-3">
                <div>
                  <label
                    htmlFor="letter-target-intake"
                    className="block text-xs font-semibold text-slate-700 mb-1"
                  >
                    Target Intake / Semester
                  </label>
                  <input
                    id="letter-target-intake"
                    type="text"
                    value={targetIntake}
                    onChange={(e) => setTargetIntake(e.target.value)}
                    placeholder="e.g., Winter Semester 2026/27"
                    className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0D9488] focus:border-[#0D9488]"
                  />
                </div>

                <div>
                  <label
                    htmlFor="letter-custom-instructions"
                    className="block text-xs font-semibold text-slate-700 mb-1"
                  >
                    Emphasis &amp; Personal Positioning Notes
                  </label>
                  <textarea
                    id="letter-custom-instructions"
                    rows={4}
                    value={customInstructions}
                    onChange={(e) => setCustomInstructions(e.target.value)}
                    placeholder="e.g., Highlight software engineering internship at NordicCloud, final-year thesis on Raft consensus, and focus on distributed systems labs."
                    className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0D9488] focus:border-[#0D9488]"
                  />
                </div>
              </div>
            </section>

            {/* INPUT 5: Shortlist Tier Filter */}
            <section className="lg:col-span-7 bg-white border border-slate-200 rounded-2xl p-6 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <span className="text-[11px] font-bold uppercase tracking-wider text-[#0D9488]">
                    Input 5 · Shortlist Tier Filter
                  </span>
                  <h2 className="text-base font-bold text-[#0F172A] mt-0.5">
                    Target Universities to Generate
                  </h2>
                  <p className="text-xs text-slate-600 mt-0.5">
                    Safe (90%+) &amp; Borderline (65%–89%) universities are selected automatically;
                    High-Risk (&lt;65%) stay unchecked unless enabled.
                  </p>
                </div>

                {dossier && (
                  <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={includeHighRisk}
                      onChange={(e) => handleToggleIncludeHighRisk(e.target.checked)}
                      className="w-4 h-4 rounded border-slate-300 text-[#0D9488] focus:ring-[#0D9488]"
                    />
                    <span>Include High-Risk / Deficit Universities ({highRiskCount})</span>
                  </label>
                )}
              </div>

              {!dossier ? (
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-5 text-xs text-slate-600 space-y-2">
                  <p className="font-semibold text-slate-800">
                    Shortlist auto-populates once you select a Saved Evaluation or scan your Master PDF.
                  </p>
                  <p>
                    Safe / Green (90%+) programs use <strong>Academic Alignment Mode</strong>, while
                    Borderline / Grey (65%–89%) programs automatically activate{' '}
                    <strong>Chance-Maximizing Defense Mode</strong> to neutralize NC, ECTS, or
                    dual-scale grade flags.
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  {/* Tier summary strip */}
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 pb-2 border-b border-slate-100">
                    <div className="flex flex-wrap items-center gap-3 font-mono-tabular">
                      <span className="text-emerald-800 font-semibold">Safe: {safeCount}</span>
                      <span>·</span>
                      <span className="text-slate-700 font-semibold">
                        Borderline: {borderlineCount}
                      </span>
                      <span>·</span>
                      <span className="text-red-700 font-semibold">High Risk: {highRiskCount}</span>
                    </div>
                    <span className="font-semibold text-[#0F172A] font-mono-tabular">
                      {selectedUniIds.length} selected for drafting
                    </span>
                  </div>

                  {/* University rows */}
                  <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                    {dossier.universities.map((uni) => {
                      const isChecked = selectedUniIds.includes(uni.id);
                      const badge = getTierBadgeCopy(uni.tier);
                      return (
                        <label
                          key={uni.id}
                          className={`flex items-start gap-3 p-3 rounded-xl border transition-colors cursor-pointer ${
                            isChecked
                              ? 'border-[#0D9488] bg-teal-50/35'
                              : 'border-slate-200 bg-white hover:bg-slate-50'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={() => handleToggleUniversity(uni.id)}
                            className="mt-1 w-4 h-4 rounded border-slate-300 text-[#0D9488] focus:ring-[#0D9488]"
                          />
                          <div className="flex-1 min-w-0 space-y-1">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="text-sm font-bold text-[#0F172A]">
                                #{uni.rank} {uni.universityName}
                              </span>
                              <span
                                className={`text-[10px] font-bold uppercase tracking-wide px-2 py-0.5 rounded border ${badge.toneClass}`}
                              >
                                {badge.shortLabel} · {uni.readinessScore}%
                              </span>
                            </div>
                            <div className="text-xs text-slate-600">
                              {uni.programTitle} · {uni.country}
                              {uni.localGradeComparison ? ` · ${uni.localGradeComparison}` : ''}
                            </div>
                            {uni.riskFlags.length > 0 && (
                              <div className="text-[11px] text-amber-800">
                                Risks to address: {uni.riskFlags.join(' · ')}
                              </div>
                            )}
                          </div>
                        </label>
                      );
                    })}
                  </div>

                  {/* Add Custom Target University */}
                  {!showAddUniForm ? (
                    <button
                      type="button"
                      onClick={() => setShowAddUniForm(true)}
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0D9488] hover:text-[#0F766E]"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Add Another Target University</span>
                    </button>
                  ) : (
                    <form
                      onSubmit={handleAddCustomUniversity}
                      className="p-3.5 rounded-xl border border-slate-200 bg-slate-50 space-y-2.5"
                    >
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <input
                          type="text"
                          required
                          value={customUniName}
                          onChange={(e) => setCustomUniName(e.target.value)}
                          placeholder="University name (e.g., RWTH Aachen)"
                          className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900"
                        />
                        <input
                          type="text"
                          required
                          value={customProgramTitle}
                          onChange={(e) => setCustomProgramTitle(e.target.value)}
                          placeholder="Program title (e.g., M.Sc. Data Science)"
                          className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900"
                        />
                      </div>
                      <div className="flex flex-wrap items-center gap-2.5">
                        <input
                          type="text"
                          value={customCountry}
                          onChange={(e) => setCustomCountry(e.target.value)}
                          placeholder="Country"
                          className="w-36 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900"
                        />
                        <select
                          value={customTier}
                          onChange={(e) => setCustomTier(e.target.value as LetterUniversityTier)}
                          className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                        >
                          <option value="SAFE">Safe (Green Strategy)</option>
                          <option value="BORDERLINE">Borderline (Chance-Boost Strategy)</option>
                          <option value="HIGH_RISK">High Risk (Bridge Defense)</option>
                        </select>
                        <button
                          type="submit"
                          className="px-3 py-1.5 rounded-lg bg-[#0F172A] text-white text-xs font-semibold hover:bg-slate-800"
                        >
                          Add University
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowAddUniForm(false)}
                          className="px-2.5 py-1.5 rounded-lg text-xs text-slate-600 hover:text-slate-900"
                        >
                          Cancel
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              )}
            </section>
          </div>

          {/* Bottom Generate CTA Bar */}
          <div className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-0.5">
              <div className="text-sm font-bold text-[#0F172A]">
                Ready for 2-Pass Humanized Letter Generation
              </div>
              <div className="text-xs text-slate-600">
                Each university receives a unique narrative opening, tier-specific strategy, 0
                blacklisted AI phrases, and clean brand-free portal export.
              </div>
            </div>

            <button
              type="button"
              disabled={!canGenerate}
              onClick={handleGenerateLetters}
              className="inline-flex items-center justify-center gap-2.5 px-6 py-3 rounded-xl bg-[#0F172A] text-white text-sm font-semibold hover:bg-slate-800 disabled:opacity-45 disabled:cursor-not-allowed transition-colors whitespace-nowrap"
            >
              {busyPass ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                  <span>{busyPass === 'pass1' ? 'Extracting Dossier...' : 'Drafting Letters...'}</span>
                </>
              ) : (
                <>
                  <span>
                    Generate{' '}
                    {dossier && selectedUniIds.length > 0
                      ? `${selectedUniIds.length} Tailored ${
                          selectedUniIds.length === 1 ? 'Letter' : 'Letters'
                        }`
                      : 'Tailored University Letters'}
                  </span>
                  <ArrowRight className="w-4 h-4 shrink-0" aria-hidden="true" />
                </>
              )}
            </button>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* STAGE 2: INTERACTIVE MULTI-UNIVERSITY LETTER STUDIO                   */}
      {/* ===================================================================== */}
      {stage === 'studio' && activeLetter && (
        <div className="space-y-5">
          {/* University Tabs */}
          <div
            role="tablist"
            aria-label="Shortlisted University Letters"
            className="flex flex-wrap items-stretch gap-2.5"
          >
            {letters.map((item) => {
              const isSelected = item.universityId === activeLetter.universityId;
              const badge = getTierBadgeCopy(item.tier);
              const wc = countWords(item.body);
              return (
                <button
                  key={item.universityId}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  onClick={() => {
                    setActiveUniversityId(item.universityId);
                    setShowReceiptsDrawer(false);
                  }}
                  className={`text-left px-4 py-3 rounded-xl border transition-colors min-w-[230px] flex-1 sm:flex-none ${
                    isSelected
                      ? 'border-[#0F172A] bg-[#0F172A] text-white'
                      : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-900'
                  }`}
                >
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-xs font-bold truncate">
                      #{item.rank} {item.universityName}
                    </span>
                    <span
                      className={`text-[11px] font-mono-tabular font-semibold shrink-0 ${
                        isSelected ? 'text-teal-300' : 'text-slate-500'
                      }`}
                    >
                      {wc}w
                    </span>
                  </div>
                  <div
                    className={`text-[11px] truncate mt-0.5 ${
                      isSelected ? 'text-slate-300' : 'text-slate-600'
                    }`}
                  >
                    {item.programTitle} · {item.country}
                  </div>
                  <div className="mt-2">
                    <span
                      className={`inline-block text-[10px] font-bold uppercase tracking-wide px-2 py-0.5 rounded border ${
                        isSelected
                          ? item.tier === 'SAFE'
                            ? 'border-emerald-400/50 bg-emerald-500/20 text-emerald-200'
                            : item.tier === 'BORDERLINE'
                              ? 'border-slate-500 bg-slate-800 text-slate-200'
                              : 'border-red-400/50 bg-red-500/20 text-red-200'
                          : badge.toneClass
                      }`}
                    >
                      {badge.shortLabel}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Human Authenticity & Strategy Audit Bar */}
          <section
            aria-label="Human Authenticity and Strategy Audit"
            className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {/* 1. Strategy Applied */}
              <div className="space-y-1">
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Strategy Applied
                </div>
                <p className="text-xs font-medium text-slate-800 leading-relaxed">
                  {activeLetter.strategyApplied}
                </p>
              </div>

              {/* 2. AI Cliché Scan */}
              <div className="space-y-1">
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  AI Cliché Scan
                </div>
                {activeClicheScan.count === 0 ? (
                  <div className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-lg">
                    <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span>0 Robotic Phrases</span>
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    <div className="inline-flex items-center gap-1.5 text-xs font-bold text-amber-900 bg-amber-50 border border-amber-300 px-2.5 py-1 rounded-lg">
                      <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                      <span>
                        {activeClicheScan.count}{' '}
                        {activeClicheScan.count === 1 ? 'Robotic Phrase' : 'Robotic Phrases'} Found
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[11px] text-amber-800">
                        Detected: {activeClicheScan.matches.join(', ')}
                      </span>
                      <button
                        type="button"
                        onClick={handleAutoScrubCliches}
                        className="text-[11px] font-semibold text-[#0D9488] underline hover:text-[#0F766E]"
                      >
                        Remove Clichés
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* 3. Verified Receipts Cited */}
              <div className="space-y-1">
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Verified Receipts Cited
                </div>
                <button
                  type="button"
                  aria-expanded={showReceiptsDrawer}
                  onClick={() => setShowReceiptsDrawer((v) => !v)}
                  className="inline-flex items-center gap-1.5 text-xs font-bold text-[#0F172A] bg-slate-100 hover:bg-slate-200/80 border border-slate-200 px-2.5 py-1 rounded-lg transition-colors font-mono-tabular"
                >
                  <span>{activeReceiptAudit.count} Verified Facts Cited</span>
                  {showReceiptsDrawer ? (
                    <ChevronUp className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5" />
                  )}
                </button>
                <div className="text-[11px] text-slate-500">
                  Course codes, companies, projects &amp; tools
                </div>
              </div>

              {/* 4. Narrative Angle */}
              <div className="space-y-1">
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Narrative Angle
                </div>
                <div className="text-xs font-semibold text-[#0D9488]">
                  {activeLetter.narrativeAngle}
                </div>
                <div className="text-[11px] text-slate-500 font-mono-tabular">
                  {activeWordCount} words ·{' '}
                  {LETTER_FORMAT_OPTIONS.find((f) => f.id === activeLetter.format)?.title}
                </div>
              </div>
            </div>

            {showReceiptsDrawer && activeReceiptAudit.matchedReceipts.length > 0 && (
              <div className="pt-3 border-t border-slate-100 flex flex-wrap gap-1.5">
                {activeReceiptAudit.matchedReceipts.map((receipt) => (
                  <span
                    key={receipt}
                    className="text-[11px] font-medium px-2 py-0.5 rounded-md bg-teal-50 border border-teal-200 text-teal-900"
                  >
                    {receipt}
                  </span>
                ))}
              </div>
            )}
          </section>

          {/* One-Click Refinement & Brand-Free Portal Export Toolbar */}
          <div className="bg-white border border-slate-200 rounded-2xl divide-y divide-slate-100">
            {/* Row 1: One-Click Refinements */}
            <div className="px-4 py-3 flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 mr-1">
                1-Click Refine:
              </span>
              {REFINEMENT_ACTIONS.map((btn) => {
                const isSpinning = refiningAction === btn.id;
                return (
                  <button
                    key={btn.id}
                    type="button"
                    disabled={Boolean(refiningAction)}
                    onClick={() => handleOneClickRefine(btn.id)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-800 disabled:opacity-50 transition-colors whitespace-nowrap"
                  >
                    {isSpinning ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-[#0D9488]" />
                    ) : (
                      <RefreshCw className="w-3 h-3 text-[#0D9488]" />
                    )}
                    <span>{btn.label}</span>
                  </button>
                );
              })}
            </div>

            {/* Row 2: Clean Portal Export (ZERO Zynome Branding) */}
            <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-3 bg-slate-50/60">
              <span className="text-xs font-medium text-slate-600">
                Portal-Ready Export · Clean Applicant Letterhead (Zero Zynome Branding)
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleCopyCleanText}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 transition-colors whitespace-nowrap"
                >
                  <Copy className="w-3.5 h-3.5 text-slate-600" aria-hidden="true" />
                  <span>Copy Text</span>
                </button>

                <button
                  type="button"
                  onClick={handleDownloadWord}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 transition-colors whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5 text-[#0D9488]" aria-hidden="true" />
                  <span>Download Word (.doc)</span>
                </button>

                <button
                  type="button"
                  onClick={handleDownloadCleanPdf}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#0F172A] hover:bg-slate-800 text-xs font-semibold text-white transition-colors whitespace-nowrap"
                >
                  <Printer className="w-3.5 h-3.5 text-teal-400" aria-hidden="true" />
                  <span>Print / Save Clean PDF</span>
                </button>
              </div>
            </div>
          </div>

          {/* Editable Clean Applicant Letterhead & Document Canvas */}
          <section
            aria-label="Editable Academic Letter Canvas"
            className="bg-white border border-slate-200 rounded-2xl shadow-xs overflow-hidden"
          >
            {/* Subtle portal-readiness header note */}
            <div className="px-6 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
              <span className="font-medium">
                Clean Applicant Letterhead · Ready for Direct Uni-Assist &amp; University Portal
                Submission (Zero Platform Branding)
              </span>
              <span className="font-mono-tabular font-semibold text-slate-700">
                Live Word Count: {activeWordCount} words
              </span>
            </div>

            <div className="p-6 sm:p-10 max-w-4xl mx-auto space-y-6">
              {/* Editable Applicant Contact Header */}
              <div className="pb-5 border-b border-slate-300 space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="letter-applicant-name"
                      className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1"
                    >
                      Applicant Full Name
                    </label>
                    <input
                      id="letter-applicant-name"
                      type="text"
                      value={activeLetter.contactHeader.fullName}
                      onChange={(e) =>
                        updateActiveLetter((prev) => ({
                          ...prev,
                          contactHeader: { ...prev.contactHeader, fullName: e.target.value },
                        }))
                      }
                      className="w-full rounded-lg border border-slate-200 px-3 py-1.5 text-base font-bold text-[#0F172A] font-serif focus:outline-none focus:ring-2 focus:ring-[#0D9488]"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="letter-date"
                      className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1"
                    >
                      Date
                    </label>
                    <input
                      id="letter-date"
                      type="text"
                      value={activeLetter.contactHeader.dateLabel}
                      onChange={(e) =>
                        updateActiveLetter((prev) => ({
                          ...prev,
                          contactHeader: { ...prev.contactHeader, dateLabel: e.target.value },
                        }))
                      }
                      className="w-full rounded-lg border border-slate-200 px-3 py-1.5 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#0D9488]"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label
                      htmlFor="letter-location"
                      className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1"
                    >
                      City &amp; Country
                    </label>
                    <input
                      id="letter-location"
                      type="text"
                      value={activeLetter.contactHeader.location}
                      onChange={(e) =>
                        updateActiveLetter((prev) => ({
                          ...prev,
                          contactHeader: { ...prev.contactHeader, location: e.target.value },
                        }))
                      }
                      placeholder="City, Country"
                      className="w-full rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-[#0D9488]"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="letter-phone"
                      className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1"
                    >
                      Phone
                    </label>
                    <input
                      id="letter-phone"
                      type="text"
                      value={activeLetter.contactHeader.phone}
                      onChange={(e) =>
                        updateActiveLetter((prev) => ({
                          ...prev,
                          contactHeader: { ...prev.contactHeader, phone: e.target.value },
                        }))
                      }
                      placeholder="+49 / +92 ..."
                      className="w-full rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-[#0D9488]"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="letter-email"
                      className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1"
                    >
                      Email Address
                    </label>
                    <input
                      id="letter-email"
                      type="email"
                      value={activeLetter.contactHeader.email}
                      onChange={(e) =>
                        updateActiveLetter((prev) => ({
                          ...prev,
                          contactHeader: { ...prev.contactHeader, email: e.target.value },
                        }))
                      }
                      placeholder="applicant@university.edu"
                      className="w-full rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-[#0D9488]"
                    />
                  </div>
                </div>
              </div>

              {/* Addressee & Subject Line */}
              <div className="space-y-4">
                <div>
                  <label
                    htmlFor="letter-addressee"
                    className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1"
                  >
                    Admissions Committee Addressee
                  </label>
                  <textarea
                    id="letter-addressee"
                    rows={3}
                    value={activeLetter.addresseeBlock}
                    onChange={(e) =>
                      updateActiveLetter((prev) => ({ ...prev, addresseeBlock: e.target.value }))
                    }
                    className="w-full rounded-lg border border-slate-200 px-3.5 py-2 text-sm text-slate-800 font-serif leading-relaxed focus:outline-none focus:ring-2 focus:ring-[#0D9488]"
                  />
                </div>

                <div>
                  <label
                    htmlFor="letter-subject"
                    className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1"
                  >
                    Subject Line
                  </label>
                  <input
                    id="letter-subject"
                    type="text"
                    value={activeLetter.subjectLine}
                    onChange={(e) =>
                      updateActiveLetter((prev) => ({ ...prev, subjectLine: e.target.value }))
                    }
                    className="w-full rounded-lg border border-slate-200 px-3.5 py-2 text-sm font-bold text-[#0F172A] font-serif focus:outline-none focus:ring-2 focus:ring-[#0D9488]"
                  />
                </div>

                <div>
                  <label
                    htmlFor="letter-salutation"
                    className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1"
                  >
                    Salutation
                  </label>
                  <input
                    id="letter-salutation"
                    type="text"
                    value={activeLetter.salutation}
                    onChange={(e) =>
                      updateActiveLetter((prev) => ({ ...prev, salutation: e.target.value }))
                    }
                    className="w-full rounded-lg border border-slate-200 px-3.5 py-2 text-sm text-slate-900 font-serif focus:outline-none focus:ring-2 focus:ring-[#0D9488]"
                  />
                </div>
              </div>

              {/* Editable Main Letter Body */}
              <div>
                <label
                  htmlFor="letter-body-editor"
                  className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1"
                >
                  Letter Body (Live AI Cliché &amp; Receipt Audit Active)
                </label>
                <textarea
                  id="letter-body-editor"
                  rows={18}
                  value={activeLetter.body}
                  onChange={(e) =>
                    updateActiveLetter((prev) => ({ ...prev, body: e.target.value }))
                  }
                  className="w-full rounded-xl border border-slate-200 px-4 py-3.5 text-[15px] leading-7 text-slate-900 font-serif focus:outline-none focus:ring-2 focus:ring-[#0D9488]"
                />
              </div>

              {/* Editable Sign-Off */}
              <div>
                <label
                  htmlFor="letter-signoff"
                  className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1"
                >
                  Closing &amp; Signature
                </label>
                <textarea
                  id="letter-signoff"
                  rows={2}
                  value={activeLetter.signOff}
                  onChange={(e) =>
                    updateActiveLetter((prev) => ({ ...prev, signOff: e.target.value }))
                  }
                  className="w-full sm:w-80 rounded-lg border border-slate-200 px-3.5 py-2 text-sm text-slate-900 font-serif focus:outline-none focus:ring-2 focus:ring-[#0D9488]"
                />
              </div>
            </div>
          </section>
        </div>
      )}
    </div>
  );
};
