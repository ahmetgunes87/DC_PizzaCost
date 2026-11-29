# Cost App API (.NET 10)

Node.js sunucusunun (`server/`) yerini alacak ASP.NET Core API. Ön yüz (React, `src/`) değişmez:
API aynı adresleri, aynı JSON biçimini, aynı oturum çerezini (`cost_sid`) ve aynı başlıkları
(`X-Costapp`, `X-Branch`) kullanır. Geçiş tamamlanana kadar Node sunucusu referans olarak kalır.

## Mimari

Katmanlı (clean architecture) + DDD taktik tasarım:

```
src/
  CostApp.Domain           Aggregate'ler, entity'ler, value object'ler, domain olayları, depo arayüzleri. Dış bağımlılık yok.
  CostApp.Application      Kullanım senaryoları (uygulama servisleri), JSON biçimleri, uygulama arayüzleri
                           (önbellek, saat, oturumdaki kullanıcı/şube, e-posta, yapay zeka).
  CostApp.Infrastructure   EF Core DbContext ve eşlemeler, depolar, FusionCache, e-posta, yapay zeka istemcisi.
  CostApp.Migrations.MySql EF Core migration'ları (veritabanı sağlayıcısı başına ayrı proje).
  CostApp.Api              ASP.NET Core minimal API uçları, kimlik doğrulama, hata eşleme, statik ön yüz.
tests/
  CostApp.Domain.Tests     Domain kuralları (saf birim testleri).
  CostApp.Api.Tests        Uçtan uca API testleri (WebApplicationFactory + SQLite).
```

Ek olarak `server/api.integration.test.ts` sözleşme testi olarak kullanılır: `./contract-test.sh` .NET sunucusunu
boş bir veritabanıyla başlatır ve Node için yazılmış 32 API testini ona karşı çalıştırır (`DB=mysql` ile MySQL'de).

### Kararlar

| Konu | Karar | Neden |
|---|---|---|
| Veri erişimi | EF Core 10, Fluent API eşlemeleri Infrastructure'da | Domain EF'den habersiz kalır |
| Veritabanı | `Database:Provider` = `MySql` (varsayılan), `SqlServer`, `PostgreSql`, `Sqlite` | Sağlayıcı ayardan seçilir; her sağlayıcının migration'ları ayrı projede |
| Tablo adları | `Database:TablePrefix` (varsayılan `cost_`) | Paylaşımlı veritabanında diğer tablolarla çakışmaz |
| Önbellek | FusionCache (bellek içi L1); `Cache:Redis` verilirse Redis L2 + backplane | Tek sunucuda ek altyapı gerekmez, çok sunucuya Redis ile ölçeklenir |
| Kullanım senaryoları | Alan başına uygulama servisi (AuthService, VersionedWriter …) | Ek dağıtıcı katmanı gerekmez (MediatR artık ücretli) |
| Değer nesneleri | Reçete satırları, fiyat geçmişi, menü kategorileri aggregate satırında JSON sütun | Sıra korunur, aggregate tek seferde okunur/yazılır, tüm sağlayıcılarda aynı |
| Şube | `ICurrentBranch` + EF global sorgu filtresi (`IBranchScoped`) | Şubeye ait veriler yanlışlıkla başka şubeye sızmaz |
| Eşzamanlılık | Aggregate kökünde `Version` (EF concurrency token) | Mevcut "siz düzenlerken başkası değiştirdi" (409) davranışı |
| Değişiklik geçmişi | Domain olayları → AuditLog; ürün/ara reçetede sürüm görüntüsü | Node'daki Değişiklik Geçmişi ve sürüm geri alma |
| Kimlik | Veritabanında oturum (çerezdeki rastgele anahtarın SHA-256 özeti), PBKDF2 parola | Node ile aynı güvenlik modeli |
| Hatalar | `DomainException` / `NotFound` / `Conflict` → `{ error, details }` | Ön yüzün beklediği biçim |

## Aşamalar

0. **Barındırma denemesi**: iskelet + `/api/health` + veritabanı bağlantısı; Plesk'te çalıştığı doğrulanır.
1. **Çekirdek**: kimlik/oturum/ilk kurulum, kullanıcılar, roller ve yetkiler, şubeler, ayarlar, değişiklik geçmişi,
   sürüm kontrollü kayıt; hammadde, ara reçete, ürün, menü, topping, tedarikçi; `/api/data`, yedek/geri yükleme.
2. **Operasyon**: stok hareketleri, sayım, transfer, varyans, satış girişi, POS aktarımı, ara reçete stoğu,
   satın alma siparişleri, faturalar, sayım şablonları, şube minimum stokları.
3. **Destek**: bildirimler ve alarmlar, e-posta, bütçe, QR menü, görseller, kişisel tercihler.
4. **Yapay zeka**: asistan, alerjen/besin önerisi, fatura okuma.
5. **Geçiş**: sözleşme testleri tam geçer, Node sunucusu kaldırılır, kurulum belgeleri güncellenir.

## Çalıştırma

```bash
cd api
dotnet run --project src/CostApp.Api            # http://localhost:5080
dotnet test
```

Ayarlar `src/CostApp.Api/appsettings.json` ve ortam değişkenleri (`Database__ConnectionString` gibi) ile verilir.
