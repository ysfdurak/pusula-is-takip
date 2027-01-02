// Çalışma alanı servisi: /api/workspace sözleşmesinin uygulaması.
// Verinin nerede saklandığını bilmez (load/persist) ve işlemi yapan kişiyi (actor) parametre olarak alır.
// Tarayıcı demosu (src/demo/demoServer.js, localStorage) ve pilot sunucusu (server/, SQLite) aynı servisi kullanır.
import { adAnahtari } from './ortak-metin.js';
import { matchesSearch } from './search.js';
import {
  MAX_ACTIVE_TASKS,
  normalizeTask,
  DEFAULT_NOTIFY_POLICY,
  EMPTY_STATE,
  assertPermittedChanges,
  canAccessTask,
  normalizeState,
  stampTaskMetadata,
  taskSchema,
  validateMembership,
  validateSchedule,
  validateStructure,
  visibleStateFor,
  gorunen,
  titleError,
} from './workspaceModel.js';
import { recurringCopy } from './recurrence.js';
import { SECTIONS, applyPatch } from './statePatch.js';
import { commentRecipients, mailStatus, statusRecipients } from './notificationRules.js';
import { epostaMi } from './eposta.js';

/** İzin verilen ek dosya türleri: tür, dosya uzantısından belirlenir (istemcinin bildirdiğine güvenilmez). */
export const FILE_TYPES = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  pdf: 'application/pdf',
  txt: 'text/plain',
  csv: 'text/csv',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};

export function memoryBlobs() {
  const map = new Map();
  return { put: (id, data) => map.set(id, data), get: (id) => map.get(id) ?? null, remove: (id) => map.delete(id) };
}

/**
 * @param {object} o
 * @param {() => object} o.load          tüm veri (workspaces, members, states, revisions, policies, notifications, comments, activities
 *   — sunucuda comments/activities yalnız henüz yazılmamış yeni kayıtları tutar; okuma `history` ile), times)
 * @param {(workspaceId?: string, opts?: {tasks?: {upsert: object[], remove: string[]}, archive?: {add: object[], remove: string[]}}) => void} o.persist
 *   değişiklikleri kalıcı yap: alan verilirse yalnız o alan; `tasks`/`archive` yalnız değişen iş satırları
 * @param {{forTask: Function, has: Function}} [o.history]  yorum/geçmiş sorgusu (sunucu: veritabanı)
 * @param {(task: object) => string} [o.monthOf]  arşiv satırının ayı (depo bölümlemesi için)
 * @param {() => string} o.newId
 * @param {() => 'demo'|'off'|'live'} [o.mailMode]
 * @param {(email: string) => object} [o.profileFor]   yeni çalışma alanı sahibinin üye kaydı
 * @param {(email: string) => boolean} [o.canCreateWorkspace]
 * @param {string} [o.accessError]
 * @param {{put(id: string, base64: string): void, get(id: string): string|null, remove(id: string): void}} [o.blobs]  ek dosya içerikleri
 * @param {number} [o.maxFileBytes]
 * @param {(workspaceId: string, actor: string, items: {kind: string, title: string}[]) => void} [o.onDelete]
 *   silinen kayıtlar (yalnız alan yöneticisi silebilir): sunucu bunları başlığıyla denetim kaydına yazar
 */
const deletedOf = (before = [], after = []) => {
  const kept = new Set(after.map((e) => e.id));
  return before.filter((e) => !kept.has(e.id));
};

