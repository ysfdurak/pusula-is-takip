#!/usr/bin/env bash
# Kademeli yük testi: her kademede veriyi tazeler, sunucuyu yeniden başlatır, k6'yı koşar, sunucunun CPU/bellek kullanımını örnekler.
# Kullanım: bash tools/yuk-testi/kademeli.sh <tohum-klasörü> <çıktı-klasörü> "100 250 500 1000" [artış=2m] [süre=8m]
set -u
TOHUM=$1; CIKTI=$2; KADEMELER=$3; ARTIS=${4:-2m}; SURE=${5:-8m}
mkdir -p "$CIKTI"
for N in $KADEMELER; do
  pkill -f "server/index.js"; sleep 2
  rm -rf ./tmp/yuk-calisma && cp -r "$TOHUM" ./tmp/yuk-calisma
  AUTH_MODE=dev DATA_DIR=./tmp/yuk-calisma PORT=8080 nohup node --disable-warning=ExperimentalWarning server/index.js > "$CIKTI/sunucu-$N.log" 2>&1 &
  sleep 15
  PID=$(pgrep -f "server/index.js" | head -1)
  ( while kill -0 "$PID" 2>/dev/null; do ps -o %cpu=,rss= -p "$PID" >> "$CIKTI/kaynak-$N.txt"; sleep 5; done ) &
  k6 run -q -e KISI="$N" -e ARTIS="$ARTIS" -e SURE="$SURE" -e VERI="$PWD/$TOHUM/kullanicilar.json" \
    --summary-export "$CIKTI/ozet-$N.json" tools/yuk-testi/senaryo.js > "$CIKTI/k6-$N.txt" 2>&1
  echo "$N bitti $(date +%T)" >> "$CIKTI/ilerleme.txt"
done
pkill -f "server/index.js"
