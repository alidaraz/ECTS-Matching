import {
  enforceUniqueCourseAssignments,
  matchCoursesToRequirements,
} from './eligibilityAudit';
import type {
  CachedUniversityCriteria,
  CourseItem,
  EligibilityRequirement,
  UniversityShortlistItem,
} from '../types/evaluation';

export const UNI_CRITERIA_CACHE_KEY = 'zynome_uni_criteria_cache_v1';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

type CriteriaCacheStore = Record<string, CachedUniversityCriteria>;

function getDefaultStorage(): StorageLike | null {
  if (typeof window !== 'undefined' && window.localStorage) {
    return window.localStorage;
  }
  return null;
}

/**
 * Normalizes a university program URL into a stable cache key
 * (strips www., hash fragments, trailing slashes, and UTM tracking params).
 */
export function normalizeUrlCacheKey(rawUrl?: string): string | null {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    const pathname = parsed.pathname.replace(/\/+$/, '').toLowerCase();
    const keptParams: string[] = [];
    parsed.searchParams.forEach((val, key) => {
      const lk = key.toLowerCase();
      if (!lk.startsWith('utm_') && lk !== 'fbclid' && lk !== 'gclid' && lk !== 'ref') {
        keptParams.push(`${lk}=${val.trim().toLowerCase()}`);
      }
    });
    keptParams.sort();
    const query = keptParams.length > 0 ? `?${keptParams.join('&')}` : '';
    return `url:${host}${pathname}${query}`;
  } catch {
    return null;
  }
}

/**
 * Normalizes universityName + programTitle + targetCountry into a stable fallback cache key.
 */
