# Yol Haritası / Yapılacaklar

Maliyet Yönetimi uygulaması için planlanan geliştirmeler, öncelik sırasıyla.
Maddeler sırayla tek tek yapılacak. Tamamlanan madde `[x]` ile işaretlenir ve
yanına commit numarası yazılır.

**Efor:** S = birkaç saat · M = 1–2 gün · L = 3+ gün

### Durum (23.11.2026)

- Tamamlanan: 1, 2a, 3–14 (ayrıntı en altta)
- Kalan geliştirme: **2b** (POS'tan otomatik çekme — POS markası ve API erişimi bekleniyor)
- Bekleyen kullanıcı işleri: madde 0 (sunucu kurulumu, Anthropic kredisi, SMTP); kredi yüklenince fatura okuma,
  alerjen önerisi ve asistan gerçek veriyle denenip istem (prompt) ayarı yapılacak

---

## 0. Hazırlık ve açık konular (sürekli)

Yeni özelliklerden bağımsız, fırsat buldukça kapatılacak işler.

- [x] API .NET 10'a taşındı (DDD, EF Core, FusionCache; MySQL varsayılan, SQL Server / PostgreSQL ayardan): [api/README.md](api/README.md)
- [ ] GoDaddy Plesk'e .NET paketiyle kurulum ve MySQL bağlantısı (`appsettings.Production.json`)
- [ ] Uygulamanın şirket sunucusuna kurulumu ve sabit adresle yayınlanması: rehber [deploy/README.md](deploy/README.md)
  - [ ] Uygulamayı sunucuya kurma (Plesk / IIS: `npm run publish:windows`, Linux: `deploy/linux/cost-app.service`)
  - [ ] Cloudflare'de adlandırılmış tünel ve sabit adres (ör. `maliyet.sirketiniz.com`)
  - [ ] Cloudflare Access ile e-posta tabanlı giriş
  - [x] Kod için özel GitHub deposu: https://github.com/gtorun90/cost-app
- [ ] Docker'daki test veritabanlarının (`costapp-mssql-test`, `costapp-mysql-test`, `costapp-mysql84`) gerçek sunucuya geçince kaldırılması
- [ ] Excel'den gelen veri sorunlarının gözden geçirilmesi (**Veri Kontrolü** sayfası):
  - [ ] Keçi Peynirli Salata zararına satılıyor (maliyet 323 ₺, fiyat 310 ₺)
  - [ ] Beef Stroganoff (Ana Menü) reçetesi boş
  - [ ] Tartar Sos ve Salsa Sos reçetelerde Sweet Chilli fiyatıyla hesaplanıyor
  - [ ] Fiyatı girilmemiş 6 menü ürünü
- [ ] Tedarikçi önerilerinin gözden geçirilip bağlanması (77/108 bağlanabilir)
- [ ] Node.js'in 18+ sürümüne yükseltilmesi (şu an 16; bazı araçlar 18 istiyor, Claude SDK'sı şimdilik `undici` ile çalışıyor)
- [ ] Fatura okuma (madde 5) için Anthropic hesabına kredi yüklenmesi: console.anthropic.com → Plans & Billing
  - [x] `ANTHROPIC_API_KEY` `.env`'ye eklendi
  - [ ] Kredi yüklenince örnek fatura (fotoğraf + PDF) ile gerçek okuma testi
- [ ] Alarm e-postaları (madde 6) için `.env`'ye SMTP bilgileri ve `APP_URL`
- [x] Test yayınındaki tarayıcı şifresi (Basic Auth) kaldırıldı; giriş yalnızca uygulama ekranında
- [x] Mac'ten test yayını tek komutla: `./deploy/mac/test-yayini.sh` (bilgisayar kapanınca yayın durur, adres her başlatmada değişir)

---

## 1. Kullanıcı girişi ve yetkiler — **Öncelik: Kritik** · Efor: L · ✅ Tamamlandı

Uygulamayı birden fazla kişiye açmadan önce şart.

