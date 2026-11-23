import { describe, expect, it } from 'vitest';
import { guessFactor, netUnitPrice, normUnit, parseUbl, parseXml, suggestLine, totalsMatch, lineKey } from './invoice';
import type { Ingredient } from '../types';

const UBL = `<?xml version="1.0" encoding="UTF-8"?>
<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
  <cbc:UBLVersionID>2.1</cbc:UBLVersionID>
  <cbc:ProfileID>TICARIFATURA</cbc:ProfileID>
  <cbc:ID>ABC2026000000123</cbc:ID>
  <cbc:IssueDate>2026-11-20</cbc:IssueDate>
  <cbc:DocumentCurrencyCode>TRY</cbc:DocumentCurrencyCode>
  <!-- yorum <cbc:ID>yanlis</cbc:ID> -->
  <cac:AdditionalDocumentReference><cbc:ID>xslt</cbc:ID></cac:AdditionalDocumentReference>
  <cac:AccountingSupplierParty><cac:Party>
    <cac:PartyIdentification><cbc:ID schemeID="MERSISNO">0123</cbc:ID></cac:PartyIdentification>
    <cac:PartyIdentification><cbc:ID schemeID="VKN">1234567890</cbc:ID></cac:PartyIdentification>
    <cac:PartyName><cbc:Name>Be-Sa Gıda &amp; Tic. A.Ş.</cbc:Name></cac:PartyName>
  </cac:Party></cac:AccountingSupplierParty>
  <cac:AccountingCustomerParty><cac:Party><cac:PartyName><cbc:Name>Restoran</cbc:Name></cac:PartyName></cac:Party></cac:AccountingCustomerParty>
  <cac:TaxTotal><cbc:TaxAmount currencyID="TRY">128.40</cbc:TaxAmount></cac:TaxTotal>
  <cac:LegalMonetaryTotal>
    <cbc:LineExtensionAmount currencyID="TRY">1284.00</cbc:LineExtensionAmount>
    <cbc:TaxExclusiveAmount currencyID="TRY">1284.00</cbc:TaxExclusiveAmount>
    <cbc:PayableAmount currencyID="TRY">1412.40</cbc:PayableAmount>
  </cac:LegalMonetaryTotal>
  <cac:InvoiceLine>
    <cbc:ID>1</cbc:ID>
    <cbc:InvoicedQuantity unitCode="KGM">5</cbc:InvoicedQuantity>
    <cbc:LineExtensionAmount currencyID="TRY">900.00</cbc:LineExtensionAmount>
    <cac:AllowanceCharge><cbc:ChargeIndicator>false</cbc:ChargeIndicator><cbc:Amount currencyID="TRY">100.00</cbc:Amount></cac:AllowanceCharge>
    <cac:TaxTotal><cbc:TaxAmount>90</cbc:TaxAmount><cac:TaxSubtotal><cbc:TaxAmount>90</cbc:TaxAmount><cbc:Percent>10</cbc:Percent></cac:TaxSubtotal></cac:TaxTotal>
    <cac:Item><cbc:Name>MOZZARELLA RENDE</cbc:Name></cac:Item>
    <cac:Price><cbc:PriceAmount currencyID="TRY">200.00</cbc:PriceAmount></cac:Price>
  </cac:InvoiceLine>
  <cac:InvoiceLine>
    <cbc:ID>2</cbc:ID>
    <cbc:InvoicedQuantity unitCode="CS">2</cbc:InvoicedQuantity>
    <cbc:LineExtensionAmount currencyID="TRY">384.00</cbc:LineExtensionAmount>
    <cac:TaxTotal><cac:TaxSubtotal><cbc:Percent>10</cbc:Percent></cac:TaxSubtotal></cac:TaxTotal>
    <cac:Item><cbc:Name><![CDATA[Domates Konservesi <Koli>]]></cbc:Name><cac:StandardItemIdentification><cbc:ID schemeID="GTIN">8690000123457</cbc:ID></cac:StandardItemIdentification></cac:Item>
    <cac:Price><cbc:PriceAmount>192</cbc:PriceAmount></cac:Price>
  </cac:InvoiceLine>
</Invoice>`;

const ing = (p: Partial<Ingredient>) => ({ id: 'x', name: 'x', group: '', unit: 'g', packageSize: 1000, packagePrice: 0, vatPct: 0, wastePct: 0, supplier: '', notes: '', updatedAt: '', priceHistory: [], ...p }) as Ingredient;

describe('XML', () => {
  it('önekten bağımsız ağaç, varlıklar, CDATA, yorum', () => {
    const r = parseXml('<a:x k="1 &amp; 2"><b:y>&lt;t&gt;</b:y><!-- <z/> --><y/><![CDATA[<q>]]></a:x>');
    const x = r.children[0];
    expect(x.name).toBe('x');
    expect(x.attrs.k).toBe('1 & 2');
    expect(x.children.map((c) => c.name)).toEqual(['y', 'y']);
    expect(x.children[0].text).toBe('<t>');
    expect(x.text).toBe('<q>');
  });
});

