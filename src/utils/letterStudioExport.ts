import { jsPDF } from 'jspdf';
import type { GeneratedUniversityLetter, LetterFormat } from '../types/letterStudio';

const FORMAT_FILENAME_PREFIX: Record<LetterFormat, string> = {
  'motivation-letter': 'Motivation_Letter',
  sop: 'Statement_of_Purpose',
  'cover-letter': 'Cover_Letter',
};

function sanitizePart(raw: string): string {
  return (
    raw
      .trim()
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'Document'
  );
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function buildLetterFilename(
  letter: GeneratedUniversityLetter,
  extension: 'doc' | 'pdf',
): string {
  const prefix = FORMAT_FILENAME_PREFIX[letter.format] || 'Letter';
  const student = sanitizePart(letter.contactHeader.fullName || 'Applicant');
  const uni = sanitizePart(letter.universityName || 'University');
  return `${prefix}_${student}_${uni}.${extension}`;
}

/**
 * Clean plain-text letter ready for direct clipboard paste into university portals.
 * Contains ZERO third-party branding or watermarks.
 */
export function buildCleanPlainTextLetter(letter: GeneratedUniversityLetter): string {
  const lines: string[] = [];
  const { fullName, email, phone, location, dateLabel } = letter.contactHeader;

  if (fullName.trim()) lines.push(fullName.trim());
  const contactLine = [location.trim(), phone.trim(), email.trim()]
    .filter(Boolean)
    .join(' | ');
  if (contactLine) lines.push(contactLine);
  if (dateLabel.trim()) {
    lines.push('');
    lines.push(dateLabel.trim());
  }

  if (letter.addresseeBlock.trim()) {
    lines.push('');
    lines.push(letter.addresseeBlock.trim());
  }

  if (letter.subjectLine.trim()) {
    lines.push('');
    lines.push(`Subject: ${letter.subjectLine.trim()}`);
  }

  if (letter.salutation.trim()) {
    lines.push('');
    lines.push(letter.salutation.trim());
  }

  if (letter.body.trim()) {
    lines.push('');
    lines.push(letter.body.trim());
  }

  if (letter.signOff.trim()) {
    lines.push('');
    lines.push(letter.signOff.trim());
  }

  return lines.join('\n');
}

/**
 * Clean Word-compatible HTML (.doc) formatted in formal academic Times New Roman / Georgia 11pt.
 * Strictly ZERO Zynome Scholar branding or watermark for direct Uni-Assist / university portal upload.
 */
export function buildCleanWordDocHtml(letter: GeneratedUniversityLetter): string {
  const { fullName, email, phone, location, dateLabel } = letter.contactHeader;
  const contactParts = [location.trim(), phone.trim(), email.trim()].filter(Boolean);
  const paragraphs = letter.body
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);
  const addresseeLines = letter.addresseeBlock
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  const signOffLines = letter.signOff
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  return `<!DOCTYPE html>
<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" lang="en">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(letter.subjectLine || `${letter.universityName} Application Letter`)}</title>
  <style>
    @page {
      size: A4 portrait;
      margin: 25.4mm 25.4mm 25.4mm 25.4mm;
    }
    body {
      font-family: Georgia, "Times New Roman", serif;
      font-size: 11pt;
      line-height: 1.5;
      color: #111827;
      margin: 0;
    }
    .header-block {
      border-bottom: 1pt solid #334155;
      padding-bottom: 8pt;
      margin-bottom: 14pt;
    }
    .applicant-name {
      font-size: 14pt;
      font-weight: bold;
      color: #0f172a;
      margin: 0 0 3pt 0;
    }
    .contact-meta {
      font-size: 9.5pt;
      color: #475569;
      margin: 0;
    }
    .date-line {
      text-align: right;
      font-size: 10.5pt;
      margin: 0 0 12pt 0;
    }
    .addressee {
      margin: 0 0 14pt 0;
      line-height: 1.4;
    }
    .subject {
      font-weight: bold;
      font-size: 11pt;
      margin: 0 0 12pt 0;
      color: #0f172a;
    }
    .salutation {
      margin: 0 0 10pt 0;
    }
    p.body-para {
      margin: 0 0 10pt 0;
      text-align: justify;
    }
    .signoff {
      margin-top: 16pt;
      line-height: 1.5;
    }
  </style>
</head>
<body>
  <div class="header-block">
    <p class="applicant-name">${escapeHtml(fullName || 'Applicant')}</p>
    ${
      contactParts.length > 0
        ? `<p class="contact-meta">${escapeHtml(contactParts.join('  ·  '))}</p>`
        : ''
    }
  </div>

  ${dateLabel.trim() ? `<p class="date-line">${escapeHtml(dateLabel.trim())}</p>` : ''}

  ${
    addresseeLines.length > 0
      ? `<div class="addressee">${addresseeLines.map((l) => escapeHtml(l)).join('<br/>')}</div>`
      : ''
  }

  ${
    letter.subjectLine.trim()
      ? `<p class="subject">Subject: ${escapeHtml(letter.subjectLine.trim())}</p>`
      : ''
  }

  ${
    letter.salutation.trim()
      ? `<p class="salutation">${escapeHtml(letter.salutation.trim())}</p>`
      : ''
  }

  ${paragraphs.map((p) => `<p class="body-para">${escapeHtml(p).replace(/\n/g, '<br/>')}</p>`).join('\n  ')}

  ${
    signOffLines.length > 0
      ? `<div class="signoff">${signOffLines.map((l) => escapeHtml(l)).join('<br/>')}</div>`
      : ''
  }
</body>
</html>`;
}

