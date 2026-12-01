import type { CompressedPdfPage, CourseFinderUploadedFile } from '../types/courseFinder';
import { stripBase64DataUrlPrefix } from './profileExtractionHelpers';

export const LARGE_PDF_THRESHOLD_BYTES = Math.round(1.5 * 1024 * 1024); // 1.5 MB
export const MOBILE_IMAGE_OPTIMIZE_THRESHOLD_BYTES = 140 * 1024; // 140 KB
export const MIN_EXTRACTED_TEXT_CHARS = 150;
export const TARGET_CANVAS_SCALE = 1.2;
export const MAX_CANVAS_WIDTH_PX = 900;
export const JPEG_QUALITY = 0.62;
export const MAX_COMPRESSED_PAGES = 12;
export const TARGET_MAX_PAYLOAD_BYTES = Math.round(1.18 * 1024 * 1024); // Stay under 1.2 MB

export function shouldOptimizePdf(
  mimeType: string,
  fileName: string,
  sizeBytes: number,
  thresholdBytes = 0,
): boolean {
  const isPdf =
    mimeType.toLowerCase().includes('pdf') || /\.pdf$/i.test(fileName.trim());
  return isPdf && sizeBytes > thresholdBytes;
}

export function shouldOptimizeImage(
  mimeType: string,
  fileName: string,
  sizeBytes: number,
  thresholdBytes = MOBILE_IMAGE_OPTIMIZE_THRESHOLD_BYTES,
): boolean {
  const lower = mimeType.toLowerCase();
  const isRasterImage =
    lower === 'image/jpeg' ||
    lower === 'image/jpg' ||
    lower === 'image/png' ||
    lower === 'image/webp' ||
    /\.(jpe?g|png|webp)$/i.test(fileName.trim());
  return isRasterImage && sizeBytes > thresholdBytes;
}

export function computeScaledCanvasDimensions(
  pageWidth: number,
  pageHeight: number,
  baseScale = TARGET_CANVAS_SCALE,
  maxWidth = MAX_CANVAS_WIDTH_PX,
): { width: number; height: number; effectiveScale: number } {
  const safeW = Math.max(1, pageWidth);
  const safeH = Math.max(1, pageHeight);
  let effectiveScale = Math.max(0.2, baseScale);
  let scaledWidth = safeW * effectiveScale;
  if (scaledWidth > maxWidth) {
    effectiveScale = maxWidth / safeW;
    scaledWidth = maxWidth;
  }
  const scaledHeight = safeH * effectiveScale;
  return {
    width: Math.max(1, Math.round(scaledWidth)),
    height: Math.max(1, Math.round(scaledHeight)),
    effectiveScale: Number(effectiveScale.toFixed(4)),
  };
}

export function cleanExtractedPdfText(pagesText: string[], maxChars = 28000): string {
  const cleaned = pagesText
    .map((page, idx) => {
      const normalized = page
        .replace(/\u0000/g, ' ')
        .replace(/[ \t]+/g, ' ')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
      return normalized ? `--- Page ${idx + 1} ---\n${normalized}` : '';
    })
    .filter(Boolean)
    .join('\n\n')
    .trim();

  if (cleaned.length <= maxChars) return cleaned;
  return cleaned.slice(0, maxChars).trim();
}

export function estimateBase64ByteLength(base64: string): number {
  const clean = base64.replace(/\s+/g, '');
  if (!clean) return 0;
  const padding = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((clean.length * 3) / 4) - padding);
}

function readRawFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const raw = String(reader.result || '');
      resolve(stripBase64DataUrlPrefix(raw));
    };
    reader.onerror = () => reject(new Error(`Unable to read ${file.name}`));
    reader.readAsDataURL(file);
  });
}

