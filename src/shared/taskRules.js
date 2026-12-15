// İş tamamlama kuralları: bir işin "tamamlandı" yapılabilmesi için neyin eksik olduğunu söyler.
// Arayüz (uyarı ve onay penceresi) ve ince servis katmanı (MCP araçları) aynı fonksiyonu kullanır.

const CLOSED = ['done', 'cancelled'];

/**
 * Engelin durumu, her ekranda aynı kural (M9): 'resolved' çözüldü · 'open' çözüm bekliyor (bağlı iş açık ya da işe
 * bağlı değil) · 'closedTask' çözülmedi ama bağlı iş kapandı (tamamlandı, iptal edildi ya da arşivde). Kapanmış işi
 * engelleyen engel "Engelli" sayılarına girmez; Engeller ekranı da onu "Çözüm bekliyor" diye göstermez.
 */
export function blockerState(blocker, workspace) {
  if (blocker.resolved) return 'resolved';
  if (!blocker.task) return 'open';
  const task = workspace.tasks.find((t) => t.id === blocker.task);
  return task && !CLOSED.includes(task.status) ? 'open' : 'closedTask';
}

export const BLOCKER_STATE_LABELS = {
  resolved: 'Çözüldü',
  open: 'Çözüm bekliyor',
  closedTask: 'Bağlı iş kapandı',
};

export function taskObstacles(item, workspace) {
  return [
    ...workspace.blockers
      .filter((blocker) => blocker.task === item.id && !blocker.resolved)
      .map((blocker) => blocker.title),
    ...item.depends
      .filter((dependencyId) => workspace.tasks.find((task) => task.id === dependencyId)?.status !== 'done')
      .map(
        (dependencyId) =>
          'Ön koşul: ' +
          (workspace.tasks.find((task) => task.id === dependencyId)?.title || 'Bulunamayan iş'),
      ),
  ];
}

export function completionIssues(item, workspace) {
  return [
    ...taskObstacles(item, workspace),
    ...(item.waitingReason ? ['Bekleme sona erdiğinde bekleme bilgisini kaldır.'] : []),
    ...(item.checklistRequired && item.checklist.some((step) => !step.done)
      ? ['Zorunlu kontrol adımlarını tamamla.']
      : []),
    ...(item.requireApproval && !item.criteria.trim() ? ['Kabul ölçütü henüz tanımlanmadı.'] : []),
    ...(item.requireApproval && !item.verified ? ['Kabul ölçütünü doğrula.'] : []),
  ];
}
