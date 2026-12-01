import test from 'node:test';
import assert from 'node:assert/strict';
import {
  JPEG_QUALITY,
  LARGE_PDF_THRESHOLD_BYTES,
  MAX_CANVAS_WIDTH_PX,
  MIN_EXTRACTED_TEXT_CHARS,
  MOBILE_IMAGE_OPTIMIZE_THRESHOLD_BYTES,
  cleanExtractedPdfText,
  computeScaledCanvasDimensions,
  estimateBase64ByteLength,
  shouldOptimizeImage,
  shouldOptimizePdf,
} from './pdfOptimizer';

test('shouldOptimizePdf triggers text-first extraction for EVERY PDF regardless of file size', () => {
  assert.equal(MIN_EXTRACTED_TEXT_CHARS, 150);
  assert.equal(shouldOptimizePdf('application/pdf', 'transcript.pdf', LARGE_PDF_THRESHOLD_BYTES + 1), true);
  assert.equal(shouldOptimizePdf('', 'Scan_14MB.PDF', 14.5 * 1024 * 1024), true);
  assert.equal(shouldOptimizePdf('application/pdf', 'small_250kb_dmc.pdf', 250 * 1024), true);
  assert.equal(shouldOptimizePdf('application/pdf', 'empty.pdf', 0), false);
  assert.equal(shouldOptimizePdf('image/png', 'scan.png', 5 * 1024 * 1024), false);
});

test('shouldOptimizeImage triggers for high-res mobile DMC photos (JPG/PNG/WEBP) above threshold at 900px/0.62 JPEG', () => {
  assert.equal(MAX_CANVAS_WIDTH_PX, 900);
  assert.equal(JPEG_QUALITY, 0.62);
  assert.equal(shouldOptimizeImage('image/jpeg', 'Sem3_DMC.jpg', 2.4 * 1024 * 1024), true);
  assert.equal(shouldOptimizeImage('image/png', 'Sem4_DMC.png', MOBILE_IMAGE_OPTIMIZE_THRESHOLD_BYTES + 10), true);
  assert.equal(shouldOptimizeImage('image/webp', 'Sem5_DMC.webp', 350 * 1024), true);
  assert.equal(shouldOptimizeImage('image/jpeg', 'tiny_thumb.jpg', 60 * 1024), false);
  assert.equal(shouldOptimizeImage('application/pdf', 'Sem1.pdf', 500 * 1024), false);
});

test('computeScaledCanvasDimensions applies 1.2x scale and clamps width to 900px by default', () => {
  // Standard A4 portrait (595 x 842 pt) at 1.2x -> 714 x 1010 (under 900px max)
  const a4 = computeScaledCanvasDimensions(595, 842);
  assert.equal(a4.width, 714);
  assert.equal(a4.height, 1010);
  assert.equal(a4.effectiveScale, 1.2);

  // Oversized high-DPI scanned page (2400 x 3200) -> clamped strictly to width 900px
  const hiDpi = computeScaledCanvasDimensions(2400, 3200);
  assert.equal(hiDpi.width, 900);
  assert.equal(hiDpi.height, 1200);
  assert.equal(hiDpi.effectiveScale, 0.375);
});

test('cleanExtractedPdfText normalizes whitespace, labels pages, and caps length cleanly', () => {
  const text = cleanExtractedPdfText(
    ['   BS Computer   Science   CGPA: 3.60  ', '', '  Algorithms   A   3 Cr  '],
    500,
  );
  assert.match(text, /--- Page 1 ---/);
  assert.match(text, /BS Computer Science CGPA: 3\.60/);
  assert.match(text, /--- Page 3 ---/);

  const capped = cleanExtractedPdfText(['A'.repeat(400)], 120);
  assert.equal(capped.length, 120);
});

test('estimateBase64ByteLength accurately computes decoded payload byte size', () => {
  // "Hello World" in base64 is "SGVsbG8gV29ybGQ=" (11 bytes)
  assert.equal(estimateBase64ByteLength('SGVsbG8gV29ybGQ='), 11);
  assert.equal(estimateBase64ByteLength(''), 0);
});
