# Kurulum ve yayın

Uygulama tek bir .NET 10 sunucusudur: API ve derlenmiş arayüz aynı adresten sunulur. Veritabanı MySQL 8
(veya ayardan SQL Server / PostgreSQL). .NET çalışma zamanı yayın paketine dahildir; sunucuda ayrıca kurulması gerekmez.

```
Kullanıcı ──HTTPS──► IIS / Plesk (veya Nginx) ──► CostApp.Api (.NET 10) ──► MySQL
```

## 1. Yayın paketi

Geliştirme bilgisayarında (Node.js 18+ ve .NET 10 SDK kurulu):

```bash
npm install
npm run publish:windows          # → api/publish/costapp-win-x64.zip (IIS / Plesk)
RID=linux-x64 api/publish.sh     # → api/publish/costapp-linux-x64.zip (Linux)
```

Paket arayüzü (`wwwroot`), Excel başlangıç verisini (`seed.json`), IIS ayarını (`web.config`) ve boş `logs` klasörünü içerir.

## 2. Ayarlar

Paketteki `appsettings.Production.example.json` dosyasını `appsettings.Production.json` adıyla kopyalayıp doldurun:

| Ayar | Açıklama |
|---|---|
| `Database:Provider` | `MySql` (varsayılan), `SqlServer`, `PostgreSql` |
| `Database:ConnectionString` | ör. `Server=…;Port=3306;Database=…;Uid=…;Pwd=…;SslMode=Preferred;CharSet=utf8mb4` |
| `Database:TablePrefix` | Tablo öneki (varsayılan `cost_`); aynı veritabanında birden çok kurulum için farklı önek verin |
| `Ai:ApiKey` | İsteğe bağlı: Claude API anahtarı (fatura fotoğrafı/PDF okuma, alerjen önerisi, asistan) |
| `Cache:Redis` | İsteğe bağlı: birden çok sunucu çalışıyorsa Redis bağlantısı (önbellek senkronu) |

Aynı ayarlar ortam değişkeni olarak da verilebilir (`Database__ConnectionString` gibi). Eski Node sürümünün değişkenleri
(`DB_SERVER`, `DB_PORT`, `DB_DATABASE`, `DB_USER`, `DB_PASSWORD`, `DB_SCHEMA`, `ANTHROPIC_API_KEY`) de okunur.

Alarm ve bildirim e-postalarının SMTP hesabı uygulamada **Ayarlar → E-posta gönderimi** bölümünden yönetici tarafından girilir
(şifre veritabanında şifreli saklanır, deneme e-postası gönderilebilir). Orası boşsa ortam değişkenleri kullanılır:
`SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`, `SMTP_SECURE`, `APP_URL`. Alarm zamanlayıcısını kapatmak için `ALERTS=off`.

Veritabanı kullanıcısının ilk kurulumda tablo oluşturma yetkisi olmalı (`CREATE`, `ALTER`, `INDEX`, `REFERENCES`);
sonrasında okuma/yazma yeterlidir. Tablolar ve sonraki şema değişiklikleri açılışta otomatik uygulanır (mevcut veri silinmez).

## 3a. Plesk (Windows paylaşımlı veya VPS)

