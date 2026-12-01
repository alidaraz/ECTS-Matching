import React from 'react';
import {
  ArrowRight,
  Calculator,
  Check,
  Compass,
  FilePenLine,
  Globe2,
  Scale,
  SearchCheck,
  ShieldCheck,
} from 'lucide-react';
import type { ServiceType } from '../types/evaluation';

interface HomeViewProps {
  onSelectService: (service: ServiceType) => void;
  onOpenLetterStudio: () => void;
  onOpenCourseFinder: () => void;
}

interface FeaturePillar {
  title: string;
  summary: string;
  icon: React.ComponentType<{ className?: string }>;
  highlights: string[];
}

const FEATURE_PILLARS: FeaturePillar[] = [
  {
    title: 'Course-by-Course & Local GPA',
    summary: 'Modified Bavarian, 4.0 Scale, CIP/SCED Subject Breakdown',
    icon: Calculator,
    highlights: [
      'Automatic repeated-course deduplication & non-graded Pass handling',
      'Dual German grading (CGPA-based & Marks-based) alongside 50+ national scales',
      'Standardized CIP 2020 & SCED subject group GPA analysis',
    ],
  },
  {
    title: 'ECTS & Bologna Equivalency',
    summary: '180/240 ECTS Conversion, EQF Level, Anabin/WHED Check',
    icon: Scale,
    highlights: [
      '2-decimal course ECTS scaling calibrated to 180 / 240 ECTS benchmarks',
      'Institution recognition check against Anabin, IAU WHED & national registries',
      'Official WES / ZAB-style A4 PDF report with verification seal',
    ],
  },
  {
    title: 'Multi-University Admission Matcher',
    summary: 'Subject-ECTS Audit, IELTS, Deadlines & AI Shortlist',
    icon: Compass,
    highlights: [
      'Direct program URL & prerequisite analysis across 52 countries',
      'Auto-ranked Safe, Borderline & High-Risk admission readiness matrix',
      'Final-page Student Executive Brief & pre-submission checklist',
    ],
  },
];

