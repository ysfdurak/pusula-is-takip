// E-posta biçimi tek yerde denetlenir. Uzunluk ifadeden önce bakılır; ifade her harfi bir kez okur, geri dönüp yeniden denemez.
// (1 Ocak 2027: eski ifade uzun metinde geri dönerek yavaşlıyor, sunucuyu o süre tutuyordu.)
const EN_UZUN = 254; // adresin standarttaki üst sınırı
const BICIM = /^[^\s@]+@[^\s@][^\s@.]*\.[^\s@]+$/;

export const epostaMi = (metin) => typeof metin === 'string' && metin.length <= EN_UZUN && BICIM.test(metin);