export function normalizeProgramCacheKey(
  universityName?: string,
  programTitle?: string,
  targetCountry?: string,
): string | null {
  const clean = (s?: string) =>
    (s || '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();

  const uni = clean(universityName);
  const prog = clean(programTitle);
  const country = clean(targetCountry) || 'germany';

  if (!uni && !prog) return null;
  if (!uni || !prog) {
    // Require at least a concrete university or specific program title >= 5 chars
    const solo = uni || prog;
    if (solo.length < 5) return null;
    return `prog:${solo}|${country}`;
  }
  return `prog:${uni}|${prog}|${country}`;
}

function readCacheStore(storage?: StorageLike | null): CriteriaCacheStore {
  const target = storage ?? getDefaultStorage();
  if (!target) return {};
  try {
    const raw = target.getItem(UNI_CRITERIA_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {};
    }
    return parsed as CriteriaCacheStore;
  } catch {
    return {};
  }
}

function writeCacheStore(store: CriteriaCacheStore, storage?: StorageLike | null): void {
  const target = storage ?? getDefaultStorage();
  if (!target) return;
  try {
    target.setItem(UNI_CRITERIA_CACHE_KEY, JSON.stringify(store));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export function lookupCachedUniversityCriteria(
  params: {
    programUrl?: string;
    universityName?: string;
    programTitle?: string;
    targetCountry?: string;
  },
  storage?: StorageLike | null,
): CachedUniversityCriteria | null {
  const store = readCacheStore(storage);
  const urlKey = normalizeUrlCacheKey(params.programUrl);
  if (urlKey && store[urlKey]) {
    return store[urlKey];
  }
  const progKey = normalizeProgramCacheKey(
    params.universityName,
    params.programTitle,
    params.targetCountry,
  );
  if (progKey && store[progKey]) {
    return store[progKey];
  }
  return null;
}

export function saveUniversityCriteriaToCache(
  entry: Omit<CachedUniversityCriteria, 'cachedAt'> & { cachedAt?: string },
  storage?: StorageLike | null,
): void {
  const urlKey = normalizeUrlCacheKey(entry.programUrl);
  const progKey = normalizeProgramCacheKey(
    entry.universityName,
    entry.programTitle,
    entry.targetCountry,
  );
  if (!urlKey && !progKey) return;

  const cleanRequirements = Array.isArray(entry.requirements)
    ? entry.requirements
        .filter((r) => r && String(r.subjectName || '').trim().length > 0)
        .map((r) => ({
          subjectName: String(r.subjectName).trim(),
          requiredEcts: Math.max(0, Number(r.requiredEcts) || 0),
          keywords: Array.isArray(r.keywords)
            ? r.keywords.map((k) => String(k).trim()).filter(Boolean)
            : [],
        }))
    : [];

  if (cleanRequirements.length === 0) return;

  const payload: CachedUniversityCriteria = {
    universityName: String(entry.universityName || '').trim(),
    programTitle: String(entry.programTitle || '').trim(),
    programUrl: entry.programUrl?.trim() || '',
    targetCountry: String(entry.targetCountry || 'Germany').trim(),
    admissionType: entry.admissionType || 'auto',
    admissionTypeSource: entry.admissionTypeSource,
    minGradeCutoff: String(entry.minGradeCutoff || '').trim(),
    cutoffSource: entry.cutoffSource,
    languageRequirement: entry.languageRequirement?.trim() || '',
    moiMentioned: Boolean(entry.moiMentioned),
    intakeLabel: entry.intakeLabel?.trim() || '',
    applicationOpens: entry.applicationOpens?.trim() || '',
    applicationDeadline: entry.applicationDeadline?.trim() || '',
    submissionPortal: entry.submissionPortal?.trim() || '',
    tuitionSummary: entry.tuitionSummary?.trim() || '',
    requirements: cleanRequirements,
    cachedAt: entry.cachedAt || new Date().toISOString(),
  };

  const store = readCacheStore(storage);
  if (urlKey) store[urlKey] = payload;
  if (progKey) store[progKey] = payload;
  writeCacheStore(store, storage);
}

/**
 * Matches a cached university's student-agnostic requirements against the current student's
 * deduplicated passed courses locally in 0ms (zero API calls).
 */
export function applyCachedCriteriaToStudent(
  cached: CachedUniversityCriteria,
  courses: CourseItem[],
  existingItem?: Partial<UniversityShortlistItem>,
): Partial<UniversityShortlistItem> {
  const ts = Date.now();
  const baseReqs: EligibilityRequirement[] = cached.requirements.map((r, idx) => ({
    id: `req-cache-${ts}-${idx + 1}`,
    subjectName: r.subjectName,
    requiredEcts: r.requiredEcts,
    keywords: [...r.keywords],
    matchedCourseIds: [],
  }));

  const matched = enforceUniqueCourseAssignments(
    courses,
    matchCoursesToRequirements(courses, baseReqs),
  );

  const patch: Partial<UniversityShortlistItem> = {
    requirements: matched,
    matchOrigin: 'cache',
    cachedAt: cached.cachedAt,
  };

  if (!existingItem?.universityName?.trim() && cached.universityName) {
    patch.universityName = cached.universityName;
  }
  if (!existingItem?.programTitle?.trim() && cached.programTitle) {
    patch.programTitle = cached.programTitle;
  }
  if (cached.targetCountry) {
    patch.targetCountry = cached.targetCountry;
  }
  if (cached.languageRequirement) {
    patch.languageRequirement = cached.languageRequirement;
  }
  if (typeof cached.moiMentioned === 'boolean') {
    patch.moiMentioned = cached.moiMentioned;
  }
  if (cached.intakeLabel) {
    patch.intakeLabel = cached.intakeLabel;
  }
  if (cached.applicationOpens) {
    patch.applicationOpens = cached.applicationOpens;
  }
  if (cached.applicationDeadline) {
    patch.applicationDeadline = cached.applicationDeadline;
  }
  if (cached.submissionPortal) {
    patch.submissionPortal = cached.submissionPortal;
  }
  if (cached.tuitionSummary) {
    patch.tuitionSummary = cached.tuitionSummary;
  }
  if (
    (!existingItem?.admissionType ||
      existingItem.admissionType === 'auto' ||
      existingItem.admissionTypeSource !== 'Manual') &&
    (cached.admissionType === 'nc-free' || cached.admissionType === 'nc-restricted')
  ) {
    patch.admissionType = cached.admissionType;
    patch.admissionTypeSource = cached.admissionTypeSource || 'Extracted from URL/Criteria';
  }
  if (
    (!existingItem?.minGradeCutoff?.trim() || existingItem.cutoffSource !== 'Manual') &&
    cached.minGradeCutoff
  ) {
    patch.minGradeCutoff = cached.minGradeCutoff;
    patch.cutoffSource = cached.cutoffSource || 'Extracted from URL/Criteria';
  }

  return patch;
}

export function getCachedCriteriaCount(storage?: StorageLike | null): number {
  const store = readCacheStore(storage);
  const uniquePrograms = new Set<string>();
  Object.values(store).forEach((entry) => {
    const sig = `${(entry.universityName || '').toLowerCase()}|${(
      entry.programTitle || ''
    ).toLowerCase()}|${(entry.programUrl || '').toLowerCase()}`;
    uniquePrograms.add(sig);
  });
  return uniquePrograms.size;
}

export function clearUniversityCriteriaCache(storage?: StorageLike | null): void {
  const target = storage ?? getDefaultStorage();
  if (!target) return;
  try {
    target.removeItem(UNI_CRITERIA_CACHE_KEY);
  } catch {
    // Ignore
  }
}
