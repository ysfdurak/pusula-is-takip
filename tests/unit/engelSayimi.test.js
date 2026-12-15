// Engel sayımı her ekranda aynı kural (çok gözlü tarama M9, 15 Aralık 2026): Engeller ekranı 3 "Çözüm bekliyor"
// gösterirken proje kartları ve Ekip panosu 2 sayıyordu; üçüncü engel (e2) iptal edilmiş işe bağlıydı.
import test from 'node:test';
import assert from 'node:assert/strict';
import { portfolioState } from '../../src/shared/portfolioData.js';
import { buildDashboardStats } from '../../src/shared/dashboardStats.js';
import { projectSummaries } from '../../src/shared/projectStats.js';
import { blockerState } from '../../src/shared/taskRules.js';

const NOW = Date.UTC(2026, 11, 15, 12);

test('portföy verisi: "Çözüm bekliyor" engel sayısı, Engelli işler ve proje kartlarının toplamıyla aynı', () => {
  const state = portfolioState();
  const waiting = state.blockers.filter((b) => blockerState(b, state) === 'open');
  const blockedTasks = buildDashboardStats(state, [], [], NOW).blocked;
  const projectBlocked = projectSummaries(state, NOW).reduce((sum, p) => sum + p.blocked, 0);
  assert.equal(waiting.length, blockedTasks.length);
  assert.equal(waiting.length, projectBlocked);
  // İptal edilmiş işe bağlı engel "Çözüm bekliyor" sayılmaz, ama listede kalır
  assert.equal(blockerState(state.blockers.find((b) => b.id === 'e2'), state), 'closedTask');
});

test('engel durumu: çözüldü, işe bağlı değil, bağlı iş açık/kapalı/arşivde', () => {
  const state = { tasks: [{ id: 'a', status: 'doing' }, { id: 'k', status: 'done' }], blockers: [] };
  assert.equal(blockerState({ resolved: true, task: 'a' }, state), 'resolved');
  assert.equal(blockerState({ resolved: false, task: '' }, state), 'open');
  assert.equal(blockerState({ resolved: false, task: 'a' }, state), 'open');
  assert.equal(blockerState({ resolved: false, task: 'k' }, state), 'closedTask');
  assert.equal(blockerState({ resolved: false, task: 'arsivde' }, state), 'closedTask');
});
