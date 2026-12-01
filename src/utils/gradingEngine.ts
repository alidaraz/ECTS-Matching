import { getJurisdictionByName } from '../data/jurisdictions';
import type { EvaluationMetrics } from '../types/evaluation';
import {
  gpa4ToBavarianGrade,
  marksToBavarianGrade,
  roundTo,
} from './evaluationMath';

export interface CountryGradeProfile {
  countryName: string;
  countryCode: string;
  scaleName: string;
  creditUnitName: 'ECTS' | 'CATS' | 'ZET' | 'US Semester Credits';
  creditConversionNote: string;
  localEquivalentCredits: number;
  ectsEquivalentCredits: number;
  primaryGradeLabel: string;
  primaryNumericValue: number;
  secondaryGradeLabel: string;
  ectsGradeLetter: 'A' | 'B' | 'C' | 'D' | 'E' | 'F';
  isLowerBetter: boolean;
  defaultCutoffHint: string;
  germanCgpaGrade: number | null;
  germanMarksGrade: number | null;
}

export interface CutoffEvaluationResult {
  hasCutoff: boolean;
  cutoffLabel: string;
  comparisonDisplay: string;
  meetsCutoff: boolean | null;
  isBorderlineCutoff: boolean;
  hasDualScaleRisk: boolean;
}

export function mapGpaToEctsLetter(
  gpa4: number,
): 'A' | 'B' | 'C' | 'D' | 'E' | 'F' {
  if (gpa4 >= 3.7) return 'A';
  if (gpa4 >= 3.3) return 'B';
  if (gpa4 >= 2.8) return 'C';
  if (gpa4 >= 2.2) return 'D';
  if (gpa4 >= 1.0) return 'E';
  return 'F';
}

function getTotalEctsFromMetrics(metrics: EvaluationMetrics): number {
  if (metrics.creditUnitLabel === 'US Semester Credits') {
    return roundTo(metrics.totalConvertedCredits * 2, 1);
  }
  return roundTo(metrics.totalConvertedCredits, 1);
}

/**
 * Converts a student's evaluated metrics into any of the 52 supported jurisdictions
 * (50 European/EHEA countries + USA + Saudi Arabia).
 */
