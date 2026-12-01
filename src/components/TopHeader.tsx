import React from 'react';
import { ChevronRight, FileText, Menu } from 'lucide-react';
import type { ActiveRoute } from '../types/evaluation';

interface TopHeaderProps {
  activeRoute: ActiveRoute;
  reportTitle?: string;
  onToggleMobileMenu: () => void;
  onToggleDesktopCollapse: () => void;
  onLoadSampleTranscript: () => void;
  onNavigateHome: () => void;
}

const ROUTE_LABELS: Record<ActiveRoute, string> = {
  home: 'Home',
  wizard: 'Evaluation Wizard',
  report: 'Evaluation Report',
  'letter-studio': 'SOP, Motivation & Cover Letter Studio',
  'course-finder': 'AI Course & Country Eligibility Finder',
  'my-evaluations': 'My Evaluations',
  profile: 'Profile & Report Branding',
};

export const TopHeader: React.FC<TopHeaderProps> = ({
  activeRoute,
  reportTitle,
  onToggleMobileMenu,
  onToggleDesktopCollapse,
  onLoadSampleTranscript,
  onNavigateHome,
}) => {
  return (
    <header className="no-print sticky top-0 z-30 h-16 bg-white border-b border-slate-200 px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4">
      <div className="flex items-center gap-3 min-w-0">
        <button
          type="button"
          onClick={onToggleMobileMenu}
          aria-label="Open navigation menu"
          className="lg:hidden inline-flex items-center justify-center p-2 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50"
        >
          <Menu className="w-4 h-4" />
        </button>

        <button
          type="button"
          onClick={onToggleDesktopCollapse}
          aria-label="Toggle sidebar width"
          className="hidden lg:inline-flex items-center justify-center p-2 rounded-lg border border-slate-200 text-slate-600 hover:text-slate-900 hover:bg-slate-50 transition-colors"
        >
          <Menu className="w-4 h-4" />
        </button>

        <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-sm min-w-0">
          <button
            type="button"
            onClick={onNavigateHome}
            className="hidden sm:inline text-slate-500 hover:text-slate-900 font-medium whitespace-nowrap shrink-0 transition-colors"
          >
            Zynome Scholar
          </button>
          <ChevronRight
            className="hidden sm:inline w-4 h-4 text-slate-400 shrink-0"
            aria-hidden="true"
          />
          <span className="font-semibold text-slate-900 truncate">
            {ROUTE_LABELS[activeRoute]}
            {activeRoute === 'report' && reportTitle ? ` · ${reportTitle}` : ''}
          </span>
        </nav>
      </div>

      <div className="flex items-center gap-3 shrink-0">
        <button
          type="button"
          onClick={onLoadSampleTranscript}
          className="inline-flex items-center gap-2 px-3 sm:px-4 py-2 rounded-lg bg-blue-700 text-white text-xs sm:text-sm font-medium hover:bg-blue-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2 transition-colors whitespace-nowrap shrink-0"
        >
          <FileText className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>Load Sample Transcript</span>
        </button>
      </div>
    </header>
  );
};
