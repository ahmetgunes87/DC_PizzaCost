# Sunucuya kurulum ve Cloudflare Tunnel ile yayınlama

Bu rehber uygulamayı şirket sunucusunda sürekli çalışır hale getirip
**sabit bir adresten** (ör. `https://maliyet.sirketiniz.com`) güvenli şekilde
erişilebilir yapar. Sunucuda port açmak veya sabit IP almak gerekmez; bağlantıyı
Cloudflare Tunnel sunucudan dışarıya doğru kurar.

```
Kullanıcı ──HTTPS──► Cloudflare (Access: e-posta ile giriş) ──tünel──► Sunucu: Node.js :3001 ──► MySQL
```

## Geçici test yayını (bu Mac'ten)

Sunucu kurulana kadar test için: `./deploy/mac/test-yayini.sh`. Docker'daki veritabanını, uygulamayı ve Cloudflare
hızlı tünelini başlatır, test adresini yazar. Mac kapanınca veya uykuya geçince yayın durur ve her başlatmada adres
değişir; sabit ve sürekli erişim için aşağıdaki sunucu kurulumunu yapın. Tünel programı (`cloudflared`)
`deploy/mac/tools/` klasöründe durur (git dışında) veya `brew install cloudflared` ile kurulabilir.

## Gerekenler

| Ne | Not |
|---|---|
| Sunucu | Windows Server veya Linux; MySQL'e ağdan erişebilen herhangi bir makine (veritabanı sunucusunun kendisi de olur) |
| Node.js 18 LTS veya üstü | https://nodejs.org (16 da çalışır ama 18+ önerilir) |
| Git | Kodu almak için. Windows'ta **Git for Windows** (https://git-scm.com) kurun |
| Cloudflare hesabı | Ücretsiz plan yeterli |
| Cloudflare'de yönetilen bir alan adı | Alan adının DNS'i Cloudflare'e taşınmış olmalı (ücretsiz) |
| MySQL bilgileri | MySQL 8 veya MariaDB 10.5+: sunucu, port (3306), veritabanı, kullanıcı/şifre — ilk kurulum için `CREATE/ALTER/INDEX/REFERENCES` yetkisi |

---

## Adım 1 — Uygulamayı sunucuya kur

Kod özel GitHub deposunda: **https://github.com/gtorun90/cost-app**. Depo özel olduğu için
sunucunun GitHub'a bir kez giriş yapması gerekir:

- **Windows:** Git for Windows ile gelen *Git Credential Manager*, ilk `git clone` sırasında
  tarayıcıda GitHub girişi açar; giriş yapıp onaylayın. Bilgi Windows'ta saklanır, sonraki
  `git pull` komutları şifre sormaz.
- **Alternatif (sunucuda tarayıcı yoksa):** GitHub → Settings → Developer settings →
  *Fine-grained tokens* → yalnızca `cost-app` deposuna **Contents: Read-only** yetkili bir
  token oluşturun; `git clone` kullanıcı adı olarak GitHub kullanıcı adınızı, şifre olarak
  bu token'ı kabul eder.

### Windows Server

PowerShell'i **yönetici olarak** açın:

```powershell
# 1) Kodu alın (veya proje klasörünü kopyalayın)
cd C:\
git clone https://github.com/gtorun90/cost-app.git cost-app
cd C:\cost-app

# 2) Bağımlılıklar ve derleme
npm ci
npm run build

# 3) Ayar dosyası
copy .env.example .env
notepad .env      # DB_SERVER, DB_DATABASE, DB_USER, DB_PASSWORD ... doldurun

# 4) Bağlantı testi ve ilk kurulum (tablolar; Excel verisi yüklenmez)
npm run db:check
npm run db:migrate

# 5) Windows servisi olarak kur (bilgisayar açılınca otomatik başlar)
powershell -ExecutionPolicy Bypass -File deploy\windows\install-service.ps1
```

