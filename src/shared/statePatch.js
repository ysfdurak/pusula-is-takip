// İş bazlı kaydetme ve fark (delta) eşitleme.
//
// Eskiden her kayıtta çalışma alanının tamamı gönderiliyordu; aynı alanda başka biri o sırada kaydettiyse,
// farklı işlerle uğraşsalar bile "Kayıt değişti" çakışması oluşuyordu. Artık istemci yalnızca değiştirdiği
// işleri (ve değiştirdiyse ekip/proje gibi bölümleri), değiştirmeden önceki hâlleriyle birlikte gönderir.
// Sunucu her değişikliği güncel kayda uygular; çakışma yalnızca aynı iş başkası tarafından da değiştirildiyse olur.

/** İş dışındaki bölümler: küçük oldukları için bütün olarak karşılaştırılır. */
export const SECTIONS = ['teams', 'workRules', 'templates', 'projects', 'decisions', 'blockers'];

/** Anahtar sırasından bağımsız karşılaştırma için kararlı metin */
function canonical(value) {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value && typeof value === 'object') {
    return '{' + Object.keys(value).sort().filter((k) => value[k] !== undefined).map((k) => JSON.stringify(k) + ':' + canonical(value[k])).join(',') + '}';
  }
  return JSON.stringify(value ?? null);
}
export const sameValue = (a, b) => canonical(a) === canonical(b);

/** base → next farkı: değişen/yeni/silinen işler ve değişen bölümler */
export function makePatch(base, next) {
  const baseById = new Map(base.tasks.map((t) => [t.id, t]));
  const nextIds = new Set();
  const tasks = [];
  for (const task of next.tasks) {
    nextIds.add(task.id);
    const before = baseById.get(task.id);
    if (!before || JSON.stringify(before) !== JSON.stringify(task)) tasks.push({ id: task.id, base: before ?? null, next: task });
  }
  for (const before of base.tasks) if (!nextIds.has(before.id)) tasks.push({ id: before.id, base: before, next: null });
  const sections = {};
  for (const name of SECTIONS) {
    if (JSON.stringify(base[name]) !== JSON.stringify(next[name])) sections[name] = { base: base[name], next: next[name] };
  }
  return { tasks, sections };
}

/**
 * Farkı güncel duruma uygular. `current` kişinin gördüğü (görünür) durumdur.
 * Döner: { state, conflicts } — conflicts, başkasının da değiştirdiği işlerin kimlikleri (ve "bolum:<ad>").
 */
export function applyPatch(current, patch) {
  const conflicts = [];
  const tasks = [...current.tasks];
  const index = new Map(tasks.map((t, i) => [t.id, i]));
  for (const change of patch?.tasks || []) {
    const i = index.get(change.id);
    const now = i === undefined ? null : tasks[i];
    if (!sameValue(now, change.base)) {
      // Başkası değiştirdi; aynı sonuca vardıysa çakışma sayılmaz
      if (!sameValue(now, change.next)) conflicts.push(change.id);
      continue;
    }
    if (change.next) {
      if (i === undefined) {
        index.set(change.id, tasks.length);
        tasks.push(change.next);
      } else tasks[i] = change.next;
    } else if (i !== undefined) tasks[i] = null;
  }
  const state = { ...current, tasks: tasks.filter(Boolean) };
  for (const [name, change] of Object.entries(patch?.sections || {})) {
    if (!SECTIONS.includes(name)) continue;
    if (!sameValue(current[name], change.base)) {
      if (!sameValue(current[name], change.next)) conflicts.push('bolum:' + name);
      continue;
    }
    state[name] = change.next;
  }
  return { state, conflicts };
}

/**
 * Sunucudan gelen farkı (stateDelta) istemcideki duruma uygular.
 * delta: { tasks: değişen/yeni görünür işler, removed: kaldırılan iş kimlikleri, sections: değişen bölümler,
 *          archived: arşive yeni taşınan işlerin özetleri, archivedCounts: proje başına arşivdeki iş sayısı }
 */
export function applyDelta(state, delta) {
  const removed = new Set(delta.removed || []);
  const changed = new Map((delta.tasks || []).map((t) => [t.id, t]));
  const tasks = [];
  for (const task of state.tasks) {
    if (removed.has(task.id)) continue;
    if (changed.has(task.id)) {
      tasks.push(changed.get(task.id));
      changed.delete(task.id);
    } else tasks.push(task);
  }
  tasks.push(...changed.values());
  const activeIds = new Set(tasks.map((t) => t.id));
  const archivedRecent = mergeArchived(state.archivedRecent, delta.archived).filter((t) => !activeIds.has(t.id));
  return { ...state, ...(delta.sections || {}), tasks, archivedRecent, archivedCounts: delta.archivedCounts || state.archivedCounts };
}

/** Rapor için tutulan arşiv özetleri: son 30 gün */
export function mergeArchived(list = [], added = [], now = Date.now()) {
  const byId = new Map(list.map((t) => [t.id, t]));
  for (const t of added || []) byId.set(t.id, t);
  const cutoff = now - 31 * 864e5;
  return [...byId.values()].filter((t) => Date.parse(t.completedAt || t.closedAt || 0) >= cutoff);
}
