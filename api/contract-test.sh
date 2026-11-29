#!/usr/bin/env bash
# Sözleşme testi: Node için yazılmış API testlerini (server/api.integration.test.ts) .NET API'ye karşı çalıştırır.
# Boş bir veritabanıyla .NET sunucusunu başlatır, Excel başlangıç verisini yükler, testleri çalıştırır, sunucuyu kapatır.
#   ./contract-test.sh              → SQLite (geçici dosya)
#   DB=mysql ./contract-test.sh     → yerel MySQL (127.0.0.1:13306, CostAppContract veritabanı silinip yeniden kurulur)
#   ./contract-test.sh -t "roller"  → yalnızca adı eşleşen testler
set -uo pipefail
cd "$(dirname "$0")"
PORT=${PORT:-5090}
WORK=$(mktemp -d)
stop() { kill $PID 2>/dev/null; lsof -ti tcp:$PORT | xargs kill 2>/dev/null; rm -rf "$WORK"; }
trap stop EXIT
lsof -ti tcp:$PORT | xargs kill 2>/dev/null
dotnet build src/CostApp.Api -c Debug -v q --nologo >/dev/null || exit 1
if [ "${DB:-sqlite}" = "mysql" ]; then
  docker exec costapp-mysql-test mysql -uroot -pRoot12345 -e "DROP DATABASE IF EXISTS CostAppContract" 2>/dev/null
  export Database__Provider=MySql Database__ConnectionString="Server=127.0.0.1;Port=13306;Database=CostAppContract;Uid=root;Pwd=Root12345;SslMode=Disabled;CharSet=utf8mb4"
else
  export Database__Provider=Sqlite Database__ConnectionString="Data Source=$WORK/contract.db"
fi
export DB_AUTO_SEED=true ALERTS=off SMTP_HOST=json ASPNETCORE_ENVIRONMENT=Testing
(cd src/CostApp.Api && dotnet run --no-build --no-launch-profile --urls "http://127.0.0.1:$PORT" --contentRoot "$WORK" > "$WORK/server.log" 2>&1) &
PID=$!
for _ in $(seq 1 90); do curl -s "http://127.0.0.1:$PORT/api/health" >/dev/null 2>&1 && break; sleep 1; done
cd .. && API_BASE="http://127.0.0.1:$PORT" SETUP_CODE_FILE="$WORK/logs/ilk-kurulum-kodu.txt" npx vitest run server/api.integration.test.ts "$@"
STATUS=$?
grep -E "fail|Exception" "$WORK/server.log" | head -20
exit $STATUS