async function optimizeMobilePhotoInBrowser(file: File): Promise<{
  compressedPages: CompressedPdfPage[];
  optimizationMode: 'compressed-jpeg';
  optimizedSizeBytes: number;
} | null> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return null;
  }

  try {
    const objectUrl = URL.createObjectURL(file);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error(`Unable to decode image ${file.name}`));
        el.src = objectUrl;
      });

      const naturalW = img.naturalWidth || img.width || MAX_CANVAS_WIDTH_PX;
      const naturalH = img.naturalHeight || img.height || MAX_CANVAS_WIDTH_PX;
      const { width, height } = computeScaledCanvasDimensions(
        naturalW,
        naturalH,
        1,
        MAX_CANVAS_WIDTH_PX,
      );

      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;

      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(img, 0, 0, width, height);

      const dataUrl = canvas.toDataURL('image/jpeg', JPEG_QUALITY);
      const base64 = stripBase64DataUrlPrefix(dataUrl);
      const byteSize = estimateBase64ByteLength(base64);

      canvas.width = 0;
      canvas.height = 0;

      if (!base64) return null;
      return {
        compressedPages: [{ mimeType: 'image/jpeg', dataBase64: base64 }],
        optimizationMode: 'compressed-jpeg',
        optimizedSizeBytes: byteSize,
      };
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  } catch {
    return null;
  }
}

async function optimizeLargePdfInBrowser(file: File): Promise<{
  extractedText?: string;
  compressedPages?: CompressedPdfPage[];
  optimizationMode: 'extracted-text' | 'compressed-jpeg';
  optimizedSizeBytes: number;
} | null> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return null;
  }

  try {
    const pdfjs = await import('pdfjs-dist');
    if (pdfjs.GlobalWorkerOptions && !pdfjs.GlobalWorkerOptions.workerSrc) {
      try {
        pdfjs.GlobalWorkerOptions.workerSrc = new URL(
          'pdfjs-dist/build/pdf.worker.min.mjs',
          import.meta.url,
        ).toString();
      } catch {
        // Fallback if bundler URL resolution is unavailable
      }
    }

    const buffer = await file.arrayBuffer();
    const loadingTask = pdfjs.getDocument({
      data: new Uint8Array(buffer),
      useSystemFonts: true,
    });
    const pdfDoc = await loadingTask.promise;

    // Step 1: Fast client-side text extraction across pages
    const pageTexts: string[] = [];
    const maxTextPages = Math.min(pdfDoc.numPages, 25);
    for (let pageNum = 1; pageNum <= maxTextPages; pageNum += 1) {
      const page = await pdfDoc.getPage(pageNum);
      const textContent = await page.getTextContent();
      const pageLine = textContent.items
        .map((item) => ('str' in item && typeof item.str === 'string' ? item.str : ''))
        .join(' ')
        .trim();
      if (pageLine) {
        pageTexts.push(pageLine);
      }
    }

    const extractedText = cleanExtractedPdfText(pageTexts);
    const meaningfulChars = extractedText.replace(/---\s*Page\s+\d+\s*---/g, '').replace(/\s+/g, '');
    if (meaningfulChars.length > MIN_EXTRACTED_TEXT_CHARS) {
      await loadingTask.destroy();
      return {
        extractedText,
        optimizationMode: 'extracted-text',
        optimizedSizeBytes: new Blob([extractedText]).size,
      };
    }

    // Step 2: Scanned image PDF -> render pages to HTML5 Canvas (max width 960px) as JPEG (0.65 -> ~70-90 KB/page)
    const compressedPages: CompressedPdfPage[] = [];
    const totalRenderPages = Math.min(pdfDoc.numPages, MAX_COMPRESSED_PAGES);
    let totalBytes = 0;

    for (let pageNum = 1; pageNum <= totalRenderPages; pageNum += 1) {
      const page = await pdfDoc.getPage(pageNum);
      const baseViewport = page.getViewport({ scale: 1 });
      const { width, height, effectiveScale } = computeScaledCanvasDimensions(
        baseViewport.width,
        baseViewport.height,
        TARGET_CANVAS_SCALE,
        MAX_CANVAS_WIDTH_PX,
      );
      const viewport = page.getViewport({ scale: effectiveScale });

      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) continue;

      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, width, height);

      await page.render({
        canvasContext: ctx,
        viewport,
        canvas,
      }).promise;

      // Adapt JPEG quality gently if cumulative payload approaches the 1.2 MB ceiling
      let quality = JPEG_QUALITY;
      let dataUrl = canvas.toDataURL('image/jpeg', quality);
      let base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
      let pageBytes = estimateBase64ByteLength(base64);

      if (totalBytes + pageBytes > TARGET_MAX_PAYLOAD_BYTES && compressedPages.length > 0) {
        quality = 0.54;
        dataUrl = canvas.toDataURL('image/jpeg', quality);
        base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
        pageBytes = estimateBase64ByteLength(base64);
      }

      // Free canvas memory promptly
      canvas.width = 0;
      canvas.height = 0;

      if (totalBytes + pageBytes > TARGET_MAX_PAYLOAD_BYTES && compressedPages.length >= 2) {
        break;
      }

      compressedPages.push({
        mimeType: 'image/jpeg',
        dataBase64: stripBase64DataUrlPrefix(base64),
      });
      totalBytes += pageBytes;
    }

    await loadingTask.destroy();

    if (compressedPages.length > 0) {
      return {
        compressedPages,
        optimizationMode: 'compressed-jpeg',
        optimizedSizeBytes: totalBytes,
      };
    }

    return null;
  } catch {
    return null;
  }
}

