import { describe, expect, it } from 'vitest';
import { applyOrder, cleanNav, matchItem, move, setLabel, toggleIn } from './navPrefs';

const it3 = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];

describe('menü tercihleri', () => {
  it('kayıtlı sıra uygulanır; yeni sayfalar sona eklenir, silinenler atılır', () => {
    expect(applyOrder(it3, ['c', 'a']).map((x) => x.id)).toEqual(['c', 'a', 'b']);
    expect(applyOrder(it3, ['silindi', 'b']).map((x) => x.id)).toEqual(['b', 'a', 'c']);
    expect(applyOrder(it3, []).map((x) => x.id)).toEqual(['a', 'b', 'c']);
  });

  it('taşıma ve aç/kapa', () => {
    expect(move(['a', 'b', 'c'], 'b', -1)).toEqual(['b', 'a', 'c']);
    expect(move(['a', 'b', 'c'], 'c', 1)).toEqual(['a', 'b', 'c']);
    expect(toggleIn(['a'], 'b')).toEqual(['a', 'b']);
    expect(toggleIn(['a', 'b'], 'a')).toEqual(['b']);
    expect(toggleIn(['a'], 'a', true)).toEqual(['a']);
  });

  it('adres en uzun eşleşen sayfaya gider; ana sayfa yalnızca tam eşleşir', () => {
    const items = [{ id: 'home', to: '/' }, { id: 'p', to: '/urunler' }, { id: 'm', to: '/menuler/m1' }];
    expect(matchItem(items, '/')?.id).toBe('home');
    expect(matchItem(items, '/urunler/p1')?.id).toBe('p');
    expect(matchItem(items, '/urunlerx')).toBeNull();
    expect(matchItem(items, '/menuler/m2')).toBeNull();
  });

  it('kişisel adlar: boş veya varsayılanla aynı ad kaldırılır, uzun ad kısaltılır', () => {
    let l = setLabel({}, 'stock', '  Depo  ', 'Stok');
    expect(l).toEqual({ stock: 'Depo' });
    l = setLabel(l, 'stock', 'Stok', 'Stok');
    expect(l).toEqual({});
    expect(setLabel({ a: 'x' }, 'a', '', 'A')).toEqual({});
    expect(setLabel({}, 'group:sales', 'x'.repeat(100), 'Satış')['group:sales'].length).toBe(60);
  });

  it('bozuk veri güvenli varsayılana döner', () => {
    expect(cleanNav(null)).toEqual({ favorites: [], hidden: [], collapsed: [], groupOrder: [], itemOrder: {}, labels: {} });
    const c = cleanNav({ favorites: ['a', 'a', 3, 'b'], hidden: 'x', itemOrder: { g: ['b', null] }, labels: { stock: ' Depo ', bos: '  ', x: 5 } });
    expect(c.favorites).toEqual(['a', 'b']);
    expect(c.hidden).toEqual([]);
    expect(c.itemOrder).toEqual({ g: ['b'] });
    expect(c.labels).toEqual({ stock: 'Depo' });
  });
});
