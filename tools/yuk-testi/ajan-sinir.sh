#!/usr/bin/env bash
# Kullanıcı gibi deneyen ajanın sonucunu denetler: ajan istendiyse bitiş kodu ve ÖZET satırı olmalı, kod 0 olmalı.
# Kullanım: bash tools/yuk-testi/ajan-sinir.sh <AJAN 0|1> <sonuç klasörü>
# Neden: 24 Aralık 2026 gece koşusunda ajan telefon personasında çöktü; ajan-kod.txt yazılmadığı için iş yeşil kaldı,
# özette yalnız "Ajan özeti yok" yazdı. Bu betik o durumu kırmızı yapar (yük testi adımı ve iş akışındaki sınır adımı).
set -u
AJAN=${1:-0}
OUT=${2:?sonuç klasörü}
[ "$AJAN" = 1 ] || exit 0
if [ ! -s "$OUT/ajan.txt" ]; then
  echo "::error::Ajan istendi ama çıktısı yok ($OUT/ajan.txt): ajan hiç başlamadı"; exit 1
fi
if ! grep -q '^ÖZET' "$OUT/ajan.txt"; then
  echo "::error::Ajan özet üretmedi: çöktü ya da yarıda kaldı. Son satırlar:"
  grep -E '^AJAN ÇÖKTÜ' "$OUT/ajan.txt" || tail -n 25 "$OUT/ajan.txt"
  exit 1
fi
KOD=$(cat "$OUT/ajan-kod.txt" 2>/dev/null || echo yok)
if [ "$KOD" != 0 ]; then
  echo "::error::Ajan kritik/yüksek bulgu buldu ya da hatayla bitti (kod: $KOD, $OUT/ajan.txt)"
  grep -E '^BULGU \[(kritik|yüksek)\]' "$OUT/ajan.txt" || true
  exit 1
fi
grep '^ÖZET' "$OUT/ajan.txt"
