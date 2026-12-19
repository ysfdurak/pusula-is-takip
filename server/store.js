// SQLite veri deposu (Node'un yerleşik node:sqlite modülü; ek paket gerekmez).
//
// Düzen (Aralık 2026, yük testi sonrası "satır satır"):
//   tasks    — her aktif iş bir satır (alan, kimlik). Kayıt yalnız değişen işin satırını yazar.
//   archive  — arşivdeki her iş bir satır. Bellekte yalnız son 45 gün; eskisi gerektiğinde sorgulanır.
//   history  — yorumlar ve iş geçmişi (activities); yalnız eklenir, yeni kayıtlar satır olarak yazılır.
//   documents— küçük belgeler: alan başına ekipler/projeler/ayarlar ("states:<alan>" işler hariç), üyeler,
//              sürüm sayaçları; bildirim/süre/ek listeleri alan başına.
// Eskiden bir işin kaydı alanın tüm belgesini (ve geçmişini) yeniden yazıyordu; 1000 kişilik veride kayıt ~100 ms,
// ilk düzende ~2 sn sürüyordu. Eski düzenler ilk açılışta yedek alınarak kendiliğinden taşınır.
import { DatabaseSync } from 'node:sqlite';
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';

// Alan kimliğine göre anahtarlı küçük belgeler: her alan ayrı satır
const KEYED = ['members', 'states', 'revisions', 'policies', 'taskRevs', 'sectionRevs', 'tombstones', 'versions', 'archiveDays'];
// Her kaydında "workspace" alanı olan, değişebilen küçük listeler: alan başına ayrı satır
const PARTITIONED = ['notifications', 'times', 'files'];
// Yalnız eklenen geçmiş: history tablosunda satır
const HISTORY = ['comments', 'activities'];
// Küçük, genel belgeler
const GLOBAL = { workspaces: [], digests: {} };
const ARCHIVE_RECENT_DAYS = 45;
// Bellekteki arşiv kaydı (servisin archiveMemory'si ile aynı alanlar): rapor ve erişim denetimi için
const MEMORY_FIELDS = ['id', 'title', 'status', 'teamId', 'relatedTeamIds', 'assignees', 'project', 'priority', 'dueAt', 'date', 'originalDueAt',
  'completedAt', 'closedAt', 'createdAt', 'archivedAt', 'archivedRev', 'createdBy', 'coordinator', 'watchers'];
const archiveMemory = (t) => Object.fromEntries(MEMORY_FIELDS.map((k) => [k, t[k]]));
const isSummary = (t) => !('description' in t);

