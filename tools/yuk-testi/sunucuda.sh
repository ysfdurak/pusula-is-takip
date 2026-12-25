#!/usr/bin/env bash
# Gerçek sunucuda (VPS) yük testi. Canlı Pusula'ya ve verisine DOKUNMAZ:
#   - Ayrı bir test kabı (pusula-yuk) yalnız 127.0.0.1:18080'de açılır, kendi geçici verisiyle çalışır.
#   - Giriş test kipinde (AUTH_MODE=dev); bu kip yalnız localhost adresinde açılır, dışarıdan erişilemez.
#   - Sanal kullanıcılar (k6) aynı sunucuda Docker kabında koşar.
#   - Bitince test kabı ve geçici veri silinir; sonuçlar ~/pusula-yuk-sonuc-<tarih>/ klasöründe kalır.
#
# Kullanım (depo klasöründen, gece önerilir; aynı sunucudaki diğer projeler test boyunca yavaşlayabilir):
#   sudo bash tools/yuk-testi/sunucuda.sh
# Ayarlar (isteğe bağlı): KADEMELER="100 250 500 1000" ARTIS=1m SURE=5m BELLEK=2g
#   AJAN=1  son (en büyük) kademede, giriş bitip yük tepedeyken kullanıcı gibi deneyen ajan da koşar
#           (docs/AJAN.md). Gerekenler: depoda `npm ci` yapılmış olması ve Chromium/Chrome.
set -euo pipefail
cd "$(dirname "$0")/../.."
REPO=$PWD
KADEMELER=${KADEMELER:-"100 250 500 1000"}
ARTIS=${ARTIS:-1m}
SURE=${SURE:-5m}
BELLEK=${BELLEK:-2g}
# Node, kabın belleğinin yalnız yarısını yığın (heap) olarak kullanır; 1000 kişi/3 ay veride açılış bunu aşıyor.
# Yığın sınırı kabın %75'ine ayarlanır (BELLEK "g" ile verilmeli: 2g, 3g ...).
YIGIN=$(( ${BELLEK%g} * 1024 * 3 / 4 ))
CPULAR=${CPULAR:-}
AJAN=${AJAN:-0}
SON_KADEME=${KADEMELER##* }
# "1m" / "90s" → saniye (ajan, giriş süresi bitip 1 dk daha geçince başlar: yük tepede)
sn() { case "$1" in *m) echo $(( ${1%m} * 60 ));; *s) echo "${1%s}";; *) echo "$1";; esac; }   # boşsa sınırsız; GitHub'da sunucunun çekirdek sayısını taklit etmek için
IMG=pusula-yuk:test
OUT=${OUT:-$HOME/pusula-yuk-sonuc-$(date +%Y%m%d-%H%M)}
mkdir -p "$OUT" && chmod 777 "$OUT"

temizle() {
  docker rm -f pusula-yuk >/dev/null 2>&1 || true
  docker volume rm -f pusula-yuk-veri pusula-yuk-tohum >/dev/null 2>&1 || true
}
trap temizle EXIT

{
  echo "Tarih: $(date -Is)"
  echo "Sürüm: $(git -C "$REPO" log --oneline -1)"
  echo "İşlemci çekirdeği: $(nproc)"
  free -h | sed -n '1,2p'
  echo "Test kabı bellek sınırı: $BELLEK, işlemci sınırı: ${CPULAR:-yok}"
  echo "Diğer kaplar (test öncesi):"
  docker stats --no-stream --format '  {{.Name}}: {{.CPUPerc}} işlemci, {{.MemUsage}}'
} | tee "$OUT/makine.txt"

echo "1/4 Test imajı derleniyor (canlı imaja dokunulmaz)..."
docker build -q -t "$IMG" "$REPO" >/dev/null

echo "2/4 Test verisi üretiliyor: 1000 kişi, 3 aylık geçmiş (1–2 dk)..."
temizle
docker volume create pusula-yuk-tohum >/dev/null
docker run --rm -u 0 -v pusula-yuk-tohum:/data "$IMG" chown node:node /data
docker run --rm -u node -v "$REPO/tools:/app/tools:ro" -v pusula-yuk-tohum:/data "$IMG" \
  node --disable-warning=ExperimentalWarning tools/yuk-testi/tohum.mjs /data/tohum 1000 90 4 | tee "$OUT/veri.txt"

