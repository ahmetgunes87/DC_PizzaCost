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
  it('kelimesi birebir eşleşen, yalnızca önek eşleşenden önce gelir', () => {
    expect(names('seker').slice(0, 2)).toEqual(['Toz Şeker', 'Pudra Şekeri']);
  });
  it('grup adına göre de bulur', () => {
    expect(names('deniz').length).toBeGreaterThanOrEqual(5);
  });
  it('eşleşme yoksa boş', () => {
    expect(names('xyzqw')).toEqual([]);
  });
});

import { suggestIngredient } from './IngredientPicker';
describe('tedarikçi ürünü → hammadde önerisi', () => {
  const sug = (n: string) => suggestIngredient(list, n)?.name;
  it('bilinen eşleşmeler', () => {
    expect(sug('Nutella (750gr)')).toBe('Nutella 750 gr');
    expect(sug('Toz Şekeri')).toBe('Toz Şeker');
    expect(sug('Ceviz İçi Extra')).toBe('Ceviz İçi');
    expect(sug('Kurutulmuş Domates')).toBe('Kurutulmuş Domates');
    expect(sug('Ketçap Calve (8kg)')).toBe('Ketçap Calve (8kg)');
    expect(sug('Dijon Hardalı (4 kg teneke olan)')).toBe('Dijon Hardalı ( 4 kg)');
    expect(sug('Kimyon ')).toBe('Kimyon');
    expect(sug('Dana Janbon (  )')).toBe('Dana Jambon'); // janbon/jambon yazım farkı
    expect(sug('Bahçıvan Rende Mozerella (Taze2kg)')).toBe('Mozzerella Rende'); // zz/z yazım farkı
  });
  it('marka ve genel kelimeler yanlış eşleşme yapmaz', () => {
    expect(sug('Rigattoni ( de- cecco) 500gr')).not.toBe('De Cecco Rizotto 1 kg');
    expect(sug('Pınar Labne Peyniri( 3 kg )')).toBeUndefined();
    expect(sug('Grana Padano Parmesan Toz')).toBe('Parmesan Toz');
    expect(sug('Beyaz Peynir ')).toBe('Beyaz Peynir  1 kg');
  });
  it('alakasız ürüne öneri yok', () => {
    expect(sug('Çamaşır Suyu')).toBeUndefined();
    expect(sug('Arpa Şehriye')).toBeUndefined();
    expect(sug('Cam Sil (500 ml)')).toBeUndefined();
    expect(sug('Streç Flim 45cm (Green)')).toBeUndefined();
    expect(sug('Bulaşık Deterjanı (Elde)')).toBeUndefined();
  });
  it('seed tedarikçi listesinde önerilerin çoğu bulunur', () => {
    const items = (seed as unknown as AppData).supplierItems;
    const found = items.filter((x) => suggestIngredient(list, x.name)).length;
    console.log(`öneri bulunan: ${found}/${items.length}`);
    for (const x of items) console.log(`  ${x.name}  →  ${suggestIngredient(list, x.name)?.name ?? '—'}`);
    expect(found).toBeGreaterThan(60);
  });
});