Kontrol: sunucuda tarayıcıdan `http://localhost:3001` açılmalı.

### Linux (Ubuntu/Debian)

```bash
sudo git clone https://github.com/gtorun90/cost-app.git /opt/cost-app && cd /opt/cost-app
sudo npm ci && sudo npm run build
sudo cp .env.example .env && sudo nano .env
npm run db:check && npm run db:migrate

sudo cp deploy/linux/cost-app.service /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now cost-app
systemctl status cost-app        # "active (running)" görünmeli
```

---

## Adım 1.5 — Alan adını Cloudflare'e taşıma (bir kez)

Alan adınız başka bir firmada (ör. Natro, GoDaddy, Turhost) kayıtlı kalabilir; yalnızca
**DNS yönetimi** Cloudflare'e geçer. Ücretsizdir.

1. https://dash.cloudflare.com → **Add a domain** → alan adınızı yazın → **Free** planı seçin.
2. Cloudflare mevcut DNS kayıtlarınızı otomatik tarar ve listeler.
3. **Taşımadan önce mutlaka kontrol edin** — listeyi mevcut firmanızın DNS panelindeki kayıtlarla karşılaştırın:
   - **MX** kayıtları (şirket e-postası!) ve e-posta ile ilgili **TXT** kayıtları (SPF, DKIM, DMARC)
   - Web sitenizin **A / CNAME** kayıtları
   - Eksik olan varsa elle ekleyin. Eksik MX kaydı e-postaların durmasına yol açar.
   - E-posta ile ilgili kayıtların bulut simgesi **gri (DNS only)** olmalı.
4. Cloudflare'in verdiği iki **nameserver** adresini, alan adını aldığınız firmanın panelinde
   mevcut nameserver'ların yerine yazın.
5. Etkinleşme genellikle birkaç dakika ile birkaç saat sürer (en fazla 24 saat). Cloudflare
   panelinde alan adı **Active** görünce Adım 2'ye geçin.

> Web siteniz ve e-postanız bu süreçte çalışmaya devam eder (kayıtlar doğru taşındıysa).
> Emin değilseniz bu adımı alan adınızı yöneten kişiyle/BT ile birlikte yapın.

---

## Adım 2 — Cloudflare Tunnel (sabit adres)

Panelden yönetilen tünel en kolay yöntemdir; sunucuda tek komut çalıştırılır.

1. https://one.dash.cloudflare.com → **Networks → Tunnels → Create a tunnel**
2. Tür: **Cloudflared**, ad: `maliyet` → **Save**
3. İşletim sistemini seçin; ekranda gösterilen kurulum komutunu **sunucuda** çalıştırın:
   - Windows (yönetici PowerShell): `cloudflared.exe service install <TOKEN>`
   - Linux: `sudo cloudflared service install <TOKEN>`

   (cloudflared yoksa aynı ekrandaki indirme bağlantısını kullanın.)
4. **Public Hostname** sekmesi → **Add a public hostname**
   - Subdomain: `maliyet` · Domain: `sirketiniz.com`
   - Service: **HTTP** · URL: `localhost:3001`
5. Kaydedin. Birkaç saniye içinde `https://maliyet.sirketiniz.com` açılır.

> Tünel sunucuda servis olarak çalışır; sunucu yeniden başlasa da otomatik bağlanır.
> Sertifika (HTTPS) Cloudflare tarafından otomatik sağlanır.

---

## Adım 3 — Erişimi kısıtla: Cloudflare Access (önerilen)

Uygulamanın kendi kullanıcı girişi vardır (aşağıdaki "İlk giriş" bölümü). Cloudflare Access
ek bir kapıdır: giriş ekranına bile yalnızca izin verdiğiniz e-posta adresleri, e-postalarına gelen
tek kullanımlık kodla ulaşabilir (50 kullanıcıya kadar ücretsiz).

