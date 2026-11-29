# Maliyet Yönetimi (Cost App)

`12 EYLÜL 2026 COST.xlsx` dosyasındaki maliyet hesap cetvelinin web uygulaması.

## Mimari

```
Tarayıcı (React)  ──/api──►  Node.js API (server/)  ──►  MySQL  (tablo öneki: cost_)
```

- Veriler **MySQL 8** (veya MariaDB 10.5+) veritabanında, `cost_` önekli tablolarda tutulur (`cost_Products`, `cost_Users` …).
  Veritabanındaki diğer tablolara dokunulmaz. Önek `.env` içindeki `DB_SCHEMA` ile değiştirilebilir.
- Tablolar ilk çalıştırmada otomatik oluşturulur. Excel'den aktarılan başlangıç verisi yalnızca `DB_AUTO_SEED=true` ise ve veritabanı boşsa yüklenir.
- Sorgular `server/db.js` katmanından geçer: kod `@parametre` ve `[Sütun]` yazımını kullanır, katman bunları MySQL'e çevirir.
- Düzenlemeler önce taslak olarak tutulur; ekranın altındaki **Kaydet** (veya ⌘S / Ctrl+S) ile değişiklik listesi gösterilir ve onaylanınca veritabanına yazılır. **Vazgeç** son kaydedilen hale döndürür. Satış girişi, mal girişi, sayım ve fire kayıtları da onay penceresiyle kaydedilir.

## Kurulum

1. Bağımlılıkları kurun: `npm install` (Node.js 16 veya üstü)
2. `.env.example` dosyasını `.env` olarak kopyalayıp veritabanı bilgilerini girin.
   Veritabanı kullanıcısının ilk kurulumda `CREATE`, `ALTER`, `INDEX` ve `REFERENCES` yetkisi olmalı.
   Sonrasında okuma/yazma (`SELECT/INSERT/UPDATE/DELETE`) yetkisi yeterlidir.
   Yerelde denemek için: `docker run -d -p 13306:3306 -e MYSQL_ROOT_PASSWORD=... -e MYSQL_DATABASE=CostAppTest mysql:8.0`
3. Bağlantıyı test edin: `npm run db:check`
4. Tabloları oluşturun: `npm run db:migrate` (Excel deneme verisi isteniyorsa: `npm run db:seed`)

## Çalıştırma

```bash
npm run dev        # geliştirme: API (3001) + arayüz (http://localhost:5173)

npm run build      # canlı ortam: arayüzü derler
npm start          # API + derlenmiş arayüz aynı porttan: http://sunucu:3001
npm test           # testler
```

Veritabanı komutları:

| Komut | Ne yapar |
|---|---|
| `npm run db:check` | Bağlantıyı test eder |
| `npm run db:migrate` | Eksik tabloları oluşturur (veriye dokunmaz) |
| `npm run db:seed` | Veritabanı boşsa Excel başlangıç verisini yükler |
| `npm run db:seed -- --force` | **Tüm veriyi silip** başlangıç verisini yükler |

Uçtan uca veritabanı testleri (yalnızca test veritabanında çalıştırın, `cost_` tablolarındaki veriyi siler):
`DB_DATABASE=CostAppE2E npm run test:db`

### Tablolar (`cost_` öneki)

`Ingredients`, `IngredientPrices` (fiyat geçmişi), `SubRecipes`, `Products`, `RecipeLines` (ürün, ara reçete ve
topping satırları), `Menus`, `MenuCategories`, `MenuItems`, `Toppings`, `Suppliers`, `SupplierItems`,
`SupplierPrices`, `Sales`, `Scenarios`, `ImportIssues`, `Settings`, `SalesOrders`, `SalesOrderItems`,
`StockMovements` (stok hareketleri), `PosMappings`, `PosTemplates`, `PurchaseOrders`, `PurchaseOrderItems`, `Invoices`, `InvoiceMappings`, `Notifications`, `NotificationReads`, `AlertState`, `Users`, `Sessions`, `AuditLog` (değişiklik geçmişi), `EntityVersions`
(eşzamanlı düzenleme kontrolü).

