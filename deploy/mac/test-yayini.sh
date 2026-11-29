#!/bin/zsh
# Bu Mac'ten geçici test yayını: veritabanı (Docker MySQL) + .NET API + Cloudflare hızlı tüneli.
# Kullanım:  ./deploy/mac/test-yayini.sh      (durdurmak için Ctrl+C)
#
# Not: Bilgisayar kapanınca veya uykuya geçince yayın durur ve hızlı tünel adresi her başlatmada değişir.
# Kalıcı ve sabit adres için uygulamayı şirket sunucusuna kurun: deploy/README.md

set -e
cd "$(dirname "$0")/../.."
ROOT=$(pwd)
CF="$ROOT/deploy/mac/tools/cloudflared"
LOG="$ROOT/logs"
mkdir -p "$LOG"

echo "1) Docker kontrol ediliyor…"
if ! docker info >/dev/null 2>&1; then
  open -a Docker
  until docker info >/dev/null 2>&1; do sleep 2; done
fi
docker update --restart unless-stopped costapp-mysql-test >/dev/null
docker start costapp-mysql-test >/dev/null
echo "   veritabanı başlatıldı, hazır olması bekleniyor…"
sleep 12

echo "2) Uygulama derleniyor ve başlatılıyor…"
[ -d dist ] || npm run build >/dev/null
pkill -f "CostApp.Api" 2>/dev/null || true
ASPNETCORE_ENVIRONMENT=Development nohup dotnet run --project api/src/CostApp.Api --no-launch-profile --urls http://localhost:3001 >"$LOG/sunucu.log" 2>&1 &
APP=$!
until curl -s -o /dev/null http://localhost:3001/api/health; do sleep 1; done

echo "3) Cloudflare tüneli açılıyor…"
[ -x "$CF" ] || { echo "cloudflared bulunamadı: $CF (brew install cloudflared ile de kurulabilir)"; exit 1; }
pkill -f "cloudflared tunnel --no-autoupdate --url http://localhost:3001" 2>/dev/null || true
nohup "$CF" tunnel --no-autoupdate --url http://localhost:3001 >"$LOG/tunel.log" 2>&1 &
TUN=$!
URL=""
for i in {1..30}; do
  URL=$(grep -o 'https://[a-z0-9-]*\.trycloudflare\.com' "$LOG/tunel.log" | head -1)
  [ -n "$URL" ] && break
  sleep 1
done

# yayın açıkken Mac'in boşta uykuya geçmesini engelle (kapak kapanırsa yine uyur)
caffeinate -i -s -w $APP &

echo
echo "=============================================================="
echo " Test adresi:  ${URL:-tünel adresi alınamadı, logs/tunel.log dosyasına bakın}"
echo " Giriş: uygulamadaki kullanıcı adı ve şifre"
echo " Durdurmak için Ctrl+C"
echo "=============================================================="
trap 'kill $APP $TUN 2>/dev/null; echo; echo "Yayın durduruldu."; exit 0' INT TERM
wait $APP
