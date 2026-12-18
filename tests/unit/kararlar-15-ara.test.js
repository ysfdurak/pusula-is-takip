// 15 Aralık 2026 ürün kararları (docs/kararlar.md): arşivin sayılması, fikir/beklemede projeler, iş adı sınırı,
// "Projesiz", JSON dışa aktarımının içeriği.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorkspaceService } from '../../src/shared/workspaceService.js';
import { normalizeState, titleLimit } from '../../src/shared/workspaceModel.js';
import { projectSummaries } from '../../src/shared/projectStats.js';
import { applyDelta } from '../../src/shared/statePatch.js';
import { createSampleData } from '../../src/shared/sampleData.js';
import { buildWorkbook } from '../../src/lib/xlsx.js';
import { translateSample } from '../../server/i18n.js';

const NOW = Date.now();
const ago = (days) => new Date(NOW - days * 864e5).toISOString();
const A = 'a@x.test', B = 'b@x.test';
const member = (email, role) => ({ email, name: email[0].toUpperCase(), department: '', role, active: 1 });

function setup(tasks, extra = {}) {
  const data = {
    workspaces: [{ id: 'w', name: 'Depo' }],
    members: { w: [member(A, 'owner'), member(B, 'editor')] },
    states: {
      w: normalizeState({
        teams: [{ id: 'gizli', name: 'Gizli', members: [A], leads: [A], active: true, workTypes: [] }, { id: 'ortak', name: 'Ortak', members: [A, B], leads: [A], active: true, workTypes: [] }],
        projects: [{ id: 'p', name: 'P', goal: '', scope: '', excluded: '', date: '' }],
        tasks, ...extra,
      }),
    },
    revisions: { w: 1 }, policies: { w: {} }, notifications: [], comments: [], activities: [], times: [], files: [],
  };
  let n = 0;
  const service = createWorkspaceService({
    load: () => data, persist: () => {}, newId: () => 'yeni' + ++n, mailMode: () => 'demo', blobs: { put() {}, get() {}, remove() {} },
    profileFor: (email) => ({ email, name: email }), accessError: 'yok',
  });
  return { data, service };
}
// Ekibi olmayan iş kişiye özeldir (18 Ara kararı); B'nin de gördüğü sıradan işler ortak ekipte durur.
const closed = (id, over = {}) => ({ id, title: id, teamId: 'ortak', project: 'p', status: 'done', completedAt: ago(60), closedAt: ago(60), createdAt: ago(90), ...over });
const summary = (state) => projectSummaries(state, NOW)[0];

test('arşive giden iş projenin sayısından düşmez; kişi görmediği arşiv işini saymaz', () => {
  const { service } = setup([
    closed('biten1'), closed('biten2'), closed('iptal', { status: 'cancelled', completedAt: '' }),
    closed('gizli', { teamId: 'gizli', assignees: [A], createdBy: A }),
    { id: 'acik', title: 'Açık', project: 'p', status: 'todo', dueAt: ago(-5), assignees: [A] },
  ]);
  const before = summary(service.get(A, 'w').state);
  assert.equal(service.archiveNow('w'), 4);
  const after = service.get(A, 'w').state;
  assert.equal(after.tasks.length, 1);
  assert.deepEqual([summary(after).total, summary(after).done, summary(after).cancelled, summary(after).progress], [before.total, before.done, before.cancelled, before.progress]);
  assert.equal(summary(after).archived, 4);
  assert.deepEqual(service.get(B, 'w').state.archivedCounts.p, { done: 2, cancelled: 1 });
});

test('arşivden geri alınan iş sayıdan düşer; fark (stateDelta) sayıyı taşır', () => {
  const { service } = setup([closed('biten1'), closed('biten2')]);
  service.archiveNow('w');
  const base = service.get(A, 'w');
  assert.equal(base.state.archivedCounts.p.done, 2);
  const r = service.post(A, { action: 'restore', id: 'w', task: 'biten1', since: base.revision, v: base.version });
  assert.equal(applyDelta(base.state, r.stateDelta).archivedCounts.p.done, 1);
  assert.equal(service.get(A, 'w').state.archivedCounts.p.done, 1);
});

test('ekipten çıkarılan kişi o ekibin arşivini saymaz olur', () => {
  const { service, data } = setup([closed('g', { teamId: 'gizli', createdBy: A })]);
  data.states.w.teams[0].members.push(B);
  service.archiveNow('w');
  assert.equal(service.get(B, 'w').state.archivedCounts.p.done, 1);
  const snap = service.get(A, 'w');
  service.post(A, { action: 'save', id: 'w', revision: snap.revision, state: { ...snap.state, teams: snap.state.teams.map((t) => ({ ...t, members: [A] })) } });
  assert.equal(service.get(B, 'w').state.archivedCounts.p, undefined);
});