## Kullanıcılar ve yetkiler

- İlk açılışta **İlk kurulum** ekranı gelir; gereken kod sunucuda `logs/ilk-kurulum-kodu.txt` dosyasındadır.
- Roller: Yönetici, Şef, Satın alma, Kasa / Servis, İzleyici (ayrıntı: [deploy/README.md](deploy/README.md)). Yönetici, **Kullanıcılar → Roller ve yetkiler** tablosundan rollerin yetkilerini değiştirebilir, yeni rol ekleyebilir; Yönetici rolü her zaman tam yetkilidir.
  Yetkiler hem arayüzde (yetkisiz alanlar salt okunur) hem API'de uygulanır.
- Her kayıt değişikliği kim/ne zaman/eski → yeni değer olarak **Değişiklik Geçmişi**'ne yazılır;
  ürün, ara reçete ve hammadde sayfalarında o kaydın geçmişi görünür.
- İki kişi aynı kaydı değiştirirse ikinci kaydeden uyarılır (güncel hali yükle veya üzerine yaz).
- API testi (yalnızca adında e2e/test geçen veritabanında): `DB_INTEGRATION=1 DB_DATABASE=CostAppE2E npx vitest run server/api.integration.test.ts`

## Satış girişi ve stok

- **Satış Girişi** sayfasında satılan ürünler ve adetleri elle girilir. Kaydedince her ürünün reçetesi
  en alttaki hammaddelere kadar açılır (ara reçeteler, iç içe ürünler ve verim/fire yüzdeleri dahil)
  ve bu miktarlar stoktan düşülür. Girişi silmek stoku geri alır.
- **Stok** sayfası: güncel stok, minimum stok uyarıları, stok değeri; mal girişi (isteğe bağlı olarak
  yeni paket fiyatını hammaddeye işler), toplu sayım (fark "sayım farkı" olarak kaydedilir) ve fire kaydı.
- Stok miktarları hammaddenin temel biriminde (g, ml, adet) tutulur; ekranda kg/lt olarak gösterilir.
- İlk kullanımda **Stok → Sayım gir** ile eldeki mevcut stokları girin.
- Satış girişleri **Menü Mühendisliği**'ne aylık adet olarak aktarılabilir.
- **Alarmlar**: hammadde zammı (%X ve üzeri; etkilenen ürünlerin maliyet ve food cost değişimiyle), food cost uyarı
  eşiğinin aşılması, minimum stoğun altına inme ve yeni sayımda açıklanamayan kayıp. Sunucu her kayıttan birkaç saniye
  sonra ve 15 dakikada bir kontrol eder (maliyet hesabının sunucu kopyası `server/costing.js`, istemciyle aynı sonucu
  verdiği testle doğrulanır). Bildirimler zil simgesinde kullanıcı bazında okundu bilgisiyle görünür; herkes hangi
  uyarıları alacağını ve e-posta sıklığını (anında / günlük / haftalık) seçer. Eşikler Ayarlar → Alarmlar'da.
  E-posta için `.env`: `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`, `APP_URL`.
- **Faturalar** (Satın alma): e-Fatura / e-Arşiv **XML** doğrudan okunur; fotoğraf ve **PDF** faturalar Claude
  (yapay zeka) ile okunur — bunun için sunucunun `.env` dosyasına `ANTHROPIC_API_KEY` eklenmelidir (yoksa yalnızca
  XML ve elle giriş çalışır). Satırlar hammaddelerle eşleştirilir (öneri; eşleştirme ve birim çarpanı hatırlanır),
  onaylanınca mal girişi yapılır, fiyatı değişen hammaddeler fiyat geçmişine fatura no ile işlenir ve fatura dosyası
  veritabanında arşivlenir (Stok geçmişinde ataç simgesiyle açılır). Aynı fatura ikinci kez işlenirken uyarı verilir.
