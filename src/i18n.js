// Arayüz dili: tr (varsayılan) ya da en. Seçim sırası: adresteki ?lang=, "pusula_dil" çerezi, Türkçe.
// Seçim çereze yazılır; sunucu da (giriş ve hata sayfaları, demo verisi) aynı çerezi okur.
// Metinler kaynakta Türkçe durur; derlemede ceviri/vite-ceviri.js onları __t / __tt çağrılarına çevirir.
import en from './shared/i18n/en.json';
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
const D = LANG === 'en' ? en : null;
if (typeof document !== 'undefined') document.documentElement.lang = LANG;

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

/** Dil değişiminden önce bulunulan ekran (bir kez okunur); yoksa Benim panom. */
export function screenAfterLangSwitch() {
  try {
    const screen = sessionStorage.getItem('pusula_ekran');
    sessionStorage.removeItem('pusula_ekran');
    return SCREENS.includes(screen) ? screen : 'mine';
  } catch {
    return 'mine';
  }
}

/** Dili değiştirip sayfayı yeniden yükler; `screen` verilirse yenilemeden sonra aynı ekran açılır (M26). */
export function setLang(l, screen = '') {
  try {
    if (screen) sessionStorage.setItem('pusula_ekran', screen);
  } catch {}
  document.cookie = `pusula_dil=${l}; Path=/; Max-Age=31536000; SameSite=Lax`;
  const u = new URL(location.href);
  u.searchParams.delete('lang');
  location.replace(u.toString());
}