describe('e-Fatura', () => {
  const inv = parseUbl(UBL);
  it('başlık bilgileri', () => {
    expect(inv).toMatchObject({ invoiceNo: 'ABC2026000000123', date: '2026-11-20', supplierName: 'Be-Sa Gıda & Tic. A.Ş.', supplierTaxId: '1234567890', currency: 'TRY', subtotal: 1284, vatTotal: 128.4, total: 1412.4 });
  });
  it('satırlar: miktar, birim, indirim, KDV, tutar', () => {
    expect(inv.lines).toEqual([
      { name: 'MOZZARELLA RENDE', barcode: null, quantity: 5, unit: 'KGM', unitPrice: 200, discount: 100, vatPct: 10, lineTotal: 900 },
      { name: 'Domates Konservesi <Koli>', barcode: '8690000123457', quantity: 2, unit: 'CS', unitPrice: 192, discount: null, vatPct: 10, lineTotal: 384 },
    ]);
    expect(totalsMatch(inv).ok).toBe(true);
  });
  it('fatura olmayan XML', () => {
    expect(() => parseUbl('<foo/>')).toThrow(/bulunamadı/);
  });
});

describe('birim ve fiyat', () => {
  it('birim kodları', () => {
    expect(['KGM', 'Kg', 'C62', 'NIU', 'Adet', 'KOLİ', 'CS', 'LTR', 'gr', 'xyz'].map(normUnit)).toEqual(['kg', 'kg', 'adet', 'adet', 'adet', 'koli', 'koli', 'lt', 'g', null]);
  });
  it('fatura birimi → temel birim çarpanı', () => {
    expect(guessFactor('KGM', ing({ unit: 'g' }))).toBe(1000);
    expect(guessFactor('LTR', ing({ unit: 'ml' }))).toBe(1000);
    expect(guessFactor('KOLİ', ing({ unit: 'g', packageSize: 4800 }))).toBe(4800);
    expect(guessFactor('ADET', ing({ unit: 'adet', packageSize: 30 }))).toBe(1);
    expect(guessFactor('DZN', ing({ unit: 'adet' }))).toBe(12);
    expect(guessFactor('LTR', ing({ unit: 'g' }))).toBeNull();
  });
  it('net birim fiyat: tutar varsa tutar/miktar, yoksa fiyat − indirim', () => {
    expect(netUnitPrice({ quantity: 5, unitPrice: 200, discount: 100, lineTotal: 900 })).toBe(180);
    expect(netUnitPrice({ quantity: 5, unitPrice: 200, discount: 100, lineTotal: null })).toBe(180);
    expect(netUnitPrice({ quantity: 0, unitPrice: 200, discount: null, lineTotal: null })).toBeNull();
  });
  it('toplam uyuşmazlığı', () => {
    expect(totalsMatch({ subtotal: 1000, lines: [{ name: 'a', quantity: 1, unit: null, unitPrice: null, discount: null, vatPct: null, lineTotal: 900 }] })).toMatchObject({ ok: false, diff: -100 });
  });
});

describe('eşleştirme önerisi', () => {
  const ings = [ing({ id: 'moz', name: 'Mozzerella Rende' }), ing({ id: 'dom', name: 'Domates Konserve' })];
  it('hafıza → tedarikçi listesi → ad benzerliği', () => {
    const mem = new Map([[lineKey('MOZZARELLA RENDE'), { key: lineKey('MOZZARELLA RENDE'), name: 'x', ingredientId: 'moz', factor: 1000, ignored: false }]]);
    expect(suggestLine('Mozzarella Rende', mem, [], ings)).toMatchObject({ ingredientId: 'moz', factor: 1000, source: 'memory' });
    expect(suggestLine('Demko Domates', new Map(), [{ id: 's', name: 'DEMKO DOMATES', ingredientId: 'dom', prices: {}, date: '' }], ings)).toMatchObject({ ingredientId: 'dom', source: 'supplier' });
    expect(suggestLine('MOZZARELLA RENDE 2KG', new Map(), [], ings)).toMatchObject({ ingredientId: 'moz', source: 'name' });
    expect(suggestLine('Taşıma bedeli', new Map(), [], ings)).toMatchObject({ ingredientId: null, source: null });
  });
});

describe('barkod', () => {
  it('e-Fatura satırından barkod okunur', () => {
    const inv = parseUbl(UBL);
    expect(inv.lines[0].barcode).toBeNull();
    expect(inv.lines[1].barcode).toBe('8690000123457');
  });
  it('barkod eşleşmesi addan önce gelir', () => {
    const ings = [ing({ id: 'moz', name: 'Mozzerella Rende' }), ing({ id: 'sal', name: 'Salça', barcodes: ['8690000123457'] })];
    const s = suggestLine('Domates Konservesi', new Map(), [], ings, '8690000123457');
    expect(s).toMatchObject({ ingredientId: 'sal', source: 'barcode' });
    expect(suggestLine('Domates Konservesi', new Map(), [], ings, '999')).not.toMatchObject({ source: 'barcode' });
  });
});
