// SQLite veri deposu (Node'un yerleşik node:sqlite modülü; ek paket gerekmez).
// Veri çalışma alanı başına ayrı belgeler olarak tutulur ("states:<alan>", "activities:<alan>" ...).
// Bir alanda yapılan kayıt yalnızca o alanın belgelerini yazar; diğer alanların verisi yeniden yazılmaz.
// (Yük testi, Aralık 2026: tek belge düzeninde 1000 kişilik veride her kayıt ~2 sn sürüyor ve sunucuyu durduruyordu.)
import { DatabaseSync } from 'node:sqlite';
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';

// Alan kimliğine göre anahtarlı nesneler: her alan ayrı satır
const KEYED = ['members', 'states', 'revisions', 'policies', 'taskRevs', 'sectionRevs', 'tombstones', 'versions', 'archiveDays'];
// Her kaydında "workspace" alanı olan diziler: alan başına ayrı satır
const PARTITIONED = ['notifications', 'times', 'files'];
// Yalnız eklenen (değiştirilmeyen) geçmiş kayıtları: alan ve ay başına satır; kayıtta yalnız bu ay yazılır
const MONTHLY = ['comments', 'activities'];
// Küçük, genel belgeler
const GLOBAL = { workspaces: [], digests: {} };

export function openStore(file) {
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS documents (name TEXT PRIMARY KEY, json TEXT NOT NULL, updated INTEGER NOT NULL);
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
  for (const name of [...PARTITIONED, ...MONTHLY]) data[name] = [];
  const createdMonth = (x) => new Date(x.created || 0).toISOString().slice(0, 7);
  for (const [name, empty] of Object.entries(GLOBAL)) data[name] = structuredClone(empty);
  // Arşiv: alan ve ay başına ayrı satır ("archives:<alan>:<yıl-ay>"); yalnızca değişen ay yazılır.
  // Bellekte yalnız son iki ayın arşivi tutulur (rapor özeti son 31 günü kullanır); eski aylar gerektiğinde
  // (arşiv ekranı, yeniden açma) veritabanından okunur. Arşiv zamanla en büyük veri olur.
  data.archives = {};
  const recentMonth = () => new Date(Date.now() - 45 * 864e5).toISOString().slice(0, 7);
  const oldArchive = new Map(); // alan -> diskteki eski ay adları
  const monthOf = (t) => new Date(t.archivedAt || 0).toISOString().slice(0, 7);
  // Satır adı -> son yazılan JSON'un özeti. (JSON'un kendisini tutmak, verinin bir kopyasını daha bellekte
  // taşımak demekti: 1000 kişi/3 ay veride ~600 MB.)
  const written = new Map();
  const sum = (json) => createHash('sha1').update(json).digest('base64');
  let legacy = false;
  for (const row of db.prepare('SELECT name, json FROM documents').all()) {
    const [name, ws] = row.name.split(/:(.*)/s);
    const isOld = name === 'archives' && ws?.includes(':') && ws.split(':')[1] < recentMonth();
    const value = isOld ? null : JSON.parse(row.json);
    if (name === 'archives' && ws !== undefined) {
      const [space, month] = ws.split(':');
      if (month < recentMonth()) {
        if (!oldArchive.has(space)) oldArchive.set(space, new Set());
        oldArchive.get(space).add(month);
        written.set(row.name, sum(row.json));
        continue;
      }
      (data.archives[space] ||= []).push(...value);
    } else if (MONTHLY.includes(name) && ws !== undefined) {
      data[name].push(...value);
    } else if (ws !== undefined) {
      if (KEYED.includes(name)) data[name][ws] = value;
      else if (PARTITIONED.includes(name)) data[name].push(...value);
    } else if (name in GLOBAL) {
      data[name] = value;
    } else if (KEYED.includes(name) || PARTITIONED.includes(name) || MONTHLY.includes(name)) {
      // Eski düzen (koleksiyon başına tek belge): okunur, ilk yazımda alan başına bölünür
      legacy = true;
      if (KEYED.includes(name)) Object.assign(data[name], value);
      else data[name].push(...value);
      continue;
    } else continue;
    written.set(row.name, sum(row.json));
  }

  const upsert = db.prepare(
    'INSERT INTO documents (name, json, updated) VALUES (?, ?, ?) ON CONFLICT(name) DO UPDATE SET json = excluded.json, updated = excluded.updated',
  );
  const remove = db.prepare('DELETE FROM documents WHERE name = ?');

  function rowsFor(ws, archiveMonths) {
    const rows = [];
    const archive = data.archives[ws] || [];
    const months = archiveMonths ? [...archiveMonths] : [...new Set(archive.map(monthOf))];
    for (const m of months) rows.push([`archives:${ws}:${m}`, archive.filter((t) => monthOf(t) === m)]);
    for (const name of KEYED) if (data[name][ws] !== undefined) rows.push([`${name}:${ws}`, data[name][ws]]);
    for (const name of PARTITIONED) rows.push([`${name}:${ws}`, data[name].filter((x) => x.workspace === ws)]);
    for (const name of MONTHLY) {
      const mine = data[name].filter((x) => x.workspace === ws);
      // Alan kaydında yalnız bu ay değişir; tam yazımda tüm aylar
      const only = archiveMonths ? new Date().toISOString().slice(0, 7) : null;
      const groups = new Map();
      for (const x of mine) {
        const m = createdMonth(x);
        if (only && m !== only) continue;
        if (!groups.has(m)) groups.set(m, []);
        groups.get(m).push(x);
      }
      if (only && !groups.has(only)) groups.set(only, []);
      for (const [m, list] of groups) rows.push([`${name}:${ws}:${m}`, list]);
    }
    return rows;
  }

  /**
   * Değişiklikleri yazar. `ws` verilirse yalnızca o alanın belgeleri (ve küçük genel belgeler) yazılır.
   * Arşivden yalnızca `archiveMonths` ile bildirilen aylar, geçmişten (yorum/etkinlik) yalnızca bu ay yazılır;
   * `all: true` (taşıma, kapanış) hepsini karşılaştırıp yazar. Arşiv ve geçmiş büyük olabilir: her kayıtta
   * baştan yazılırsa (yük testi) girişler bile saniyeler sürüyordu.
   */
  function persist(ws, { archiveMonths = [], all = false } = {}) {
    const rows = Object.keys(GLOBAL).map((name) => [name, data[name]]);
    const spaces = ws ? [ws] : [...new Set([...data.workspaces.map((w) => w.id), ...Object.keys(data.states)])];
    for (const id of spaces) rows.push(...rowsFor(id, all ? null : archiveMonths));
    const changed = [];
    for (const [name, value] of rows) {
      const json = JSON.stringify(value);
      const h = sum(json);
      if (h !== written.get(name)) changed.push([name, json, h]);
    }
    // Silinen alanların satırları (tam yazımda)
    const stale = ws || !all ? [] : [...written.keys()].filter((name) => name.includes(':') && !spaces.includes(name.split(':')[1]));
    if (!changed.length && !stale.length && !(legacy && all)) return;
    db.exec('BEGIN');
    try {
      const now = Date.now();
      for (const [name, json] of changed) upsert.run(name, json, now);
      for (const name of stale) remove.run(name);
      if (legacy && all && !ws) for (const name of [...KEYED, ...PARTITIONED, ...MONTHLY]) remove.run(name);
      db.exec('COMMIT');
      for (const [name, , h] of changed) written.set(name, h);
      for (const name of stale) written.delete(name);
      if (!ws && all) legacy = false;
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }
  if (legacy) persist(undefined, { all: true });

  /** Arşiv erişimi: bellekteki son aylar + diskteki eski aylar */
  const readRow = db.prepare('SELECT json FROM documents WHERE name = ?');
  const archive = {
    /** Alanın tüm arşivi (eski aylar diskten okunur) */
    all(ws) {
      const old = [...(oldArchive.get(ws) || [])].flatMap((m) => JSON.parse(readRow.get(`archives:${ws}:${m}`)?.json || '[]'));
      return [...old, ...(data.archives[ws] || [])];
    },
    /** Eski aylardaki bir işi diskten çıkarır; bulursa işi döner */
    removeOld(ws, id) {
      for (const m of oldArchive.get(ws) || []) {
        const name = `archives:${ws}:${m}`;
        const list = JSON.parse(readRow.get(name)?.json || '[]');
        const found = list.find((t) => t.id === id);
        if (!found) continue;
        const json = JSON.stringify(list.filter((t) => t.id !== id));
        upsert.run(name, json, Date.now());
        written.set(name, sum(json));
        return found;
      }
      return null;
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

  return { load: () => data, persist, monthOf, archive, blobs, sessions, loginStates, audit, backup, close: () => db.close(), db };
}
