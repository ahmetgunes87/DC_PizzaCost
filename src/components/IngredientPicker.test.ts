import { describe, expect, it } from 'vitest';
import seed from '../data/seed.json';
import type { AppData } from '../types';
import { filterIngredients } from './IngredientPicker';

const list = (seed as unknown as AppData).ingredients;
const names = (q: string) => filterIngredients(list, q).map((i) => i.name);

describe('hammadde arama', () => {
  it('Türkçe karakter ve büyük/küçük harf duyarsız', () => {
    expect(names('sogan')).toEqual(expect.arrayContaining(['Kırmızı Soğan', 'Normal Soğan', 'Yeşil Soğan']));
    expect(names('KIRMIZI')).toContain('Kırmızı Soğan');
    expect(names('cesni')).toContain('Knor Sebze Çeşnisi 750 gr');
  });
  it('birden çok kelime: hepsi geçmeli, sıra fark etmez', () => {
    expect(names('soğan kırmızı')).toEqual(['Kırmızı Soğan']);
  });
  it('adı sorguyla başlayanlar önce gelir', () => {
    expect(names('moz')[0]).toBe('Mozzerella Rende');
    expect(names('un')[0]).toBe('Un 25kg (Ova)');
  });
  it('grup adına göre de bulur', () => {
    expect(names('deniz').length).toBeGreaterThanOrEqual(5);
  });
  it('eşleşme yoksa boş', () => {
    expect(names('xyzqw')).toEqual([]);
  });
});
