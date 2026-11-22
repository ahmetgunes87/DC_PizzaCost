# Sunucuya kurulum ve Cloudflare Tunnel ile yayınlama

Bu rehber uygulamayı şirket sunucusunda sürekli çalışır hale getirip
**sabit bir adresten** (ör. `https://maliyet.sirketiniz.com`) güvenli şekilde
erişilebilir yapar. Sunucuda port açmak veya sabit IP almak gerekmez; bağlantıyı
Cloudflare Tunnel sunucudan dışarıya doğru kurar.

```
Kullanıcı ──HTTPS──► Cloudflare (Access: e-posta ile giriş) ──tünel──► Sunucu: Node.js :3001 ──► MS SQL
```

## Gerekenler

| Ne | Not |
|---|---|
| Sunucu | Windows Server veya Linux; MS SQL'e ağdan erişebilen herhangi bir makine (SQL sunucusunun kendisi de olur) |
| Node.js 18 LTS veya üstü | https://nodejs.org (16 da çalışır ama 18+ önerilir) |
| Git | Kodu almak için (veya proje klasörü kopyalanabilir) |
| Cloudflare hesabı | Ücretsiz plan yeterli |
| Cloudflare'de yönetilen bir alan adı | Alan adının DNS'i Cloudflare'e taşınmış olmalı (ücretsiz) |
| MS SQL bilgileri | Sunucu, veritabanı, kullanıcı/şifre — kullanıcıda ilk kurulum için `CREATE SCHEMA/TABLE` yetkisi |

---

## Adım 1 — Uygulamayı sunucuya kur

### Windows Server

PowerShell'i **yönetici olarak** açın:

```powershell
# 1) Kodu alın (veya proje klasörünü kopyalayın)
cd C:\
git clone <depo-adresi> cost-app
cd C:\cost-app

# 2) Bağımlılıklar ve derleme
npm ci
npm run build

# 3) Ayar dosyası
copy .env.example .env
notepad .env      # DB_SERVER, DB_DATABASE, DB_USER, DB_PASSWORD ... doldurun

# 4) Bağlantı testi ve ilk kurulum (tablolar + Excel başlangıç verisi)
npm run db:check
npm run db:seed

# 5) Windows servisi olarak kur (bilgisayar açılınca otomatik başlar)
powershell -ExecutionPolicy Bypass -File deploy\windows\install-service.ps1
```

Kontrol: sunucuda tarayıcıdan `http://localhost:3001` açılmalı.

### Linux (Ubuntu/Debian)

```bash
sudo git clone <depo-adresi> /opt/cost-app && cd /opt/cost-app
sudo npm ci && sudo npm run build
sudo cp .env.example .env && sudo nano .env
npm run db:check && npm run db:seed

sudo cp deploy/linux/cost-app.service /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now cost-app
systemctl status cost-app        # "active (running)" görünmeli
```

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

Uygulamada henüz kullanıcı girişi yok (TODO madde 1). Bu adım olmadan adresi bilen
herkes uygulamaya girer. Cloudflare Access ile yalnızca izin verdiğiniz e-posta
adresleri, e-postalarına gelen tek kullanımlık kodla girebilir (50 kullanıcıya kadar ücretsiz).

1. https://one.dash.cloudflare.com → **Access → Applications → Add an application → Self-hosted**
2. Application domain: `maliyet.sirketiniz.com`
3. **Policy**: Action **Allow**, Include → **Emails** → izin verilecek adresleri yazın
   (veya **Emails ending in** `@sirketiniz.com`)
4. Kimlik doğrulama: **One-time PIN** (ek kurulum gerektirmez)
5. Kaydedin. Artık siteye girişte e-posta adresi ve gelen kod sorulur.

Access kullanıyorsanız `.env` içindeki `BASIC_AUTH_USER` / `BASIC_AUTH_PASSWORD` satırlarını
silebilirsiniz; ikisini birlikte kullanmak da mümkündür.

Access kullanmayacaksanız **mutlaka** `.env` içinde `BASIC_AUTH_USER` ve
`BASIC_AUTH_PASSWORD` tanımlayın (tüm site kullanıcı adı/şifre ister).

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
| Sitede "Veriler yüklenemedi" | `npm run db:check` — `.env` bilgileri, SQL Server'da TCP/IP açık mı, güvenlik duvarı (1433) |
| Cloudflare 502 / Bad gateway | Uygulama servisi çalışıyor mu? Sunucuda `http://localhost:3001` açılıyor mu? |
| Cloudflare 1033 hatası | cloudflared servisi çalışmıyor: Windows'ta `Get-Service cloudflared`, Linux'ta `systemctl status cloudflared` |
| Windows servis günlükleri | `C:\cost-app\logs\` (servis kurulum betiği oluşturur) |
| Linux servis günlükleri | `journalctl -u cost-app -f` |
| Şirket ağında `trycloudflare`/tünel engelli | Giden 443 ve 7844 (UDP/TCP) portlarına izin verilmeli |
