export type ServiceType = 'course-by-course' | 'gpa' | 'ects';

export type CredentialLevel =
  | 'secondary'
  | 'bachelor-3'
  | 'bachelor-4'
  | 'master'
  | 'phd';

export interface CourseItem {
  id: string;
  courseCode: string;
  courseTitle: string;
  originalTitle?: string;
  term?: string;
  classificationSystem: 'CIP' | 'SCED';
  classificationCode: string;
  subjectArea: string;
  isCoreSubject?: boolean;
  isRepeatedAttempt?: boolean;
  isSuperseded?: boolean;
  supersededReason?: string;
  originalCredits: number;
  convertedCredits: number;
  originalGrade: string;
  marksObtained?: number | null;
  maxMarks?: number | null;
  gradePoints4Scale: number;
  convertedLocalGrade: string;
}

export interface OfficialReportedSummary {
  reportedCgpa?: number | null;
  reportedMaxGpa?: number | null;
  reportedAggregatePercentage?: number | null;
  reportedMinPassingPercentage?: number | null;
}

export interface SubjectAreaSummary {
  subjectArea: string;
  classificationSystem: 'CIP' | 'SCED';
  courseCount: number;
  totalOriginalCredits: number;
  totalConvertedCredits: number;
  subjectGpa4Scale: number;
  subjectLocalGrade: string;
}

export interface GroundingSource {
  title: string;
  url: string;
}

export interface QualificationFramework {
  eqfLevel: string;
  localDegreeTitle: string;
  nqfMapping: string;
  eheaCompliance: 'Compliant' | 'Partial' | 'Review Required';
  equivalencyStatement: string;
}

export interface GradingScaleSummary {
  sourceScaleName: string;
  sourceMaxGrade: number;
  sourceMinPassingGrade: number;
  targetScaleName: string;
  conversionFormulaUsed: string;
}

export interface EvaluationMetrics {
  unweightedGpa: number;
  weightedGpa: number;
  reconciledCgpa: number;
  coreMajorGpa: number;
  aggregateMarksPercentage: number | null;
  convertedLocalGradeLabel: string;
  germanCgpaBasedGrade: number | null;
  germanMarksBasedGrade: number | null;
  germanDualGradeSummary: string;
  totalOriginalCredits: number;
  totalUniqueCredits: number;
  supersededCourseCount: number;
  supersededOriginalCredits: number;
  totalConvertedCredits: number;
  benchmarkCredits: number;
  creditUnitLabel: 'ECTS' | 'US Semester Credits';
  creditConversionRatio: number;
  eheaBenchmarkStatus: string;
}

export type EligibilityStatus = 'ELIGIBLE' | 'BORDERLINE' | 'DEFICIT';

export type AdmissionType = 'auto' | 'nc-free' | 'nc-restricted';

export type DetectionSource =
  | 'Extracted from URL/Criteria'
  | 'Extracted from Criteria'
  | 'AI-Estimated (Verify on Portal)'
  | 'Offline Academic Estimate'
  | 'Manual';

export type ShortlistMatchOrigin = 'api' | 'cache' | 'offline-estimate';

export type ShortlistVerdictTier = 'SAFE' | 'BORDERLINE' | 'HIGH_RISK' | 'PENDING';

export interface CompactTranscriptCourse {
  code: string;
  title: string;
  ects: number;
  group: string;
}

export interface EligibilityRequirement {
  id: string;
  subjectName: string;
  requiredEcts: number;
  keywords: string[];
  matchedCourseIds: string[];
}

export interface CachedUniversityCriteria {
  universityName: string;
  programTitle: string;
  programUrl?: string;
  targetCountry: string;
  admissionType: AdmissionType;
  admissionTypeSource?: DetectionSource;
  minGradeCutoff: string;
  cutoffSource?: DetectionSource;
  languageRequirement?: string;
  moiMentioned?: boolean;
  intakeLabel?: string;
  applicationOpens?: string;
  applicationDeadline?: string;
  submissionPortal?: string;
  tuitionSummary?: string;
  requirements: Array<{
    subjectName: string;
    requiredEcts: number;
    keywords: string[];
  }>;
  cachedAt: string;
}

export interface UniversityShortlistItem {
  id: string;
  universityName: string;
  programTitle: string;
  programUrl?: string;
  targetCountry: string;
  admissionType: AdmissionType;
  admissionTypeSource?: DetectionSource;
  minGradeCutoff: string;
  cutoffSource?: DetectionSource;
  languageRequirement?: string;
  moiMentioned?: boolean;
  intakeLabel?: string;
  applicationOpens?: string;
  applicationDeadline?: string;
  submissionPortal?: string;
  tuitionSummary?: string;
  matchOrigin?: ShortlistMatchOrigin;
  cachedAt?: string;
  rawCriteriaText: string;
  requirements: EligibilityRequirement[];
}

export interface EligibilityAuditState {
  targetProgramName: string;
  rawCriteriaText: string;
  includeInPdf: boolean;
  showMatchedCoursesInPrint?: boolean;
  requirements: EligibilityRequirement[];
  shortlist?: UniversityShortlistItem[];
}

export interface EvaluationReport {
  id: string;
  createdAt: string;
  serviceType: ServiceType;
  targetCountry: string;
  credentialLevel: CredentialLevel;
  durationYears: number;
  studentName: string;
  studentId?: string;
  institutionName: string;
  institutionCountry: string;
  institutionStatus: 'Recognized' | 'Conditionally Recognized' | 'Unverified';
  recognitionDetails: string;
  conferralDate: string;
  programTitle: string;
  officialReportedSummary?: OfficialReportedSummary;
  hasManualEdits?: boolean;
  qualificationFramework: QualificationFramework;
  gradingScaleSummary: GradingScaleSummary;
  metrics: EvaluationMetrics;
  courses: CourseItem[];
  subjectBreakdown: SubjectAreaSummary[];
  groundingSources: GroundingSource[];
  evaluatorNotes: string;
  eligibilityAudit?: EligibilityAuditState;
}

export interface EvaluationWizardConfig {
  serviceType: ServiceType;
  targetCountry: string;
  credentialLevel: CredentialLevel;
  durationYears: number;
}

export interface ProfileSettings {
  organizationName: string;
  counselorName: string;
  counselorTitle: string;
  customFooterText: string;
  logoMonogram: string;
}

export type ActiveRoute =
  | 'home'
  | 'wizard'
  | 'report'
  | 'letter-studio'
  | 'course-finder'
  | 'my-evaluations'
  | 'profile';
