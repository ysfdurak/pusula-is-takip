// Tarih ve sayı yazımı (arayüz): yıl, gecikme günü ve yüzde. Saf fonksiyonlar; birim testleri Node'da çalıştırır.
// 'tr-TR' derlemede seçili dilin yerel ayarına çevrilir (ceviri/vite-ceviri.js), bu yüzden varsayılan değer olarak yazılır.
import { dtf } from './dtf.js';

const TZ = 'Europe/Istanbul';
/** Anın İstanbul takvim günü (YYYY-AA-GG) */
export const dayKey = (ms) => dtf('sv-SE', { timeZone: TZ }).format(new Date(ms));

/** Tarih bu yıldan değilse biçime yıl eklenir ("18 Kas 2025"); bu yılın tarihleri kısa kalır. */
export const yearOption = (ms, now = Date.now()) =>
  Number.isFinite(ms) && dayKey(ms).slice(0, 4) !== dayKey(now).slice(0, 4) ? { year: 'numeric' } : {};

/** YYYY-AA-GG → Türkçede 02.03.2026, İngilizcede 2 Mar 2026 (gün mü ay mı karışmasın). */
export const dayText = (day, locale = 'tr-TR') =>
  locale.startsWith('tr') // sabit dizgi yazılmaz: derleme onu seçili dilin ayarına çevirir
    ? day.split('-').reverse().join('.')
    : dtf(locale, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(day + 'T12:00:00Z'));

/** Yüzde, dilin kuralıyla: Türkçe "%53", İngilizce "53%" (M31) */
export const formatPercent = (n, locale = 'tr-TR') =>
  new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 0 }).format((Number(n) || 0) / 100);

/** İşin termin günü (YYYY-AA-GG, İstanbul); termin yoksa '' */
export const dueDay = (task) => (task.dueAt ? dayKey(Date.parse(task.dueAt)) : task.date || '');

/** Açık işin termini geçti mi (saatli terminde saat, günlükte gün sonu) */
export const isTaskLate = (task, now) =>
  !['done', 'cancelled'].includes(task.status) &&
  !!(task.dueAt ? Date.parse(task.dueAt) < now : task.date && Date.parse(task.date + 'T23:59:59+03:00') < now);

/** Termin gününden bu yana geçen takvim günü (bugün geçtiyse 0) */
export function lateDays(task, now) {
  const due = dueDay(task);
  if (!due) return 0;
  return Math.max(0, Math.round((Date.parse(dayKey(now) + 'T00:00:00Z') - Date.parse(due + 'T00:00:00Z')) / 864e5));
}

/** Gecikme eki: " · 27 gün gecikti"; termin bugün geçtiyse " · gecikti" (M41, M42, M43) */
export function lateText(task, now) {
  const days = lateDays(task, now);
  return days > 0 ? ` · ${days} gün gecikti` : ' · gecikti';
}

/** Kısa termin yazımı: "18 Kas", saatliyse "18 Kas 23:59", başka yılın tarihiyse yıl da yazılır */
export function shortDate(value, { time = false, now = Date.now(), locale = 'tr-TR' } = {}) {
  const ms = typeof value === 'number' ? value : /^\d{4}-\d{2}-\d{2}$/.test(value) ? Date.parse(value + 'T12:00:00+03:00') : Date.parse(value);
  return dtf(locale, {
    timeZone: TZ,
    day: 'numeric',
    month: 'short',
    ...yearOption(ms, now),
    ...(time ? { hour: '2-digit', minute: '2-digit' } : {}),
  }).format(new Date(ms));
}
