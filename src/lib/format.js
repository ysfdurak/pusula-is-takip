import { dtf } from '../shared/dtf.js';
import { yearOption } from '../shared/dateText.js';
import { toLocalDateTimeInput } from '../components/ConflictDialog.jsx';

export const newId = () =>
  crypto.randomUUID?.() ||
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (e) => e.toString(16).padStart(2, '0')).join('');

export const todayKey = () =>
  dtf('sv-SE', {
    timeZone: 'Europe/Istanbul',
  }).format(new Date());

export const toDateTimeInput = toLocalDateTimeInput;

export const fromDateTimeInput = (e) => (e ? new Date(e + ':00+03:00').toISOString() : '');

export const formatDateTime = (plannedStart) =>
  plannedStart
    ? dtf('tr-TR', {
        timeZone: 'Europe/Istanbul',
        day: 'numeric',
        month: 'short',
        ...yearOption(new Date(plannedStart).getTime()),
        hour: '2-digit',
        minute: '2-digit',
      }).format(new Date(plannedStart))
    : 'Belirlenmedi';

export const formatDate = (date) =>
  date
    ? dtf('tr-TR', {
        day: 'numeric',
        month: 'short',
        ...yearOption(Date.parse(date + 'T12:00:00+03:00')),
        timeZone: 'Europe/Istanbul',
      }).format(new Date(date + 'T12:00:00+03:00'))
    : 'Tarih yok';

export const formatDuration = (e) =>
  e < 60
    ? e + ' sn'
    : e < 3600
      ? Math.floor(e / 60) + ' dk'
      : Math.floor(e / 3600) + ' sa ' + Math.floor((e % 3600) / 60) + ' dk';

export const initials = (name) =>
  name
    .split(/[ @]+/)
    .slice(0, 2)
    .map((e) => e[0])
    .join('')
    .toUpperCase();