export const HomeView: React.FC<HomeViewProps> = ({
  onSelectService,
  onOpenLetterStudio,
  onOpenCourseFinder,
}) => {
  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-10 space-y-8">
      {/* Executive Eyebrow Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center gap-2 text-xs font-semibold tracking-wide uppercase text-[#0D9488]">
          <Globe2 className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>Zynome Scholar · Credential Intelligence by Zynome Core</span>
        </div>
        <div className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600">
          <ShieldCheck className="w-4 h-4 text-[#0D9488] shrink-0" aria-hidden="true" />
          <span>50+ EHEA &amp; Global Countries · Official A4 PDF, Letters &amp; Course Discovery</span>
        </div>
      </div>

      {/* Three Equal Flagship Pillars in a 3-Column Executive Grid */}
      <section
        aria-label="Primary Academic Workspaces"
        className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-stretch"
      >
        {/* Pillar 1: Complete Credential, ECTS & Admission Evaluation */}
        <article className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs flex flex-col justify-between">
          <div>
            <div className="h-1.5 bg-gradient-to-r from-[#0F172A] via-[#0F172A] to-[#0D9488]" />
            <div className="p-6 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div className="w-10 h-10 rounded-xl bg-slate-900 text-white flex items-center justify-center shrink-0">
                  <Scale className="w-5 h-5 text-teal-400" aria-hidden="true" />
                </div>
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  Pillar 01 · Evaluation
                </span>
              </div>

              <div className="space-y-2">
                <h1 className="text-lg sm:text-xl font-bold tracking-tight text-[#0F172A] leading-snug text-balance">
                  Complete Credential, ECTS &amp; Admission Evaluation
                </h1>
                <p className="text-xs sm:text-[13px] text-slate-600 leading-relaxed">
                  All-in-one Course-by-Course breakdown, Local GPA/ECTS conversion (50+ countries),
                  University Shortlist Matcher &amp; Student Roadmap in a single upload.
                </p>
              </div>

              <ul className="space-y-2 pt-3 border-t border-slate-100 text-xs text-slate-600">
                <li className="flex items-start gap-2">
                  <Check className="w-3.5 h-3.5 text-[#0D9488] shrink-0 mt-0.5" aria-hidden="true" />
                  <span>Exact 2-decimal ECTS, Modified Bavarian &amp; 50+ local scales</span>
                </li>
                <li className="flex items-start gap-2">
                  <Check className="w-3.5 h-3.5 text-[#0D9488] shrink-0 mt-0.5" aria-hidden="true" />
                  <span>Direct program URL &amp; subject-ECTS audit with Safe/Borderline ranking</span>
                </li>
                <li className="flex items-start gap-2">
                  <Check className="w-3.5 h-3.5 text-[#0D9488] shrink-0 mt-0.5" aria-hidden="true" />
                  <span>WES / ZAB-grade institutional A4 PDF with Student Executive Brief</span>
                </li>
              </ul>
            </div>
          </div>

          <div className="px-6 pb-6 pt-2">
            <button
              type="button"
              onClick={() => onSelectService('course-by-course')}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-[#0F172A] text-white text-sm font-semibold hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0D9488] focus-visible:ring-offset-2 transition-colors whitespace-nowrap"
            >
              <span>Start Complete Evaluation</span>
              <ArrowRight className="w-4 h-4 shrink-0" aria-hidden="true" />
            </button>
          </div>
        </article>

        {/* Pillar 2: SOP, Motivation Letter & Cover Letter Studio */}
        <article className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs flex flex-col justify-between">
          <div>
            <div className="h-1.5 bg-gradient-to-r from-[#0D9488] via-[#0F766E] to-[#0F172A]" />
            <div className="p-6 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div className="w-10 h-10 rounded-xl bg-teal-50 border border-teal-200 text-[#0D9488] flex items-center justify-center shrink-0">
                  <FilePenLine className="w-5 h-5" aria-hidden="true" />
                </div>
                <span className="text-[11px] font-semibold uppercase tracking-wider text-[#0D9488]">
                  Pillar 02 · Letter Studio
                </span>
              </div>

              <div className="space-y-2">
                <h2 className="text-lg sm:text-xl font-bold tracking-tight text-[#0F172A] leading-snug text-balance">
                  SOP, Motivation Letter &amp; Cover Letter Studio
                </h2>
                <p className="text-xs sm:text-[13px] text-slate-600 leading-relaxed">
                  Upload your Zynome Master Evaluation PDF alongside your CV, degree, and experience
                  letters to craft humanized, university-specific letters for every shortlisted program.
                </p>
              </div>

              <ul className="space-y-2 pt-3 border-t border-slate-100 text-xs text-slate-600">
                <li className="flex items-start gap-2">
                  <Check className="w-3.5 h-3.5 text-[#0D9488] shrink-0 mt-0.5" aria-hidden="true" />
                  <span>Tier-adaptive positioning for Safe (90%+) &amp; Borderline (65–89%)</span>
                </li>
                <li className="flex items-start gap-2">
                  <Check className="w-3.5 h-3.5 text-[#0D9488] shrink-0 mt-0.5" aria-hidden="true" />
                  <span>Live AI cliché scan (0 robotic phrases) &amp; verified fact receipts</span>
                </li>
                <li className="flex items-start gap-2">
                  <Check className="w-3.5 h-3.5 text-[#0D9488] shrink-0 mt-0.5" aria-hidden="true" />
                  <span>Brand-free applicant letterhead export (.doc, clean A4 PDF, copy)</span>
                </li>
              </ul>
            </div>
          </div>

          <div className="px-6 pb-6 pt-2">
            <button
              type="button"
              onClick={onOpenLetterStudio}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-[#0D9488] text-white text-sm font-semibold hover:bg-[#0F766E] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F172A] focus-visible:ring-offset-2 transition-colors whitespace-nowrap"
            >
              <span>Open Letter Studio</span>
              <ArrowRight className="w-4 h-4 shrink-0" aria-hidden="true" />
            </button>
          </div>
        </article>

        {/* Pillar 3: AI Course & Country Eligibility Finder */}
        <article className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs flex flex-col justify-between">
          <div>
            <div className="h-1.5 bg-gradient-to-r from-[#0F172A] via-[#0D9488] to-[#0F766E]" />
            <div className="p-6 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div className="w-10 h-10 rounded-xl bg-slate-100 border border-slate-200 text-[#0F172A] flex items-center justify-center shrink-0">
                  <SearchCheck className="w-5 h-5 text-[#0D9488]" aria-hidden="true" />
                </div>
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-600">
                  Pillar 03 · Course Finder
                </span>
              </div>

              <div className="space-y-2">
                <h2 className="text-lg sm:text-xl font-bold tracking-tight text-[#0F172A] leading-snug text-balance">
                  AI Course &amp; Country Eligibility Finder
                </h2>
                <p className="text-xs sm:text-[13px] text-slate-600 leading-relaxed">
                  Drop a Transcript, CV, or both to discover 6–10 best-fit degree programs &amp;
                  realistic universities across 15+ target countries with MOI &amp; study-gap filtering.
                </p>
              </div>

              <ul className="space-y-2 pt-3 border-t border-slate-100 text-xs text-slate-600">
                <li className="flex items-start gap-2">
                  <Check className="w-3.5 h-3.5 text-[#0D9488] shrink-0 mt-0.5" aria-hidden="true" />
                  <span>Transcript-only, CV-only, or combined GPA &amp; study-gap matching</span>
                </li>
                <li className="flex items-start gap-2">
                  <Check className="w-3.5 h-3.5 text-[#0D9488] shrink-0 mt-0.5" aria-hidden="true" />
                  <span>MOI / Without IELTS &amp; Public vs. Private pathway filters</span>
                </li>
                <li className="flex items-start gap-2">
                  <Check className="w-3.5 h-3.5 text-[#0D9488] shrink-0 mt-0.5" aria-hidden="true" />
                  <span>1-click WhatsApp share, Options PDF &amp; Shortlist Matcher handoff</span>
                </li>
              </ul>
            </div>
          </div>

          <div className="px-6 pb-6 pt-2">
            <button
              type="button"
              onClick={onOpenCourseFinder}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-white border-2 border-[#0F172A] text-[#0F172A] text-sm font-semibold hover:bg-[#0F172A] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0D9488] focus-visible:ring-offset-2 transition-colors whitespace-nowrap"
            >
              <span>Open Course Finder</span>
              <ArrowRight className="w-4 h-4 shrink-0" aria-hidden="true" />
            </button>
          </div>
        </article>
      </section>

      {/* 3 Non-Clickable Informational Feature Pillars */}
      <section aria-label="Included Evaluation Capabilities" className="space-y-4">
        <div className="flex items-baseline justify-between gap-2">
          <h2 className="text-xs font-bold uppercase tracking-[0.14em] text-slate-500">
            Included Inside Your Single Evaluation
          </h2>
          <span className="text-xs text-slate-500">
            No separate uploads required
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 items-stretch">
          {FEATURE_PILLARS.map((pillar) => {
            const Icon = pillar.icon;
            return (
              <article
                key={pillar.title}
                className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-between space-y-4"
              >
                <div className="space-y-4">
                  <div className="w-10 h-10 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-center text-[#0F172A]">
                    <Icon className="w-5 h-5 text-[#0D9488]" aria-hidden="true" />
                  </div>

                  <div className="space-y-1.5">
                    <h3 className="text-base font-bold text-[#0F172A] leading-snug">
                      {pillar.title}
                    </h3>
                    <p className="text-xs font-semibold text-[#0D9488] leading-snug">
                      {pillar.summary}
                    </p>
                  </div>

                  <ul className="space-y-2 pt-3 border-t border-slate-100">
                    {pillar.highlights.map((item) => (
                      <li
                        key={item}
                        className="flex items-start gap-2 text-xs sm:text-[13px] text-slate-600 leading-relaxed"
                      >
                        <Check
                          className="w-3.5 h-3.5 text-[#0D9488] shrink-0 mt-0.5"
                          aria-hidden="true"
                        />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </article>
            );
          })}
        </div>
      </section>
    </div>
  );
};
