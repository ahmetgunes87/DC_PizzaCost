# Cost App API (.NET 10)

Uygulamanın ASP.NET Core API'si (Node.js sunucusunun yerini aldı). Ön yüz (React, `src/`) ile sözleşme: aynı adresler,
aynı JSON biçimi, oturum çerezi `cost_sid`, başlıklar `X-Costapp` (değişiklik isteklerinde zorunlu) ve `X-Branch` (seçili şube).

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

Ek olarak `tests/contract/api.contract.test.ts` sözleşme testidir: `./contract-test.sh` .NET sunucusunu boş bir
veritabanıyla başlatır ve 34 uçtan uca API testini çalıştırır (`DB=mysql` ile MySQL'de).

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

## Durum

Node.js sunucusunun tüm uçları taşındı ve kaldırıldı. Sözleşme testi (`api/tests/contract`, 34 test) SQLite ve MySQL'de geçiyor:
kimlik ve oturum, kullanıcılar, roller ve şube bazında yetkiler, sürüm kontrollü kayıt ve değişiklik geçmişi, katalog,
stok ve transfer, satış girişi ve POS, varyans, hazırlık, satın alma, faturalar, bütçe, alarmlar ve e-posta, QR menü,
asistan ve yapay zeka uçları; ayrıca rol tablosunun ve maliyet hesabının arayüzle aynı olduğu doğrulanır.

Yeni bir veritabanı sağlayıcısı için: `CostApp.Migrations.<Sağlayıcı>` projesi açılır (MySql projesindeki
`DesignTimeFactory` örnek alınır) ve `dotnet ef migrations add InitialCreate` ile migration'lar üretilir.

## Çalıştırma

```bash
npm run dev                 # kök klasörden: API (3001) + arayüz (5173)
cd api && dotnet test       # domain ve API testleri
api/contract-test.sh        # sözleşme testleri (DB=mysql ile MySQL'de)
```

Ayarlar `src/CostApp.Api/appsettings.json` ve ortam değişkenleri (`Database__ConnectionString` gibi) ile verilir.
