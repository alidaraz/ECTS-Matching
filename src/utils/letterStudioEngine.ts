import { buildShortlistComparisonMatrix, formatLanguageSummary, formatTimelineSummary } from './shortlistEngine';
import type { EvaluationReport } from '../types/evaluation';
import type {
  ExtractedLetterDossier,
  ExtractedTargetUniversity,
  GeneratedUniversityLetter,
  LetterFormat,
  LetterUniversityTier,
} from '../types/letterStudio';

/**
 * Hard blacklist of robotic / AI cliché words and phrases forbidden in generated letters.
 */
export const AI_BUZZWORD_BLACKLIST: string[] = [
  'delve',
  'tapestry',
  'testament',
  'beacon',
  'ever-evolving',
  'cutting-edge',
  'realm',
  'foster',
  'paramount',
  'unwavering passion',
  'since childhood',
  'furthermore',
  'moreover',
  'in conclusion',
  'it is worth noting',
];

function escapeRegExp(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export interface AiClicheScanResult {
  count: number;
  matches: string[];
}

/**
 * Client-side regex scanner checking letter text against the blacklisted AI buzzwords.
 */
export function scanForAiCliches(text: string): AiClicheScanResult {
  if (!text || !text.trim()) {
    return { count: 0, matches: [] };
  }

  const found: string[] = [];
  for (const phrase of AI_BUZZWORD_BLACKLIST) {
    const pattern = new RegExp(`\\b${escapeRegExp(phrase)}\\b`, 'gi');
    const hits = text.match(pattern);
    if (hits && hits.length > 0) {
      for (let i = 0; i < hits.length; i += 1) {
        found.push(phrase);
      }
    }
  }

  return {
    count: found.length,
    matches: Array.from(new Set(found)),
  };
}

export function countWords(text: string): number {
  const cleaned = text.trim();
  if (!cleaned) return 0;
  return cleaned.split(/\s+/).filter(Boolean).length;
}

/**
 * Collects unique verifiable receipt tokens (course codes, companies, projects, certifications, tools)
 * from the extracted dossier so we can audit live receipt citations in any edited letter.
 */
export function collectDossierReceipts(dossier: ExtractedLetterDossier): string[] {
  const raw: string[] = [...(dossier.evidenceReceipts || [])];

  for (const course of dossier.applicant.keyCourses || []) {
    if (course.code && course.code.trim().length >= 3) {
      raw.push(course.code.trim());
    }
  }
  for (const exp of dossier.applicant.workExperiences || []) {
    if (exp.company && exp.company.trim().length >= 2) {
      raw.push(exp.company.trim());
    }
    if (exp.role && exp.role.trim().length >= 4) {
      raw.push(exp.role.trim());
    }
  }
  if (dossier.applicant.fypOrThesisTitle && dossier.applicant.fypOrThesisTitle.trim().length >= 5) {
    raw.push(dossier.applicant.fypOrThesisTitle.trim());
  }
  for (const cert of dossier.applicant.certifications || []) {
    if (cert && cert.trim().length >= 3) raw.push(cert.trim());
  }
  for (const tool of dossier.applicant.technicalTools || []) {
    if (tool && tool.trim().length >= 2) raw.push(tool.trim());
  }
  for (const award of dossier.applicant.awards || []) {
    if (award && award.trim().length >= 4) raw.push(award.trim());
  }

  const seen = new Set<string>();
  const unique: string[] = [];
  for (const item of raw) {
    const trimmed = item.trim();
    const key = trimmed.toLowerCase();
    if (trimmed && !seen.has(key)) {
      seen.add(key);
      unique.push(trimmed);
    }
  }
  return unique;
}

export interface ReceiptAuditResult {
  count: number;
  matchedReceipts: string[];
}

export function auditVerifiedReceiptsCited(
  letterText: string,
  dossier: ExtractedLetterDossier,
  modelCitedReceipts: string[] = [],
): ReceiptAuditResult {
  const haystack = letterText.toLowerCase();
  const candidates = Array.from(
    new Set([
      ...collectDossierReceipts(dossier),
      ...modelCitedReceipts.map((r) => r.trim()).filter((r) => r.length >= 2),
    ]),
  );

  const matched: string[] = [];
  const seenLower = new Set<string>();

  for (const token of candidates) {
    const lower = token.toLowerCase();
    if (seenLower.has(lower)) continue;
    // Direct substring match for multi-word names/codes, word-boundary for short acronyms
    const isShort = lower.length <= 3;
    const isHit = isShort
      ? new RegExp(`\\b${escapeRegExp(lower)}\\b`, 'i').test(letterText)
      : haystack.includes(lower);
    if (isHit) {
      seenLower.add(lower);
      matched.push(token);
    }
  }

  return {
    count: matched.length,
    matchedReceipts: matched,
  };
}

/**
 * Selects Safe (90%+) and Borderline (65%-89%) universities by default;
 * excludes High Risk (<65%) unless includeHighRisk is explicitly enabled.
 */
export function getDefaultSelectedUniversityIds(
  universities: ExtractedTargetUniversity[],
  includeHighRisk = false,
): string[] {
  return universities
    .filter((u) => includeHighRisk || u.tier !== 'HIGH_RISK')
    .map((u) => u.id);
}

export function getTierBadgeCopy(tier: LetterUniversityTier): {
  shortLabel: string;
  strategyTitle: string;
  toneClass: string;
} {
  if (tier === 'SAFE') {
    return {
      shortLabel: 'SAFE · GREEN STRATEGY',
      strategyTitle: 'Academic Alignment Mode (90%+)',
      toneClass: 'border-emerald-300 bg-emerald-50 text-emerald-900',
    };
  }
  if (tier === 'BORDERLINE') {
    return {
      shortLabel: 'BORDERLINE · CHANCE-BOOST STRATEGY',
      strategyTitle: 'Chance-Maximizing Defense Mode (65%–89%)',
      toneClass: 'border-slate-300 bg-slate-100 text-slate-800',
    };
  }
  return {
    shortLabel: 'HIGH RISK · BRIDGE DEFENSE',
    strategyTitle: 'Deficit & Bridge Defense Mode (<65%)',
    toneClass: 'border-red-300 bg-red-50 text-red-900',
  };
}

/**
 * Converts any saved Zynome Scholar EvaluationReport from My Evaluations directly into
 * an ExtractedLetterDossier with 1 click (no extra API parsing required for the Master PDF).
 */
export function buildDossierFromSavedEvaluation(
  report: EvaluationReport,
): ExtractedLetterDossier {
  const matrix = buildShortlistComparisonMatrix(report);
  const activeCourses = report.courses.filter((c) => !c.isSuperseded);

  const thesisCourse = activeCourses.find((c) =>
    /thesis|capstone|final year project|fyp|dissertation/i.test(c.courseTitle),
  );

  const universities: ExtractedTargetUniversity[] = matrix.rows.map((row) => {
    const tier: LetterUniversityTier =
      row.verdictTier === 'SAFE'
        ? 'SAFE'
        : row.verdictTier === 'BORDERLINE'
        ? 'BORDERLINE'
        : 'HIGH_RISK';

    return {
      id: row.item.id,
      rank: row.rank,
      universityName: row.item.universityName.trim() || 'Target University',
      programTitle: row.item.programTitle.trim() || 'Target Graduate Program',
      country: row.countryProfile.countryName,
      tier,
      readinessScore: row.readinessScore ?? 75,
      riskFlags: row.riskFlags,
      requiredModules: row.scorecard.rows.map((mod) => ({
        subjectName: mod.requirement.subjectName,
        requiredEcts: mod.requirement.requiredEcts,
        earnedEcts: mod.earnedEcts,
        status: mod.status,
      })),
      localGradeComparison: row.cutoffResult.comparisonDisplay,
      languageRequirement: formatLanguageSummary(row.item),
      deadlineSummary: formatTimelineSummary(row.item),
    };
  });

  // If the saved evaluation has no shortlisted universities yet, seed a clean editable default target
  if (universities.length === 0) {
    const topSubject = report.subjectBreakdown[0]?.subjectArea || report.programTitle;
    universities.push({
      id: `target-default-${report.id}`,
      rank: 1,
      universityName: `Target Public University (${report.targetCountry})`,
      programTitle: `M.Sc. ${topSubject}`,
      country: report.targetCountry,
      tier: 'SAFE',
      readinessScore: 92,
      riskFlags: [],
      requiredModules: report.subjectBreakdown.slice(0, 2).map((grp) => ({
        subjectName: grp.subjectArea,
        requiredEcts: Math.min(60, Math.round(grp.totalConvertedCredits * 0.7)),
        earnedEcts: grp.totalConvertedCredits,
        status: 'ELIGIBLE' as const,
      })),
      localGradeComparison: report.metrics.convertedLocalGradeLabel,
      languageRequirement: 'IELTS 6.5 / CEFR B2',
      deadlineSummary: 'Check Official Portal',
    });
  }

  const keyCourses = activeCourses.slice(0, 24).map((c) => ({
    code: c.courseCode,
    title: c.courseTitle,
    ects: Number(c.convertedCredits.toFixed(2)),
    grade: c.originalGrade,
    subjectArea: c.subjectArea,
  }));

  const evidenceReceipts: string[] = [
    ...keyCourses.map((c) => c.code).filter(Boolean),
    report.institutionName,
    ...(thesisCourse ? [thesisCourse.courseTitle] : []),
  ];

  return {
    sourceLabel: `Saved Evaluation ${report.id} (${report.studentName})`,
    applicant: {
      fullName: report.studentName,
      email: '',
      phone: '',
      location: report.institutionCountry,
      degreeTitle: report.programTitle,
      universityName: report.institutionName,
      institutionCountry: report.institutionCountry,
      cgpa: `${report.metrics.weightedGpa.toFixed(2)} / 4.00`,
      localConvertedGrade: report.metrics.convertedLocalGradeLabel,
      totalEcts: Number(report.metrics.totalConvertedCredits.toFixed(1)),
      subjectStrengths: report.subjectBreakdown.map((g) => ({
        subjectArea: g.subjectArea,
        ects: Number(g.totalConvertedCredits.toFixed(1)),
        localGrade: g.subjectLocalGrade,
      })),
      keyCourses,
      fypOrThesisTitle: thesisCourse?.courseTitle || '',
      workExperiences: [],
      certifications: [],
      technicalTools: [],
      awards: [],
    },
    universities,
    evidenceReceipts,
  };
}

/**
 * Deterministic demo session so reviewers and first-time users can explore the full
 * Multi-University Letter Studio, Audit Bar, and Clean Portal Export immediately.
 */
export function createSampleLetterStudioSession(format: LetterFormat = 'motivation-letter'): {
  dossier: ExtractedLetterDossier;
  letters: GeneratedUniversityLetter[];
} {
  const dossier: ExtractedLetterDossier = {
    sourceLabel: 'Sample Master Evaluation PDF (ZYN-2026-4812 · Amina Tariq Al-Mansoor)',
    applicant: {
      fullName: 'Amina Tariq Al-Mansoor',
      email: 'amina.almansoor@example.edu',
      phone: '+92 300 555 0148',
      location: 'Islamabad, Pakistan',
      degreeTitle: 'B.Sc. Computer Science (4-Year Honours)',
      universityName: 'National University of Sciences and Technology (NUST)',
      institutionCountry: 'Pakistan',
      cgpa: '3.60 / 4.00',
      localConvertedGrade: '1.40 (Sehr Gut)',
      totalEcts: 240.0,
      subjectStrengths: [
        { subjectArea: 'Computer & Information Sciences', ects: 206.3, localGrade: '1.40 (Sehr Gut)' },
        { subjectArea: 'Mathematics & Statistics', ects: 16.9, localGrade: '1.33 (Sehr Gut)' },
        { subjectArea: 'Physical Sciences', ects: 5.6, localGrade: '2.00 (Gut)' },
      ],
      keyCourses: [
        { code: 'CS-114', title: 'Fundamentals of Computer Programming', ects: 7.5, grade: 'A', subjectArea: 'Computer & Information Sciences' },
        { code: 'CS-250', title: 'Data Structures and Algorithms', ects: 7.5, grade: 'A', subjectArea: 'Computer & Information Sciences' },
        { code: 'CS-330', title: 'Operating Systems and Concurrency', ects: 7.5, grade: 'B+', subjectArea: 'Computer & Information Sciences' },
        { code: 'CS-471', title: 'Machine Learning and Neural Architectures', ects: 7.5, grade: 'A', subjectArea: 'Computer & Information Sciences' },
        { code: 'CS-499', title: 'Senior Capstone Thesis in Distributed Systems', ects: 11.25, grade: 'A', subjectArea: 'Computer & Information Sciences' },
        { code: 'MATH-101', title: 'Calculus and Analytical Geometry', ects: 5.63, grade: 'B+', subjectArea: 'Mathematics & Statistics' },
        { code: 'MATH-222', title: 'Linear Algebra and Differential Equations', ects: 5.63, grade: 'A', subjectArea: 'Mathematics & Statistics' },
        { code: 'MATH-361', title: 'Probability and Statistical Inference', ects: 5.62, grade: 'B+', subjectArea: 'Mathematics & Statistics' },
      ],
      fypOrThesisTitle: 'Fault-Tolerant Raft Consensus Under Variable Edge Latency (CS-499)',
      workExperiences: [
        {
          role: 'Junior Distributed Systems Engineer',
          company: 'NordicCloud Labs Islamabad',
          period: 'Jul 2025 – Present',
          highlights: [
            'Reduced telemetry ingestion p99 latency by 38% across Go and Kubernetes microservices.',
            'Built deterministic load-replay harnesses in Python and PostgreSQL for 120k events/sec.',
          ],
        },
        {
          role: 'Machine Learning Intern',
          company: 'CARE Engineering Research Center',
          period: 'Jun 2024 – Sep 2024',
          highlights: [
            'Trained quantized PyTorch vision models for edge diagnostics with 94.2% F1 accuracy.',
          ],
        },
      ],
      certifications: ['AWS Certified Solutions Architect – Associate', 'IELTS Academic 7.5 (CEFR C1)'],
      technicalTools: ['Go', 'Python', 'PyTorch', 'Kubernetes', 'PostgreSQL', 'C++'],
      awards: ['NUST Rector Gold Medal Nominee — Top 5% Graduating Cohort'],
    },
    universities: [
      {
        id: 'demo-tu-berlin',
        rank: 1,
        universityName: 'Technische Universität Berlin',
        programTitle: 'M.Sc. Computer Science',
        country: 'Germany',
        tier: 'SAFE',
        readinessScore: 95,
        riskFlags: [],
        requiredModules: [
          { subjectName: 'Computer Science & Systems', requiredEcts: 60, earnedEcts: 206.3, status: 'ELIGIBLE' },
          { subjectName: 'Mathematics & Formal Foundations', requiredEcts: 15, earnedEcts: 16.9, status: 'ELIGIBLE' },
        ],
        localGradeComparison: 'DE 1.40 / Cutoff 2.50',
        languageRequirement: 'IELTS 6.5 / CEFR B2',
        deadlineSummary: '15 May (Win) · 15 Nov (Sum)',
      },
      {
        id: 'demo-kit',
        rank: 2,
        universityName: 'Karlsruhe Institute of Technology (KIT)',
        programTitle: 'M.Sc. Computer Science',
        country: 'Germany',
        tier: 'BORDERLINE',
        readinessScore: 81,
        riskFlags: ['NC Competitive', 'Borderline ECTS / Syllabus Proof'],
        requiredModules: [
          { subjectName: 'Computer Science Core', requiredEcts: 60, earnedEcts: 206.3, status: 'ELIGIBLE' },
          { subjectName: 'Theoretical & Quantitative Mathematics', requiredEcts: 18, earnedEcts: 16.9, status: 'BORDERLINE' },
        ],
        localGradeComparison: 'DE 1.40 / NC Competitive',
        languageRequirement: 'IELTS 6.5 / CEFR B2',
        deadlineSummary: '15 Jul (Win) · 15 Jan (Sum)',
      },
      {
        id: 'demo-eth',
        rank: 3,
        universityName: 'ETH Zurich',
        programTitle: 'M.Sc. Quantitative Finance',
        country: 'Switzerland',
        tier: 'HIGH_RISK',
        readinessScore: 52,
        riskFlags: ['Subject ECTS Deficit', 'NC Competitive'],
        requiredModules: [
          { subjectName: 'Stochastic Finance & Econometrics', requiredEcts: 45, earnedEcts: 5.6, status: 'DEFICIT' },
        ],
        localGradeComparison: 'CH 5.4 / Top 5% Cutoff',
        languageRequirement: 'IELTS 7.0 / CEFR C1',
        deadlineSummary: '15 Dec (Autumn)',
      },
    ],
    evidenceReceipts: [
      'CS-114',
      'CS-250',
      'CS-330',
      'CS-471',
      'CS-499',
      'MATH-101',
      'MATH-222',
      'MATH-361',
      'NordicCloud Labs Islamabad',
      'CARE Engineering Research Center',
      'Fault-Tolerant Raft Consensus',
      'PyTorch',
      'Kubernetes',
      'Go',
      'AWS Certified Solutions Architect',
    ],
  };

  const today = new Date().toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });

  const baseContact = {
    fullName: dossier.applicant.fullName,
    email: dossier.applicant.email,
    phone: dossier.applicant.phone,
    location: dossier.applicant.location,
    dateLabel: today,
  };

  const letters: GeneratedUniversityLetter[] = [
    {
      universityId: 'demo-tu-berlin',
      rank: 1,
      universityName: 'Technische Universität Berlin',
      programTitle: 'M.Sc. Computer Science',
      country: 'Germany',
      tier: 'SAFE',
      readinessScore: 95,
      format,
      narrativeAngle: 'Technical Project & Systems Thesis Angle',
      strategyApplied:
        'Anchored on 206.3 ECTS CS surplus, 1.40 German grade equivalent, and CS-499 Raft consensus thesis aligned with TU Berlin Distributed Systems tracks.',
      subjectLine:
        'Application for Admission — M.Sc. Computer Science (Winter Semester 2026/27)',
      addresseeBlock:
        'Admissions Committee — M.Sc. Computer Science\nFaculty IV: Electrical Engineering and Computer Science\nTechnische Universität Berlin\nStraße des 17. Juni 135, 10623 Berlin, Germany',
      salutation: 'Dear Members of the Admissions Committee,',
      body: `During the final testing phase of my bachelor thesis, a simulated packet storm dropped three of our five edge nodes within four seconds. Recovering consensus without losing write ordering forced me to rethink how state replication behaves outside textbook assumptions. That experiment, completed for my Senior Capstone Thesis in Distributed Systems (CS-499) at the National University of Sciences and Technology (NUST), directly motivated my application to the M.Sc. Computer Science program at Technische Universität Berlin.

My four-year B.Sc. Computer Science degree represents 240.0 converted ECTS credits with a cumulative GPA of 3.60/4.00 (1.40 on the German Modified Bavarian scale). Computer Science accounts for 206.3 ECTS of my coursework. Across Data Structures and Algorithms (CS-250, grade A), Operating Systems and Concurrency (CS-330, grade B+), and Machine Learning and Neural Architectures (CS-471, grade A), I built a strong foundation in systems architecture and statistical modeling. My quantitative preparation includes 16.9 ECTS across Calculus and Analytical Geometry (MATH-101), Linear Algebra and Differential Equations (MATH-222, grade A), and Probability and Statistical Inference (MATH-361).

Since July 2025, I have worked as a Junior Distributed Systems Engineer at NordicCloud Labs Islamabad. My team maintains high-throughput telemetry services running on Go, Kubernetes, and PostgreSQL. Last quarter, I redesigned our ingestion batching pipeline and wrote a deterministic replay harness in Python capable of reproducing 120,000 events per second; that change cut p99 latency by 38 percent in production. Earlier, during my 2024 Machine Learning Internship at CARE Engineering Research Center, I trained quantized PyTorch vision models for embedded diagnostics that reached 94.2 percent F1 accuracy under strict memory budgets.

Technische Universität Berlin stands out because of its explicit integration of scalable systems engineering and foundational theory. Faculty IV research in Distributed and Operating Systems and Database Systems and Information Management matches the exact questions I confront in production every week. I want to study formal fault tolerance, stream processing, and resource-aware machine learning under researchers who publish open benchmarks rather than abstract toy models.

After graduating, I plan to lead distributed infrastructure architecture for energy and industrial telemetry networks across Europe, or pursue doctoral research in deterministic consensus protocols. With my verified 240.0 ECTS standing, IELTS Academic 7.5 certification, and production engineering record, I am ready to contribute immediately to seminar projects and lab teams at TU Berlin. Thank you for considering my application.`,
      signOff: 'Sincerely,\nAmina Tariq Al-Mansoor',
      contactHeader: baseContact,
      citedReceipts: [
        'CS-499',
        'CS-250',
        'CS-330',
        'CS-471',
        'MATH-101',
        'MATH-222',
        'MATH-361',
        'NordicCloud Labs Islamabad',
        'CARE Engineering Research Center',
        'Go',
        'Kubernetes',
        'PostgreSQL',
        'PyTorch',
      ],
      modelUsed: 'demo-preview',
    },
    {
      universityId: 'demo-kit',
      rank: 2,
      universityName: 'Karlsruhe Institute of Technology (KIT)',
      programTitle: 'M.Sc. Computer Science',
      country: 'Germany',
      tier: 'BORDERLINE',
      readinessScore: 81,
      format,
      narrativeAngle: 'Industry Evidence & Quantitative Bridge Angle',
      strategyApplied:
        'Directly addressed KIT NC competition and -1.1 ECTS borderline math threshold by documenting formal mathematical depth inside CS-250, CS-471, and production engineering benchmarks.',
      subjectLine:
        'Application for Admission — M.Sc. Computer Science (Winter Semester 2026/27)',
      addresseeBlock:
        'Admissions Committee — M.Sc. Computer Science\nDepartment of Informatics\nKarlsruhe Institute of Technology (KIT)\nKaiserstraße 12, 76131 Karlsruhe, Germany',
      salutation: 'Dear Members of the Selection Committee,',
      body: `Debugging tail-latency spikes across 120,000 telemetry events per second requires mathematical discipline, not guesswork. At NordicCloud Labs Islamabad, where I serve as a Junior Distributed Systems Engineer, diagnosing lock contention and queue drift in Go and Kubernetes clusters pushed me back to Markov chains, matrix decompositions, and asymptotic bounds almost daily. I am applying to the M.Sc. Computer Science program at Karlsruhe Institute of Technology (KIT) to deepen that intersection between formal algorithmic theory and dependable systems engineering.

I completed my four-year B.Sc. Computer Science (Honours) at NUST with a 3.60/4.00 CGPA, equivalent to 1.40 on the German scale, and 240.0 ECTS credits total. My transcript contains 206.3 ECTS in core Computer Science, including top marks in Fundamentals of Computer Programming (CS-114), Data Structures and Algorithms (CS-250), Machine Learning and Neural Architectures (CS-471), and my Senior Capstone Thesis in Distributed Systems (CS-499).

Because KIT evaluates quantitative breadth rigorously, I want to clarify the full mathematical scope of my undergraduate training. In addition to 16.9 ECTS of standalone mathematics across Calculus and Analytical Geometry (MATH-101), Linear Algebra and Differential Equations (MATH-222, grade A), and Probability and Statistical Inference (MATH-361), substantial formal proof and quantitative analysis were embedded directly inside my senior computer science modules. Specifically, CS-250 devoted over half its syllabus to recurrence relations, graph complexity proofs, and amortized analysis, while CS-471 required manual gradient derivations, convex optimization, and Bayesian inference proofs in Python and PyTorch. Together with the formal safety proofs in my Fault-Tolerant Raft Consensus thesis (CS-499), my actual mathematical workload comfortably exceeds 18 ECTS of university-level quantitative methods.

Beyond coursework, my industry record demonstrates independent execution in competitive engineering environments. At NordicCloud Labs Islamabad, my deterministic load-replay pipeline in Python and PostgreSQL reduced production p99 latency by 38 percent. Previously, at CARE Engineering Research Center, I delivered quantized PyTorch diagnostic models reaching 94.2 percent F1 accuracy on constrained hardware, alongside earning my AWS Certified Solutions Architect – Associate credential.

KIT’s Department of Informatics offers the precise balance of Algorithm Engineering, Parallel Computing, and Cryptography that aligns with my technical goals. I am particularly drawn to KIT’s emphasis on verifiable performance guarantees and research-led practicums. Enclosed with my module handbook and verified transcript, this record reflects my readiness to thrive in Karlsruhe’s demanding graduate curriculum. Thank you for your time and careful review.`,
      signOff: 'Kind regards,\nAmina Tariq Al-Mansoor',
      contactHeader: baseContact,
      citedReceipts: [
        'NordicCloud Labs Islamabad',
        'CS-114',
        'CS-250',
        'CS-471',
        'CS-499',
        'MATH-101',
        'MATH-222',
        'MATH-361',
        'CARE Engineering Research Center',
        'Fault-Tolerant Raft Consensus',
        'Go',
        'Kubernetes',
        'Python',
        'PostgreSQL',
        'PyTorch',
        'AWS Certified Solutions Architect',
      ],
      modelUsed: 'demo-preview',
    },
  ];

  return { dossier, letters };
}
