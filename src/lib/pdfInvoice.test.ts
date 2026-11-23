import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildLines, guessField, parseGibQr, parseNum, parsePdfInvoice, templateFrom, templateKey, type PdfPage } from './pdfInvoice';
import { totalsMatch } from './invoice';

/** Örnek PDF'i Node'da pdf.js ile konumlu metne çevirir (tarayıcıdaki pdfExtract ile aynı dönüşüm) */
async function load(name: string): Promise<PdfPage[]> {
  // Node 16'da global DOMException yok (pdf.js ister); atob hatasından sınıfı al
  if (!(globalThis as { DOMException?: unknown }).DOMException) {
    try { atob('~'); } catch (e) { (globalThis as { DOMException?: unknown }).DOMException = (e as object).constructor; }
  }
  if (!(globalThis as { ReadableStream?: unknown }).ReadableStream) (globalThis as { ReadableStream?: unknown }).ReadableStream = (await import('node:stream/web')).ReadableStream;
  // eslint-disable-next-line @typescript-eslint/ban-ts-comment
  // @ts-ignore — legacy derleme tip bildirimi içermiyor
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.js');
  const data = new Uint8Array(readFileSync(fileURLToPath(new URL(`./__fixtures__/${name}`, import.meta.url))));
  const doc = await pdfjs.getDocument({ data, isEvalSupported: false, disableWorker: true } as Parameters<typeof pdfjs.getDocument>[0]).promise;
  const pages: PdfPage[] = [];
  for (let k = 1; k <= doc.numPages; k++) {
    const page = await doc.getPage(k);
    const vp = page.getViewport({ scale: 1 });
    const tc = await page.getTextContent();
    pages.push({
      width: vp.width, height: vp.height,
      items: (tc.items as { str: string; transform: number[]; width: number; height: number }[]).filter((i) => i.str?.trim())
        .map((i) => ({ str: i.str, x: i.transform[4], y: i.transform[5], w: i.width, h: i.height || Math.hypot(i.transform[2], i.transform[3]) })),
    });
  }
  return pages;
}

describe('sayılar ve alanlar', () => {
  it('Türkçe sayı biçimleri', () => {
    expect(parseNum('1.234,56 TL')).toBe(1234.56);
    expect(parseNum('%10,00')).toBe(10);
    expect(parseNum('12.500')).toBe(12500);
    expect(parseNum('8,5')).toBe(8.5);
    expect(parseNum('1,250')).toBe(1.25);
    expect(parseNum('1,234.50')).toBe(1234.5);
    expect(parseNum('abc')).toBeNull();
  });
  it('başlık tahmini', () => {
    expect(guessField('Mal Hizmet')).toBe('name');
    expect(guessField('Mal Hizmet Tutarı')).toBe('total');
    expect(guessField('İskonto/ Arttırım Oranı')).toBe('discRate');
    expect(guessField('İskonto/ Arttırım Tutarı')).toBe('discAmt');
    expect(guessField('İskonto/ Arttırım Nedeni')).toBe('ignore');
    expect(guessField('KDV Oranı')).toBe('vatPct');
    expect(guessField('Birim Fiyat')).toBe('price');
    expect(guessField('Miktar')).toBe('qty');
    expect(guessField('Br. Ücret')).toBeNull();
  });
  it('GİB karekodu', () => {
    const q = parseGibQr('{"vkntckn":"1650012345","no":"ABC2026000000001","tarih":"19-11-2026","hesaplanankdv(10)":"10.00","hesaplanankdv(1)":"1.5","vergidahil":"111.50","odenecek":"111.50"}');
    expect(q).toMatchObject({ invoiceNo: 'ABC2026000000001', date: '2026-11-19', supplierTaxId: '1650012345', total: 111.5, vatTotal: 11.5, subtotal: 100 });
    expect(parseGibQr('http://example.com')).toBeNull();
  });
});

