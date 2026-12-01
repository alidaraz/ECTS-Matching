import {
  buildShortlistComparisonMatrix,
  formatLanguageSummary,
  formatTimelineSummary,
  type EvaluatedShortlistRow,
} from './shortlistEngine';
import { gpa4ToBavarianGrade } from './evaluationMath';
import type { EvaluationReport } from '../types/evaluation';

export interface GradeStrengthAdvice {
  tierTitle: string;
  advice: string;
  gradeContext: string;
  isDualScaleAlert: boolean;
  strategyHeadline: string;
}

export interface ProfileSnapshotRow {
  metric:
    | 'Degree & Recognition'
    | 'Credit Standing'
    | 'Grade Standing'
    | 'Overall Strategy';
  standing: string;
  detail: string;
  highlightTone?: 'teal' | 'amber' | 'slate';
}

export interface SubjectStrengthItem {
  subjectArea: string;
  creditsLabel: string;
}

export interface ActionChecklistItem {
  title: string;
  detail: string;
}

export interface PortfolioStrategyItem {
  id: string;
  label: string;
  country: string;
  score: number;
  note: string;
  languageSummary: string;
  deadlineSummary: string;
  portalSummary: string;
}

export interface PortfolioStrategySummary {
  hasShortlist: boolean;
  safeApplications: PortfolioStrategyItem[];
  borderlineApplications: PortfolioStrategyItem[];
  notRecommendedApplications: PortfolioStrategyItem[];
}

export interface StudentExecutiveSummary {
  heading: string;
  subheading: string;
  degreeStatusSentence: string;
  profileSnapshot: ProfileSnapshotRow[];
  gradeStrength: GradeStrengthAdvice;
  strongestSubjects: {
    items: SubjectStrengthItem[];
    suggestedPrograms: string[];
    explanation: string;
  };
  checklist: ActionChecklistItem[];
  portfolioStrategy: PortfolioStrategySummary;
}

function getTargetNextCyclePhrase(report: EvaluationReport): {
  currentDegreeLabel: string;
  nextCycleLabel: string;
} {
  if (report.credentialLevel === 'secondary') {
    return {
      currentDegreeLabel: 'secondary school credential',
      nextCycleLabel: "Bachelor's programs",
    };
  }
  if (report.credentialLevel === 'master') {
    return {
      currentDegreeLabel: "Master's degree",
      nextCycleLabel: 'doctoral (Ph.D.) programs',
    };
  }
  if (report.credentialLevel === 'phd') {
    return {
      currentDegreeLabel: 'doctoral qualification',
      nextCycleLabel: 'postdoctoral or academic research appointments',
    };
  }
  return {
    currentDegreeLabel: "Bachelor's degree",
    nextCycleLabel: "Master's programs",
  };
}

function buildDegreeStatusSentence(report: EvaluationReport): string {
  const { currentDegreeLabel, nextCycleLabel } = getTargetNextCyclePhrase(report);
  const creditsText = `${report.metrics.totalConvertedCredits.toFixed(0)} ${report.metrics.creditUnitLabel}`;
  const durationPrefix =
    report.durationYears > 0 ? `${report.durationYears}-year ` : '';

  const recText = report.recognitionDetails || '';
  const hasAnabinHPlus =
    /anabin.*\bh\+/i.test(recText) || /\bh\+.*anabin/i.test(recText);
  const recognitionPhrase =
    report.institutionStatus === 'Recognized'
      ? hasAnabinHPlus
        ? 'is fully recognized (Anabin H+)'
        : 'is from a fully recognized institution'
      : report.institutionStatus === 'Conditionally Recognized'
      ? 'holds conditional recognition status (verify specific program eligibility)'
      : 'requires institutional recognition verification prior to admission';

  const country = report.targetCountry;
  const isGermanOrAustria =
    country.toLowerCase() === 'germany' || country.toLowerCase() === 'austria';

  const equivalencyLabel = isGermanOrAustria
    ? `a complete ${creditsText} ${country === 'Germany' ? 'German' : 'Austrian'} ${currentDegreeLabel}`
    : `${creditsText} toward an equivalent ${country} ${currentDegreeLabel}`;

  const eligibilityClause =
    report.institutionStatus === 'Unverified'
      ? `confirm recognition with the receiving ${country} admissions office before applying to ${nextCycleLabel}.`
      : `you are academically eligible to apply for ${nextCycleLabel} in ${country}.`;

  return `Your ${durationPrefix}${report.programTitle} from ${report.institutionName} ${recognitionPhrase} and equals ${equivalencyLabel}—${eligibilityClause}`;
}