- [x] Kullanıcı tablosu, güvenli parola saklama (scrypt), giriş/çıkış ekranı, oturum (cookie)
- [x] Roller: **Yönetici** (her şey), **Şef** (reçete, ara reçete), **Satın alma** (hammadde fiyatı, mal girişi, sayım, tedarikçi), **Kasa / Servis** (yalnızca satış girişi), **İzleyici** (salt okuma)
- [x] Yetkilerin hem API'de hem arayüzde uygulanması (yetkisiz düğmeler gizli veya pasif)
- [x] Değişiklik kaydı (audit log): kim, ne zaman, hangi kaydı, eski değer → yeni değer
- [x] "Değişiklik geçmişi" ekranı (ürün ve hammadde bazında filtre)
- [x] Kullanıcı yönetimi ekranı (ekle, rol ver, pasif yap, parola sıfırla)
- [x] Aynı kaydı iki kişi aynı anda düzenlerse uyarı (sürüm kontrolü)

**Kabul:** Rolü "Kasa" olan kullanıcı fiyat değiştiremez, API de reddeder; her kayıt değişikliği audit log'da görünür.

---

## 2. POS satış aktarımı — **Öncelik: Kritik** · Efor: M → L · ✅ 2a tamamlandı

Elle satış girişini ortadan kaldırmak.

- [x] **2a. Z raporu içe aktarma (M):** POS'un günlük satış raporunu (Excel/CSV) yükleme
  - [x] Sütun eşleştirme (ürün adı, adet, tutar) ve şablonun kaydedilmesi
  - [x] POS ürün adı ↔ reçete eşleştirmesi (bir kez yapılır, hatırlanır; aranabilir seçici ve öneri)
  - [x] Eşleşmeyen ürünlerin listelenmesi; içe aktarma önizlemesi ve onay
  - [x] Aynı günün iki kez aktarılmasına karşı uyarı (eskisini değiştir seçeneğiyle)
- [ ] **2b. Doğrudan entegrasyon (L):** kullanılan POS'un API'si varsa otomatik günlük çekme — **POS markası ve API erişimi bekleniyor**
- [x] Satış tutarının POS'tan gelen gerçek fiyatla kaydedilmesi (indirim ve ikramların ayrı görünmesi)

**Kabul:** Bir günlük Z raporu 1 dakikada aktarılır; stok otomatik düşer, Genel Bakış güncellenir.

---

## 3. Varyans raporu (teorik ve gerçek tüketim) — **Öncelik: Yüksek** · Efor: M · ✅ Tamamlandı

Para kaybının nerede olduğunu göstermek. Gereksinim: düzenli sayım ve satış verisi (madde 2).

- [x] İki sayım tarihi arasında hesaplanacaklar:
  - açılış stoğu + mal girişleri − kapanış stoğu = **gerçek tüketim**
  - satışlardan reçeteyle hesaplanan = **teorik tüketim**
- [x] Hammadde bazında fark (miktar ve ₺), farkın büyüklüğüne göre sıralama
- [x] Kayıtlı fire hareketlerinin ayrı gösterilmesi (açıklanan ve açıklanamayan kayıp)
- [x] Dönemsel karşılaştırma ve Genel Bakış'a "açıklanamayan kayıp ₺" göstergesi
- [x] Excel'e aktarma

**Kabul:** Seçilen dönem için en çok kayıp veren 10 hammadde ₺ olarak listelenir.

---

## 4. Otomatik sipariş önerisi — **Öncelik: Yüksek** · Efor: M · ✅ Tamamlandı

- [x] Hammadde başına tüketim hızı (son 7/14/28 gün ortalaması)
- [x] Minimum stok ve tedarik süresine göre "sipariş verilmesi gereken" listesi ve önerilen miktar (paket olarak)
- [x] Önerinin en ucuz / tercih edilen tedarikçiye göre gruplanması
- [x] Sipariş formu: düzenle → PDF/Excel/WhatsApp metni olarak gönder
- [x] Sipariş durumu (verildi → teslim alındı); teslim alınınca tek tıkla mal girişine dönüşmesi

**Kabul:** Stok sayfasından tek tıkla, tedarikçi bazında hazırlanmış sipariş listesi alınır.

---

## 5. Fatura okuma — **Öncelik: Orta-Yüksek** · Efor: L · ✅ Tamamlandı (fotoğraf/PDF için .env'de ANTHROPIC_API_KEY gerekir)

- [x] Fatura fotoğrafı veya PDF yükleme; yapay zeka ile kalem, miktar ve fiyat çıkarma
- [x] e-Fatura (UBL-XML) dosyasından doğrudan okuma
- [x] Fatura kalemi ↔ hammadde eşleştirmesi (öneri ve hatırlama, tedarikçi eşleştirmesiyle ortak)
- [x] Önizleme → onay → mal girişi ve fiyat güncellemesi (fiyat geçmişine fatura no ile)
- [x] Faturanın arşivlenmesi (dosya ekli mal girişi)

