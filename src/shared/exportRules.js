// Dışa aktarım sütunlarının kuralları (saf fonksiyonlar): Excel'e aktar (src/lib/exportTasks.js) kullanır.
import { WAITING_REASON_LABELS } from './workspaceModel.js';
import { dueTime } from './dashboardStats.js';

/**
 * "Bekleme / engel notu" sütunu: bekleme nedeni ve açıklaması ile işe bağlı çözülmemiş engeller (başlık ve çözüm
 * sorumlusu). Önceden yalnız bekleme açıklaması yazılıyordu; açık engeli olan işte sütun boş kalıyordu (M23).
 */
export function waitingAndBlockers(task, workspace) {
  const parts = [];
  if (task.waitingReason || task.waitingNote) {
    parts.push([WAITING_REASON_LABELS[task.waitingReason], task.waitingNote].filter(Boolean).join(': '));
  }
  for (const blocker of workspace.blockers || []) {
    if (blocker.task !== task.id || blocker.resolved) continue;
    parts.push('Engel: ' + blocker.title + (blocker.owner ? ' (Çözüm sorumlusu: ' + blocker.owner + ')' : ''));
  }
  return parts.join(' · ');
}

/**
 * "Gecikti" sütunu her satırda Evet ya da Hayır (önceden yalnız "Evet" ya da boştu, M23). Açık iş: şu an gecikmiş mi
 * (`isLate`, ekrandaki kural); tamamlanmış iş: termininden sonra mı tamamlandı (Ekip panosundaki zamanında tamamlama
 * oranıyla aynı kural).
 */
export function lateLabel(task, isLate) {
  if (task.status === 'done') {
    const due = dueTime(task);
    return task.completedAt && due !== null && Date.parse(task.completedAt) > due ? 'Evet' : 'Hayır';
  }
  return isLate(task) ? 'Evet' : 'Hayır';
}
