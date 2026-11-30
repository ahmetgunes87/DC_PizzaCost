import { describe, expect, it } from 'vitest';
import { parseIngredientRows, parseUnit } from './ingredientImport';
import type { Ingredient } from '../types';

const ing = (id: string, name: string): Ingredient => ({
  id, name, group: 'Diğer', unit: 'g', packageSize: 1000, packagePrice: 10, vatPct: 1, wastePct: 0,
  supplier: '', notes: '', updatedAt: '2026-01-01', priceHistory: [],
});

describe('hammadde Excel içe aktarma', () => {
  it('birimleri temel birime çevirir', () => {
    expect(parseUnit('KG')).toEqual({ unit: 'g', factor: 1000 });
    expect(parseUnit('Lt.')).toEqual({ unit: 'ml', factor: 1000 });
    expect(parseUnit('adet')).toEqual({ unit: 'adet', factor: 1 });
    expect(parseUnit('kutu')).toBeNull();
  });

  it('başlıkları tanır, paket miktarını çevirir, mevcutları eşler', () => {
    const rows = parseIngredientRows([
      ['Grup', 'Hammadde', 'Birim', 'Paket miktarı', 'Paket fiyatı (KDV hariç)', 'KDV %', 'Fire %', 'Tedarikçi', 'Barkod'],
      ['Un', 'Pizza unu', 'kg', 25, 750, 1, 0, 'Değirmen', '869 123'],
      ['Peynir', 'MOZZARELLA', 'kg', '2,5', '1.250,50', '%10', 0.02, '', ''],
      ['Sos', 'Domates sosu', '', '5 lt', 300, '', '', '', ''],
      ['Ambalaj', 'Kutu', 'koli', 1, 5, '', '', '', ''],
      ['', '', '', '', '', '', '', '', ''],
    ], [ing('i1', 'Mozzarella')]);
    expect(rows).toHaveLength(4);
    expect(rows[0]).toMatchObject({ name: 'Pizza unu', group: 'Un', unit: 'g', packageSize: 25000, packagePrice: 750, vatPct: 1, supplier: 'Değirmen', barcodes: ['869', '123'], existingId: null, error: null });
    expect(rows[1]).toMatchObject({ unit: 'g', packageSize: 2500, packagePrice: 1250.5, vatPct: 10, wastePct: 2, existingId: 'i1' });
    expect(rows[2]).toMatchObject({ unit: 'ml', packageSize: 5000, packagePrice: 300, vatPct: null });
    expect(rows[3].error).toMatch(/Birim tanınmadı/);
  });

  it('başlık yoksa ilk sütunu ad alır; aynı ad iki kez varsa sonuncusu geçerli', () => {
    const rows = parseIngredientRows([['Zeytin'], ['zeytin']], []);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ name: 'zeytin', unit: 'adet', packageSize: 1 });
  });
});
