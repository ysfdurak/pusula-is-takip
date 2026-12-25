#!/usr/bin/env bash
# ajan-sinir.sh sınaması: çöken ajan (ÖZET yok), kodu yazılmamış ajan ve ağır bulgu kırmızı; temiz özet ve kapalı ajan yeşil.
set -u
B="$(dirname "$0")/ajan-sinir.sh"
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
hata=0
bekle() { # <beklenen kod> <ad> <AJAN> <ajan.txt içeriği|-> <ajan-kod.txt içeriği|->
  local d="$T/$2"; mkdir -p "$d"
  [ "$4" != - ] && printf '%s\n' "$4" > "$d/ajan.txt"
  [ "$5" != - ] && printf '%s\n' "$5" > "$d/ajan-kod.txt"
  bash "$B" "$3" "$d" > "$d/cikti" 2>&1; local k=$?
  if { [ "$1" = 0 ] && [ "$k" = 0 ]; } || { [ "$1" != 0 ] && [ "$k" != 0 ]; }; then echo "geçti: $2"; else echo "KALDI: $2 (kod $k)"; cat "$d/cikti"; hata=1; fi
}
bekle 0 kapali 0 - -
bekle 0 temiz 1 $'geçti   (x) y\nÖZET: 0 bulgu (0 kritik/yüksek), 32 geçen deneme' 0
bekle 1 cokmus 1 $'geçti   (x) y\nAJAN ÇÖKTÜ (8 deneme geçmiş, 0 bulgu vardı): TimeoutError' 2
bekle 1 kodsuz-cokmus 1 $'geçti   (x) y\npage.waitForSelector: Timeout 45000ms exceeded.' -
bekle 1 hic-baslamadi 1 - -
bekle 1 agir-bulgu 1 $'BULGU [yüksek] (x) y\nÖZET: 1 bulgu (1 kritik/yüksek), 31 geçen deneme' 1
bekle 1 ozet-var-kod-yok 1 $'ÖZET: 0 bulgu (0 kritik/yüksek), 32 geçen deneme' -
exit $hata
