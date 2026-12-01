import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  Layers,
  Loader2,
  Plus,
  Sparkles,
  Trophy,
} from 'lucide-react';
import { getBackupGeminiKeysHeader } from '../utils/apiKeys';
import { fetchJsonWithWakeupRetry } from '../utils/courseFinderClient';
import { chunkItemsIntoBatches } from '../utils/courseFinderEngine';
import {
  applyCachedCriteriaToStudent,
  lookupCachedUniversityCriteria,
  saveUniversityCriteriaToCache,
} from '../utils/criteriaCache';
import {
  enforceUniqueCourseAssignments,
  getEligibleTranscriptCourses,
  matchCoursesToRequirements,
} from '../utils/eligibilityAudit';
import {
  compressTranscriptCourses,
  estimateOfflineBulkUniversities,
  estimateOfflineProgramCriteria,
  mapCodesOrIdsToCourseIds,
} from '../utils/offlineEstimator';
import {
  buildShortlistComparisonMatrix,
  createShortlistItem,
  formatLanguageSummary,
  formatTimelineSummary,
  normalizeEligibilityAuditState,
} from '../utils/shortlistEngine';
import { ShortlistUniversityCard, tierBadgeClasses } from './ShortlistUniversityCard';
import type {
  CourseItem,
  EligibilityAuditState,
  EligibilityRequirement,
  EvaluationReport,
  UniversityShortlistItem,
} from '../types/evaluation';

interface EligibilityAuditCardProps {
  report: EvaluationReport;
  courses: CourseItem[];
  audit?: EligibilityAuditState;
  autoAuditTriggerId?: number;
  onChangeAudit: (next: EligibilityAuditState) => void;
}

