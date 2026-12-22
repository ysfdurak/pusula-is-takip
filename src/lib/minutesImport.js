// Toplantı tutanağından iş açma.
// ysfdurak.com'daki tutanak aracı aksiyonları adresin # kısmında gönderir:
//   https://…/#tutanak=<base64url(JSON)>
// # kısmı sunucuya gitmez; veri yalnız tarayıcıda okunur. Gelen her alan sınırlanır ve
// kullanıcı onay penceresinde hangi işlerin açılacağını seçmeden hiçbir şey kaydedilmez.

import { dayText } from '../shared/dateText.js';

export const MINUTES_KEY = 'pusula-tutanak';
export const MINUTES_HASH = '#tutanak=';
const MAX_ITEMS = 30;

function clip(value, max) {
  return String(value ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .trim()
    .slice(0, max);
}

function validDate(value) {
  let s = clip(value, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return '';
  let d = new Date(s + 'T12:00:00Z');
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s ? '' : s;
}

export function decodeBase64Url(text) {
  let b64 = String(text).replace(/-/g, '+').replace(/_/g, '/');
  while (b64.length % 4) b64 += '=';
  let bin = atob(b64);
  let bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

export function encodeBase64Url(text) {
  let bytes = new TextEncoder().encode(text);
  let bin = '';
  bytes.forEach((b) => (bin += String.fromCharCode(b)));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Ham yükü (base64url) güvenli bir tutanak nesnesine çevirir; geçersizse null. */
export function parseMinutes(payload) {
  if (!payload || payload.length > 20000) return null;
  let raw;
  try {
    raw = JSON.parse(decodeBase64Url(payload));
  } catch {
    return null;
  }
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.aksiyonlar)) return null;
  let items = raw.aksiyonlar
    .slice(0, MAX_ITEMS)
    .map((a) => ({
      title: clip(a && a.is, 200),
      owner: clip(a && a.sorumlu, 80),
      date: validDate(a && a.termin),
      done: a && a.durum === 'Tamam',
    }))
    .filter((a) => a.title);
  if (!items.length) return null;
  return {
    meeting: clip(raw.ad, 120),
    meetingDate: validDate(raw.tarih),
    items,
  };
}

function fold(text) {
  return String(text || '')
    .toLocaleLowerCase('tr')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/ı/g, 'i')
    .replace(/\(.*?\)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Tutanaktaki sorumlu adını çalışma alanındaki üyelerden biriyle eşleştirir (tam ad, sonra tek ilk ad). */
export function matchMember(owner, members) {
  let o = fold(owner);
  if (!o) return '';
  let exact = members.find((m) => fold(m.name) === o || fold(m.email) === o);
  if (exact) return exact.email;
  let first = o.split(' ')[0];
  let byFirst = members.filter((m) => fold(m.name).split(' ')[0] === first);
  return byFirst.length === 1 ? byFirst[0].email : '';
}

/** Açılacak işin tarifi: nereden geldiği ve tutanaktaki sorumlu adı. */
export function minutesDescription(minutes, item) {
  let lines = [];
  let from = [minutes.meeting, minutes.meetingDate && dayText(minutes.meetingDate)]
    .filter(Boolean)
    .join(', ');
  lines.push('Toplantı tutanağından açıldı' + (from ? ': ' + from : '') + '.');
  if (item.owner) lines.push('Tutanaktaki sorumlu: ' + item.owner + '.');
  return lines.join('\n');
}

/** Sayfa açılırken # kısmındaki tutanağı oturuma taşır ve adresten siler (giriş yönlendirmesinde kaybolmasın). */
export function stashMinutesFromLocation(loc = window.location, storage = window.sessionStorage, hist = window.history) {
  if (!loc.hash.startsWith(MINUTES_HASH)) return false;
  try {
    storage.setItem(MINUTES_KEY, loc.hash.slice(MINUTES_HASH.length));
  } catch {
    /* gizli mod: aktarma yapılmaz */
  }
  hist.replaceState(null, '', loc.pathname + loc.search);
  return true;
}

/** Oturumdaki bekleyen tutanağı bir kez okur ve siler. */
export function takePendingMinutes(storage = window.sessionStorage) {
  let payload = '';
  try {
    payload = storage.getItem(MINUTES_KEY) || '';
    storage.removeItem(MINUTES_KEY);
  } catch {
    return null;
  }
  return parseMinutes(payload);
}
