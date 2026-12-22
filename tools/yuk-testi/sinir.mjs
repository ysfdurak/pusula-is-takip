// Yük testi sonucu kötüyse iş kırmızı biter (22 Aralık 2026: ortak gece testi %11 hatayla yeşil bitmişti).
// 1000 kişiye kadar her kademede hata oranı en çok %1; daha büyük kademe sınır aramak içindir, yalnız yazılır.
// Kullanım: node tools/yuk-testi/sinir.mjs <k6 özeti.json> [...]   (dosya adındaki sayı kişi sayısıdır; yoksa 1000)
import { existsSync, readFileSync } from 'node:fs';
import { basename } from 'node:path';

export function degerlendir(ad, metrics) {
  const kisi = Number(basename(ad).match(/\d{2,}/)?.[0] || 1000);
  const istek = metrics?.http_reqs?.count || 0;
  const hata = metrics?.hata?.count || 0;
  const oran = istek ? hata / istek : 1;
  return { kisi, istek, hata, oran, kotu: !istek || (kisi <= 1000 && oran > 0.01) };
}

if (process.argv[1] === new URL(import.meta.url).pathname) {
  const dosyalar = process.argv.slice(2);
  let kotu = !dosyalar.length;
  if (kotu) console.log('::error::Yük testi sonucu yok');
  for (const ad of dosyalar) {
    const s = degerlendir(ad, existsSync(ad) ? JSON.parse(readFileSync(ad, 'utf8')).metrics : null);
    kotu ||= s.kotu;
    console.log(`${s.kotu ? '::error::' : ''}${s.kisi} kişi: ${s.istek} istek, ${s.hata} hata (%${(s.oran * 100).toFixed(2)}; sınır %1)${s.istek ? '' : ' — sonuç dosyası boş ya da yok'}`);
  }
  process.exit(kotu ? 1 : 0);
}