1. Plesk → sitenin **Dosya Yöneticisi** → `httpdocs` klasörünü boşaltın (eski dosyaları yedekleyin).
2. `costapp-win-x64.zip` dosyasını yükleyip **orada açın (Extract)**.
3. `appsettings.Production.json` dosyasını oluşturup bağlantı bilgilerini yazın (Plesk'te açılan MySQL veritabanı).
4. `logs` klasörüne uygulama havuzu kullanıcısı için **yazma izni** verin (ilk kurulum kodu ve hata kayıtları buraya yazılır).
5. **SSL/TLS Certificates** → ücretsiz Let's Encrypt; "Redirect from HTTP to HTTPS" açık.
6. Siteyi açın: `https://alanadiniz/api/health` → `{"ok":true}`.

Hata alırsanız: `logs/stdout_*.log` dosyasına bakın. "500.19 / 500.21" hataları sunucuda ASP.NET Core modülünün kurulu
olmadığını gösterir. Veritabanına bağlanılamazsa günlükte `[ağ]` satırları hangi adres/portlara çıkılabildiğini gösterir.

## 3a'. Plesk + GitHub (otomatik yayın)

`ahmetgunes87/DC_PizzaCost` deposuna her push'ta GitHub Actions (`.github/workflows/deploy.yml`) testleri çalıştırır,
geçerse Windows paketini derleyip **`deploy`** dalına koyar. Bu dalda kaynak kod ve gizli bilgi yoktur.

1. GitHub → depo → **Settings → Actions → General → Workflow permissions**: "Read and write permissions" seçili olmalı.
2. İlk paket için **Actions → Yayın paketi → Run workflow** (veya `main`'e bir push); `deploy` dalı oluşur.
3. Plesk → site → **Git** → Add Repository: Remote repository, adres `https://github.com/ahmetgunes87/DC_PizzaCost.git`
   (depo özelse SSH adresi `git@github.com:ahmetgunes87/DC_PizzaCost.git` ve Plesk'in verdiği **SSH anahtarını** GitHub → Settings →
   Deploy keys'e salt okunur ekleyin), dal **deploy**, dağıtım modu **Automatic**, hedef klasör **httpdocs**.
4. Plesk'in gösterdiği **webhook adresini** GitHub → Settings → Webhooks'a ekleyin (push olayı); yeni paket gelince Plesk kendisi çeker.
5. `httpdocs` içinde bir kez `appsettings.Production.json` oluşturun (bkz. 2. bölüm) ve `logs` klasörüne yazma izni verin.
6. `web.config`'te gölge kopya (`handlerSettings`) bu sunucuda yayın sırasında hata verdiği için yorum satırı olarak kapalıdır.
   Uygulama çalışırken `CostApp.Api.exe`/`.dll` dosyaları kilitli olduğundan Git çekme işlemi bu dosyaları yazamazsa: Plesk'te
   uygulama havuzunu durdurun (veya `httpdocs` içine `app_offline.htm` koyun), **Pull** yapın, sonra havuzu başlatın
   (`app_offline.htm`'i silin).

Sonraki güncellemeler: kodu `main`'e push etmek yeterli; testler geçmezse yayın yapılmaz (Actions sekmesinde görünür).

## 3b. Windows sunucu (IIS)

1. IIS'i ve [ASP.NET Core Hosting Bundle](https://dotnet.microsoft.com/download/dotnet/10.0)'ı kurun (yalnızca IIS modülü için; çalışma zamanı pakette).
2. Paketi ör. `C:\inetpub\costapp` klasörüne açın, `appsettings.Production.json` dosyasını oluşturun.
3. IIS Manager → yeni site (fiziksel yol: paket klasörü), uygulama havuzu **No Managed Code**.
4. `logs` klasörüne `IIS AppPool\<havuz adı>` için yazma izni verin; HTTPS için sertifika (ör. win-acme ile Let's Encrypt) bağlayın.

## 3c. Linux (systemd + Nginx)

```bash
sudo mkdir -p /opt/cost-app && sudo unzip costapp-linux-x64.zip -d /opt/cost-app
sudo cp /opt/cost-app/appsettings.Production.example.json /opt/cost-app/appsettings.Production.json && sudo nano /opt/cost-app/appsettings.Production.json
sudo cp deploy/linux/cost-app.service /etc/systemd/system/ && sudo systemctl daemon-reload && sudo systemctl enable --now cost-app
```

Uygulama `127.0.0.1:3001`'de dinler; Nginx ile `proxy_pass http://127.0.0.1:3001;` ve `proxy_set_header X-Forwarded-Proto $scheme;`.

## İlk giriş ve kullanıcılar

1. Veritabanında hiç kullanıcı yokken uygulama **İlk kurulum** ekranını açar ve sunucuda `logs/ilk-kurulum-kodu.txt`
   dosyasına tek kullanımlık bir kurulum kodu yazar (günlükte de dosyanın yeri yazılır).
2. Bu kodu ekrana girip yönetici hesabını oluşturun. Kod kullanılınca dosya silinir.
3. **Yönetim → Kullanıcılar** sayfasından diğer kişileri ekleyin; geçici şifreyle giren kullanıcı önce kendi şifresini belirler.

| Rol | Yapabildikleri |
|-----|----------------|
| Yönetici | Her şey: menü fiyatları, ayarlar, yedek/geri yükleme, kullanıcılar, roller, değişiklik geçmişi |
| Şef | Ürün ve ara reçeteler (menü fiyatı hariç) |
| Satın alma | Hammadde fiyatları, tedarikçiler, mal girişi, sayım, fire |
| Kasa / Servis | Yalnızca Satış Girişi (silme hariç) |
| İzleyici | Her şeyi görür, hiçbir şeyi değiştiremez |

Yönetici **Kullanıcılar → Roller ve yetkiler** tablosundan rollerin yetkilerini değiştirebilir, yeni rol ekleyebilir;
kullanıcıya şube bazında farklı rol verilebilir. Yönetici rolü her zaman tam yetkilidir.

Hiç yönetici kalmadıysa veritabanında `DELETE FROM cost_Sessions; DELETE FROM cost_Users;` çalıştırıp uygulamayı yeniden
başlatın — ilk kurulum ekranı ve yeni kod gelir (diğer veriler silinmez).

## Dijital (QR) menü

`/qr/<token>/<menuId>` adresi girişsiz açılır ve yalnızca menü verisi gösterir (maliyet, reçete, tedarikçi bilgisi çıkmaz).
Token Ayarlar'da üretilir; değiştirilince eski QR kodları geçersiz olur. Önünde ek bir giriş kapısı (ör. Cloudflare Access)
varsa `/qr/*` yolu dışarıda bırakılmalıdır.

## Yapay zeka (isteğe bağlı)

Fotoğraf / taranmış PDF fatura okuma, alerjen ve besin değeri önerisi ve **Asistan** için https://console.anthropic.com
adresinden API anahtarı oluşturup `Ai:ApiKey` (veya `ANTHROPIC_API_KEY`) olarak verin; hesapta kredi olmalıdır.
Anahtar yoksa e-Fatura XML ve metinli PDF okuma ile elle giriş yine çalışır. Asistanın hangi veriyi görebileceği
**Asistan → Veri gizliliği** sekmesinden seçilir.

## Telefon kullanımı

Uygulama telefonda **Ana ekrana ekle** ile uygulama gibi kullanılabilir; kamerayla barkod okutma ve ana ekrana ekleme
**HTTPS** gerektirir.

## Güncelleme

1. Yeni paketi üretin (`npm run publish:windows`).
2. Sunucuda `appsettings.Production.json` ve `logs` klasörü dışındaki dosyaları yenileriyle değiştirin
   (IIS/Plesk'te önce `app_offline.htm` dosyası koyup işiniz bitince silebilirsiniz; uygulama bu sürede bakım sayfası gösterir).
3. Şema değişiklikleri açılışta otomatik uygulanır. Güncellemeden önce **Ayarlar → JSON yedeği indir** ile yedek almanız önerilir.

## Geçici test yayını (bu Mac'ten)

`./deploy/mac/test-yayini.sh`: Docker'daki MySQL'i, .NET API'yi ve Cloudflare hızlı tünelini başlatır, test adresini yazar.
Mac kapanınca veya uykuya geçince yayın durur, adres her başlatmada değişir.