export function downloadCleanWordDoc(letter: GeneratedUniversityLetter): string {
  const html = buildCleanWordDocHtml(letter);
  const blob = new Blob(['\ufeff', html], {
    type: 'application/msword;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const filename = buildLetterFilename(letter, 'doc');
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return filename;
}

/**
 * Generates a clean portal-ready A4 PDF in academic Times 11pt with the applicant's formal
 * letterhead and ZERO Zynome Scholar branding or watermark.
 */
export function generateCleanLetterPdf(letter: GeneratedUniversityLetter): jsPDF {
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  const pageWidth = 210;
  const pageHeight = 297;
  const marginX = 24;
  const marginTop = 22;
  const marginBottom = 22;
  const contentWidth = pageWidth - marginX * 2;
  let y = marginTop;

  const ensureSpace = (neededMm: number) => {
    if (y + neededMm > pageHeight - marginBottom) {
      doc.addPage();
      y = marginTop;
    }
  };

  // Formal Applicant Letterhead (NO third-party branding)
  const { fullName, email, phone, location, dateLabel } = letter.contactHeader;
  doc.setFont('times', 'bold');
  doc.setFontSize(14);
  doc.setTextColor(15, 23, 42);
  doc.text((fullName || 'Applicant').trim(), marginX, y);
  y += 5.5;

  const contactLine = [location.trim(), phone.trim(), email.trim()]
    .filter(Boolean)
    .join('  |  ');
  if (contactLine) {
    doc.setFont('times', 'normal');
    doc.setFontSize(9.5);
    doc.setTextColor(71, 85, 105);
    doc.text(contactLine, marginX, y);
    y += 4.5;
  }

  doc.setDrawColor(51, 65, 85);
  doc.setLineWidth(0.35);
  doc.line(marginX, y, pageWidth - marginX, y);
  y += 7;

  // Date (right-aligned)
  if (dateLabel.trim()) {
    doc.setFont('times', 'normal');
    doc.setFontSize(10.5);
    doc.setTextColor(30, 41, 59);
    doc.text(dateLabel.trim(), pageWidth - marginX, y, { align: 'right' });
    y += 7;
  }

  // Addressee Block
  const addresseeLines = letter.addresseeBlock
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  if (addresseeLines.length > 0) {
    doc.setFont('times', 'normal');
    doc.setFontSize(10.5);
    doc.setTextColor(15, 23, 42);
    for (const line of addresseeLines) {
      const wrapped = doc.splitTextToSize(line, contentWidth);
      ensureSpace(wrapped.length * 4.8);
      doc.text(wrapped, marginX, y);
      y += wrapped.length * 4.8;
    }
    y += 4;
  }

  // Subject Line
  if (letter.subjectLine.trim()) {
    doc.setFont('times', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(15, 23, 42);
    const subjLines = doc.splitTextToSize(`Subject: ${letter.subjectLine.trim()}`, contentWidth);
    ensureSpace(subjLines.length * 5.2 + 3);
    doc.text(subjLines, marginX, y);
    y += subjLines.length * 5.2 + 3.5;
  }

  // Salutation
  if (letter.salutation.trim()) {
    doc.setFont('times', 'normal');
    doc.setFontSize(11);
    doc.setTextColor(17, 24, 39);
    ensureSpace(6);
    doc.text(letter.salutation.trim(), marginX, y);
    y += 6.5;
  }

  // Body Paragraphs
  doc.setFont('times', 'normal');
  doc.setFontSize(11);
  doc.setTextColor(17, 24, 39);
  const paragraphs = letter.body
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);

  for (const para of paragraphs) {
    const wrapped = doc.splitTextToSize(para, contentWidth);
    const blockHeight = wrapped.length * 5.2 + 3.8;
    ensureSpace(Math.min(blockHeight, 24));
    for (const line of wrapped) {
      ensureSpace(5.4);
      doc.text(line, marginX, y);
      y += 5.2;
    }
    y += 3.5;
  }

  // Sign-off
  const signOffLines = letter.signOff
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  if (signOffLines.length > 0) {
    ensureSpace(signOffLines.length * 5.6 + 6);
    y += 2;
    doc.setFont('times', 'normal');
    doc.setFontSize(11);
    doc.setTextColor(15, 23, 42);
    signOffLines.forEach((line, idx) => {
      if (idx === signOffLines.length - 1) {
        doc.setFont('times', 'bold');
      }
      doc.text(line, marginX, y);
      y += idx === 0 ? 7.5 : 5.2;
    });
  }

  return doc;
}

export function exportCleanLetterPdf(letter: GeneratedUniversityLetter): string {
  const doc = generateCleanLetterPdf(letter);
  const filename = buildLetterFilename(letter, 'pdf');
  doc.save(filename);
  return filename;
}
