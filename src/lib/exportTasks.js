// İş listesini (o anki filtreyle) Excel dosyası olarak indirir. Arşivdeki işler ayrı sayfadadır.
import { buildWorkbook } from './xlsx.js';
import { PRIORITY_LABELS, TASK_STATUS_LABELS } from './labels.js';
import { RECURRENCE_LABELS } from '../shared/recurrence.js';
import { teamName } from '../shared/workspaceModel.js';
import { lateLabel, waitingAndBlockers } from '../shared/exportRules.js';

const asDate = (value) => (value ? new Date(value) : null);

/** @param {object[]} [o.archived]  aynı kişi, ekip, proje ve arama filtresine uyan arşiv özetleri ("Arşiv" sayfası) */
export function tasksWorkbook(tasks, { workspace, memberName, projectName, isLate, workspaceName, archived = [] }) {
  const columns = [
    { header: 'İş', width: 42 },
    { header: 'Durum', width: 14 },
    { header: 'Öncelik', width: 10 },
    { header: 'Sorumlular', width: 28 },
    { header: 'Ekip', width: 18 },
    { header: 'Proje', width: 18 },
    { header: 'Başlangıç', width: 17 },
    { header: 'Termin', width: 17 },
    { header: 'Gecikti', width: 9 },
    { header: 'Tamamlanma', width: 17 },
    { header: 'Kontrol adımı', width: 13 },
    { header: 'Revizyon', width: 10 },
    { header: 'Termin değişikliği', width: 17 },
    { header: 'Tekrar', width: 16 },
    { header: 'Bekleme / engel notu', width: 30 },
  ];
  const rows = tasks.map((task) => [
    task.title,
    TASK_STATUS_LABELS[task.status] || task.status,
    PRIORITY_LABELS[task.priority] || task.priority,
    task.assignees.map(memberName).join(', ') || (task.teamId ? 'Ekip havuzu' : ''),
    task.teamId ? teamName(task.teamId, workspace) : '',
    projectName(task.project),
    asDate(task.plannedStart),
    asDate(task.dueAt || (task.date ? task.date + 'T20:59:59Z' : '')),
    lateLabel(task, isLate),
    asDate(task.completedAt),
    task.checklist.length ? task.checklist.filter((s) => s.done).length + '/' + task.checklist.length : '',
    task.revisionCount,
    task.dueRevisionCount,
    task.recurrence ? RECURRENCE_LABELS[task.recurrence] : '',
    waitingAndBlockers(task, workspace),
  ]);
  const sheets = [{ name: workspaceName || 'İşler', columns, rows }];
  if (archived.length) {
    sheets.push({
      name: 'Arşiv',
      columns: [
        { header: 'İş', width: 42 },
        { header: 'Durum', width: 14 },
        { header: 'Öncelik', width: 10 },
        { header: 'Sorumlular', width: 28 },
        { header: 'Ekip', width: 18 },
        { header: 'Proje', width: 18 },
        { header: 'Termin', width: 17 },
        { header: 'Gecikti', width: 9 },
        { header: 'Tamamlanma', width: 17 },
        { header: 'Arşive taşınma', width: 17 },
      ],
      rows: archived.map((task) => [
        task.title,
        TASK_STATUS_LABELS[task.status] || task.status,
        PRIORITY_LABELS[task.priority] || task.priority,
        (task.assignees || []).map(memberName).join(', '),
        task.teamId ? teamName(task.teamId, workspace) : '',
        projectName(task.project),
        asDate(task.dueAt || (task.date ? task.date + 'T20:59:59Z' : '')),
        lateLabel(task, isLate),
        asDate(task.completedAt),
        asDate(task.archivedAt),
      ]),
    });
  }
  return buildWorkbook(sheets);
}

export function downloadBlob(blob, fileName) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60e3);
}

export { safeFileName } from './xlsx.js';
