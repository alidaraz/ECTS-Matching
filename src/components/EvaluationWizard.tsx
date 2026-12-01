import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ClipboardCheck,
  FileText,
  Globe2,
  Loader2,
  Plus,
  Sparkles,
  UploadCloud,
  X,
} from 'lucide-react';
import { JURISDICTIONS, getJurisdictionByName } from '../data/jurisdictions';
import { getBackupGeminiKeysHeader } from '../utils/apiKeys';
import { fetchJsonWithWakeupRetry } from '../utils/courseFinderClient';
import {
  buildTranscriptFilesFingerprint,
  getCachedExtractedEvaluation,
  retargetCachedEvaluation,
  saveExtractedEvaluationToCache,
} from '../utils/evaluationCache';
import { computeBenchmarkCredits, recalculateEvaluation } from '../utils/evaluationMath';
import { prepareUploadedDocumentForApi } from '../utils/pdfOptimizer';
import type {
  CompressedPdfPage,
  CourseFinderUploadedFile,
  QueuedShortlistUniversity,
} from '../types/courseFinder';
import type {
  CredentialLevel,
  EvaluationReport,
  EvaluationWizardConfig,
  ServiceType,
} from '../types/evaluation';

interface EvaluationWizardProps {
  initialService: ServiceType;
  queuedUniversities?: QueuedShortlistUniversity[];
  preloadedTranscriptFile?: CourseFinderUploadedFile | null;
  preloadedTranscriptFiles?: CourseFinderUploadedFile[];
  autoStartEvaluation?: boolean;
  defaultTargetCountry?: string;
  onCancel: () => void;
  onComplete: (report: EvaluationReport) => void;
  onUseSampleForService: (config: EvaluationWizardConfig) => void;
}

interface UploadedDoc {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  dataBase64: string;
  extractedText?: string;
  compressedPages?: CompressedPdfPage[];
  optimizationMode?: 'original' | 'extracted-text' | 'compressed-jpeg';
  optimizedSizeBytes?: number;
}

const SERVICE_TITLES: Record<ServiceType, string> = {
  'course-by-course': 'Course by Course Evaluation',
  gpa: 'GPA Evaluation',
  ects: 'ECTS Evaluation',
};

const CREDENTIAL_DEFAULTS: Record<CredentialLevel, { label: string; years: number }> = {
  secondary: { label: 'Secondary Education (High School / Intermediate)', years: 2 },
  'bachelor-3': { label: "Bachelor's Degree (3-Year Program)", years: 3 },
  'bachelor-4': { label: "Bachelor's Degree (4-Year / Honours Program)", years: 4 },
  master: { label: "Master's Degree", years: 2 },
  phd: { label: 'Doctoral Degree (PhD)', years: 3 },
};

const ACCEPTED_TYPES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
]);

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatWizardOptimizationBadge(doc: UploadedDoc): string | null {
  if (!doc.optimizationMode || doc.optimizationMode === 'original') return null;
  const savedTo = doc.optimizedSizeBytes ? formatBytes(doc.optimizedSizeBytes) : 'compact';
  if (doc.optimizationMode === 'extracted-text') {
    return `Text-First · ~90% Smaller (${formatBytes(doc.sizeBytes)} → ${savedTo})`;
  }
  const pages = doc.compressedPages?.length || 1;
  return `Compressed · ${pages} JPEG ${pages === 1 ? 'Page' : 'Pages'} (${formatBytes(doc.sizeBytes)} → ${savedTo})`;
}

function mapFinderFileToUploadedDoc(f: CourseFinderUploadedFile): UploadedDoc {
  return {
    id: f.id,
    name: f.name,
    mimeType: f.mimeType,
    sizeBytes: f.sizeBytes,
    dataBase64: f.dataBase64,
    extractedText: f.extractedText,
    compressedPages: f.compressedPages,
    optimizationMode: f.optimizationMode,
    optimizedSizeBytes: f.optimizedSizeBytes,
  };
}

