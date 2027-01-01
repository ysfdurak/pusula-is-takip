// Sunucu çağrısı için ortak sarmalayıcı.
// Neden: bağlantı koptuğunda fetch tarayıcının ham İngilizce iletisiyle düşer ("Failed to fetch" Chrome'da,
// "Load failed" Safari'de, "NetworkError when attempting to fetch resource." Firefox'ta) ve bu ileti olduğu gibi
// ekrana çıkıyordu. Sunucu kapalıyken ters vekil (Caddy) HTML hata sayfası döndürünce de res.json()
// "Unexpected token <" gibi bir iletiyle düşüyordu. İkisi de kullanıcıya ne olduğunu ve ne yapacağını söylemiyor.
// (Kullanıcı gibi deneyen ajanın ilk turunda bulundu: docs/AJAN.md, bulgu 1.)

export const NETWORK_ERROR_READ = 'Sunucuya ulaşılamıyor. İnternet bağlantını kontrol et; bağlantı gelince sayfa kendini yeniler.';
export const NETWORK_ERROR_WRITE = 'Bağlantı yok, değişiklik kaydedilmedi. Bağlantı gelince tekrar dene; yazdığın metin silinmedi.';
export const BAD_RESPONSE = 'Sunucudan beklenmeyen bir yanıt geldi. Değişiklik kaydedilmemiş olabilir; biraz sonra sayfayı yenileyip kontrol et.';

export const HESAP_DEGISTI = 'Bu tarayıcıda başka bir hesapla giriş yapıldı. Hiçbir şey kaydedilmedi. Yazdığın bir şey varsa kopyala, sonra sayfayı yenile.';

// Sayfanın açıldığı hesap. Oturum çerezi bütün sekmelerde ortaktır: bir sekmede başka hesapla girilince öteki sekme eski adı
// gösterirken istekleri yeni kişi adına gidiyordu. Her istek bu hesabı taşır; sunucu oturumla uyuşmuyorsa 409 + hesapDegisti
// döner, kayıt yazılmaz, sekme yenilemeyi ister.
let hesap = '';
let hesapDegisince = null;
let degisik = false;
const hesapDurumu = (yeni) => {
  if (degisik === yeni) return;
  degisik = yeni;
  hesapDegisince?.(yeni);
};
/** @param {string} eposta  sunucunun bildirdiği hesap
 *  @param {(degisti: boolean) => void} [bildir]  hesap değişince true; kişi yeniden aynı hesapla girip isteği geçince false */
export function hesabiTasi(eposta, bildir) {
  hesap = eposta || '';
  if (bildir) hesapDegisince = bildir;
}

/**
 * fetch + JSON okuma. Ağ hatasında ve JSON olmayan yanıtta Türkçe ileti taşıyan Error fırlatır
 * (err.network = true / err.badResponse = true). Başarılı ya da JSON hata yanıtında { res, body } döner;
 * HTTP durumunu yorumlamak çağıranın işidir (401, 409 vb. farklı ele alınıyor).
 * @param {string} url
 * @param {RequestInit} [init]
 * @param {{ write?: boolean, fetchImpl?: typeof fetch }} [o]  write: kayıt isteği mi (ileti buna göre)
 */
export async function apiFetch(url, init, { write = !!(init && init.method && init.method !== 'GET'), fetchImpl } = {}) {
  if (hesap) init = { ...init, headers: { ...init?.headers, 'X-Pusula-Hesap': encodeURIComponent(hesap) } };
  let res;
  try {
    res = await (fetchImpl || fetch)(url, init);
  } catch (cause) {
    // fetch yalnız ağ düzeyinde (bağlantı yok, DNS, CORS, iptal) TypeError fırlatır; HTTP hataları buraya düşmez.
    const err = Error(write ? NETWORK_ERROR_WRITE : NETWORK_ERROR_READ);
    err.network = true;
    err.cause = cause;
    throw err;
  }
  let body;
  try {
    body = await res.json();
  } catch (cause) {
    const err = Error(BAD_RESPONSE);
    err.badResponse = true;
    err.status = res.status;
    err.cause = cause;
    throw err;
  }
  if (res.status === 409 && body?.hesapDegisti) {
    hesapDurumu(true);
    const err = Error(HESAP_DEGISTI);
    err.hesapDegisti = true; // durum (status) taşımaz: 409 kayıt çakışması gibi birleştirilmeye çalışılmasın
    throw err;
  }
  // Açılış ucu hesabı denetlemez; ötekilerin başarılı yanıtı, oturumun yeniden bu hesaba ait olduğunu gösterir
  if (res.ok && !url.startsWith('/api/session')) hesapDurumu(false);
  return { res, body };
}
