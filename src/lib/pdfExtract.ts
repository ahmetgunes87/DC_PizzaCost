import type { PDFPageProxy } from 'pdfjs-dist';
import type { PdfPage, TextItem } from './pdfInvoice';

/**
 * PDF'ten konumlu metin ve GİB karekodu çıkarır (tamamen tarayıcıda, ücretsiz; dosya hiçbir yere gönderilmez).
 * pdf.js yalnızca gerektiğinde yüklenir.
 */
export async function extractPdf(buf: ArrayBuffer): Promise<{ pages: PdfPage[]; qr: string | null }> {
  const pdfjs = await import('pdfjs-dist');
  const worker = (await import('pdfjs-dist/build/pdf.worker.min.js?url')).default;
  pdfjs.GlobalWorkerOptions.workerSrc = worker;
  const doc = await pdfjs.getDocument({ data: new Uint8Array(buf), isEvalSupported: false }).promise;
  const pages: PdfPage[] = [];
  const n = Math.min(doc.numPages, 20);
  for (let k = 1; k <= n; k++) {
    const page = await doc.getPage(k);
    const vp = page.getViewport({ scale: 1 });
    const tc = await page.getTextContent();
    const items: TextItem[] = [];
    for (const it of tc.items as { str?: string; transform: number[]; width: number; height: number }[]) {
      if (typeof it.str !== 'string' || !it.str.trim()) continue;
      const [, , c, d, e, f] = it.transform;
      items.push({ str: it.str, x: e, y: f, w: it.width, h: it.height || Math.hypot(c, d) });
    }
    pages.push({ width: vp.width, height: vp.height, items });
  }
  let qr: string | null = null;
  for (const k of [...new Set([1, doc.numPages])]) {
    qr = await readQr(await doc.getPage(k)).catch(() => null);
    if (qr) break;
  }
  await doc.destroy();
  return { pages, qr };
}

/** Sayfayı yüksek çözünürlükte çizip karekod arar */
async function readQr(page: PDFPageProxy): Promise<string | null> {
  const vp = page.getViewport({ scale: 3 });
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(vp.width); canvas.height = Math.round(vp.height);
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, viewport: vp }).promise;
  const BD = (window as unknown as { BarcodeDetector?: new (o: { formats: string[] }) => { detect: (c: CanvasImageSource) => Promise<{ rawValue: string }[]> } }).BarcodeDetector;
  if (BD) {
    const r = await new BD({ formats: ['qr_code'] }).detect(canvas).catch(() => []);
    const hit = r.find((x) => x.rawValue.trim().startsWith('{'));
    if (hit) return hit.rawValue;
  }
  const { BrowserQRCodeReader } = await import('@zxing/browser');
  try { return new BrowserQRCodeReader().decodeFromCanvas(canvas).getText(); } catch { return null; }
}
