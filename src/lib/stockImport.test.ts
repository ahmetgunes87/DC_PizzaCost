import { describe, expect, it } from 'vitest';
import { parseStockRows, toLine } from './stockImport';
import type { Ingredient } from '../types';

const ing = (id: string, name: string, unit: string, packageSize: number, packagePrice: number, extra: Partial<Ingredient> = {}): Ingredient =>
  ({ id, name, group: 'Diğer', unit, packageSize, packagePrice, vatPct: 0, wastePct: 0, supplier: '', notes: '', updatedAt: '', priceHistory: [], ...extra }) as Ingredient;

const list = [
  ing('mozz', 'Mozzarella Rende', 'g', 2000, 500, { barcodes: ['8690000000011'] }),
  ing('sut', 'Süt', 'ml', 1000, 40),
  ing('yum', 'Yumurta', 'adet', 30, 120),
];

describe('Excel stok yükleme', () => {
  it('başlıkları bulur; ad, birim ve paket fiyatını okur; eşleşmeyenleri ayırır', () => {
    const r = parseStockRows([
      ['Mal girişi'],
      ['Hammadde', 'Miktar', 'Birim', 'Paket Fiyatı'],
      ['MOZZARELLA  RENDE', '2,5', 'kg', 520],
      ['süt', 12, 'lt', null],
      ['Yumurta', 2, 'koli', 125],
      ['Domates', 5, 'kg', 30],
      ['Yumurta', 0, '', null],
    ], list);
    expect(r.matched).toEqual([
      { ingredientId: 'mozz', qty: 2.5, unitIdx: 1, price: 520 },  // [paket, kg, g] → kg
      { ingredientId: 'sut', qty: 12, unitIdx: 0, price: 40 },     // lt; fiyat boşsa güncel paket fiyatı
      { ingredientId: 'yum', qty: 2, unitIdx: 0, price: 125 },     // koli = paket (30 adet)
    ]);
    expect(r.unmatched).toEqual([{ name: 'Domates', qty: 5, unit: 'kg', price: 30 }]);
    expect(r.read).toBe(4);
  });

  it('barkodla eşler, tarih sütununu okur', () => {
    const r = parseStockRows([
      ['Tarih', 'Barkod', 'Ürün adı', 'Adet'],
      ['20.11.2026', '8690000000011', 'Tedarikçideki farklı ad', 3],
    ], list);
    expect(r.matched).toEqual([{ ingredientId: 'mozz', qty: 3, unitIdx: 0, price: 500 }]);
    expect(r.dates).toEqual(['2026-11-20']);
  });

  it('seçeneklerde olmayan birim temel birime çevrilir; birim yoksa ilk seçenek', () => {
    const sut = ing('s2', 'Krema', 'ml', 1000, 90); // seçenekler: lt, ml (paket = 1 lt olduğundan ayrı seçenek yok)
    expect(toLine(sut, 2, 'paket', null)).toEqual({ ingredientId: 's2', qty: 2, unitIdx: 0, price: 90 });
    expect(toLine(sut, 3, 'cl', null)).toEqual({ ingredientId: 's2', qty: 30, unitIdx: 1, price: 90 });
    expect(toLine(sut, 3, '', 95)).toEqual({ ingredientId: 's2', qty: 3, unitIdx: 0, price: 95 });
  });
});