**Kabul:** Bir fatura yüklenip onaylanınca stok ve hammadde fiyatları güncellenir.

---

## 6. Fiyat ve maliyet alarmları — **Öncelik: Orta-Yüksek** · Efor: S → M · ✅ Tamamlandı (e-posta için .env'de SMTP gerekir)

- [x] Kurallar: hammadde zammı %X üstü · ürün food cost'u eşik üstü · stok minimumun altı · varyans eşik üstü
- [x] Uygulama içi bildirim merkezi (zil simgesi, okundu işareti)
- [x] E-posta bildirimi (SMTP ayarı) ve günlük/haftalık özet e-postası
- [x] Kullanıcı bazında bildirim tercihleri (madde 1'e bağlı)

**Kabul:** Mozzarella %10 zamlanınca ilgili kişiye etkilenen ürünlerle birlikte bildirim gider.

---

## 7. Alerjen ve besin değerleri — **Öncelik: Orta** · Efor: M · ✅ Tamamlandı

- [x] Hammaddeye 14 yasal alerjen işareti ve 100 g başına kalori, protein, yağ ve karbonhidrat
- [x] Hammadde listesinde toplu alerjen/besin girişi; yapay zeka ile öneri (ad ve faturadaki ürün adından; onaylı)
- [x] Ara reçete ve ürünlerde otomatik toplama (reçete açılımı ve verim/fire hesabı mevcut)
- [x] Ürün sayfasında alerjen rozetleri ve porsiyon besin değeri
- [x] Menü sayfasında (yazdırma dahil), Excel'de ve QR menüde alerjen gösterimi
- [x] Veri Kontrolü: alerjen bilgisi girilmemiş hammaddeler listesi

**Kabul:** Margarita'nın alerjenleri (gluten, süt) ve kalorisi otomatik görünür.

---

## 8. Reçete kartı ve fotoğraf — **Öncelik: Orta** · Efor: S → M · ✅ Tamamlandı

- [x] Ürün ve ara reçeteye fotoğraf yükleme (veritabanında, fatura arşivi gibi)
- [x] Hazırlanış adımları (sıralı, isteğe bağlı adım fotoğrafı), pişirme süresi, servis notu
- [x] Yazdırılabilir A4/A5 mutfak reçete kartı (maliyetsiz sürüm de)
- [x] Reçete sürüm geçmişi: eski reçeteye bakma ve geri alma (değişiklik kaydı ve kayıt anlık görüntüleri mevcut, madde 1)

**Kabul:** Her ürün için mutfağa asılabilecek reçete kartı tek tıkla yazdırılır.

---

## 9. Hazırlık (prep) planı — **Öncelik: Orta** · Efor: M · ✅ Tamamlandı

Gereksinim: satış geçmişi (madde 2).

- [x] Gün ve hafta günü bazında beklenen satış tahmini (geçmiş haftaların ortalaması)
- [x] Beklenen satışa göre gereken ara reçete miktarı (domates sos, hamur vb.) ve mevcut hazırlık stoğu
- [x] Günlük hazırlık listesi (yazdırılabilir; mutfak tableti görünümü)
- [x] Ara reçete üretim kaydı (üretilen miktar stoğa girer, hammaddeler düşer; satışta ara reçete stoğundan düşülür)
- [x] Sipariş önerisine (madde 4) hazırlık planındaki ihtiyacın eklenmesi (ara reçete üretiminde düşen hammaddeler tüketim hızına sayılır)

**Kabul:** Her sabah "bugün 3 kg domates sos, 45 top hamur hazırla" listesi oluşur.

---

## 10. Dijital / QR menü — **Öncelik: Orta** · Efor: M · ✅ Tamamlandı

- [x] "Menüde göster" işaretli aktif ürünlerden herkese açık menü sayfası (maliyet bilgisi olmadan)
- [x] Kategori sırası, ürün fotoğrafı, açıklama, alerjen ve fiyat
- [x] QR kod üretimi (masa veya şube bazında)
- [x] Çoklu dil (TR/EN) ve tema/logo ayarı
- [x] Fiyat değişince menünün kendiliğinden güncellenmesi
- [x] Herkese açık sayfa için giriş gerektirmeyen ayrı adres; yalnızca menü verisi (maliyet, tedarikçi vb. asla)

**Kabul:** Telefonla QR okutulunca güncel menü açılır; pasif ve gizli ürünler görünmez.

---

## 11. Çoklu şube — **Öncelik: Orta** · Efor: L · ✅ Tamamlandı

Altyapının bir kısmı (birden fazla menü) hazır.

- [x] Şube tanımı; kullanıcıların şubelere atanması (rol/yetki altyapısı hazır, madde 1)
- [x] Şube bazında stok, satış, sayım ve menü fiyatları (şubeye menü atanır); ortak reçete havuzu
- [x] Şubeler arası transfer (stok hareketi)
- [x] Şube bazında POS aktarımı, sipariş, fatura ve alarmlar (madde 2–6)
- [x] Merkez paneli: şubeleri karşılaştırma (ciro, food cost, varyans)

**Kabul:** İki şube ayrı stok tutar; merkez panelinde yan yana karşılaştırılır.

---

## 12. Bütçe ve hedefler — **Öncelik: Orta-Düşük** · Efor: S → M · ✅ Tamamlandı

- [x] Aylık ciro, food cost % ve satın alma bütçesi hedefi (şube bazında)
- [x] Genel Bakış'ta hedefe göre ilerleme (ay sonu tahmini dahil)
- [x] Kategori bazında hedef food cost (ör. içecek %20, ana yemek %32)
- [x] Hedeften sapınca alarm (madde 6 altyapısıyla); satın alma bütçesinin faturalarla (madde 5) takibi

**Kabul:** Ay ortasında "bu gidişle ay sonu food cost %29, hedef %28" görünür.

---

## 13. Mobil kullanım ve barkod — **Öncelik: Orta-Düşük** · Efor: M · ✅ Tamamlandı

- [x] Sayım ve mal girişi için mobil öncelikli sade ekranlar (Mobil Sayım / Giriş); satış girişi mevcut ekranda
- [x] Telefon kamerasıyla barkod okutma (hammaddeye barkod alanı; e-Fatura satırındaki barkodla otomatik eşleştirme)
- [x] Ana ekrana eklenebilir uygulama (PWA); zayıf bağlantıda taslak tutma
- [x] Sayımın raf/bölge sırasına göre yapılması (sayım listesi şablonları)

**Kabul:** Depoda telefonla barkod okutarak sayım yapılıp kaydedilebilir.

---

## 14. Yapay zeka asistanı — **Öncelik: Düşük (ama farklılaştırıcı)** · Efor: L · ✅ Tamamlandı (çalışması için Anthropic hesabına kredi gerekir)

Gereksinim: yeterli satış ve stok geçmişi. Claude API bağlantısı fatura okumayla (madde 5) hazır.

- [x] Uygulama verisi üzerinde soru-cevap: "Geçen ay neden food cost arttı?", "En çok kayıp hangi üründe?"
- [x] Doğal dille senaryo: "Pizzalara %8 zam yaparsam aylık kâr ne olur?" → simülasyon
- [x] Haftalık otomatik içgörü raporu (anomali, fırsat, öneri)
- [x] Menü mühendisliğine göre öneri (kaldırılacak, fiyatı artırılacak, öne çıkarılacak ürünler)
- [x] Veri gizliliği: hangi verinin modele gönderileceğinin ayarı

**Kabul:** Asistan sorulara uygulamadaki gerçek rakamlarla ve kaynak ekranlara bağlantıyla yanıt verir.

---

## Tamamlananlar

- [x] Excel cost cetvelinin web uygulamasına dönüştürülmesi (`73ffbd2`)
- [x] MS SQL veritabanı desteği (`5826bcf`)
- [x] Satış girişi ve stok takibi (`f722859`)
- [x] Kullanıcı girişi, roller, değişiklik geçmişi ve eşzamanlı düzenleme uyarısı (madde 1, `13797d5`)
- [x] POS Z raporu içe aktarma (madde 2a, `779e5a9`)
- [x] Varyans raporu ve Genel Bakış'ta açıklanamayan kayıp göstergesi (madde 3, `632085f`)
- [x] Otomatik sipariş önerisi ve satın alma siparişleri (madde 4, `e17a07e`)
- [x] Fatura okuma: e-Fatura XML, yapay zeka ile fotoğraf/PDF, arşiv ve mal girişi (madde 5, `02e5a50`)
- [x] Fiyat ve maliyet alarmları: bildirim merkezi, e-posta, kullanıcı tercihleri (madde 6, `9ac0d7f`)
- [x] Aranabilir hammadde seçici: mal girişi (`afb58c0`), tedarikçi (`5f34da6`)
- [x] Onaylı kaydetme (otomatik kayıt yerine) (`ea7dd8d`)
- [x] Ürünlerde aktif/pasif ve menüde göster (`e7fe992`)
- [x] Toplu fiyatlandırmada manuel giriş (`bad69b4`)
- [x] Detaylı Genel Bakış paneli (`928bc43`)
- [x] Genel Bakış'ta bölüm bazında ve toplu Excel'e aktarma (`5fc323c`)
- [x] Ücretsiz PDF fatura okuma: tarayıcıda metin çıkarma, tablo başlığı tanıma (GİB şablonu dahil), GİB karekodu, tedarikçiye özel sütun eşleştirmesi; yapay zeka yalnız fotoğraf/taranmış PDF için
- [x] Yapay zeka asistanı: veriyle soru-cevap, fiyat senaryosu, menü mühendisliği önerisi, haftalık içgörü raporu, veri gizliliği ayarı (madde 14)
- [x] Mobil ve barkod: telefonla sayım ve mal girişi, kamerayla barkod, e-Fatura barkod eşleştirme, sayım şablonları, PWA, çevrimdışı taslak (madde 13)
- [x] Bütçe ve hedefler: şube+ay hedefleri, ay sonu tahmini, Genel Bakış kartı, kategori food cost hedefi, sapma alarmı (madde 12)
- [x] Çoklu şube: şube seçici, şubeye ait stok/satış/sayım/hazırlık/sipariş/fatura, transfer, kullanıcı-şube yetkisi, şube bazında alarm, merkez karşılaştırma (madde 11)
- [x] Dijital (QR) menü: girişsiz herkese açık sayfa, TR/EN, alerjen/kalori, logo/renk, masa QR kodları (madde 10)
- [x] Hazırlık planı: haftanın günü bazında satış tahmini, ara reçete ihtiyacı, hazırlık stoğu, üretim kaydı, mutfak görünümü (madde 9)
- [x] Reçete kartı: ürün/ara reçete fotoğrafı, hazırlanış adımları, A4/A5 yazdırma (maliyetli/maliyetsiz), sürüm geçmişi ve geri alma (madde 8)
- [x] Alerjen ve besin değerleri: hammaddede 14 alerjen + 100 g başına değer, toplu giriş ve yapay zeka önerisi, ürün/ara reçetede otomatik (madde 7)
- [x] Stok: ürün bazlı fire (reçeteden hammaddeye açılır, tek kayıt olarak silinir); mal girişinde tedarikçi, fatura no ve fatura tarihi
- [x] Fiyat Simülasyonu'nda ürün bazlı satış fiyatı zammı: tümü/kategori/ürün kuralları, elle fiyat, hedef FC'ye çekme, adet kaybı varsayımı, aylık ciro ve kâr etkisi, menüye uygulama, senaryo kaydetme
- [x] Rol yetkilerinin yönetici tarafından düzenlenmesi: yetki tablosu, yeni rol, varsayılana döndürme, "raporları görme" yetkisi (Kasa kısıtı artık buna bağlı), yükseltme koruması, değişiklik geçmişi
- [x] Kişiselleştirilebilir sol menü: favoriler (yıldız, sıralanabilir), sayfa ve grup adlarını değiştirme, daraltılabilir gruplar, sayfa gizleme, grup/sayfa sıralama, varsayılana dönme; hesaba kaydedilir (her cihazda aynı); ⌘K hızlı arama sayfaları da bulur
- [x] Menüde göster/gizle şube (menü) bazında: gizleme menü satırında tutulur, bir şubenin menüsünden gizlenen ürün diğer şubelerde görünmeye devam eder; eski ürün bayrağı ilk açılışta otomatik dönüştürülür
- [x] Şube bazında yönetim: kullanıcıya şube başına rol, şubeye bağlı menüyü o şubedeki rolle düzenleme, şubeye özel minimum stok, şube değişince sayfaların (varsayılan menü, menü sayfası, yetkiler, sol menü) şubeyi izlemesi
