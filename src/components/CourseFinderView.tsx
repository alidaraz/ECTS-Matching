import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Briefcase,
  Check,
  CheckCircle2,
  ClipboardCheck,
  FileCheck2,
  FileText,
  FolderCheck,
  Globe2,
  GraduationCap,
  Loader2,
  MessageSquareShare,
  Plus,
  Printer,
  RefreshCw,
  SearchCheck,
  Sparkles,
  Trash2,
  UploadCloud,
  X,
} from 'lucide-react';
import {
  executeCourseFinderStage1,
  executeCourseFinderStage2,
} from '../utils/courseFinderClient';
import { prepareUploadedDocumentForApi } from '../utils/pdfOptimizer';
import {
  buildApplicantProfileCacheKey,
  buildCompactProfileFromSavedEvaluation,
  buildCourseFinderCacheKey,
  buildFinderUniversityKey,
  collectExcludedPairs,
  collectSelectedQueuedUniversities,
  compactProfileToDetectedProfile,
  countTotalFinderUniversities,
  createSampleCourseFinderSession,
  createSampleCvOnlyCourseFinderSession,
  createSampleExpandedPrograms,
  exportCourseFinderOptionsPdf,
  formatWhatsAppRecommendationsSummary,
  getAllFinderUniversityKeys,
  getCachedApplicantProfile,
  getCachedCourseFinderResult,
  getEligibilityBadgeStyle,
  getHighMatchUniversityKeys,
  getTopSafeUniversityKeys,
  mergeExpandedRecommendations,
  saveApplicantProfileToCache,
  saveCourseFinderResultToCache,
  sortAndFilterRecommendations,
} from '../utils/courseFinderEngine';
import {
  DEFAULT_TARGET_COUNTRIES,
  type BatchHandoffMode,
  type BatchShortlistHandoffPayload,
  type CompactApplicantProfile,
  type CourseFinderFilters,
  type CourseFinderResult,
  type CourseFinderUploadedFile,
  type EnglishRequirementFilter,
  type InstitutionBudgetFilter,
  type StudyLevelFilter,
} from '../types/courseFinder';
import type { EvaluationReport, ProfileSettings } from '../types/evaluation';

interface CourseFinderViewProps {
  savedEvaluations: EvaluationReport[];
  profile: ProfileSettings;
  autoLoadDemo?: boolean | 'transcript' | 'cv-only';
  onBackHome: () => void;
  onProceedToEctsVerification: (payload: BatchShortlistHandoffPayload) => void;
}

const STUDY_LEVEL_OPTIONS: Array<{ id: StudyLevelFilter; label: string }> = [
  { id: 'auto', label: 'Auto-Detect Next Level' },
  { id: 'bachelor-foundation', label: "Bachelor's / Foundation" },
  { id: 'master', label: "Master's (Direct & Conversion)" },
];

const ENGLISH_OPTIONS: Array<{ id: EnglishRequirementFilter; label: string }> = [
  { id: 'ielts-available', label: 'IELTS / PTE / TOEFL Available' },
  { id: 'moi-only', label: 'MOI / Without IELTS Only' },
];

const INSTITUTION_OPTIONS: Array<{ id: InstitutionBudgetFilter; label: string }> = [
  { id: 'all', label: 'All Universities' },
  { id: 'public-low-tuition', label: 'Public / Low-Tuition Only' },
  { id: 'private-fast-track', label: 'Private / Fast-Track Pathways' },
];

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatOptimizationBadge(file: CourseFinderUploadedFile): string | null {
  if (!file.optimizationMode || file.optimizationMode === 'original') return null;
  const savedTo = file.optimizedSizeBytes ? formatBytes(file.optimizedSizeBytes) : 'compact';
  if (file.optimizationMode === 'extracted-text') {
    return `Text-First · ~90% Smaller (${formatBytes(file.sizeBytes)} → ${savedTo})`;
  }
  const pages = file.compressedPages?.length || 0;
  return `Compressed · ${pages} JPEG ${pages === 1 ? 'Page' : 'Pages'} (${formatBytes(file.sizeBytes)} → ${savedTo})`;
}

function buildCompactSavedEvalSummary(report: EvaluationReport) {
  const activeCourses = report.courses.filter((c) => !c.isSuperseded);
  return {
    id: report.id,
    studentName: report.studentName,
    institutionName: report.institutionName,
    institutionCountry: report.institutionCountry,
    programTitle: report.programTitle,
    graduationDate: report.conferralDate || '',
    credentialLevel: report.credentialLevel,
    durationYears: report.durationYears,
    weightedGpa: report.metrics.weightedGpa,
    aggregateMarksPercentage: report.metrics.aggregateMarksPercentage,
    convertedLocalGradeLabel: report.metrics.convertedLocalGradeLabel,
    totalConvertedCredits: report.metrics.totalConvertedCredits,
    subjectBreakdown: report.subjectBreakdown.map((s) => ({
      subjectArea: s.subjectArea,
      ects: s.totalConvertedCredits,
      gpa: s.subjectGpa4Scale,
      localGrade: s.subjectLocalGrade,
    })),
    sampleCourses: activeCourses.slice(0, 35).map((c) => ({
      code: c.courseCode,
      title: c.courseTitle,
      ects: c.convertedCredits,
      grade: c.originalGrade,
      subjectArea: c.subjectArea,
    })),
  };
}

