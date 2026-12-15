// Aramada Türkçe harf katlama: "isbasi", "ISBASI" ve "İŞBAŞI" "İşbaşı"yı bulur (çok gözlü tarama M24).
// toLocaleLowerCase('tr') tek başına yetmez: "ş" ile "s"yi, "ı" ile "i"yi eşlemez; İngilizce "ID" de "ıd" olur.
// Bütün arama kutuları (genel arama, iş listesi, panolar, kişi seçici, arşiv, bağlı iş) bu tek fonksiyonu kullanır.

/** Karşılaştırma anahtarı: BOM'suz, Türkçe kurala göre küçük harf, ı→i, aksan/çengel/şapka kaldırılmış. */
export function foldSearch(text) {
  return String(text ?? '')
    .replace(/﻿/g, '')
    .toLocaleLowerCase('tr')
    .replace(/ı/g, 'i')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');
}

/** `query` boşsa her şey eşleşir; değilse katlanmış metinde katlanmış sorgu aranır. Birden çok alan verilebilir. */
export function matchesSearch(query, ...fields) {
  const needle = foldSearch(query).trim();
  return !needle || foldSearch(fields.flat().filter(Boolean).join(' ')).includes(needle);
}
