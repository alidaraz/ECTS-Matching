import React, { useMemo, useState } from 'react';
import {
  Eye,
  FileDown,
  FilePlus2,
  FileText,
  FolderOpen,
  Search,
  Trash2,
} from 'lucide-react';
import { exportReportToPdf } from '../utils/pdfExport';
import type { EvaluationReport, ProfileSettings, ServiceType } from '../types/evaluation';

interface MyEvaluationsViewProps {
  evaluations: EvaluationReport[];
  profile: ProfileSettings;
  onViewReport: (report: EvaluationReport) => void;
  onDeleteReport: (id: string) => void;
  onStartNew: () => void;
  onLoadSample: () => void;
}

const SERVICE_LABELS: Record<ServiceType, string> = {
  'course-by-course': 'Course by Course',
  gpa: 'GPA Evaluation',
  ects: 'ECTS Evaluation',
};

export const MyEvaluationsView: React.FC<MyEvaluationsViewProps> = ({
  evaluations,
  profile,
  onViewReport,
  onDeleteReport,
  onStartNew,
  onLoadSample,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [serviceFilter, setServiceFilter] = useState<'all' | ServiceType>('all');

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return evaluations.filter((item) => {
      if (serviceFilter !== 'all' && item.serviceType !== serviceFilter) {
        return false;
      }
      if (!q) return true;
      return (
        item.studentName.toLowerCase().includes(q) ||
        item.institutionName.toLowerCase().includes(q) ||
        item.targetCountry.toLowerCase().includes(q) ||
        item.id.toLowerCase().includes(q)
      );
    });
  }, [evaluations, searchQuery, serviceFilter]);

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">My Evaluations</h1>
          <p className="text-sm text-slate-600 mt-1">
            Persistent history saved locally in your browser. Open any evaluation to edit courses or
            export an A4 PDF.
          </p>
        </div>

        <button
          type="button"
          onClick={onStartNew}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-slate-900 text-white text-sm font-medium hover:bg-slate-800 transition-colors whitespace-nowrap"
        >
          <FilePlus2 className="w-4 h-4" aria-hidden="true" />
          <span>New Evaluation</span>
        </button>
      </div>

      {/* Filter & Search Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="relative flex-1 max-w-md">
          <Search
            className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <label htmlFor="evaluations-search" className="sr-only">
            Search evaluations
          </label>
          <input
            id="evaluations-search"
            type="search"
            placeholder="Search by student, institution, country, or ID..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-10 pr-4 py-2 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
          />
        </div>

        <div
          role="group"
          aria-label="Filter by evaluation service"
          className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg border border-slate-200 self-start"
        >
          {(
            [
              { id: 'all', label: 'All' },
              { id: 'course-by-course', label: 'Course by Course' },
              { id: 'gpa', label: 'GPA' },
              { id: 'ects', label: 'ECTS' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setServiceFilter(tab.id)}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                serviceFilter === tab.id
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Empty State */}
      {evaluations.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-12 text-center space-y-4">
          <div className="w-12 h-12 rounded-xl bg-slate-100 border border-slate-200 text-slate-600 flex items-center justify-center mx-auto">
            <FolderOpen className="w-6 h-6" aria-hidden="true" />
          </div>
          <div className="space-y-1 max-w-md mx-auto">
            <h2 className="text-base font-bold text-slate-900">No Saved Evaluations Yet</h2>
            <p className="text-sm text-slate-600">
              Start an evaluation from Home or load the sample transcript, then click &ldquo;Save to
              My Evaluations&rdquo; to store it here.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
            <button
              type="button"
              onClick={onStartNew}
              className="px-4 py-2 rounded-lg bg-slate-900 text-white text-sm font-medium hover:bg-slate-800"
            >
              Start New Evaluation
            </button>
            <button
              type="button"
              onClick={onLoadSample}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 text-sm font-medium hover:bg-slate-50"
            >
              <FileText className="w-4 h-4" aria-hidden="true" />
              <span>Load Sample Transcript</span>
            </button>
          </div>
        </div>
      ) : filtered.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-600">
          No saved evaluations match your current search or filter.
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4">Student & Reference</th>
                  <th className="py-3 px-4">Service Type</th>
                  <th className="py-3 px-4">Target Country</th>
                  <th className="py-3 px-4">Date</th>
                  <th className="py-3 px-4 text-right">Summary Result</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-sm">
                {filtered.map((item) => {
                  const dateLabel = new Date(item.createdAt).toLocaleDateString(undefined, {
                    year: 'numeric',
                    month: 'short',
                    day: 'numeric',
                  });
                  return (
                    <tr key={item.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="py-3.5 px-4">
                        <div className="font-semibold text-slate-900">{item.studentName}</div>
                        <div className="text-xs text-slate-500 mt-0.5">
                          <span className="font-mono-tabular">{item.id}</span> ·{' '}
                          {item.institutionName}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 text-slate-700 whitespace-nowrap">
                        {SERVICE_LABELS[item.serviceType]}
                      </td>
                      <td className="py-3.5 px-4 text-slate-700 whitespace-nowrap">
                        {item.targetCountry}
                      </td>
                      <td className="py-3.5 px-4 text-slate-600 font-mono-tabular whitespace-nowrap">
                        {dateLabel}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono-tabular whitespace-nowrap">
                        <div className="font-semibold text-slate-900">
                          {item.metrics.weightedGpa.toFixed(2)} GPA
                        </div>
                        <div className="text-xs text-slate-500">
                          {item.metrics.totalConvertedCredits.toFixed(1)}{' '}
                          {item.metrics.creditUnitLabel}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => onViewReport(item)}
                            aria-label={`View evaluation for ${item.studentName}`}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-800 hover:bg-slate-50 transition-colors"
                          >
                            <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>View</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => exportReportToPdf(item, profile)}
                            aria-label={`Download PDF for ${item.studentName}`}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 transition-colors"
                          >
                            <FileDown className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Download PDF</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeleteReport(item.id)}
                            aria-label={`Delete evaluation for ${item.studentName}`}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-600 hover:text-red-700 hover:border-red-200 hover:bg-red-50 transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Delete</span>
                          </button>
                        </div>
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
  );
};
