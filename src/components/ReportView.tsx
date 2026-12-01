import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  ExternalLink,
  FileDown,
  Globe,
  Loader2,
  Plus,
  Printer,
  Save,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { getBackupGeminiKeysHeader } from '../utils/apiKeys';
import {
  formatEheaEquivalentLabel,
  formatEquivalencyHeadline,
  isNonGradedPassCourse,
  NON_GRADED_PASS_LABEL,
  recalculateEvaluation,
} from '../utils/evaluationMath';
import { exportReportToPdf } from '../utils/pdfExport';
import { normalizeEligibilityAuditState } from '../utils/shortlistEngine';
import { EligibilityAuditCard } from './EligibilityAuditCard';
import { StudentSummaryCard } from './StudentSummaryCard';
import type {
  CourseItem,
  EvaluationReport,
  ProfileSettings,
  ServiceType,
} from '../types/evaluation';

interface ReportViewProps {
  report: EvaluationReport;
  profile: ProfileSettings;
  isSaved: boolean;
  initialJumpSection?: 'report' | 'shortlist';
  autoAuditTriggerId?: number;
  onUpdateReport: (updated: EvaluationReport) => void;
  onSaveReport: (report: EvaluationReport) => void;
  onBack: () => void;
}

const SERVICE_TITLES: Record<ServiceType, string> = {
  'course-by-course': 'Course by Course Evaluation Report',
  gpa: 'GPA & Subject Area Evaluation Report',
  ects: 'ECTS Credit Conversion & EHEA Compliance Report',
};