describe('PDF fatura (yapay zekasız)', () => {
  it('GİB şablonu: sarılmış başlık ve ürün adı, iskonto, çok oranlı KDV, karekod', async () => {
    const pages = await load('gib.pdf');
    const qr = '{"vkntckn":"1650012345","no":"BSA2026000004817","tarih":"2026-11-19","hesaplanankdv(10)":"1010.00","hesaplanankdv(1)":"21.85","hesaplanankdv(20)":"30.00","vergidahil":"13496.85","odenecek":"13496.85"}';
    for (const withQr of [false, true]) {
      const r = parsePdfInvoice(pages, { qr: withQr ? qr : null });
      expect(r.headerFound).toBe(true);
      const inv = r.invoice;
      expect(inv.invoiceNo).toBe('BSA2026000004817');
      expect(inv.date).toBe('2026-11-19');
      expect(inv.supplierTaxId).toBe('1650012345');
      expect(inv.supplierName).toMatch(/BE-SA GIDA/);
      expect(inv.total).toBe(13496.85);
      expect(inv.vatTotal).toBeCloseTo(1061.85, 2);
      expect(inv.lines).toHaveLength(5);
      expect(inv.lines[0]).toMatchObject({ name: expect.stringMatching(/^MOZZARELLA RENDE PEYNİR TAM YAĞLI 2 KG'LIK AMBALAJ$/), quantity: 10, unit: 'Kg', unitPrice: 485, vatPct: 10, lineTotal: 4850 });
      expect(inv.lines[1]).toMatchObject({ name: 'PİZZA UNU TİP 00 25 KG', quantity: 2, unit: 'Çuval', unitPrice: 1150, discount: 115, vatPct: 1, lineTotal: 2185 });
      expect(inv.lines[4]).toMatchObject({ name: 'NAKLİYE', lineTotal: 150, vatPct: 20 });
      expect(totalsMatch(inv).ok).toBe(true);
    }
  });

  it('basit düzen (Birim ayrı sütun, İsk. %)', async () => {
    const r = parsePdfInvoice(await load('basit.pdf'));
    expect(r.headerFound).toBe(true);
    const inv = r.invoice;
    expect(inv.invoiceNo).toBe('BSA2026000004817');
    expect(inv.date).toBe('2026-11-19');
    expect(inv.lines).toHaveLength(5);
    expect(inv.lines[1]).toMatchObject({ name: 'PİZZA UNU TİP 00 25 KG', quantity: 2, unit: 'ÇUVAL', unitPrice: 1150, discount: 115, lineTotal: 2185 });
    expect(inv.total).toBe(13592.85);
  });

  it('tanınmayan başlık: eşleştirme ister; şablonla okunur', async () => {
    const pages = await load('farkli.pdf');
    const r = parsePdfInvoice(pages);
    expect(r.headerFound).toBe(false);
    expect(r.invoice.warnings.join(' ')).toMatch(/Sütunları eşleştir/);
    const cand = r.candidates.find((c) => c.cells.join('|') === 'Ürün|Kg/Adet|Br. Ücret|Bedel')!;
    expect(cand).toBeTruthy();
    const key = templateKey(r.invoice);
    expect(key).toBe('vkn:7770001234');
    const tpl = templateFrom(r.lines, cand.index, ['name', 'qty', 'price', 'total'], key, 'Özkan Et');
    const r2 = parsePdfInvoice(pages, { template: tpl });
    expect(r2.headerFound).toBe(true);
    expect(r2.invoice.lines).toEqual([
      expect.objectContaining({ name: 'Dana Kıyma', quantity: 8.5, unitPrice: 720, lineTotal: 6120 }),
      expect.objectContaining({ name: 'Sucuk Kangal', quantity: 4, unitPrice: 540, lineTotal: 2160 }),
      expect.objectContaining({ name: 'Pastırma Dilim', quantity: 1.25, unitPrice: 1600, lineTotal: 2000 }),
    ]);
    expect(r2.invoice).toMatchObject({ invoiceNo: 'OZK2026000000321', date: '2026-11-20', total: 10382.8 });
  });

  it('metinsiz PDF taranmış sayılır', () => {
    const r = parsePdfInvoice([{ width: 600, height: 800, items: [] }]);
    expect(r.noText).toBe(true);
    expect(r.invoice.lines).toEqual([]);
  });

  it('satır kurma: yakın parçalar aynı hücre, uzak parçalar ayrı sütun', () => {
    const lines = buildLines({ width: 600, height: 800, items: [
      { str: 'Dana', x: 10, y: 100, w: 20, h: 9 }, { str: 'Kıyma', x: 32, y: 100.5, w: 25, h: 9 }, { str: '8,5', x: 200, y: 100, w: 12, h: 9 },
    ] });
    expect(lines[0].cells.map((c) => c.text)).toEqual(['Dana Kıyma', '8,5']);
  });
});
