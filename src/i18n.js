// Arayüz dili: tr (varsayılan) ya da en. Seçim sırası: adresteki ?lang=, "pusula_dil" çerezi, Türkçe.
// Seçim çereze yazılır; sunucu da (giriş ve hata sayfaları, demo verisi) aynı çerezi okur.
// Metinler kaynakta Türkçe durur; derlemede ceviri/vite-ceviri.js onları __t / __tt çağrılarına çevirir.
import { translateText, fill, singularize } from './shared/i18n/translate.js';

function pick() {
  try {
    const q = new URLSearchParams(location.search).get('lang');
    if (q === 'tr' || q === 'en') {
      document.cookie = `pusula_dil=${q}; Path=/; Max-Age=31536000; SameSite=Lax`;
      return q;
    }
    const m = document.cookie.match(/(?:^|;\s*)pusula_dil=(tr|en)/);
    if (m) return m[1];
  } catch {}
  return 'tr';
}

export const LANG = typeof document === 'undefined' ? 'tr' : pick();
// İngilizce sözlük (~95 KB) yalnız İngilizce açılışta indirilir; Türkçe kullanıcıya inmez. Bütün modüller bu dosyayı içe
// aktardığı için sözlük gelmeden hiçbiri çalışmaz (metinler modül düzeyinde de çevrilir). Tek dosya derlemesinde aynı
// dosyanın içindedir. Web derlemesinde index.html İngilizce açılışta bu parçayı önden ister (vite.config.js, pusula-dil-onyukle).
const D = LANG === 'en' ? (await import('./shared/i18n/en.json')).default : null;
if (typeof document !== 'undefined') document.documentElement.lang = LANG;
// Sekme başlığı index.html'de Türkçedir; İngilizce arayüzde Türkçe kalıyordu (23 Aralık 2026).
if (typeof document !== 'undefined' && LANG === 'en') document.title = 'Pusula — ' + (/Tasarım Demosu/.test(document.title) ? 'Offline design demo' : /Önizleme/.test(document.title) ? 'Pilot preview' : 'Pilot');

/** Sabit metin */
export const __t = (s) => (D && Object.prototype.hasOwnProperty.call(D, s) ? D[s] : s);
/** Şablon: anahtar "a {0} b", değerler sırayla */
export const __tt = (key, ...v) => {
  if (D && Object.prototype.hasOwnProperty.call(D, key)) return fill(D[key], v);
  return key.replace(/\{(\d+)\}/g, (m, i) => (v[+i] === undefined ? m : String(v[+i])));
};
/** Bir sayının hemen ardındaki JSX metni ({n} görev): İngilizcede n = 1 ise çoğul isim tekile döner */
export const __tn = (n, s) => {
  const t = __t(s);
  return D && String(n).trim() === '1' ? singularize(t) : t;
};
/** Tarih/sayı biçimi için yerel ayar */
export const __L = () => (LANG === 'en' ? 'en-GB' : 'tr-TR');
/** Sunucudan gelen hazır Türkçe iletileri (hata vb.) çevirir */
export const tMessage = (s) => (D ? translateText(D, s) : s);

const SCREENS = ['mine', 'dashboard', 'tasks', 'team', 'notifications', 'projects', 'decisions', 'blockers', 'archive', 'settings'];
/** Her ekranın adresi (#/ekipler): yenileme ve geri tuşu ekranı korur (M34). Adlar dilden bağımsız. */
export const SCREEN_HASH = {
  mine: 'panom', dashboard: 'ekip-panosu', tasks: 'isler', team: 'ekipler', notifications: 'bildirimler',
  projects: 'projeler', decisions: 'kararlar', blockers: 'engeller', archive: 'arsiv', settings: 'ayarlar',
};
/** Adresteki #/… ekranı; tanınmıyorsa '' */
export function screenFromHash(hash = typeof location === 'undefined' ? '' : location.hash) {
  const slug = String(hash).replace(/^#\/?/, '');
  return Object.keys(SCREEN_HASH).find((screen) => SCREEN_HASH[screen] === slug) || '';
}

/** Açılış ekranı: dil değişiminden önce bulunulan ekran (bir kez okunur), yoksa adresteki ekran, yoksa Benim panom. */
export function screenAfterLangSwitch() {
  let screen = '';
  try {
    screen = sessionStorage.getItem('pusula_ekran');
    sessionStorage.removeItem('pusula_ekran');
  } catch {}
  return SCREENS.includes(screen) ? screen : screenFromHash() || 'mine';
}

/** Dili değiştirip sayfayı yeniden yükler; `screen` verilirse yenilemeden sonra aynı ekran açılır (M26). */
export function setLang(l, screen = '') {
  try {
    if (screen) sessionStorage.setItem('pusula_ekran', screen);
  } catch {}
  document.cookie = `pusula_dil=${l}; Path=/; Max-Age=31536000; SameSite=Lax`;
  const u = new URL(location.href);
  u.searchParams.delete('lang');
  // Yalnız # kısmı değişen adres sayfayı yeniden yüklemez; ekran oturum belleğinden gelir, # atılır
  u.hash = '';
  if (u.toString() === location.href) location.reload();
  else location.replace(u.toString());
}