export const ReportView: React.FC<ReportViewProps> = ({
  report,
  profile,
  isSaved,
  initialJumpSection = 'report',
  autoAuditTriggerId = 0,
  onUpdateReport,
  onSaveReport,
  onBack,
}) => {
  const [saveFeedback, setSaveFeedback] = useState(false);
  const [pdfFeedback, setPdfFeedback] = useState(false);
  const [verifyingInstitution, setVerifyingInstitution] = useState(false);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [activeJumpTab, setActiveJumpTab] = useState<'report' | 'shortlist'>(
    initialJumpSection,
  );

  useEffect(() => {
    if (initialJumpSection !== 'shortlist') return;
    setActiveJumpTab('shortlist');
    const timer = window.setTimeout(() => {
      const target = document.getElementById('shortlist-section');
      if (target && typeof target.scrollIntoView === 'function') {
        target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }, 120);
    return () => window.clearTimeout(timer);
  }, [initialJumpSection, report.id, autoAuditTriggerId]);

  const handleSave = () => {
    onSaveReport(report);
    setSaveFeedback(true);
    window.setTimeout(() => setSaveFeedback(false), 2200);
  };

  const handleExportPdf = () => {
    exportReportToPdf(report, profile);
    setPdfFeedback(true);
    window.setTimeout(() => setPdfFeedback(false), 2200);
  };

  const handlePrintPdf = () => {
    window.print();
  };

  const handleCourseFieldChange = (
    courseId: string,
    field: keyof CourseItem,
    value: string | number | boolean,
  ) => {
    const nextCourses = report.courses.map((course) => {
      if (course.id !== courseId) return course;
      return {
        ...course,
        [field]: value,
      };
    });
    onUpdateReport(
      recalculateEvaluation({
        ...report,
        hasManualEdits: true,
        courses: nextCourses,
      }),
    );
  };

  const handleDeleteCourse = (courseId: string) => {
    const nextCourses = report.courses.filter((c) => c.id !== courseId);
    onUpdateReport(
      recalculateEvaluation({
        ...report,
        hasManualEdits: true,
        courses: nextCourses,
      }),
    );
  };

  const handleAddCourse = () => {
    const isSecondary = report.credentialLevel === 'secondary';
    const newCourse: CourseItem = {
      id: `course-${Date.now()}`,
      courseCode: `NEW-${report.courses.length + 1}`,
      courseTitle: 'Additional Course Entry',
      classificationSystem: isSecondary ? 'SCED' : 'CIP',
      classificationCode: isSecondary ? '01001' : '30.0000',
      subjectArea: 'General Academic Studies',
      isCoreSubject: false,
      originalCredits: 3,
      convertedCredits: report.metrics.creditUnitLabel === 'ECTS' ? 6 : 3,
      originalGrade: 'B',
      gradePoints4Scale: 3.0,
      convertedLocalGrade: report.targetCountry === 'Germany' ? '2.00' : 'B (3.00)',
    };

    onUpdateReport(
      recalculateEvaluation({
        ...report,
        hasManualEdits: true,
        courses: [...report.courses, newCourse],
      }),
    );
  };

  const handleVerifyInstitutionLive = async () => {
    setVerifyingInstitution(true);
    setVerifyError(null);
    try {
      const response = await fetch('/api/verify-institution', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getBackupGeminiKeysHeader(),
        },
        body: JSON.stringify({
          institutionName: report.institutionName,
          institutionCountry: report.institutionCountry,
          targetCountry: report.targetCountry,
          credentialLevel: report.credentialLevel,
        }),
      });
      const payload = await response.json();
      if (!response.ok) {
        throw new Error(payload?.error || 'Verification request failed.');
      }

      const existingUrls = new Set(report.groundingSources.map((s) => s.url));
      const mergedSources = [
        ...report.groundingSources,
        ...(Array.isArray(payload.sources)
          ? payload.sources.filter(
              (s: { title: string; url: string }) => s?.url && !existingUrls.has(s.url),
            )
          : []),
      ];

      onUpdateReport({
        ...report,
        recognitionDetails: payload.summary || report.recognitionDetails,
        groundingSources: mergedSources,
      });
    } catch (err) {
      setVerifyError(
        err instanceof Error ? err.message : 'Unable to verify institution right now.',
      );
    } finally {
      setVerifyingInstitution(false);
    }
  };

  const handleSwitchServiceView = (nextService: ServiceType) => {
    onUpdateReport(
      recalculateEvaluation(
        {
          ...report,
          serviceType: nextService,
        },
        { scaleToBenchmark: !report.hasManualEdits },
      ),
    );
  };

  const formattedDate = new Date(report.createdAt).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });

  const isGermanScale =
    report.targetCountry.toLowerCase() === 'germany' ||
    report.targetCountry.toLowerCase() === 'austria';

  const uniqueCourseCount = Math.max(
    0,
    report.courses.length - (report.metrics.supersededCourseCount || 0),
  );

  const statusTone =
    report.institutionStatus === 'Recognized'
      ? 'text-emerald-800 bg-emerald-50 border-emerald-200'
      : report.institutionStatus === 'Conditionally Recognized'
      ? 'text-amber-800 bg-amber-50 border-amber-200'
      : 'text-red-800 bg-red-50 border-red-200';

  const shortlistCount =
    normalizeEligibilityAuditState(report.eligibilityAudit, report.targetCountry).shortlist
      ?.length ?? 0;

  const handleJumpToSection = (tab: 'report' | 'shortlist', elementId: string) => {
    setActiveJumpTab(tab);
    const target = document.getElementById(elementId);
    if (target && typeof target.scrollIntoView === 'function') {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 space-y-6">
      {/* Interactive Action Toolbar (hidden on PDF print) */}
      <div className="no-print flex flex-wrap items-center justify-between gap-4 bg-white border border-slate-200 rounded-xl p-4">
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            <ArrowLeft className="w-4 h-4" aria-hidden="true" />
            <span>Back</span>
          </button>

          <div
            role="group"
            aria-label="Report Service View"
            className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg border border-slate-200"
          >
            {(
              [
                { id: 'course-by-course', label: 'Course by Course' },
                { id: 'gpa', label: 'GPA View' },
                { id: 'ects', label: 'ECTS View' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => handleSwitchServiceView(tab.id)}
                className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                  report.serviceType === tab.id
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={handleVerifyInstitutionLive}
            disabled={verifyingInstitution}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-sm font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-60 whitespace-nowrap"
          >
            {verifyingInstitution ? (
              <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
            ) : (
              <Globe className="w-4 h-4 text-blue-700" aria-hidden="true" />
            )}
            <span>Verify Institution</span>
          </button>

          <button
            type="button"
            onClick={handleSave}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-slate-300 bg-white text-sm font-medium text-slate-900 hover:bg-slate-50 whitespace-nowrap"
          >
            {saveFeedback ? (
              <>
                <Check className="w-4 h-4 text-emerald-600" aria-hidden="true" />
                <span>Saved</span>
              </>
            ) : (
              <>
                <Save className="w-4 h-4 text-slate-700" aria-hidden="true" />
                <span>{isSaved ? 'Update Saved Evaluation' : 'Save to My Evaluations'}</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={handleExportPdf}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-slate-900 text-white text-sm font-medium hover:bg-slate-800 whitespace-nowrap"
          >
            {pdfFeedback ? (
              <>
                <Check className="w-4 h-4 text-emerald-400" aria-hidden="true" />
                <span>PDF Downloaded</span>
              </>
            ) : (
              <>
                <FileDown className="w-4 h-4" aria-hidden="true" />
                <span>Export Official PDF</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={handlePrintPdf}
            aria-label="Print evaluation report"
            title="Print report"
            className="inline-flex items-center justify-center p-2 rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
          >
            <Printer className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      {verifyError && (
        <div
          role="alert"
          className="no-print flex items-start justify-between gap-3 p-3.5 rounded-lg bg-red-50 border border-red-200 text-sm text-red-800"
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" aria-hidden="true" />
            <span>{verifyError}</span>
          </div>
          <button
            type="button"
            onClick={() => setVerifyError(null)}
            aria-label="Dismiss verification error"
            className="text-xs font-medium text-red-700 hover:text-red-900 underline shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Sticky Quick-Jump 2-Tab Navigation Bar (hidden on PDF print) */}
      <nav
        aria-label="Evaluation Report Quick Jump"
        className="no-print sticky top-16 z-20 bg-white/95 backdrop-blur-xs border border-slate-200 rounded-xl p-1.5 shadow-xs"
      >
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => handleJumpToSection('report', 'official-report-section')}
            className={`px-3 py-2 rounded-lg text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap truncate text-center ${
              activeJumpTab === 'report'
                ? 'bg-slate-900 text-white'
                : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
            }`}
          >
            1. Official ECTS &amp; Transcript Report
          </button>
          <button
            type="button"
            onClick={() => handleJumpToSection('shortlist', 'shortlist-section')}
            className={`inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap truncate ${
              activeJumpTab === 'shortlist'
                ? 'bg-slate-900 text-white'
                : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
            }`}
          >
            <span className="truncate">2. University Shortlist &amp; Admission Matcher</span>
            <span
              data-testid="quick-jump-shortlist-count"
              className={`inline-flex items-center justify-center min-w-[20px] px-1.5 py-0.5 rounded-full text-[11px] font-mono-tabular font-bold shrink-0 ${
                activeJumpTab === 'shortlist'
                  ? 'bg-teal-500 text-slate-950'
                  : 'bg-slate-200 text-slate-800'
              }`}
            >
              {shortlistCount}
            </span>
          </button>
        </div>
      </nav>

      {/* Printable Official A4 Report Document */}
      <div className="print-container bg-white border border-slate-200 rounded-xl p-6 sm:p-8 space-y-6 print:space-y-4">
        {/* Executive Page 1 Cover: Institutional Banner & Official Verification Seal */}
        <header className="border-b border-slate-300 pb-5 print:pb-4 space-y-4 print:space-y-3">
          <div className="flex flex-wrap print:flex-nowrap items-start justify-between gap-4 border-b-2 border-[#0F172A] pb-4 print:pb-3">
            <div className="flex items-center gap-3.5 min-w-0">
              <div className="w-11 h-11 rounded-md bg-[#0F172A] text-white text-sm font-bold flex items-center justify-center shrink-0 font-mono-tabular border border-slate-900">
                {(profile.logoMonogram || 'ZS').slice(0, 3)}
              </div>
              <div className="min-w-0">
                <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#0D9488]">
                  Official Credential Equivalency Statement
                </div>
                <div className="text-lg font-bold text-[#0F172A] leading-tight">
                  {profile.organizationName || 'Zynome Scholar'}
                </div>
                <div className="text-xs print:text-[10.5px] text-slate-600">
                  Credential Intelligence · By Zynome Core · {SERVICE_TITLES[report.serviceType]}
                </div>
              </div>
            </div>

            <div className="flex flex-col items-start sm:items-end print:items-end gap-1.5 shrink-0">
              <div className="text-xs print:text-[10.5px] text-slate-600 font-mono-tabular whitespace-nowrap">
                Report ID: <span className="font-bold text-[#0F172A]">{report.id}</span>
                <span className="mx-1.5 text-slate-300">|</span>
                Issued: <span className="text-slate-900">{formattedDate}</span>
              </div>
              <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded border-[1.5px] border-[#0D9488] bg-[#F0FDFA] text-[10.5px] font-bold text-[#0F172A] whitespace-nowrap shrink-0 tabular-nums">
                <ShieldCheck className="w-3.5 h-3.5 text-[#0D9488] shrink-0" aria-hidden="true" />
                <span>OFFICIAL VERIFICATION SEAL · {report.targetCountry.toUpperCase()}</span>
              </div>
            </div>
          </div>

          {/* 4-Column Applicant & Credential Metadata Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 print:grid-cols-4 gap-3.5 bg-[#F8FAFC] border border-[#CBD5E1] rounded-lg p-3.5 print:p-3">
            <div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                Student / Applicant
              </div>
              <div className="text-sm font-bold text-[#0F172A] mt-0.5">{report.studentName}</div>
              {report.studentId && (
                <div className="text-[11px] text-slate-600 font-mono-tabular mt-0.5">
                  ID: {report.studentId}
                </div>
              )}
            </div>

            <div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                Awarding Institution
              </div>
              <div className="text-sm font-semibold text-[#0F172A] mt-0.5 leading-snug">
                {report.institutionName}
              </div>
              <div className="text-[11px] text-slate-600 mt-0.5">
                {report.institutionCountry} · Conferred {report.conferralDate}
              </div>
            </div>

            <div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                Program &amp; Credential
              </div>
              <div className="text-sm font-semibold text-[#0F172A] mt-0.5 leading-snug">
                {report.programTitle}
              </div>
              <div className="text-[11px] text-slate-600 font-mono-tabular mt-0.5">
                Standard Duration: {report.durationYears} Years
              </div>
            </div>

            <div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                Institution Recognition
              </div>
              <div className="mt-1">
                <span
                  className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded border text-xs font-semibold ${statusTone}`}
                >
                  <ShieldCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>{report.institutionStatus}</span>
                </span>
              </div>
            </div>
          </div>

          {/* Target Jurisdiction Equivalency Box */}
          <div
            id="official-report-section"
            className="scroll-mt-36 rounded-lg border border-[#CBD5E1] bg-white p-3.5 print:p-3 space-y-1.5"
          >
            <div className="text-[11px] font-bold uppercase tracking-wider text-[#0F172A]">
              Target Jurisdiction Equivalency Determination ({report.targetCountry})
            </div>
            <p className="text-sm print:text-xs text-slate-800 leading-relaxed">
              {report.qualificationFramework.equivalencyStatement}
            </p>
            <p className="text-xs print:text-[11px] text-slate-600 leading-relaxed">
              <span className="font-semibold text-slate-800">Recognition Basis: </span>
              {report.recognitionDetails}
            </p>
          </div>
        </header>

        {/* Summary KPI Cards — 4 Canonical Page 1 Institutional Metrics */}
        <section aria-label="Evaluation Summary Metrics" className="print-break-inside-avoid">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 print:grid-cols-4 gap-3.5">
            <div
              data-testid="kpi-target-equivalency"
              className="border border-slate-200 rounded-lg p-4 bg-slate-50/50 space-y-1"
            >
              <div className="text-xs font-medium text-slate-500">Target Equivalency</div>
              <div className="text-base font-bold text-[#0F172A] leading-snug">
                {formatEquivalencyHeadline(report)}
              </div>
              <div className="text-xs text-slate-600 leading-snug">
                {report.qualificationFramework.localDegreeTitle}
              </div>
              <div className="text-[11px] text-slate-500 font-mono-tabular">
                {report.institutionStatus} · {formatEheaEquivalentLabel(report)}
              </div>
            </div>

            <div
              data-testid="kpi-converted-credits"
              className="border border-slate-200 rounded-lg p-4 bg-slate-50/50 space-y-1"
            >
              <div className="text-xs font-medium text-slate-500">Total Converted Credits</div>
              <div className="text-xl font-bold text-[#0F172A] font-mono-tabular">
                {report.metrics.totalConvertedCredits.toFixed(1)}{' '}
                <span className="text-sm font-semibold">{report.metrics.creditUnitLabel}</span>
              </div>
              <div className="text-xs text-slate-600 font-mono-tabular">
                From {report.metrics.totalUniqueCredits.toFixed(1)} unique credits
                {report.metrics.supersededCourseCount > 0
                  ? ` (${report.metrics.supersededOriginalCredits.toFixed(1)} superseded excluded)`
                  : ''}
              </div>
            </div>

            <div
              data-testid="kpi-local-grade"
              className="border border-slate-200 rounded-lg p-4 bg-slate-50/50 space-y-1"
            >
              <div className="text-xs font-medium text-slate-500">Cumulative Local Grade</div>
              <div className="text-xl font-bold text-[#0F172A] font-mono-tabular">
                {report.metrics.convertedLocalGradeLabel}
              </div>
              {isGermanScale && report.metrics.germanDualGradeSummary ? (
                <div
                  data-testid="german-dual-grade-summary"
                  className="text-[11px] text-slate-700 font-mono-tabular leading-snug"
                >
                  {report.metrics.germanDualGradeSummary}
                </div>
              ) : (
                <div className="text-xs text-slate-600">
                  {report.gradingScaleSummary.targetScaleName}
                </div>
              )}
            </div>

            <div
              data-testid="kpi-weighted-core-gpa"
              className="border border-slate-200 rounded-lg p-4 bg-slate-50/50 space-y-1"
            >
              <div className="text-xs font-medium text-slate-500">
                Credit-Weighted &amp; Core GPA
              </div>
              <div className="text-xl font-bold text-[#0F172A] font-mono-tabular">
                {report.metrics.weightedGpa.toFixed(2)}{' '}
                <span className="text-sm font-semibold text-slate-600">/ 4.00</span>
              </div>
              <div className="text-xs text-slate-700 font-mono-tabular">
                Core Major GPA: {report.metrics.coreMajorGpa.toFixed(2)}
                {report.metrics.aggregateMarksPercentage !== null
                  ? ` · ${report.metrics.aggregateMarksPercentage.toFixed(2)}% Marks`
                  : ` · Unweighted: ${report.metrics.unweightedGpa.toFixed(2)}`}
              </div>
            </div>
          </div>
        </section>

        {/* Subject Area GPA & Credit Breakdown Table */}
        <section className="space-y-3 print-break-inside-avoid">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <h2 className="text-base font-bold text-slate-900">
                Subject Area Credit & GPA Breakdown (CIP / SCED Classification)
              </h2>
              <p className="text-xs text-slate-500">
                Grouped by standardized instructional classification for admissions credit-matching
                checks.
              </p>
            </div>
          </div>

          <div className="border border-[#CBD5E1] rounded-lg overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#CBD5E1] bg-[#0F172A] text-white text-xs font-semibold">
                  <th className="py-2 px-3">Subject Area Group</th>
                  <th className="py-2 px-3">System</th>
                  <th className="py-2 px-3 text-right">Courses</th>
                  <th className="py-2 px-3 text-right">Original Credits</th>
                  <th className="py-2 px-3 text-right">
                    Converted ({report.metrics.creditUnitLabel})
                  </th>
                  <th className="py-2 px-3 text-right">Subject GPA (4.0)</th>
                  <th className="py-2 px-3 text-right">Local Grade</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-xs sm:text-sm print:text-xs">
                {report.subjectBreakdown.map((group, idx) => (
                  <tr
                    key={`${group.classificationSystem}-${group.subjectArea}`}
                    className={idx % 2 === 1 ? 'bg-[#F8FAFC]' : 'bg-white'}
                  >
                    <td className="py-2 px-3 font-medium text-slate-900">
                      {group.subjectArea}
                    </td>
                    <td className="py-2 px-3 text-slate-600 font-mono-tabular">
                      {group.classificationSystem}
                    </td>
                    <td className="py-2 px-3 text-right font-mono-tabular text-slate-700">
                      {group.courseCount}
                    </td>
                    <td className="py-2 px-3 text-right font-mono-tabular text-slate-700">
                      {group.totalOriginalCredits.toFixed(1)}
                    </td>
                    <td className="py-2 px-3 text-right font-mono-tabular font-semibold text-slate-900">
                      {group.totalConvertedCredits.toFixed(1)}
                    </td>
                    <td className="py-2 px-3 text-right font-mono-tabular font-semibold text-[#0D9488]">
                      {group.subjectLocalGrade === NON_GRADED_PASS_LABEL
                        ? '—'
                        : group.subjectGpa4Scale.toFixed(2)}
                    </td>
                    <td className="py-2 px-3 text-right font-mono-tabular text-slate-700">
                      {group.subjectLocalGrade}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* Target University Shortlist & ECTS Eligibility Engine */}
        <EligibilityAuditCard
          report={report}
          courses={report.courses}
          audit={report.eligibilityAudit}
          autoAuditTriggerId={autoAuditTriggerId}
          onChangeAudit={(nextAudit) =>
            onUpdateReport({
              ...report,
              eligibilityAudit: nextAudit,
            })
          }
        />

        {/* Editable Course-by-Course Breakdown Table */}
        <section className="space-y-3 print-page-break-before print-section-gap">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-[#0F172A]">
                Course-by-Course Transcript Breakdown
              </h2>
              <p className="no-print text-xs text-slate-500">
                Edit any course title, CIP/SCED code, credit value, or grade point inline — all
                GPAs and credit benchmarks recalculate automatically.
              </p>
              <p className="hidden print:block text-[11px] text-slate-600">
                Course credits converted to 2-decimal precision ({report.metrics.creditUnitLabel})
                with repeated attempts deduplicated and non-graded Pass courses excluded from CGPA.
              </p>
            </div>
            <button
              type="button"
              onClick={handleAddCourse}
              className="no-print inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-800 hover:bg-slate-50"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Add Course Row</span>
            </button>
          </div>

          <div className="border border-[#CBD5E1] rounded-lg overflow-x-auto">
            <table className="course-breakdown-table w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#CBD5E1] bg-[#0F172A] text-white text-xs print:text-[10px] font-semibold">
                  <th className="py-2.5 px-3 print:w-[29%]">Course Title &amp; Code</th>
                  <th className="py-2.5 px-3 print:w-[17%]">CIP / SCED</th>
                  <th className="py-2.5 px-2 text-right numeric-col print:w-[7%]">Orig. Cr</th>
                  <th className="py-2.5 px-2 text-right numeric-col print:w-[8%]">
                    {report.metrics.creditUnitLabel === 'ECTS' ? 'ECTS' : 'Conv. Cr'}
                  </th>
                  <th className="py-2.5 px-2 orig-grade-col numeric-col">Orig. Grade</th>
                  <th className="py-2.5 px-2 text-right print:w-[13%]">Pts (4.0)</th>
                  <th className="py-2.5 px-2.5 text-right print:w-[17%]">Conv. Grade</th>
                  <th className="no-print py-2.5 px-2 text-right w-11">Action</th>
                </tr>
              </thead>
              {report.courses.map((course, idx) => {
                const nonGradedPass = !course.isSuperseded && isNonGradedPassCourse(course);
                return (
                  <tbody
                    key={course.id}
                    className="course-row-group break-inside-avoid border-b border-slate-200 text-xs"
                  >
                    <tr
                      className={
                        course.isSuperseded
                          ? 'bg-slate-100/70 text-slate-500'
                          : idx % 2 === 1
                          ? 'bg-[#F8FAFC] hover:bg-slate-100/60'
                          : 'bg-white hover:bg-slate-50/60'
                      }
                    >
                      <td className="py-2 px-3 min-w-[220px] print:min-w-0">
                        <input
                          type="text"
                          aria-label={`Course title for ${course.courseCode}`}
                          value={course.courseTitle}
                          onChange={(e) =>
                            handleCourseFieldChange(course.id, 'courseTitle', e.target.value)
                          }
                          className={`print:hidden print-clean-input w-full px-2 py-1 rounded border border-transparent hover:border-slate-300 focus:border-blue-600 focus:bg-white focus:outline-none font-medium ${
                            course.isSuperseded
                              ? 'text-slate-600 line-through decoration-slate-400'
                              : 'text-slate-900'
                          }`}
                        />
                        <div
                          className={`hidden print:block font-medium break-words ${
                            course.isSuperseded ? 'text-slate-600 line-through' : 'text-slate-900'
                          }`}
                        >
                          {course.courseTitle}
                        </div>
                        <div className="px-2 print:px-0 text-[11px] print:text-[9.5px] text-slate-500 font-mono-tabular flex flex-wrap items-center gap-1.5">
                          <span>
                            {course.courseCode}
                            {course.term ? ` · ${course.term}` : ''}
                            {course.isCoreSubject ? ' · Core Major' : ''}
                          </span>
                          {course.isSuperseded && (
                            <span className="inline-flex items-center px-1.5 py-0.5 rounded border border-amber-300 bg-amber-50 text-amber-800 text-[10px] font-sans font-semibold">
                              {course.supersededReason || 'Superseded / Not Counted in CGPA'}
                            </span>
                          )}
                        </div>
                      </td>

                      <td className="py-2 px-3 min-w-[130px] print:min-w-0">
                        <input
                          type="text"
                          aria-label={`${course.classificationSystem} code for ${course.courseTitle}`}
                          value={course.classificationCode}
                          onChange={(e) =>
                            handleCourseFieldChange(
                              course.id,
                              'classificationCode',
                              e.target.value,
                            )
                          }
                          className="print:hidden print-clean-input w-24 px-2 py-1 rounded border border-transparent hover:border-slate-300 focus:border-blue-600 focus:bg-white focus:outline-none font-mono-tabular text-slate-800"
                        />
                        <div className="hidden print:block font-mono-tabular text-slate-800">
                          {course.classificationCode}
                        </div>
                        <div className="px-2 print:px-0 text-[11px] print:text-[9.5px] text-slate-500 truncate print:whitespace-normal max-w-[160px] print:max-w-none">
                          {course.classificationSystem} · {course.subjectArea}
                        </div>
                      </td>

                      <td className="py-2 px-2.5 text-right numeric-col">
                        <input
                          type="number"
                          step="0.5"
                          min="0"
                          aria-label={`Original credits for ${course.courseTitle}`}
                          value={course.originalCredits}
                          onChange={(e) =>
                            handleCourseFieldChange(
                              course.id,
                              'originalCredits',
                              Number(e.target.value) || 0,
                            )
                          }
                          className="print:hidden print-clean-input w-16 text-right px-2 py-1 rounded border border-transparent hover:border-slate-300 focus:border-blue-600 focus:bg-white focus:outline-none font-mono-tabular text-slate-800"
                        />
                        <span className="hidden print:inline font-mono-tabular text-slate-800">
                          {course.originalCredits.toFixed(1)}
                        </span>
                      </td>

                      <td className="py-2 px-2.5 text-right numeric-col">
                        {course.isSuperseded ? (
                          <span
                            aria-label={`Converted credits for ${course.courseTitle}`}
                            className="inline-block px-2 py-1 print:p-0 font-mono-tabular text-slate-400"
                          >
                            0.00
                          </span>
                        ) : (
                          <>
                            <input
                              type="number"
                              step="0.01"
                              min="0"
                              aria-label={`Converted credits for ${course.courseTitle}`}
                              value={Number(course.convertedCredits.toFixed(2))}
                              onChange={(e) =>
                                handleCourseFieldChange(
                                  course.id,
                                  'convertedCredits',
                                  Number(e.target.value) || 0,
                                )
                              }
                              className="print:hidden print-clean-input w-20 text-right px-2 py-1 rounded border border-transparent hover:border-slate-300 focus:border-blue-600 focus:bg-white focus:outline-none font-mono-tabular font-semibold text-slate-900"
                            />
                            <span className="hidden print:inline font-mono-tabular font-semibold text-slate-900">
                              {course.convertedCredits.toFixed(2)}
                            </span>
                          </>
                        )}
                      </td>

                      <td className="py-2 px-2 orig-grade-col numeric-col">
                        <input
                          type="text"
                          aria-label={`Original grade for ${course.courseTitle}`}
                          value={course.originalGrade}
                          onChange={(e) =>
                            handleCourseFieldChange(course.id, 'originalGrade', e.target.value)
                          }
                          className="print:hidden print-clean-input w-14 text-center px-1.5 py-1 rounded border border-transparent hover:border-slate-300 focus:border-blue-600 focus:bg-white focus:outline-none font-mono-tabular font-semibold text-slate-800"
                        />
                        <span className="hidden print:inline font-mono-tabular font-semibold text-slate-800">
                          {course.originalGrade}
                        </span>
                      </td>

                      <td
                        className={`py-2 px-2 text-right ${
                          nonGradedPass ? 'leading-tight' : 'numeric-col'
                        }`}
                      >
                        {nonGradedPass ? (
                          <span className="inline-block px-1 py-0.5 print:p-0 text-[11px] print:text-[9px] font-medium text-teal-800 whitespace-normal">
                            {NON_GRADED_PASS_LABEL}
                          </span>
                        ) : (
                          <>
                            <input
                              type="number"
                              step="0.05"
                              min="0"
                              max="4"
                              aria-label={`Grade points for ${course.courseTitle}`}
                              value={course.gradePoints4Scale}
                              onChange={(e) =>
                                handleCourseFieldChange(
                                  course.id,
                                  'gradePoints4Scale',
                                  Math.max(0, Math.min(4, Number(e.target.value) || 0)),
                                )
                              }
                              className={`print:hidden print-clean-input w-16 text-right px-2 py-1 rounded border border-transparent hover:border-slate-300 focus:border-blue-600 focus:bg-white focus:outline-none font-mono-tabular font-semibold ${
                                course.isSuperseded ? 'text-slate-400' : 'text-blue-800'
                              }`}
                            />
                            <span
                              className={`hidden print:inline font-mono-tabular font-semibold ${
                                course.isSuperseded ? 'text-slate-400' : 'text-[#0F172A]'
                              }`}
                            >
                              {course.gradePoints4Scale.toFixed(2)}
                            </span>
                          </>
                        )}
                      </td>

                      <td
                        className={`py-2 px-2.5 text-right ${
                          nonGradedPass ? 'leading-tight' : ''
                        }`}
                      >
                        {nonGradedPass ? (
                          <span className="inline-block px-1 py-0.5 print:p-0 text-[11px] print:text-[9px] font-medium text-teal-800 whitespace-normal">
                            {NON_GRADED_PASS_LABEL}
                          </span>
                        ) : (
                          <>
                            <input
                              type="text"
                              aria-label={`Converted grade for ${course.courseTitle}`}
                              value={course.convertedLocalGrade}
                              onChange={(e) =>
                                handleCourseFieldChange(
                                  course.id,
                                  'convertedLocalGrade',
                                  e.target.value,
                                )
                              }
                              className="print:hidden print-clean-input w-24 text-right px-2 py-1 rounded border border-transparent hover:border-slate-300 focus:border-blue-600 focus:bg-white focus:outline-none font-mono-tabular text-slate-900"
                            />
                            <span className="hidden print:inline font-mono-tabular text-slate-900">
                              {course.convertedLocalGrade}
                            </span>
                          </>
                        )}
                      </td>

                      <td className="no-print py-2 px-2 text-right">
                        <button
                          type="button"
                          onClick={() => handleDeleteCourse(course.id)}
                          aria-label={`Delete course ${course.courseTitle}`}
                          className="p-1.5 rounded text-slate-400 hover:text-red-600 hover:bg-red-50 transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  </tbody>
                );
              })}
              {/* Final Totals Row rendered in tbody (NOT tfoot) so it prints ONCE at the very end */}
              <tbody className="course-totals-row break-inside-avoid">
                <tr className="border-t-2 border-[#0F172A] bg-slate-100 text-xs print:text-[10.5px] font-bold text-[#0F172A] font-mono-tabular">
                  <td className="py-3 px-3" colSpan={2}>
                    Totals &amp; Cumulative Averages ({uniqueCourseCount} Unique Courses
                    {report.metrics.supersededCourseCount > 0
                      ? ` · ${report.metrics.supersededCourseCount} Superseded Excluded`
                      : ''}
                    )
                  </td>
                  <td className="py-3 px-2 text-right numeric-col">
                    {report.metrics.totalUniqueCredits.toFixed(1)}
                  </td>
                  <td className="py-3 px-2 text-right numeric-col">
                    {report.metrics.totalConvertedCredits.toFixed(1)}
                  </td>
                  <td className="py-3 px-2 orig-grade-col numeric-col">—</td>
                  <td className="py-3 px-2 text-right numeric-col text-[#0D9488]">
                    {report.metrics.weightedGpa.toFixed(2)}
                  </td>
                  <td className="py-3 px-2.5 text-right whitespace-normal">
                    {report.metrics.convertedLocalGradeLabel}
                  </td>
                  <td className="no-print" />
                </tr>
              </tbody>
            </table>
          </div>
        </section>

        {/* Grading Methodology & Grounding Sources */}
        <section className="grid grid-cols-1 lg:grid-cols-2 gap-6 pt-2 border-t border-slate-200 print-break-inside-avoid">
          <div className="space-y-2">
            <h3 className="text-sm font-bold text-slate-900">
              Grading Scale & Conversion Methodology
            </h3>
            <dl className="text-xs space-y-1.5 text-slate-600">
              <div>
                <dt className="inline font-semibold text-slate-800">Source Scale: </dt>
                <dd className="inline">{report.gradingScaleSummary.sourceScaleName}</dd>
              </div>
              <div>
                <dt className="inline font-semibold text-slate-800">Target Scale: </dt>
                <dd className="inline">{report.gradingScaleSummary.targetScaleName}</dd>
              </div>
              <div>
                <dt className="inline font-semibold text-slate-800">Formula Applied: </dt>
                <dd className="inline font-mono-tabular">
                  {report.gradingScaleSummary.conversionFormulaUsed}
                </dd>
              </div>
              {report.evaluatorNotes && (
                <div className="pt-1 text-slate-600 leading-relaxed">
                  <span className="font-semibold text-slate-800">Evaluator Notes: </span>
                  {report.evaluatorNotes}
                </div>
              )}
            </dl>
          </div>

          <div className="space-y-2">
            <h3 className="text-sm font-bold text-slate-900">
              Verified Recognition & Framework References
            </h3>
            {report.groundingSources.length > 0 ? (
              <ul className="space-y-1.5 text-xs">
                {report.groundingSources.map((src) => (
                  <li key={src.url}>
                    <a
                      href={src.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 text-blue-700 hover:underline"
                    >
                      <span>{src.title}</span>
                      <ExternalLink className="w-3 h-3 shrink-0" aria-hidden="true" />
                    </a>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-slate-500">
                Accreditation status determined against international higher education registry
                standards (IAU WHED, KMK Anabin, and national ministry/HEC recognition records).
              </p>
            )}
          </div>
        </section>

        {/* Student Executive Summary & Next-Step Roadmap */}
        <StudentSummaryCard report={report} />

        {/* Official Signature, Verification Seal & Advisory Disclaimer (Rendered ONCE at end) */}
        <footer className="border border-[#CBD5E1] rounded-lg bg-[#F8FAFC] p-4 space-y-2.5 print-break-inside-avoid">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-2.5">
            <div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                Official Evaluator Sign-Off
              </div>
              <div className="text-xs font-bold text-[#0F172A] mt-0.5">
                {profile.counselorName || 'Ali Daraz'}
                {profile.counselorTitle ? ` — ${profile.counselorTitle}` : ''}
              </div>
            </div>
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded border border-[#0D9488] bg-white text-[10px] font-bold text-[#0F172A] font-mono-tabular">
              <ShieldCheck className="w-3.5 h-3.5 text-[#0D9488] shrink-0" aria-hidden="true" />
              <span>
                {profile.organizationName || 'Zynome Scholar'} · Verified Record {report.id}
              </span>
            </div>
          </div>
          {profile.customFooterText && (
            <p className="text-xs text-slate-700">{profile.customFooterText}</p>
          )}
          <p className="text-[11px] text-slate-500 leading-relaxed">
            Advisory Disclaimer: This credential evaluation is an independent academic equivalency
            assessment prepared for informational, admissions advisory, and preliminary credit
            analysis purposes. Final admission, degree recognition, and credit transfer decisions
            remain the sole authority of the receiving university, ministry, or licensing body.
          </p>
        </footer>

        {/* Sleek 1-Line Running Footer (Printed on every A4 page) */}
        <div className="print-running-footer font-mono-tabular" aria-hidden="true">
          <span>
            {profile.organizationName || 'Zynome Scholar'} · Credential Intelligence by Zynome Core
          </span>
          <span>Evaluation ID: {report.id}</span>
        </div>
      </div>
    </div>
  );
};
