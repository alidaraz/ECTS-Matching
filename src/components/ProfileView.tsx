import React, { useState } from 'react';
import {
  Check,
  Database,
  Eye,
  EyeOff,
  KeyRound,
  RotateCcw,
  Save,
  Trash2,
} from 'lucide-react';
import {
  loadBackupGeminiKeysRaw,
  parseApiKeyList,
  saveBackupGeminiKeysRaw,
} from '../utils/apiKeys';
import {
  clearUniversityCriteriaCache,
  getCachedCriteriaCount,
} from '../utils/criteriaCache';
import { DEFAULT_PROFILE } from '../utils/storage';
import type { ProfileSettings } from '../types/evaluation';

interface ProfileViewProps {
  profile: ProfileSettings;
  onSaveProfile: (next: ProfileSettings) => void;
}

export const ProfileView: React.FC<ProfileViewProps> = ({ profile, onSaveProfile }) => {
  const [form, setForm] = useState<ProfileSettings>(profile);
  const [savedNotice, setSavedNotice] = useState(false);

  const [backupKeysInput, setBackupKeysInput] = useState<string>(() =>
    loadBackupGeminiKeysRaw(),
  );
  const [showKeys, setShowKeys] = useState(false);
  const [keysSavedNotice, setKeysSavedNotice] = useState(false);
  const [cachedCount, setCachedCount] = useState<number>(() => getCachedCriteriaCount());
  const [cacheClearedNotice, setCacheClearedNotice] = useState(false);

  const parsedBackupKeys = parseApiKeyList(backupKeysInput);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSaveProfile(form);
    setSavedNotice(true);
    window.setTimeout(() => setSavedNotice(false), 2500);
  };

  const handleReset = () => {
    setForm(DEFAULT_PROFILE);
    onSaveProfile(DEFAULT_PROFILE);
    setSavedNotice(true);
    window.setTimeout(() => setSavedNotice(false), 2500);
  };

  const handleSaveBackupKeys = (e: React.FormEvent) => {
    e.preventDefault();
    const saved = saveBackupGeminiKeysRaw(backupKeysInput);
    setBackupKeysInput(saved.join(', '));
    setKeysSavedNotice(true);
    window.setTimeout(() => setKeysSavedNotice(false), 2500);
  };

  const handleClearBackupKeys = () => {
    saveBackupGeminiKeysRaw('');
    setBackupKeysInput('');
    setKeysSavedNotice(true);
    window.setTimeout(() => setKeysSavedNotice(false), 2500);
  };

  const handleClearCriteriaCache = () => {
    clearUniversityCriteriaCache();
    setCachedCount(0);
    setCacheClearedNotice(true);
    window.setTimeout(() => setCacheClearedNotice(false), 2500);
  };

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
      <div className="border-b border-slate-200 pb-5">
        <h1 className="text-2xl font-bold text-slate-900">Brand &amp; Counselor Settings</h1>
        <p className="text-sm text-slate-600 mt-1">
          Configure your counselor details, organization A4 PDF branding, optional backup Gemini API
          key rotation, and permanent university criteria cache.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-5 gap-6 items-start">
        <form
          onSubmit={handleSubmit}
          className="lg:col-span-3 bg-white border border-slate-200 rounded-xl p-6 space-y-5"
        >
          <div className="space-y-1.5">
            <label
              htmlFor="org-name-input"
              className="block text-sm font-semibold text-slate-800"
            >
              Default Organization Name
            </label>
            <input
              id="org-name-input"
              type="text"
              required
              value={form.organizationName}
              onChange={(e) => setForm({ ...form, organizationName: e.target.value })}
              className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="sm:col-span-2 space-y-1.5">
              <label
                htmlFor="counselor-name-input"
                className="block text-sm font-semibold text-slate-800"
              >
                Counselor / Evaluator Name
              </label>
              <input
                id="counselor-name-input"
                type="text"
                required
                value={form.counselorName}
                onChange={(e) => setForm({ ...form, counselorName: e.target.value })}
                className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="logo-monogram-input"
                className="block text-sm font-semibold text-slate-800"
              >
                Logo Monogram
              </label>
              <input
                id="logo-monogram-input"
                type="text"
                maxLength={3}
                required
                value={form.logoMonogram}
                onChange={(e) =>
                  setForm({ ...form, logoMonogram: e.target.value.toUpperCase() })
                }
                className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm text-slate-900 font-mono-tabular uppercase focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="counselor-title-input"
              className="block text-sm font-semibold text-slate-800"
            >
              Counselor Role / Title
            </label>
            <input
              id="counselor-title-input"
              type="text"
              value={form.counselorTitle}
              onChange={(e) => setForm({ ...form, counselorTitle: e.target.value })}
              className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="custom-footer-input"
              className="block text-sm font-semibold text-slate-800"
            >
              Custom Report Footer Text
            </label>
            <textarea
              id="custom-footer-input"
              rows={3}
              value={form.customFooterText}
              onChange={(e) => setForm({ ...form, customFooterText: e.target.value })}
              className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={handleReset}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              <RotateCcw className="w-4 h-4" aria-hidden="true" />
              <span>Reset Defaults</span>
            </button>

            <button
              type="submit"
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-slate-900 text-white text-sm font-medium hover:bg-slate-800 transition-colors"
            >
              {savedNotice ? (
                <>
                  <Check className="w-4 h-4 text-emerald-400" aria-hidden="true" />
                  <span>Branding Saved</span>
                </>
              ) : (
                <>
                  <Save className="w-4 h-4" aria-hidden="true" />
                  <span>Save Branding Settings</span>
                </>
              )}
            </button>
          </div>
        </form>

        {/* Live PDF Header/Footer Preview */}
        <aside className="lg:col-span-2 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="text-xs font-semibold text-slate-500">
            Official PDF Letterhead Preview
          </div>
          <div className="border border-slate-200 rounded-lg p-4 space-y-6 bg-slate-50/40">
            <div className="flex items-center justify-between gap-3 border-b border-slate-200 pb-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-lg bg-slate-900 text-white text-xs font-bold flex items-center justify-center shrink-0 font-mono-tabular">
                  {(form.logoMonogram || 'ZS').slice(0, 3)}
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-bold text-slate-900 truncate">
                    {form.organizationName || 'Zynome Scholar'}
                  </div>
                  <div className="text-xs text-slate-500 truncate">
                    Credential Intelligence · By Zynome Core
                  </div>
                </div>
              </div>
            </div>

            <div className="space-y-1 text-xs text-slate-500 py-4 text-center border border-dashed border-slate-200 rounded">
              [Report Body &amp; Course Breakdown]
            </div>

            <div className="border-t border-slate-200 pt-3 space-y-1.5">
              <div className="text-xs font-semibold text-slate-800">
                {form.counselorName || 'Ali Daraz'}
                {form.counselorTitle ? ` — ${form.counselorTitle}` : ''}
              </div>
              <div className="text-xs text-slate-500 leading-relaxed">
                {form.customFooterText}
              </div>
            </div>
          </div>
        </aside>
      </div>

      {/* API Quota & Key Management Card */}
      <section
        aria-label="API Quota & Key Management"
        className="bg-white border border-slate-200 rounded-xl p-6 space-y-5"
      >
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4">
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-lg bg-slate-900 text-white flex items-center justify-center shrink-0">
              <KeyRound className="w-4 h-4" aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900">
                API Quota &amp; Key Management
              </h2>
              <p className="text-xs text-slate-600 mt-0.5">
                Optional multi-key auto-rotation for high-volume counseling offices. Configured keys
                are tried first and rotate automatically on <span className="font-mono-tabular">429</span>{' '}
                before falling back to the server&rsquo;s built-in environment key.
              </p>
            </div>
          </div>

          <span
            data-testid="backup-key-count-badge"
            className={`inline-flex items-center px-2.5 py-1 rounded-md border text-xs font-semibold font-mono-tabular ${
              parsedBackupKeys.length > 0
                ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                : 'border-slate-200 bg-slate-50 text-slate-600'
            }`}
          >
            {parsedBackupKeys.length > 0
              ? `${parsedBackupKeys.length} Custom ${
                  parsedBackupKeys.length === 1 ? 'Key' : 'Keys'
                } Active`
              : 'Using Default Server Key'}
          </span>
        </div>

        <form onSubmit={handleSaveBackupKeys} className="space-y-4">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="backup-gemini-keys-input"
                className="block text-sm font-semibold text-slate-800"
              >
                Custom / Backup Gemini API Keys (Optional — comma-separated for auto-rotation)
              </label>
              <button
                type="button"
                onClick={() => setShowKeys((v) => !v)}
                className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900"
              >
                {showKeys ? (
                  <>
                    <EyeOff className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Hide</span>
                  </>
                ) : (
                  <>
                    <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Show</span>
                  </>
                )}
              </button>
            </div>

            {showKeys ? (
              <textarea
                id="backup-gemini-keys-input"
                rows={2}
                placeholder="AIzaSy...key1, AIzaSy...key2 (leave blank to use default server key)"
                value={backupKeysInput}
                onChange={(e) => setBackupKeysInput(e.target.value)}
                autoComplete="off"
                spellCheck={false}
                className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-xs sm:text-sm font-mono-tabular text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            ) : (
              <input
                id="backup-gemini-keys-input"
                type="password"
                placeholder="AIzaSy...key1, AIzaSy...key2 (leave blank to use default server key)"
                value={backupKeysInput}
                onChange={(e) => setBackupKeysInput(e.target.value)}
                autoComplete="off"
                className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-xs sm:text-sm font-mono-tabular text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            )}

            <p className="text-xs text-slate-500">
              Saved locally in your browser (<span className="font-mono-tabular">localStorage</span>)
              and forwarded securely to the Zynome Scholar backend proxy only for Gemini API
              rotation. Leave blank to use the default configured server key.
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={handleClearBackupKeys}
              disabled={!backupKeysInput.trim()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 text-xs sm:text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Clear Custom Keys</span>
            </button>

            <button
              type="submit"
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-slate-900 text-white text-xs sm:text-sm font-medium hover:bg-slate-800 transition-colors"
            >
              {keysSavedNotice ? (
                <>
                  <Check className="w-4 h-4 text-emerald-400" aria-hidden="true" />
                  <span>API Key Settings Saved</span>
                </>
              ) : (
                <>
                  <Save className="w-4 h-4" aria-hidden="true" />
                  <span>Save API Keys</span>
                </>
              )}
            </button>
          </div>
        </form>

        {/* Permanent University Criteria Cache Status */}
        <div className="rounded-lg border border-slate-200 bg-slate-50/70 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <Database className="w-4 h-4 text-teal-700 shrink-0 mt-0.5" aria-hidden="true" />
            <div className="text-xs">
              <div className="font-semibold text-slate-900">
                Permanent University Criteria Cache ({cachedCount}{' '}
                {cachedCount === 1 ? 'Program' : 'Programs'} Stored)
              </div>
              <div className="text-slate-600">
                Cached programs match future students locally in 0ms using zero Gemini API quota.
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={handleClearCriteriaCache}
            disabled={cachedCount === 0}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
          >
            {cacheClearedNotice ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
                <span>Cache Cleared</span>
              </>
            ) : (
              <>
                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Clear Program Cache</span>
              </>
            )}
          </button>
        </div>
      </section>
    </div>
  );
};

