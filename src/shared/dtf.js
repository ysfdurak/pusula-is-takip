// Tarih biçimlendiricileri önbelleği. `new Intl.DateTimeFormat(...)` her çağrıda yeniden kurulursa
// (ya da `toLocaleString` seçenekle çağrılırsa) çok pahalıdır: 1500 işlik bir listede tarayıcı
// iş listesini 40 sn'de açıyordu (yük testi, Aralık 2026). Aynı ayarlar için tek nesne kullanılır.
const cache = new Map();
export function dtf(locale, options = {}) {
  const key = locale + JSON.stringify(options);
  let f = cache.get(key);
  if (!f) cache.set(key, (f = new Intl.DateTimeFormat(locale, options)));
  return f;
}
