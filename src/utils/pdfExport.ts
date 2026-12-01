import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  formatEheaEquivalentLabel,
  formatEquivalencyHeadline,
  isNonGradedPassCourse,
  NON_GRADED_PASS_LABEL,
} from './evaluationMath';
import {
  buildShortlistComparisonMatrix,
  formatLanguageSummary,
  formatTimelineSummary,
  normalizeEligibilityAuditState,
} from './shortlistEngine';
import { buildStudentExecutiveSummary } from './studentSummary';
import type {
  EvaluationReport,
  ProfileSettings,
  ServiceType,
} from '../types/evaluation';

const SERVICE_TITLES: Record<ServiceType, string> = {
  'course-by-course': 'Course by Course Evaluation Report',
  gpa: 'GPA & Subject Area Evaluation Report',
  ects: 'ECTS Credit Conversion & EHEA Compliance Report',
};

export interface PdfKpiBox {
  label: string;
  value: string;
  subtext: string;
}

export function sanitizeFilenamePart(raw: string): string {
  return (
    raw
      .trim()
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'Report'
  );
}

export function buildPdfFilename(report: EvaluationReport): string {
  const safeId = sanitizeFilenamePart(report.id);
  const safeName = sanitizeFilenamePart(report.studentName);
  const safeCountry = sanitizeFilenamePart(report.targetCountry);
  return `${safeId}_${safeName}_${safeCountry}.pdf`;
}

export function buildKpiBoxesForReport(report: EvaluationReport): PdfKpiBox[] {
  const isGermanScale =
    report.targetCountry.toLowerCase() === 'germany' ||
    report.targetCountry.toLowerCase() === 'austria';
  const uniqueCreditsSubtext =
    report.metrics.supersededCourseCount > 0
      ? `From ${report.metrics.totalUniqueCredits.toFixed(1)} unique (${report.metrics.supersededOriginalCredits.toFixed(1)} sup.)`
      : `From ${report.metrics.totalUniqueCredits.toFixed(1)} unique credits`;

  const coreAndMarksSubtext =
    report.metrics.aggregateMarksPercentage !== null
      ? `Core Major: ${report.metrics.coreMajorGpa.toFixed(2)} · ${report.metrics.aggregateMarksPercentage.toFixed(2)}% Marks`
      : `Core Major: ${report.metrics.coreMajorGpa.toFixed(2)} · Unweighted: ${report.metrics.unweightedGpa.toFixed(2)}`;

  return [
    {
      label: 'Target Equivalency',
      value: formatEquivalencyHeadline(report),
      subtext: `${report.qualificationFramework.localDegreeTitle} · ${report.institutionStatus}`,
    },
    {
      label: 'Total Converted Credits',
      value: `${report.metrics.totalConvertedCredits.toFixed(1)} ${report.metrics.creditUnitLabel}`,
      subtext: `${uniqueCreditsSubtext} · ${formatEheaEquivalentLabel(report)}`,
    },
    {
      label: 'Cumulative Local Grade',
      value: report.metrics.convertedLocalGradeLabel,
      subtext:
        isGermanScale && report.metrics.germanDualGradeSummary
          ? report.metrics.germanDualGradeSummary
          : report.gradingScaleSummary.targetScaleName,
    },
    {
      label: 'Credit-Weighted & Core GPA',
      value: `${report.metrics.weightedGpa.toFixed(2)} / 4.00`,
      subtext: coreAndMarksSubtext,
    },
  ];
}

