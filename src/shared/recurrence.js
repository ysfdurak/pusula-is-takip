// Tekrarlanan işler: tekrar eden bir iş tamamlanınca bir sonraki kopyası açılır.
// Saatler kurulumun saat dilimine göre hesaplanır (PUSULA_SAAT_DILIMI, varsayılan Türkiye).
import { ayEkle, gunEkle, gunFarki, haftaGunu } from './ortak-zaman.js';
import { kurulumAni, kurulumGunu, kurulumYerel } from './saat-dilimi.js';

export const RECURRENCE_LABELS = {
  '': 'Tekrarlanmaz',
  daily: 'Her gün',
  weekdays: 'Hafta içi her gün',
  weekly: 'Her hafta',
  monthly: 'Her ay',
};

/** Kurulumun saatine göre ayın günü. */
export const localDay = (ms) => Number(kurulumGunu(ms).slice(8, 10));

/** Anı takvimde başka güne taşır, saati aynı kalır: yaz saati başlasa da her sabah 09.00'daki iş 09.00'da kalır. */
const onDay = (ms, day) => kurulumAni(day + kurulumYerel(ms).slice(10)) + (ms % 60_000);

/** @param {number} [anchorDay] aylık tekrarın hedef günü; verilmezse bu terminin günü */
function step(ms, freq, anchorDay = 0) {
  const day = kurulumGunu(ms);
  if (freq === 'monthly') return onDay(ms, ayEkle(day, 1, anchorDay || localDay(ms)));
  if (freq === 'weekly') return onDay(ms, gunEkle(day, 7));
  let next = gunEkle(day, 1);
  if (freq === 'weekdays') {
    while ([0, 6].includes(haftaGunu(next))) next = gunEkle(next, 1);
  }
  return onDay(ms, next);
}

/** Bir sonraki termin: şu andan sonraki ilk tekrar. Kaçırılan tekrarlar atlanır. */
export function nextDue(dueAt, freq, now, anchorDay = 0) {
  let due = Date.parse(dueAt);
  let day = anchorDay || localDay(due);
  let next = step(due, freq, day);
  for (let guard = 0; next <= now && guard < 2000; guard++) {
    next = step(next, freq, day);
  }
  return next;
}

/** Tamamlanan işten bir sonraki kopyayı üretir (kayıt alanları sıfırlanır). */
export function recurringCopy(task, id, createId, now) {
  let anchor = task.recurrenceDay || localDay(Date.parse(task.dueAt));
  let due = nextDue(task.dueAt, task.recurrence, now, task.recurrence === 'monthly' ? anchor : 0);
  // Başlangıç da aynı gün sayısı kadar kayar, saati değişmez.
  let shift = gunFarki(kurulumGunu(Date.parse(task.dueAt)), kurulumGunu(due));
  let planned = Date.parse(task.plannedStart);
  let start = task.plannedStart ? onDay(planned, gunEkle(kurulumGunu(planned), shift)) : now;
  return {
    ...structuredClone(task),
    id,
    status: 'todo',
    dueAt: new Date(due).toISOString(),
    plannedStart: new Date(Math.min(start, due)).toISOString(),
    date: '',
    recurrenceOf: task.id,
    recurrenceDay: task.recurrence === 'monthly' ? anchor : 0,
    revisionCount: 0,
    dueRevisionCount: 0,
    originalDueAt: '',
    verified: false,
    waitingReason: '',
    waitingNote: '',
    depends: [],
    createdAt: '',
    createdBy: '',
    startedAt: '',
    completedAt: '',
    closedAt: '',
    checklist: task.checklist.map((item) => ({ ...item, id: createId(), done: false, doneBy: '', doneAt: '' })),
  };
}
