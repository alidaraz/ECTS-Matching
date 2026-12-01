import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Database,
  ExternalLink,
  Globe,
  Languages,
  Landmark,
  Link2,
  Loader2,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
  WifiOff,
  X,
  XCircle,
} from 'lucide-react';
import { JURISDICTIONS } from '../data/jurisdictions';
import { getBackupGeminiKeysHeader } from '../utils/apiKeys';
import { fetchJsonWithWakeupRetry } from '../utils/courseFinderClient';
import {
  applyCachedCriteriaToStudent,
  lookupCachedUniversityCriteria,
  saveUniversityCriteriaToCache,
} from '../utils/criteriaCache';
import {
  assignCourseToBucket,
  enforceUniqueCourseAssignments,
  matchCoursesToRequirements,
  removeCourseFromBucket,
} from '../utils/eligibilityAudit';
import {
  compressTranscriptCourses,
  estimateOfflineProgramCriteria,
  mapCodesOrIdsToCourseIds,
} from '../utils/offlineEstimator';
import {
  formatLanguageSummary,
  formatTimelineSummary,
  type EvaluatedShortlistRow,
} from '../utils/shortlistEngine';
import type {
  AdmissionType,
  CourseItem,
  DetectionSource,
  EligibilityRequirement,
  EligibilityStatus,
  ShortlistVerdictTier,
  UniversityShortlistItem,
} from '../types/evaluation';

interface ShortlistUniversityCardProps {
  row: EvaluatedShortlistRow;
  courses: CourseItem[];
  eligibleCourses: CourseItem[];
  isExpanded: boolean;
  onToggleExpand: () => void;
  onUpdateItem: (patch: Partial<UniversityShortlistItem>) => void;
  onDelete: () => void;
}

function statusBadgeClasses(status: EligibilityStatus | 'PENDING'): string {
  if (status === 'ELIGIBLE') {
    return 'border-emerald-300 bg-emerald-50 text-emerald-800';
  }
  if (status === 'BORDERLINE') {
    return 'border-amber-300 bg-amber-50 text-amber-800';
  }
  if (status === 'DEFICIT') {
    return 'border-red-300 bg-red-50 text-red-800';
  }
  return 'border-slate-200 bg-slate-50 text-slate-600';
}

export function tierBadgeClasses(tier: ShortlistVerdictTier): string {
  if (tier === 'PENDING') {
    return 'border-slate-300 bg-slate-100 text-slate-700';
  }
  if (tier === 'SAFE') {
    return 'border-emerald-300 bg-emerald-50 text-emerald-800';
  }
  if (tier === 'BORDERLINE') {
    return 'border-amber-300 bg-amber-50 text-amber-800';
  }
  return 'border-red-300 bg-red-50 text-red-800';
}

function sourceTagClasses(source?: DetectionSource): string {
  if (
    source === 'Extracted from URL/Criteria' ||
    source === 'Extracted from Criteria'
  ) {
    return 'text-teal-700';
  }
  if (
    source === 'AI-Estimated (Verify on Portal)' ||
    source === 'Offline Academic Estimate'
  ) {
    return 'text-amber-700';
  }
  return 'text-slate-500';
}