function buildGradeStrengthAdvice(report: EvaluationReport): GradeStrengthAdvice {
  const country = report.targetCountry.toLowerCase();
  const isGermanScale = country === 'germany' || country === 'austria';

  const cgpaGerman =
    report.metrics.germanCgpaBasedGrade ??
    gpa4ToBavarianGrade(report.metrics.weightedGpa);
  const marksGerman = report.metrics.germanMarksBasedGrade;

  const isDualSplitStrategy =
    isGermanScale &&
    marksGerman !== null &&
    cgpaGerman < 2.5 &&
    marksGerman > 2.5;

  const primaryGrade = cgpaGerman;

  const gradeContext = isGermanScale
    ? marksGerman !== null
      ? `Converted grade: ${cgpaGerman.toFixed(2)} (CGPA-based) · ${marksGerman.toFixed(2)} (Marks-based)`
      : `Converted German grade: ${cgpaGerman.toFixed(2)}`
    : `Converted ${report.targetCountry} standing: ${report.metrics.convertedLocalGradeLabel} (${report.metrics.weightedGpa.toFixed(2)} / 4.00 GPA)`;

  if (isDualSplitStrategy || (primaryGrade >= 2.41 && primaryGrade <= 3.0)) {
    return {
      tierTitle: 'Strategic Selection Required',
      advice:
        'Strategic Selection Required — Focus primarily on NC-free (open admission) programs without strict 2.50 grade cutoffs, and prioritize universities that evaluate using CGPA rather than raw percentage marks.',
      gradeContext,
      isDualScaleAlert: isDualSplitStrategy,
      strategyHeadline: isDualSplitStrategy
        ? 'Target NC-Free & CGPA-evaluating programs (avoid marks-only 2.50 cutoffs)'
        : 'Target NC-Free (open admission) programs without strict numeric cutoffs',
    };
  }

  if (primaryGrade <= 1.8) {
    return {
      tierTitle: 'Strong Competitive Profile',
      advice:
        'Strong Competitive Profile — You can confidently apply to both top-ranked NC-restricted (competitive) and NC-free public universities.',
      gradeContext,
      isDualScaleAlert: false,
      strategyHeadline: 'Apply broadly to top-ranked NC-restricted & NC-free programs',
    };
  }

  if (primaryGrade <= 2.4) {
    return {
      tierTitle: 'Solid Admission Profile',
      advice:
        'Solid Admission Profile — You comfortably meet standard 2.50 university cutoffs; apply to a balanced mix of NC-free programs and mid-tier competitive programs.',
      gradeContext,
      isDualScaleAlert: false,
      strategyHeadline: 'Balanced mix of NC-free and standard 2.50-cutoff programs',
    };
  }

  return {
    tierTitle: 'Focused Open-Admission Strategy',
    advice:
      'Focused Open-Admission Strategy — Target NC-free (open admission) programs without strict numeric grade cutoffs, and strengthen your application with major coursework highlights, motivation letters, and relevant experience.',
    gradeContext,
    isDualScaleAlert: false,
    strategyHeadline: 'Focus on NC-free open-admission programs + strong motivation letter',
  };
}