export const EvaluationWizard: React.FC<EvaluationWizardProps> = ({
  initialService,
  queuedUniversities = [],
  preloadedTranscriptFile = null,
  preloadedTranscriptFiles = [],
  autoStartEvaluation = false,
  defaultTargetCountry,
  onCancel,
  onComplete,
  onUseSampleForService,
}) => {
  const initialPreloadedList: CourseFinderUploadedFile[] =
    preloadedTranscriptFiles.length > 0
      ? preloadedTranscriptFiles
      : preloadedTranscriptFile
        ? [preloadedTranscriptFile]
        : [];
  const hasQueuedUniversities = queuedUniversities.length > 0;
  const initialCountry =
    defaultTargetCountry && JURISDICTIONS.some((j) => j.name === defaultTargetCountry)
      ? defaultTargetCountry
      : initialService === 'gpa'
        ? 'United States'
        : 'Germany';

  const [step, setStep] = useState<1 | 2 | 3>(() => {
    if (initialPreloadedList.length > 0 && autoStartEvaluation) return 3;
    if (hasQueuedUniversities) return 2;
    return 1;
  });
  const [config, setConfig] = useState<EvaluationWizardConfig>({
    serviceType: initialService,
    targetCountry: initialCountry,
    credentialLevel: 'bachelor-4',
    durationYears: 4,
  });

  const [files, setFiles] = useState<UploadedDoc[]>(() =>
    initialPreloadedList.map(mapFinderFileToUploadedDoc),
  );
  const [dragActive, setDragActive] = useState(false);
  const [optimizingStatus, setOptimizingStatus] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [processingError, setProcessingError] = useState<string | null>(null);
  const [autoResumeNotice, setAutoResumeNotice] = useState<string | null>(null);
  const [processingStage, setProcessingStage] = useState<string>(
    'Preparing uploaded documents...',
  );

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const autoStartedRef = useRef<boolean>(false);

  const selectedJurisdiction = getJurisdictionByName(config.targetCountry);
  const expectedBenchmark = computeBenchmarkCredits(
    config.credentialLevel,
    config.durationYears,
    selectedJurisdiction.creditUnit,
  );

  const handleCredentialChange = (level: CredentialLevel) => {
    setConfig((prev) => ({
      ...prev,
      credentialLevel: level,
      durationYears: CREDENTIAL_DEFAULTS[level].years,
    }));
  };

  const processFileList = async (incoming: FileList | null) => {
    if (!incoming || incoming.length === 0) return;
    setUploadError(null);

    const added: UploadedDoc[] = [];
    for (const file of Array.from(incoming)) {
      const lowerName = file.name.toLowerCase();
      const validByExt = /\.(pdf|png|jpe?g|webp)$/i.test(lowerName);
      if (!ACCEPTED_TYPES.has(file.type) && !validByExt) {
        setUploadError(
          `Unsupported format "${file.name}". Please upload PDF, PNG, JPG, or WEBP files.`,
        );
        continue;
      }
      if (file.size > 25 * 1024 * 1024) {
        setUploadError(`"${file.name}" exceeds the 25 MB per-file limit.`);
        continue;
      }
      try {
        const prepared = await prepareUploadedDocumentForApi(file, setOptimizingStatus);
        added.push(mapFinderFileToUploadedDoc(prepared));
      } catch (err) {
        setUploadError(err instanceof Error ? err.message : 'Unable to read file.');
      }
    }
    setOptimizingStatus(null);

    if (added.length > 0) {
      setFiles((prev) => {
        const existingKeys = new Set(prev.map((d) => `${d.name.toLowerCase()}::${d.sizeBytes}`));
        const uniqueNew = added.filter(
          (d) => !existingKeys.has(`${d.name.toLowerCase()}::${d.sizeBytes}`),
        );
        return [...prev, ...uniqueNew];
      });
    }
  };

  const executeEvaluation = async (
    targetFiles: UploadedDoc[],
    targetConfig: EvaluationWizardConfig,
  ) => {
    if (targetFiles.length === 0) {
      setUploadError('Please upload at least one transcript or semester DMC to evaluate.');
      return;
    }

    setStep(3);
    setProcessingError(null);
    setAutoResumeNotice(null);

    // 1. Zero-API Local Extraction Cache Check (re-running or switching target countries uses 0 API calls)
    const filesFingerprint = buildTranscriptFilesFingerprint(targetFiles);
    const cachedReport = getCachedExtractedEvaluation(filesFingerprint);
    if (cachedReport) {
      setProcessingStage(
        `Loaded cached transcript courses — recalculating locally for ${targetConfig.targetCountry} (0 API calls)...`,
      );
      const retargeted = retargetCachedEvaluation(cachedReport, targetConfig);
      onComplete(retargeted);
      return;
    }

    setProcessingStage(
      hasQueuedUniversities
        ? `Evaluating ${targetFiles.length} carried-over ${
            targetFiles.length === 1 ? 'document' : 'Semester DMCs'
          } for ${queuedUniversities.length} queued ${
            queuedUniversities.length === 1 ? 'university' : 'universities'
          }...`
        : `Uploading ${targetFiles.length} credential ${
            targetFiles.length === 1 ? 'document' : 'documents / Semester DMCs'
          } to analysis engine (flash-lite priority)...`,
    );

    const stageTimer1 = window.setTimeout(() => {
      setProcessingStage(
        'Extracting courses, translating titles, assigning CIP/SCED codes & computing grades...',
      );
    }, 1500);

    const stageTimer2 = window.setTimeout(() => {
      setProcessingStage(
        `Verifying institution recognition & ${targetConfig.targetCountry} framework standards...`,
      );
    }, 4500);

    try {
      const { data: payload } = await fetchJsonWithWakeupRetry<{
        report?: EvaluationReport;
        error?: string;
      }>(
        '/api/evaluate',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...getBackupGeminiKeysHeader(),
          },
          body: JSON.stringify({
            config: targetConfig,
            files: targetFiles.map((f) => ({
              name: f.name,
              mimeType: f.mimeType,
              dataBase64: f.dataBase64,
              extractedText: f.extractedText,
              compressedPages: f.compressedPages,
            })),
          }),
        },
        {
          onWakeupRetry: (attempt, max) => {
            window.clearTimeout(stageTimer1);
            window.clearTimeout(stageTimer2);
            setAutoResumeNotice(
              `Preview server waking up — automatically retrying evaluation (${attempt}/${max})...`,
            );
          },
          onAutoResume: ({ message }) => {
            window.clearTimeout(stageTimer1);
            window.clearTimeout(stageTimer2);
            setAutoResumeNotice(message);
            setProcessingStage(message);
          },
        },
      );

      if (!payload?.report) {
        throw new Error(payload?.error || 'Evaluation returned an empty report.');
      }

      setAutoResumeNotice(null);
      const calculated = recalculateEvaluation(payload.report, {
        scaleToBenchmark: true,
      });
      saveExtractedEvaluationToCache(filesFingerprint, calculated);
      onComplete(calculated);
    } catch (err) {
      setAutoResumeNotice(null);
      setProcessingError(
        err instanceof Error
          ? err.message
          : 'An unexpected error occurred while processing the transcript.',
      );
    } finally {
      window.clearTimeout(stageTimer1);
      window.clearTimeout(stageTimer2);
    }
  };

  const handleRunEvaluation = () => executeEvaluation(files, config);

  useEffect(() => {
    if (initialPreloadedList.length === 0 || !autoStartEvaluation || autoStartedRef.current) return;
    autoStartedRef.current = true;
    void executeEvaluation(initialPreloadedList.map(mapFinderFileToUploadedDoc), config);
  }, [preloadedTranscriptFile, preloadedTranscriptFiles, autoStartEvaluation]);

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
      {/* Header & Back */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <button
            type="button"
            onClick={onCancel}
            className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-slate-900 mb-2"
          >
            <ArrowLeft className="w-4 h-4" aria-hidden="true" />
            <span>Back to Evaluation Services</span>
          </button>
          <h1 className="text-2xl font-bold text-slate-900">
            {SERVICE_TITLES[config.serviceType]}
          </h1>
          <p className="text-sm text-slate-600">
            Complete the 3-step configuration and document upload to generate your evaluation report.
          </p>
        </div>

        <div className="text-xs font-medium text-slate-500 font-mono-tabular">
          Step {step} of 3
        </div>
      </div>

      {/* Queued Universities Banner from Course Finder (Case B: CV-Only or Pre-Queued Audit) */}
      {hasQueuedUniversities && (
        <div
          role="status"
          data-testid="queued-universities-banner"
          className="bg-teal-50/80 border border-teal-300 rounded-2xl p-4 sm:p-5 space-y-3"
        >
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-xl bg-[#0F172A] text-teal-400 flex items-center justify-center shrink-0">
              <ClipboardCheck className="w-4 h-4" aria-hidden="true" />
            </div>
            <div className="space-y-1 min-w-0">
              <div className="text-sm font-bold text-[#0F172A]">
                {queuedUniversities.length}{' '}
                {queuedUniversities.length === 1 ? 'University' : 'Universities'} Queued for ECTS
                Verification — Upload Student Transcript Below to Run Full Audit
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                As soon as your transcript is evaluated, Zynome Scholar will automatically pre-load
                these programs into the University Shortlist &amp; Admission Matcher and run the
                429-safe subject-ECTS audit.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap gap-2 pl-12">
            {queuedUniversities.map((u) => (
              <span
                key={u.key}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white border border-teal-200 text-xs font-semibold text-[#0F172A]"
              >
                <Globe2 className="w-3 h-3 text-[#0D9488] shrink-0" aria-hidden="true" />
                <span>{u.universityName}</span>
                <span className="text-slate-400 font-normal">· {u.country}</span>
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Stepper Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4">
        <ol className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          {[
            { num: 1, title: 'Configuration & Jurisdiction' },
            { num: 2, title: 'Multimodal Transcript Upload' },
            { num: 3, title: 'AI Extraction & Equivalency' },
          ].map((item) => {
            const isCurrent = step === item.num;
            const isDone = step > item.num;
            return (
              <li
                key={item.num}
                className={`flex items-center gap-3 px-3 py-2 rounded-lg border ${
                  isCurrent
                    ? 'border-blue-600 bg-blue-50/50 text-slate-900'
                    : isDone
                    ? 'border-emerald-200 bg-emerald-50/40 text-emerald-900'
                    : 'border-slate-200 bg-slate-50/50 text-slate-500'
                }`}
              >
                <span
                  className={`w-6 h-6 rounded-md text-xs font-semibold flex items-center justify-center shrink-0 font-mono-tabular ${
                    isCurrent
                      ? 'bg-blue-700 text-white'
                      : isDone
                      ? 'bg-emerald-600 text-white'
                      : 'bg-slate-200 text-slate-600'
                  }`}
                >
                  {isDone ? <CheckCircle2 className="w-3.5 h-3.5" /> : item.num}
                </span>
                <span className="text-xs sm:text-sm font-medium truncate">{item.title}</span>
              </li>
            );
          })}
        </ol>
      </div>

      {/* Step 1: Configuration & Target Jurisdiction */}
      {step === 1 && (
        <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-6">
          <div className="space-y-1 border-b border-slate-100 pb-4">
            <h2 className="text-lg font-bold text-slate-900">
              1. Configuration & Target Jurisdiction
            </h2>
            <p className="text-sm text-slate-600">
              Select the destination country, credential level, and standard program duration.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="space-y-2">
              <label
                htmlFor="service-type-select"
                className="block text-sm font-semibold text-slate-800"
              >
                Evaluation Service Type
              </label>
              <select
                id="service-type-select"
                value={config.serviceType}
                onChange={(e) =>
                  setConfig((prev) => ({
                    ...prev,
                    serviceType: e.target.value as ServiceType,
                  }))
                }
                className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
              >
                <option value="course-by-course">Course by Course Evaluation</option>
                <option value="gpa">GPA Evaluation</option>
                <option value="ects">ECTS Evaluation</option>
              </select>
            </div>

            <div className="space-y-2">
              <label
                htmlFor="target-country-select"
                className="block text-sm font-semibold text-slate-800"
              >
                Target Country / Jurisdiction (50 Supported)
              </label>
              <select
                id="target-country-select"
                value={config.targetCountry}
                onChange={(e) =>
                  setConfig((prev) => ({ ...prev, targetCountry: e.target.value }))
                }
                className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
              >
                <optgroup label="North America & Middle East">
                  {JURISDICTIONS.filter((j) => j.region !== 'EHEA (Europe)').map((j) => (
                    <option key={j.code} value={j.name}>
                      {j.name}
                    </option>
                  ))}
                </optgroup>
                <optgroup label="European Higher Education Area (48 EHEA Countries)">
                  {JURISDICTIONS.filter((j) => j.region === 'EHEA (Europe)').map((j) => (
                    <option key={j.code} value={j.name}>
                      {j.name}
                    </option>
                  ))}
                </optgroup>
              </select>
            </div>

            <div className="space-y-2">
              <label
                htmlFor="credential-level-select"
                className="block text-sm font-semibold text-slate-800"
              >
                Credential Level
              </label>
              <select
                id="credential-level-select"
                value={config.credentialLevel}
                onChange={(e) =>
                  handleCredentialChange(e.target.value as CredentialLevel)
                }
                className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
              >
                {Object.entries(CREDENTIAL_DEFAULTS).map(([key, val]) => (
                  <option key={key} value={key}>
                    {val.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-2">
              <label
                htmlFor="program-duration-input"
                className="block text-sm font-semibold text-slate-800"
              >
                Standard Program Duration (Years)
              </label>
              <input
                id="program-duration-input"
                type="number"
                min={1}
                max={8}
                step={0.5}
                value={config.durationYears}
                onChange={(e) =>
                  setConfig((prev) => ({
                    ...prev,
                    durationYears: Math.max(1, Math.min(8, Number(e.target.value) || 1)),
                  }))
                }
                className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 font-mono-tabular focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
          </div>

          {/* Live Jurisdiction Target Preview */}
          <div className="bg-slate-50 border border-slate-200 rounded-lg p-4 grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
            <div>
              <div className="text-slate-500 font-medium">Target Credit Benchmark</div>
              <div className="text-sm font-semibold text-slate-900 mt-0.5 font-mono-tabular">
                {expectedBenchmark} {selectedJurisdiction.creditUnit}
              </div>
            </div>
            <div>
              <div className="text-slate-500 font-medium">Local Grading Standard</div>
              <div className="text-sm font-semibold text-slate-900 mt-0.5">
                {selectedJurisdiction.gradingScale}
              </div>
            </div>
            <div>
              <div className="text-slate-500 font-medium">Qualification Framework</div>
              <div className="text-sm font-semibold text-slate-900 mt-0.5">
                {selectedJurisdiction.frameworkName}
              </div>
            </div>
          </div>

          <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={onCancel}
              className="px-4 py-2 rounded-lg border border-slate-300 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => setStep(2)}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-slate-900 text-white text-sm font-medium hover:bg-slate-800 transition-colors"
            >
              <span>Continue to Document Upload</span>
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </section>
      )}

      {/* Step 2: Multimodal Transcript / Semester DMCs Upload (Dropzone A) */}
      {step === 2 && (
        <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-6">
          <div className="space-y-1 border-b border-slate-100 pb-4">
            <h2 className="text-lg font-bold text-slate-900">
              2. Academic Transcript / Semester DMCs Upload
            </h2>
            <p className="text-sm text-slate-600">
              Upload a single consolidated transcript, multiple individual Semester DMCs (1st–8th
              semester), or partial/ongoing DMCs (e.g., 1st–6th/7th semester for final-year
              students) as PDF, JPG, PNG, or WEBP.
            </p>
          </div>

          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragActive(false);
              void processFileList(e.dataTransfer.files);
            }}
            className={`border-2 border-dashed rounded-xl p-8 text-center transition-colors ${
              dragActive
                ? 'border-blue-600 bg-blue-50/40'
                : 'border-slate-300 bg-slate-50/50 hover:border-slate-400'
            }`}
          >
            <input
              ref={fileInputRef}
              id="transcript-file-input"
              data-testid="wizard-dmc-file-input"
              type="file"
              multiple
              accept=".pdf,.png,.jpg,.jpeg,.webp,application/pdf,image/png,image/jpeg,image/webp"
              onChange={(e) => {
                void processFileList(e.target.files);
                e.target.value = '';
              }}
              className="sr-only"
            />
            <div className="w-12 h-12 rounded-xl bg-white border border-slate-200 flex items-center justify-center mx-auto mb-3 text-slate-700">
              <UploadCloud className="w-6 h-6" aria-hidden="true" />
            </div>
            <div className="text-sm font-semibold text-slate-900">
              Drag &amp; drop consolidated transcript or multiple Semester DMCs here
            </div>
            <p className="text-xs text-slate-500 mt-1 mb-4">
              Select multiple PDFs or mobile DMC photos at once (JPG, PNG, WEBP, PDF · auto-compressed for fast AI OCR)
            </p>
            <div className="flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="px-4 py-2 rounded-lg bg-slate-900 text-white text-sm font-medium hover:bg-slate-800 transition-colors"
              >
                {files.length > 0 ? 'Add More DMCs / Files' : 'Select Transcript / Semester DMCs'}
              </button>
              <button
                type="button"
                onClick={() => onUseSampleForService(config)}
                className="px-4 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 text-sm font-medium hover:bg-slate-50 transition-colors"
              >
                Use Sample Transcript Instead
              </button>
            </div>
          </div>

          {optimizingStatus && (
            <div
              role="status"
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-teal-200 bg-teal-50 text-teal-900 text-xs font-semibold"
            >
              <Loader2 className="w-3.5 h-3.5 text-[#0D9488] animate-spin shrink-0" aria-hidden="true" />
              <span>{optimizingStatus}</span>
            </div>
          )}

          {uploadError && (
            <div
              role="alert"
              className="flex items-start gap-2.5 p-3.5 rounded-lg bg-red-50 border border-red-200 text-sm text-red-800"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" aria-hidden="true" />
              <span>{uploadError}</span>
            </div>
          )}

          {files.length > 0 && (
            <div className="space-y-2.5" data-testid="wizard-dmc-file-list">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-semibold text-slate-700">
                  Attached Transcript / Semester DMCs ({files.length})
                </div>
                <button
                  type="button"
                  data-testid="wizard-add-more-dmcs-btn"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-teal-300 bg-teal-50/70 hover:bg-teal-100 text-xs font-semibold text-teal-900 transition-colors"
                >
                  <Plus className="w-3.5 h-3.5 text-[#0D9488]" aria-hidden="true" />
                  <span>Add More DMCs / Semesters</span>
                </button>
              </div>
              <ul className="divide-y divide-slate-200 border border-slate-200 rounded-lg bg-white">
                {files.map((file, idx) => {
                  const optBadge = formatWizardOptimizationBadge(file);
                  return (
                    <li
                      key={file.id}
                      className="flex items-center justify-between gap-3 px-4 py-3 text-sm"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span className="w-5 h-5 rounded bg-slate-100 border border-slate-200 text-[11px] font-bold font-mono-tabular text-slate-600 flex items-center justify-center shrink-0">
                          {idx + 1}
                        </span>
                        <FileText className="w-4 h-4 text-blue-700 shrink-0" aria-hidden="true" />
                        <div className="min-w-0">
                          <div className="font-medium text-slate-900 truncate">{file.name}</div>
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 font-mono-tabular">
                            <span>{formatBytes(file.sizeBytes)}</span>
                            {optBadge ? (
                              <span className="text-[11px] font-sans font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 rounded">
                                {optBadge}
                              </span>
                            ) : (
                              <span className="text-[11px] font-sans text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded">
                                Ready
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          setFiles((prev) => prev.filter((item) => item.id !== file.id))
                        }
                        aria-label={`Remove ${file.name}`}
                        className="p-1.5 rounded-md text-slate-400 hover:text-red-600 hover:bg-red-50 transition-colors shrink-0"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          <div className="flex items-center justify-between gap-3 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setStep(1)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-slate-300 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              <ArrowLeft className="w-4 h-4" aria-hidden="true" />
              <span>Back</span>
            </button>
            <button
              type="button"
              disabled={Boolean(optimizingStatus)}
              onClick={handleRunEvaluation}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-blue-700 text-white text-sm font-medium hover:bg-blue-800 disabled:opacity-50 transition-colors"
            >
              <Sparkles className="w-4 h-4" aria-hidden="true" />
              <span>Run Credential Evaluation</span>
            </button>
          </div>
        </section>
      )}

      {/* Step 3: Gemini AI Processing & Structured Extraction */}
      {step === 3 && (
        <section className="bg-white border border-slate-200 rounded-xl p-8 space-y-6">
          {!processingError ? (
            <div className="py-8 text-center space-y-4 max-w-lg mx-auto">
              <div className="w-12 h-12 rounded-xl bg-blue-50 border border-blue-200 text-blue-700 flex items-center justify-center mx-auto">
                <Loader2 className="w-6 h-6 animate-spin" aria-hidden="true" />
              </div>
              <div className="space-y-2">
                <h2 className="text-lg font-bold text-slate-900">
                  Evaluating Academic Credential
                </h2>
                {autoResumeNotice ? (
                  <div
                    role="status"
                    data-testid="wizard-auto-resume-status"
                    className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-xs font-semibold"
                  >
                    <Loader2 className="w-3.5 h-3.5 text-amber-600 animate-spin shrink-0" aria-hidden="true" />
                    <span>{autoResumeNotice}</span>
                  </div>
                ) : (
                  <p className="text-sm text-slate-600">{processingStage}</p>
                )}
              </div>
              <div className="text-xs text-slate-500 pt-2">
                Target Jurisdiction: {config.targetCountry} · Documents: {files.length}
              </div>
            </div>
          ) : (
            <div className="space-y-5 max-w-xl mx-auto py-4">
              <div
                role="alert"
                className="flex items-start gap-3 p-4 rounded-xl bg-red-50 border border-red-200 text-red-900"
              >
                <AlertCircle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" aria-hidden="true" />
                <div className="space-y-1">
                  <div className="text-sm font-semibold">Credential Processing Failed</div>
                  <div className="text-sm text-red-800">{processingError}</div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => setStep(2)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-slate-300 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  <ArrowLeft className="w-4 h-4" aria-hidden="true" />
                  <span>Back to Upload</span>
                </button>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => onUseSampleForService(config)}
                    className="px-4 py-2 rounded-lg border border-slate-300 text-sm font-medium text-slate-700 hover:bg-slate-50"
                  >
                    Load Sample Report
                  </button>
                  <button
                    type="button"
                    onClick={handleRunEvaluation}
                    className="px-4 py-2 rounded-lg bg-slate-900 text-white text-sm font-medium hover:bg-slate-800"
                  >
                    Retry Evaluation
                  </button>
                </div>
              </div>
            </div>
          )}
        </section>
      )}
    </div>
  );
};