export function openStore(file) {
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS documents (name TEXT PRIMARY KEY, json TEXT NOT NULL, updated INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS tasks (ws TEXT NOT NULL, id TEXT NOT NULL, json TEXT NOT NULL, PRIMARY KEY (ws, id));
    CREATE TABLE IF NOT EXISTS archive (ws TEXT NOT NULL, id TEXT NOT NULL, archived_at TEXT NOT NULL, json TEXT NOT NULL, PRIMARY KEY (ws, id));
    CREATE INDEX IF NOT EXISTS archive_time ON archive (ws, archived_at);
    CREATE TABLE IF NOT EXISTS history (kind TEXT NOT NULL, id TEXT NOT NULL, ws TEXT NOT NULL, task TEXT, created INTEGER NOT NULL, json TEXT NOT NULL, PRIMARY KEY (kind, id));
    CREATE INDEX IF NOT EXISTS history_task ON history (ws, task);
    CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, email TEXT NOT NULL, name TEXT, created INTEGER NOT NULL, expires INTEGER NOT NULL, last_seen INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS login_states (state TEXT PRIMARY KEY, nonce TEXT NOT NULL, verifier TEXT NOT NULL, return_to TEXT, created INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS blobs (id TEXT PRIMARY KEY, data BLOB NOT NULL, created INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS audit (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, email TEXT, action TEXT NOT NULL, detail TEXT);
  `);

  if (!db.prepare("SELECT 1 FROM pragma_table_info('sessions') WHERE name = 'last_seen'").get()) {
    db.exec('ALTER TABLE sessions ADD COLUMN last_seen INTEGER NOT NULL DEFAULT 0');
  }

  const data = {};
  for (const name of KEYED) data[name] = {};
  for (const name of [...PARTITIONED, ...HISTORY]) data[name] = [];
  for (const [name, empty] of Object.entries(GLOBAL)) data[name] = structuredClone(empty);
  data.archives = {}; // bellekteki (son 45 gün) arşiv
  const monthOf = (t) => new Date(t.archivedAt || 0).toISOString().slice(0, 7);
  const recentCutoff = () => new Date(Date.now() - ARCHIVE_RECENT_DAYS * 864e5).toISOString();
  // Belge adı -> son yazılan JSON'un özeti (JSON'un kendisini tutmak verinin bir kopyasını daha bellekte taşımaktı)
  const written = new Map();
  const sum = (json) => createHash('sha1').update(json).digest('base64');
  // Diske yazılmış geçmiş kayıtları: yeni kayıtlar dizinin başına eklenir, ilk yazılmış kayıtta durulur
  const saved = new WeakSet();
  let writtenActivities = []; // son yazımlarda eklenen etkinlik türleri (ölçüm için)

  // ---- Okuma (eski düzenler dahil) ----
  let migrate = false; // eski düzenden okundu: hepsi yeni tablolara yazılacak
  const pending = { archives: [] }; // eski düzenden gelen arşiv (eski aylar dahil)
  for (const row of db.prepare('SELECT name, json FROM documents').all()) {
    const [name, rest] = row.name.split(/:(.*)/s);
    if (rest === undefined) {
      if (name in GLOBAL) {
        data[name] = JSON.parse(row.json);
        written.set(row.name, sum(row.json));
      } else if (KEYED.includes(name) || PARTITIONED.includes(name) || HISTORY.includes(name)) {
        // İlk düzen: koleksiyon başına tek belge
        migrate = true;
        const value = JSON.parse(row.json);
        if (KEYED.includes(name)) Object.assign(data[name], value);
        else data[name].push(...value);
      }
      continue;
    }
    const ws = rest.split(':')[0];
    if (name === 'archives') {
      // Ara düzen: arşiv ay başına belge
      migrate = true;
      pending.archives.push(...JSON.parse(row.json).map((t) => [ws, t]));
    } else if (HISTORY.includes(name)) {
      migrate = true;
      data[name].push(...JSON.parse(row.json));
    } else if (KEYED.includes(name)) {
      data[name][ws] = JSON.parse(row.json);
      written.set(row.name, sum(row.json));
    } else if (PARTITIONED.includes(name)) {
      data[name].push(...JSON.parse(row.json));
      written.set(row.name, sum(row.json));
    }
  }
  // Ara düzende işler "states" belgesinin içindeydi
  for (const st of Object.values(data.states)) if (Array.isArray(st.tasks) && st.tasks.length) migrate = true;
  // İşler (satırlar, ekleniş sırasıyla)
  for (const row of db.prepare('SELECT ws, json FROM tasks ORDER BY rowid').all()) {
    const st = (data.states[row.ws] ||= { tasks: [] });
    (st.tasks ||= []).push(JSON.parse(row.json));
  }
  for (const st of Object.values(data.states)) st.tasks ||= [];
  // Arşivin son 45 günü: bellekte yalnız özet (tam kayıt tabloda)
  for (const row of db.prepare('SELECT ws, json FROM archive WHERE archived_at >= ?').all(recentCutoff())) {
    (data.archives[row.ws] ||= []).push(archiveMemory(JSON.parse(row.json)));
  }
  // Geçmiş (yorum, etkinlik) belleğe yüklenmez: iş açıldığında sorgulanır (history.forTask).
  // Bellekteki diziler yalnız henüz yazılmamış yeni kayıtları tutar; her yazımdan sonra boşaltılır.
  if (migrate) for (const name of HISTORY) data[name].sort((a, b) => (b.created || 0) - (a.created || 0));

  // ---- Yazma ----
  const putDoc = db.prepare(
    'INSERT INTO documents (name, json, updated) VALUES (?, ?, ?) ON CONFLICT(name) DO UPDATE SET json = excluded.json, updated = excluded.updated',
  );
  const delDoc = db.prepare('DELETE FROM documents WHERE name = ?');
  const putTask = db.prepare('INSERT INTO tasks (ws, id, json) VALUES (?, ?, ?) ON CONFLICT(ws, id) DO UPDATE SET json = excluded.json');
  const delTask = db.prepare('DELETE FROM tasks WHERE ws = ? AND id = ?');
  const putArchive = db.prepare('INSERT OR REPLACE INTO archive (ws, id, archived_at, json) VALUES (?, ?, ?, ?)');
  const delArchive = db.prepare('DELETE FROM archive WHERE ws = ? AND id = ?');
  const putHistory = db.prepare('INSERT OR IGNORE INTO history (kind, id, ws, task, created, json) VALUES (?, ?, ?, ?, ?, ?)');
  const delSpace = ['tasks', 'archive', 'history'].map((t) => db.prepare(`DELETE FROM ${t} WHERE ws = ?`));

  // "states" belgesi işler olmadan yazılır
  const docValue = (name, value) => (name === 'states' ? { ...value, tasks: undefined } : value);
  function docsFor(ws) {
    const rows = [];
    for (const name of KEYED) if (data[name][ws] !== undefined) rows.push([`${name}:${ws}`, docValue(name, data[name][ws])]);
    for (const name of PARTITIONED) rows.push([`${name}:${ws}`, data[name].filter((x) => x.workspace === ws)]);
    return rows;
  }
  /** Diske yazılmamış geçmiş kayıtları: yeniler dizinin başında (tamamı: taşıma ve toplu yüklemede) */
  function unsavedHistory(full = false) {
    const out = [];
    for (const name of HISTORY) {
      for (const item of data[name]) {
        if (saved.has(item)) {
          if (full) continue;
          break;
        }
        out.push([name, item]);
      }
    }
    return out;
  }

  /**
   * Değişiklikleri yazar.
   * - `ws` verilirse yalnız o alanın küçük belgeleri (ve genel belgeler) karşılaştırılıp yazılır.
   * - `tasks: { upsert: [iş], remove: [kimlik] }` değişen iş satırları; `archive: { add: [iş], remove: [kimlik] }` arşiv satırları.
   * - Yeni geçmiş kayıtları (yorum, etkinlik) her çağrıda eklenir.
   * - `all: true`: tüm alanların işleri ve arşivi baştan yazılır (toplu yükleme, taşıma).
   */
  function persist(ws, { tasks = null, archive = null, all = false } = {}) {
    const spaces = ws ? [ws] : [...new Set([...data.workspaces.map((w) => w.id), ...Object.keys(data.states)])];
    const docs = Object.keys(GLOBAL).map((name) => [name, data[name]]);
    for (const id of spaces) docs.push(...docsFor(id));
    const changed = [];
    for (const [name, value] of docs) {
      const json = JSON.stringify(value);
      const h = sum(json);
      if (h !== written.get(name)) changed.push([name, json, h]);
    }
    const history = unsavedHistory(all);
    // Silinen alanlar (tam yazımda)
    const known = new Set(spaces);
    const staleDocs = all && !ws ? [...written.keys()].filter((n) => n.includes(':') && !known.has(n.split(':')[1])) : [];
    const staleSpaces = all && !ws
      ? db.prepare('SELECT DISTINCT ws FROM tasks UNION SELECT DISTINCT ws FROM archive UNION SELECT DISTINCT ws FROM history').all().map((r) => r.ws).filter((x) => !known.has(x))
      : [];
    if (!changed.length && !history.length && !tasks && !archive && !all) return;
    db.exec('BEGIN');
    try {
      const now = Date.now();
      for (const [name, json] of changed) putDoc.run(name, json, now);
      for (const name of staleDocs) delDoc.run(name);
      for (const x of staleSpaces) for (const st of delSpace) st.run(x);
      if (all) {
        for (const id of spaces) {
          delSpace[0].run(id);
          for (const t of data.states[id]?.tasks || []) putTask.run(id, t.id, JSON.stringify(t));
          // Bellekte özet olanlar zaten tabloda; tam kayıt olanlar (toplu yükleme) yazılır ve özetlenir
          const list = data.archives[id] || [];
          for (const t of list) if (!isSummary(t)) putArchive.run(id, t.id, t.archivedAt || '', JSON.stringify(t));
          if (list.some((t) => !isSummary(t))) data.archives[id] = list.map((t) => (isSummary(t) ? t : archiveMemory(t)));
        }
        if (!ws) {
          for (const [id, t] of pending.archives) putArchive.run(id, t.id, t.archivedAt || '', JSON.stringify(t));
          pending.archives = [];
          for (const name of [...KEYED, ...PARTITIONED, ...HISTORY]) delDoc.run(name);
          for (const n of [...written.keys(), ...db.prepare("SELECT name FROM documents WHERE name LIKE 'archives:%' OR name LIKE 'comments:%' OR name LIKE 'activities:%'").all().map((r) => r.name)]) {
            if (/^(archives|comments|activities):/.test(n)) delDoc.run(n);
          }
        }
      }
      if (tasks) {
        for (const t of tasks.upsert || []) putTask.run(ws, t.id, JSON.stringify(t));
        for (const id of tasks.remove || []) delTask.run(ws, id);
      }
      if (archive) {
        for (const t of archive.add || []) putArchive.run(ws, t.id, t.archivedAt || '', JSON.stringify(t));
        for (const id of archive.remove || []) delArchive.run(ws, id);
      }
      for (const [kind, item] of history) putHistory.run(kind, item.id, item.workspace, item.task || null, item.created || 0, JSON.stringify(item));
      db.exec('COMMIT');
      for (const [name, , h] of changed) written.set(name, h);
      for (const name of staleDocs) written.delete(name);
      for (const [kind, item] of history) {
        saved.add(item);
        if (kind === 'activities') writtenActivities.push(item.kind);
      }
      // Yazılan geçmiş bellekten çıkarılır
      for (const name of HISTORY) if (data[name].length) data[name] = data[name].filter((x) => !saved.has(x));
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }

  /**
   * Silinen alanların (ör. süresi dolan demo alanları) satırlarını ve belgelerini yalnız o alanlar için siler;
   * genel belgeler (alan listesi) yazılır. Bellekteki veriden çıkarmak çağıranın işidir.
   * `persist(undefined, { all: true })` bütün alanların işlerini baştan yazıyordu: alan sayısı arttıkça her
   * temizlik daha pahalı oluyordu (Aralık 2026, girişsiz demo öncesi).
   */
  function dropSpaces(ids) {
    const list = [...new Set(ids)];
    if (!list.length) return;
    db.exec('BEGIN');
    try {
      const now = Date.now();
      for (const id of list) {
        for (const st of delSpace) st.run(id);
        for (const name of [...KEYED, ...PARTITIONED]) delDoc.run(`${name}:${id}`);
      }
      const globals = Object.keys(GLOBAL).map((name) => [name, JSON.stringify(data[name])]);
      for (const [name, json] of globals) putDoc.run(name, json, now);
      db.exec('COMMIT');
      for (const id of list) for (const name of [...KEYED, ...PARTITIONED]) written.delete(`${name}:${id}`);
      for (const [name, json] of globals) written.set(name, sum(json));
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }

  // ---- Eski düzenden taşıma: önce yedek, sonra tek işlemde yaz, sonra say ----
  if (migrate) {
    const backupDir = join(dirname(file), 'backups');
    mkdirSync(backupDir, { recursive: true });
    const copy = join(backupDir, `tasima-oncesi-pusula-${new Date().toISOString().replace(/[:.]/g, '-')}.db`);
    db.exec(`VACUUM INTO '${copy.replaceAll("'", "''")}'`);
    // Arşivin son 45 günü belleğe, gerisi doğrudan tabloya
    const cutoff = recentCutoff();
    // Arşivin hepsi tabloya; son 45 günü özet olarak belleğe (persist özetler)
    for (const [ws, t] of pending.archives) if ((t.archivedAt || '') >= cutoff) (data.archives[ws] ||= []).push(t);
    pending.archives = pending.archives.filter(([, t]) => (t.archivedAt || '') < cutoff);
    const expectTasks = Object.values(data.states).reduce((a, s) => a + (s.tasks?.length || 0), 0);
    const expectArchive = Object.values(data.archives).reduce((a, x) => a + x.length, 0) + pending.archives.length;
    const expectHistory = data.comments.length + data.activities.length;
    persist(undefined, { all: true });
    const count = (t) => db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n;
    const got = { tasks: count('tasks'), archive: count('archive'), history: count('history') };
    if (got.tasks !== expectTasks || got.archive < expectArchive || got.history < new Set([...data.comments, ...data.activities].map((x) => x.id)).size) {
      throw Error(`Veri taşıma doğrulanamadı (iş ${got.tasks}/${expectTasks}, arşiv ${got.archive}/${expectArchive}, geçmiş ${got.history}/${expectHistory}). Yedek: ${copy}`);
    }
  }

  /** Geçmiş erişimi: tablodaki kayıtlar + henüz yazılmamış yeniler */
  const historyQuery = db.prepare('SELECT json FROM history WHERE kind = ? AND ws = ? AND task = ? ORDER BY created DESC');
  const historyPageQuery = db.prepare('SELECT json FROM history WHERE kind = ? AND ws = ? ORDER BY created, id LIMIT ? OFFSET ?');
  const historyHas = db.prepare('SELECT 1 FROM history WHERE kind = ? AND id = ?');
  const history = {
    /** Bir işin yorumları ya da geçmişi, en yeni önce */
    forTask(ws, task, kind) {
      const fresh = data[kind].filter((x) => x.workspace === ws && x.task === task);
      const rows = historyQuery.all(kind, ws, task).map((r) => JSON.parse(r.json));
      return [...fresh, ...rows].sort((a, b) => (b.created || 0) - (a.created || 0));
    },
    /** Alanın bütün yorumları ya da geçmişi, eskiden yeniye, sayfa sayfa (JSON dışa aktarımı) */
    page(ws, kind, offset, limit) {
      if (data[kind].some((x) => x.workspace === ws)) persist(ws);
      return historyPageQuery.all(kind, ws, limit, offset).map((r) => JSON.parse(r.json));
    },
    has(kind, id) {
      return data[kind].some((x) => x.id === id) || !!historyHas.get(kind, id);
    },
    /** Son yazımlarda eklenen etkinlik türlerini verir ve sıfırlar */
    takeActivityKinds() {
      const out = writtenActivities;
      writtenActivities = [];
      return out;
    },
  };

  /** Arşiv erişimi: bellekteki son 45 gün + tablodaki eski kayıtlar */
  const archive = {
    /** Alanın tüm arşivi (tam kayıtlar, tablodan) */
    all(ws) {
      return db.prepare('SELECT json FROM archive WHERE ws = ?').all(ws).map((r) => JSON.parse(r.json));
    },
    /** Arşivdeki bir işin tam kaydı */
    get(ws, id) {
      const row = db.prepare('SELECT json FROM archive WHERE ws = ? AND id = ?').get(ws, id);
      return row ? JSON.parse(row.json) : null;
    },
    /** Eski (bellekte olmayan) bir arşiv işini tablodan çıkarır; bulursa işi döner */
    removeOld(ws, id) {
      const row = db.prepare('SELECT json FROM archive WHERE ws = ? AND id = ?').get(ws, id);
      if (!row) return null;
      delArchive.run(ws, id);
      return JSON.parse(row.json);
    },
  };

  // Ek dosya içerikleri ayrı tabloda, ikili (BLOB) olarak tutulur
  const blobs = {
    put(id, base64) {
      db.prepare('INSERT OR REPLACE INTO blobs (id, data, created) VALUES (?, ?, ?)').run(id, Buffer.from(base64, 'base64'), Date.now());
    },
    get(id) {
      const row = db.prepare('SELECT data FROM blobs WHERE id = ?').get(id);
      return row ? Buffer.from(row.data).toString('base64') : null;
    },
    remove(id) {
      db.prepare('DELETE FROM blobs WHERE id = ?').run(id);
    },
  };

  const token = () => randomBytes(32).toString('base64url');
  // Oturum kimliği veritabanında ve yedeklerde açık tutulmaz; yalnızca SHA-256 özeti saklanır.
  const digest = (id) => createHash('sha256').update(String(id)).digest('base64url');
  const sessions = {
    create(email, name, hours) {
      const id = token();
      const now = Date.now();
      db.prepare('INSERT INTO sessions (id, email, name, created, expires, last_seen) VALUES (?, ?, ?, ?, ?, ?)').run(digest(id), email, name || '', now, now + hours * 3600e3, now);
      return id;
    },
    /** Süresi dolmamış ve `idleMinutes` boyunca hareketsiz kalmamış oturum; kullanım anını günceller */
    get(id, idleMinutes = 0) {
      if (!id) return null;
      const key = digest(id);
      const row = db.prepare('SELECT email, name, expires, last_seen FROM sessions WHERE id = ?').get(key);
      const now = Date.now();
      if (!row || row.expires <= now || (idleMinutes && row.last_seen < now - idleMinutes * 60e3)) {
        if (row) db.prepare('DELETE FROM sessions WHERE id = ?').run(key);
        return null;
      }
      if (now - row.last_seen > 60e3) db.prepare('UPDATE sessions SET last_seen = ? WHERE id = ?').run(now, key);
      return { email: row.email, name: row.name };
    },
    delete(id) {
      db.prepare('DELETE FROM sessions WHERE id = ?').run(digest(id));
    },
    deleteForEmail(email) {
      db.prepare('DELETE FROM sessions WHERE email = ?').run(email);
    },
    purge() {
      db.prepare('DELETE FROM sessions WHERE expires <= ?').run(Date.now());
      db.prepare('DELETE FROM login_states WHERE created <= ?').run(Date.now() - 10 * 60e3);
    },
  };
  const loginStates = {
    save(state, nonce, verifier, returnTo) {
      db.prepare('DELETE FROM login_states WHERE created <= ?').run(Date.now() - 10 * 60e3);
      db.prepare('INSERT INTO login_states (state, nonce, verifier, return_to, created) VALUES (?, ?, ?, ?, ?)').run(state, nonce, verifier, returnTo, Date.now());
    },
    /** Tek kullanımlık: okunan durum silinir; 10 dakikadan eskisi geçersizdir */
    take(state) {
      if (!state) return null;
      const row = db.prepare('SELECT nonce, verifier, return_to, created FROM login_states WHERE state = ?').get(state);
      db.prepare('DELETE FROM login_states WHERE state = ?').run(state);
      return row && row.created > Date.now() - 10 * 60e3 ? row : null;
    },
  };

  function audit(email, action, detail = '') {
    db.prepare('INSERT INTO audit (at, email, action, detail) VALUES (?, ?, ?, ?)').run(Date.now(), email || '', action, String(detail).slice(0, 500));
  }

  /**
   * Bir alanın yetki geçmişi (yalnız alan yöneticisi okur): üye ve rol değişiklikleri, kural değişiklikleri, silinen
   * kayıtlar (başlığıyla),
   * PUSULA_ADMINS düşürmeleri ve alanın üyelerinin giriş ya da reddedilen giriş kayıtları. En yeni önce, 50'şer.
   * Kayıt yalnız eklenir; arayüzden silinemez ya da değiştirilemez.
   */
  function permissionLog(wsId, emails, offset = 0) {
    const ws = String(wsId).replace(/[%_\\]/g, '\\$&') + ' · %';
    const list = [...new Set(emails)].slice(0, 5000);
    const marks = list.map(() => '?').join(',') || "''";
    const rows = db
      .prepare(
        `SELECT at, email, action, detail FROM audit
         WHERE (action IN ('member','policy','archive_days','owner_removed','delete') AND detail LIKE ? ESCAPE '\\')
            OR (action IN ('login','login_denied') AND email IN (${marks}))
         ORDER BY id DESC LIMIT 51 OFFSET ?`,
      )
      .all(ws, ...list, Math.max(0, Number(offset) || 0));
    return { items: rows.slice(0, 50).map((r) => ({ ...r, detail: r.detail.startsWith(wsId + ' · ') ? r.detail.slice(String(wsId).length + 3) : r.detail })), more: rows.length > 50 };
  }

  /** Tutarlı anlık yedek (VACUUM INTO); en yeni `keep` yedek kalır */
  function backup(dir, keep = 14) {
    mkdirSync(dir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const target = join(dir, `pusula-${stamp}.db`);
    db.exec(`VACUUM INTO '${target.replace(/'/g, "''")}'`);
    const files = readdirSync(dir).filter((f) => /^pusula-.*\.db$/.test(f)).sort();
    for (const old of files.slice(0, Math.max(0, files.length - keep))) rmSync(join(dir, old));
    return target;
  }

  return { load: () => data, persist, dropSpaces, monthOf, archive, history, blobs, sessions, loginStates, audit, permissionLog, backup, close: () => db.close(), db };
}
