export interface JurisdictionInfo {
  code: string;
  name: string;
  region: 'North America' | 'Middle East' | 'EHEA (Europe)';
  creditUnit: 'ECTS' | 'US Semester Credits';
  gradingScale: string;
  frameworkName: string;
}

// 52 Supported Jurisdictions: USA, Saudi Arabia, and all 50 European / EHEA countries
// (47 direct ECTS + UK CATS/SCQF at 2 CATS = 1 ECTS + Russia/Belarus ZET at 1 ZET = 1 ECTS)
export const JURISDICTIONS: JurisdictionInfo[] = [
  {
    code: 'US',
    name: 'United States',
    region: 'North America',
    creditUnit: 'US Semester Credits',
    gradingScale: '4.00 US GPA Scale (A–F)',
    frameworkName: 'US Higher Education Degree Framework / Carnegie',
  },
  {
    code: 'SA',
    name: 'Saudi Arabia',
    region: 'Middle East',
    creditUnit: 'US Semester Credits',
    gradingScale: '4.00 / 5.00 Saudi GPA Scale (A+ to F)',
    frameworkName: 'Saudi Arabian Qualifications Framework (SAQF / NQF)',
  },
  { code: 'DE', name: 'Germany', region: 'EHEA (Europe)', creditUnit: 'ECTS', gradingScale: 'Modified Bavarian Formula (1.0–5.0)', frameworkName: 'EQF / DQR' },
  { code: 'GB', name: 'United Kingdom', region: 'EHEA (Europe)', creditUnit: 'ECTS', gradingScale: 'UK Honours Classification (1st, 2:1, 2:2, 3rd) · 2 CATS = 1 ECTS', frameworkName: 'FHEQ / SCQF / EQF' },
  { code: 'FR', name: 'France', region: 'EHEA (Europe)', creditUnit: 'ECTS', gradingScale: 'French 20-Point Scale (0–20)', frameworkName: 'RNCP / EQF' },
  { code: 'IT', name: 'Italy', region: 'EHEA (Europe)', creditUnit: 'ECTS', gradingScale: 'Italian 30-Point Scale (18–30L) & /110', frameworkName: 'QTI / EQF' },
  { code: 'NL', name: 'Netherlands', region: 'EHEA (Europe)', creditUnit: 'ECTS', gradingScale: 'Dutch 1–10 Scale (5.5 Pass)', frameworkName: 'NLQF / EQF' },
  { code: 'ES', name: 'Spain', region: 'EHEA (Europe)', creditUnit: 'ECTS', gradingScale: 'Spanish 10-Point Scale (0–10)', frameworkName: 'MECES / EQF' },
  { code: 'SE', name: 'Sweden', region: 'EHEA (Europe)', creditUnit: 'ECTS', gradingScale: 'ECTS / Swedish Scale (VG / G / U)', frameworkName: 'SeQF / EQF' },
  { code: 'CH', name: 'Switzerland', region: 'EHEA (Europe)', creditUnit: 'ECTS', gradingScale: 'Swiss 6-Point Scale (4.0–6.0)', frameworkName: 'NQF CH-HS / EQF' },
  { code: 'AT', name: 'Austria', region: 'EHEA (Europe)', creditUnit: 'ECTS', gradingScale: 'Austrian 1–5 Scale (1 Sehr Gut)', frameworkName: 'NQR / EQF' },
  { code: 'BE', name: 'Belgium', region: 'EHEA (Europe)', creditUnit: 'ECTS', gradingScale: 'Belgian 1–10 / 20-Point Scale', frameworkName: 'FQF / CFC / EQF' },
  { code: 'DK', name: 'Denmark', region: 'EHEA (Europe)', creditUnit: 'ECTS', gradingScale: 'Danish 7-Point Grading Scale (-3 to 12)', frameworkName: 'DK NQF / EQF' },
  { code: 'FI', name: 'Finland', region: 'EHEA (Europe)', creditUnit: 'ECTS', gradingScale: 'Finnish 0–5 Scale (1–5 Pass)', frameworkName: 'FiNQF / EQF' },
  { code: 'NO', name: 'Norway', region: 'EHEA (Europe)', creditUnit: 'ECTS', gradingScale: 'Norwegian A–F ECTS Scale', frameworkName: 'NKR / EQF' },
  { code: 'IE', name: 'Ireland', region: 'EHEA (Europe)', creditUnit: 'ECTS', gradingScale: 'Irish Honours / Percentage Scale', frameworkName: 'NFQ Ireland / EQF' },
  { code: 'PT', name: 'Portugal', region: 'EHEA (Europe)', creditUnit: 'ECTS', gradingScale: 'Portuguese 20-Point Scale (10–20)', frameworkName: 'QNQ / EQF' },
  { code: 'PL', name: 'Poland', region: 'EHEA (Europe)', creditUnit: 'ECTS', gradingScale: 'Polish 2.0–5.0 Scale', frameworkName: 'PQF / EQF' },
  { code: 'GR', name: 'Greece', region: 'EHEA (Europe)', creditUnit: 'ECTS', gradingScale: 'Greek 10-Point Scale (5–10)', frameworkName: 'HQF / EQF' },
  { code: 'CZ', name: 'Czech Republic', region: 'EHEA (Europe)', creditUnit: 'ECTS', gradingScale: 'Czech 1–4 / A–F ECTS Scale', frameworkName: 'EQF / CZ NQF' },
  { code: 'HU', name: 'Hungary', region: 'EHEA (Europe)', creditUnit: 'ECTS', gradingScale: 'Hungarian 1–5 Scale (5 Jeles)', frameworkName: 'HuQF / EQF' },
  { code: 'RO', name: 'Romania', region: 'EHEA (Europe)', creditUnit: 'ECTS', gradingScale: 'Romanian 1–10 Scale (5 Pass)', frameworkName: 'ROQF / EQF' },
  { code: 'BG', name: 'Bulgaria', region: 'EHEA (Europe)', creditUnit: 'ECTS', gradingScale: 'Bulgarian 2–6 Scale (3 Pass)', frameworkName: 'BQF / EQF' },
  { code: 'HR', name: 'Croatia', region: 'EHEA (Europe)', creditUnit: 'ECTS', gradingScale: 'Croatian 1–5 Scale (2 Pass)', frameworkName: 'CROQF / EQF' },
  { code: 'SK', name: 'Slovakia', region: 'EHEA (Europe)', creditUnit: 'ECTS', gradingScale: 'Slovak A–FX / 1–4 Scale', frameworkName: 'SKKR / EQF' },
  { code: 'SI', name: 'Slovenia', region: 'EHEA (Europe)', creditUnit: 'ECTS', gradingScale: 'Slovenian 1–10 Scale (6 Pass)', frameworkName: 'SQF / EQF' },
  { code: 'EE', name: 'Estonia', region: 'EHEA (Europe)', creditUnit: 'ECTS', gradingScale: 'Estonian A–F / 0–5 Scale', frameworkName: 'EstQF / EQF' },
  { code: 'LV', name: 'Latvia', region: 'EHEA (Europe)', creditUnit: 'ECTS', gradingScale: 'Latvian 1–10 Scale (4 Pass)', frameworkName: 'LQF / EQF' },
  { code: 'LT', name: 'Lithuania', region: 'EHEA (Europe)', creditUnit: 'ECTS', gradingScale: 'Lithuanian 1–10 Scale (5 Pass)', frameworkName: 'LTQF / EQF' },
  { code: 'LU', name: 'Luxembourg', region: 'EHEA (Europe)', creditUnit: 'ECTS', gradingScale: 'Luxembourgish 20-Point Scale', frameworkName: 'CLQ / EQF' },
  { code: 'MT', name: 'Malta', region: 'EHEA (Europe)', creditUnit: 'ECTS', gradingScale: 'Maltese Percentage / Grade A–F', frameworkName: 'MQF / EQF' },
  { code: 'CY', name: 'Cyprus', region: 'EHEA (Europe)', creditUnit: 'ECTS', gradingScale: 'Cypriot 10-Point / 4.0 Scale', frameworkName: 'CyQF / EQF' },
  { code: 'IS', name: 'Iceland', region: 'EHEA (Europe)', creditUnit: 'ECTS', gradingScale: 'Icelandic 0–10 Scale (5.0 Pass)', frameworkName: 'ISQF / EQF' },
  { code: 'LI', name: 'Liechtenstein', region: 'EHEA (Europe)', creditUnit: 'ECTS', gradingScale: 'Liechtenstein 1–6 Scale (4.0 Pass)', frameworkName: 'NQFL / EQF' },
  { code: 'TR', name: 'Turkey', region: 'EHEA (Europe)', creditUnit: 'ECTS', gradingScale: 'Turkish 4.00 / 100-Point Scale', frameworkName: 'TQF / EQF' },
  { code: 'UA', name: 'Ukraine', region: 'EHEA (Europe)', creditUnit: 'ECTS', gradingScale: 'Ukrainian 1–100 / A–F ECTS Scale', frameworkName: 'NQF Ukraine / EQF' },
  { code: 'RS', name: 'Serbia', region: 'EHEA (Europe)', creditUnit: 'ECTS', gradingScale: 'Serbian 5–10 Scale (6 Pass)', frameworkName: 'NQFS / EQF' },
  { code: 'BA', name: 'Bosnia and Herzegovina', region: 'EHEA (Europe)', creditUnit: 'ECTS', gradingScale: 'Bosnian 5–10 Scale (6 Pass)', frameworkName: 'QF-BiH / EQF' },
  { code: 'ME', name: 'Montenegro', region: 'EHEA (Europe)', creditUnit: 'ECTS', gradingScale: 'Montenegrin A–F / 6–10 Scale', frameworkName: 'MQF / EQF' },
  { code: 'MK', name: 'North Macedonia', region: 'EHEA (Europe)', creditUnit: 'ECTS', gradingScale: 'Macedonian 5–10 Scale (6 Pass)', frameworkName: 'NQF MK / EQF' },
  { code: 'AL', name: 'Albania', region: 'EHEA (Europe)', creditUnit: 'ECTS', gradingScale: 'Albanian 4–10 Scale (5 Pass)', frameworkName: 'AQF / EQF' },
  { code: 'MD', name: 'Moldova', region: 'EHEA (Europe)', creditUnit: 'ECTS', gradingScale: 'Moldovan 1–10 Scale (5 Pass)', frameworkName: 'NQF MD / EQF' },
  { code: 'GE', name: 'Georgia', region: 'EHEA (Europe)', creditUnit: 'ECTS', gradingScale: 'Georgian 0–100 / A–F ECTS Scale', frameworkName: 'NQF Georgia / EQF' },
  { code: 'AM', name: 'Armenia', region: 'EHEA (Europe)', creditUnit: 'ECTS', gradingScale: 'Armenian 20-Point / 100-Point Scale', frameworkName: 'ANQF / EQF' },
  { code: 'AZ', name: 'Azerbaijan', region: 'EHEA (Europe)', creditUnit: 'ECTS', gradingScale: 'Azerbaijani 0–100 / A–F ECTS Scale', frameworkName: 'AzQF / EQF' },
  { code: 'KZ', name: 'Kazakhstan', region: 'EHEA (Europe)', creditUnit: 'ECTS', gradingScale: 'Kazakh 4.00 GPA / 0–100 Scale', frameworkName: 'NQF KZ / EHEA' },
  { code: 'AD', name: 'Andorra', region: 'EHEA (Europe)', creditUnit: 'ECTS', gradingScale: 'Andorran 0–10 Scale', frameworkName: 'MARQ / EQF' },
  { code: 'MC', name: 'Monaco', region: 'EHEA (Europe)', creditUnit: 'ECTS', gradingScale: 'Monegasque 0–20 Scale', frameworkName: 'EHEA / EQF' },
  { code: 'SM', name: 'San Marino', region: 'EHEA (Europe)', creditUnit: 'ECTS', gradingScale: 'Sammarinese 18–30 Scale', frameworkName: 'EHEA / EQF' },
  { code: 'VA', name: 'Holy See (Vatican City)', region: 'EHEA (Europe)', creditUnit: 'ECTS', gradingScale: 'Ecclesiastical 10-Point / 30-Point Scale', frameworkName: 'EHEA / EQF' },
  { code: 'RU', name: 'Russia', region: 'EHEA (Europe)', creditUnit: 'ECTS', gradingScale: 'Russian 5-Point Scale (2–5) · 1 ZET = 1 ECTS', frameworkName: 'NQF Russia / ZET' },
  { code: 'BY', name: 'Belarus', region: 'EHEA (Europe)', creditUnit: 'ECTS', gradingScale: 'Belarusian 10-Point Scale (4–10) · 1 ZET = 1 ECTS', frameworkName: 'NQF Belarus / ZET' },
];

export function getJurisdictionByName(name: string): JurisdictionInfo {
  return (
    JURISDICTIONS.find((j) => j.name.toLowerCase() === name.toLowerCase()) ??
    JURISDICTIONS[0]
  );
}
