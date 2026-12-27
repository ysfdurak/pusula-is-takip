// İşin termini tek yerden okunur. Saatli termin `dueAt` (an), günlük termin `date` (YYYY-AA-GG) olarak saklanır; günlük termin
// kurulumun saat dilimindeki gün sonudur (PUSULA_SAAT_DILIMI, varsayılan Türkiye).
import { gunSonu } from './saat-dilimi.js';

/** Termin anı (ms); termin yoksa null */
export const terminAni = (task) => (task.dueAt ? Date.parse(task.dueAt) : task.date ? gunSonu(task.date) : null);

/** Termin anı ISO metin; termin yoksa ''. Okunamayan gün olduğu gibi döner ki doğrulama yakalasın. */
export const terminIso = (task) => {
  if (task.dueAt || !task.date) return task.dueAt || '';
  const ms = gunSonu(task.date);
  return Number.isNaN(ms) ? task.date : new Date(ms).toISOString();
};