function buildProfileSnapshot(
  report: EvaluationReport,
  degreeStatusSentence: string,
  gradeStrength: GradeStrengthAdvice,
): ProfileSnapshotRow[] {
  const recText = report.recognitionDetails || '';
  const hasAnabinHPlus =
    /anabin.*\bh\+/i.test(recText) || /\bh\+.*anabin/i.test(recText);
  const eqf = report.qualificationFramework.eqfLevel || 'EQF Level 6';
  const recognitionTag =
    report.institutionStatus === 'Recognized'
      ? hasAnabinHPlus
        ? 'Recognized (Anabin H+ / WHED)'
        : 'Recognized Institution'
      : report.institutionStatus;

  const convertedCredits = report.metrics.totalConvertedCredits;
  const unit = report.metrics.creditUnitLabel;
  const duration = report.durationYears > 0 ? report.durationYears : 4;
  const expectedStandard =
    report.credentialLevel === 'secondary'
      ? 0
      : unit === 'US Semester Credits'
      ? duration * 30
      : duration * 60;
  const meetsCreditStandard =
    expectedStandard > 0 ? convertedCredits >= expectedStandard - 2 : true;

  const creditStandingLabel = `${convertedCredits.toFixed(1)} ${unit}`;
  const creditDetail =
    expectedStandard > 0
      ? meetsCreditStandard
        ? `Fulfills standard ${duration}-year ${expectedStandard.toFixed(0)} ${unit} cycle benchmark (${report.metrics.totalUniqueCredits.toFixed(1)} unique source credits counted).`
        : `${convertedCredits.toFixed(1)} ${unit} evaluated against ${expectedStandard.toFixed(0)} ${unit} standard benchmark — check program credit minimums.`
      : `${convertedCredits.toFixed(1)} ${unit} evaluated from ${report.metrics.totalUniqueCredits.toFixed(1)} unique source credits.`;

  const gradeDetail = gradeStrength.isDualScaleAlert
    ? `Dual-Scale Alert: CGPA-based (${report.metrics.germanCgpaBasedGrade?.toFixed(2)}) passes 2.50 cutoffs while Marks-based (${report.metrics.germanMarksBasedGrade?.toFixed(2)}) is borderline — confirm whether the portal converts via CGPA or marks.`
    : `${gradeStrength.gradeContext} (${report.metrics.weightedGpa.toFixed(2)} / 4.00 GPA${
        report.metrics.aggregateMarksPercentage !== null
          ? ` · ${report.metrics.aggregateMarksPercentage.toFixed(2)}% Marks`
          : ''
      }).`;

  return [
    {
      metric: 'Degree & Recognition',
      standing: `${eqf} · ${recognitionTag}`,
      detail: degreeStatusSentence,
      highlightTone: report.institutionStatus === 'Recognized' ? 'teal' : 'amber',
    },
    {
      metric: 'Credit Standing',
      standing: meetsCreditStandard
        ? `${creditStandingLabel} · Standard Fulfilled`
        : `${creditStandingLabel} · Review Benchmark`,
      detail: creditDetail,
      highlightTone: meetsCreditStandard ? 'teal' : 'amber',
    },
    {
      metric: 'Grade Standing',
      standing: gradeStrength.isDualScaleAlert
        ? `${report.metrics.convertedLocalGradeLabel} · Dual-Scale Alert`
        : report.metrics.convertedLocalGradeLabel,
      detail: gradeDetail,
      highlightTone: gradeStrength.isDualScaleAlert ? 'amber' : 'slate',
    },
    {
      metric: 'Overall Strategy',
      standing: gradeStrength.tierTitle,
      detail: gradeStrength.strategyHeadline,
      highlightTone: 'teal',
    },
  ];
}

function suggestProgramsForSubjectAreas(
  items: SubjectStrengthItem[],
  credentialLevel: EvaluationReport['credentialLevel'],
): string[] {
  const prefix =
    credentialLevel === 'secondary'
      ? 'B.Sc.'
      : credentialLevel === 'master'
      ? 'Ph.D.'
      : 'M.Sc.';

  const catalog: Array<{ match: RegExp; titles: string[] }> = [
    {
      match: /computer|software|data|informatics|information/i,
      titles: [
        `${prefix} Computer Science`,
        `${prefix} Data Science & AI`,
        `${prefix} Software Engineering`,
      ],
    },
    {
      match: /math|statistics|quantitative/i,
      titles: [
        `${prefix} Applied Mathematics`,
        `${prefix} Statistics & Data Analytics`,
      ],
    },
    {
      match: /agricultur|food|agronomy|crop|soil/i,
      titles: [
        `${prefix} Agricultural & Food Economics`,
        `${prefix} Sustainable Agriculture`,
      ],
    },
    {
      match: /econom|business|finance|management|commerce/i,
      titles: [
        `${prefix} Economics & Quantitative Finance`,
        `${prefix} International Business Analytics`,
      ],
    },
    {
      match: /engineer|mechanic|electric|civil|energy/i,
      titles: [
        `${prefix} Systems Engineering`,
        `${prefix} Renewable Energy & Applied Engineering`,
      ],
    },
    {
      match: /biolog|biotech|bioinformatics|life/i,
      titles: [
        `${prefix} Bioinformatics & Computational Biology`,
        `${prefix} Biotechnology`,
      ],
    },
    {
      match: /physic|chem|material/i,
      titles: [
        `${prefix} Applied Physics & Materials Science`,
      ],
    },
    {
      match: /humanit|social|english|writing|policy/i,
      titles: [
        `M.A. International & Development Studies`,
      ],
    },
  ];

  const suggestions: string[] = [];
  const seen = new Set<string>();

  for (const item of items) {
    for (const entry of catalog) {
      if (entry.match.test(item.subjectArea)) {
        for (const t of entry.titles) {
          if (!seen.has(t) && suggestions.length < 4) {
            seen.add(t);
            suggestions.push(t);
          }
        }
      }
    }
  }

  return suggestions;
}

