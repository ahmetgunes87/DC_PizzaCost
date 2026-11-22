import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import {
  aggregate, dateAbove, decodeText, detectHeader, distinctNames, extractLines, findTemplate, guessColumns, parseCsv, parseDate, parseNum,
  posKey, readFile, suggestProduct, templateConfig,
} from './pos';
import type { PosTemplate } from '../types';

describe('parseNum', () => {
  it.each([
    [12, 12], ['12', 12], ['12,5', 12.5], ['1.234,56', 1234.56], ['1,234.56', 1234.56], ['1.250', 1250], ['45.00', 45],
    ['₺ 1.020,00', 1020], ['250 TL', 250], ['-3', -3], ['3-', -3], ['(15,50)', -15.5], ['1.234.567', 1234567], ['%10', 10],
  ])('%s → %s', (v, n) => expect(parseNum(v as string)).toBe(n));
  it.each([[null], [''], ['abc'], ['12a']])('%s → null', (v) => expect(parseNum(v as string)).toBeNull());
});

describe('parseDate', () => {
  it('metin biçimleri', () => {
    expect(parseDate('21.11.2026')).toBe('2026-11-21');
    expect(parseDate('21/11/2026 23:10')).toBe('2026-11-21');
    expect(parseDate('2026-11-21')).toBe('2026-11-21');
    expect(parseDate('1.2.26')).toBe('2026-02-01');
    expect(parseDate('Pizza')).toBeNull();
    expect(parseDate(5)).toBeNull();
  });
  it('Excel seri no ve Date', () => {
    expect(parseDate(46347)).toBe('2026-11-21');
    expect(parseDate(new Date(2026, 10, 21))).toBe('2026-11-21');
  });
});

describe('başlık ve sütun tahmini', () => {
  it('yaygın Türkçe başlıklar', () => {
    expect(guessColumns(['Ürün Kodu', 'Ürün Adı', 'Miktar', 'Birim Fiyat', 'İndirim', 'Toplam Tutar'])).toEqual({
      name: 1, qty: 2, unitPrice: 3, discount: 4, amount: 5,
    });
    expect(guessColumns(['Tarih', 'Stok Adı', 'Adet', 'Tutar'])).toEqual({ date: 0, name: 1, qty: 2, amount: 3 });
  });
  it('rapor başlığının altındaki gerçek başlık satırını bulur ve üstteki tarihi okur', () => {
    const rows = [['Z RAPORU'], ['Tarih: 21.11.2026', null], [null], ['Ürün', 'Adet', 'Tutar'], ['Margarita', 3, 1200]];
    expect(detectHeader(rows)).toBe(3);
    expect(dateAbove(rows, 3)).toBe('2026-11-21');
  });
});

describe('CSV', () => {
  it('noktalı virgül ayırıcı, tırnak ve Türkçe sayı', () => {
    const rows = parseCsv('Ürün Adı;Adet;Tutar\n"Pizza; Büyük";2;"1.020,50"\nAyran;5;150\n');
    expect(rows).toEqual([['Ürün Adı', 'Adet', 'Tutar'], ['Pizza; Büyük', '2', '1.020,50'], ['Ayran', '5', '150']]);
  });
  it('Windows-1254 kodlu dosya', () => {
    // "Şiş" windows-1254: Þ=0xDE, i, þ=0xFE
    const buf = new Uint8Array([0xde, 0x69, 0xfe]).buffer;
    expect(decodeText(buf)).toBe('Şiş');
  });
  it('readFile csv uzantısını metin olarak okur', () => {
    const buf = new TextEncoder().encode('Ürün;Adet\nMargarita;3\n').buffer;
    expect(readFile(buf as ArrayBuffer, 'z.csv')[0].rows).toEqual([['Ürün', 'Adet'], ['Margarita', '3']]);
  });
  it('readFile xlsx', () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Ürün', 'Adet'], ['Margarita', 3]]), 'Satış');
    const buf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
    const s = readFile(buf, 'z.xlsx');
    expect(s[0].name).toBe('Satış');
    expect(s[0].rows).toEqual([['Ürün', 'Adet'], ['Margarita', 3]]);
  });
});