echo "3/4 Kademeli test: $KADEMELER kişi (her kademe $ARTIS giriş + $SURE yoğun + 2m çıkış)..."
for N in $KADEMELER; do
  docker rm -f pusula-yuk >/dev/null 2>&1 || true
  docker volume rm -f pusula-yuk-veri >/dev/null 2>&1 || true
  docker volume create pusula-yuk-veri >/dev/null
  docker run --rm -u 0 -v pusula-yuk-tohum:/a:ro -v pusula-yuk-veri:/b "$IMG" sh -c 'cp -a /a/tohum/. /b/ && chown -R node:node /b'
  # Demo kipi her kademede açık (canlıdaki gibi): k6'nın ziyaretçi senaryosu girişsiz demo alanı açar; sınırlar testte
  # yüksek, çünkü sanal ziyaretçiler tek makineden gelir. k6 kullanıcıları alan üyesi olduğu için demo kipi onların yolunu
  # değiştirmez. Ajan kademesinde ayrıca MCP, tohum verisindeki bir yöneticinin anahtarıyla.
  AJAN_ENV=()
  if [ "$AJAN" = 1 ] && [ "$N" = "$SON_KADEME" ]; then
    AJAN_ANAHTAR=$(head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n')
    AJAN_KISI=$(docker run --rm -v pusula-yuk-tohum:/v:ro "$IMG" node -e 'const k=require("/v/tohum/kullanicilar.json");console.log((k.find(x=>x.rol==="owner")||k[0]).email)')
    AJAN_ENV=(-e MCP_ENABLED=true -e "MCP_TOKENS=$AJAN_KISI:$AJAN_ANAHTAR")
  fi
  docker run -d --name pusula-yuk --init -u node -p 127.0.0.1:18080:8080 --memory "$BELLEK" ${CPULAR:+--cpus "$CPULAR"} \
    -e NODE_OPTIONS="--max-old-space-size=$YIGIN" -e NODE_ENV=development -e AUTH_MODE=dev -e APP_URL=http://localhost:18080/ -e PORT=8080 -e DATA_DIR=/data \
    -e DEMO_MODE=true -e DEMO_GUEST_MAX=5000 -e DEMO_GUEST_PER_IP=100 \
    "${AJAN_ENV[@]}" -v pusula-yuk-veri:/data "$IMG" >/dev/null
  SAGLIKLI=0
  for i in $(seq 1 60); do curl -sf http://127.0.0.1:18080/healthz >/dev/null && SAGLIKLI=1 && break; sleep 2; done
  if [ "$SAGLIKLI" != 1 ]; then
    echo "Test sunucusu açılmadı. Kabın kaydı:"; docker logs pusula-yuk 2>&1 | tail -40 | tee "$OUT/sunucu-$N.log"
    exit 1
  fi
  ( while docker inspect pusula-yuk >/dev/null 2>&1; do
      docker stats --no-stream --format '{{.CPUPerc}} {{.MemUsage}}' pusula-yuk >> "$OUT/kaynak-$N.txt" 2>/dev/null || true
      sleep 5
    done ) &
  IZLE=$!
  AJAN_PID=
  if [ ${#AJAN_ENV[@]} -gt 0 ]; then
    ( sleep $(( $(sn "$ARTIS") + 60 ))
      echo "Ajan başladı: $(date +%T) ($N kişi yük altında)" | tee -a "$OUT/ilerleme.txt"
      # Alt kabuk `set -e`yi devralır: node düşünce "echo $?" hiç koşmuyor, ajan-kod.txt yazılmıyor ve sınır adımı yeşil
      # kalıyordu (24 Aralık 2026). Kod her durumda yazılır.
      AJAN_KOD=0
      AJAN_CIKTI="$OUT/ajan" AJAN_ETIKET="$N kişi yük altında" AJAN_MCP_ANAHTARI="$AJAN_ANAHTAR" \
        node "$REPO/tests/ajan/ajan.mjs" http://localhost:18080 > "$OUT/ajan.txt" 2>&1 || AJAN_KOD=$?
      echo "$AJAN_KOD" > "$OUT/ajan-kod.txt" ) &
    AJAN_PID=$!
  fi
  docker run --rm --network host -u 0 -v "$REPO/tools/yuk-testi:/s:ro" -v pusula-yuk-tohum:/veri:ro -v "$OUT:/out" grafana/k6 run -q \
    -e HEDEF=http://localhost:18080 -e KISI="$N" -e ARTIS="$ARTIS" -e SURE="$SURE" -e VERI=/veri/tohum/kullanicilar.json \
    --summary-export "/out/ozet-$N.json" /s/senaryo.js > "$OUT/k6-$N.txt" 2>&1 || true
  [ -n "$AJAN_PID" ] && wait "$AJAN_PID" || true
  docker logs pusula-yuk > "$OUT/sunucu-$N.log" 2>&1 || true
  echo "$N kişi bitti: $(date +%T)  (kabın durumu: $(docker inspect -f '{{.State.Status}} bellek-aşımı={{.State.OOMKilled}}' pusula-yuk 2>/dev/null))" | tee -a "$OUT/ilerleme.txt"
  docker rm -f pusula-yuk >/dev/null 2>&1 || true
  kill $IZLE 2>/dev/null || true
done

echo "4/4 Özet:"
docker run --rm -v "$OUT:/out" "$IMG" node -e '
const fs = require("fs");
const sat = ["Kişi | Açılış %95 | Yenileme %95 | Kaydetme %95 | Hata | Çakışma | İstek/sn", "---|---|---|---|---|---|---"];
const ms = (m) => (m ? (m["p(95)"] >= 1000 ? (m["p(95)"] / 1000).toFixed(2) + " sn" : Math.round(m["p(95)"]) + " ms") : "-");
for (const f of fs.readdirSync("/out").filter((f) => /^ozet-\d+\.json$/.test(f)).sort((a, b) => parseInt(a.slice(5)) - parseInt(b.slice(5)))) {
  const d = JSON.parse(fs.readFileSync("/out/" + f)).metrics;
  sat.push([f.match(/\d+/)[0], ms(d["http_req_duration{islem:acilis}"]), ms(d["http_req_duration{islem:yenileme}"]), ms(d["http_req_duration{islem:kaydet}"]),
    d.hata?.count ?? 0, d.cakisma?.count ?? 0, (d.http_reqs?.rate ?? 0).toFixed(1)].join(" | "));
}
console.log(sat.join("\n"));' | tee "$OUT/ozet.md"
for N in $KADEMELER; do
  [ -f "$OUT/kaynak-$N.txt" ] && awk -v n="$N" '{gsub("%","",$1); c+=$1; k++; m=$2} END {if (k) printf "%s kişi: ortalama işlemci %%%.0f, son bellek %s\n", n, c/k, m}' "$OUT/kaynak-$N.txt"
done | tee -a "$OUT/ozet.md"
if [ -f "$OUT/ajan.txt" ]; then
  {
    echo; echo "### Kullanıcı gibi deneyen ajan ($SON_KADEME kişi yük altında)"; echo
    grep -E "^ÖZET" "$OUT/ajan.txt" || echo "Ajan özeti yok (ajan.txt'e bak)"
    grep -E "^BULGU" "$OUT/ajan.txt" | sed 's/^/- /' || true
  } | tee -a "$OUT/ozet.md"
fi
echo
echo "Sonuçlar: $OUT  (bu klasörü paylaşman yeterli: ozet.md, makine.txt, ilerleme.txt)"
# Ajan istendiyse ÖZET satırı zorunlu: yoksa ajan çöktü ya da yarıda kaldı; test sessizce başarılı sayılmaz.
bash "$REPO/tools/yuk-testi/ajan-sinir.sh" "$AJAN" "$OUT"