export function generateEvaluationPdf(
  report: EvaluationReport,
  profile: ProfileSettings,
): jsPDF {
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  const pageWidth = 210;
  const pageHeight = 297;
  const marginX = 14;
  const contentWidth = pageWidth - marginX * 2; // 182mm
  const bottomReserve = 16; // Sleek 1-line running footer reserve

  let y = 14;

  const ensureSpace = (neededHeight: number) => {
    if (y + neededHeight > pageHeight - bottomReserve) {
      doc.addPage();
      y = 14;
    }
  };

  // 1. Executive Page 1 Institutional Letterhead & Official Verification Seal
  const monogram = (profile.logoMonogram || 'ZS').slice(0, 3).toUpperCase();
  doc.setFillColor(15, 23, 42); // #0F172A navy
  doc.roundedRect(marginX, y, 11.5, 11.5, 1.4, 1.4, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.text(monogram, marginX + 5.75, y + 7.1, { align: 'center' });

  doc.setTextColor(13, 148, 136); // #0D9488 teal kicker
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.8);
  doc.text('OFFICIAL CREDENTIAL EQUIVALENCY STATEMENT', marginX + 14.5, y + 2.4);

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13.5);
  doc.text(profile.organizationName || 'Zynome Scholar', marginX + 14.5, y + 7.2);

  doc.setTextColor(71, 85, 105);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.8);
  doc.text(
    `Credential Intelligence · By Zynome Core · ${SERVICE_TITLES[report.serviceType]}`,
    marginX + 14.5,
    y + 11.2,
  );

  // Right metadata & bordered Official Verification Stamp / Seal
  const issueDate = new Date(report.createdAt).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.8);
  doc.setTextColor(71, 85, 105);
  doc.text(`Report ID: ${report.id}  |  Issued: ${issueDate}`, pageWidth - marginX, y + 3.6, {
    align: 'right',
  });

  const sealText = `OFFICIAL VERIFICATION SEAL · ${report.targetCountry.toUpperCase()}`;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.6);
  const sealTextW = doc.getTextWidth(sealText);
  const sealBoxW = Math.min(72, sealTextW + 6);
  const sealBoxX = pageWidth - marginX - sealBoxW;
  doc.setFillColor(240, 253, 250);
  doc.setDrawColor(13, 148, 136);
  doc.setLineWidth(0.45);
  doc.roundedRect(sealBoxX, y + 5.6, sealBoxW, 5.8, 1, 1, 'FD');
  doc.setTextColor(15, 23, 42);
  doc.text(sealText, sealBoxX + sealBoxW / 2, y + 9.4, { align: 'center' });

  y += 14.8;
  doc.setDrawColor(15, 23, 42);
  doc.setLineWidth(0.55);
  doc.line(marginX, y, pageWidth - marginX, y);
  y += 5;

  // 2. Applicant & Institution Details Box
  const infoBoxHeight = 24;
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(226, 232, 240);
  doc.roundedRect(marginX, y, contentWidth, infoBoxHeight, 1.5, 1.5, 'FD');

  const colW = contentWidth / 4;
  const infoColumns = [
    {
      label: 'STUDENT / APPLICANT',
      primary: report.studentName,
      secondary: report.studentId ? `ID: ${report.studentId}` : 'Applicant Record',
    },
    {
      label: 'AWARDING INSTITUTION',
      primary: report.institutionName,
      secondary: `${report.institutionCountry} · ${report.conferralDate}`,
    },
    {
      label: 'PROGRAM & CREDENTIAL',
      primary: report.programTitle,
      secondary: `Duration: ${report.durationYears} Years`,
    },
    {
      label: 'INSTITUTION STATUS',
      primary: report.institutionStatus,
      secondary: `Target: ${report.targetCountry}`,
    },
  ];

  infoColumns.forEach((col, index) => {
    const cx = marginX + index * colW + 3;
    const maxTextW = colW - 5;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.8);
    doc.setTextColor(100, 116, 139);
    doc.text(col.label, cx, y + 5);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(15, 23, 42);
    const primaryLines = doc.splitTextToSize(col.primary, maxTextW).slice(0, 2);
    doc.text(primaryLines, cx, y + 9.5);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.3);
    doc.setTextColor(71, 85, 105);
    const secLines = doc.splitTextToSize(col.secondary, maxTextW).slice(0, 1);
    doc.text(secLines, cx, y + 20.5);
  });

  y += infoBoxHeight + 5;

  // 3. Target Jurisdiction Equivalency Statement
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(15, 23, 42);
  doc.text(
    `Target Jurisdiction Equivalency Determination (${report.targetCountry})`,
    marginX,
    y,
  );
  y += 4.5;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(30, 41, 59);
  const eqLines = doc.splitTextToSize(
    report.qualificationFramework.equivalencyStatement || '',
    contentWidth,
  );
  doc.text(eqLines, marginX, y);
  y += eqLines.length * 4 + 2;

  if (report.recognitionDetails) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.8);
    doc.setTextColor(71, 85, 105);
    const recLines = doc.splitTextToSize(
      `Recognition Basis: ${report.recognitionDetails}`,
      contentWidth,
    );
    doc.text(recLines, marginX, y);
    y += recLines.length * 3.6 + 4;
  }

  // 4. Service-Specific KPI Summary Cards (4-column strip)
  const kpiBoxes = buildKpiBoxesForReport(report);
  const kpiGap = 3;
  const kpiWidth = (contentWidth - kpiGap * 3) / 4;
  const kpiHeight = 23;
  ensureSpace(kpiHeight + 4);

  kpiBoxes.forEach((box, idx) => {
    const bx = marginX + idx * (kpiWidth + kpiGap);
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(226, 232, 240);
    doc.roundedRect(bx, y, kpiWidth, kpiHeight, 1.5, 1.5, 'FD');

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.8);
    doc.setTextColor(100, 116, 139);
    doc.text(doc.splitTextToSize(box.label, kpiWidth - 4).slice(0, 1), bx + 2.5, y + 4.4);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.2);
    doc.setTextColor(15, 23, 42);
    const valLines = doc.splitTextToSize(box.value, kpiWidth - 4).slice(0, 2);
    doc.text(valLines, bx + 2.5, y + 9.2);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.2);
    doc.setTextColor(71, 85, 105);
    const subLines = doc.splitTextToSize(box.subtext, kpiWidth - 4).slice(0, 2);
    doc.text(subLines, bx + 2.5, y + 16.5);
  });

  y += kpiHeight + 7;

  // 5. Subject Area Credit & GPA Breakdown Table
  ensureSpace(24);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(15, 23, 42);
  doc.text('Subject Area Credit & GPA Breakdown (CIP / SCED Classification)', marginX, y);
  y += 2.5;

  autoTable(doc, {
    startY: y,
    margin: { left: marginX, right: marginX, bottom: bottomReserve },
    head: [
      [
        'Subject Area Group',
        'System',
        'Courses',
        'Orig. Credits',
        `Conv. (${report.metrics.creditUnitLabel})`,
        'Subject GPA',
        'Local Grade',
      ],
    ],
    body: report.subjectBreakdown.map((g) => [
      g.subjectArea,
      g.classificationSystem,
      String(g.courseCount),
      g.totalOriginalCredits.toFixed(1),
      g.totalConvertedCredits.toFixed(1),
      g.subjectLocalGrade === NON_GRADED_PASS_LABEL ? '—' : g.subjectGpa4Scale.toFixed(2),
      g.subjectLocalGrade,
    ]),
    styles: {
      font: 'helvetica',
      fontSize: 7.8,
      cellPadding: 2.2,
      textColor: [15, 23, 42],
      lineColor: [226, 232, 240],
      lineWidth: 0.2,
    },
    headStyles: {
      fillColor: [15, 23, 42],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 7.5,
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252],
    },
    columnStyles: {
      2: { halign: 'right' },
      3: { halign: 'right' },
      4: { halign: 'right', fontStyle: 'bold' },
      5: { halign: 'right', fontStyle: 'bold', textColor: [29, 78, 216] },
      6: { halign: 'right' },
    },
  });

  y = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y) + 6;

  // Keep Page 1 as a clean WES / ZAB Executive Cover Statement — start detailed tables on Page 2
  const normalizedAudit = normalizeEligibilityAuditState(
    report.eligibilityAudit,
    report.targetCountry,
  );
  const shortlistMatrix = buildShortlistComparisonMatrix(report);

  if (normalizedAudit.includeInPdf && shortlistMatrix.rows.length > 0) {
    doc.addPage();
    y = 14;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(15, 23, 42);
    doc.text('University Shortlist Comparison Matrix (Auto-Ranked)', marginX, y);
    y += 4;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.8);
    doc.setTextColor(51, 65, 85);
    doc.text(
      `Evaluated ${shortlistMatrix.rows.length} target ${
        shortlistMatrix.rows.length === 1 ? 'program' : 'programs'
      } across native country grading scales, credit conversions, and subject ECTS prerequisites.`,
      marginX,
      y,
    );
    y += 3.5;

    autoTable(doc, {
      startY: y,
      margin: { left: marginX, right: marginX, bottom: bottomReserve },
      tableWidth: contentWidth,
      rowPageBreak: 'avoid',
      head: [
        [
          'Rank',
          'University & Program',
          'Subject Match',
          'Local Grade / Cutoff',
          'Language / IELTS',
          'Open & Deadline',
          'Risk Flags',
          'Verdict',
        ],
      ],
      body: shortlistMatrix.rows.map((row) => {
        const title =
          [row.item.universityName, row.item.programTitle]
            .filter((s) => s.trim().length > 0)
            .join('\n') || 'Target Program';
        const countryTag = `${row.countryProfile.countryName} (${row.countryProfile.countryCode})`;
        return [
          `#${row.rank}`,
          `${title}\n${countryTag}`,
          row.subjectMatchSummary,
          `${row.cutoffResult.comparisonDisplay}\n${row.countryProfile.creditConversionNote}`,
          `${formatLanguageSummary(row.item)}${
            row.item.submissionPortal ? `\n${row.item.submissionPortal}` : ''
          }`,
          `${formatTimelineSummary(row.item)}${
            row.item.intakeLabel ? `\n${row.item.intakeLabel}` : ''
          }`,
          row.riskFlags.length > 0 ? row.riskFlags.join(', ') : 'Clean Fit',
          `${row.readinessScore}%\n${row.verdictBadgeLabel}`,
        ];
      }),
      styles: {
        font: 'helvetica',
        fontSize: 6.7,
        cellPadding: 1.8,
        textColor: [15, 23, 42],
        lineColor: [226, 232, 240],
        lineWidth: 0.2,
        overflow: 'linebreak',
      },
      headStyles: {
        fillColor: [15, 23, 42],
        textColor: [255, 255, 255],
        fontStyle: 'bold',
        fontSize: 6.6,
      },
      alternateRowStyles: {
        fillColor: [248, 250, 252],
      },
      columnStyles: {
        0: { cellWidth: 9, halign: 'center', fontStyle: 'bold' },
        1: { cellWidth: 35 },
        2: { cellWidth: 25 },
        3: { cellWidth: 26 },
        4: { cellWidth: 25 },
        5: { cellWidth: 24 },
        6: { cellWidth: 19 },
        7: { cellWidth: 19, halign: 'right', fontStyle: 'bold' },
      },
    });

    y = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y) + 6;

    // Concise module scorecards for each shortlisted university
    for (const row of shortlistMatrix.rows) {
      if (row.scorecard.rows.length === 0) continue;

      ensureSpace(26);
      const title =
        [row.item.universityName, row.item.programTitle]
          .filter((s) => s.trim().length > 0)
          .join(' — ') || 'Target University';

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.8);
      doc.setTextColor(15, 23, 42);
      doc.text(
        `#${row.rank} ${title} (${row.countryProfile.countryName}) — ${row.readinessScore}% · ${row.verdictBadgeLabel}`,
        marginX,
        y,
      );
      y += 3.8;

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.4);
      doc.setTextColor(71, 85, 105);
      const detailLine = `Native Grade: ${row.countryProfile.primaryGradeLabel} (${row.countryProfile.secondaryGradeLabel}) · Credits: ${row.countryProfile.creditConversionNote} · Language: ${formatLanguageSummary(row.item)} · ${formatTimelineSummary(row.item)}`;
      const detailWrapped = doc.splitTextToSize(detailLine, contentWidth);
      doc.text(detailWrapped, marginX, y);
      y += detailWrapped.length * 3.4 + 1.5;

      autoTable(doc, {
        startY: y,
        margin: { left: marginX, right: marginX, bottom: bottomReserve },
        tableWidth: contentWidth,
        rowPageBreak: 'avoid',
        head: [
          [
            'Required Subject Area / Module',
            'Required ECTS',
            'Earned ECTS',
            'Surplus / Deficit',
            'Status',
          ],
        ],
        body: row.scorecard.rows.map((modRow) => {
          const matchedCount = modRow.matchedCourses.length;
          const countTag = `[${matchedCount} ${
            matchedCount === 1 ? 'Matched Course' : 'Matched Courses'
          }]`;
          const optionalCodes =
            normalizedAudit.showMatchedCoursesInPrint && matchedCount > 0
              ? `\n${modRow.matchedCourses
                  .map((c) => `${c.courseCode} (${c.convertedCredits.toFixed(2)} ECTS)`)
                  .join(', ')}`
              : '';
          return [
            `${modRow.requirement.subjectName}  ${countTag}${optionalCodes}`,
            modRow.requirement.requiredEcts.toFixed(1),
            modRow.earnedEcts.toFixed(1),
            modRow.deltaLabel,
            modRow.statusLabel,
          ];
        }),
        styles: {
          font: 'helvetica',
          fontSize: 7.2,
          cellPadding: 1.9,
          textColor: [15, 23, 42],
          lineColor: [226, 232, 240],
          lineWidth: 0.2,
          overflow: 'linebreak',
        },
        headStyles: {
          fillColor: [30, 41, 59],
          textColor: [255, 255, 255],
          fontStyle: 'bold',
          fontSize: 7.0,
        },
        alternateRowStyles: {
          fillColor: [248, 250, 252],
        },
        columnStyles: {
          0: { cellWidth: 74 },
          1: { cellWidth: 22, halign: 'right' },
          2: { cellWidth: 22, halign: 'right', fontStyle: 'bold' },
          3: { cellWidth: 42, halign: 'right' },
          4: { cellWidth: 22, halign: 'right', fontStyle: 'bold' },
        },
      });

      y = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y) + 6;
    }
  }

  // 6. Course-by-Course Transcript Breakdown Table (Start on fresh page to preserve Page 1 Executive Cover)
  doc.addPage();
  y = 14;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(15, 23, 42);
  doc.text('Course-by-Course Transcript Breakdown', marginX, y);
  y += 3.2;

  const uniqueCourseCount = Math.max(
    0,
    report.courses.length - (report.metrics.supersededCourseCount || 0),
  );

  autoTable(doc, {
    startY: y,
    margin: { left: marginX, right: marginX, bottom: bottomReserve },
    tableWidth: contentWidth,
    rowPageBreak: 'avoid',
    showFoot: 'lastPage',
    head: [
      [
        'Course Title & Code',
        'CIP / SCED',
        'Orig. Cr',
        report.metrics.creditUnitLabel === 'ECTS' ? 'ECTS' : 'Conv. Cr',
        'Orig. Grade',
        'Pts (4.0)',
        'Local Grade',
      ],
    ],
    body: report.courses.map((c) => {
      const nonGradedPass = !c.isSuperseded && isNonGradedPassCourse(c);
      return [
        `${c.courseTitle}\n${c.courseCode}${c.term ? ` · ${c.term}` : ''}${
          c.isCoreSubject ? ' · Core Major' : ''
        }${c.isSuperseded ? `\n[${c.supersededReason || 'Superseded / Not Counted in CGPA'}]` : ''}`,
        `${c.classificationSystem} ${c.classificationCode}\n${c.subjectArea}`,
        c.originalCredits.toFixed(1),
        c.isSuperseded ? '0.00' : c.convertedCredits.toFixed(2),
        c.originalGrade,
        nonGradedPass ? NON_GRADED_PASS_LABEL : c.gradePoints4Scale.toFixed(2),
        nonGradedPass ? NON_GRADED_PASS_LABEL : c.convertedLocalGrade,
      ];
    }),
    foot: [
      [
        `Totals & Cumulative Averages (${uniqueCourseCount} Unique Courses${
          report.metrics.supersededCourseCount > 0
            ? ` · ${report.metrics.supersededCourseCount} Superseded`
            : ''
        })`,
        '',
        report.metrics.totalUniqueCredits.toFixed(1),
        report.metrics.totalConvertedCredits.toFixed(1),
        '—',
        report.metrics.weightedGpa.toFixed(2),
        report.metrics.convertedLocalGradeLabel,
      ],
    ],
    styles: {
      font: 'helvetica',
      fontSize: 7.2,
      cellPadding: 2.0,
      textColor: [15, 23, 42],
      lineColor: [203, 213, 225],
      lineWidth: 0.2,
      overflow: 'linebreak',
    },
    headStyles: {
      fillColor: [15, 23, 42],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 7.0,
    },
    footStyles: {
      fillColor: [241, 245, 249],
      textColor: [15, 23, 42],
      fontStyle: 'bold',
      fontSize: 7.4,
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252],
    },
    didParseCell: (hookData) => {
      if (hookData.section === 'body') {
        const course = report.courses[hookData.row.index];
        if (course?.isSuperseded) {
          hookData.cell.styles.fillColor = [241, 245, 249];
          hookData.cell.styles.textColor = [100, 116, 139];
        } else if (course && isNonGradedPassCourse(course) && hookData.column.index >= 5) {
          hookData.cell.styles.textColor = [17, 94, 89];
          hookData.cell.styles.fontStyle = 'normal';
          hookData.cell.styles.fontSize = 6.6;
        }
      }
    },
    columnStyles: {
      0: { cellWidth: 59, overflow: 'linebreak' },
      1: { cellWidth: 35, overflow: 'linebreak' },
      2: { cellWidth: 13, halign: 'right', overflow: 'visible' },
      3: { cellWidth: 14, halign: 'right', fontStyle: 'bold', overflow: 'visible' },
      4: { cellWidth: 18, halign: 'center', fontStyle: 'bold', overflow: 'visible' },
      5: { cellWidth: 21, halign: 'right', fontStyle: 'bold', textColor: [13, 148, 136], overflow: 'linebreak' },
      6: { cellWidth: 22, halign: 'right', overflow: 'linebreak' },
    },
  });

  y = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y) + 7;

  // 7. Grading Methodology & Verified Sources
  ensureSpace(34);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(15, 23, 42);
  doc.text('Grading Scale, Conversion Methodology & References', marginX, y);
  y += 4.5;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.8);
  doc.setTextColor(51, 65, 85);

  const methodologyLines = [
    `Source Scale: ${report.gradingScaleSummary.sourceScaleName}`,
    `Target Scale: ${report.gradingScaleSummary.targetScaleName}`,
    `Conversion Formula: ${report.gradingScaleSummary.conversionFormulaUsed}`,
  ];
  if (report.evaluatorNotes) {
    methodologyLines.push(`Evaluator Notes: ${report.evaluatorNotes}`);
  }

  for (const line of methodologyLines) {
    const wrapped = doc.splitTextToSize(line, contentWidth);
    ensureSpace(wrapped.length * 3.8 + 2);
    doc.text(wrapped, marginX, y);
    y += wrapped.length * 3.8 + 1;
  }

  if (report.groundingSources.length > 0) {
    y += 1.5;
    ensureSpace(8);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(15, 23, 42);
    doc.text('Verified Recognition & Framework Sources:', marginX, y);
    y += 3.8;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.3);
    doc.setTextColor(29, 78, 216);
    for (const src of report.groundingSources) {
      const text = `${src.title} (${src.url})`;
      const wrapped = doc.splitTextToSize(text, contentWidth);
      ensureSpace(wrapped.length * 3.5 + 1);
      doc.text(wrapped, marginX, y);
      y += wrapped.length * 3.5 + 0.8;
    }
  }

  // 7b. Final Page: Student Executive Brief & Admission Roadmap (Clean 2-Column / Card Layout)
  const studentSummary = buildStudentExecutiveSummary(report);
  doc.addPage();
  y = 14;

  // Institutional Navy Header Banner with Teal Bottom Accent
  doc.setFillColor(15, 23, 42);
  doc.roundedRect(marginX, y, contentWidth, 13.5, 1.4, 1.4, 'F');
  doc.setFillColor(13, 148, 136);
  doc.rect(marginX, y + 12.2, contentWidth, 1.3, 'F');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.6);
  doc.setTextColor(94, 234, 212);
  doc.text('FINAL EXECUTIVE BRIEF & ADMISSION ROADMAP', marginX + 4, y + 3.8);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(255, 255, 255);
  doc.text(studentSummary.heading, marginX + 4, y + 8.3);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.0);
  doc.setTextColor(203, 213, 225);
  doc.text(studentSummary.subheading, marginX + 4, y + 11.4);
  y += 16.5;

  // Block 1: Crisp 3-Column Profile Snapshot Table
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.4);
  doc.setTextColor(15, 23, 42);
  doc.text('1. 30-Second Profile Snapshot Table', marginX, y);
  y += 2;

  autoTable(doc, {
    startY: y,
    margin: { left: marginX, right: marginX, bottom: bottomReserve },
    tableWidth: contentWidth,
    rowPageBreak: 'avoid',
    head: [['Profile Dimension', 'Verified Standing', 'Plain-English Interpretation']],
    body: studentSummary.profileSnapshot.map((row) => [
      row.metric,
      row.standing,
      row.detail,
    ]),
    styles: {
      font: 'helvetica',
      fontSize: 7.3,
      cellPadding: 2.1,
      textColor: [30, 41, 59],
      lineColor: [203, 213, 225],
      lineWidth: 0.2,
      overflow: 'linebreak',
    },
    headStyles: {
      fillColor: [15, 23, 42],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 7.2,
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252],
    },
    columnStyles: {
      0: { cellWidth: 35, fontStyle: 'bold', textColor: [15, 23, 42] },
      1: { cellWidth: 46, fontStyle: 'bold', textColor: [13, 148, 136] },
      2: { cellWidth: 101 },
    },
  });

  y = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y) + 5;

  // Block 2: Full-width Strongest Subjects & Best-Fit Majors Card (Sequential 1 -> 2 -> 3 -> 4)
  const cardPad = 4;
  const fullInnerW = contentWidth - cardPad * 2;
  const cardLineH = 3.45;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.3);
  const subjectsTagLine =
    studentSummary.strongestSubjects.items.length > 0
      ? studentSummary.strongestSubjects.items
          .map((i) => `${i.subjectArea} (${i.creditsLabel})`)
          .join(' · ')
      : '';
  const subjectsTagWrapped = subjectsTagLine
    ? doc.splitTextToSize(subjectsTagLine, fullInnerW)
    : [];
  const block2BodyLines = doc.splitTextToSize(
    studentSummary.strongestSubjects.explanation,
    fullInnerW,
  );
  const block2H =
    9.5 +
    (subjectsTagWrapped.length > 0 ? subjectsTagWrapped.length * 3.3 + 2 : 0) +
    block2BodyLines.length * cardLineH +
    2.5;

  ensureSpace(block2H + 4);
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.25);
  doc.roundedRect(marginX, y, contentWidth, block2H, 1.4, 1.4, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.0);
  doc.setTextColor(15, 23, 42);
  doc.text('2. Strongest Subject Areas & Best-Fit Majors', marginX + cardPad, y + 5.2);

  let b2y = y + 9.4;
  if (subjectsTagWrapped.length > 0) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.1);
    doc.setTextColor(13, 148, 136);
    doc.text(subjectsTagWrapped, marginX + cardPad, b2y);
    b2y += subjectsTagWrapped.length * 3.3 + 2;
  }
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.3);
  doc.setTextColor(51, 65, 85);
  doc.text(block2BodyLines, marginX + cardPad, b2y);

  y += block2H + 4.5;

  // Block 3: Shortlisted Universities Action Plan (Clean Indented Sub-Bullets)
  const bulletW = contentWidth - 11;
  const subBulletW = contentWidth - 15;
  const lineH = 3.45;
  const planBlocks: Array<{ tierLabel: string; color: [number, number, number]; bullets: string[][] }> =
    [];

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.4);

  if (studentSummary.portfolioStrategy.hasShortlist) {
    const pushTier = (
      tierLabel: string,
      color: [number, number, number],
      items: typeof studentSummary.portfolioStrategy.safeApplications,
    ) => {
      const bullets =
        items.length > 0
          ? items.map((i) =>
              doc.splitTextToSize(
                `• ${i.label} · ${i.score}% · ${i.languageSummary} · ${i.deadlineSummary}`,
                subBulletW,
              ),
            )
          : [doc.splitTextToSize('• None in this tier.', subBulletW)];
      planBlocks.push({ tierLabel, color, bullets });
    };

    pushTier(
      'Priority Apply — Safe Zone (90%+)',
      [6, 95, 70],
      studentSummary.portfolioStrategy.safeApplications,
    );
    pushTier(
      'Apply with Supporting Proof — Borderline (65%–89%)',
      [146, 64, 14],
      studentSummary.portfolioStrategy.borderlineApplications,
    );
    pushTier(
      'Skip / Save Fee — High Risk (<65%)',
      [153, 27, 27],
      studentSummary.portfolioStrategy.notRecommendedApplications,
    );
  } else {
    planBlocks.push({
      tierLabel: 'Shortlist Status',
      color: [15, 23, 42],
      bullets: [
        doc.splitTextToSize(
          '• Add target university URLs or prerequisites in the Shortlist Matcher to generate Priority / Borderline / High-Risk action guidance with IELTS and deadline reminders.',
          bulletW,
        ),
      ],
    });
  }

  const planCardH =
    10 +
    planBlocks.reduce(
      (acc, block) =>
        acc +
        4.2 +
        block.bullets.reduce((bAcc, lines) => bAcc + lines.length * lineH + 1.0, 0) +
        1.8,
      0,
    );

  ensureSpace(planCardH + 4);
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.25);
  doc.roundedRect(marginX, y, contentWidth, planCardH, 1.4, 1.4, 'FD');

  let py = y + 5.2;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.0);
  doc.setTextColor(15, 23, 42);
  doc.text('3. Shortlisted Universities Action Plan (Deadlines & IELTS)', marginX + cardPad, py);
  py += 4.6;

  for (const block of planBlocks) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.4);
    doc.setTextColor(block.color[0], block.color[1], block.color[2]);
    doc.text(block.tierLabel, marginX + cardPad, py);
    py += 3.8;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.3);
    doc.setTextColor(30, 41, 59);
    for (const lines of block.bullets) {
      doc.text(lines, marginX + 8, py);
      py += lines.length * lineH + 1.0;
    }
    py += 1.4;
  }

  y += planCardH + 4.5;

  // Block 4: Mandatory 3-Step Pre-Submission Checklist (Always rendered AFTER Block 3)
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.3);
  const block4ItemsWrapped = studentSummary.checklist.map((item) =>
    doc.splitTextToSize(`• ${item.title}: ${item.detail}`, fullInnerW),
  );
  const block4H =
    9.5 +
    block4ItemsWrapped.reduce((acc, lines) => acc + lines.length * cardLineH + 1.5, 0) +
    2;

  ensureSpace(block4H + 4);
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.25);
  doc.roundedRect(marginX, y, contentWidth, block4H, 1.4, 1.4, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.0);
  doc.setTextColor(15, 23, 42);
  doc.text('4. Mandatory 3-Step Pre-Submission Checklist', marginX + cardPad, y + 5.2);

  let b4y = y + 9.4;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.3);
  doc.setTextColor(51, 65, 85);
  for (const lines of block4ItemsWrapped) {
    doc.text(lines, marginX + cardPad, b4y);
    b4y += lines.length * cardLineH + 1.5;
  }

  y += block4H + 5.5;

  // 8. Official Signature, Verification Seal & Advisory Disclaimer — Rendered ONCE at End of Report
  const disclaimerText =
    'Advisory Disclaimer: Independent academic equivalency assessment prepared for informational, admissions advisory, and preliminary credit analysis purposes. Final admission, degree recognition, and credit transfer decisions remain the sole authority of the receiving university, ministry, or licensing body.';
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.8);
  const discLines = doc.splitTextToSize(disclaimerText, contentWidth - 8);
  const customFooterLines = profile.customFooterText
    ? doc.splitTextToSize(profile.customFooterText, contentWidth - 8).slice(0, 2)
    : [];
  const signBlockH = 14 + customFooterLines.length * 3.4 + discLines.length * 3.1 + 3;

  ensureSpace(signBlockH + 4);
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.3);
  doc.roundedRect(marginX, y, contentWidth, signBlockH, 1.4, 1.4, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.5);
  doc.setTextColor(100, 116, 139);
  doc.text('OFFICIAL EVALUATOR SIGN-OFF', marginX + 4, y + 4.4);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.2);
  doc.setTextColor(15, 23, 42);
  const counselorLine = `${profile.counselorName || 'Ali Daraz'}${
    profile.counselorTitle ? ` — ${profile.counselorTitle}` : ''
  }`;
  doc.text(counselorLine, marginX + 4, y + 8.6);

  const footerSeal = `${profile.organizationName || 'Zynome Scholar'} · Verified Record ${report.id}`;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.8);
  const fSealW = Math.min(72, doc.getTextWidth(footerSeal) + 6);
  const fSealX = marginX + contentWidth - 4 - fSealW;
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(13, 148, 136);
  doc.setLineWidth(0.35);
  doc.roundedRect(fSealX, y + 3.2, fSealW, 5.8, 1, 1, 'FD');
  doc.setTextColor(15, 23, 42);
  doc.text(footerSeal, fSealX + fSealW / 2, y + 7.0, { align: 'center' });

  doc.setDrawColor(226, 232, 240);
  doc.setLineWidth(0.2);
  doc.line(marginX + 4, y + 11, marginX + contentWidth - 4, y + 11);

  let fy = y + 14.5;
  if (customFooterLines.length > 0) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.2);
    doc.setTextColor(51, 65, 85);
    doc.text(customFooterLines, marginX + 4, fy);
    fy += customFooterLines.length * 3.4 + 1.5;
  }

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.8);
  doc.setTextColor(100, 116, 139);
  doc.text(discLines, marginX + 4, fy);

  // 9. Sleek 1-Line Running Footer on EVERY Page
  const totalPages = doc.getNumberOfPages();
  const runningFooterY = pageHeight - 10.5;

  for (let i = 1; i <= totalPages; i += 1) {
    doc.setPage(i);
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.25);
    doc.line(marginX, runningFooterY - 3, pageWidth - marginX, runningFooterY - 3);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.2);
    doc.setTextColor(71, 85, 105);
    doc.text(
      `${profile.organizationName || 'Zynome Scholar'} · Credential Intelligence by Zynome Core · Evaluation ID: ${report.id}`,
      marginX,
      runningFooterY + 0.5,
    );
    doc.text(`Page ${i} of ${totalPages}`, pageWidth - marginX, runningFooterY + 0.5, {
      align: 'right',
    });
  }

  return doc;
}

export function exportReportToPdf(
  report: EvaluationReport,
  profile: ProfileSettings,
): string {
  const doc = generateEvaluationPdf(report, profile);
  const filename = buildPdfFilename(report);
  doc.save(filename);
  return filename;
}