1. https://one.dash.cloudflare.com → **Access → Applications → Add an application → Self-hosted**
2. Application domain: `maliyet.sirketiniz.com`
3. **Policy**: Action **Allow**, Include → **Emails** → izin verilecek adresleri yazın
   (veya **Emails ending in** `@sirketiniz.com`)
4. Kimlik doğrulama: **One-time PIN** (ek kurulum gerektirmez)
5. Kaydedin. Artık siteye girişte e-posta adresi ve gelen kod sorulur.

**Dijital (QR) menü** Access arkasında kalmamalı: Access uygulamasına bir **Bypass** kuralı ekleyin
(Path: `qr/*`, Action: **Bypass**, Include: **Everyone**). Bu yol yalnızca menü verisi döndürür; maliyet
ve reçete bilgisi içermez. Basic Auth tanımlıysa da `/qr/` yolu şifre sormaz.

`.env` içindeki `BASIC_AUTH_USER` / `BASIC_AUTH_PASSWORD` artık isteğe bağlıdır (uygulamanın kendi
girişi var). Tanımlarsanız giriş ekranından önce tarayıcı ayrıca kullanıcı adı/şifre sorar.

## Fatura okuma

- **e-Fatura / e-Arşiv XML** ve bilgisayarda üretilmiş **PDF** faturalar ücretsiz okunur (yapay zeka gerekmez).
  PDF tarayıcıda okunur, hiçbir yere gönderilmez; GİB karekodu varsa fatura no, tarih ve toplamlar oradan alınır.
- Kalem tablosunun başlığı tanınmayan bir tedarikçi için Faturalar ekranında **Sütunları eşleştir** ile bir kez
  eşleştirme yapılır; o tedarikçinin sonraki faturaları otomatik okunur.
- Fotoğraf ve taranmış (içinde metin olmayan) PDF'ler için yapay zeka gerekir; yoksa satırlar elle girilir.

## Yapay zeka: fotoğraf fatura okuma, alerjen önerisi, asistan (isteğe bağlı)

Fotoğraf / taranmış PDF fatura okuma, alerjen/besin değeri önerisi ve **Asistan** sayfası için https://console.anthropic.com
adresinden bir API anahtarı oluşturup sunucudaki `.env` dosyasına `ANTHROPIC_API_KEY=...` satırını ekleyin ve servisi
yeniden başlatın. Hesaba **Plans & Billing** bölümünden kredi yüklenmiş olmalı (kredi yoksa uygulama "kredi yok" der).
Anahtar yoksa e-Fatura XML okuma ve elle giriş yine çalışır.

