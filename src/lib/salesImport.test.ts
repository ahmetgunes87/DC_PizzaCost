import { describe, expect, it } from 'vitest';
import { parseSalesRows } from './salesImport';

const products = [{ id: 'p1', name: 'Margarita Pizza' }, { id: 'p2', name: 'İçli Köfte' }, { id: 'p3', name: 'Ayran' }];

describe('Excel satış yükleme', () => {
  it('başlıkları bulur, adları büyük/küçük harf ve boşluk farkıyla eşler, tekrarları toplar', () => {
    const r = parseSalesRows([
      ['Satış raporu'],
      ['Kategori', 'Ürün Adı', 'Satış Tutarı', 'Adet'],
      ['Pizza', 'MARGARİTA  PIZZA', 1200, 4],
      ['Meze', 'içli köfte', 300, '2,5'],
      ['Pizza', 'Margarita Pizza', 600, 2],
      ['İçecek', 'Limonata', 90, 3],
      ['İçecek', 'Ayran', 0, 0],
      ['', 'Toplam', 2190, null],
    ], products);
    expect(r.matched).toEqual([{ productId: 'p1', qty: 6 }, { productId: 'p2', qty: 2.5 }]);
    expect(r.unmatched).toEqual([{ name: 'Limonata', qty: 3 }]);
    expect(r.read).toBe(4);
    expect(r.dates).toEqual([]);
  });
  it('tarih sütununu okur', () => {
    const r = parseSalesRows([
      ['Tarih', 'Ürün', 'Miktar'],
      ['20.11.2026', 'Ayran', 5],
      [new Date(2026, 10, 21), 'Ayran', 1],
      [46348, 'Ayran', 1],
    ], products);
    expect(r.matched).toEqual([{ productId: 'p3', qty: 7 }]);
    expect(r.dates).toEqual(['2026-11-20', '2026-11-21', '2026-11-22']);
  });
  it('başlıksız dosya: ilk sütun ad, ilk sayısal sütun adet', () => {
    const r = parseSalesRows([['Ayran', 'x', 3], ['İçli Köfte', 'y', 1]], products);
    expect(r.matched).toEqual([{ productId: 'p3', qty: 3 }, { productId: 'p2', qty: 1 }]);
  });
});