export const CourseFinderView: React.FC<CourseFinderViewProps> = ({
  savedEvaluations,
  profile,
  autoLoadDemo = false,
  onBackHome,
  onProceedToEctsVerification,
}) => {
  const [viewMode, setViewMode] = useState<'intake' | 'results'>('intake');

  // Dual Dropzones (Multi-File Semester DMCs / Transcript OR CV OR Both)
  const [transcriptFiles, setTranscriptFiles] = useState<CourseFinderUploadedFile[]>([]);
  const [transcriptDragActive, setTranscriptDragActive] = useState<boolean>(false);
  const [selectedSavedEvalId, setSelectedSavedEvalId] = useState<string | null>(null);
  const [cvFile, setCvFile] = useState<CourseFinderUploadedFile | null>(null);

  // Target Countries + Custom Country Input
  const [availableCountries, setAvailableCountries] = useState<string[]>(DEFAULT_TARGET_COUNTRIES);
  const [selectedCountries, setSelectedCountries] = useState<string[]>([
    'Germany',
    'United Kingdom',
    'Italy',
    'Dubai (UAE)',
  ]);
  const [customCountryInput, setCustomCountryInput] = useState<string>('');

  // 3 Compact Counseling Filters
  const [studyLevel, setStudyLevel] = useState<StudyLevelFilter>('auto');
  const [englishRequirement, setEnglishRequirement] =
    useState<EnglishRequirementFilter>('ielts-available');
  const [institutionType, setInstitutionType] = useState<InstitutionBudgetFilter>('all');

  // Results, Selected Universities & Async Status
  const [result, setResult] = useState<CourseFinderResult | null>(null);
  const [selectedUniKeys, setSelectedUniKeys] = useState<string[]>([]);
  const [loading, setLoading] = useState<boolean>(false);
  const [stageStatus, setStageStatus] = useState<string | null>(null);
  const [optimizingStatus, setOptimizingStatus] = useState<string | null>(null);
  const [batch2Loading, setBatch2Loading] = useState<boolean>(false);
  const [loadingMore, setLoadingMore] = useState<boolean>(false);
  const [demoExpandBatch, setDemoExpandBatch] = useState<number>(0);
  const [exhaustedMore, setExhaustedMore] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [partialNotice, setPartialNotice] = useState<string | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const transcriptInputRef = useRef<HTMLInputElement | null>(null);
  const cvInputRef = useRef<HTMLInputElement | null>(null);
  const activeCacheKeyRef = useRef<string | null>(null);
  const activeCompactProfileRef = useRef<CompactApplicantProfile | null>(null);
  const batch2RunTokenRef = useRef<number>(0);

  const applyResultWithDefaultSelection = (nextResult: CourseFinderResult) => {
    setResult(nextResult);
    if (nextResult.compactProfile) {
      activeCompactProfileRef.current = nextResult.compactProfile;
    }
    setSelectedUniKeys(getTopSafeUniversityKeys(nextResult.recommendations, 5));
    setDemoExpandBatch(0);
    setExhaustedMore(false);
    setViewMode('results');
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
  };

  useEffect(() => {
    if (!autoLoadDemo) return;
    const sample =
      autoLoadDemo === 'cv-only'
        ? createSampleCvOnlyCourseFinderSession()
        : createSampleCourseFinderSession();
    setSelectedCountries(sample.filtersApplied.targetCountries);
    setStudyLevel(sample.filtersApplied.studyLevel);
    setEnglishRequirement(sample.filtersApplied.englishRequirement);
    setInstitutionType(sample.filtersApplied.institutionType);
    applyResultWithDefaultSelection(sample);
  }, [autoLoadDemo]);

  const showToast = (msg: string) => {
    setToastMessage(msg);
    window.setTimeout(() => {
      setToastMessage((prev) => (prev === msg ? null : prev));
    }, 2800);
  };

  const selectedSavedEval =
    savedEvaluations.find((ev) => ev.id === selectedSavedEvalId) ?? null;

  const hasTranscriptUploads = transcriptFiles.length > 0;
  const hasAnyDocument = Boolean(hasTranscriptUploads || selectedSavedEval || cvFile);

  const detectedIntakeModeLabel =
    (hasTranscriptUploads || selectedSavedEval) && cvFile
      ? 'Transcript + CV Combined Mode'
      : hasTranscriptUploads || selectedSavedEval
        ? 'Transcript-Only Mode (Consecutive Focus)'
        : cvFile
          ? 'CV-Only Mode (Experience & Conversion Focus)'
          : 'Upload Transcript / Semester DMCs, CV, or Both';

  const handleToggleCountry = (country: string) => {
    setSelectedCountries((prev) =>
      prev.includes(country) ? prev.filter((c) => c !== country) : [...prev, country],
    );
  };

  const handleAddCustomCountry = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = customCountryInput.trim();
    if (!cleaned) return;
    const existingMatch = availableCountries.find(
      (c) => c.toLowerCase() === cleaned.toLowerCase(),
    );
    const countryName = existingMatch || cleaned;
    if (!existingMatch) {
      setAvailableCountries((prev) => [...prev, countryName]);
    }
    setSelectedCountries((prev) =>
      prev.includes(countryName) ? prev : [...prev, countryName],
    );
    setCustomCountryInput('');
  };

  const appendTranscriptFiles = async (incomingList: FileList | File[] | null) => {
    if (!incomingList || incomingList.length === 0) return;
    setErrorMessage(null);
    const incomingArr = Array.from(incomingList);
    const preparedList: CourseFinderUploadedFile[] = [];
    let optimizedCount = 0;

    try {
      for (const file of incomingArr) {
        if (file.size > 25 * 1024 * 1024) {
          setErrorMessage(`"${file.name}" exceeds the 25 MB per-file limit.`);
          continue;
        }
        const prepared = await prepareUploadedDocumentForApi(file, setOptimizingStatus);
        if (prepared.optimizationMode && prepared.optimizationMode !== 'original') {
          optimizedCount += 1;
        }
        preparedList.push(prepared);
      }

      if (preparedList.length > 0) {
        setTranscriptFiles((prev) => {
          const existingKeys = new Set(prev.map((d) => `${d.name.toLowerCase()}::${d.sizeBytes}`));
          const uniqueNew = preparedList.filter(
            (d) => !existingKeys.has(`${d.name.toLowerCase()}::${d.sizeBytes}`),
          );
          return [...prev, ...uniqueNew];
        });
        setSelectedSavedEvalId(null);

        if (preparedList.length === 1 && optimizedCount === 1) {
          const badge = formatOptimizationBadge(preparedList[0]);
          if (badge) showToast(badge);
        } else if (preparedList.length > 1) {
          showToast(
            `Added ${preparedList.length} Semester DMC files${
              optimizedCount > 0 ? ` (${optimizedCount} auto-compressed for fast AI OCR)` : ''
            }.`,
          );
        }
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to read transcript / DMC files.');
    } finally {
      setOptimizingStatus(null);
    }
  };

  const handleTranscriptUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    await appendTranscriptFiles(e.target.files);
    e.target.value = '';
  };

  const handleCvUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMessage(null);
    try {
      const prepared = await prepareUploadedDocumentForApi(file, setOptimizingStatus);
      setCvFile(prepared);
      if (prepared.optimizationMode && prepared.optimizationMode !== 'original') {
        const badge = formatOptimizationBadge(prepared);
        if (badge) showToast(badge);
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to read CV file.');
    } finally {
      setOptimizingStatus(null);
      e.target.value = '';
    }
  };

  const handleLoadSampleDemo = () => {
    setErrorMessage(null);
    const activeFilters: CourseFinderFilters = {
      targetCountries:
        selectedCountries.length > 0
          ? selectedCountries
          : ['Germany', 'United Kingdom', 'Italy', 'Malaysia', 'Dubai (UAE)', 'Australia'],
      studyLevel,
      englishRequirement,
      institutionType,
    };
    const sample = createSampleCourseFinderSession({
      ...activeFilters,
      targetCountries: ['Germany', 'United Kingdom', 'Italy', 'Malaysia', 'Dubai (UAE)', 'Australia'],
    });
    setSelectedCountries(sample.filtersApplied.targetCountries);
    applyResultWithDefaultSelection(sample);
    showToast('Loaded sample multi-country eligibility analysis.');
  };

  const runBackgroundBatch2 = async (params: {
    batch1Result: CourseFinderResult;
    compactProfile: CompactApplicantProfile;
    filters: CourseFinderFilters;
    cacheKey: string;
    runToken: number;
  }) => {
    const { batch1Result, compactProfile, filters, cacheKey, runToken } = params;
    setBatch2Loading(true);
    try {
      const excludePairs = collectExcludedPairs(batch1Result.recommendations);
      const batch2Result = await executeCourseFinderStage2({
        compactProfile,
        filters,
        batchMode: 'batch-2',
        excludePairs,
        existingProfile: batch1Result.detectedProfile,
      });
      if (batch2RunTokenRef.current !== runToken) return;

      const rawIncoming = Array.isArray(batch2Result?.recommendations)
        ? batch2Result.recommendations
        : [];
      if (rawIncoming.length === 0 || batch2RunTokenRef.current !== runToken) return;

      const { merged, addedPrograms, addedUniversities } = mergeExpandedRecommendations(
        batch1Result.recommendations,
        rawIncoming,
        filters,
      );

      if (addedPrograms > 0 || addedUniversities > 0) {
        const combinedResult: CourseFinderResult = {
          ...batch1Result,
          recommendations: merged,
          compactProfile,
        };
        setResult(combinedResult);
        saveCourseFinderResultToCache(cacheKey, combinedResult);
        showToast(
          `Added ${addedPrograms} more eligible ${addedPrograms === 1 ? 'program' : 'programs'} (+${addedUniversities} universities).`,
        );
      }
    } catch {
      // Batch 1 is already displayed cleanly; user can still click + Load More anytime
    } finally {
      if (batch2RunTokenRef.current === runToken) {
        setBatch2Loading(false);
      }
    }
  };

  const runEligibilitySearch = async (forceRefresh = false) => {
    setErrorMessage(null);
    setPartialNotice(null);
    if (!hasAnyDocument) {
      setErrorMessage(
        'Please upload an Academic Transcript / Marksheet, a CV / Resume, or import a saved evaluation first.',
      );
      return;
    }
    if (selectedCountries.length === 0) {
      setErrorMessage('Please select at least one target country.');
      return;
    }

    const activeFilters: CourseFinderFilters = {
      targetCountries: selectedCountries,
      studyLevel,
      englishRequirement,
      institutionType,
    };

    const transcriptFingerprint =
      transcriptFiles.length > 0
        ? transcriptFiles
            .map((f) => `${f.name}:${f.sizeBytes}`)
            .sort()
            .join('+')
        : '';
    const cvFingerprint = cvFile ? `${cvFile.name}:${cvFile.sizeBytes}` : '';

    const cacheKey = buildCourseFinderCacheKey({
      transcriptFingerprint,
      cvFingerprint,
      savedEvalId: selectedSavedEval?.id ?? null,
      filters: activeFilters,
    });
    const profileCacheKey = buildApplicantProfileCacheKey({
      transcriptFingerprint,
      cvFingerprint,
      savedEvalId: selectedSavedEval?.id ?? null,
    });

    activeCacheKeyRef.current = cacheKey;
    const runToken = batch2RunTokenRef.current + 1;
    batch2RunTokenRef.current = runToken;
    setBatch2Loading(false);

    if (!forceRefresh) {
      const cached = getCachedCourseFinderResult(cacheKey);
      if (cached) {
        const cachedProfile = cached.compactProfile || getCachedApplicantProfile(profileCacheKey);
        if (cachedProfile) activeCompactProfileRef.current = cachedProfile;
        applyResultWithDefaultSelection({
          ...cached,
          compactProfile: cachedProfile || undefined,
          parsedCourses: selectedSavedEval?.courses ?? cached.parsedCourses,
        });
        showToast('Instant Match loaded from local cache (zero API quota used).');
        return;
      }
    }

    setLoading(true);
    try {
      // STAGE 1: Compact Applicant Profile Extraction
      // Zero-API fast path whenever user imported a Saved Evaluation with no extra raw files
      let compactProfile = getCachedApplicantProfile(profileCacheKey);
      if (!compactProfile && selectedSavedEval && transcriptFiles.length === 0 && !cvFile) {
        compactProfile = buildCompactProfileFromSavedEvaluation(
          selectedSavedEval,
          'transcript-only',
        );
        saveApplicantProfileToCache(profileCacheKey, compactProfile);
      }

      if (!compactProfile) {
        setStageStatus(
          transcriptFiles.length > 1
            ? `Stage 1/2: Reading ${transcriptFiles.length} Semester DMCs in paced 3-page batches...`
            : cvFile && transcriptFiles.length > 0
              ? 'Stage 1/2: Extracting CV & transcript in safe paced batches...'
              : 'Stage 1/2: Extracting compact academic & career profile...',
        );
        const stage1Res = await executeCourseFinderStage1({
          transcriptFiles,
          cvFile,
          savedEvaluationSummary: selectedSavedEval
            ? buildCompactSavedEvalSummary(selectedSavedEval)
            : null,
          onStatus: (msg) => setStageStatus(msg),
        });
        compactProfile = stage1Res.compactProfile;
        saveApplicantProfileToCache(profileCacheKey, compactProfile);
        if (stage1Res.partialWarning) {
          setPartialNotice(stage1Res.partialWarning);
        }
      }

      activeCompactProfileRef.current = compactProfile;

      // STAGE 2 — BATCH 1: Top 8–10 highest-eligibility programs using ONLY compact JSON profile (zero raw files)
      setStageStatus(
        `Stage 2/2: Matching Top 8–10 eligible programs across ${selectedCountries.length} ${
          selectedCountries.length === 1 ? 'country' : 'countries'
        }...`,
      );
      const rawResult = await executeCourseFinderStage2({
        compactProfile,
        filters: activeFilters,
        batchMode: 'batch-1',
        existingProfile: compactProfileToDetectedProfile(compactProfile),
        savedEvalId: selectedSavedEval?.id ?? null,
        onStatus: (msg) => setStageStatus(msg),
      });
      const finalizedBatch1: CourseFinderResult = {
        ...rawResult,
        compactProfile,
        detectedProfile:
          rawResult.detectedProfile || compactProfileToDetectedProfile(compactProfile),
        recommendations: sortAndFilterRecommendations(
          rawResult.recommendations || [],
          activeFilters,
        ),
        sourceEvaluationId: selectedSavedEval?.id ?? rawResult.sourceEvaluationId,
        parsedCourses: selectedSavedEval?.courses,
      };

      saveCourseFinderResultToCache(cacheKey, finalizedBatch1);
      applyResultWithDefaultSelection(finalizedBatch1);
      const totalUnis = countTotalFinderUniversities(finalizedBatch1.recommendations);
      showToast(
        `Found ${finalizedBatch1.recommendations.length} top programs across ${totalUnis} universities — loading additional options...`,
      );

      // STAGE 2 — BATCH 2: Auto-chained background follow-up (zero raw files)
      void runBackgroundBatch2({
        batch1Result: finalizedBatch1,
        compactProfile,
        filters: activeFilters,
        cacheKey,
        runToken,
      });
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to complete eligibility search right now.',
      );
    } finally {
      setLoading(false);
      setStageStatus(null);
    }
  };

  const handleLoadMoreCourses = async () => {
    if (!result || loadingMore || batch2Loading) return;
    setErrorMessage(null);

    // Demo preview mode without uploaded docs: deterministically append additional programs
    if (!hasAnyDocument && result.modelUsed === 'demo-preview') {
      const sampleIncoming = createSampleExpandedPrograms(demoExpandBatch);
      const { merged, addedPrograms, addedUniversities } = mergeExpandedRecommendations(
        result.recommendations,
        sampleIncoming,
        result.filtersApplied,
      );
      setDemoExpandBatch((prev) => prev + 1);

      if (addedPrograms === 0 && addedUniversities === 0) {
        setExhaustedMore(true);
        showToast('All sample expanded degree programs are already displayed.');
        return;
      }

      setResult({ ...result, recommendations: merged });
      showToast(
        `Added ${addedPrograms} more eligible ${addedPrograms === 1 ? 'program' : 'programs'} (+${addedUniversities} universities).`,
      );
      return;
    }

    setLoadingMore(true);
    try {
      const excludePairs = collectExcludedPairs(result.recommendations);
      const compactProfile: CompactApplicantProfile =
        result.compactProfile ||
        activeCompactProfileRef.current || {
          studentName: result.detectedProfile.studentName || 'Applicant',
          degreeTitle: result.detectedProfile.degreeAndMarks || 'Academic Degree',
          university: 'Recognized Institution',
          cgpaOrPercentage: result.detectedProfile.degreeAndMarks || 'Verified',
          gradingScale: 'Standard Scale',
          graduationYear: result.detectedProfile.graduationYear || 'Not specified',
          studyGapYears: result.detectedProfile.studyGapSummary || 'Minimal / Verified',
          topSubjectsWithCredits: result.detectedProfile.keyStrengths || [],
          workExperienceRoles: result.detectedProfile.workExperienceSummary
            ? [result.detectedProfile.workExperienceSummary]
            : [],
          technicalSkills: [],
          recommendedLevel: result.detectedProfile.recommendedLevel || "Master's",
          estimatedGermanGrade: result.detectedProfile.estimatedGermanGrade,
          totalEctsEstimate: result.detectedProfile.totalEctsEstimate,
          intakeMode: result.detectedProfile.intakeMode || 'combined',
        };

      // Zero raw PDFs re-uploaded: Stage 2 expansion uses ONLY cached compactProfile JSON
      const expandedResult = await executeCourseFinderStage2({
        compactProfile,
        existingProfile: result.detectedProfile,
        onStatus: (msg) => setStageStatus(msg),
        filters: result.filtersApplied,
        batchMode: 'expand-more',
        excludePairs,
      });

      const rawIncoming = Array.isArray(expandedResult?.recommendations)
        ? expandedResult.recommendations
        : [];
      const { merged, addedPrograms, addedUniversities } = mergeExpandedRecommendations(
        result.recommendations,
        rawIncoming,
        result.filtersApplied,
      );

      if (addedPrograms === 0 && addedUniversities === 0) {
        setExhaustedMore(true);
        showToast('No additional distinct programs matched these filters.');
        return;
      }

      const updatedResult: CourseFinderResult = {
        ...result,
        recommendations: merged,
      };
      setResult(updatedResult);
      if (activeCacheKeyRef.current) {
        saveCourseFinderResultToCache(activeCacheKeyRef.current, updatedResult);
      }
      showToast(
        `Added ${addedPrograms} more eligible ${addedPrograms === 1 ? 'program' : 'programs'} (+${addedUniversities} universities).`,
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to load more courses right now.',
      );
    } finally {
      setLoadingMore(false);
    }
  };

  const handleCopyForWhatsApp = async () => {
    if (!result) return;
    const summaryText = formatWhatsAppRecommendationsSummary(result);
    try {
      await navigator.clipboard.writeText(summaryText);
      showToast('Copied formatted WhatsApp student summary to clipboard.');
    } catch {
      const ta = document.createElement('textarea');
      ta.value = summaryText;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      showToast('Copied formatted WhatsApp student summary.');
    }
  };

  const handleExportOptionsPdf = () => {
    if (!result) return;
    const filename = exportCourseFinderOptionsPdf(result, profile);
    showToast(`Exported ${filename}`);
  };

  const handleToggleUniversity = (uniKey: string) => {
    setSelectedUniKeys((prev) =>
      prev.includes(uniKey) ? prev.filter((k) => k !== uniKey) : [...prev, uniKey],
    );
  };

  const handleSelectTop5Safe = () => {
    if (!result) return;
    setSelectedUniKeys(getTopSafeUniversityKeys(result.recommendations, 5));
  };

  const handleSelectAllHighMatch = () => {
    if (!result) return;
    setSelectedUniKeys(getHighMatchUniversityKeys(result.recommendations, 85));
  };

  const handleSelectAllUniversities = () => {
    if (!result) return;
    setSelectedUniKeys(getAllFinderUniversityKeys(result.recommendations));
  };

  const totalUniversitiesFound = result
    ? countTotalFinderUniversities(result.recommendations)
    : 0;

  const handleProceedToEctsVerification = () => {
    if (!result) return;
    const queued = collectSelectedQueuedUniversities(
      result.recommendations,
      selectedUniKeys,
    );
    if (queued.length === 0) {
      setErrorMessage('Please select at least one university to verify in the ECTS Shortlist Matcher.');
      return;
    }

    let mode: BatchHandoffMode = 'cv-only-queue';
    if (selectedSavedEval || (result.parsedCourses && result.parsedCourses.length > 0)) {
      mode = 'transcript-ready';
    } else if (transcriptFiles.length > 0) {
      mode = 'raw-transcript-file';
    }

    onProceedToEctsVerification({
      mode,
      universities: queued,
      detectedProfile: result.detectedProfile,
      sourceEvaluationId: result.sourceEvaluationId,
      sourceReport: selectedSavedEval,
      parsedCourses: result.parsedCourses,
      uploadedTranscriptFile: transcriptFiles[0] ?? null,
      uploadedTranscriptFiles: transcriptFiles,
    });
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 space-y-6">
      {/* Top Header Bar */}
      <div className="no-print flex flex-wrap items-start justify-between gap-4">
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
            AI Course &amp; Country Eligibility Finder
          </h1>
          <p className="text-sm text-slate-600 max-w-3xl">
            Upload a Transcript, CV, or both to discover 15–20 eligible degree programs and up to 10
            matching universities per program across your target countries, then verify selected
            universities in batches.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {result && (
            <div
              role="tablist"
              aria-label="Course Finder Mode"
              className="inline-flex items-center rounded-xl border border-slate-200 bg-white p-1"
            >
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === 'intake'}
                onClick={() => setViewMode('intake')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                  viewMode === 'intake'
                    ? 'bg-[#0F172A] text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                1. Intake &amp; Filters
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === 'results'}
                onClick={() => setViewMode('results')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap inline-flex items-center gap-1.5 ${
                  viewMode === 'results'
                    ? 'bg-[#0D9488] text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <span>2. Ranked Options</span>
                <span className="font-mono-tabular px-1.5 py-0.5 rounded bg-black/15 text-[11px]">
                  {result.recommendations.length}
                </span>
              </button>
            </div>
          )}

          {viewMode === 'intake' && (
            <button
              type="button"
              onClick={handleLoadSampleDemo}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border border-slate-300 bg-white text-xs sm:text-sm font-semibold text-slate-800 hover:bg-slate-50 transition-colors whitespace-nowrap"
            >
              <Sparkles className="w-4 h-4 text-[#0D9488]" aria-hidden="true" />
              <span>Load Sample Finder Demo</span>
            </button>
          )}
        </div>
      </div>

      {/* Inline Optimizing / Toast / Error Feedback */}
      {optimizingStatus && (
        <div
          role="status"
          data-testid="pdf-optimizing-pill"
          className="no-print inline-flex items-center gap-2 px-4 py-2 rounded-full border border-teal-200 bg-teal-50 text-teal-900 text-xs font-semibold"
        >
          <Loader2 className="w-3.5 h-3.5 text-[#0D9488] animate-spin shrink-0" aria-hidden="true" />
          <span>{optimizingStatus}</span>
        </div>
      )}

      {toastMessage && (
        <div
          role="status"
          className="no-print flex items-center gap-2.5 px-4 py-3 rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-900 text-sm font-medium"
        >
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" aria-hidden="true" />
          <span>{toastMessage}</span>
        </div>
      )}

      {partialNotice && (
        <div
          role="status"
          data-testid="profile-partial-notice"
          className="no-print flex items-start gap-2.5 px-4 py-3 rounded-xl border border-amber-300 bg-amber-50 text-amber-950 text-xs sm:text-sm"
        >
          <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" aria-hidden="true" />
          <div className="flex-1 min-w-0 leading-relaxed">{partialNotice}</div>
          <button
            type="button"
            onClick={() => setPartialNotice(null)}
            className="text-amber-700 hover:text-amber-950 text-xs font-semibold shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {errorMessage && (
        <div
          role="alert"
          data-testid="course-finder-error"
          className="no-print flex items-start gap-2.5 px-4 py-3 rounded-xl border border-red-200 bg-red-50 text-red-900 text-sm"
        >
          <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{errorMessage}</span>
        </div>
      )}

      {/* =================================================================== */}
      {/* STAGE 1: FLEXIBLE INTAKE WORKSPACE                                  */}
      {/* =================================================================== */}
      {viewMode === 'intake' && (
        <div className="space-y-6">
          {/* Dual Document Dropzones */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-stretch">
            {/* Dropzone A: Academic Transcript / Multi-File Semester DMCs */}
            <section className="bg-white border border-slate-200 rounded-2xl p-6 flex flex-col justify-between gap-4">
              <div className="space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <span className="text-[11px] font-bold uppercase tracking-wider text-[#0D9488]">
                      Dropzone A · Optional if CV Provided
                    </span>
                    <h2 className="text-base font-bold text-[#0F172A] mt-0.5">
                      Academic Transcript / Semester DMCs
                    </h2>
                    <p className="text-xs text-slate-600 mt-0.5">
                      Upload a consolidated transcript, multiple individual Semester DMCs (1st–8th
                      semester), or partial/ongoing DMCs (e.g., 1st–6th/7th semester).
                    </p>
                  </div>
                  {(hasTranscriptUploads || selectedSavedEval) && (
                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-lg whitespace-nowrap font-mono-tabular">
                      <Check className="w-3.5 h-3.5" />
                      {hasTranscriptUploads
                        ? `${transcriptFiles.length} ${transcriptFiles.length === 1 ? 'File' : 'DMCs'}`
                        : 'Imported'}
                    </span>
                  )}
                </div>

                <input
                  ref={transcriptInputRef}
                  data-testid="finder-dmc-file-input"
                  type="file"
                  multiple
                  accept=".pdf,.png,.jpg,.jpeg,.webp,application/pdf,image/png,image/jpeg,image/webp"
                  onChange={handleTranscriptUpload}
                  tabIndex={-1}
                  aria-hidden="true"
                  className="hidden"
                />

                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setTranscriptDragActive(true);
                  }}
                  onDragLeave={() => setTranscriptDragActive(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setTranscriptDragActive(false);
                    void appendTranscriptFiles(e.dataTransfer.files);
                  }}
                  onClick={() => transcriptInputRef.current?.click()}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      transcriptInputRef.current?.click();
                    }
                  }}
                  className={`w-full border border-dashed rounded-xl p-5 text-center transition-colors cursor-pointer ${
                    transcriptDragActive
                      ? 'border-[#0D9488] bg-teal-50/50'
                      : 'border-slate-300 hover:border-[#0D9488] bg-slate-50/70 hover:bg-teal-50/30'
                  }`}
                >
                  <UploadCloud className="w-6 h-6 text-[#0D9488] mx-auto mb-2" aria-hidden="true" />
                  <div className="text-sm font-semibold text-slate-900">
                    {hasTranscriptUploads
                      ? `${transcriptFiles.length} Transcript / Semester ${
                          transcriptFiles.length === 1 ? 'DMC' : 'DMCs'
                        } Attached`
                      : 'Upload Transcript or Multiple Semester DMCs (PDF, JPG, PNG, WEBP)'}
                  </div>
                  <div className="text-xs text-slate-500 mt-0.5">
                    {hasTranscriptUploads
                      ? 'Drop more semester files here or click "+ Add More DMCs / Semesters" below'
                      : 'Select 1–8 semester marksheets together — ongoing 6th/7th-semester degrees fully supported'}
                  </div>
                </div>

                {hasTranscriptUploads && (
                  <div className="space-y-2" data-testid="finder-dmc-file-list">
                    <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
                      {transcriptFiles.map((file, idx) => {
                        const optBadge = formatOptimizationBadge(file);
                        return (
                          <div
                            key={file.id}
                            className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 text-xs"
                          >
                            <div className="min-w-0 space-y-0.5">
                              <div className="flex items-center gap-2 min-w-0">
                                <span className="w-4 h-4 rounded bg-white border border-slate-200 text-[10px] font-bold font-mono-tabular text-slate-600 flex items-center justify-center shrink-0">
                                  {idx + 1}
                                </span>
                                <FileCheck2 className="w-3.5 h-3.5 text-[#0D9488] shrink-0" />
                                <span className="font-medium text-slate-800 truncate">
                                  {file.name}
                                </span>
                                <span className="text-[11px] text-slate-500 font-mono-tabular shrink-0">
                                  ({formatBytes(file.sizeBytes)})
                                </span>
                              </div>
                              {optBadge ? (
                                <div className="text-[11px] font-semibold text-emerald-700 pl-6">
                                  {optBadge}
                                </div>
                              ) : (
                                <div className="text-[11px] text-slate-500 pl-6">
                                  Ready for paced 3-page OCR
                                </div>
                              )}
                            </div>
                            <button
                              type="button"
                              aria-label={`Remove ${file.name}`}
                              onClick={() =>
                                setTranscriptFiles((prev) =>
                                  prev.filter((item) => item.id !== file.id),
                                )
                              }
                              className="text-slate-400 hover:text-red-600 hover:bg-red-50 rounded p-1 shrink-0 transition-colors"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        );
                      })}
                    </div>

                    <button
                      type="button"
                      data-testid="finder-add-more-dmcs-btn"
                      onClick={() => transcriptInputRef.current?.click()}
                      className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-teal-300 bg-teal-50/70 hover:bg-teal-100 text-xs font-semibold text-teal-900 transition-colors"
                    >
                      <Plus className="w-3.5 h-3.5 text-[#0D9488]" aria-hidden="true" />
                      <span>Add More DMCs / Semesters</span>
                    </button>
                  </div>
                )}
              </div>

              {/* 1-Click My Evaluations Import */}
              <div className="pt-3 border-t border-slate-100 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-700 inline-flex items-center gap-1.5">
                    <FolderCheck className="w-3.5 h-3.5 text-[#0D9488]" />
                    Or 1-Click Import from My Evaluations
                  </span>
                  <span className="text-slate-400 font-mono-tabular">
                    {savedEvaluations.length} saved
                  </span>
                </div>

                {savedEvaluations.length === 0 ? (
                  <p className="text-xs text-slate-500 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
                    No saved evaluations yet. Upload a transcript / Semester DMCs above or upload a
                    CV on the right.
                  </p>
                ) : (
                  <div className="space-y-1.5 max-h-36 overflow-y-auto pr-1">
                    {savedEvaluations.map((ev) => {
                      const active = selectedSavedEvalId === ev.id;
                      return (
                        <button
                          key={ev.id}
                          type="button"
                          onClick={() => {
                            const nextId = active ? null : ev.id;
                            setSelectedSavedEvalId(nextId);
                            if (nextId) {
                              setTranscriptFiles([]);
                              const instantProfile = buildCompactProfileFromSavedEvaluation(
                                ev,
                                cvFile ? 'combined' : 'transcript-only',
                              );
                              activeCompactProfileRef.current = instantProfile;
                              showToast(
                                `Imported "${ev.studentName}" evaluation directly into Stage 1 (zero API calls).`,
                              );
                            }
                          }}
                          className={`w-full text-left px-3 py-2 rounded-xl border transition-colors flex items-center justify-between gap-2 ${
                            active
                              ? 'border-[#0D9488] bg-teal-50/50 text-slate-900'
                              : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-800'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="text-xs font-bold truncate">{ev.studentName}</div>
                            <div className="text-[11px] text-slate-500 truncate">
                              {ev.programTitle} · {ev.metrics.convertedLocalGradeLabel}
                            </div>
                          </div>
                          <span className="text-[11px] font-mono-tabular font-semibold text-[#0D9488] shrink-0">
                            {active ? 'Selected' : 'Import'}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </section>

            {/* Dropzone B: CV / Resume */}
            <section className="bg-white border border-slate-200 rounded-2xl p-6 flex flex-col justify-between gap-4">
              <div className="space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                      Dropzone B · Optional if Transcript Provided
                    </span>
                    <h2 className="text-base font-bold text-[#0F172A] mt-0.5">
                      CV / Resume (PDF, Image, or DOCX)
                    </h2>
                    <p className="text-xs text-slate-600 mt-0.5">
                      Extracts graduation year, study gap duration, practical work experience, and
                      technical skills to unlock conversion &amp; management degrees.
                    </p>
                  </div>
                  {cvFile && (
                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-lg whitespace-nowrap">
                      <Check className="w-3.5 h-3.5" />
                      Loaded
                    </span>
                  )}
                </div>

                <input
                  ref={cvInputRef}
                  type="file"
                  accept="application/pdf,image/*,.doc,.docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                  onChange={handleCvUpload}
                  tabIndex={-1}
                  aria-hidden="true"
                  className="hidden"
                />

                <button
                  type="button"
                  onClick={() => cvInputRef.current?.click()}
                  className="w-full border border-dashed border-slate-300 hover:border-[#0D9488] rounded-xl p-5 text-center bg-slate-50/70 hover:bg-teal-50/30 transition-colors cursor-pointer"
                >
                  <Briefcase className="w-6 h-6 text-slate-600 mx-auto mb-2" aria-hidden="true" />
                  <div className="text-sm font-semibold text-slate-900">
                    {cvFile ? `Uploaded: ${cvFile.name}` : 'Upload Student CV / Resume'}
                  </div>
                  <div className="text-xs text-slate-500 mt-0.5">
                    {cvFile
                      ? `${formatBytes(cvFile.sizeBytes)} · Click to replace`
                      : 'Supports PDF, PNG/JPG & DOCX · Detects study gaps & career experience'}
                  </div>
                </button>

                {cvFile && (
                  <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 text-xs">
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-2 min-w-0">
                        <FileText className="w-4 h-4 text-[#0D9488] shrink-0" />
                        <span className="font-medium text-slate-800 truncate">{cvFile.name}</span>
                      </div>
                      {formatOptimizationBadge(cvFile) && (
                        <div className="text-[11px] font-semibold text-emerald-700 pl-6">
                          {formatOptimizationBadge(cvFile)}
                        </div>
                      )}
                    </div>
                    <button
                      type="button"
                      aria-label="Remove CV file"
                      onClick={() => setCvFile(null)}
                      className="text-slate-400 hover:text-red-600 p-1 shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>

              <div className="pt-3 border-t border-slate-100">
                <div className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-3.5 py-2.5 flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-800">Active Matching Mode:</span>
                  <span className="font-medium text-[#0D9488]">{detectedIntakeModeLabel}</span>
                </div>
              </div>
            </section>
          </div>

          {/* Multi-Select Target Countries */}
          <section className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <span className="text-[11px] font-bold uppercase tracking-wider text-[#0D9488]">
                  Target Destinations · Multi-Select
                </span>
                <h2 className="text-base font-bold text-[#0F172A] mt-0.5">
                  Select Target Countries ({selectedCountries.length} Selected)
                </h2>
              </div>

              <div className="flex items-center gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => setSelectedCountries([...availableCountries])}
                  className="font-semibold text-[#0D9488] hover:text-[#0F766E] px-2 py-1"
                >
                  Select All
                </button>
                <span className="text-slate-300">|</span>
                <button
                  type="button"
                  onClick={() => setSelectedCountries([])}
                  className="font-medium text-slate-500 hover:text-slate-800 px-2 py-1"
                >
                  Clear
                </button>
              </div>
            </div>

            <div className="flex flex-wrap gap-2" role="group" aria-label="Target Countries">
              {availableCountries.map((country) => {
                const active = selectedCountries.includes(country);
                return (
                  <button
                    key={country}
                    type="button"
                    aria-pressed={active}
                    onClick={() => handleToggleCountry(country)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold border transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-[#0F172A] border-[#0F172A] text-white'
                        : 'bg-white border-slate-300 text-slate-700 hover:border-[#0D9488] hover:text-[#0F172A]'
                    }`}
                  >
                    {active && <Check className="w-3.5 h-3.5 text-teal-400" aria-hidden="true" />}
                    <span>{country}</span>
                  </button>
                );
              })}
            </div>

            <form
              onSubmit={handleAddCustomCountry}
              className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100"
            >
              <label htmlFor="custom-country-input" className="sr-only">
                Add Custom Country
              </label>
              <input
                id="custom-country-input"
                type="text"
                value={customCountryInput}
                onChange={(e) => setCustomCountryInput(e.target.value)}
                placeholder="Add custom country (e.g., Canada, Ireland, Poland, France)..."
                className="flex-1 min-w-[240px] max-w-md rounded-xl border border-slate-300 px-3.5 py-2 text-xs sm:text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0D9488]"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-300 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-800 transition-colors whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5 text-[#0D9488]" aria-hidden="true" />
                <span>Add Custom Country</span>
              </button>
            </form>
          </section>

          {/* 3 Compact Counseling Filters */}
          <section className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4">
            <div>
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Counseling Filters
              </span>
              <h2 className="text-base font-bold text-[#0F172A] mt-0.5">
                Study Level, English / MOI &amp; Budget Preferences
              </h2>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
              {/* Filter 1: Target Study Level */}
              <div className="space-y-2">
                <div className="text-xs font-bold text-slate-700">1. Target Study Level</div>
                <div className="space-y-1.5" role="radiogroup" aria-label="Target Study Level">
                  {STUDY_LEVEL_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      role="radio"
                      aria-checked={studyLevel === opt.id}
                      onClick={() => setStudyLevel(opt.id)}
                      className={`w-full text-left px-3 py-2 rounded-xl border text-xs font-semibold transition-colors flex items-center justify-between ${
                        studyLevel === opt.id
                          ? 'border-[#0D9488] bg-teal-50/50 text-[#0F172A]'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <span>{opt.label}</span>
                      {studyLevel === opt.id && (
                        <Check className="w-3.5 h-3.5 text-[#0D9488]" aria-hidden="true" />
                      )}
                    </button>
                  ))}
                </div>
              </div>

              {/* Filter 2: English Requirement */}
              <div className="space-y-2">
                <div className="text-xs font-bold text-slate-700">2. English Requirement</div>
                <div className="space-y-1.5" role="radiogroup" aria-label="English Requirement">
                  {ENGLISH_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      role="radio"
                      aria-checked={englishRequirement === opt.id}
                      onClick={() => setEnglishRequirement(opt.id)}
                      className={`w-full text-left px-3 py-2 rounded-xl border text-xs font-semibold transition-colors flex items-center justify-between ${
                        englishRequirement === opt.id
                          ? 'border-[#0D9488] bg-teal-50/50 text-[#0F172A]'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <span>{opt.label}</span>
                      {englishRequirement === opt.id && (
                        <Check className="w-3.5 h-3.5 text-[#0D9488]" aria-hidden="true" />
                      )}
                    </button>
                  ))}
                </div>
                {englishRequirement === 'moi-only' && (
                  <p className="text-[11px] text-[#0D9488] font-medium">
                    Strictly filters to universities accepting Medium of Instruction (MOI) or IELTS
                    waivers.
                  </p>
                )}
              </div>

              {/* Filter 3: Institution & Budget Type */}
              <div className="space-y-2">
                <div className="text-xs font-bold text-slate-700">
                  3. Institution &amp; Budget Type
                </div>
                <div
                  className="space-y-1.5"
                  role="radiogroup"
                  aria-label="Institution and Budget Type"
                >
                  {INSTITUTION_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      role="radio"
                      aria-checked={institutionType === opt.id}
                      onClick={() => setInstitutionType(opt.id)}
                      className={`w-full text-left px-3 py-2 rounded-xl border text-xs font-semibold transition-colors flex items-center justify-between ${
                        institutionType === opt.id
                          ? 'border-[#0D9488] bg-teal-50/50 text-[#0F172A]'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <span>{opt.label}</span>
                      {institutionType === opt.id && (
                        <Check className="w-3.5 h-3.5 text-[#0D9488]" aria-hidden="true" />
                      )}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </section>

          {/* Primary Launch CTA */}
          <div className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-0.5">
              <div className="text-sm font-bold text-[#0F172A]">
                Ready to Match Eligible Courses &amp; Realistic Universities
              </div>
              <div className="text-xs text-slate-600">
                Uses realistic cutoff &amp; study-gap filtering, local caching, and auto-cascade
                reliability.
              </div>
            </div>

            <button
              type="button"
              disabled={!hasAnyDocument || selectedCountries.length === 0 || loading || Boolean(optimizingStatus)}
              onClick={() => runEligibilitySearch(false)}
              className="inline-flex items-center justify-center gap-2.5 px-6 py-3 rounded-xl bg-[#0F172A] text-white text-sm font-semibold hover:bg-slate-800 disabled:opacity-45 disabled:cursor-not-allowed transition-colors whitespace-nowrap"
            >
              {loading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                  <span>
                    {stageStatus || `Analyzing Eligibility Across ${selectedCountries.length} Countries...`}
                  </span>
                </>
              ) : (
                <>
                  <SearchCheck className="w-4 h-4 text-teal-400" aria-hidden="true" />
                  <span>Find Eligible Courses &amp; Universities</span>
                  <ArrowRight className="w-4 h-4" aria-hidden="true" />
                </>
              )}
            </button>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* STAGE 2: RANKED COURSE CARDS, WHATSAPP SHARE & SHORTLIST HANDOFF    */}
      {/* =================================================================== */}
      {viewMode === 'results' && result && (
        <div className="space-y-6">
          {/* Results Summary, Bulk Selection Controls & Primary ECTS Verification Handoff Toolbar */}
          <div className="no-print bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2.5">
                <span
                  data-testid="finder-results-summary"
                  className="text-xs sm:text-sm font-bold text-[#0F172A] font-mono-tabular"
                >
                  Found {result.recommendations.length} Eligible Programs across{' '}
                  {totalUniversitiesFound} Universities
                </span>
                <span className="text-slate-300">·</span>
                <span className="text-xs text-slate-600">
                  {result.filtersApplied.targetCountries.join(', ')}
                </span>
                {result.fromCache && (
                  <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-800">
                    Instant Match · Cached
                  </span>
                )}
                {batch2Loading && (
                  <span
                    data-testid="batch2-loading-pill"
                    className="inline-flex items-center gap-1.5 text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-teal-50 border border-teal-200 text-teal-800"
                  >
                    <Loader2 className="w-3 h-3 animate-spin text-[#0D9488]" aria-hidden="true" />
                    <span>Loading additional university options...</span>
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {hasAnyDocument && (
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => runEligibilitySearch(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-700 transition-colors whitespace-nowrap"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                    <span>Refresh Live</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={handleCopyForWhatsApp}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-teal-300 bg-teal-50 hover:bg-teal-100 text-xs font-semibold text-teal-900 transition-colors whitespace-nowrap"
                >
                  <MessageSquareShare className="w-3.5 h-3.5 text-[#0D9488]" aria-hidden="true" />
                  <span>Copy for WhatsApp</span>
                </button>

                <button
                  type="button"
                  onClick={handleExportOptionsPdf}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 transition-colors whitespace-nowrap"
                >
                  <Printer className="w-3.5 h-3.5 text-slate-600" aria-hidden="true" />
                  <span>Print / Export Options PDF</span>
                </button>

                <button
                  type="button"
                  data-testid="proceed-to-ects-verification-btn"
                  disabled={selectedUniKeys.length === 0}
                  onClick={handleProceedToEctsVerification}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-gradient-to-r from-[#0F172A] to-[#0D9488] hover:from-slate-800 hover:to-[#0F766E] disabled:opacity-45 disabled:cursor-not-allowed text-xs sm:text-[13px] font-semibold text-white shadow-xs transition-all whitespace-nowrap"
                >
                  <ClipboardCheck className="w-4 h-4 text-teal-300 shrink-0" aria-hidden="true" />
                  <span>
                    Proceed to ECTS &amp; Shortlist Verification ({selectedUniKeys.length}{' '}
                    {selectedUniKeys.length === 1 ? 'University' : 'Universities'})
                  </span>
                  <ArrowRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                </button>
              </div>
            </div>

            {/* Bulk Selection Quick Bar */}
            <div className="pt-2.5 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2.5 text-xs">
              <span className="text-slate-600">
                <strong className="text-[#0F172A] font-mono-tabular">
                  {selectedUniKeys.length}
                </strong>{' '}
                of{' '}
                <strong className="text-[#0F172A] font-mono-tabular">
                  {totalUniversitiesFound}
                </strong>{' '}
                universities selected for staggered ECTS audit
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  data-testid="bulk-select-top5"
                  onClick={handleSelectTop5Safe}
                  className="px-2.5 py-1 rounded-lg border border-teal-200 bg-teal-50/70 hover:bg-teal-100 text-[11px] font-semibold text-teal-900 transition-colors"
                >
                  Top 5 Safe
                </button>
                <button
                  type="button"
                  data-testid="bulk-select-high-match"
                  onClick={handleSelectAllHighMatch}
                  className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-[11px] font-semibold text-slate-800 transition-colors"
                >
                  All High-Match (85%+)
                </button>
                <button
                  type="button"
                  data-testid="bulk-select-all"
                  onClick={handleSelectAllUniversities}
                  className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-[11px] font-semibold text-slate-800 transition-colors font-mono-tabular"
                >
                  Select All ({totalUniversitiesFound})
                </button>
                <button
                  type="button"
                  data-testid="bulk-select-clear"
                  onClick={() => setSelectedUniKeys([])}
                  className="px-2.5 py-1 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[11px] font-semibold text-slate-600 transition-colors"
                >
                  Clear
                </button>
              </div>
            </div>
          </div>

          {/* Top Applicant Profile Detected Bar */}
          <section
            aria-label="Applicant Profile Detected"
            className="bg-white border border-slate-200 rounded-2xl overflow-hidden"
          >
            <div className="px-5 py-3 bg-[#0F172A] text-white flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider">
                <GraduationCap className="w-4 h-4 text-teal-400" aria-hidden="true" />
                <span>Applicant Profile Detected · {result.detectedProfile.studentName}</span>
              </div>
              <span className="text-[11px] font-semibold text-teal-300">
                {result.detectedProfile.intakeMode === 'combined'
                  ? 'Transcript + CV Combined'
                  : result.detectedProfile.intakeMode === 'transcript-only'
                    ? 'Transcript-Only Assessment'
                    : 'CV-Only Assessment'}
                {result.filtersApplied.englishRequirement === 'moi-only'
                  ? ' · MOI / Without IELTS Only'
                  : ''}
              </span>
            </div>

            <div className="p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
              <div className="space-y-1">
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Degree &amp; Marks
                </div>
                <div className="text-xs font-bold text-[#0F172A] leading-snug">
                  {result.detectedProfile.degreeAndMarks}
                </div>
                {result.detectedProfile.degreeCompletionStatus && (
                  <div
                    data-testid="degree-completion-status-badge"
                    className="inline-flex items-center text-[11px] font-semibold px-2 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-900"
                  >
                    {result.detectedProfile.degreeCompletionStatus}
                  </div>
                )}
                {result.detectedProfile.estimatedGermanGrade && (
                  <div className="text-[11px] text-[#0D9488] font-semibold font-mono-tabular">
                    Est. German Scale: {result.detectedProfile.estimatedGermanGrade}
                  </div>
                )}
              </div>

              <div className="space-y-1">
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Graduation &amp; Study Gap
                </div>
                <div className="text-xs font-bold text-[#0F172A] font-mono-tabular">
                  Graduated: {result.detectedProfile.graduationYear}
                </div>
                <div className="text-xs text-slate-600 leading-snug">
                  {result.detectedProfile.studyGapSummary}
                </div>
              </div>

              <div className="space-y-1">
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Key Strengths
                </div>
                <div className="flex flex-wrap gap-1.5 pt-0.5">
                  {(result.detectedProfile?.keyStrengths || []).slice(0, 4).map((strength) => (
                    <span
                      key={strength}
                      className="text-[11px] font-medium px-2 py-0.5 rounded bg-slate-100 text-slate-800 border border-slate-200"
                    >
                      {strength}
                    </span>
                  ))}
                </div>
              </div>

              <div className="space-y-1">
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Experience &amp; Next Level
                </div>
                <div className="text-xs font-bold text-[#0D9488]">
                  {result.detectedProfile.recommendedLevel}
                </div>
                <div className="text-xs text-slate-600 leading-snug">
                  {result.detectedProfile.workExperienceSummary}
                </div>
              </div>
            </div>
          </section>

          {/* Ranked Course Cards */}
          <div className="space-y-5">
            {result.recommendations.map((program) => {
              const badge = getEligibilityBadgeStyle(program.matchPercent);
              return (
                <article
                  key={program.id}
                  className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs"
                >
                  {/* Program Header */}
                  <div className="px-6 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3 bg-slate-50/50">
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="w-8 h-8 rounded-lg bg-[#0F172A] text-white text-xs font-bold font-mono-tabular flex items-center justify-center shrink-0">
                        #{program.rank}
                      </span>
                      <div className="min-w-0">
                        <h2 className="text-base sm:text-lg font-bold text-[#0F172A] leading-snug">
                          {program.programTitle}
                        </h2>
                        <div className="text-xs text-slate-500">{program.degreeLevel}</div>
                      </div>
                    </div>

                    <span
                      className={`inline-flex items-center px-3 py-1 rounded-lg border text-xs font-bold font-mono-tabular whitespace-nowrap ${badge.badgeClass}`}
                    >
                      {badge.label}
                    </span>
                  </div>

                  {/* Why You Qualify */}
                  <div className="px-6 py-4 space-y-2.5">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                      Why You Qualify
                    </div>
                    <ul className="space-y-1.5">
                      {program.whyYouQualify.map((bullet, idx) => (
                        <li
                          key={idx}
                          className="flex items-start gap-2 text-xs sm:text-[13px] text-slate-700 leading-relaxed"
                        >
                          <Check
                            className="w-3.5 h-3.5 text-[#0D9488] shrink-0 mt-1"
                            aria-hidden="true"
                          />
                          <span>{bullet}</span>
                        </li>
                      ))}
                    </ul>
                    {program.studyGapOrMoiNote && (
                      <div className="text-xs text-[#0F766E] bg-teal-50/60 border border-teal-200/70 rounded-lg px-3 py-2">
                        {program.studyGapOrMoiNote}
                      </div>
                    )}
                  </div>

                  {/* High-Density Matching Universities Sub-Table (Up to 10 Universities) */}
                  <div className="px-6 pb-5">
                    <div className="overflow-x-auto rounded-xl border border-slate-200">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                            <th className="no-print py-2.5 pl-3.5 pr-2 w-10">Select</th>
                            <th className="py-2.5 px-3.5">University &amp; Program</th>
                            <th className="py-2.5 px-2.5">Type</th>
                            <th className="py-2.5 px-3">English / MOI</th>
                            <th className="py-2.5 px-3">Cutoff &amp; Tuition</th>
                            <th className="py-2.5 px-2.5">Intake</th>
                            <th className="py-2.5 px-3 text-right">Match</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 text-xs">
                          {program.universities.map((uni) => {
                            const uniKey = buildFinderUniversityKey(program.id, uni.id);
                            const isChecked = selectedUniKeys.includes(uniKey);
                            const uniScore = uni.universityMatchScore ?? program.matchPercent;
                            const showSpecificTitle =
                              uni.programTitle &&
                              uni.programTitle.trim().toLowerCase() !==
                                program.programTitle.trim().toLowerCase();
                            const scoreTone =
                              uniScore >= 85
                                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                : uniScore >= 72
                                  ? 'bg-teal-50 text-teal-800 border-teal-200'
                                  : 'bg-amber-50 text-amber-800 border-amber-200';
                            return (
                              <tr
                                key={uni.id}
                                className={`transition-colors ${
                                  isChecked ? 'bg-teal-50/45 hover:bg-teal-50/75' : 'hover:bg-slate-50/70'
                                }`}
                              >
                                <td className="no-print py-2.5 pl-3.5 pr-2 align-middle">
                                  <input
                                    type="checkbox"
                                    checked={isChecked}
                                    onChange={() => handleToggleUniversity(uniKey)}
                                    aria-label={`Select ${uni.universityName} for ${uni.programTitle || program.programTitle}`}
                                    className="w-4 h-4 rounded border-slate-300 text-[#0D9488] focus:ring-[#0D9488] cursor-pointer accent-[#0D9488]"
                                  />
                                </td>
                                <td className="py-2.5 px-3.5">
                                  <div className="font-bold text-[#0F172A]">
                                    {uni.universityName}
                                  </div>
                                  {showSpecificTitle && (
                                    <div className="text-[11px] font-medium text-slate-600 mt-0.5">
                                      {uni.programTitle}
                                    </div>
                                  )}
                                  <div className="text-[11px] text-slate-500 inline-flex items-center gap-1 mt-0.5">
                                    <Globe2 className="w-3 h-3 text-[#0D9488]" aria-hidden="true" />
                                    <span>{uni.country}</span>
                                  </div>
                                </td>
                                <td className="py-2.5 px-2.5 whitespace-nowrap">
                                  <span
                                    className={`inline-block text-[11px] font-semibold px-2 py-0.5 rounded border ${
                                      uni.institutionType === 'Public'
                                        ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                                        : 'border-slate-200 bg-slate-100 text-slate-700'
                                    }`}
                                  >
                                    {uni.institutionType}
                                  </span>
                                </td>
                                <td className="py-2.5 px-3 text-slate-700 font-medium whitespace-nowrap">
                                  {uni.englishOrMoi || uni.englishAndCutoff}
                                </td>
                                <td className="py-2.5 px-3 text-slate-600 font-mono-tabular">
                                  {uni.cutoffAndTuition || uni.tuitionAndIntakes}
                                </td>
                                <td className="py-2.5 px-2.5 text-slate-600 font-mono-tabular whitespace-nowrap">
                                  {uni.intake || 'Sep / Oct'}
                                </td>
                                <td className="py-2.5 px-3 text-right whitespace-nowrap">
                                  <span
                                    className={`inline-flex items-center px-2 py-0.5 rounded border text-[11px] font-bold font-mono-tabular ${scoreTone}`}
                                  >
                                    {uniScore}%
                                  </span>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>

          {/* Subtle Auto-Chained Batch 2 Background Progress Strip */}
          {batch2Loading && (
            <div
              role="status"
              className="no-print flex items-center justify-center gap-2.5 px-4 py-3 rounded-xl border border-teal-200 bg-teal-50/70 text-teal-900 text-xs font-semibold"
            >
              <Loader2 className="w-4 h-4 animate-spin text-[#0D9488]" aria-hidden="true" />
              <span>Loading additional university options...</span>
            </div>
          )}

          {/* Unlimited Expander: + Load More Courses & Universities */}
          <div className="no-print bg-white border border-slate-200 rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-0.5">
              <div className="text-sm font-bold text-[#0F172A]">
                Want even more eligible degree options across {result.filtersApplied.targetCountries.join(', ')}?
              </div>
              <div className="text-xs text-slate-600">
                Appends 8–10 additional distinct programs and matching universities using your
                cached Stage 1 profile (zero PDF re-upload).
              </div>
            </div>

            <button
              type="button"
              data-testid="load-more-courses-btn"
              disabled={loadingMore || batch2Loading || exhaustedMore}
              onClick={handleLoadMoreCourses}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl border border-[#0F172A] bg-white hover:bg-[#0F172A] hover:text-white text-[#0F172A] text-xs sm:text-sm font-semibold disabled:opacity-45 disabled:cursor-not-allowed transition-colors whitespace-nowrap"
            >
              {loadingMore || batch2Loading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                  <span>
                    {batch2Loading
                      ? 'Loading additional university options...'
                      : 'Loading More Eligible Courses & Universities...'}
                  </span>
                </>
              ) : exhaustedMore ? (
                <>
                  <CheckCircle2 className="w-4 h-4 text-[#0D9488]" aria-hidden="true" />
                  <span>All Matching Programs Loaded</span>
                </>
              ) : (
                <>
                  <Plus className="w-4 h-4 text-[#0D9488]" aria-hidden="true" />
                  <span>Load More Courses &amp; Universities</span>
                </>
              )}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
