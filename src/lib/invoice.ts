import { suggestIngredient } from '../components/IngredientPicker';
import { posKey } from './pos';
import type { Ingredient, SupplierItem } from '../types';

/**
 * Alış faturası okuma yardımcıları (saf fonksiyonlar).
 * - e-Fatura (UBL-TR XML) çözümü — ad alanı önekinden bağımsız küçük bir XML ağacı ile
 * - fatura birimi → hammadde temel birimi çarpanı (KG → g = 1000, KOLİ → paket boyutu …)
 * - satır fiyatı (KDV hariç, indirim sonrası) ve yeni paket fiyatı
 */

export interface InvoiceLine {
  name: string;
  quantity: number;
  unit: string | null;
  unitPrice: number | null;   // KDV hariç, indirim öncesi
  discount: number | null;    // satır toplam indirimi ₺
  vatPct: number | null;
  lineTotal: number | null;   // KDV hariç, indirim sonrası
  /** Ürün barkodu / kodu (e-Faturada StandardItemIdentification, yoksa satıcı kodu) */
  barcode?: string | null;
}
export interface ParsedInvoice {
  invoiceNo: string | null;
  date: string | null;
  supplierName: string | null;
  supplierTaxId: string | null;
  currency: string | null;
  lines: InvoiceLine[];
  subtotal: number | null;
  vatTotal: number | null;
  total: number | null;
  warnings: string[];
}

// ------------------------------------------------------------------ küçük XML ağacı
export interface XNode { name: string; attrs: Record<string, string>; children: XNode[]; text: string }

const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = (s: string) => s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e: string) =>
  e[0] === '#' ? String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : ENT[e] ?? m);
const local = (n: string) => n.slice(n.indexOf(':') + 1);