test('fikir ve beklemedeki proje gecikmiş işi olsa da müdahale gerektirmez; biten proje biter', () => {
  const late = { id: 't', title: 'T', project: 'p', status: 'todo', dueAt: ago(3) };
  const state = (stage, task = late) => normalizeState({ projects: [{ id: 'p', name: 'P', goal: '', scope: '', excluded: '', date: '', ...(stage ? { stage } : {}) }], tasks: [task] });
  assert.equal(summary(state('')).health, 'late');
  assert.equal(summary(state('idea')).health, 'idea');
  assert.equal(summary(state('waiting')).health, 'waiting');
  assert.equal(summary(state('idea')).late, 1, 'geciken iş sayısı gizlenmez');
  assert.equal(summary(state('idea', { ...late, status: 'done' })).health, 'done');
  assert.ok(!('stage' in state('').projects[0]), 'eski projeye alan eklenmez');
});

test('açık engel sayısı: çözülmüş ve kapanmış işe bağlı engel sayılmaz', () => {
  const blocker = (id, task, resolved = false) => ({ id, project: 'p', task, title: id, owner: '', resolved });
  const state = normalizeState({
    projects: [{ id: 'p', name: 'P', goal: '', scope: '', excluded: '', date: '' }],
    tasks: [{ id: 't', title: 'T', project: 'p', status: 'todo' }, { id: 'k', title: 'K', project: 'p', status: 'cancelled' }],
    blockers: [blocker('1', 't'), blocker('2', 't'), blocker('3', ''), blocker('4', 't', true), blocker('5', 'k')],
  });
  assert.equal(summary(state).openBlockers, 3);
  assert.equal(summary(state).blocked, 1);
});

test('iş adı en fazla 200 karakter; eski uzun ad korunur ve iş düzenlenebilir', () => {
  const old = 'E'.repeat(230);
  const { service } = setup([{ id: 'eski', title: old, status: 'todo', plannedStart: ago(1), createdBy: A, assignees: [A] }]);
  const save = (change) => {
    const snap = service.get(A, 'w');
    return service.post(A, { action: 'save', id: 'w', revision: snap.revision, state: { ...snap.state, tasks: change(snap.state.tasks) } });
  };
  const add = (title) => save((tasks) => [...tasks, { ...tasks[0], id: 'y' + title.length, title }]);
  assert.throws(() => add('x'.repeat(201)), /en fazla 200 karakter/);
  add('x'.repeat(200));
  save((tasks) => tasks.map((t) => (t.id === 'eski' ? { ...t, priority: 'high' } : t)));
  const kept = service.get(A, 'w').state.tasks.find((t) => t.id === 'eski');
  assert.deepEqual([kept.title, kept.priority], [old, 'high']);
  assert.throws(() => save((tasks) => tasks.map((t) => (t.id === 'eski' ? { ...t, title: old + '!' } : t))), /en fazla 200 karakter/);
  assert.deepEqual([titleLimit(old), titleLimit('kısa')], [230, 200]);
});

test('yorum ve geçmiş dışa aktarımı: sayfalı, arşivdeki iş dahil, yalnız görülebilen işler', () => {
  const { service, data } = setup([closed('ars'), { id: 'gz', title: 'Gizli', status: 'todo', teamId: 'gizli', createdBy: A }]);
  service.archiveNow('w');
  const row = (i, task, workspace = 'w') => ({ id: 'c' + String(i).padStart(5, '0'), workspace, task, author: A, body: '' + i, created: i });
  data.comments = [...Array.from({ length: 1500 }, (_, i) => row(i, 'ars')), row(9001, 'gz'), row(9002, 'ars', 'baska')];
  const all = (actor) => {
    const items = [];
    for (let offset = 0; offset !== null; ) {
      const { history } = service.get(actor, 'w', '', '', { history: { kind: 'comments', offset } });
      items.push(...history.items);
      offset = history.next;
    }
    return items;
  };
  assert.equal(all(A).length, 1501);
  assert.equal(all(B).length, 1500);
  assert.throws(() => service.get(A, 'w', '', '', { history: { kind: 'files' } }), /Geçersiz/);
});

test('Excel: iki sayfalı dosyada her sayfanın adı, filtresi ve bağlantısı var; aynı ad tekrarlanmaz', async () => {
  const sheet = (name, rows) => ({ name, columns: [{ header: 'İş' }, { header: 'Proje' }], rows });
  const blob = buildWorkbook([sheet('Arşiv', [['a', 'Projesiz']]), sheet('arşiv', [['b', 'P'], ['c', 'P']])]);
  const text = new TextDecoder().decode(new Uint8Array(await blob.arrayBuffer()));
  assert.ok(text.includes('<sheet name="Arşiv" sheetId="1" r:id="rId1"/><sheet name="arşiv (2)" sheetId="2" r:id="rId2"/>'));
  assert.ok(text.includes('xl/worksheets/sheet2.xml') && text.includes('Id="rId3"'));
  assert.ok(text.includes(`localSheetId="1" hidden="1">'arşiv (2)'!$A$1:$B$3`));
});

test('örnek depo ekibi İngilizcede bütünüyle İngilizce (revizyon gerekçeleri dahil)', () => {
  const text = JSON.stringify(translateSample('en', createSampleData())).replaceAll('Nihat Bozkurt', '').replaceAll('Ozan Kılınç', '');
  assert.deepEqual(text.match(/[^"]*[çğışöüÇĞİŞÖÜ][^"]*/g), null);
});