export const ShortlistUniversityCard: React.FC<ShortlistUniversityCardProps> = ({
  row,
  courses,
  eligibleCourses,
  isExpanded,
  onToggleExpand,
  onUpdateItem,
  onDelete,
}) => {
  const { item, scorecard, countryProfile, cutoffResult } = row;
  const [activeTab, setActiveTab] = useState<'ai-paste' | 'manual'>(
    item.requirements.length > 0 &&
      !item.rawCriteriaText.trim() &&
      !(item.programUrl || '').trim()
      ? 'manual'
      : 'ai-paste',
  );
  const [extracting, setExtracting] = useState(false);
  const [autoResumeStatus, setAutoResumeStatus] = useState<string | null>(null);
  const [extractError, setExtractError] = useState<string | null>(null);

  const sanitizedRequirements = useMemo(
    () => enforceUniqueCourseAssignments(courses, item.requirements),
    [courses, item.requirements],
  );

  const assignedCourseIds = useMemo(() => {
    const set = new Set<string>();
    sanitizedRequirements.forEach((r) => r.matchedCourseIds.forEach((id) => set.add(id)));
    return set;
  }, [sanitizedRequirements]);

  const displayName =
    [item.universityName.trim(), item.programTitle.trim()].filter(Boolean).join(' — ') ||
    'Untitled Target University';

  const languageDisplay = formatLanguageSummary(item);
  const timelineDisplay = formatTimelineSummary(item);
  const portalDisplay = (item.submissionPortal || '').trim() || 'Check Portal';

  const handleExtractRequirements = async (forceRefresh = false) => {
    const cleanUrl = (item.programUrl || '').trim();
    const cleanCriteria = item.rawCriteriaText.trim();

    if (!cleanUrl && !cleanCriteria) {
      setExtractError(
        'Please enter an Official Program / Admission Page URL or paste criteria text before extracting.',
      );
      return;
    }

    setExtractError(null);

    // 1. Check Permanent University Criteria Cache first (0ms local match, zero API quota)
    if (!forceRefresh) {
      const cached = lookupCachedUniversityCriteria({
        programUrl: cleanUrl,
        universityName: item.universityName,
        programTitle: item.programTitle,
        targetCountry: item.targetCountry,
      });
      if (cached) {
        const cachedPatch = applyCachedCriteriaToStudent(cached, courses, item);
        onUpdateItem(cachedPatch);
        return;
      }
    }

    setExtracting(true);
    setAutoResumeStatus(null);
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let payload: Record<string, any>;
      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const res = await fetchJsonWithWakeupRetry<Record<string, any>>(
          '/api/eligibility-audit',
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              ...getBackupGeminiKeysHeader(),
            },
            body: JSON.stringify({
              programUrl: cleanUrl,
              targetProgramName:
                displayName === 'Untitled Target University' ? '' : displayName,
              targetCountry: item.targetCountry,
              criteriaText: cleanCriteria,
              // Compressed deduplicated passed courses (~70% token reduction)
              courses: compressTranscriptCourses(eligibleCourses),
            }),
          },
          {
            autoResumeDelaysMs: [6000, 12000],
            onAutoResume: ({ message }) => setAutoResumeStatus(message),
          },
        );
        payload = res.data;
        setAutoResumeStatus(null);
      } catch (retryErr: unknown) {
        setAutoResumeStatus(null);
        const msg = retryErr instanceof Error ? retryErr.message : '';
        if (/429|503|RESOURCE_EXHAUSTED|UNAVAILABLE|High demand/i.test(msg)) {
          const offlinePatch = estimateOfflineProgramCriteria({
            programUrl: cleanUrl,
            universityName: item.universityName,
            programTitle: item.programTitle,
            targetCountry: item.targetCountry,
            criteriaText: cleanCriteria,
            courses,
          });
          onUpdateItem(offlinePatch);
          return;
        }
        throw retryErr;
      }

      const assigned = new Set<string>();
      const rawReqs = Array.isArray(payload.requirements) ? payload.requirements : [];
      const mappedRequirements: EligibilityRequirement[] = rawReqs.map(
        (reqItem: Record<string, unknown>, idx: number) => {
          const codes = Array.isArray(reqItem.matchedCourseCodes)
            ? reqItem.matchedCourseCodes.map(String)
            : Array.isArray(reqItem.matchedCourseIds)
            ? reqItem.matchedCourseIds.map(String)
            : [];
          const matchedCourseIds = mapCodesOrIdsToCourseIds(codes, eligibleCourses, assigned);
          return {
            id: String(reqItem.id || `req-${Date.now()}-${idx + 1}`),
            subjectName: String(reqItem.subjectName || `Subject Area ${idx + 1}`),
            requiredEcts: Math.max(0, Number(reqItem.requiredEcts) || 0),
            keywords: Array.isArray(reqItem.keywords)
              ? reqItem.keywords.map(String).filter(Boolean)
              : [],
            matchedCourseIds,
          };
        },
      );

      // If AI returned requirements without mapped codes, run local matcher in 0ms
      const totalMapped = mappedRequirements.reduce(
        (sum, r) => sum + r.matchedCourseIds.length,
        0,
      );
      const deduped = enforceUniqueCourseAssignments(
        courses,
        totalMapped === 0 && mappedRequirements.length > 0
          ? matchCoursesToRequirements(courses, mappedRequirements)
          : mappedRequirements,
      );

      const resolvedUniName =
        item.universityName.trim() ||
        (typeof payload.universityName === 'string' && payload.universityName.trim()) ||
        (payload.targetProgramName
          ? String(payload.targetProgramName).split(/\s+[—–-]\s+/)[0]?.trim() || ''
          : '');

      const resolvedProgTitle =
        item.programTitle.trim() ||
        (typeof payload.programTitle === 'string' && payload.programTitle.trim()) ||
        (payload.targetProgramName && String(payload.targetProgramName).includes('—')
          ? String(payload.targetProgramName).split(/\s+[—–-]\s+/).slice(1).join(' — ').trim()
          : '');

      const resolvedCountry =
        typeof payload.targetCountry === 'string' && payload.targetCountry.trim()
          ? payload.targetCountry.trim()
          : item.targetCountry;

      const patch: Partial<UniversityShortlistItem> = {
        requirements: deduped,
        matchOrigin: 'api',
        cachedAt: new Date().toISOString(),
      };

      if (!item.universityName.trim() && resolvedUniName) {
        patch.universityName = resolvedUniName;
      }
      if (!item.programTitle.trim() && resolvedProgTitle) {
        patch.programTitle = resolvedProgTitle;
      }
      if (resolvedCountry) {
        patch.targetCountry = resolvedCountry;
      }
      if (typeof payload.languageRequirement === 'string' && payload.languageRequirement.trim()) {
        patch.languageRequirement = payload.languageRequirement.trim();
      }
      if (typeof payload.moiMentioned === 'boolean') {
        patch.moiMentioned = payload.moiMentioned;
      }
      if (typeof payload.intakeLabel === 'string' && payload.intakeLabel.trim()) {
        patch.intakeLabel = payload.intakeLabel.trim();
      }
      if (typeof payload.applicationOpens === 'string' && payload.applicationOpens.trim()) {
        patch.applicationOpens = payload.applicationOpens.trim();
      }
      if (typeof payload.applicationDeadline === 'string' && payload.applicationDeadline.trim()) {
        patch.applicationDeadline = payload.applicationDeadline.trim();
      }
      if (typeof payload.submissionPortal === 'string' && payload.submissionPortal.trim()) {
        patch.submissionPortal = payload.submissionPortal.trim();
      }
      if (typeof payload.tuitionSummary === 'string' && payload.tuitionSummary.trim()) {
        patch.tuitionSummary = payload.tuitionSummary.trim();
      }

      const nextAdmissionType =
        (item.admissionType === 'auto' || item.admissionTypeSource !== 'Manual') &&
        (payload.admissionType === 'nc-free' || payload.admissionType === 'nc-restricted')
          ? payload.admissionType
          : item.admissionType;
      const nextAdmissionSource =
        (item.admissionType === 'auto' || item.admissionTypeSource !== 'Manual') &&
        (payload.admissionType === 'nc-free' || payload.admissionType === 'nc-restricted')
          ? payload.admissionTypeSource
          : item.admissionTypeSource;

      if (nextAdmissionType !== item.admissionType) {
        patch.admissionType = nextAdmissionType;
        patch.admissionTypeSource = nextAdmissionSource;
      }

      const nextCutoff =
        (!item.minGradeCutoff.trim() || item.cutoffSource !== 'Manual') &&
        typeof payload.minGradeCutoff === 'string' &&
        payload.minGradeCutoff.trim()
          ? payload.minGradeCutoff.trim()
          : item.minGradeCutoff;
      const nextCutoffSource =
        (!item.minGradeCutoff.trim() || item.cutoffSource !== 'Manual') &&
        typeof payload.minGradeCutoff === 'string' &&
        payload.minGradeCutoff.trim()
          ? payload.cutoffSource
          : item.cutoffSource;

      if (nextCutoff !== item.minGradeCutoff) {
        patch.minGradeCutoff = nextCutoff;
        patch.cutoffSource = nextCutoffSource;
      }

      onUpdateItem(patch);

      // Save extracted university criteria permanently to localStorage for zero-quota future matches
      if (deduped.length > 0) {
        saveUniversityCriteriaToCache({
          universityName: resolvedUniName,
          programTitle: resolvedProgTitle,
          programUrl: cleanUrl,
          targetCountry: resolvedCountry,
          admissionType: nextAdmissionType,
          admissionTypeSource: nextAdmissionSource,
          minGradeCutoff: nextCutoff,
          cutoffSource: nextCutoffSource,
          languageRequirement: patch.languageRequirement ?? item.languageRequirement,
          moiMentioned: patch.moiMentioned ?? item.moiMentioned,
          intakeLabel: patch.intakeLabel ?? item.intakeLabel,
          applicationOpens: patch.applicationOpens ?? item.applicationOpens,
          applicationDeadline: patch.applicationDeadline ?? item.applicationDeadline,
          submissionPortal: patch.submissionPortal ?? item.submissionPortal,
          tuitionSummary: patch.tuitionSummary ?? item.tuitionSummary,
          requirements: deduped.map((r) => ({
            subjectName: r.subjectName,
            requiredEcts: r.requiredEcts,
            keywords: r.keywords,
          })),
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (/429|RESOURCE_EXHAUSTED|quota|rate limit|503|UNAVAILABLE/i.test(msg)) {
        const offlinePatch = estimateOfflineProgramCriteria({
          programUrl: cleanUrl,
          universityName: item.universityName,
          programTitle: item.programTitle,
          targetCountry: item.targetCountry,
          criteriaText: cleanCriteria,
          courses,
        });
        onUpdateItem(offlinePatch);
      } else {
        setExtractError(
          msg ||
            'Automated extraction failed. Please paste criteria into the Additional / Backup Criteria Text box below.',
        );
      }
    } finally {
      setExtracting(false);
    }
  };

  const handleAddManualRequirement = () => {
    const newReq: EligibilityRequirement = {
      id: `req-${Date.now()}-${sanitizedRequirements.length + 1}`,
      subjectName: 'New Subject Module',
      requiredEcts: 18,
      keywords: [],
      matchedCourseIds: [],
    };
    onUpdateItem({ requirements: [...sanitizedRequirements, newReq] });
  };

  const handleUpdateRequirementField = (
    reqId: string,
    patch: Partial<EligibilityRequirement>,
  ) => {
    const next = sanitizedRequirements.map((r) => (r.id === reqId ? { ...r, ...patch } : r));
    onUpdateItem({ requirements: next });
  };

  const handleDeleteRequirement = (reqId: string) => {
    const next = sanitizedRequirements.filter((r) => r.id !== reqId);
    onUpdateItem({ requirements: next });
  };

  const handleRunManualAutoMatch = () => {
    const matched = matchCoursesToRequirements(courses, sanitizedRequirements);
    onUpdateItem({ requirements: matched });
  };

  const handleAssignCourse = (courseId: string, targetReqId: string) => {
    if (!courseId || !targetReqId) return;
    const next = assignCourseToBucket(sanitizedRequirements, courseId, targetReqId);
    onUpdateItem({ requirements: next });
  };

  const handleRemoveCourse = (courseId: string, reqId: string) => {
    const next = removeCourseFromBucket(sanitizedRequirements, courseId, reqId);
    onUpdateItem({ requirements: next });
  };

  return (
    <article
      id={`uni-card-${item.id}`}
      className="border border-slate-200 rounded-xl bg-white overflow-hidden shadow-2xs"
    >
      {/* Collapsible University Header */}
      <div className="px-4 py-3 bg-slate-50/80 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={onToggleExpand}
          aria-expanded={isExpanded}
          className="flex flex-wrap items-center gap-2.5 text-left min-w-0 flex-1 group focus:outline-none"
        >
          <span className="inline-flex items-center justify-center w-7 h-7 rounded-md bg-slate-900 text-white text-xs font-bold font-mono-tabular shrink-0">
            {row.isConfigured ? `#${row.rank}` : '—'}
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-bold text-slate-900 group-hover:text-blue-800 transition-colors">
                {displayName}
              </span>
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-slate-200 bg-white text-[11px] font-semibold text-slate-700">
                <Globe className="w-3 h-3 text-slate-500" aria-hidden="true" />
                {countryProfile.countryName} ({countryProfile.countryCode})
              </span>
              <span className="inline-flex items-center px-2 py-0.5 rounded border border-slate-200 bg-white text-[11px] font-medium text-slate-600">
                {item.admissionType === 'auto'
                  ? 'Auto-Detect (AI)'
                  : item.admissionType === 'nc-restricted'
                  ? 'NC-Restricted'
                  : 'NC-Free'}
              </span>
              {item.matchOrigin === 'cache' && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-emerald-300 bg-emerald-50 text-[11px] font-semibold text-emerald-800">
                  <Database className="w-3 h-3" aria-hidden="true" />
                  <span>Instant Match · Cached Criteria</span>
                </span>
              )}
              {item.matchOrigin === 'offline-estimate' && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-amber-300 bg-amber-50 text-[11px] font-semibold text-amber-900">
                  <WifiOff className="w-3 h-3" aria-hidden="true" />
                  <span>Offline Academic Estimate (High Traffic — Click Retry Anytime)</span>
                </span>
              )}
            </div>
            <div className="text-xs text-slate-500 mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
              <span className="font-mono-tabular font-medium text-slate-700">
                {cutoffResult.comparisonDisplay}
              </span>
              <span>·</span>
              <span>{countryProfile.creditConversionNote}</span>
              <span>·</span>
              <span>{row.subjectMatchSummary}</span>
              {(item.languageRequirement || item.applicationDeadline || item.submissionPortal) && (
                <>
                  <span>·</span>
                  <span className="text-teal-800 font-medium">
                    {languageDisplay} · {timelineDisplay}
                  </span>
                </>
              )}
            </div>
          </div>
          <span className="ml-auto text-slate-400 group-hover:text-slate-900 shrink-0">
            {isExpanded ? (
              <ChevronUp className="w-4 h-4" aria-hidden="true" />
            ) : (
              <ChevronDown className="w-4 h-4" aria-hidden="true" />
            )}
          </span>
        </button>

        <div className="flex items-center gap-2 shrink-0">
          <span
            className={`inline-flex items-center px-2.5 py-1 rounded-md border text-[11px] font-bold font-mono-tabular ${tierBadgeClasses(
              row.verdictTier,
            )}`}
          >
            {row.isConfigured && row.readinessScore !== null
              ? `${row.readinessScore}% · ${row.verdictBadgeLabel}`
              : row.verdictBadgeLabel}
          </span>
          <button
            type="button"
            onClick={onDelete}
            aria-label={`Remove ${displayName} from shortlist`}
            className="p-1.5 rounded-md text-slate-400 hover:text-red-600 hover:bg-red-50 transition-colors"
          >
            <Trash2 className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Expandable University Configuration & Subject Scorecard */}
      {isExpanded && (
        <div className="p-4 sm:p-5 space-y-5">
          {/* Dual Criteria Input Tabs (Prominent Direct Program URL + Backup Text at Top) */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div
                role="tablist"
                aria-label={`Input mode for ${displayName}`}
                className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg border border-slate-200"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'ai-paste'}
                  onClick={() => setActiveTab('ai-paste')}
                  className={`px-3 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                    activeTab === 'ai-paste'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Program URL / AI Extract
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'manual'}
                  onClick={() => setActiveTab('manual')}
                  className={`px-3 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                    activeTab === 'manual'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Manual Requirement Builder
                </button>
              </div>

              {sanitizedRequirements.length > 0 && (
                <button
                  type="button"
                  onClick={handleRunManualAutoMatch}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Re-run Auto-Match</span>
                </button>
              )}
            </div>

            {/* Tab A: Direct URL + Backup Criteria Text AI Extract */}
            {activeTab === 'ai-paste' && (
              <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/60 p-3.5 sm:p-4">
                {/* Prominent Top Input: Official Program / Admission Page URL */}
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor={`uni-url-${item.id}`}
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800"
                    >
                      <Link2 className="w-3.5 h-3.5 text-blue-700" aria-hidden="true" />
                      <span>Official Program / Admission Page URL</span>
                    </label>
                    {(item.programUrl || '').trim() && /^https?:\/\//i.test((item.programUrl || '').trim()) && (
                      <a
                        href={(item.programUrl || '').trim()}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-700 hover:underline"
                      >
                        <span>Open Page</span>
                        <ExternalLink className="w-3 h-3" aria-hidden="true" />
                      </a>
                    )}
                  </div>
                  <input
                    id={`uni-url-${item.id}`}
                    type="url"
                    placeholder="https://www.uni-bonn.de/en/studying/..."
                    value={item.programUrl ?? ''}
                    onChange={(e) => {
                      if (extractError) setExtractError(null);
                      onUpdateItem({ programUrl: e.target.value });
                    }}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs sm:text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>

                {/* Backup Criteria Text right below URL */}
                <div className="space-y-1">
                  <label
                    htmlFor={`uni-criteria-${item.id}`}
                    className="block text-xs font-semibold text-slate-700"
                  >
                    Additional / Backup Criteria Text (Optional if URL is provided)
                  </label>
                  <textarea
                    id={`uni-criteria-${item.id}`}
                    rows={3}
                    placeholder="Optional if URL is provided — paste extra prerequisites, IELTS, or deadline notes if a portal blocks automated access..."
                    value={item.rawCriteriaText}
                    onChange={(e) => {
                      if (extractError) setExtractError(null);
                      onUpdateItem({ rawCriteriaText: e.target.value });
                    }}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs sm:text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>

                {/* Cache Hit Banner or Offline Academic Estimate Banner */}
                {item.matchOrigin === 'cache' && (
                  <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg border border-emerald-200 bg-emerald-50/80 text-xs text-emerald-900">
                    <div className="inline-flex items-center gap-1.5 font-semibold">
                      <Database className="w-3.5 h-3.5 text-emerald-700 shrink-0" aria-hidden="true" />
                      <span>Instant Match · Cached Criteria</span>
                      <span className="font-normal text-emerald-700">
                        (0ms local match — zero API quota used)
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleExtractRequirements(true)}
                      disabled={extracting}
                      aria-label={`Refresh from Web for ${displayName}`}
                      title="Refresh from Web (bypass cache)"
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-emerald-300 bg-white text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100/70 disabled:opacity-60"
                    >
                      <RefreshCw
                        className={`w-3 h-3 ${extracting ? 'animate-spin' : ''}`}
                        aria-hidden="true"
                      />
                      <span>Refresh from Web</span>
                    </button>
                  </div>
                )}

                {item.matchOrigin === 'offline-estimate' && (
                  <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg border border-amber-300 bg-amber-50 text-xs text-amber-950">
                    <div className="inline-flex items-center gap-1.5 font-semibold">
                      <WifiOff className="w-3.5 h-3.5 text-amber-700 shrink-0" aria-hidden="true" />
                      <span>Offline Academic Estimate (High Traffic — Click Retry Anytime)</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleExtractRequirements(true)}
                      disabled={extracting}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-amber-400 bg-white text-[11px] font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-60"
                    >
                      <RefreshCw
                        className={`w-3 h-3 ${extracting ? 'animate-spin' : ''}`}
                        aria-hidden="true"
                      />
                      <span>Retry Live AI</span>
                    </button>
                  </div>
                )}

                {extractError && (
                  <div
                    role="alert"
                    className="flex items-start gap-2 p-2.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800"
                  >
                    <AlertCircle className="w-4 h-4 shrink-0 text-red-600 mt-0.5" />
                    <span>{extractError}</span>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] text-slate-500">
                    Checks permanent criteria cache first, then fetches clean URL markdown + 3-model cascade ({eligibleCourses.length} unique courses).
                  </span>
                  <button
                    type="button"
                    onClick={() => handleExtractRequirements(false)}
                    disabled={extracting}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 disabled:opacity-60"
                  >
                    {extracting ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                        <span>{autoResumeStatus || 'Analyzing URL & Matching...'}</span>
                      </>
                    ) : (
                      <>
                        <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Extract &amp; Match Requirements</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* University Metadata & Target Country Settings */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3">
            <div className="lg:col-span-4 space-y-1">
              <label
                htmlFor={`uni-name-${item.id}`}
                className="block text-[11px] font-semibold text-slate-700"
              >
                University Name
              </label>
              <input
                id={`uni-name-${item.id}`}
                type="text"
                placeholder="e.g., University of Bonn"
                value={item.universityName}
                onChange={(e) => onUpdateItem({ universityName: e.target.value })}
                className="w-full px-3 py-1.5 rounded-lg border border-slate-300 text-xs sm:text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>

            <div className="lg:col-span-4 space-y-1">
              <label
                htmlFor={`uni-program-${item.id}`}
                className="block text-[11px] font-semibold text-slate-700"
              >
                Target Program Title
              </label>
              <input
                id={`uni-program-${item.id}`}
                type="text"
                placeholder="e.g., M.Sc. Computer Science"
                value={item.programTitle}
                onChange={(e) => onUpdateItem({ programTitle: e.target.value })}
                className="w-full px-3 py-1.5 rounded-lg border border-slate-300 text-xs sm:text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>

            <div className="lg:col-span-4 space-y-1">
              <label
                htmlFor={`uni-country-${item.id}`}
                className="block text-[11px] font-semibold text-slate-700"
              >
                Target Country (52 Scales)
              </label>
              <select
                id={`uni-country-${item.id}`}
                value={item.targetCountry}
                onChange={(e) => onUpdateItem({ targetCountry: e.target.value })}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs sm:text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
              >
                {JURISDICTIONS.map((j) => (
                  <option key={j.code} value={j.name}>
                    {j.name} ({j.code})
                  </option>
                ))}
              </select>
            </div>

            <div className="lg:col-span-6 space-y-1">
              <label
                htmlFor={`uni-admission-${item.id}`}
                className="block text-[11px] font-semibold text-slate-700"
              >
                Admission Type
              </label>
              <select
                id={`uni-admission-${item.id}`}
                value={item.admissionType}
                onChange={(e) => {
                  const val = e.target.value as AdmissionType;
                  onUpdateItem({
                    admissionType: val,
                    admissionTypeSource: val === 'auto' ? undefined : 'Manual',
                  });
                }}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs sm:text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
              >
                <option value="auto">Auto-Detect by AI</option>
                <option value="nc-free">NC-Free (Open)</option>
                <option value="nc-restricted">NC-Restricted</option>
              </select>
              {item.admissionTypeSource && (
                <div className={`text-[10px] font-medium ${sourceTagClasses(item.admissionTypeSource)}`}>
                  {item.admissionTypeSource}
                </div>
              )}
            </div>

            <div className="lg:col-span-6 space-y-1">
              <label
                htmlFor={`uni-cutoff-${item.id}`}
                className="block text-[11px] font-semibold text-slate-700"
              >
                Min. Local Grade Cutoff
              </label>
              <input
                id={`uni-cutoff-${item.id}`}
                type="text"
                placeholder="Auto-Detect by AI"
                value={item.minGradeCutoff}
                onChange={(e) => {
                  const val = e.target.value;
                  onUpdateItem({
                    minGradeCutoff: val,
                    cutoffSource: val.trim() ? 'Manual' : undefined,
                  });
                }}
                className="w-full px-3 py-1.5 rounded-lg border border-slate-300 text-xs sm:text-sm font-mono-tabular text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
              {item.cutoffSource && (
                <div className={`text-[10px] font-medium ${sourceTagClasses(item.cutoffSource)}`}>
                  {item.cutoffSource}
                </div>
              )}
            </div>
          </div>

          {/* Language, Timeline & Portal Metadata Strip */}
          <div className="rounded-lg border border-teal-200/80 bg-[#F0FDFA]/70 px-3.5 py-2.5 grid grid-cols-1 md:grid-cols-3 gap-2.5 text-xs">
            <div className="flex items-start gap-2 min-w-0">
              <Languages className="w-3.5 h-3.5 text-[#0D9488] shrink-0 mt-0.5" aria-hidden="true" />
              <div className="min-w-0">
                <span className="text-slate-500 font-medium">Language: </span>
                <span className="font-semibold text-slate-900">{languageDisplay}</span>
                {item.moiMentioned && (
                  <span className="ml-1.5 inline-flex items-center px-1.5 py-0.5 rounded border border-teal-300 bg-white text-[10px] font-semibold text-teal-800">
                    MOI Mentioned
                  </span>
                )}
              </div>
            </div>

            <div className="flex items-start gap-2 min-w-0">
              <CalendarClock className="w-3.5 h-3.5 text-[#0D9488] shrink-0 mt-0.5" aria-hidden="true" />
              <div className="min-w-0">
                <span className="text-slate-500 font-medium">Timeline: </span>
                <span className="font-semibold text-slate-900">{timelineDisplay}</span>
                {item.intakeLabel && (
                  <span className="text-slate-600 ml-1">({item.intakeLabel})</span>
                )}
              </div>
            </div>

            <div className="flex items-start gap-2 min-w-0">
              <Landmark className="w-3.5 h-3.5 text-[#0D9488] shrink-0 mt-0.5" aria-hidden="true" />
              <div className="min-w-0">
                <span className="text-slate-500 font-medium">Portal: </span>
                <span className="font-semibold text-slate-900">{portalDisplay}</span>
                {item.tuitionSummary && (
                  <span className="text-slate-600 ml-1.5">· {item.tuitionSummary}</span>
                )}
              </div>
            </div>
          </div>

          {/* Live Native Grade & Credit Conversion Strip */}
          <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <div>
                <span className="text-slate-500">Converted Grade: </span>
                <span className="font-mono-tabular font-bold text-slate-900">
                  {countryProfile.primaryGradeLabel}
                </span>
                <span className="text-slate-500 ml-1.5">
                  ({countryProfile.secondaryGradeLabel})
                </span>
              </div>
              <div>
                <span className="text-slate-500">Credits: </span>
                <span className="font-mono-tabular font-semibold text-blue-900">
                  {countryProfile.creditConversionNote}
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {cutoffResult.hasCutoff && (
                <span
                  className={`inline-flex items-center px-2 py-0.5 rounded border text-[11px] font-semibold font-mono-tabular ${
                    cutoffResult.meetsCutoff
                      ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                      : cutoffResult.isBorderlineCutoff
                      ? 'border-amber-300 bg-amber-50 text-amber-800'
                      : 'border-red-300 bg-red-50 text-red-800'
                  }`}
                >
                  {cutoffResult.meetsCutoff
                    ? `Meets Cutoff (${cutoffResult.cutoffLabel})`
                    : `Below Cutoff (${cutoffResult.cutoffLabel})`}
                </span>
              )}
              {row.riskFlags.map((flag) => (
                <span
                  key={flag}
                  className="inline-flex items-center px-2 py-0.5 rounded border border-amber-200 bg-amber-50 text-[11px] font-medium text-amber-900"
                >
                  {flag}
                </span>
              ))}
            </div>
          </div>

          {/* Tab B: Manual Builder (kept below metadata strip when active) */}
          <div className="space-y-3">

            {/* Tab B: Manual Builder */}
            {activeTab === 'manual' && (
              <div className="space-y-2.5">
                {sanitizedRequirements.length > 0 ? (
                  <div className="border border-slate-200 rounded-lg divide-y divide-slate-200">
                    {sanitizedRequirements.map((req) => (
                      <div
                        key={req.id}
                        className="p-3 grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end"
                      >
                        <div className="md:col-span-5 space-y-1">
                          <label
                            htmlFor={`req-name-${item.id}-${req.id}`}
                            className="block text-[11px] font-semibold text-slate-600"
                          >
                            Subject / Module Name
                          </label>
                          <input
                            id={`req-name-${item.id}-${req.id}`}
                            type="text"
                            value={req.subjectName}
                            onChange={(e) =>
                              handleUpdateRequirementField(req.id, {
                                subjectName: e.target.value,
                              })
                            }
                            className="w-full px-2.5 py-1.5 rounded border border-slate-300 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
                          />
                        </div>

                        <div className="md:col-span-2 space-y-1">
                          <label
                            htmlFor={`req-ects-${item.id}-${req.id}`}
                            className="block text-[11px] font-semibold text-slate-600"
                          >
                            Min. Required ECTS
                          </label>
                          <input
                            id={`req-ects-${item.id}-${req.id}`}
                            type="number"
                            min="0"
                            step="0.5"
                            value={req.requiredEcts}
                            onChange={(e) =>
                              handleUpdateRequirementField(req.id, {
                                requiredEcts: Math.max(0, Number(e.target.value) || 0),
                              })
                            }
                            className="w-full px-2.5 py-1.5 rounded border border-slate-300 text-xs font-mono-tabular text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
                          />
                        </div>

                        <div className="md:col-span-4 space-y-1">
                          <label
                            htmlFor={`req-kw-${item.id}-${req.id}`}
                            className="block text-[11px] font-semibold text-slate-600"
                          >
                            Keywords / CIP Match
                          </label>
                          <input
                            id={`req-kw-${item.id}-${req.id}`}
                            type="text"
                            placeholder="e.g., 27., statistics, calculus"
                            value={req.keywords.join(', ')}
                            onChange={(e) =>
                              handleUpdateRequirementField(req.id, {
                                keywords: e.target.value
                                  .split(',')
                                  .map((k) => k.trim())
                                  .filter(Boolean),
                              })
                            }
                            className="w-full px-2.5 py-1.5 rounded border border-slate-300 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
                          />
                        </div>

                        <div className="md:col-span-1 flex justify-end">
                          <button
                            type="button"
                            onClick={() => handleDeleteRequirement(req.id)}
                            aria-label={`Delete requirement ${req.subjectName}`}
                            className="p-2 rounded text-slate-400 hover:text-red-600 hover:bg-red-50 transition-colors"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="p-3.5 border border-dashed border-slate-300 rounded-lg text-xs text-slate-500 text-center">
                    No subject modules added yet for {displayName}. Add modules below to run a
                    subject-ECTS audit.
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={handleAddManualRequirement}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-800 hover:bg-slate-50"
                  >
                    <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Add Subject Requirement</span>
                  </button>

                  {sanitizedRequirements.length > 0 && (
                    <button
                      type="button"
                      onClick={handleRunManualAutoMatch}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800"
                    >
                      <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Match Transcript Courses</span>
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Module Scorecard Table with Reassignment Chips */}
          {sanitizedRequirements.length > 0 && (
            <div className="space-y-3 pt-3 border-t border-slate-200">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 font-semibold text-slate-900">
                  {scorecard.overallStatus === 'ELIGIBLE' ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-700" />
                  ) : scorecard.overallStatus === 'BORDERLINE' ? (
                    <AlertTriangle className="w-4 h-4 text-amber-700" />
                  ) : (
                    <XCircle className="w-4 h-4 text-red-700" />
                  )}
                  <span>{scorecard.verdictHeadline}</span>
                </div>
                <span className="font-mono-tabular font-semibold text-slate-700">
                  {scorecard.totalEarnedEcts.toFixed(1)} / {scorecard.totalRequiredEcts.toFixed(1)}{' '}
                  ECTS Matched
                </span>
              </div>

              <div className="border border-slate-200 rounded-lg overflow-x-auto">
                <table className="eligibility-audit-table w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                      <th className="py-2 px-3">Required Subject Area / Module</th>
                      <th className="py-2 px-3 text-right w-24">Required ECTS</th>
                      <th className="py-2 px-3 text-right w-32">Earned ECTS</th>
                      <th className="py-2 px-3 text-right w-36">Surplus / Deficit</th>
                      <th className="py-2 px-3 text-right w-28">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 text-xs">
                    {scorecard.rows.map((modRow) => {
                      const unassignedOrOtherCourses = eligibleCourses.filter(
                        (c) => !modRow.requirement.matchedCourseIds.includes(c.id),
                      );

                      return (
                        <tr key={modRow.requirement.id} className="align-top">
                          <td className="py-2.5 px-3 space-y-2 min-w-0">
                            <div className="font-semibold text-slate-900">
                              {modRow.requirement.subjectName}
                            </div>

                            <div className="flex flex-wrap gap-1.5">
                              {modRow.matchedCourses.length > 0 ? (
                                modRow.matchedCourses.map((course) => (
                                  <span
                                    key={course.id}
                                    className="inline-flex flex-wrap items-center gap-1 px-2 py-0.5 rounded border border-slate-200 bg-slate-50 text-[11px] text-slate-800 max-w-full"
                                  >
                                    <span className="font-mono-tabular font-semibold text-slate-900">
                                      {course.courseCode}
                                    </span>
                                    <span className="truncate max-w-[120px]">
                                      · {course.courseTitle}
                                    </span>
                                    <span className="font-mono-tabular text-blue-800 font-semibold">
                                      · {course.convertedCredits.toFixed(1)} ECTS
                                    </span>

                                    {sanitizedRequirements.length > 1 && (
                                      <select
                                        aria-label={`Reassign ${course.courseCode} inside ${displayName}`}
                                        value=""
                                        onChange={(e) => {
                                          if (e.target.value) {
                                            handleAssignCourse(course.id, e.target.value);
                                          }
                                        }}
                                        className="ml-0.5 max-w-[82px] text-[10px] bg-white border border-slate-200 rounded px-1 py-0.5 text-slate-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
                                      >
                                        <option value="">Move...</option>
                                        {sanitizedRequirements
                                          .filter((r) => r.id !== modRow.requirement.id)
                                          .map((target) => (
                                            <option key={target.id} value={target.id}>
                                              → {target.subjectName}
                                            </option>
                                          ))}
                                      </select>
                                    )}

                                    <button
                                      type="button"
                                      onClick={() =>
                                        handleRemoveCourse(course.id, modRow.requirement.id)
                                      }
                                      aria-label={`Remove ${course.courseCode} from ${modRow.requirement.subjectName}`}
                                      className="text-slate-400 hover:text-red-600 transition-colors"
                                    >
                                      <X className="w-3 h-3" />
                                    </button>
                                  </span>
                                ))
                              ) : (
                                <span className="text-[11px] text-slate-400 italic">
                                  No transcript courses assigned to this bucket yet.
                                </span>
                              )}
                            </div>

                            {unassignedOrOtherCourses.length > 0 && (
                              <div>
                                <label
                                  htmlFor={`assign-course-${item.id}-${modRow.requirement.id}`}
                                  className="sr-only"
                                >
                                  Assign course to {modRow.requirement.subjectName}
                                </label>
                                <select
                                  id={`assign-course-${item.id}-${modRow.requirement.id}`}
                                  value=""
                                  onChange={(e) => {
                                    if (e.target.value) {
                                      handleAssignCourse(e.target.value, modRow.requirement.id);
                                    }
                                  }}
                                  className="w-full max-w-[330px] px-2 py-1 rounded border border-slate-200 bg-white text-[11px] text-slate-700 focus:outline-none focus:ring-1 focus:ring-blue-600"
                                >
                                  <option value="">
                                    + Assign passed transcript course to this bucket...
                                  </option>
                                  {unassignedOrOtherCourses.map((c) => (
                                    <option key={c.id} value={c.id}>
                                      {c.courseCode} · {c.courseTitle} ({c.convertedCredits.toFixed(1)}{' '}
                                      ECTS){assignedCourseIds.has(c.id) ? ' [Move from other]' : ''}
                                    </option>
                                  ))}
                                </select>
                              </div>
                            )}
                          </td>

                          <td className="py-2.5 px-3 text-right font-mono-tabular font-semibold text-slate-800 whitespace-nowrap">
                            {modRow.requirement.requiredEcts.toFixed(1)} ECTS
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono-tabular font-semibold text-slate-900 whitespace-nowrap">
                            {modRow.earnedEcts.toFixed(1)} ECTS
                          </td>
                          <td
                            className={`py-2.5 px-3 text-right font-mono-tabular font-semibold leading-snug ${
                              modRow.status === 'ELIGIBLE'
                                ? 'text-emerald-700'
                                : modRow.status === 'BORDERLINE'
                                ? 'text-amber-700'
                                : 'text-red-700'
                            }`}
                          >
                            {modRow.deltaLabel}
                          </td>
                          <td className="py-2.5 px-3 text-right whitespace-nowrap">
                            <span
                              className={`inline-flex items-center px-2 py-0.5 rounded border text-[11px] font-bold font-mono-tabular ${statusBadgeClasses(
                                modRow.status,
                              )}`}
                            >
                              {modRow.statusLabel}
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
        </div>
      )}
    </article>
  );
};
