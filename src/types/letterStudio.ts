export type LetterFormat = 'motivation-letter' | 'sop' | 'cover-letter';

export type LetterUniversityTier = 'SAFE' | 'BORDERLINE' | 'HIGH_RISK';

export type LetterRefinementAction =
  | 're-humanize'
  | 'emphasize-experience'
  | 'more-research'
  | 'shorten-one-page';

export interface LetterFormatOption {
  id: LetterFormat;
  title: string;
  styleLabel: string;
  wordRangeLabel: string;
  minWords: number;
  maxWords: number;
  description: string;
}

export const LETTER_FORMAT_OPTIONS: LetterFormatOption[] = [
  {
    id: 'motivation-letter',
    title: 'Motivation Letter',
    styleLabel: 'European / German Academic Style',
    wordRangeLabel: '650–850 words',
    minWords: 650,
    maxWords: 850,
    description:
      'Direct, academic evidence-first letter tailored for Uni-Assist, German TU9, and European M.Sc. admissions committees.',
  },
  {
    id: 'sop',
    title: 'Statement of Purpose (SOP)',
    styleLabel: 'Research & Career Trajectory Style',
    wordRangeLabel: '850–1,000 words',
    minWords: 850,
    maxWords: 1000,
    description:
      'In-depth academic trajectory connecting coursework, thesis research, technical projects, and long-term specialization.',
  },
  {
    id: 'cover-letter',
    title: 'Application Cover Letter',
    styleLabel: 'Concise Executive Summary',
    wordRangeLabel: '350–450 words',
    minWords: 350,
    maxWords: 450,
    description:
      'Focused 1-page executive cover letter highlighting verified ECTS equivalence, local grade standing, and key deliverables.',
  },
];

export interface ExtractedSubjectStrength {
  subjectArea: string;
  ects: number;
  localGrade: string;
}

export interface ExtractedCourseEvidence {
  code: string;
  title: string;
  ects: number;
  grade: string;
  subjectArea: string;
}

export interface ExtractedWorkExperience {
  role: string;
  company: string;
  period: string;
  highlights: string[];
}

export interface ExtractedApplicantProfile {
  fullName: string;
  email: string;
  phone: string;
  location: string;
  degreeTitle: string;
  universityName: string;
  institutionCountry: string;
  cgpa: string;
  localConvertedGrade: string;
  totalEcts: number;
  subjectStrengths: ExtractedSubjectStrength[];
  keyCourses: ExtractedCourseEvidence[];
  fypOrThesisTitle: string;
  workExperiences: ExtractedWorkExperience[];
  certifications: string[];
  technicalTools: string[];
  awards: string[];
}

export interface ExtractedRequiredModule {
  subjectName: string;
  requiredEcts: number;
  earnedEcts: number;
  status: 'ELIGIBLE' | 'BORDERLINE' | 'DEFICIT';
}

export interface ExtractedTargetUniversity {
  id: string;
  rank: number;
  universityName: string;
  programTitle: string;
  country: string;
  tier: LetterUniversityTier;
  readinessScore: number;
  riskFlags: string[];
  requiredModules: ExtractedRequiredModule[];
  localGradeComparison: string;
  languageRequirement: string;
  deadlineSummary: string;
}

export interface ExtractedLetterDossier {
  sourceLabel: string;
  applicant: ExtractedApplicantProfile;
  universities: ExtractedTargetUniversity[];
  evidenceReceipts: string[];
}

export interface ApplicantContactHeader {
  fullName: string;
  email: string;
  phone: string;
  location: string;
  dateLabel: string;
}

export interface GeneratedUniversityLetter {
  universityId: string;
  rank: number;
  universityName: string;
  programTitle: string;
  country: string;
  tier: LetterUniversityTier;
  readinessScore: number;
  format: LetterFormat;
  narrativeAngle: string;
  strategyApplied: string;
  subjectLine: string;
  addresseeBlock: string;
  salutation: string;
  body: string;
  signOff: string;
  contactHeader: ApplicantContactHeader;
  citedReceipts: string[];
  modelUsed?: string;
}

export interface StudioUploadedFile {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  dataBase64: string;
}
