#!/usr/bin/env bash
# Windows (IIS / Plesk) için yayın paketi: .NET çalışma zamanı pakete dahil (sunucuda kurulu olması gerekmez).
# Kullanım: ./publish.sh            → publish/win-x64 ve publish/costapp-win-x64.zip
set -euo pipefail
cd "$(dirname "$0")"
RID=${RID:-win-x64}
OUT=publish/$RID
rm -rf "$OUT" && mkdir -p "$OUT"
(cd .. && npm run build)
dotnet publish src/CostApp.Api -c Release -r "$RID" --self-contained true -p:PublishReadyToRun=false -o "$OUT"
mkdir -p "$OUT/wwwroot" "$OUT/logs"
cp -R ../dist/. "$OUT/wwwroot/"
touch "$OUT/logs/.keep"
rm -f "$OUT"/appsettings.Development.json
(cd "$OUT" && rm -f ../costapp-$RID.zip && zip -qr ../costapp-$RID.zip .)
echo "Hazır: $OUT  ve  publish/costapp-$RID.zip"
echo "Sunucuda appsettings.Production.json içine Database:ConnectionString yazın (bkz. README)."