/** Yerel adlarla (önek atılarak) ağaç kurar. Yorum, CDATA ve işlem yönergelerini anlar. */
export function parseXml(xml: string): XNode {
  const root: XNode = { name: '#root', attrs: {}, children: [], text: '' };
  const stack = [root];
  const re = /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<\?[\s\S]*?\?>|<!DOCTYPE[^>]*>|<\/([^\s>]+)\s*>|<([^\s/>]+)((?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    const top = stack[stack.length - 1];
    if (m[1] !== undefined) top.text += m[1];
    else if (m[2]) { if (stack.length > 1 && local(m[2]) === top.name) stack.pop(); }
    else if (m[3]) {
      const attrs: Record<string, string> = {};
      for (const a of m[4].matchAll(/([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attrs[local(a[1])] = decode(a[2] ?? a[3] ?? '');
      const node: XNode = { name: local(m[3]), attrs, children: [], text: '' };
      top.children.push(node);
      if (!m[5]) stack.push(node);
    } else if (m[6]) top.text += decode(m[6]);
  }
  return root;
}

const kid = (n: XNode | undefined, name: string) => n?.children.find((c) => c.name === name);
const kids = (n: XNode | undefined, name: string) => n?.children.filter((c) => c.name === name) ?? [];
/** Yol boyunca ilk eşleşen alt düğümler: path('AccountingSupplierParty/Party/PartyName/Name') */
const path = (n: XNode | undefined, p: string) => p.split('/').reduce<XNode | undefined>((a, k) => kid(a, k), n);
const txt = (n: XNode | undefined) => (n ? n.text.trim() || null : null);
const nmb = (n: XNode | undefined) => { const t = txt(n); if (t === null) return null; const v = Number(t); return Number.isFinite(v) ? v : null; };
function find(n: XNode, name: string): XNode | undefined {
  for (const c of n.children) { if (c.name === name) return c; const f = find(c, name); if (f) return f; }
  return undefined;
}

/** e-Fatura / e-Arşiv (UBL-TR) XML'ini çözer. Fatura değilse hata fırlatır. */
export function parseUbl(xml: string): ParsedInvoice {
  const root = parseXml(xml);
  const inv = find(root, 'Invoice') ?? find(root, 'DespatchAdvice');
  if (!inv) throw new Error('Dosyada e-Fatura (UBL Invoice) bulunamadı');
  const isDespatch = inv.name === 'DespatchAdvice';
  const supplierParty = path(inv, isDespatch ? 'DespatchSupplierParty/Party' : 'AccountingSupplierParty/Party');
  const person = path(supplierParty, 'Person');
  const personName = person ? [txt(kid(person, 'FirstName')), txt(kid(person, 'FamilyName'))].filter(Boolean).join(' ') || null : null;
  const taxIds = kids(supplierParty, 'PartyIdentification').map((p) => kid(p, 'ID')).filter((x): x is XNode => !!x);
  const taxId = taxIds.find((x) => /^(VKN|TCKN)$/i.test(x.attrs.schemeID ?? '')) ?? taxIds[0];
  const warnings: string[] = [];

  const lines: InvoiceLine[] = kids(inv, isDespatch ? 'DespatchLine' : 'InvoiceLine').map((l) => {
    const qn = kid(l, isDespatch ? 'DeliveredQuantity' : 'InvoicedQuantity');
    const quantity = nmb(qn) ?? 0;
    const discount = kids(l, 'AllowanceCharge').filter((a) => txt(kid(a, 'ChargeIndicator')) === 'false').reduce((s, a) => s + (nmb(kid(a, 'Amount')) ?? 0), 0);
    const item = kid(l, 'Item');
    const name = [txt(kid(item, 'Name')), txt(kid(item, 'BrandName'))].filter(Boolean)[0] ?? txt(kid(item, 'Description')) ?? '?';
    const barcode = [path(item, 'StandardItemIdentification/ID'), path(item, 'ManufacturersItemIdentification/ID'), path(item, 'SellersItemIdentification/ID')]
      .map((n) => txt(n)?.replace(/\s+/g, '')).find((x) => x && /^[0-9A-Za-z\-.]{3,40}$/.test(x)) ?? null;
    return {
      name,
      barcode,
      quantity,
      unit: qn?.attrs.unitCode ?? null,
      unitPrice: nmb(path(l, 'Price/PriceAmount')),
      discount: discount || null,
      vatPct: nmb(path(l, 'TaxTotal/TaxSubtotal/Percent')) ?? nmb(path(l, 'TaxTotal/TaxSubtotal/TaxCategory/Percent')),
      lineTotal: nmb(kid(l, 'LineExtensionAmount')),
    };
  });
  if (!lines.length) warnings.push('Faturada satır bulunamadı');
  const totals = kid(inv, 'LegalMonetaryTotal');
  return {
    invoiceNo: txt(kid(inv, 'ID')),
    date: txt(kid(inv, 'IssueDate')),
    supplierName: txt(path(supplierParty, 'PartyName/Name')) ?? personName,
    supplierTaxId: txt(taxId),
    currency: txt(kid(inv, 'DocumentCurrencyCode')),
    lines,
    subtotal: nmb(kid(totals, 'TaxExclusiveAmount')) ?? nmb(kid(totals, 'LineExtensionAmount')),
    vatTotal: nmb(path(inv, 'TaxTotal/TaxAmount')),
    total: nmb(kid(totals, 'PayableAmount')) ?? nmb(kid(totals, 'TaxInclusiveAmount')),
    warnings,
  };
}

// ------------------------------------------------------------------ birimler
export type NormUnit = 'kg' | 'g' | 'ton' | 'lt' | 'ml' | 'cl' | 'adet' | 'düzine' | 'paket' | 'koli' | 'kutu' | 'şişe' | 'teneke' | 'kasa' | 'çuval' | 'bidon';
const UNIT_MAP: [RegExp, NormUnit][] = [
  [/^(kgm|kg|kilo|kilogram|kgr)$/, 'kg'], [/^(grm|g|gr|gram)$/, 'g'], [/^(tne|ton)$/, 'ton'],
  [/^(ltr|lt|l|litre|liter)$/, 'lt'], [/^(mlt|ml|mililitre)$/, 'ml'], [/^(clt|cl)$/, 'cl'],
  [/^(c62|niu|ad|adet|ade|pcs|pc|h87|ea|tane)$/, 'adet'], [/^(dzn|duzine)$/, 'düzine'],
  [/^(pa|pk|paket|pkt|pack|pr)$/, 'paket'], [/^(cs|ct|koli|kl)$/, 'koli'], [/^(bx|kutu|box)$/, 'kutu'],
  [/^(bo|sise|btl)$/, 'şişe'], [/^(tn|cn|teneke|tnk)$/, 'teneke'], [/^(cr|kasa)$/, 'kasa'], [/^(sa|cuval|bg|torba)$/, 'çuval'], [/^(jr|bidon|jc)$/, 'bidon'],
];
/** UN/ECE birim kodu veya Türkçe yazımı normalleştirir: "KGM" → kg, "Koli" → koli */
export function normUnit(u: string | null | undefined): NormUnit | null {
  if (!u) return null;
  const k = posKey(u).replace(/\s|\./g, '');
  return UNIT_MAP.find(([re]) => re.test(k))?.[1] ?? null;
}

/**
 * 1 fatura birimi kaç temel birim (g/ml/adet) eder; bilinmiyorsa null (kullanıcı girer).
 * Ambalaj birimleri (paket, koli, kutu…) hammaddenin paket boyutu kabul edilir.
 */
export function guessFactor(unit: string | null, ing: Pick<Ingredient, 'unit' | 'packageSize'>): number | null {
  const u = normUnit(unit);
  const pack = ing.packageSize > 0 ? ing.packageSize : null;
  const PACKS: NormUnit[] = ['paket', 'koli', 'kutu', 'şişe', 'teneke', 'kasa', 'çuval', 'bidon'];
  if (ing.unit === 'g') return u === 'kg' ? 1000 : u === 'g' ? 1 : u === 'ton' ? 1e6 : u && PACKS.includes(u) ? pack : u === 'adet' ? pack : null;
  if (ing.unit === 'ml') return u === 'lt' ? 1000 : u === 'ml' ? 1 : u === 'cl' ? 10 : u && PACKS.includes(u) ? pack : u === 'adet' ? pack : null;
  // adet, porsiyon vb.
  return u === 'adet' ? 1 : u === 'düzine' ? 12 : u && PACKS.includes(u) ? pack : u === null ? 1 : null;
}

/** KDV hariç, indirim sonrası birim fiyat (fatura birimi başına) */
export function netUnitPrice(l: Pick<InvoiceLine, 'quantity' | 'unitPrice' | 'discount' | 'lineTotal'>): number | null {
  if (!l.quantity) return null;
  if (l.lineTotal !== null && l.lineTotal !== undefined) return l.lineTotal / l.quantity;
  if (l.unitPrice === null || l.unitPrice === undefined) return null;
  return l.unitPrice - (l.discount ?? 0) / l.quantity;
}

/** Satırların KDV hariç toplamı faturadaki ara toplamla tutuyor mu (±1 ₺ veya %0,5) */
export function totalsMatch(inv: Pick<ParsedInvoice, 'lines' | 'subtotal'>) {
  const sum = inv.lines.reduce((a, l) => a + (l.lineTotal ?? (netUnitPrice(l) ?? 0) * l.quantity), 0);
  if (inv.subtotal === null || inv.subtotal === undefined) return { sum, ok: true, diff: 0 };
  const diff = sum - inv.subtotal;
  return { sum, diff, ok: Math.abs(diff) <= Math.max(1, Math.abs(inv.subtotal) * 0.005) };
}

// ------------------------------------------------------------------ eşleştirme
export interface InvoiceMapping { key: string; name: string; ingredientId: string | null; factor: number | null; ignored: boolean }
export const lineKey = (name: string) => posKey(name);

/** Barkodu taşıyan hammadde */
export const ingredientByBarcode = (ingredients: Ingredient[], code: string | null | undefined) =>
  code ? ingredients.find((i) => i.barcodes?.includes(code.trim())) : undefined;

/** Satır için hammadde: barkod → hafıza → tedarikçi fiyat listesinde bağlı aynı ad → ad benzerliği */
export function suggestLine(name: string, mem: Map<string, InvoiceMapping>, supplierItems: SupplierItem[], ingredients: Ingredient[], barcode?: string | null):
  { ingredientId: string | null; factor: number | null; ignored: boolean; source: 'barcode' | 'memory' | 'supplier' | 'name' | null } {
  const k = lineKey(name);
  const bc = ingredientByBarcode(ingredients, barcode);
  if (bc) return { ingredientId: bc.id, factor: mem.get(k)?.ingredientId === bc.id ? mem.get(k)!.factor : null, ignored: false, source: 'barcode' };
  const m = mem.get(k);
  if (m && (m.ignored || (m.ingredientId && ingredients.some((i) => i.id === m.ingredientId)))) return { ingredientId: m.ignored ? null : m.ingredientId, factor: m.factor, ignored: m.ignored, source: 'memory' };
  const si = supplierItems.find((s) => s.ingredientId && lineKey(s.name) === k && ingredients.some((i) => i.id === s.ingredientId));
  if (si) return { ingredientId: si.ingredientId, factor: null, ignored: false, source: 'supplier' };
  const g = suggestIngredient(ingredients, name);
  return g ? { ingredientId: g.id, factor: null, ignored: false, source: 'name' } : { ingredientId: null, factor: null, ignored: false, source: null };
}
