import type { CourseItem, EvaluationReport } from './evaluation';

export type StudyLevelFilter = 'auto' | 'bachelor-foundation' | 'master';

export type EnglishRequirementFilter = 'ielts-available' | 'moi-only';

export type InstitutionBudgetFilter =
  | 'all'
  | 'public-low-tuition'
  | 'private-fast-track';

export type IntakeDocumentMode = 'transcript-only' | 'cv-only' | 'combined';

export const DEFAULT_TARGET_COUNTRIES: string[] = [
  'Germany',
  'United Kingdom',
  'Italy',
  'Australia',
  'Malaysia',
  'Dubai (UAE)',
  'Sweden',
  'Netherlands',
  'Austria',
  'Finland',
  'Hungary',
  'Cyprus',
  'Turkey',
  'USA',
  'Saudi Arabia',
];

export interface CompressedPdfPage {
  mimeType: 'image/jpeg';
  dataBase64: string;
}

export interface CourseFinderUploadedFile {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  dataBase64: string;
  extractedText?: string;
  compressedPages?: CompressedPdfPage[];
  optimizationMode?: 'original' | 'extracted-text' | 'compressed-jpeg';
  optimizedSizeBytes?: number;
}

export interface CompactApplicantProfile {
  studentName: string;
  degreeTitle: string;
  university: string;
  cgpaOrPercentage: string;
  gradingScale: string;
  graduationYear: string;
  studyGapYears: string;
  degreeCompletionStatus?: string;
  topSubjectsWithCredits: string[];
  workExperienceRoles: string[];
  technicalSkills: string[];
  recommendedLevel: string;
  estimatedGermanGrade?: string;
  totalEctsEstimate?: number;
  intakeMode: IntakeDocumentMode;
}

export interface CourseFinderFilters {
  targetCountries: string[];
  studyLevel: StudyLevelFilter;
  englishRequirement: EnglishRequirementFilter;
  institutionType: InstitutionBudgetFilter;
}

export interface CourseFinderDetectedProfile {
  studentName: string;
  degreeAndMarks: string;
  graduationYear: string;
  studyGapSummary: string;
  degreeCompletionStatus?: string;
  keyStrengths: string[];
  workExperienceSummary: string;
  recommendedLevel: string;
  intakeMode: IntakeDocumentMode;
  estimatedGermanGrade?: string;
  totalEctsEstimate?: number;
}

export interface CourseFinderUniversityOption {
  id: string;
  universityName: string;
  programTitle?: string;
  country: string;
  institutionType: 'Public' | 'Private';
  englishOrMoi?: string;
  cutoffAndTuition?: string;
  intake?: string;
  universityMatchScore?: number;
  englishAndCutoff: string;
  moiAccepted: boolean;
  tuitionAndIntakes: string;
  minGradeCutoff: string;
  admissionType: 'auto' | 'nc-free' | 'nc-restricted';
}

export interface CourseFinderProgramRecommendation {
  id: string;
  rank: number;
  programTitle: string;
  matchPercent: number;
  degreeLevel: string;
  whyYouQualify: string[];
  studyGapOrMoiNote?: string;
  universities: CourseFinderUniversityOption[];
}

export interface CourseFinderResult {
  generatedAt: string;
  fromCache?: boolean;
  modelUsed?: string;
  filtersApplied: CourseFinderFilters;
  detectedProfile: CourseFinderDetectedProfile;
  compactProfile?: CompactApplicantProfile;
  recommendations: CourseFinderProgramRecommendation[];
  sourceEvaluationId?: string;
  parsedCourses?: CourseItem[];
}

export interface ShortlistHandoffPayload {
  universityName: string;
  programTitle: string;
  country: string;
  minGradeCutoff: string;
  admissionType: 'auto' | 'nc-free' | 'nc-restricted';
  languageRequirement: string;
  moiMentioned: boolean;
  tuitionSummary: string;
  sourceEvaluationId?: string;
  detectedProfile: CourseFinderDetectedProfile;
  parsedCourses?: CourseItem[];
  sourceReport?: EvaluationReport | null;
}

export interface QueuedShortlistUniversity {
  key: string;
  universityName: string;
  programTitle: string;
  country: string;
  minGradeCutoff: string;
  admissionType: 'auto' | 'nc-free' | 'nc-restricted';
  languageRequirement: string;
  moiMentioned: boolean;
  tuitionSummary: string;
  matchPercent: number;
}

export type BatchHandoffMode =
  | 'transcript-ready'
  | 'raw-transcript-file'
  | 'cv-only-queue';

export interface BatchShortlistHandoffPayload {
  mode: BatchHandoffMode;
  universities: QueuedShortlistUniversity[];
  detectedProfile: CourseFinderDetectedProfile;
  sourceEvaluationId?: string;
  sourceReport?: EvaluationReport | null;
  parsedCourses?: CourseItem[];
  uploadedTranscriptFile?: CourseFinderUploadedFile | null;
  uploadedTranscriptFiles?: CourseFinderUploadedFile[];
}

