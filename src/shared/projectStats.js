// Proje sağlığı: her proje için açık/biten/geciken/engelli iş sayıları ve durum (late, risk, ontrack, done, idea, waiting...).
// Saf fonksiyon; Projeler ekranı ve MCP araçları aynı hesabı kullanır.
import { blockerState, taskObstacles } from './taskRules.js';

const isOpenTask = (task) => !['done', 'cancelled'].includes(task.status);

const dueTimestamp = (task) =>
  task.dueAt ? Date.parse(task.dueAt) : task.date ? Date.parse(task.date + 'T23:59:59+03:00') : null;

/**
 * Arşive taşınmış işler de sayılır (state.archivedCounts: { proje: { done, cancelled } }): iş arşive gidince projenin
 * tamamlanma yüzdesi düşmemeli. Fikir ve beklemedeki proje ('idea', 'waiting') gecikme ve risk yerine aşamasını gösterir.
 */
export function projectSummaries(state, now) {
  return state.projects.map((project) => {
    let matchingTasks = state.tasks.filter((task) => task.project === project.id);
    let i = matchingTasks.filter(isOpenTask);
    let archived = state.archivedCounts?.[project.id] || { done: 0, cancelled: 0 };
    let a = matchingTasks.filter((task) => task.status === 'done').length + archived.done;
    let o = matchingTasks.filter((task) => task.status === 'cancelled').length + archived.cancelled;
    let total = matchingTasks.length + archived.done + archived.cancelled;
    let s = total - o;
    let c = i.filter((e) => dueTimestamp(e) !== null && dueTimestamp(e) < now).length;
    let l = i.filter((t) => taskObstacles(t, state).length).length;
    let u = i.filter((e) => dueTimestamp(e) === null).length;
    let d = i.filter((task) => !task.assignees.length).length;
    let f = !!(project.date && Date.parse(project.date + 'T23:59:59+03:00') < now && i.length);
    let blockers = state.blockers.filter((b) => b.project === project.id && blockerState(b, state) === 'open').length;
    let p = total
      ? s
        ? i.length
          ? c || f
            ? 'late'
            : l || u || d
              ? 'risk'
              : 'ontrack'
          : 'done'
        : 'cancelled'
      : 'empty';
    if (project.stage && !['done', 'cancelled'].includes(p)) p = project.stage;
    return {
      ...project,
      total,
      archived: archived.done + archived.cancelled,
      open: i.length,
      done: a,
      cancelled: o,
      late: c,
      blocked: l,
      openBlockers: blockers,
      undated: u,
      unassigned: d,
      health: p,
      progress: s ? Math.round((a / s) * 100) : 0,
    };
  });
}