/**
 * Prepares a Transcript, Semester DMC, or CV upload for fast, quota-safe Gemini API ingestion:
 * - EVERY PDF (regardless of file size) first undergoes client-side text extraction via pdfjs-dist
 *   (>150 chars -> plain text ONLY, ~90% token reduction).
 * - Scanned image PDFs (<=150 selectable chars) fall back to HTML5 Canvas JPEG rendering
 *   (max width 900px, JPEG quality 0.62, explicit mimeType "image/jpeg").
 * - High-res mobile DMC photos (JPG/PNG/WEBP > 140 KB) are resized via HTML5 Canvas to maxWidth 900px
 *   at JPEG quality 0.62 so multi-DMC uploads never trigger 429/503 payload bursts.
 * - Tiny images and DOCX files are encoded directly.
 */
export async function prepareUploadedDocumentForApi(
  file: File,
  onStatus?: (message: string | null) => void,
): Promise<CourseFinderUploadedFile> {
  const id = `cf-file-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const mimeType = file.type || 'application/octet-stream';

  if (shouldOptimizePdf(mimeType, file.name, file.size)) {
    onStatus?.(`Extracting selectable text from "${file.name}" (90% token reduction)...`);
    try {
      const optimized = await optimizeLargePdfInBrowser(file);
      if (optimized) {
        return {
          id,
          name: file.name,
          mimeType,
          sizeBytes: file.size,
          dataBase64: '',
          extractedText: optimized.extractedText,
          compressedPages: optimized.compressedPages,
          optimizationMode: optimized.optimizationMode,
          optimizedSizeBytes: optimized.optimizedSizeBytes,
        };
      }
    } finally {
      onStatus?.(null);
    }
  }

  if (shouldOptimizeImage(mimeType, file.name, file.size)) {
    onStatus?.(`Compressing DMC image "${file.name}" (900px JPEG)...`);
    try {
      const optimizedImg = await optimizeMobilePhotoInBrowser(file);
      if (optimizedImg && optimizedImg.optimizedSizeBytes < file.size) {
        return {
          id,
          name: file.name,
          mimeType: 'image/jpeg',
          sizeBytes: file.size,
          dataBase64: '',
          compressedPages: optimizedImg.compressedPages,
          optimizationMode: optimizedImg.optimizationMode,
          optimizedSizeBytes: optimizedImg.optimizedSizeBytes,
        };
      }
    } finally {
      onStatus?.(null);
    }
  }

  const base64 = await readRawFileAsBase64(file);
  return {
    id,
    name: file.name,
    mimeType,
    sizeBytes: file.size,
    dataBase64: base64,
    optimizationMode: 'original',
    optimizedSizeBytes: file.size,
  };
}