Asistanın hangi veriyi (satış, fiyat/maliyet, stok) görebileceği **Asistan → Veri gizliliği** sekmesinden seçilir;
haftalık içgörü raporu da oradan açılır (her pazartesi 08:00'dan sonra, şube başına bir rapor).

## Telefon kullanımı (PWA ve barkod)

Uygulama telefonda tarayıcıdan açılıp **Ana ekrana ekle** ile uygulama gibi kullanılabilir. Kamerayla barkod okutma
ve ana ekrana ekleme **HTTPS** gerektirir (Cloudflare Tunnel adresi HTTPS'tir). Sayım ve mal girişi için
**Mobil Sayım / Giriş** sayfasını kullanın; bağlantı koparsa girilenler telefonda saklanır.

## Alarm e-postaları (isteğe bağlı)

Bildirimler uygulama içinde (zil) her zaman çalışır. E-posta için `.env`'ye şirket e-posta sunucusunun bilgilerini
ekleyin (Office 365 için ör. `SMTP_HOST=smtp.office365.com`, `SMTP_PORT=587`, gönderen hesabın adresi ve şifresi):

```
SMTP_HOST=smtp.sirketiniz.com
SMTP_PORT=587
SMTP_USER=maliyet@sirketiniz.com
SMTP_PASS=...
SMTP_FROM=Maliyet <maliyet@sirketiniz.com>
APP_URL=https://maliyet.sirketiniz.com
```

Servisi yeniden başlatın; her kullanıcı zil → tercihler'den adresini ve sıklığı seçer ("Deneme e-postası gönder").

## İlk giriş ve kullanıcılar

1. Veritabanında hiç kullanıcı yokken uygulama **İlk kurulum** ekranını açar ve sunucuda
   `logs/ilk-kurulum-kodu.txt` dosyasına tek kullanımlık bir kurulum kodu yazar
   (servis günlüğünde de dosyanın yeri yazılır).
2. Bu dosyadaki kodu ekrana girip yönetici hesabını oluşturun. Kod kullanılınca dosya silinir.
3. **Yönetim → Kullanıcılar** sayfasından diğer kişileri ekleyin. Her kullanıcıya bir kez gösterilen
   geçici şifre verilir; ilk girişte kendi şifresini belirler.

| Rol | Yapabildikleri |
|-----|----------------|
| Yönetici | Her şey: menü fiyatları, ayarlar, yedek/geri yükleme, kullanıcılar, değişiklik geçmişi |
| Şef | Ürün ve ara reçeteler (menü fiyatı hariç) |
| Satın alma | Hammadde fiyatları, tedarikçiler, mal girişi, sayım, fire |
| Kasa / Servis | Yalnızca Satış Girişi (silme hariç) |
| İzleyici | Her şeyi görür, hiçbir şeyi değiştiremez |

Bunlar varsayılan yetkilerdir. Yönetici **Kullanıcılar → Roller ve yetkiler** tablosundan her rolün yetkisini
daraltabilir veya genişletebilir, yeni rol (ör. "Vardiya sorumlusu") ekleyebilir; değişiklik o roldeki herkese
hemen uygulanır ve değişiklik geçmişine yazılır. Değiştirilen varsayılan rol tek tıkla ilk haline döner.
Yönetici rolü her zaman tam yetkilidir; yönetici olmayan biri (rolüne kullanıcı yönetimi verilse bile) yönetici
rolü veremez ve yönetici hesaplarını değiştiremez.

Yönetici şifresini unutursanız başka bir yönetici sıfırlayabilir; hiç yönetici kalmadıysa
veritabanında `DELETE FROM cost.Sessions; DELETE FROM cost.Users;` çalıştırıp servisi yeniden
başlatın — ilk kurulum ekranı ve yeni kod gelir (diğer veriler silinmez).

---

## Güncelleme (yeni sürüm)

```powershell
cd C:\cost-app            # Linux: cd /opt/cost-app
git pull
npm ci
npm run build
# Windows:
Restart-Service CostApp
# Linux:
sudo systemctl restart cost-app
```

Veritabanındaki yeni tablo/sütunlar uygulama başlarken otomatik eklenir; mevcut veri silinmez.
Güncellemeden önce **Ayarlar → JSON yedeği indir** ile yedek almanız önerilir.

---

## Sorun giderme

| Belirti | Kontrol |
|---|---|
| Sitede "Veriler yüklenemedi" | `npm run db:check` — `.env` bilgileri, MySQL dışarıdan bağlantı kabul ediyor mu, güvenlik duvarı (3306) |
| Cloudflare 502 / Bad gateway | Uygulama servisi çalışıyor mu? Sunucuda `http://localhost:3001` açılıyor mu? |
| Cloudflare 1033 hatası | cloudflared servisi çalışmıyor: Windows'ta `Get-Service cloudflared`, Linux'ta `systemctl status cloudflared` |
| Windows servis günlükleri | `C:\cost-app\logs\` (servis kurulum betiği oluşturur) |
| Linux servis günlükleri | `journalctl -u cost-app -f` |
| Şirket ağında `trycloudflare`/tünel engelli | Giden 443 ve 7844 (UDP/TCP) portlarına izin verilmeli |