function buildStrongestSubjects(report: EvaluationReport): {
  items: SubjectStrengthItem[];
  suggestedPrograms: string[];
  explanation: string;
} {
  const { nextCycleLabel } = getTargetNextCyclePhrase(report);
  const unitLabel = report.metrics.creditUnitLabel === 'ECTS' ? 'ECTS' : 'Credits';

  const topGroups = [...report.subjectBreakdown]
    .filter((g) => g.totalConvertedCredits > 0)
    .sort((a, b) => b.totalConvertedCredits - a.totalConvertedCredits)
    .slice(0, 3);

  const items: SubjectStrengthItem[] = topGroups.map((g) => ({
    subjectArea: g.subjectArea,
    creditsLabel: `${g.totalConvertedCredits.toFixed(1)} ${unitLabel}`,
  }));

  const suggestedPrograms = suggestProgramsForSubjectAreas(items, report.credentialLevel);

  if (items.length === 0) {
    return {
      items: [],
      suggestedPrograms: [],
      explanation: `Once coursework credits are finalized, focus on ${nextCycleLabel} closely aligned with your primary degree specialization for the highest approval rate.`,
    };
  }

  const formattedList =
    items.length === 1
      ? `${items[0].subjectArea} (${items[0].creditsLabel})`
      : items.length === 2
      ? `${items[0].subjectArea} (${items[0].creditsLabel}) and ${items[1].subjectArea} (${items[1].creditsLabel})`
      : `${items[0].subjectArea} (${items[0].creditsLabel}), ${items[1].subjectArea} (${items[1].creditsLabel}), and ${items[2].subjectArea} (${items[2].creditsLabel})`;

  const suggestionPhrase =
    suggestedPrograms.length > 0
      ? ` Best-fit target degrees include ${suggestedPrograms.slice(0, 3).join(', ')}.`
      : '';

  return {
    items,
    suggestedPrograms,
    explanation: `Your highest credit concentration is in ${formattedList}.${suggestionPhrase} ${
      nextCycleLabel.charAt(0).toUpperCase() + nextCycleLabel.slice(1)
    } aligned with these core strengths offer the highest admission approval rate.`,
  };
}

function toPortfolioItem(row: EvaluatedShortlistRow): PortfolioStrategyItem {
  const title =
    [row.item.universityName, row.item.programTitle]
      .filter((s) => s.trim().length > 0)
      .join(' — ') || 'Target University';
  const noteParts: string[] = [row.subjectMatchSummary];
  if (row.riskFlags.length > 0) {
    noteParts.push(row.riskFlags.slice(0, 2).join(' · '));
  }
  const languageSummary = formatLanguageSummary(row.item);
  const deadlineSummary = formatTimelineSummary(row.item);
  const portalSummary = (row.item.submissionPortal || '').trim() || 'Check Portal';

  return {
    id: row.item.id,
    label: title,
    country: row.countryProfile.countryName,
    score: row.readinessScore ?? 0,
    note: noteParts.join(' · '),
    languageSummary,
    deadlineSummary,
    portalSummary,
  };
}