export const EligibilityAuditCard: React.FC<EligibilityAuditCardProps> = ({
  report,
  courses,
  audit,
  autoAuditTriggerId = 0,
  onChangeAudit,
}) => {
  const normalizedState = useMemo(
    () => normalizeEligibilityAuditState(audit, report.targetCountry),
    [audit, report.targetCountry],
  );
  const shortlist = normalizedState.shortlist ?? [];

  const [expanded, setExpanded] = useState(shortlist.length > 0);
  const [expandedUniIds, setExpandedUniIds] = useState<Record<string, boolean>>(() => {
    const initial: Record<string, boolean> = {};
    shortlist.forEach((u, idx) => {
      initial[u.id] = idx === 0;
    });
    return initial;
  });

  const [showBulkPaste, setShowBulkPaste] = useState(false);
  const [bulkText, setBulkText] = useState('');
  const [bulkLoading, setBulkLoading] = useState(false);
  const [bulkError, setBulkError] = useState<string | null>(null);
  const [autoAuditProgress, setAutoAuditProgress] = useState<{
    currentBatch: number;
    totalBatches: number;
    completedCount: number;
    total: number;
    batchNames: string;
  } | null>(null);

  const lastAutoAuditTriggerRef = useRef<number>(0);
  const onChangeAuditRef = useRef(onChangeAudit);
  onChangeAuditRef.current = onChangeAudit;

  const eligibleCourses = useMemo(() => getEligibleTranscriptCourses(courses), [courses]);

  const effectiveReport = useMemo<EvaluationReport>(
    () => ({
      ...report,
      courses,
      eligibilityAudit: normalizedState,
    }),
    [report, courses, normalizedState],
  );

  const matrix = useMemo(
    () => buildShortlistComparisonMatrix(effectiveReport),
    [effectiveReport],
  );

  const rowByUniId = useMemo(() => {
    const map = new Map<string, (typeof matrix.allItems)[number]>();
    matrix.allItems.forEach((r) => map.set(r.item.id, r));
    return map;
  }, [matrix.allItems]);

  const commitAudit = (
    nextShortlist: UniversityShortlistItem[],
    nextIncludeInPdf = normalizedState.includeInPdf,
    nextShowCoursesInPrint = Boolean(normalizedState.showMatchedCoursesInPrint),
  ) => {
    const first = nextShortlist[0];
    const firstTitle = first
      ? [first.universityName, first.programTitle].filter(Boolean).join(' — ')
      : '';

    onChangeAuditRef.current({
      targetProgramName: firstTitle,
      rawCriteriaText: first?.rawCriteriaText ?? '',
      includeInPdf: nextIncludeInPdf,
      showMatchedCoursesInPrint: nextShowCoursesInPrint,
      requirements: first?.requirements ?? [],
      shortlist: nextShortlist,
    });
  };

  // Automatically execute 429-safe criteria & ECTS audit in staggered batches of 3 for queued universities handed off from Course Finder
  useEffect(() => {
    if (!autoAuditTriggerId || autoAuditTriggerId === lastAutoAuditTriggerRef.current) return;
    const pendingItems = shortlist.filter((u) => u.requirements.length === 0);
    if (pendingItems.length === 0) return;

    lastAutoAuditTriggerRef.current = autoAuditTriggerId;
    setExpanded(true);

    let cancelled = false;
    const compressedCourses = compressTranscriptCourses(eligibleCourses);

    const auditSingleQueuedUniversity = async (
      item: UniversityShortlistItem,
      globalIndex: number,
    ): Promise<{
      id: string;
      patch: Partial<UniversityShortlistItem> | null;
      usedNetwork: boolean;
    }> => {
      const displayName = [item.universityName.trim(), item.programTitle.trim()]
        .filter(Boolean)
        .join(' — ');

      // 1. Zero-quota permanent criteria cache check first
      const cached = lookupCachedUniversityCriteria({
        programUrl: item.programUrl,
        universityName: item.universityName,
        programTitle: item.programTitle,
        targetCountry: item.targetCountry,
      });

      if (cached) {
        return {
          id: item.id,
          patch: applyCachedCriteriaToStudent(cached, courses, item),
          usedNetwork: false,
        };
      }

      // 2. Live API call with calm 6s -> 12s auto-resume backoff + 429-safe offline fallback
      let patch: Partial<UniversityShortlistItem> | null = null;
      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const { data: payload } = await fetchJsonWithWakeupRetry<Record<string, any>>(
          '/api/eligibility-audit',
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              ...getBackupGeminiKeysHeader(),
            },
            body: JSON.stringify({
              programUrl: (item.programUrl || '').trim(),
              targetProgramName: displayName,
              targetCountry: item.targetCountry,
              criteriaText: item.rawCriteriaText.trim(),
              courses: compressedCourses,
            }),
          },
          {
            autoResumeDelaysMs: [6000, 12000],
            onAutoResume: ({ message }) => {
              if (!cancelled) {
                setAutoAuditProgress((prev) =>
                  prev ? { ...prev, batchNames: `${item.universityName} (${message})` } : prev,
                );
              }
            },
          },
        );
        {
          const assigned = new Set<string>();
          const rawReqs = Array.isArray(payload.requirements) ? payload.requirements : [];
          const mappedRequirements: EligibilityRequirement[] = rawReqs.map(
            (reqItem: Record<string, unknown>, idx: number) => {
              const codes = Array.isArray(reqItem.matchedCourseCodes)
                ? reqItem.matchedCourseCodes.map(String)
                : Array.isArray(reqItem.matchedCourseIds)
                ? reqItem.matchedCourseIds.map(String)
                : [];
              return {
                id: String(reqItem.id || `req-${Date.now()}-${globalIndex}-${idx + 1}`),
                subjectName: String(reqItem.subjectName || `Subject Area ${idx + 1}`),
                requiredEcts: Math.max(0, Number(reqItem.requiredEcts) || 0),
                keywords: Array.isArray(reqItem.keywords)
                  ? reqItem.keywords.map(String).filter(Boolean)
                  : [],
                matchedCourseIds: mapCodesOrIdsToCourseIds(codes, eligibleCourses, assigned),
              };
            },
          );

          const totalMapped = mappedRequirements.reduce(
            (sum, r) => sum + r.matchedCourseIds.length,
            0,
          );
          const dedupedRequirements = enforceUniqueCourseAssignments(
            courses,
            totalMapped === 0 && mappedRequirements.length > 0
              ? matchCoursesToRequirements(courses, mappedRequirements)
              : mappedRequirements,
          );

          if (dedupedRequirements.length === 0) {
            patch = estimateOfflineProgramCriteria({
              programUrl: item.programUrl,
              universityName: item.universityName,
              programTitle: item.programTitle,
              targetCountry: item.targetCountry,
              criteriaText: item.rawCriteriaText,
              courses,
            });
          } else {
            const nextAdmissionType =
              payload.admissionType === 'nc-free' || payload.admissionType === 'nc-restricted'
                ? payload.admissionType
                : item.admissionType;
            const nextMinCutoff =
              typeof payload.minGradeCutoff === 'string' && payload.minGradeCutoff.trim()
                ? payload.minGradeCutoff.trim()
                : item.minGradeCutoff;
            const nextLang =
              typeof payload.languageRequirement === 'string' &&
              payload.languageRequirement.trim()
                ? payload.languageRequirement.trim()
                : item.languageRequirement;

            const resolvedPatch: Partial<UniversityShortlistItem> = {
              admissionType: nextAdmissionType,
              admissionTypeSource: payload.admissionTypeSource || 'Extracted from Criteria',
              minGradeCutoff: nextMinCutoff,
              cutoffSource: payload.cutoffSource || 'Extracted from Criteria',
              languageRequirement: nextLang,
              moiMentioned:
                typeof payload.moiMentioned === 'boolean'
                  ? payload.moiMentioned
                  : item.moiMentioned,
              intakeLabel: payload.intakeLabel || item.intakeLabel,
              applicationOpens: payload.applicationOpens || item.applicationOpens,
              applicationDeadline: payload.applicationDeadline || item.applicationDeadline,
              submissionPortal: payload.submissionPortal || item.submissionPortal,
              tuitionSummary: payload.tuitionSummary || item.tuitionSummary,
              matchOrigin: 'api',
              cachedAt: new Date().toISOString(),
              requirements: dedupedRequirements,
            };
            patch = resolvedPatch;

            saveUniversityCriteriaToCache({
              universityName: item.universityName,
              programTitle: item.programTitle,
              programUrl: item.programUrl,
              targetCountry: item.targetCountry,
              admissionType: nextAdmissionType,
              admissionTypeSource: resolvedPatch.admissionTypeSource,
              minGradeCutoff: nextMinCutoff,
              cutoffSource: resolvedPatch.cutoffSource,
              languageRequirement: nextLang,
              moiMentioned: resolvedPatch.moiMentioned,
              intakeLabel: resolvedPatch.intakeLabel,
              applicationOpens: resolvedPatch.applicationOpens,
              applicationDeadline: resolvedPatch.applicationDeadline,
              submissionPortal: resolvedPatch.submissionPortal,
              tuitionSummary: resolvedPatch.tuitionSummary,
              requirements: dedupedRequirements.map((r) => ({
                subjectName: r.subjectName,
                requiredEcts: r.requiredEcts,
                keywords: r.keywords,
              })),
            });
          }
        }
      } catch {
        patch = estimateOfflineProgramCriteria({
          programUrl: item.programUrl,
          universityName: item.universityName,
          programTitle: item.programTitle,
          targetCountry: item.targetCountry,
          criteriaText: item.rawCriteriaText,
          courses,
        });
      }

      return { id: item.id, patch, usedNetwork: true };
    };

    const runQueuedAutoAudit = async () => {
      let workingShortlist = [...shortlist];
      const batches = chunkItemsIntoBatches(pendingItems, 3);
      let completedCount = 0;

      for (let bIdx = 0; bIdx < batches.length; bIdx += 1) {
        if (cancelled) return;
        const batch = batches[bIdx];
        const batchNames = batch
          .map((u, idx) => u.universityName.trim() || `University #${completedCount + idx + 1}`)
          .join(', ');

        setAutoAuditProgress({
          currentBatch: bIdx + 1,
          totalBatches: batches.length,
          completedCount,
          total: pendingItems.length,
          batchNames,
        });

        const batchResults = await Promise.all(
          batch.map((item, localIdx) =>
            auditSingleQueuedUniversity(item, completedCount + localIdx),
          ),
        );

        if (cancelled) return;

        let anyChanged = false;
        const patchById = new Map<string, Partial<UniversityShortlistItem>>();
        let batchUsedNetwork = false;
        for (const res of batchResults) {
          if (res.usedNetwork) batchUsedNetwork = true;
          if (res.patch) {
            patchById.set(res.id, res.patch);
            anyChanged = true;
          }
        }

        completedCount += batch.length;

        if (anyChanged) {
          workingShortlist = workingShortlist.map((u) => {
            const p = patchById.get(u.id);
            return p ? { ...u, ...p } : u;
          });
          const first = workingShortlist[0];
          const firstTitle = first
            ? [first.universityName, first.programTitle].filter(Boolean).join(' — ')
            : '';
          onChangeAuditRef.current({
            targetProgramName: firstTitle,
            rawCriteriaText: first?.rawCriteriaText ?? '',
            includeInPdf: true,
            showMatchedCoursesInPrint: Boolean(normalizedState.showMatchedCoursesInPrint),
            requirements: first?.requirements ?? [],
            shortlist: workingShortlist,
          });
        }

        // Staggered 1.2s pause between batches whenever live API calls ran to eliminate 429 bursts
        if (bIdx < batches.length - 1 && batchUsedNetwork) {
          setAutoAuditProgress({
            currentBatch: bIdx + 1,
            totalBatches: batches.length,
            completedCount,
            total: pendingItems.length,
            batchNames: `Pausing 1.2s before Batch ${bIdx + 2}/${batches.length} (429 rate-limit protection)`,
          });
          await new Promise((resolve) => setTimeout(resolve, 1200));
        }
      }

      if (!cancelled) {
        setAutoAuditProgress(null);
      }
    };

    void runQueuedAutoAudit();
    return () => {
      cancelled = true;
    };
  }, [autoAuditTriggerId]);

  const handleToggleIncludeInPdf = () => {
    commitAudit(shortlist, !normalizedState.includeInPdf);
  };

  const handleToggleShowCoursesInPrint = () => {
    commitAudit(
      shortlist,
      normalizedState.includeInPdf,
      !Boolean(normalizedState.showMatchedCoursesInPrint),
    );
  };

  const handleAddUniversity = () => {
    const newItem = createShortlistItem(report.targetCountry);
    const nextShortlist = [...shortlist, newItem];
    commitAudit(nextShortlist);
    setExpanded(true);
    setExpandedUniIds((prev) => ({ ...prev, [newItem.id]: true }));
  };

  const handleUpdateUniversity = (
    uniId: string,
    patch: Partial<UniversityShortlistItem>,
  ) => {
    const nextShortlist = shortlist.map((u) =>
      u.id === uniId ? { ...u, ...patch } : u,
    );
    commitAudit(nextShortlist);
  };

  const handleDeleteUniversity = (uniId: string) => {
    const nextShortlist = shortlist.filter((u) => u.id !== uniId);
    commitAudit(nextShortlist);
  };

  const handleFocusMatrixRow = (uniId: string) => {
    setExpanded(true);
    setExpandedUniIds((prev) => ({ ...prev, [uniId]: true }));
    setTimeout(() => {
      const el = document.getElementById(`uni-card-${uniId}`);
      if (el && typeof el.scrollIntoView === 'function') {
        el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    }, 30);
  };

  const handleBulkExtract = async () => {
    if (!bulkText.trim()) {
      setBulkError('Please paste requirements for 2–8 target universities before parsing.');
      return;
    }

    setBulkLoading(true);
    setBulkError(null);
    try {
      let payload: Record<string, unknown> | null = null;
      try {
        const res = await fetchJsonWithWakeupRetry<Record<string, unknown>>(
          '/api/eligibility-audit-bulk',
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              ...getBackupGeminiKeysHeader(),
            },
            body: JSON.stringify({
              bulkText,
              defaultCountry: report.targetCountry,
              courses: compressTranscriptCourses(eligibleCourses),
            }),
          },
          {
            autoResumeDelaysMs: [6000, 12000],
          },
        );
        payload = res.data;
      } catch (retryErr: unknown) {
        const msg = retryErr instanceof Error ? retryErr.message : '';
        if (/429|503|RESOURCE_EXHAUSTED|UNAVAILABLE|High demand/i.test(msg)) {
          const offlineList = estimateOfflineBulkUniversities(
            bulkText,
            report.targetCountry,
            courses,
          );
          const nextShortlist = [...shortlist, ...offlineList];
          commitAudit(nextShortlist);
          setExpanded(true);
          setShowBulkPaste(false);
          setBulkText('');
          setExpandedUniIds((prev) => {
            const next = { ...prev };
            offlineList.forEach((u, idx) => {
              next[u.id] = idx === 0;
            });
            return next;
          });
          return;
        }
        throw retryErr;
      }

      const rawIncoming: Array<Record<string, unknown>> = Array.isArray(payload?.universities)
        ? (payload.universities as Array<Record<string, unknown>>)
        : [];
      if (rawIncoming.length === 0) {
        throw new Error(
          'No separate university entries were detected. Try separating each university with a heading or blank line.',
        );
      }

      const incoming: UniversityShortlistItem[] = rawIncoming.map((rawUni, uniIdx) => {
        const assigned = new Set<string>();
        const rawReqs = Array.isArray(rawUni.requirements)
          ? (rawUni.requirements as Array<Record<string, unknown>>)
          : [];
        const mappedReqs: EligibilityRequirement[] = rawReqs.map((r, rIdx) => {
          const codes = Array.isArray(r.matchedCourseCodes)
            ? r.matchedCourseCodes.map(String)
            : Array.isArray(r.matchedCourseIds)
            ? r.matchedCourseIds.map(String)
            : [];
          return {
            id: String(r.id || `req-${Date.now()}-${uniIdx + 1}-${rIdx + 1}`),
            subjectName: String(r.subjectName || `Subject Area ${rIdx + 1}`),
            requiredEcts: Math.max(0, Number(r.requiredEcts) || 0),
            keywords: Array.isArray(r.keywords) ? r.keywords.map(String).filter(Boolean) : [],
            matchedCourseIds: mapCodesOrIdsToCourseIds(codes, eligibleCourses, assigned),
          };
        });

        const totalMapped = mappedReqs.reduce((s, r) => s + r.matchedCourseIds.length, 0);
        const dedupedReqs = enforceUniqueCourseAssignments(
          courses,
          totalMapped === 0 && mappedReqs.length > 0
            ? matchCoursesToRequirements(courses, mappedReqs)
            : mappedReqs,
        );

        const uniItem = createShortlistItem(report.targetCountry, {
          ...(rawUni as Partial<UniversityShortlistItem>),
          matchOrigin: 'api',
          cachedAt: new Date().toISOString(),
          requirements: dedupedReqs,
        });

        // Persist each extracted university permanently in localStorage cache
        if (dedupedReqs.length > 0) {
          saveUniversityCriteriaToCache({
            universityName: uniItem.universityName,
            programTitle: uniItem.programTitle,
            programUrl: uniItem.programUrl,
            targetCountry: uniItem.targetCountry,
            admissionType: uniItem.admissionType,
            admissionTypeSource: uniItem.admissionTypeSource,
            minGradeCutoff: uniItem.minGradeCutoff,
            cutoffSource: uniItem.cutoffSource,
            languageRequirement: uniItem.languageRequirement,
            moiMentioned: uniItem.moiMentioned,
            intakeLabel: uniItem.intakeLabel,
            applicationOpens: uniItem.applicationOpens,
            applicationDeadline: uniItem.applicationDeadline,
            submissionPortal: uniItem.submissionPortal,
            tuitionSummary: uniItem.tuitionSummary,
            requirements: dedupedReqs.map((r) => ({
              subjectName: r.subjectName,
              requiredEcts: r.requiredEcts,
              keywords: r.keywords,
            })),
          });
        }

        return uniItem;
      });

      const nextShortlist = [...shortlist, ...incoming];
      commitAudit(nextShortlist);
      setExpanded(true);
      setShowBulkPaste(false);
      setBulkText('');
      setExpandedUniIds((prev) => {
        const next = { ...prev };
        incoming.forEach((u, idx) => {
          next[u.id] = idx === 0;
        });
        return next;
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (/429|RESOURCE_EXHAUSTED|quota|rate limit|503|UNAVAILABLE/i.test(msg)) {
        const offlineList = estimateOfflineBulkUniversities(
          bulkText,
          report.targetCountry,
          courses,
        );
        commitAudit([...shortlist, ...offlineList]);
        setExpanded(true);
        setShowBulkPaste(false);
        setBulkText('');
      } else {
        setBulkError(msg || 'Failed to parse bulk university criteria.');
      }
    } finally {
      setBulkLoading(false);
    }
  };

  const safeCount = matrix.portfolio.safeApplications.length;
  const borderlineCount = matrix.portfolio.borderlineApplications.length;
  const riskCount = matrix.portfolio.notRecommendedApplications.length;
  const pendingCount = Math.max(0, shortlist.length - matrix.rows.length);

  return (
    <>
      {/* Interactive Screen Shortlist Engine (Hidden on Print) */}
      <section
        id="shortlist-section"
        aria-label="Target University Shortlist & ECTS Eligibility Engine"
        className="no-print scroll-mt-36 border border-slate-200 rounded-xl bg-white overflow-hidden"
      >
        {/* Header Bar */}
        <div className="px-5 py-4 bg-slate-50/70 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            aria-expanded={expanded}
            className="flex items-center gap-3 text-left min-w-0 group focus:outline-none"
          >
            <div className="w-9 h-9 rounded-lg bg-slate-900 text-white flex items-center justify-center shrink-0">
              <ClipboardCheck className="w-4 h-4" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm sm:text-base font-bold text-slate-900 group-hover:text-blue-800 transition-colors">
                  Target University Shortlist &amp; ECTS Eligibility Engine
                </h2>
                {shortlist.length > 0 && (
                  <span className="inline-flex items-center px-2 py-0.5 rounded border border-slate-300 bg-white text-[11px] font-semibold font-mono-tabular text-slate-800">
                    {shortlist.length} {shortlist.length === 1 ? 'University' : 'Universities'}
                    {matrix.rows.length > 0
                      ? ` · ${safeCount} Safe · ${borderlineCount} Borderline · ${riskCount} Risk`
                      : ''}
                    {pendingCount > 0 ? ` · ${pendingCount} Awaiting Criteria` : ''}
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500">
                Compare unlimited target universities across 50 European (EHEA) + US/Saudi grading
                scales with auto-ranked readiness verdicts.
              </p>
            </div>
            <span className="ml-1 text-slate-500 group-hover:text-slate-900 shrink-0">
              {expanded ? (
                <ChevronUp className="w-4 h-4" aria-hidden="true" />
              ) : (
                <ChevronDown className="w-4 h-4" aria-hidden="true" />
              )}
            </span>
          </button>

          {autoAuditProgress && (
            <div
              role="status"
              data-testid="auto-audit-progress"
              className="w-full flex items-center gap-2.5 px-3.5 py-2.5 rounded-lg bg-teal-50 border border-teal-200 text-xs font-semibold text-teal-900"
            >
              <Loader2 className="w-3.5 h-3.5 text-[#0D9488] animate-spin shrink-0" />
              <span>
                Running 429-Safe ECTS Audit · Batch {autoAuditProgress.currentBatch}/
                {autoAuditProgress.totalBatches} ({autoAuditProgress.completedCount}/
                {autoAuditProgress.total} Universities): {autoAuditProgress.batchNames}...
              </span>
            </div>
          )}

          {/* Toggle Switch: Include in Printed PDF */}
          <div className="flex flex-wrap items-center gap-4 shrink-0">
            <div className="flex items-center gap-2.5">
              <label
                htmlFor="include-eligibility-pdf-toggle"
                className="text-xs font-medium text-slate-700 cursor-pointer select-none"
              >
                Include University Shortlist &amp; Eligibility Audit in Printed PDF
              </label>
              <button
                id="include-eligibility-pdf-toggle"
                type="button"
                role="switch"
                aria-checked={normalizedState.includeInPdf}
                onClick={handleToggleIncludeInPdf}
                className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2 ${
                  normalizedState.includeInPdf ? 'bg-blue-700' : 'bg-slate-300'
                }`}
              >
                <span
                  className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow-xs transition duration-150 ease-in-out ${
                    normalizedState.includeInPdf ? 'translate-x-4' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>

            {normalizedState.includeInPdf && (
              <div className="flex items-center gap-2 pl-3 border-l border-slate-200">
                <label
                  htmlFor="show-matched-courses-print-toggle"
                  className="text-[11px] font-medium text-slate-600 cursor-pointer select-none"
                >
                  List individual course codes in PDF
                </label>
                <button
                  id="show-matched-courses-print-toggle"
                  type="button"
                  role="switch"
                  aria-checked={Boolean(normalizedState.showMatchedCoursesInPrint)}
                  onClick={handleToggleShowCoursesInPrint}
                  className={`relative inline-flex h-4 w-7 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 focus-visible:ring-offset-2 ${
                    normalizedState.showMatchedCoursesInPrint ? 'bg-[#0D9488]' : 'bg-slate-300'
                  }`}
                >
                  <span
                    className={`pointer-events-none inline-block h-3 w-3 transform rounded-full bg-white shadow-xs transition duration-150 ease-in-out ${
                      normalizedState.showMatchedCoursesInPrint ? 'translate-x-3' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Expandable Body */}
        {expanded && (
          <div className="p-5 space-y-6">
            {/* Action Strip: Add Another University + Quick Bulk Paste */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={handleAddUniversity}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Add Another University / Program</span>
                </button>

                <button
                  type="button"
                  onClick={() => setShowBulkPaste((v) => !v)}
                  aria-expanded={showBulkPaste}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border text-xs font-semibold transition-colors ${
                    showBulkPaste
                      ? 'border-blue-600 bg-blue-50 text-blue-900'
                      : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
                  }`}
                >
                  <Layers className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Quick Bulk Paste (Multiple Universities)</span>
                </button>
              </div>

              <span className="text-xs text-slate-500">
                Reuses parsed transcript ({eligibleCourses.length} unique passed courses) — zero
                re-uploading.
              </span>
            </div>

            {/* Quick Bulk Paste Panel */}
            {showBulkPaste && (
              <div className="p-4 rounded-xl border border-blue-200 bg-blue-50/40 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-xs font-bold text-slate-900">
                      Quick Bulk Paste — Extract 2 to 8 Target Universities (URLs or Criteria)
                    </h3>
                    <p className="text-[11px] text-slate-600">
                      Paste official program URLs and/or admission criteria copied from multiple
                      university websites (Germany, Italy, UK, Netherlands, France, etc.). Each
                      university will be parsed with IELTS, deadlines, portal, and ranked fit.
                    </p>
                  </div>
                </div>

                <label htmlFor="bulk-universities-textarea" className="sr-only">
                  Paste admission URLs or criteria for multiple universities
                </label>
                <textarea
                  id="bulk-universities-textarea"
                  rows={5}
                  placeholder={`Example (paste URLs or criteria):\n1) https://www.uni-bonn.de/en/studying/degree-programs/... (University of Bonn — M.Sc. Agricultural & Food Economics)\n2) Politecnico di Milano (Italy) — M.Sc. Computer Science: cutoff 24/30, IELTS 6.0, deadline March 15, requires 60 ECTS Computer Science.\n3) University of Edinburgh (UK) — MSc Data Science: NC-Restricted, 1st Honours, IELTS 7.0, 40 ECTS CS & 30 ECTS Math.`}
                  value={bulkText}
                  onChange={(e) => setBulkText(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 bg-white text-xs sm:text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
                />

                {bulkError && (
                  <div
                    role="alert"
                    className="flex items-start gap-2 p-2.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800"
                  >
                    <AlertCircle className="w-4 h-4 shrink-0 text-red-600 mt-0.5" />
                    <span>{bulkError}</span>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowBulkPaste(false)}
                    className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={handleBulkExtract}
                    disabled={bulkLoading}
                    className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-blue-700 text-white text-xs font-semibold hover:bg-blue-800 disabled:opacity-60"
                  >
                    {bulkLoading ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                        <span>Parsing &amp; Auditing All Universities...</span>
                      </>
                    ) : (
                      <>
                        <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Parse &amp; Audit All Universities</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            )}

            {/* Master "University Shortlist Comparison Matrix" (Auto-Ranked) */}
            {matrix.rows.length >= 1 && (
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Trophy className="w-4 h-4 text-teal-700" aria-hidden="true" />
                    <h3 className="text-sm font-bold text-slate-900">
                      Master University Shortlist Comparison Matrix (Auto-Ranked)
                    </h3>
                  </div>
                  <span className="text-[11px] text-slate-500">
                    Click any row to open and edit that university&rsquo;s module mapping.
                  </span>
                </div>

                <div className="border border-slate-200 rounded-xl overflow-x-auto">
                  <table className="shortlist-matrix-table w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-900 text-white text-[11px] font-semibold">
                        <th className="py-2.5 px-3 w-12">Rank</th>
                        <th className="py-2.5 px-3">University &amp; Program</th>
                        <th className="py-2.5 px-3">Subject ECTS Match</th>
                        <th className="py-2.5 px-3">Converted Local Grade vs. Cutoff</th>
                        <th className="py-2.5 px-3">Language / IELTS</th>
                        <th className="py-2.5 px-3">Open &amp; Deadline</th>
                        <th className="py-2.5 px-3">Risk Flags</th>
                        <th className="py-2.5 px-3 text-right">Match Score &amp; Verdict</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 text-xs">
                      {matrix.rows.map((row) => {
                        const uniTitle =
                          [row.item.universityName.trim(), row.item.programTitle.trim()]
                            .filter(Boolean)
                            .join(' — ') || 'Untitled Target University';
                        const langSummary = formatLanguageSummary(row.item);
                        const timelineSummary = formatTimelineSummary(row.item);
                        const portalText = (row.item.submissionPortal || '').trim();

                        return (
                          <tr
                            key={`matrix-${row.item.id}`}
                            className="hover:bg-slate-50/90 transition-colors align-top"
                          >
                            <td className="py-2.5 px-3 font-mono-tabular font-bold text-slate-900">
                              #{row.rank}
                            </td>

                            <td className="py-2.5 px-3">
                              <button
                                type="button"
                                onClick={() => handleFocusMatrixRow(row.item.id)}
                                className="text-left group focus:outline-none"
                              >
                                <div className="font-semibold text-slate-900 group-hover:text-blue-700 group-hover:underline">
                                  {uniTitle}
                                </div>
                                <div className="mt-1 flex flex-wrap items-center gap-1.5">
                                  <span className="inline-flex items-center px-1.5 py-0.5 rounded border border-slate-200 bg-slate-50 text-[10px] font-semibold text-slate-700">
                                    {row.countryProfile.countryCode} ·{' '}
                                    {row.countryProfile.countryName}
                                  </span>
                                  <span className="text-[10px] text-slate-500">
                                    {row.item.admissionType === 'auto'
                                      ? 'Auto-Detect'
                                      : row.item.admissionType === 'nc-restricted'
                                      ? 'NC-Restricted'
                                      : 'NC-Free'}
                                  </span>
                                </div>
                              </button>
                            </td>

                            <td className="py-2.5 px-3 font-medium text-slate-800">
                              {row.subjectMatchSummary}
                            </td>

                            <td className="py-2.5 px-3">
                              <div className="font-mono-tabular font-semibold text-slate-900">
                                {row.cutoffResult.comparisonDisplay}
                              </div>
                              <div className="text-[11px] text-slate-500 mt-0.5">
                                {row.countryProfile.creditConversionNote}
                              </div>
                            </td>

                            <td className="py-2.5 px-3">
                              <div className="font-medium text-slate-900">{langSummary}</div>
                              {portalText && (
                                <div className="text-[11px] text-slate-500 mt-0.5">
                                  {portalText}
                                </div>
                              )}
                            </td>

                            <td className="py-2.5 px-3">
                              <div className="font-medium text-slate-900">{timelineSummary}</div>
                              {row.item.intakeLabel && (
                                <div className="text-[11px] text-slate-500 mt-0.5">
                                  {row.item.intakeLabel}
                                </div>
                              )}
                            </td>

                            <td className="py-2.5 px-3">
                              {row.riskFlags.length > 0 ? (
                                <div className="flex flex-wrap gap-1">
                                  {row.riskFlags.map((flag) => (
                                    <span
                                      key={flag}
                                      className="inline-flex items-center px-1.5 py-0.5 rounded border border-amber-200 bg-amber-50 text-[10px] font-medium text-amber-900"
                                    >
                                      {flag}
                                    </span>
                                  ))}
                                </div>
                              ) : (
                                <span className="inline-flex items-center px-1.5 py-0.5 rounded border border-emerald-200 bg-emerald-50 text-[10px] font-medium text-emerald-800">
                                  Clean Fit
                                </span>
                              )}
                            </td>

                            <td className="py-2.5 px-3 text-right whitespace-nowrap">
                              <div className="font-mono-tabular font-bold text-sm text-slate-900">
                                {row.readinessScore}%
                              </div>
                              <span
                                className={`mt-1 inline-flex items-center px-2 py-0.5 rounded border text-[10px] font-bold font-mono-tabular ${tierBadgeClasses(
                                  row.verdictTier,
                                )}`}
                              >
                                {row.verdictBadgeLabel}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* Shortlisted University Detail Cards Stack */}
            {shortlist.length > 0 ? (
              <div className="space-y-4">
                {shortlist.map((item) => {
                  const evaluatedRow = rowByUniId.get(item.id);
                  if (!evaluatedRow) return null;
                  return (
                    <ShortlistUniversityCard
                      key={item.id}
                      row={evaluatedRow}
                      courses={courses}
                      eligibleCourses={eligibleCourses}
                      isExpanded={Boolean(expandedUniIds[item.id])}
                      onToggleExpand={() =>
                        setExpandedUniIds((prev) => ({
                          ...prev,
                          [item.id]: !prev[item.id],
                        }))
                      }
                      onUpdateItem={(patch) => handleUpdateUniversity(item.id, patch)}
                      onDelete={() => handleDeleteUniversity(item.id)}
                    />
                  );
                })}
              </div>
            ) : (
              <div className="p-6 border border-dashed border-slate-300 rounded-xl text-center space-y-2 bg-slate-50/40">
                <p className="text-xs sm:text-sm font-medium text-slate-700">
                  No target universities in your comparison shortlist yet.
                </p>
                <p className="text-xs text-slate-500">
                  Click &ldquo;Add Another University / Program&rdquo; to analyze a program URL or
                  criteria across 52 country scales, or use &ldquo;Quick Bulk Paste&rdquo; to
                  compare up to 8 universities at once.
                </p>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Print-Only Shortlist Comparison Matrix & Scorecards (Visible ONLY in @media print when toggle is ON) */}
      {normalizedState.includeInPdf && matrix.rows.length > 0 && (
        <section
          aria-label="University Shortlist Comparison Matrix Print Summary"
          className="hidden print:block print-page-break-before space-y-5"
        >
          <div className="print-break-inside-avoid space-y-2.5">
            <div>
              <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#0D9488]">
                Target Program Admissions Readiness
              </div>
              <h2 className="text-base font-bold text-[#0F172A]">
                University Shortlist Comparison Matrix (Auto-Ranked)
              </h2>
              <p className="text-xs text-slate-600">
                Evaluated {matrix.rows.length} target{' '}
                {matrix.rows.length === 1 ? 'university' : 'universities'} across native academic
                scales, credit conversions, language proofs, deadlines, and subject ECTS prerequisites.
              </p>
            </div>

            <div className="border border-[#CBD5E1] rounded-lg overflow-hidden">
              <table className="shortlist-matrix-table w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#CBD5E1] bg-[#0F172A] text-white text-[10px] font-semibold">
                    <th className="py-2 px-2">Rank</th>
                    <th className="py-2 px-2">University &amp; Program</th>
                    <th className="py-2 px-2">Subject Match</th>
                    <th className="py-2 px-2">Local Grade / Cutoff</th>
                    <th className="py-2 px-2">Language / IELTS</th>
                    <th className="py-2 px-2">Open &amp; Deadline</th>
                    <th className="py-2 px-2">Risk Flags</th>
                    <th className="py-2 px-2 text-right">Verdict</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-[10px]">
                  {matrix.rows.map((row, idx) => {
                    const uniTitle =
                      [row.item.universityName.trim(), row.item.programTitle.trim()]
                        .filter(Boolean)
                        .join(' — ') || 'Target University';

                    return (
                      <tr
                        key={`print-matrix-${row.item.id}`}
                        className={idx % 2 === 1 ? 'bg-[#F8FAFC]' : 'bg-white'}
                      >
                        <td className="py-2 px-2 font-mono-tabular font-bold text-[#0F172A]">
                          #{row.rank}
                        </td>
                        <td className="py-2 px-2">
                          <div className="font-semibold text-[#0F172A]">{uniTitle}</div>
                          <div className="text-[9px] text-slate-600">
                            {row.countryProfile.countryName} ({row.countryProfile.countryCode}) ·{' '}
                            {row.item.admissionType === 'auto'
                              ? 'Auto-Detect'
                              : row.item.admissionType === 'nc-restricted'
                              ? 'NC-Restricted'
                              : 'NC-Free'}
                          </div>
                        </td>
                        <td className="py-2 px-2">{row.subjectMatchSummary}</td>
                        <td className="py-2 px-2 font-mono-tabular">
                          <div>{row.cutoffResult.comparisonDisplay}</div>
                          <div className="text-[9px] text-slate-500">
                            {row.countryProfile.creditConversionNote}
                          </div>
                        </td>
                        <td className="py-2 px-2">
                          <div className="font-medium text-slate-900">
                            {formatLanguageSummary(row.item)}
                          </div>
                          {row.item.submissionPortal && (
                            <div className="text-[9px] text-slate-500">
                              {row.item.submissionPortal}
                            </div>
                          )}
                        </td>
                        <td className="py-2 px-2">
                          <div>{formatTimelineSummary(row.item)}</div>
                          {row.item.intakeLabel && (
                            <div className="text-[9px] text-slate-500">{row.item.intakeLabel}</div>
                          )}
                        </td>
                        <td className="py-2 px-2">
                          {row.riskFlags.length > 0 ? row.riskFlags.join(', ') : 'Clean Fit'}
                        </td>
                        <td className="py-2 px-2 text-right font-mono-tabular font-bold text-[#0F172A]">
                          {row.readinessScore}% · {row.verdictBadgeLabel}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {matrix.rows.map((row) => {
            if (row.scorecard.rows.length === 0) return null;
            const uniTitle =
              [row.item.universityName.trim(), row.item.programTitle.trim()]
                .filter(Boolean)
                .join(' — ') || 'Target University';

            return (
              <div
                key={`print-uni-${row.item.id}`}
                className="print-break-inside-avoid space-y-2 pt-1"
              >
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-[#0F172A]">
                      #{row.rank} {uniTitle} ({row.countryProfile.countryName})
                    </h3>
                    <p className="text-[11px] text-slate-600">
                      Native Grade: {row.countryProfile.primaryGradeLabel} (
                      {row.countryProfile.secondaryGradeLabel}) ·{' '}
                      {row.countryProfile.creditConversionNote} · Language:{' '}
                      {formatLanguageSummary(row.item)} · {formatTimelineSummary(row.item)}
                      {row.item.submissionPortal ? ` · ${row.item.submissionPortal}` : ''}
                    </p>
                  </div>
                  <span
                    className={`inline-flex items-center px-2 py-0.5 rounded border text-[10px] font-bold font-mono-tabular ${tierBadgeClasses(
                      row.verdictTier,
                    )}`}
                  >
                    {row.readinessScore}% · {row.verdictBadgeLabel}
                  </span>
                </div>

                <div className="border border-[#CBD5E1] rounded-lg overflow-hidden">
                  <table className="eligibility-audit-table w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-[#CBD5E1] bg-[#0F172A] text-white text-[10.5px] font-semibold">
                        <th className="py-1.5 px-3">Required Subject Area / Module</th>
                        <th className="py-1.5 px-3 text-right">Required ECTS</th>
                        <th className="py-1.5 px-3 text-right">Earned ECTS</th>
                        <th className="py-1.5 px-3 text-right">Surplus / Deficit</th>
                        <th className="py-1.5 px-3 text-right">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 text-[10.5px]">
                      {row.scorecard.rows.map((modRow, modIdx) => {
                        const matchedCount = modRow.matchedCourses.length;
                        return (
                          <tr
                            key={`print-mod-${row.item.id}-${modRow.requirement.id}`}
                            className={modIdx % 2 === 1 ? 'bg-[#F8FAFC]' : 'bg-white'}
                          >
                            <td className="py-1.5 px-3">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-semibold text-[#0F172A]">
                                  {modRow.requirement.subjectName}
                                </span>
                                <span className="inline-flex items-center px-1.5 py-0.5 rounded border border-teal-200 bg-[#F0FDFA] text-[9.5px] font-semibold font-mono-tabular text-[#0F172A]">
                                  {matchedCount}{' '}
                                  {matchedCount === 1 ? 'Matched Course' : 'Matched Courses'}
                                </span>
                              </div>
                              {normalizedState.showMatchedCoursesInPrint && matchedCount > 0 && (
                                <div className="text-[9.5px] text-slate-500 mt-1 font-mono-tabular">
                                  {modRow.matchedCourses
                                    .map(
                                      (c) =>
                                        `${c.courseCode} (${c.convertedCredits.toFixed(2)} ECTS)`,
                                    )
                                    .join(', ')}
                                </div>
                              )}
                            </td>
                            <td className="py-1.5 px-3 text-right font-mono-tabular">
                              {modRow.requirement.requiredEcts.toFixed(1)}
                            </td>
                            <td className="py-1.5 px-3 text-right font-mono-tabular font-semibold">
                              {modRow.earnedEcts.toFixed(1)}
                            </td>
                            <td className="py-1.5 px-3 text-right font-mono-tabular font-semibold">
                              {modRow.deltaLabel}
                            </td>
                            <td className="py-1.5 px-3 text-right font-mono-tabular font-bold">
                              {modRow.statusLabel}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            );
          })}
        </section>
      )}
    </>
  );
};
