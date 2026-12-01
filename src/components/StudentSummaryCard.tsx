import React, { useMemo } from 'react';
import {
  CheckSquare,
  Compass,
  GraduationCap,
  Layers,
  Sparkles,
} from 'lucide-react';
import { buildStudentExecutiveSummary } from '../utils/studentSummary';
import type { EvaluationReport } from '../types/evaluation';

interface StudentSummaryCardProps {
  report: EvaluationReport;
}

export const StudentSummaryCard: React.FC<StudentSummaryCardProps> = ({ report }) => {
  const summary = useMemo(() => buildStudentExecutiveSummary(report), [report]);

  const bestFitLabel =
    report.credentialLevel === 'secondary'
      ? "Best-Fit Bachelor's Majors"
      : report.credentialLevel === 'master'
      ? 'Best-Fit Doctoral Research Areas'
      : "Best-Fit Master's Majors";

  return (
    <section
      aria-label="Student Executive Brief and Admission Roadmap"
      className="print-page-break-before print-break-inside-avoid student-summary-card rounded-xl border border-[#CBD5E1] bg-white overflow-hidden"
    >
      {/* Institutional Navy + Teal Top Header */}
      <div className="bg-[#0F172A] text-white px-5 py-3.5 border-b-2 border-[#0D9488] flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-md bg-[#0D9488] text-white flex items-center justify-center shrink-0">
            <Compass className="w-4 h-4" aria-hidden="true" />
          </div>
          <div>
            <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-teal-300">
              Final Executive Brief &amp; Admission Roadmap
            </div>
            <h2 className="text-base font-bold text-white leading-snug">{summary.heading}</h2>
            <p className="text-xs text-slate-300">{summary.subheading}</p>
          </div>
        </div>
      </div>

      <div className="p-5 print:p-4 space-y-4">
        {/* Section 1: 30-Second Profile Snapshot Table */}
        <div
          data-testid="brief-section-1"
          className="print-break-inside-avoid border border-[#CBD5E1] rounded-lg overflow-hidden"
        >
          <div className="px-4 py-2 bg-[#F8FAFC] border-b border-[#CBD5E1] flex items-center gap-2 text-xs font-bold text-[#0F172A]">
            <GraduationCap className="w-4 h-4 text-[#0D9488] shrink-0" aria-hidden="true" />
            <span>1. 30-Second Profile Snapshot Table</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#CBD5E1] bg-[#0F172A] text-white text-[11px] font-semibold">
                  <th className="py-2 px-3.5 w-44">Profile Dimension</th>
                  <th className="py-2 px-3.5 w-52">Verified Standing</th>
                  <th className="py-2 px-3.5">Plain-English Interpretation</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {summary.profileSnapshot.map((row, idx) => (
                  <tr
                    key={row.metric}
                    className={`align-top ${idx % 2 === 1 ? 'bg-[#F8FAFC]' : 'bg-white'}`}
                  >
                    <td className="py-2 px-3.5 font-semibold text-[#0F172A]">{row.metric}</td>
                    <td className="py-2 px-3.5">
                      <span
                        className={`inline-flex items-center px-2 py-0.5 rounded border text-[11px] font-semibold font-mono-tabular ${
                          row.highlightTone === 'amber'
                            ? 'border-amber-300 bg-amber-50 text-amber-900'
                            : row.highlightTone === 'teal'
                            ? 'border-teal-300 bg-[#F0FDFA] text-[#0F172A]'
                            : 'border-slate-300 bg-slate-50 text-slate-800'
                        }`}
                      >
                        {row.standing}
                      </span>
                    </td>
                    <td className="py-2 px-3.5 text-slate-700 leading-relaxed">{row.detail}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Section 2: Strongest Subject Areas & Best-Fit Master's Majors */}
        <div
          data-testid="brief-section-2"
          className="print-break-inside-avoid bg-[#F8FAFC] border border-[#CBD5E1] rounded-lg p-4 space-y-2.5"
        >
          <div className="flex items-center gap-2 text-xs font-bold text-[#0F172A] border-b border-slate-200 pb-2">
            <Sparkles className="w-4 h-4 text-[#0D9488] shrink-0" aria-hidden="true" />
            <span>2. Strongest Subject Areas &amp; {bestFitLabel}</span>
          </div>
          {summary.strongestSubjects.items.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {summary.strongestSubjects.items.map((item) => (
                <span
                  key={item.subjectArea}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-teal-200 bg-white text-[11px] font-semibold text-[#0F172A]"
                >
                  <span>{item.subjectArea}</span>
                  <span className="font-mono-tabular text-[#0D9488]">({item.creditsLabel})</span>
                </span>
              ))}
            </div>
          )}
          {summary.strongestSubjects.suggestedPrograms.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              <span className="font-semibold text-slate-600">Best-Fit Majors:</span>
              {summary.strongestSubjects.suggestedPrograms.map((prog) => (
                <span
                  key={prog}
                  className="inline-flex items-center px-2 py-0.5 rounded border border-slate-300 bg-white font-medium text-slate-800"
                >
                  {prog}
                </span>
              ))}
            </div>
          )}
          <p className="text-xs text-slate-700 leading-relaxed">
            {summary.strongestSubjects.explanation}
          </p>
        </div>

        {/* Section 3: Shortlisted Universities Action Plan (Clean Indented Sub-Bullets) */}
        <div
          data-testid="brief-section-3"
          className="print-break-inside-avoid bg-white border border-[#CBD5E1] rounded-lg p-4 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2">
            <div className="flex items-center gap-2">
              <Layers className="w-4 h-4 text-[#0D9488] shrink-0" aria-hidden="true" />
              <h3 className="text-xs font-bold text-[#0F172A] uppercase tracking-wide">
                3. Shortlisted Universities Action Plan (Deadlines &amp; IELTS)
              </h3>
            </div>
            <span className="text-[11px] font-medium text-slate-500">
              Ranked by ECTS fit, native grade cutoff, language proof &amp; deadlines
            </span>
          </div>

          {summary.portfolioStrategy.hasShortlist ? (
            <div className="grid grid-cols-1 md:grid-cols-3 print:grid-cols-3 gap-3">
              {/* Tier 1: Priority Apply — Safe Zone (90%+) */}
              <div className="rounded-lg border border-emerald-200 bg-emerald-50/50 p-3 space-y-2">
                <div className="text-[11px] font-bold uppercase tracking-wide text-emerald-900">
                  Priority Apply — Safe Zone (90%+)
                </div>
                {summary.portfolioStrategy.safeApplications.length > 0 ? (
                  <ul className="space-y-1.5 pl-3 list-disc marker:text-emerald-700 text-xs text-slate-900">
                    {summary.portfolioStrategy.safeApplications.map((uni) => (
                      <li key={uni.id} className="leading-snug">
                        <span className="font-semibold text-[#0F172A]">{uni.label}</span>
                        <span className="font-mono-tabular text-[11px] text-emerald-900">
                          {' '}
                          · {uni.score}% · {uni.languageSummary} · {uni.deadlineSummary}
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-[11px] text-slate-600">
                    No 90%+ Safe Zone targets yet — review borderline targets or add NC-free options.
                  </p>
                )}
              </div>

              {/* Tier 2: Apply with Supporting Proof — Borderline (65%–89%) */}
              <div className="rounded-lg border border-amber-200 bg-amber-50/50 p-3 space-y-2">
                <div className="text-[11px] font-bold uppercase tracking-wide text-amber-900">
                  Supporting Proof — Borderline (65%–89%)
                </div>
                {summary.portfolioStrategy.borderlineApplications.length > 0 ? (
                  <ul className="space-y-1.5 pl-3 list-disc marker:text-amber-700 text-xs text-slate-900">
                    {summary.portfolioStrategy.borderlineApplications.map((uni) => (
                      <li key={uni.id} className="leading-snug">
                        <span className="font-semibold text-[#0F172A]">{uni.label}</span>
                        <span className="font-mono-tabular text-[11px] text-amber-900">
                          {' '}
                          · {uni.score}% · {uni.languageSummary} · {uni.deadlineSummary}
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-[11px] text-slate-600">
                    No borderline or syllabus-dependent targets in your shortlist.
                  </p>
                )}
              </div>

              {/* Tier 3: Skip / Save Fee — High Risk (<65%) */}
              <div className="rounded-lg border border-red-200 bg-red-50/50 p-3 space-y-2">
                <div className="text-[11px] font-bold uppercase tracking-wide text-red-900">
                  Skip / Save Fee — High Risk (&lt;65%)
                </div>
                {summary.portfolioStrategy.notRecommendedApplications.length > 0 ? (
                  <ul className="space-y-1.5 pl-3 list-disc marker:text-red-700 text-xs text-slate-900">
                    {summary.portfolioStrategy.notRecommendedApplications.map((uni) => (
                      <li key={uni.id} className="leading-snug">
                        <span className="font-semibold text-[#0F172A]">{uni.label}</span>
                        <span className="font-mono-tabular text-[11px] text-red-900">
                          {' '}
                          · {uni.score}% · {uni.languageSummary} · {uni.deadlineSummary}
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-[11px] text-slate-600">
                    No high-risk targets flagged — none of your shortlisted options show blocking deficits.
                  </p>
                )}
              </div>
            </div>
          ) : (
            <p className="text-xs text-slate-600">
              Add or extract target university requirements in the{' '}
              <strong>University Shortlist &amp; Admission Matcher</strong> above to generate a ranked
              Priority / Borderline / High-Risk action plan with IELTS and deadline reminders.
            </p>
          )}
        </div>

        {/* Section 4: Mandatory 3-Step Pre-Submission Checklist */}
        <div
          data-testid="brief-section-4"
          className="print-break-inside-avoid bg-[#F8FAFC] border border-[#CBD5E1] rounded-lg p-4 space-y-2.5"
        >
          <div className="flex items-center gap-2 text-xs font-bold text-[#0F172A] border-b border-slate-200 pb-2">
            <CheckSquare className="w-4 h-4 text-[#0D9488] shrink-0" aria-hidden="true" />
            <span>4. Mandatory 3-Step Pre-Submission Checklist</span>
          </div>
          <ul className="space-y-2 text-xs text-slate-700 leading-relaxed">
            {summary.checklist.map((item) => (
              <li key={item.title} className="flex items-start gap-2">
                <span
                  aria-hidden="true"
                  className="mt-1.5 w-1.5 h-1.5 rounded-full bg-[#0D9488] shrink-0"
                />
                <span>
                  <strong className="text-[#0F172A]">{item.title}:</strong> {item.detail}
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
};