- **Sipariş** (Satın alma): son 7/14/28 günlük tüketim hızına, minimum stoğa, tedarikçinin tedarik süresine ve
  emniyet payına göre sipariş verilmesi gereken hammaddeler tam paket olarak önerilir; tedarikçiye göre gruplanır
  (hammaddede yazılı tedarikçi, yoksa fiyat karşılaştırmasındaki en ucuz). Taslak → verildi → teslim alındı akışı;
  sipariş WhatsApp/kopyala/yazdır (PDF)/Excel ile gönderilir, teslim alınınca tek tıkla mal girişine dönüşür ve
  değişen fiyatlar isteğe bağlı olarak hammaddeye işlenir.
- **Varyans Raporu** (Analiz): iki sayım arasında gerçek tüketim (açılış + giriş − kapanış), satışlardan
  hesaplanan teorik tüketim, kayıtlı fire ve açıklanamayan kayıp (₺, alış fiyatı + KDV ile). En çok kayıp veren
  10 hammadde, sayım dönemlerine göre karşılaştırma ve Excel. Genel Bakış'ta son sayım dönemindeki kayıp görünür.
  Sayımda farkı 0 olan kalemler de kaydedilir (hangi kalemin sayıldığı bilinsin diye).
- **POS Aktarımı**: kasanın günlük ürün satış raporu (Excel/CSV, Z raporu) yüklenir. Sütunlar otomatik
  tahmin edilir ve şablon olarak saklanabilir; POS ürün adları reçetelerle bir kez eşleştirilir (öneri sunulur,
  içecek gibi reçetesizler "yok say" ile geçilir) ve sonraki aktarımlarda hatırlanır. Tarih sütunu varsa çok
  günlü dosyalar gün gün aktarılır. Aynı gün daha önce aktarıldıysa uyarı verilir; eski aktarım silinip yenisiyle
  değiştirilebilir. Gerçek satış tutarı, menü fiyatı, indirim ve ikram adedi ayrı saklanır.

## Excel'den gelenler

| Excel | Uygulama |
|---|---|
| Hammadde listesi (ÜRÜN FİYATI, + KDV) | **Hammaddeler**: paket fiyatı, KDV, fire %, birim maliyet, fiyat geçmişi |
| Domates sos, pizza hamuru vb. reçeteler | **Ara Reçeteler**: çıkan miktar, ek katsayı (×1,35 gibi), birim maliyet |
| Pizzalar, Salatalar… reçete blokları | **Ürünler**: satır satır reçete, verim %, porsiyon (Mest'e özgü reçeteler de burada) |
| Ürün / Maliyet / Tavsiye / Eski / Satış / Kâr Oranı tabloları | **Ana Menü**: kategori bazında fiyat tablosu |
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
- **Satış girişi ve stok takibi**: satışlar reçeteye göre hammadde stoğundan düşülür
- **Aktif / pasif ve menüde göster**: pasif ürünler menüde görünmez ve analizlere (ortalamalar, simülasyon, menü mühendisliği) dahil edilmez; menüde gizlenen ürünün yeri ve fiyatı korunur
- **Veri kontrolü**: zararına satılan, fiyatı eksik, reçetesi boş ürünler, silinmiş kayıtlara bağlı satırlar
- Tüm veriyi Excel'e aktarma, yazdırılabilir menü fiyat listesi, karanlık tema, ⌘K / Ctrl+K hızlı arama
- İsteğe bağlı: satış fiyatlarını KDV dahil kabul edip food cost'u net fiyattan hesaplama

## Excel'i yeniden içe aktarma

Excel dosyası güncellenirse başlangıç verisi yeniden üretilebilir:

```bash
pip install openpyxl
npm run seed                 # tools/convert_excel.py → src/data/seed.json
npm test
npm run db:seed -- --force   # veritabanına yükle (mevcut veriyi siler!)
```

Dönüştürücü, Excel'de bulunan formül hatalarını düzeltir ve hepsini uygulamadaki
**Veri Kontrolü → Excel aktarım raporu** sekmesinde listeler.