describe('satırlar ve toplama', () => {
  const rows = [
    ['Tarih', 'Ürün Adı', 'Adet', 'Tutar', 'İndirim'],
    ['21.11.2026', 'MARGARİTA PİZZA', '2', '800', null],
    ['21.11.2026', 'Margarita  Pizza', '1', '0', '400'],      // ikram (indirim sütunu tam fiyat)
    ['21.11.2026', 'Karışık Pizza', '3', '1.350,00', '150'],
    ['21.11.2026', 'Karışık Pizza', '-1', '-450', null],       // iade
    ['22.11.2026', 'Margarita Pizza', '4', '1600', null],
    ['', 'Ayran', '6', '180', null],                          // tarihsiz → varsayılan gün
    [null, 'GENEL TOPLAM', '15', '3480', null],
    [null, null, null, null, null],
  ];
  const cols = guessColumns(rows[0]);
  const { lines, skipped } = extractLines(rows, 0, cols);

  it('toplam satırını ve boş satırı atlar, adları normalleştirir', () => {
    expect(lines).toHaveLength(6);
    expect(skipped.map((s) => s.reason)).toEqual(['Toplam/ödeme satırı']);
    expect(posKey('MARGARİTA PİZZA')).toBe(posKey('Margarita  Pizza'));
  });

  it('farklı adları sayar', () => {
    const names = distinctNames(lines);
    expect(names.map((n) => [n.name, n.qty])).toEqual([['MARGARİTA PİZZA', 7], ['Ayran', 6], ['Karışık Pizza', 2]]);
  });

  it('gün ve ürüne göre toplar; iade düşer, ikram ve indirim ayrı', () => {
    const map: Record<string, string | null> = { [posKey('Margarita Pizza')]: 'p1', [posKey('Karışık Pizza')]: 'p2', [posKey('Ayran')]: null };
    const days = aggregate(lines, (k) => map[k] ?? null, '2026-11-20');
    expect(days.map((d) => d.date)).toEqual(['2026-11-21', '2026-11-22']);
    const d1 = Object.fromEntries(days[0].items.map((i) => [i.productId, i]));
    expect(d1.p1).toMatchObject({ qty: 3, amount: 800, compQty: 1, discount: 0 });
    expect(d1.p2).toMatchObject({ qty: 2, amount: 900, discount: 150, compQty: 0 });
    expect(days[1].items).toEqual([expect.objectContaining({ productId: 'p1', qty: 4, amount: 1600 })]);
  });

  it('birim fiyattan tutar hesaplar', () => {
    const r = extractLines([['Ürün', 'Adet', 'Birim Fiyat'], ['Su', '3', '20']], 0, guessColumns(['Ürün', 'Adet', 'Birim Fiyat']));
    expect(r.lines[0].amount).toBe(60);
  });
});

describe('şablon', () => {
  it('kaydedilen şablon aynı başlıklı dosyaya uygulanır (sütun sırası değişse de)', () => {
    const t: PosTemplate = { id: 't1', name: 'Kasa', config: templateConfig(['Ürün Adı', 'Miktar', 'Net Tutar'], { name: 0, qty: 1, amount: 2 }) };
    const r = findTemplate([t], ['Net Tutar', 'ürün adı', 'MİKTAR', 'Kod']);
    expect(r?.cols).toEqual({ amount: 0, name: 1, qty: 2 });
    expect(findTemplate([t], ['Ürün', 'Adet'])).toBeNull();
  });
});

describe('ürün önerisi', () => {
  const products = [{ id: 'p1', name: 'Margarita' }, { id: 'p2', name: 'Karışık Pizza' }, { id: 'p3', name: 'Tavuklu Sezar Salata' }];
  it('birebir ve benzer adlar', () => {
    expect(suggestProduct(products, 'MARGARITA')?.id).toBe('p1');
    expect(suggestProduct(products, 'Margarita Pizza')?.id).toBe('p1');
    expect(suggestProduct(products, 'Sezar Salata (Tavuklu)')?.id).toBe('p3');
    expect(suggestProduct(products, 'Coca Cola')).toBeUndefined();
  });
});
