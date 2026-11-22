# Maliyet Yönetimi (Cost App)

`12 EYLÜL 2026 COST.xlsx` dosyasındaki maliyet hesap cetvelinin web uygulaması.

## Çalıştırma

```bash
npm install        # ilk seferde
npm run dev        # http://localhost:5173
npm run build      # dist/ klasörüne statik site üretir (herhangi bir web sunucusunda çalışır)
npm test           # hesap motoru ve veri işlemleri testleri
```

Veriler tarayıcıda (localStorage) saklanır. **Ayarlar → JSON yedeği indir** ile düzenli yedek alın;
başka bir bilgisayarda **Yedeği geri yükle** ile açabilirsiniz.

## Excel'den gelenler

| Excel | Uygulama |
|---|---|
| Hammadde listesi (ÜRÜN FİYATI, + KDV) | **Hammaddeler**: paket fiyatı, KDV, fire %, birim maliyet, fiyat geçmişi |
| Domates sos, pizza hamuru vb. reçeteler | **Ara Reçeteler**: çıkan miktar, ek katsayı (×1,35 gibi), birim maliyet |
| Pizzalar, Salatalar… reçete blokları | **Ürünler**: satır satır reçete, verim %, porsiyon |
| Ürün / Maliyet / Tavsiye / Eski / Satış / Kâr Oranı tabloları | **Menüler** (Ana Menü, Mest): kategori bazında fiyat tablosu |
| COST KAR ORANI ORTALAMASI | Menü sayfası üstündeki kategori ortalamaları ve **Genel Bakış** |
| Toppingler (×3 tavsiye) | **Toppingler** |
| Fiyat Karşılaştırma (Be-Sa / Metro / Sapori) | **Tedarikçiler** |

Hesaplar Excel ile aynıdır: tavsiye fiyat = maliyet × 3,3, kâr oranı = 1 − maliyet / satış.
124 ürünün tamamı Excel değerleriyle karşılaştırılarak doğrulandı (`src/lib/calc.test.ts`).

## Ek özellikler

- **Toplu fiyatlandırma**: yüzde veya tutar zammı, tavsiye fiyat, hedef food cost'a göre fiyat; yuvarlama ve önizleme
- **Fiyat simülasyonu**: "Bonfile %15, tüm sebzeler %8 zamlanırsa?" senaryoları, marjı koruyan fiyat önerisi, senaryo kaydetme
- **Menü mühendisliği**: satış adetleriyle Yıldız / Beygir / Bilmece / Zayıf sınıflandırması
- **Fiyat geçmişi** ve grafiği; Excel/CSV fiyat listesinden toplu fiyat güncelleme
- **Çoklu menü / şube**: aynı reçete farklı menülerde farklı fiyatla
- **Veri kontrolü**: zararına satılan, fiyatı eksik, reçetesi boş ürünler, silinmiş kayıtlara bağlı satırlar
- Tüm veriyi Excel'e aktarma, yazdırılabilir menü fiyat listesi, karanlık tema, ⌘K / Ctrl+K hızlı arama
- İsteğe bağlı: satış fiyatlarını KDV dahil kabul edip food cost'u net fiyattan hesaplama

## Excel'i yeniden içe aktarma

Excel dosyası güncellenirse başlangıç verisi yeniden üretilebilir:

```bash
pip install openpyxl
npm run seed     # tools/convert_excel.py → src/data/seed.json
npm test
```

Dönüştürücü, Excel'de bulunan formül hatalarını düzeltir ve hepsini uygulamadaki
**Veri Kontrolü → Excel aktarım raporu** sekmesinde listeler.