export function convertCountryProfile(
  metrics: EvaluationMetrics,
  targetCountry: string,
): CountryGradeProfile {
  const jurisdiction = getJurisdictionByName(targetCountry);
  const country = jurisdiction.name;
  const code = jurisdiction.code;
  const lower = country.toLowerCase();

  const gpa = Math.max(0, Math.min(4.0, metrics.weightedGpa || metrics.reconciledCgpa || 0));
  const ectsTotal = getTotalEctsFromMetrics(metrics);
  const ectsLetter = mapGpaToEctsLetter(gpa);

  // Germany & Austria: Modified Bavarian Scale (1.00 = Max, 4.00 = Min Pass, 5.00 = Fail)
  if (lower === 'germany' || lower === 'austria') {
    const cgpaGerman =
      metrics.germanCgpaBasedGrade ?? gpa4ToBavarianGrade(gpa);
    const marksGerman =
      metrics.germanMarksBasedGrade ??
      (metrics.aggregateMarksPercentage !== null
        ? marksToBavarianGrade(metrics.aggregateMarksPercentage)
        : null);

    return {
      countryName: country,
      countryCode: code,
      scaleName: jurisdiction.gradingScale,
      creditUnitName: 'ECTS',
      creditConversionNote: `${ectsTotal.toFixed(1)} ECTS (1:1 EHEA Standard)`,
      localEquivalentCredits: ectsTotal,
      ectsEquivalentCredits: ectsTotal,
      primaryGradeLabel: `${code} ${cgpaGerman.toFixed(2)}`,
      primaryNumericValue: cgpaGerman,
      secondaryGradeLabel:
        marksGerman !== null
          ? `CGPA ${cgpaGerman.toFixed(2)} · Marks ${marksGerman.toFixed(2)} · ECTS ${ectsLetter}`
          : `ECTS Grade ${ectsLetter}`,
      ectsGradeLetter: ectsLetter,
      isLowerBetter: true,
      defaultCutoffHint: '2.50',
      germanCgpaGrade: cgpaGerman,
      germanMarksGrade: marksGerman,
    };
  }

  // Italy & San Marino: 18/30 Pass to 30/30 e Lode + Final Mark /110
  if (lower === 'italy' || lower === 'san marino') {
    const score30 = gpa < 1.0 ? 15.0 : roundTo(18 + ((gpa - 1.0) / 3.0) * 12, 1);
    const score110 = gpa < 1.0 ? 55 : Math.round(66 + ((gpa - 1.0) / 3.0) * 44);
    const isLode = gpa >= 3.95;
    const label30 = isLode ? '30/30 e Lode' : `${score30.toFixed(1)}/30`;
    const label110 = isLode ? '110/110 e Lode' : `${score110}/110`;

    return {
      countryName: country,
      countryCode: code,
      scaleName: jurisdiction.gradingScale,
      creditUnitName: 'ECTS',
      creditConversionNote: `${ectsTotal.toFixed(1)} ECTS (CFU 1:1)`,
      localEquivalentCredits: ectsTotal,
      ectsEquivalentCredits: ectsTotal,
      primaryGradeLabel: `${code} ${label30}`,
      primaryNumericValue: score30,
      secondaryGradeLabel: `Degree Mark ${label110} · ECTS ${ectsLetter}`,
      ectsGradeLetter: ectsLetter,
      isLowerBetter: false,
      defaultCutoffHint: '24/30',
      germanCgpaGrade: null,
      germanMarksGrade: null,
    };
  }

  // Netherlands & Belgium: 1.0 – 10.0 Scale (5.5 / 6.0 Pass to 10.0 Max)
  if (lower === 'netherlands' || lower === 'belgium') {
    const score10 = gpa < 1.0 ? 4.5 : roundTo(5.5 + ((gpa - 1.0) / 3.0) * 4.5, 1);
    return {
      countryName: country,
      countryCode: code,
      scaleName: jurisdiction.gradingScale,
      creditUnitName: 'ECTS',
      creditConversionNote: `${ectsTotal.toFixed(1)} ECTS`,
      localEquivalentCredits: ectsTotal,
      ectsEquivalentCredits: ectsTotal,
      primaryGradeLabel: `${code} ${score10.toFixed(1)}/10`,
      primaryNumericValue: score10,
      secondaryGradeLabel: `1.0–10.0 Scale · ECTS ${ectsLetter}`,
      ectsGradeLetter: ectsLetter,
      isLowerBetter: false,
      defaultCutoffHint: '7.5',
      germanCgpaGrade: null,
      germanMarksGrade: null,
    };
  }

  // France & Monaco: 0.0 – 20.0 Scale (10.0 Pass to 20.0 Max)
  if (lower === 'france' || lower === 'monaco') {
    const score20 = gpa < 1.0 ? 8.0 : roundTo(10 + ((gpa - 1.0) / 3.0) * 10, 1);
    return {
      countryName: country,
      countryCode: code,
      scaleName: jurisdiction.gradingScale,
      creditUnitName: 'ECTS',
      creditConversionNote: `${ectsTotal.toFixed(1)} ECTS`,
      localEquivalentCredits: ectsTotal,
      ectsEquivalentCredits: ectsTotal,
      primaryGradeLabel: `${code} ${score20.toFixed(1)}/20`,
      primaryNumericValue: score20,
      secondaryGradeLabel: `0.0–20.0 Scale · ECTS ${ectsLetter}`,
      ectsGradeLetter: ectsLetter,
      isLowerBetter: false,
      defaultCutoffHint: '12.0',
      germanCgpaGrade: null,
      germanMarksGrade: null,
    };
  }

  // United Kingdom & Ireland: UK Honours + CATS/SCQF (2 CATS = 1 ECTS)
  if (lower === 'united kingdom' || lower === 'ireland') {
    const catsCredits = roundTo(ectsTotal * 2, 0);
    let honoursShort = 'Below Honours';
    let honoursNumeric = 40;
    if (gpa >= 3.7) {
      honoursShort = '1st (First-Class)';
      honoursNumeric = 75;
    } else if (gpa >= 3.2) {
      honoursShort = '2:1 (Upper Second)';
      honoursNumeric = 65;
    } else if (gpa >= 2.7) {
      honoursShort = '2:2 (Lower Second)';
      honoursNumeric = 55;
    } else if (gpa >= 2.0) {
      honoursShort = '3rd (Third-Class)';
      honoursNumeric = 45;
    }

    return {
      countryName: country,
      countryCode: code,
      scaleName: jurisdiction.gradingScale,
      creditUnitName: lower === 'united kingdom' ? 'CATS' : 'ECTS',
      creditConversionNote:
        lower === 'united kingdom'
          ? `${catsCredits.toFixed(0)} CATS (${ectsTotal.toFixed(0)} ECTS · 2 CATS = 1 ECTS)`
          : `${ectsTotal.toFixed(1)} ECTS`,
      localEquivalentCredits: lower === 'united kingdom' ? catsCredits : ectsTotal,
      ectsEquivalentCredits: ectsTotal,
      primaryGradeLabel: `${code} ${honoursShort}`,
      primaryNumericValue: honoursNumeric,
      secondaryGradeLabel:
        lower === 'united kingdom'
          ? `${catsCredits.toFixed(0)} CATS/SCQF · ECTS ${ectsLetter}`
          : `ECTS Grade ${ectsLetter}`,
      ectsGradeLetter: ectsLetter,
      isLowerBetter: false,
      defaultCutoffHint: '2:1',
      germanCgpaGrade: null,
      germanMarksGrade: null,
    };
  }

  // Russia & Belarus: ZET Credit System (1 ZET = 1 ECTS)
  if (lower === 'russia') {
    const ru5 = gpa < 1.0 ? 2.0 : roundTo(3.0 + ((gpa - 1.0) / 3.0) * 2.0, 2);
    return {
      countryName: country,
      countryCode: code,
      scaleName: jurisdiction.gradingScale,
      creditUnitName: 'ZET',
      creditConversionNote: `${ectsTotal.toFixed(1)} ZET (1 ZET = 1 ECTS)`,
      localEquivalentCredits: ectsTotal,
      ectsEquivalentCredits: ectsTotal,
      primaryGradeLabel: `${code} ${ru5.toFixed(2)}/5.0`,
      primaryNumericValue: ru5,
      secondaryGradeLabel: `${ectsTotal.toFixed(0)} ZET · ECTS ${ectsLetter}`,
      ectsGradeLetter: ectsLetter,
      isLowerBetter: false,
      defaultCutoffHint: '4.0',
      germanCgpaGrade: null,
      germanMarksGrade: null,
    };
  }

  if (lower === 'belarus') {
    const by10 = gpa < 1.0 ? 3.0 : roundTo(4.0 + ((gpa - 1.0) / 3.0) * 6.0, 1);
    return {
      countryName: country,
      countryCode: code,
      scaleName: jurisdiction.gradingScale,
      creditUnitName: 'ZET',
      creditConversionNote: `${ectsTotal.toFixed(1)} ZET (1 ZET = 1 ECTS)`,
      localEquivalentCredits: ectsTotal,
      ectsEquivalentCredits: ectsTotal,
      primaryGradeLabel: `${code} ${by10.toFixed(1)}/10`,
      primaryNumericValue: by10,
      secondaryGradeLabel: `${ectsTotal.toFixed(0)} ZET · ECTS ${ectsLetter}`,
      ectsGradeLetter: ectsLetter,
      isLowerBetter: false,
      defaultCutoffHint: '7.0',
      germanCgpaGrade: null,
      germanMarksGrade: null,
    };
  }

  // Switzerland & Liechtenstein: 1.0–6.0 (4.0 Pass, 6.0 Max)
  if (lower === 'switzerland' || lower === 'liechtenstein') {
    const ch6 = gpa < 1.0 ? 3.5 : roundTo(4.0 + ((gpa - 1.0) / 3.0) * 2.0, 2);
    return {
      countryName: country,
      countryCode: code,
      scaleName: jurisdiction.gradingScale,
      creditUnitName: 'ECTS',
      creditConversionNote: `${ectsTotal.toFixed(1)} ECTS`,
      localEquivalentCredits: ectsTotal,
      ectsEquivalentCredits: ectsTotal,
      primaryGradeLabel: `${code} ${ch6.toFixed(2)}/6.0`,
      primaryNumericValue: ch6,
      secondaryGradeLabel: `Swiss 4.0–6.0 · ECTS ${ectsLetter}`,
      ectsGradeLetter: ectsLetter,
      isLowerBetter: false,
      defaultCutoffHint: '5.0',
      germanCgpaGrade: null,
      germanMarksGrade: null,
    };
  }

  // Portugal & Luxembourg & Armenia: 0–20 Scale
  if (lower === 'portugal' || lower === 'luxembourg' || lower === 'armenia') {
    const score20 = gpa < 1.0 ? 8.0 : roundTo(10 + ((gpa - 1.0) / 3.0) * 10, 1);
    return {
      countryName: country,
      countryCode: code,
      scaleName: jurisdiction.gradingScale,
      creditUnitName: 'ECTS',
      creditConversionNote: `${ectsTotal.toFixed(1)} ECTS`,
      localEquivalentCredits: ectsTotal,
      ectsEquivalentCredits: ectsTotal,
      primaryGradeLabel: `${code} ${score20.toFixed(1)}/20`,
      primaryNumericValue: score20,
      secondaryGradeLabel: `0–20 Scale · ECTS ${ectsLetter}`,
      ectsGradeLetter: ectsLetter,
      isLowerBetter: false,
      defaultCutoffHint: '14.0',
      germanCgpaGrade: null,
      germanMarksGrade: null,
    };
  }

  // Finland, Hungary, Poland, Croatia: 1–5 Scale
  if (
    lower === 'finland' ||
    lower === 'hungary' ||
    lower === 'poland' ||
    lower === 'croatia'
  ) {
    const minPass = lower === 'finland' ? 1.0 : 2.0;
    const score5 = gpa < 1.0 ? minPass - 0.5 : roundTo(minPass + ((gpa - 1.0) / 3.0) * (5.0 - minPass), 2);
    return {
      countryName: country,
      countryCode: code,
      scaleName: jurisdiction.gradingScale,
      creditUnitName: 'ECTS',
      creditConversionNote: `${ectsTotal.toFixed(1)} ECTS`,
      localEquivalentCredits: ectsTotal,
      ectsEquivalentCredits: ectsTotal,
      primaryGradeLabel: `${code} ${score5.toFixed(2)}/5.0`,
      primaryNumericValue: score5,
      secondaryGradeLabel: `1–5 Local Scale · ECTS ${ectsLetter}`,
      ectsGradeLetter: ectsLetter,
      isLowerBetter: false,
      defaultCutoffHint: '3.5',
      germanCgpaGrade: null,
      germanMarksGrade: null,
    };
  }

  // Spain, Greece, Romania, Slovenia, Serbia, Bosnia, Montenegro, North Macedonia, Albania, Moldova, Latvia, Lithuania, Cyprus, Iceland, Andorra
  if (
    [
      'spain',
      'greece',
      'romania',
      'slovenia',
      'serbia',
      'bosnia and herzegovina',
      'montenegro',
      'north macedonia',
      'albania',
      'moldova',
      'latvia',
      'lithuania',
      'cyprus',
      'iceland',
      'andorra',
      'holy see (vatican city)',
    ].includes(lower)
  ) {
    const passFloor = ['serbia', 'bosnia and herzegovina', 'montenegro', 'north macedonia', 'slovenia'].includes(lower)
      ? 6.0
      : 5.0;
    const score10 = gpa < 1.0 ? passFloor - 1 : roundTo(passFloor + ((gpa - 1.0) / 3.0) * (10.0 - passFloor), 1);
    return {
      countryName: country,
      countryCode: code,
      scaleName: jurisdiction.gradingScale,
      creditUnitName: 'ECTS',
      creditConversionNote: `${ectsTotal.toFixed(1)} ECTS`,
      localEquivalentCredits: ectsTotal,
      ectsEquivalentCredits: ectsTotal,
      primaryGradeLabel: `${code} ${score10.toFixed(1)}/10`,
      primaryNumericValue: score10,
      secondaryGradeLabel: `10-Point Scale · ECTS ${ectsLetter}`,
      ectsGradeLetter: ectsLetter,
      isLowerBetter: false,
      defaultCutoffHint: '7.5',
      germanCgpaGrade: null,
      germanMarksGrade: null,
    };
  }

  // USA & Saudi Arabia: 4.00 Scale + US Semester Credits
  if (lower === 'united states' || lower === 'saudi arabia') {
    const usCredits = roundTo(ectsTotal / 2, 1);
    return {
      countryName: country,
      countryCode: code,
      scaleName: jurisdiction.gradingScale,
      creditUnitName: 'US Semester Credits',
      creditConversionNote: `${usCredits.toFixed(1)} US Semester Credits (${ectsTotal.toFixed(0)} ECTS)`,
      localEquivalentCredits: usCredits,
      ectsEquivalentCredits: ectsTotal,
      primaryGradeLabel: `${code} ${gpa.toFixed(2)}/4.00`,
      primaryNumericValue: gpa,
      secondaryGradeLabel: `4.00 GPA Scale`,
      ectsGradeLetter: ectsLetter,
      isLowerBetter: false,
      defaultCutoffHint: '3.00',
      germanCgpaGrade: null,
      germanMarksGrade: null,
    };
  }

  // Remaining EHEA countries (Sweden, Norway, Denmark, Czech Republic, Slovakia, Estonia, Bulgaria, Malta, Turkey, Ukraine, Georgia, Azerbaijan, Kazakhstan):
  // Standard ECTS Grading Scale (A–F) + 4.0 GPA context
  return {
    countryName: country,
    countryCode: code,
    scaleName: jurisdiction.gradingScale,
    creditUnitName: 'ECTS',
    creditConversionNote: `${ectsTotal.toFixed(1)} ECTS`,
    localEquivalentCredits: ectsTotal,
    ectsEquivalentCredits: ectsTotal,
    primaryGradeLabel: `${code} ECTS ${ectsLetter} (${gpa.toFixed(2)}/4.0)`,
    primaryNumericValue: gpa,
    secondaryGradeLabel: `${jurisdiction.gradingScale} · ECTS Grade ${ectsLetter}`,
    ectsGradeLetter: ectsLetter,
    isLowerBetter: false,
    defaultCutoffHint: 'B',
    germanCgpaGrade: null,
    germanMarksGrade: null,
  };
}