function buildActionChecklist(
  matrixRows: EvaluatedShortlistRow[],
): ActionChecklistItem[] {
  let hasBorderlineOrDeficit = false;
  let languagePortalItem: ActionChecklistItem;

  if (matrixRows.length === 1 && matrixRows[0].scorecard.rows.length > 0) {
    const single = matrixRows[0];
    const scorecard = single.scorecard;
    hasBorderlineOrDeficit = scorecard.borderlineCount > 0 || scorecard.deficitCount > 0;
    const labelName = [single.item.universityName, single.item.programTitle]
      .filter((s) => s.trim().length > 0)
      .join(' — ');
    const programLabel = labelName ? ` for ${labelName}` : '';
    const langInfo = formatLanguageSummary(single.item);
    const deadlineInfo = formatTimelineSummary(single.item);
    const portalInfo = (single.item.submissionPortal || '').trim() || 'the university admission portal';

    if (!hasBorderlineOrDeficit) {
      languagePortalItem = {
        title: 'Language, Portal & Deadline',
        detail: `Your Target Program Eligibility Audit shows all ${scorecard.fulfilledCount} of ${scorecard.rows.length} subject-specific ECTS requirements${programLabel} are fulfilled. Submit via ${portalInfo} (${deadlineInfo}) with ${langInfo} proof ready.`,
      };
    } else {
      const flaggedModules = scorecard.rows
        .filter((r) => r.status !== 'ELIGIBLE')
        .map((r) => `${r.requirement.subjectName} (${r.deltaLabel})`)
        .join('; ');
      languagePortalItem = {
        title: 'Language, Portal & Program Match',
        detail: `Attention needed${programLabel}: ${flaggedModules}. Verify bridge/elective acceptance and submit via ${portalInfo} (${deadlineInfo}; Language: ${langInfo}).`,
      };
    }
  } else if (matrixRows.length > 1) {
    hasBorderlineOrDeficit = matrixRows.some(
      (r) =>
        r.scorecard.borderlineCount > 0 ||
        r.scorecard.deficitCount > 0 ||
        r.verdictTier !== 'SAFE',
    );
    const safeCount = matrixRows.filter((r) => r.verdictTier === 'SAFE').length;
    const borderlineCount = matrixRows.filter((r) => r.verdictTier === 'BORDERLINE').length;
    const riskCount = matrixRows.filter((r) => r.verdictTier === 'HIGH_RISK').length;
    const topUni = matrixRows[0];
    const topName = [topUni.item.universityName, topUni.item.programTitle]
      .filter((s) => s.trim().length > 0)
      .join(' — ');
    const topLang = formatLanguageSummary(topUni.item);
    const topDeadline = formatTimelineSummary(topUni.item);

    languagePortalItem = {
      title: 'Language, Portal & Deadlines',
      detail: `Across your ${matrixRows.length} shortlisted universities: ${safeCount} Priority Apply, ${borderlineCount} Borderline, and ${riskCount} High Risk. Prioritize ${
        topName || 'your highest-ranked option'
      } (${topUni.readinessScore}% · ${topLang} · ${topDeadline}) and skip High Risk targets to save Uni-Assist / portal fees.`,
    };
  } else {
    languagePortalItem = {
      title: 'Language, Portal & Deadlines',
      detail:
        'Verify IELTS / TOEFL / local language minimums, submission portal (Uni-Assist vs. Direct Portal), and international deadlines before paying application fees.',
    };
  }

  const documentCheckItem: ActionChecklistItem = {
    title: 'Document Check',
    detail:
      'Include your university’s official Grading Scale & Minimum Passing Threshold certificate alongside your transcript if it is not already printed on the back of your mark sheet.',
  };

  const syllabusCheckItem: ActionChecklistItem = hasBorderlineOrDeficit
    ? {
        title: 'Course Descriptions / Syllabus',
        detail:
          'Because borderline or deficit modules were flagged in your eligibility check, attach official Course Descriptions / Module Handbooks for quantitative and major courses so reviewers count every eligible credit.',
      }
    : {
        title: 'Course Descriptions / Syllabus',
        detail:
          'Keep official Course Descriptions / Module Handbooks ready for core major and quantitative courses in case admissions reviewers request syllabus verification.',
      };

  return [documentCheckItem, syllabusCheckItem, languagePortalItem];
}

export function buildStudentExecutiveSummary(
  report: EvaluationReport,
): StudentExecutiveSummary {
  const matrix = buildShortlistComparisonMatrix(report);
  const degreeStatusSentence = buildDegreeStatusSentence(report);
  const gradeStrength = buildGradeStrengthAdvice(report);

  return {
    heading: 'Student Executive Brief & Admission Roadmap',
    subheading:
      'What This Report Means For You — Plain-English Profile, Shortlist & Next Steps',
    degreeStatusSentence,
    profileSnapshot: buildProfileSnapshot(
      report,
      degreeStatusSentence,
      gradeStrength,
    ),
    gradeStrength,
    strongestSubjects: buildStrongestSubjects(report),
    checklist: buildActionChecklist(matrix.rows),
    portfolioStrategy: {
      hasShortlist: matrix.rows.length > 0,
      safeApplications: matrix.portfolio.safeApplications.map(toPortfolioItem),
      borderlineApplications: matrix.portfolio.borderlineApplications.map(toPortfolioItem),
      notRecommendedApplications: matrix.portfolio.notRecommendedApplications.map(toPortfolioItem),
    },
  };
}