export function createWorkspaceService({
  load,
  persist,
  newId,
  mailMode = () => 'demo',
  profileFor = (email) => ({ email, name: email.split('@')[0], department: '' }),
  canCreateWorkspace = () => true,
  accessError = 'Bu çalışma alanına erişimin yok.',
  blobs = memoryBlobs(),
  maxFileBytes = 5 * 1024 * 1024,
  monthOf = (t) => new Date(t.archivedAt || 0).toISOString().slice(0, 7),
  archive = null,
  history = null,
  onDelete = () => {},
}) {
  // Geçmiş erişimi: sunucuda veritabanından (server/store.js), tarayıcı demosunda bellekteki dizilerden
  const hist = history
    ? { forTask: (d, ws, task, kind) => history.forTask(ws, task, kind), has: (d, kind, id) => history.has(kind, id), page: (d, ws, kind, offset, limit) => history.page(ws, kind, offset, limit) }
    : {
        page: (d, ws, kind, offset, limit) => d[kind].filter((x) => x.workspace === ws).sort((a, b) => a.created - b.created || (a.id < b.id ? -1 : 1)).slice(offset, offset + limit),
        forTask: (d, ws, task, kind) => d[kind].filter((x) => x.workspace === ws && x.task === task).sort((a, b) => b.created - a.created),
        has: (d, kind, id) => d[kind].some((x) => x.id === id),
      };
  // Arşiv erişimi: sunucuda eski aylar diskte (server/store.js), tarayıcı demosunda hepsi bellekte
  const archiveAll = (d, ws) => (archive ? archive.all(ws) : d.archives[ws] || []);
  const archiveGet = (d, ws, id) => (archive ? archive.get(ws, id) : (d.archives[ws] || []).find((t) => t.id === id));
  // ---- Ölçek yardımcıları (yük testi, Aralık 2026) ----
  // Kayıtta doğrulanan durum okumada yeniden doğrulanmaz (her okumada ~15 ms işlemci harcıyordu).
  const validated = new WeakSet();
  function prep(d) {
    d.files ||= [];
    for (const k of ['archives', 'taskRevs', 'sectionRevs', 'tombstones', 'versions', 'archiveDays']) d[k] ||= {};
    return d;
  }
  function stateOf(d, ws) {
    let st = d.states[ws];
    if (st && !validated.has(st)) {
      st = normalizeState(st);
      // Türetilen alanlar (assignee, startedAt...) bir kez düzeltilir; yoksa ilk kayıtta tüm işler "değişmiş" görünür
      const now = Date.now();
      for (const task of st.tasks) stampTaskMetadata(task, structuredClone(task), task.createdBy || '', now);
      d.states[ws] = st;
      validated.add(st);
    }
    return st;
  }
  /** İş bazlı kayıtta yalnız değişen işleri doğrular; diğerleri kayıtlı (doğrulanmış) nesnelerdir */
  function normalizeChanged(state, ids) {
    if (state.tasks.length > MAX_ACTIVE_TASKS) throw Error('Bir çalışma alanında en fazla 2000 aktif iş olabilir.');
    return { ...state, tasks: state.tasks.map((t) => (ids.has(t.id) ? normalizeTask(t) : t)) };
  }

  /** Her değişiklikte artan sayaç: yenileme isteği "değişiklik var mı?" sorusunu bununla cevaplar */
  function bump(d, ws) {
    d.versions[ws] = (d.versions[ws] || 0) + 1;
  }
  // Alan başına okuma önbelleği: aynı sürümde tekrar eden yenilemelerde diziler yeniden süzülmez
  const cache = new Map();
  function cached(d, ws, key, make) {
    const k = ws + '|' + key;
    const hit = cache.get(k);
    // Sürüm sayaçları ve veri nesnesinin kendisi aynıysa önbellek geçerli (demo sıfırlanınca nesne değişir)
    if (hit && hit.v === d.versions[ws] && hit.r === d.revisions[ws] && hit.s === d.states[ws] && hit.d === d) return hit.value;
    const value = make();
    cache.set(k, { v: d.versions[ws], r: d.revisions[ws], s: d.states[ws], d, value });
    if (cache.size > 5000) cache.clear();
    return value;
  }

  const CLOSED = ['done', 'cancelled'];
  const ACTIVE_LIMIT = 1500; // 2000 sınırına ulaşmadan en eski kapanmış işler arşive taşınır
  const closedTime = (t) => Date.parse(t.closedAt || t.completedAt || t.createdAt || 0) || 0;
  /** Bellekte tutulan arşiv kaydı: rapor ve erişim denetimi için gereken alanlar */
  const archiveMemory = (t) => ({
    ...archiveSummary(t), archivedRev: t.archivedRev, createdBy: t.createdBy, coordinator: t.coordinator, watchers: t.watchers,
  });
  /** Rapor ve liste için arşiv özeti (tam kayıt yerine) */
  const archiveSummary = (t) => ({
    id: t.id, title: t.title, status: t.status, teamId: t.teamId, relatedTeamIds: t.relatedTeamIds, assignees: t.assignees,
    project: t.project, priority: t.priority, dueAt: t.dueAt, date: t.date, originalDueAt: t.originalDueAt,
    completedAt: t.completedAt, closedAt: t.closedAt, createdAt: t.createdAt, archivedAt: t.archivedAt,
  });

  /** Süresi dolan kapanmış işleri arşive taşır (state.tasks'ı değiştirir); taşınanları döner */
  function archiveFrom(d, ws, state, now, rev) {
    const days = d.archiveDays[ws] || 30;
    const cutoff = now - days * 864e5;
    // Ön koşul, onu bekleyen iş listede durdukça arşive gitmez (bekleyen iş kapanmış olsa da): listede kalan işin ön
    // koşulu hep bulunur, kayıt denetimi kilitlenmez.
    const dependents = new Map();
    for (const t of state.tasks) for (const dep of t.depends || []) dependents.set(dep, [...(dependents.get(dep) || []), t]);
    const withDependents = (test) => {
      const seen = new Map();
      const ok = (t) => {
        if (!seen.has(t.id)) {
          seen.set(t.id, false);
          seen.set(t.id, test(t) && (dependents.get(t.id) || []).every(ok));
        }
        return seen.get(t.id);
      };
      return ok;
    };
    const ids = new Set(state.tasks.filter(withDependents((t) => CLOSED.includes(t.status) && closedTime(t) < cutoff)).map((t) => t.id));
    const target = state.tasks.length - ACTIVE_LIMIT;
    if (ids.size < target) {
      const extra = state.tasks.filter(withDependents((t) => CLOSED.includes(t.status))).sort((a, b) => closedTime(a) - closedTime(b));
      const take = (t) => {
        if (ids.has(t.id)) return;
        ids.add(t.id);
        (dependents.get(t.id) || []).forEach(take);
      };
      for (const t of extra) {
        if (ids.size >= target) break;
        take(t);
      }
    }
    if (!ids.size) return [];
    const moved = state.tasks.filter((t) => ids.has(t.id));
    state.tasks = state.tasks.filter((t) => !ids.has(t.id));
    archiveChanged(d, ws);
    const list = (d.archives[ws] ||= []);
    const at = new Date(now).toISOString();
    const full = moved.map((t) => ({ ...t, archivedAt: at, archivedRev: rev }));
    // Sunucuda bellekte yalnız özet tutulur (tam kayıt veritabanında); tarayıcı demosunda tam kayıt
    for (const t of full) list.push(archive ? archiveMemory(t) : t);
    return full;
  }

  /**
   * Yeni durumu kaydeder: iş/bölüm sürüm damgaları, silinenler, arşiv.
   * `changed` verilirse yalnız o işler değişmiş sayılır (iş bazlı kayıt); verilmezse her iş karşılaştırılır.
   * Döner: depoya yazılacak satırlar { tasks: {upsert, remove}, archive: {add, remove} }.
   */
  function commitState(d, ws, current, next, now, changed = null) {
    const rev = (d.revisions[ws] || 0) + 1;
    const moved = archiveFrom(d, ws, next, now, rev);
    const revs = (d.taskRevs[ws] ||= {});
    const before = new Map(current.tasks.map((t) => [t.id, t]));
    const nextIds = new Set();
    const upsert = [];
    for (const t of next.tasks) {
      nextIds.add(t.id);
      const c = before.get(t.id);
      const isChanged = !c || (changed ? changed.has(t.id) : JSON.stringify(c) !== JSON.stringify(t));
      if (isChanged) {
        revs[t.id] = rev;
        upsert.push(t);
      }
    }
    const remove = [];
    const tomb = (d.tombstones[ws] ||= { from: 0, list: [] });
    for (const c of current.tasks) {
      if (!nextIds.has(c.id)) {
        tomb.list.push({ id: c.id, rev });
        delete revs[c.id];
        remove.push(c.id);
      }
    }
    if (tomb.list.length > 3000) {
      const cut = tomb.list.length - 2000;
      tomb.from = tomb.list[cut - 1].rev;
      tomb.list = tomb.list.slice(cut);
    }
    const sr = (d.sectionRevs[ws] ||= {});
    for (const name of SECTIONS) if (current[name] !== next[name] && JSON.stringify(current[name]) !== JSON.stringify(next[name])) sr[name] = rev;
    d.states[ws] = next;
    validated.add(next);
    d.revisions[ws] = rev;
    bump(d, ws);
    return { tasks: { upsert, remove }, archive: { add: moved, remove: [] } };
  }

  /**
   * Engellerin bağlı olduğu, arşive taşınmış işler (erişim denetimi ve proje için gereken alanlar).
   * Bağlı işi arşive giden engel listeden düşmemeli ve doğrulamada "bilinmeyen iş" sayılmamalı (M1, M8).
   */
  function linkedArchived(d, ws, st) {
    return cached(d, ws, 'linkedArchived', () => {
      const active = new Set(st.tasks.map((t) => t.id));
      const memory = new Map((d.archives[ws] || []).map((t) => [t.id, t]));
      const out = [];
      for (const id of new Set(st.blockers.map((b) => b.task).filter((id) => id && !active.has(id)))) {
        const t = memory.get(id) || (archive ? archive.get(ws, id) : null);
        if (t) out.push(t);
      }
      return out;
    });
  }

  /**
   * Proje başına arşivdeki iş sayısı (kişinin görebildikleri): { proje: { done, cancelled } }. Arşivin tamamı yalnız
   * arşiv değişince okunur ve erişim alanları aynı olan işler tek satırda toplanır; kayıt başına okuma yapılmaz.
   */
  const archiveGroups = new WeakMap();
  const archiveChanged = (d, ws) => archiveGroups.get(d)?.delete(ws);
  function archivedCounts(d, ws, actor, role, st) {
    if (!archiveGroups.has(d)) archiveGroups.set(d, new Map());
    const bySpace = archiveGroups.get(d);
    if (!bySpace.has(ws)) {
      const groups = new Map();
      for (const t of archiveAll(d, ws)) {
        if (!t.project || !CLOSED.includes(t.status)) continue;
        const { project, status, teamId, relatedTeamIds, assignees, createdBy, coordinator, watchers } = t;
        const task = { project, status, teamId, relatedTeamIds, assignees, createdBy, coordinator, watchers };
        const key = JSON.stringify(task);
        const group = groups.get(key);
        if (group) group.count++;
        else groups.set(key, { task, count: 1 });
      }
      bySpace.set(ws, { groups: [...groups.values()], byActor: new Map() });
    }
    const { groups, byActor } = bySpace.get(ws);
    // Erişim yalnız role ve ekiplere bağlı: iş değişikliklerinde yeniden hesaplanmaz
    const sr = d.sectionRevs[ws] || {};
    const stamp = `${role}|${sr.teams || 0}|${sr.access || 0}`;
    const hit = byActor.get(actor);
    if (hit?.stamp === stamp) return hit.value;
    const value = {};
    for (const { task, count } of groups) {
      if (canAccessTask(task, st, actor, role)) (value[task.project] ||= { done: 0, cancelled: 0 })[task.status] += count;
    }
    byActor.set(actor, { stamp, value });
    return value;
  }

  /** Görünür arşiv özetleri: rapor dönemi (son 31 gün) için */
  function archivedRecent(d, ws, actor, role, st, since = -1) {
    // Son 31 günde kapananlar alan başına bir kez süzülür; kişiye göre erişim ayrıca önbellekte
    const recent = cached(d, ws, 'archivedRecent', () => {
      const cutoff = Date.now() - 31 * 864e5;
      return (d.archives[ws] || []).filter((t) => closedTime(t) >= cutoff);
    });
    const pick = (list) => list.filter((t) => canAccessTask(t, st, actor, role)).map(archiveSummary);
    if (since >= 0) return pick(recent.filter((t) => t.archivedRev > since));
    return cached(d, ws, actor + '|archivedRecent', () => pick(recent));
  }

  /**
   * `since` sürümünden bu yana görünür durumdaki değişiklikler. Fark güvenle çıkarılamıyorsa null (tam yükleme).
   */
  function stateDelta(d, ws, actor, role, since, sinceVersion) {
    const st = stateOf(d, ws);
    const tomb = d.tombstones[ws] || { from: 0, list: [] };
    const sr = d.sectionRevs[ws] || {};
    if (since > d.revisions[ws] || since < tomb.from || (sr.teams || 0) > since || (sr.access || 0) > sinceVersion) return null;
    const visible = visibleStateFor(st, actor, role, linkedArchived(d, ws, st));
    const revs = d.taskRevs[ws] || {};
    const tasks = visible.tasks.filter((t) => (revs[t.id] || 0) > since);
    const visibleIds = new Set(visible.tasks.map((t) => t.id));
    const removed = tomb.list.filter((x) => x.rev > since).map((x) => x.id);
    // Değişip artık görünmeyen işler (başka ekibe aktarıldı vb.)
    for (const t of st.tasks) if ((revs[t.id] || 0) > since && !visibleIds.has(t.id)) removed.push(t.id);
    const sections = { templates: visible.templates, blockers: visible.blockers };
    for (const name of SECTIONS) if ((sr[name] || 0) > since) sections[name] = visible[name];
    return { tasks, removed, sections, archived: archivedRecent(d, ws, actor, role, st, since), archivedCounts: archivedCounts(d, ws, actor, role, st) };
  }

  /** Durumu değiştirmeden yalnız arşivleme (ayar değişince ve saatlik taramada) */
  function commitArchive(d, ws, now) {
    const current = stateOf(d, ws);
    if (!current) return [];
    const next = { ...current, tasks: [...current.tasks] };
    const probe = next.tasks.length;
    const writes = commitState(d, ws, current, next, now, new Set());
    if (next.tasks.length === probe) {
      // Hiçbir şey taşınmadıysa sürüm artışlarını geri al
      d.revisions[ws]--;
      d.versions[ws]--;
      d.states[ws] = current;
      return null;
    }
    return writes;
  }

  /**
   * Tek alanda arşiv kuralını hemen uygular (yeni açılan örnek alan): süresi dolmuş kapanmış işler ilk kayıtta ya da
   * saatlik taramada değil, alan açılırken arşive gider. Böylece sayılar ve Arşiv ekranı açılıştan itibaren aynıdır (M7).
   * Döner: taşınan iş sayısı.
   */
  function archiveNow(ws, now = Date.now()) {
    const d = prep(load());
    const writes = commitArchive(d, ws, now);
    if (!writes) return 0;
    persist(ws, writes);
    return writes.archive.add.length;
  }

  /** Tüm alanlarda arşiv taraması ve eski bildirimlerin temizliği (sunucu saatlik çağırır) */
  function sweep(now = Date.now()) {
    const d = prep(load());
    let total = 0;
    for (const space of d.workspaces) {
      const writes = commitArchive(d, space.id, now);
      const moved = writes ? writes.archive.add.length : 0;
      // Bellekteki arşivden 45 günü geçenler bırakılır (veritabanında durur)
      if (archive && d.archives[space.id]) {
        const cutoff = new Date(Date.now() - 45 * 864e5).toISOString();
        d.archives[space.id] = d.archives[space.id].filter((t) => (t.archivedAt || '') >= cutoff);
      }
      // Bildirimler: okunmuşlar 30 gün, hepsi 90 gün saklanır (iş geçmişi ayrıca "activities"te durur)
      const n0 = d.notifications.length;
      d.notifications = d.notifications.filter(
        (n) => n.workspace !== space.id || n.mail === 'queued' || now - n.created < (n.read_at ? 30 : 90) * 864e5,
      );
      if (moved || d.notifications.length !== n0) {
        bump(d, space.id);
        persist(space.id, writes || {});
      }
      total += moved;
    }
    return total;
  }

  function requireMember(demoData, actor, workspaceId) {
    let found = demoData.members[workspaceId]?.find((member) => member.email === actor && member.active);
    if (!found) {
      throw Error(accessError);
    }
    return found;
  }

  /**
   * @param {object} [opts]
   * @param {number} [opts.since]   istemcinin elindeki durum sürümü (revision): yalnız fark döner
   * @param {number} [opts.v]       istemcinin elindeki değişiklik sayacı (version): değişiklik yoksa kısa cevap
   * @param {{q?: string, offset?: number, limit?: number}} [opts.archive]  arşiv listesi
   * @param {string} [opts.archived]  arşivdeki bir işin ayrıntısı
   * @param {{kind: 'comments'|'activities', offset?: number}} [opts.history]  dışa aktarım: yorum ya da geçmiş sayfası
   * @param {boolean} [opts.detail]  iş ayrıntısı: yalnız yorum/geçmiş/dosya döner
   */
  function get(actor, workspaceId, taskId = '', fileId = '', opts = {}) {
    let demoData = prep(load());
    let spaces = demoData.workspaces
      .filter((space) =>
        demoData.members[space.id]?.some((member) => member.email === actor && member.active),
      )
      .map((space) => ({
        ...space,
        role: demoData.members[space.id].find((e) => e.email === actor).role,
      }));
    if (!workspaceId) {
      return structuredClone({
        workspaces: spaces,
        user: actor,
      });
    }
    let membership = requireMember(demoData, actor, workspaceId);
    const role = membership.role;
    const version = demoData.versions[workspaceId] || 0;
    const revision = demoData.revisions[workspaceId];
    const st = stateOf(demoData, workspaceId);
    if (opts.archive) return archiveList(demoData, workspaceId, actor, role, st, opts.archive);
    if (opts.archived) return archivedDetail(demoData, workspaceId, actor, role, st, opts.archived);
    if (opts.history) return historyPage(demoData, workspaceId, actor, role, st, opts.history);
    // Yenileme: değişiklik yoksa tek satırlık cevap
    const polling = !taskId && !fileId && Number.isInteger(opts.since) && Number.isInteger(opts.v);
    if (polling && opts.v === version && opts.since === revision) {
      return { unchanged: true, revision, version };
    }
    let visible = cached(demoData, workspaceId, actor + '|visible', () => visibleStateFor(st, actor, role, linkedArchived(demoData, workspaceId, st)));
    let taskIds = cached(demoData, workspaceId, actor + '|ids', () => new Set(visible.tasks.map((task) => task.id)));
    if (taskId && !taskIds.has(taskId)) {
      throw Error('Bu işe erişimin yok.');
    }
    if (fileId) {
      let file = demoData.files.find((f) => f.id === fileId && f.workspace === workspaceId);
      let data = file && taskIds.has(file.task) ? blobs.get(file.id) : null;
      if (!data) {
        throw Error('Dosya bulunamadı ya da erişimin yok.');
      }
      return { file: structuredClone(file), data };
    }
    const forTask = (list) => (taskId ? list.filter((x) => x.workspace === workspaceId && x.task === taskId).sort((a, b) => b.created - a.created) : []);
    // İş ayrıntısı: yalnız yorum, geçmiş ve dosyalar (tüm alan yeniden gönderilmez)
    if (taskId && opts.detail) {
      return structuredClone({
        comments: hist.forTask(demoData, workspaceId, taskId, 'comments'),
        activities: hist.forTask(demoData, workspaceId, taskId, 'activities'),
        files: forTask(demoData.files),
        fileCounts: Object.fromEntries(Object.entries(demoData.files.filter((f) => f.workspace === workspaceId && taskIds.has(f.task)).reduce((acc, f) => ((acc[f.task] = (acc[f.task] || 0) + 1), acc), {}))),
      });
    }
    const delta = polling ? stateDelta(demoData, workspaceId, actor, role, opts.since, opts.v) : null;
    const wsFiles = cached(demoData, workspaceId, 'files', () => demoData.files.filter((f) => f.workspace === workspaceId));
    const wsNotes = cached(demoData, workspaceId, 'notifications', () => demoData.notifications.filter((n) => n.workspace === workspaceId));
    const wsTimes = cached(demoData, workspaceId, 'times', () => demoData.times.filter((t) => t.workspace === workspaceId));
    return structuredClone({
      workspaces: spaces,
      user: actor,
      ...(delta ? { stateDelta: delta } : { state: { ...visible, archivedRecent: archivedRecent(demoData, workspaceId, actor, role, st), archivedCounts: archivedCounts(demoData, workspaceId, actor, role, st) } }),
      revision,
      version,
      role,
      members: demoData.members[workspaceId],
      times: wsTimes.filter((entry) => taskIds.has(entry.task)),
      notifications: wsNotes
        .filter(
          (notification) =>
            (!notification.task || taskIds.has(notification.task)) &&
            (role === 'owner' || notification.recipient === actor),
        )
        .slice(0, 100),
      comments: taskId ? hist.forTask(demoData, workspaceId, taskId, 'comments') : [],
      activities: taskId ? hist.forTask(demoData, workspaceId, taskId, 'activities') : [],
      files: taskId ? wsFiles.filter((f) => f.task === taskId).sort((a, b) => b.created - a.created) : [],
      fileCounts: cached(demoData, workspaceId, actor + '|fileCounts', () =>
        wsFiles.filter((f) => taskIds.has(f.task)).reduce((acc, f) => ((acc[f.task] = (acc[f.task] || 0) + 1), acc), {}),
      ),
      maxFileBytes,
      policy: demoData.policies[workspaceId],
      archiveDays: demoData.archiveDays[workspaceId] || 30,
      mailConfigured: mailMode() === 'live',
      // Yalnız yöneticiye: görünürlükten bağımsız, alandaki bütün açık işler (sınır alan başınadır)
      ...(role === 'owner' ? { openTasks: cached(demoData, workspaceId, 'openTasks', () => st.tasks.filter((t) => !CLOSED.includes(t.status)).length) } : {}),
    });
  }

  /** Arşiv listesi: en yeni kapananlar önce, arama ve sayfalama ile */
  function archiveList(d, ws, actor, role, st, { q = '', offset = 0, limit = 50 } = {}) {
    const items = archiveAll(d, ws)
      .filter((t) => canAccessTask(t, st, actor, role))
      .filter((t) => matchesSearch(q, t.title, t.description))
      .sort((a, b) => closedTime(b) - closedTime(a));
    const start = Math.max(0, Number(offset) || 0);
    const size = Math.min(Math.max(Number(limit) || 50, 1), 200);
    return { archive: { total: items.length, offset: start, items: items.slice(start, start + size).map(archiveSummary), days: d.archiveDays[ws] || 30 } };
  }

  /**
   * JSON dışa aktarımı için yorumlar ya da geçmiş, sayfa sayfa (büyük alanda tek istek sunucuyu bekletmesin).
   * Yalnız kişinin görebildiği (aktif ya da arşivdeki) işlerin kayıtları döner; `next` yoksa son sayfadır.
   */
  function historyPage(d, ws, actor, role, st, { kind, offset = 0 }) {
    if (!['comments', 'activities'].includes(kind)) throw Error('Geçersiz istek.');
    const size = 1000;
    const start = Math.max(0, Number(offset) || 0);
    const rows = hist.page(d, ws, kind, start, size);
    const active = new Map(st.tasks.map((t) => [t.id, t]));
    const access = new Map();
    const allowed = (id) => {
      if (!access.has(id)) {
        const task = active.get(id) || archiveGet(d, ws, id);
        access.set(id, !!task && canAccessTask(task, st, actor, role));
      }
      return access.get(id);
    };
    const items = structuredClone(rows.filter((x) => x.task && allowed(x.task)));
    return { history: { kind, items, next: rows.length === size ? start + size : null } };
  }

  /** Arşivdeki bir işin ayrıntısı (salt okunur): iş, yorumlar, geçmiş, dosyalar */
  function archivedDetail(d, ws, actor, role, st, id) {
    const task = archiveGet(d, ws, id);
    if (!task || !canAccessTask(task, st, actor, role)) throw Error('Bu işe erişimin yok.');
    const of = (list) => list.filter((x) => x.workspace === ws && x.task === id).sort((a, b) => b.created - a.created);
    return structuredClone({ archivedTask: task, comments: hist.forTask(d, ws, id, 'comments'), activities: hist.forTask(d, ws, id, 'activities'), files: of(d.files) });
  }

  function post(actor, request) {
    let demoData = prep(load());
    let now = Date.now();
    const done = (result, opts) => {
      bump(demoData, request.id);
      persist(request.id, opts);
      return result;
    };
    const closeTimers = (secim) => {
      for (const entry of demoData.times.filter((t) => t.workspace === request.id && !t.ended && secim(t))) {
        entry.ended = now;
        entry.seconds = Math.max(0, Math.floor((now - entry.started) / 1e3));
      }
    };
    if (request.action === 'create') {
      if (!canCreateWorkspace(actor)) {
        throw Error('Yeni çalışma alanını yalnızca Pusula yöneticisi oluşturabilir.');
      }
      if (!gorunen(request.name)) {
        throw Error('Çalışma alanı adını yaz.');
      }
      let spaceId = newId();
      demoData.workspaces.push({
        id: spaceId,
        name: request.name,
      });
      demoData.members[spaceId] = [
        {
          ...profileFor(actor),
          role: 'owner',
          active: 1,
          mail_enabled: 1,
          notify_self: 0,
        },
      ];
      demoData.states[spaceId] = structuredClone(EMPTY_STATE);
      demoData.revisions[spaceId] = 0;
      demoData.policies[spaceId] = {
        ...DEFAULT_NOTIFY_POLICY,
      };
      bump(demoData, spaceId);
      persist(spaceId);
      return {
        id: spaceId,
      };
    }
    let membership = requireMember(demoData, actor, request.id);
    let current = stateOf(demoData, request.id);
    if (request.action === 'read') {
      let notification = demoData.notifications.find(
        (t) => t.id === request.notification && t.recipient === actor,
      );
      if (notification) {
        notification.read_at = now;
      }
      return done({
        ok: true,
      });
    }
    if (request.action === 'preferences') {
      // Yalnız gönderilen tercih değişir: eski sekme ötekinde değiştirileni geri almasın (2 Ocak 2027)
      for (const [alan, sutun] of [['mailEnabled', 'mail_enabled'], ['notifySelf', 'notify_self'], ['digest', 'digest_enabled']]) {
        if (typeof request[alan] === 'boolean') membership[sutun] = +request[alan];
      }
      return done({
        ok: true,
      });
    }
    if (request.action === 'policy') {
      if (membership.role !== 'owner') {
        throw Error('Bu ayarı yalnızca alan yöneticisi değiştirebilir.');
      }
      // Yalnızca tanımlı kurallar, açık/kapalı olarak saklanır. Gönderilmeyen kural kayıtlı hâliyle kalır: eski sekme
      // ötekinin kapattığı kuralı geri açıyordu (2 Ocak 2027).
      const kural = { ...demoData.policies[request.id], ...request.policy };
      demoData.policies[request.id] = Object.fromEntries(Object.keys(DEFAULT_NOTIFY_POLICY).map((key) => [key, kural[key] !== false]));
      return done({
        ok: true,
      });
    }
    if (request.action === 'member') {
      if (membership.role !== 'owner') {
        throw Error('Üyeleri yalnızca alan yöneticisi düzenleyebilir.');
      }
      // E-posta adresleri küçük harfle tutulur; girişte Microsoft'tan gelen adresle eşleşmesi için.
      request = { ...request, email: String(request.email || '').trim().toLowerCase() };
      if (!['editor', 'viewer', 'owner'].includes(request.role)) {
        throw Error('Geçersiz rol.');
      }
      if (String(request.name).length > 120 || String(request.department || '').length > 120) {
        throw Error('Ad veya bölüm çok uzun.');
      }
      const kayitli = demoData.members[request.id].find((m) => m.email === request.email);
      const currentRole = kayitli?.role;
      if (request.role === 'owner' && currentRole !== 'owner') {
        throw Error('Yönetici rolü yalnızca Pusula ayarlarıyla (PUSULA_ADMINS) verilir.');
      }
      if (!gorunen(request.name) || (!kayitli && !epostaMi(request.email))) {
        throw Error('Ad ve geçerli e-posta gerekli.');
      }
      let existingMember = demoData.members[request.id].find((t) => String(t.email).toLowerCase() === request.email);
      // "Üye ekle" formu (originalEmail boş) var olan üyeyi güncellemez: adres büyük/küçük harf farkıyla girilse de
      // aynı kişidir; adı, bölümü ve rolü sessizce ezilmemeli (M3). Düzenleme üyenin kartından yapılır.
      if (existingMember && request.originalEmail === '') {
        throw Error(
          `Bu e-posta zaten ${existingMember.name} adlı üyeye ait. Bilgilerini değiştirmek için üyenin kartındaki Düzenle'yi kullan.`,
        );
      }
      // Form açıldığındaki hâl (gorulen) gelirse: kişinin dokunmadığı alan güncel kalır, aynı alanı başkası değiştirdiyse sorulur.
      // Üye kaydında sürüm denetimi yoktu: eski formda yalnız adı düzelten, kapatılan kişiyi yeniden açıyordu (2 Ocak 2027).
      if (existingMember && request.gorulen && typeof request.gorulen === 'object') {
        const deger = (alan, k) => (alan === 'active' ? !!k[alan] : String(k[alan] ?? '').trim());
        let cakisan = '';
        for (const [alan, ad] of [['name', 'Ad soyad'], ['department', 'Bölüm'], ['role', 'Yetki'], ['active', 'Aktif']]) {
          const [gordugu, yeni, simdi] = [request.gorulen, request, existingMember].map((k) => deger(alan, k));
          if (yeni === gordugu) request[alan] = existingMember[alan];
          else if (simdi !== gordugu && simdi !== yeni) cakisan ||= ad;
        }
        if (cakisan) {
          throw Error(`Bu üyeyi sen formu açtıktan sonra başkası değiştirdi: ${cakisan}. Hiçbir şey kaydedilmedi; pencereyi kapatıp yeniden aç.`);
        }
      }
      // Kapatılan kişinin başka e-postayla ikinci üyeliği olabilir: kapatılmaz, yöneticiye söylenir (adı aynı başka biri de olabilir).
      const ayniAdli =
        existingMember?.active && !request.active && existingMember.role !== 'owner'
          ? demoData.members[request.id]
              .filter((m) => m.active && m !== existingMember && [existingMember.name, request.name].some((ad) => adAnahtari(ad) === adAnahtari(m.name)))
              .map((m) => m.email)
          : [];
      let memberRecord = {
        email: request.email,
        name: request.name,
        department: request.department || '',
        role: existingMember?.role === 'owner' ? 'owner' : request.role,
        active: existingMember?.role === 'owner' ? 1 : +!!request.active,
        mail_enabled: existingMember?.mail_enabled ?? 1,
        notify_self: existingMember?.notify_self ?? 0,
        // Pasif üye yeniden etkinleştirilince Microsoft hesap bağı (oid) sıfırlanır: adres başka bir kişiye geçmiş olabilir.
        oid: existingMember?.active || !request.active ? existingMember?.oid : undefined,
      };
      if (existingMember) {
        // Görüntülemeye düşen ya da kapatılan kişi sayacını kendisi durduramaz; açık sayaç saymayı sürdürmesin
        if (memberRecord.role === 'viewer' || !memberRecord.active) closeTimers((t) => t.email === existingMember.email);
        Object.assign(existingMember, memberRecord);
      } else {
        demoData.members[request.id].push(memberRecord);
      }
      bump(demoData, request.id);
      (demoData.sectionRevs[request.id] ||= {}).access = demoData.versions[request.id];
      persist(request.id);
      return {
        ok: true,
        ...(ayniAdli.length ? { ayniAdli } : {}),
      };
    }
    if (request.action === 'flush') {
      return {
        configured: false,
        accepted: 0,
      };
    }
    if (request.action === 'archive_days') {
      if (membership.role !== 'owner') {
        throw Error('Bu ayarı yalnızca alan yöneticisi değiştirebilir.');
      }
      if (![7, 30, 90].includes(request.days)) {
        throw Error('Arşiv süresi 7, 30 ya da 90 gün olabilir.');
      }
      demoData.archiveDays[request.id] = request.days;
      // Yeni süreye göre hemen uygula
      const writes = commitArchive(demoData, request.id, now);
      return done({ ok: true }, writes || {});
    }
    // Önceki sürümde açık kalmış kendi sayacını görüntüleyici de durdurabilir
    if (membership.role === 'viewer' && request.action !== 'timer_stop') {
      throw Error('Görüntüleme rolünde değişiklik yapamazsın.');
    }
    if (request.action === 'restore') {
      const list = demoData.archives[request.id] || [];
      // Tam kayıt: sunucuda veritabanından, demoda bellekten
      const archived = archive ? archive.get(request.id, request.task) : list.find((t) => t.id === request.task);
      if (!archived || !canAccessTask(archived, current, actor, membership.role)) {
        throw Error('Bu işe erişimin yok.');
      }
      if (current.tasks.length >= MAX_ACTIVE_TASKS) {
        throw Error('Aktif iş sayısı sınırda; önce bazı işleri kapat.');
      }
      const { archivedAt, archivedRev, ...task } = archived;
      // Listede olmayan (arşivdeki) ya da başka projeye taşınmış ön koşul geri gelmez
      const sameProject = new Set(current.tasks.filter((t) => t.project === task.project).map((t) => t.id));
      const restored = taskSchema.parse({
        ...task, status: 'todo', closedAt: '', completedAt: '', verified: false,
        depends: (task.depends || []).filter((dep) => sameProject.has(dep)),
      });
      // Kaydetmeden denetlenir: geçersiz duruma getiren geri alma, sonraki her kaydı kilitlerdi
      const invalid = validateStructure({ ...current, tasks: [...current.tasks, restored] }, { current, archivedTasks: linkedArchived(demoData, request.id, current) });
      if (invalid) {
        const waiting = current.tasks.some((t) => t.depends.includes(restored.id) && ['doing', 'review', 'done'].includes(t.status));
        throw Error(waiting ? 'Bu işi ön koşul sayan bir iş başlamış ya da tamamlanmış. Önce onu Yapılacak durumuna al, sonra bu işi geri al.' : invalid);
      }
      demoData.archives[request.id] = list.filter((t) => t.id !== archived.id);
      archiveChanged(demoData, request.id);
      const next = { ...current, tasks: [...current.tasks, restored] };
      demoData.activities.unshift({
        id: newId(), workspace: request.id, task: restored.id, actor, kind: 'status',
        before: task.status, after: 'todo', created: now,
      });
      const writes = commitState(demoData, request.id, current, next, now, new Set([restored.id]));
      writes.archive.remove.push(restored.id);
      persist(request.id, writes);
      const result = { ok: true, revision: demoData.revisions[request.id] };
      if (Number.isInteger(request.since)) result.stateDelta = stateDelta(demoData, request.id, actor, membership.role, request.since, request.v ?? 0);
      return result;
    }
    // İş bazlı kaydetme: yalnız değişen işler gelir, güncel kayda uygulanır
    let fromPatch = false;
    let patchedIds = null;
    let patchedSections = false;
    if (request.action === 'patch') {
      const { state, conflicts } = applyPatch(visibleStateFor(current, actor, membership.role, linkedArchived(demoData, request.id, current)), request.patch);
      if (conflicts.length) {
        const err = Error('Kayıt değişti. Yenileyerek tekrar dene.');
        err.conflicts = conflicts;
        throw err;
      }
      request = { ...request, action: 'save', state };
      fromPatch = true;
      patchedIds = new Set((request.patch?.tasks || []).map((c) => c.id));
      patchedSections = Object.keys(request.patch?.sections || {}).length > 0;
    }
    let notify = (task, kind, title, body, recipients, meta = {}) => {
      const policy = demoData.policies[request.id];
      for (let email of new Set(recipients.filter(Boolean))) {
        let member = demoData.members[request.id].find((m) => m.email === email && m.active);
        if (
          !member ||
          !canAccessTask(task, stateOf(demoData, request.id), email, member.role)
        ) {
          continue;
        }
        const mail = mailStatus({ mode: mailMode(), kind, recipient: email, actor, member, policy, task });
        demoData.notifications.unshift({
          id: newId(),
          workspace: request.id,
          task: task.id,
          recipient: email,
          actor,
          kind,
          title,
          body,
          meta,
          created: now,
          mail,
          detail: mailMode() === 'demo' ? 'Örnek bildirim. Gerçek e-posta gönderilmez.' : '',
          // Kişinin kendi işlemi kayıtta kalır ama okunmuş gelir: kendine atadığı iş "1 okunmamış" yapıyordu (M39)
          read_at: email === actor ? now : null,
        });
      }
    };
    if (request.action === 'save') {
      if (!fromPatch && request.revision !== demoData.revisions[request.id]) {
        throw Error('Kayıt değişti. Yenileyerek tekrar dene.');
      }
      // Önceki işler kimliğe göre bir kez dizinlenir (döngü içinde find: 1500 işte saniyeler sürüyordu)
      const prevById = new Map(current.tasks.map((t) => [t.id, t]));
      // İş bazlı kayıtta yalnız değişen işler doğrulanır (diğerleri zaten kayıtlı ve doğrulanmış)
      const proposed = fromPatch && !patchedSections ? normalizeChanged(request.state, patchedIds) : normalizeState(request.state);
      const archivedLinks = linkedArchived(demoData, request.id, current);
      let merged = assertPermittedChanges(current, proposed, actor, membership.role, fromPatch ? patchedIds : null, archivedLinks);
      let membershipError = validateMembership(merged, current, demoData.members[request.id]);
      if (membershipError) {
        throw Error(membershipError);
      }
      if (
        membership.role !== 'owner' &&
        JSON.stringify(merged.workRules) !== JSON.stringify(current.workRules)
      ) {
        throw Error('Çalışma kurallarını yalnızca alan yöneticisi değiştirebilir.');
      }
      const titleTooLong = titleError(merged.tasks, prevById);
      if (titleTooLong) throw Error(titleTooLong);
      // Yalnız görünmeyen karakterden oluşan gerekçe yazılmamış sayılır.
      let reason = gorunen(request.reason) ? request.reason.trim() : '';
      if (reason.length > 1e3) {
        throw Error('Gerekçe en fazla 1000 karakter olabilir.');
      }
      for (let eachTask of merged.tasks) {
        if (!prevById.has(eachTask.id) && !eachTask.plannedStart) {
          eachTask.plannedStart = new Date(now).toISOString();
        }
      }
      let error = validateStructure(merged, { current, archivedTasks: archivedLinks }) || validateSchedule(merged, current);
      if (error) {
        throw Error(error);
      }
      // Tekrarlanan iş tamamlanınca bir sonraki kopyası açılır (aynı iş için bir kez).
      const recurrenceOf = new Set(merged.tasks.map((t) => t.recurrenceOf).filter(Boolean));
      for (let task of [...merged.tasks]) {
        let previous = prevById.get(task.id);
        if (
          task.recurrence &&
          task.dueAt &&
          task.status === 'done' &&
          previous &&
          previous.status !== 'done' &&
          !recurrenceOf.has(task.id) &&
          merged.tasks.length < MAX_ACTIVE_TASKS
        ) {
          merged.tasks.push(taskSchema.parse(recurringCopy(task, newId(), newId, now)));
        }
      }
      // Değişen işler: iş bazlı kayıtta gelenler (+ yeni tekrar kopyaları), tam kayıtta karşılaştırmayla
      const changedIds = new Set();
      for (const t of merged.tasks) {
        const p = prevById.get(t.id);
        if (!p || (patchedIds ? patchedIds.has(t.id) : JSON.stringify(p) !== JSON.stringify(t))) changedIds.add(t.id);
      }
      let editors = demoData.members[request.id]
        .filter((e) => e.active && e.role !== 'viewer')
        .map((e) => e.email);
      for (let task of merged.tasks) {
        let previous = prevById.get(task.id);
        if (previous && (previous.dueAt !== task.dueAt || previous.date !== task.date) && !reason) {
          throw Error('Termin değişikliği için kısa bir gerekçe yazın.');
        }
        if (
          task.assignees.some((email) => !editors.includes(email) && !previous?.assignees.includes(email))
        ) {
          throw Error('Aktif ekip üyesi seçin.');
        }
      }
      for (let task of merged.tasks) {
        if (!changedIds.has(task.id)) continue;
        let previousTask = prevById.get(task.id);
        let stamped = stampTaskMetadata(task, previousTask, actor, now);
        if (stamped.changes.length) {
          demoData.activities.unshift({
            id: newId(),
            workspace: request.id,
            task: task.id,
            actor,
            kind: 'revision',
            before: '',
            after: JSON.stringify({
              number: task.revisionCount,
              reason,
              changes: stamped.changes,
              dueChanged: stamped.dueChanged,
            }),
            created: now,
          });
        }
        if (!previousTask) {
          demoData.activities.unshift({
            id: newId(),
            workspace: request.id,
            task: task.id,
            actor,
            kind: 'created',
            before: '',
            after: task.title,
            created: now,
          });
        }
        let addedAssignees = task.assignees.filter((email) => !previousTask?.assignees.includes(email));
        if (
          (addedAssignees.length &&
            notify(task, 'assigned', 'İş atandı: ' + task.title, 'Yeni iş ataması.', addedAssignees),
          task.teamId &&
            !task.assignees.length &&
            (!previousTask || previousTask.assignees.length > 0 || previousTask.teamId !== task.teamId) &&
            notify(
              task,
              'assigned',
              'Ekip havuzunda yeni iş: ' + task.title,
              'Sorumlu bekleyen iş ekip havuzuna bırakıldı.',
              merged.teams.find((team) => team.id === task.teamId)?.leads || [],
            ),
          previousTask &&
            previousTask.status !== task.status &&
            (demoData.activities.unshift({
              id: newId(),
              workspace: request.id,
              task: task.id,
              actor,
              kind: 'status',
              before: previousTask.status,
              after: task.status,
              created: now,
            }),
            notify(
              task,
              task.status === 'done' ? 'completed' : 'status',
              (task.status === 'done' ? 'İş tamamlandı: ' : 'Durum değişti: ') + task.title,
              'Durum güncellendi.',
              statusRecipients(task, merged, demoData.policies[request.id]),
              { before: previousTask.status, after: task.status },
            )),
          task.status !== 'doing' || !task.trackTime)
        ) {
          closeTimers((t) => t.task === task.id);
        }
      }
      for (let blocker of merged.blockers) {
        let previousBlocker = current.blockers.find((e) => e.id === blocker.id);
        if (blocker.task && JSON.stringify(previousBlocker) !== JSON.stringify(blocker)) {
          demoData.activities.unshift({
            id: newId(),
            workspace: request.id,
            task: blocker.task,
            actor,
            kind: 'blocker',
            before: previousBlocker?.title || '',
            after:
              (blocker.resolved
                ? 'Engel çözüldü: '
                : previousBlocker
                  ? 'Engel güncellendi: '
                  : 'Engel bildirildi: ') +
              blocker.title +
              ' · Çözüm sorumlusu: ' +
              (blocker.owner || 'Belirlenmedi'),
            created: now,
          });
        }
      }
      // Silinen işlerin ek dosyaları da silinir (arşive taşınanlar hariç)
      const writes = commitState(demoData, request.id, current, merged, now, changedIds);
      // Yalnız kullanıcının sildiği işler (arşive taşınanlar değil)
      const kept = new Set(merged.tasks.map((t) => t.id));
      const archivedIds = new Set((demoData.archives[request.id] || []).map((t) => t.id));
      const deleted = new Set(current.tasks.filter((t) => !kept.has(t.id) && !archivedIds.has(t.id)).map((t) => t.id));
      if (deleted.size) {
        for (let file of demoData.files.filter((f) => f.workspace === request.id && deleted.has(f.task))) {
          blobs.remove(file.id);
        }
        demoData.files = demoData.files.filter((f) => f.workspace !== request.id || !deleted.has(f.task));
      }
      persist(request.id, writes);
      // Silme denetim kaydına başlığıyla yazılır (19 Aralık 2026 kararı A): arşive taşınan iş silme sayılmaz
      const removedItems = [
        ...current.tasks.filter((t) => deleted.has(t.id)).map((t) => ({ kind: 'task', title: t.title })),
        ...deletedOf(current.projects, merged.projects).map((e) => ({ kind: 'project', title: e.name })),
        ...deletedOf(current.decisions, merged.decisions).map((e) => ({ kind: 'decision', title: e.title })),
        ...deletedOf(current.blockers, merged.blockers).map((e) => ({ kind: 'blocker', title: e.title })),
        ...deletedOf(current.templates, merged.templates).map((e) => ({ kind: 'template', title: e.name || e.task?.title || '' })),
      ];
      if (removedItems.length) onDelete(request.id, actor, removedItems);
      // İş bazlı kayıtta yalnız fark döner (istemci kendi tabanına uygular)
      if (fromPatch && Number.isInteger(request.since)) {
        const delta = stateDelta(demoData, request.id, actor, membership.role, request.since, request.v ?? 0);
        if (delta) return structuredClone({ ok: true, revision: demoData.revisions[request.id], version: demoData.versions[request.id], stateDelta: delta });
      }
      return structuredClone({
        ok: true,
        state: { ...visibleStateFor(demoData.states[request.id], actor, membership.role, linkedArchived(demoData, request.id, demoData.states[request.id])), archivedRecent: archivedRecent(demoData, request.id, actor, membership.role, demoData.states[request.id]), archivedCounts: archivedCounts(demoData, request.id, actor, membership.role, demoData.states[request.id]) },
        revision: demoData.revisions[request.id],
        version: demoData.versions[request.id],
      });
    }
    let targetTask = current.tasks.find((task) => task.id === request.task);
    if (!targetTask) {
      throw Error('İş bulunamadı.');
    }
    if (!canAccessTask(targetTask, current, actor, membership.role)) {
      throw Error('Bu işe erişimin yok.');
    }
    if (request.action === 'comment') {
      if (!gorunen(request.body)) {
        throw Error('Yorumunu yaz.');
      }
      if (request.body.length > 5000 || String(request.requestId || '').length > 100) {
        throw Error('Yorum çok uzun (en fazla 5.000 karakter).');
      }
      if (!hist.has(demoData, 'comments', request.requestId)) {
        demoData.comments.unshift({
          id: request.requestId,
          workspace: request.id,
          task: targetTask.id,
          author: actor,
          body: request.body,
          created: now,
        });
        const previousCommenters = hist
          .forTask(demoData, request.id, targetTask.id, 'comments')
          .filter((c) => c.id !== request.requestId)
          .map((c) => c.author);
        notify(
          targetTask,
          'comment',
          'Yeni yorum: ' + targetTask.title,
          request.body,
          commentRecipients(targetTask, previousCommenters),
        );
      }
      return done({
        ok: true,
      });
    }
    if (request.action === 'attach') {
      let name = String(request.name || '').trim().replace(/[\\/\u0000-\u001f]/g, '_');
      let ext = name.includes('.') ? name.split('.').pop().toLowerCase() : '';
      let type = FILE_TYPES[ext];
      if (!name || name.length > 150) {
        throw Error('Dosya adı 1–150 karakter olmalı.');
      }
      if (!type) {
        throw Error('Bu dosya türü eklenemez. Resim, PDF, Office, metin veya CSV dosyası seç.');
      }
      let data = String(request.data || '');
      if (!/^[A-Za-z0-9+/]*={0,2}$/.test(data) || !data) {
        throw Error('Dosya okunamadı.');
      }
      let size = Math.floor((data.length * 3) / 4) - (data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0);
      if (size > maxFileBytes) {
        throw Error('Dosya en fazla ' + Math.round(maxFileBytes / 1048576) + ' MB olabilir.');
      }
      if (demoData.files.filter((f) => f.workspace === request.id && f.task === targetTask.id).length >= 20) {
        throw Error('Bir işe en fazla 20 dosya eklenebilir.');
      }
      let file = {
        id: newId(),
        workspace: request.id,
        task: targetTask.id,
        name,
        type,
        size,
        author: actor,
        created: now,
      };
      blobs.put(file.id, data);
      demoData.files.unshift(file);
      demoData.activities.unshift({
        id: newId(),
        workspace: request.id,
        task: targetTask.id,
        actor,
        kind: 'file',
        before: '',
        after: 'Dosya eklendi: ' + name,
        created: now,
      });
      return done({ ok: true, file });
    }
    if (request.action === 'detach') {
      let file = demoData.files.find(
        (f) => f.id === request.file && f.workspace === request.id && f.task === targetTask.id,
      );
      if (!file) {
        throw Error('Dosya bulunamadı.');
      }
      if (file.author !== actor && membership.role !== 'owner') {
        throw Error('Dosyayı yalnızca ekleyen kişi ya da alan yöneticisi silebilir.');
      }
      demoData.files = demoData.files.filter((f) => f !== file);
      blobs.remove(file.id);
      demoData.activities.unshift({
        id: newId(),
        workspace: request.id,
        task: targetTask.id,
        actor,
        kind: 'file',
        before: file.name,
        after: 'Dosya silindi: ' + file.name,
        created: now,
      });
      return done({ ok: true });
    }
    if (['timer_start', 'timer_stop', 'manual_time'].includes(request.action)) {
      if (!targetTask.trackTime) {
        throw Error('Bu işte süre takibi kapalı.');
      }
      if (request.action === 'timer_stop') {
        closeTimers((t) => t.task === targetTask.id && t.email === actor);
      } else {
        if (targetTask.status !== 'doing') {
          throw Error('İşin durumu devam ediyor olmalı.');
        }
        if (!targetTask.assignees.includes(actor) && membership.role !== 'owner') {
          throw Error('Bu iş sana atanmamış.');
        }
        if (request.action === 'timer_start') {
          if (
            demoData.times.some(
              (entry) => entry.workspace === request.id && entry.email === actor && !entry.ended,
            )
          ) {
            throw Error('Önce çalışan sayacını durdur.');
          }
          demoData.times.push({
            id: newId(),
            workspace: request.id,
            task: targetTask.id,
            email: actor,
            started: now,
            ended: null,
            seconds: 0,
            note: '',
          });
        } else {
          if (
            !Number.isInteger(request.minutes) ||
            request.minutes < 1 ||
            request.minutes > 1440 ||
            !gorunen(request.note)
          ) {
            throw Error('1–1440 dakika ve açıklama gir.');
          }
          demoData.times.push({
            id: newId(),
            workspace: request.id,
            task: targetTask.id,
            email: actor,
            started: now - request.minutes * 6e4,
            ended: now,
            seconds: request.minutes * 60,
            note: request.note,
          });
        }
      }
      return done({
        ok: true,
      });
    }
    throw Error('Bu işlem tasarım demosunda bulunmuyor.');
  }

  // E-posta kuyruğu (pilot / geliştirme sunucusu). Tarayıcı demosunda kullanılmaz.

  /** Gönderilmeyi bekleyen bildirimler ve e-posta şablonu için gereken bağlam */
  function pendingMail(limit = 50) {
    const demoData = prep(load());
    return demoData.notifications
      .filter((n) => n.mail === 'queued')
      .slice(0, limit)
      .map((notification) => {
        const state = stateOf(demoData, notification.workspace);
        const members = demoData.members[notification.workspace] || [];
        const nameOf = (email) => members.find((m) => m.email === email)?.name || email;
        return {
          notification,
          workspace: demoData.workspaces.find((w) => w.id === notification.workspace),
          task: state.tasks.find((t) => t.id === notification.task),
          teams: state.teams,
          recipientName: nameOf(notification.recipient),
          actorName: notification.actor ? nameOf(notification.actor) : '',
        };
      });
  }

  /** Gönderim sonucunu bildirime işler: accepted | failed | queued (yeniden denenecek) */
  function markMail(id, mail, detail = '') {
    const demoData = prep(load());
    const n = demoData.notifications.find((x) => x.id === id);
    if (!n) return;
    n.mail = mail;
    n.detail = detail;
    if (mail === 'queued' || mail === 'failed') n.mail_attempts = (n.mail_attempts || 0) + 1;
    bump(demoData, n.workspace);
    persist(n.workspace);
  }

  return { get, post, pendingMail, markMail, sweep, archiveNow };
}