function parseCutoffValue(
  rawCutoff: string,
  profile: CountryGradeProfile,
): { numeric: number; normalizedLabel: string } | null {
  const clean = rawCutoff.trim();
  if (!clean) return null;

  // UK Honours shorthand
  if (/1st|first/i.test(clean)) return { numeric: 70, normalizedLabel: '1st (First-Class)' };
  if (/2:1|upper\s*second/i.test(clean)) return { numeric: 60, normalizedLabel: '2:1 (Upper Second)' };
  if (/2:2|lower\s*second/i.test(clean)) return { numeric: 50, normalizedLabel: '2:2 (Lower Second)' };
  if (/3rd|third/i.test(clean)) return { numeric: 40, normalizedLabel: '3rd (Third-Class)' };

  // ECTS letter cutoffs A-F (only if primary scale uses GPA 0-4)
  if (/^[A-F]$/i.test(clean)) {
    const letter = clean.toUpperCase();
    const map: Record<string, number> = { A: 3.7, B: 3.3, C: 2.8, D: 2.2, E: 1.0, F: 0 };
    return { numeric: map[letter] ?? 2.8, normalizedLabel: `ECTS ${letter}` };
  }

  // Handle "100/110" for Italy -> normalize to 30-point equivalent if primary is /30
  const slashMatch = clean.match(/(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)/);
  if (slashMatch) {
    const num = Number(slashMatch[1]);
    const denom = Number(slashMatch[2]);
    if (Number.isFinite(num) && Number.isFinite(denom) && denom > 0) {
      if (
        (profile.countryName === 'Italy' || profile.countryName === 'San Marino') &&
        denom === 110
      ) {
        const eq30 = roundTo((num / 110) * 30, 1);
        return { numeric: eq30, normalizedLabel: `${num}/110` };
      }
      return { numeric: num, normalizedLabel: `${num}/${denom}` };
    }
  }

  const numMatch = clean.match(/\d+(?:\.\d+)?/);
  if (!numMatch) return null;
  const num = Number(numMatch[0]);
  if (!Number.isFinite(num)) return null;

  // Italian /110 bare number (e.g. "100")
  if (
    (profile.countryName === 'Italy' || profile.countryName === 'San Marino') &&
    num > 30 &&
    num <= 110
  ) {
    return { numeric: roundTo((num / 110) * 30, 1), normalizedLabel: `${num}/110` };
  }

  return { numeric: num, normalizedLabel: clean };
}

