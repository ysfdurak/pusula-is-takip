// Aramada Türkçe harf katlama: "isbasi", "ISBASI" ve "İŞBAŞI" "İşbaşı"yı bulur (çok gözlü tarama M24).
// toLocaleLowerCase('tr') tek başına yetmez: "ş" ile "s"yi, "ı" ile "i"yi eşlemez; İngilizce "ID" de "ıd" olur.
// Bütün arama kutuları (genel arama, iş listesi, panolar, kişi seçici, arşiv, bağlı iş) bu tek fonksiyonu kullanır.

// Katlama ve eşleşme ortak paketten: ortak-metin.js (kaynağı ysfdurak.com/sablonlar/ortak-cati).
import { ara, katla } from './ortak-metin.js';

/** Karşılaştırma anahtarı: BOM'suz, küçük harf, ı→i, aksan/çengel/şapka kaldırılmış. */
export const foldSearch = katla;

/** `query` boşsa her şey eşleşir; değilse her sözcüğü alanların birinde geçmelidir ("tas okan" → "Okan Taş"). */
export const matchesSearch = (query, ...fields) => ara(query, ...fields);