export function evaluateGradeAgainstCutoff(
  profile: CountryGradeProfile,
  rawCutoff: string,
): CutoffEvaluationResult {
  const parsed = parseCutoffValue(rawCutoff, profile);
  if (!parsed) {
    return {
      hasCutoff: false,
      cutoffLabel: '',
      comparisonDisplay: profile.primaryGradeLabel,
      meetsCutoff: null,
      isBorderlineCutoff: false,
      hasDualScaleRisk: false,
    };
  }

  const { numeric: cutoffVal, normalizedLabel } = parsed;
  const studentVal = profile.primaryNumericValue;

  const meetsPrimary = profile.isLowerBetter
    ? studentVal <= cutoffVal + 0.001
    : studentVal >= cutoffVal - 0.001;

  const diff = profile.isLowerBetter
    ? studentVal - cutoffVal
    : cutoffVal - studentVal;

  const isBorderlineCutoff = !meetsPrimary && diff <= (profile.isLowerBetter ? 0.3 : Math.max(0.4, cutoffVal * 0.05));

  const hasDualScaleRisk =
    profile.germanCgpaGrade !== null &&
    profile.germanMarksGrade !== null &&
    profile.germanCgpaGrade <= cutoffVal + 0.001 &&
    profile.germanMarksGrade > cutoffVal + 0.001;

  return {
    hasCutoff: true,
    cutoffLabel: normalizedLabel,
    comparisonDisplay: `${profile.primaryGradeLabel} / Cutoff ${normalizedLabel}`,
    meetsCutoff: meetsPrimary,
    isBorderlineCutoff,
    hasDualScaleRisk,
  };
}
