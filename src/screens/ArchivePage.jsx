// Arşiv: süresi dolan kapanmış işler. Panoda yer kaplamaz ama silinmez; aranır, ayrıntısı açılır, yeniden açılabilir.
// Neden var: alan başına aktif iş sınırı (2000) ve her yenilemede tüm işlerin gönderilmesi büyük ekiplerde
// sistemi bir haftada kilitliyordu (yük testi, Aralık 2026).
import { useEffect, useState } from 'react';
import { ArchiveIcon, ChevronDownIcon, RotateCcwIcon, SearchIcon } from 'lucide-react';
import { useApp } from '../AppContext.js';
import { formatDateTime } from '../lib/format.js';
import { TASK_STATUS_LABELS } from '../lib/labels.js';

export function ArchivePage() {
  const { canWrite, fetchWorkspace, memberName, navigate, postAction, refresh, setError, setToast, workspaceId, archiveDays } = useApp();
  const [query, setQuery] = useState('');
  const [items, setItems] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState('');
  const [detail, setDetail] = useState(null);

  async function load(offset = 0, q = query) {
    setLoading(true);
    try {
      const r = await fetchWorkspace(workspaceId, '', '', { archive: { q, offset } });
      setItems((prev) => (offset ? [...prev, ...r.archive.items] : r.archive.items));
      setTotal(r.archive.total);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    const t = setTimeout(() => load(0, query), query ? 300 : 0);
    return () => clearTimeout(t);
  }, [query, workspaceId]);

  async function toggle(id) {
    if (open === id) return setOpen('');
    setOpen(id);
    setDetail(null);
    try {
      setDetail(await fetchWorkspace(workspaceId, '', '', { archived: id }));
    } catch (err) {
      setError(err.message);
    }
  }
  async function restore(id) {
    try {
      await postAction({ action: 'restore', id: workspaceId, task: id });
      setItems((prev) => prev.filter((t) => t.id !== id));
      setTotal((n) => n - 1);
      setOpen('');
      await refresh();
      setToast('İş yeniden açıldı ve panoya döndü');
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <>
      <div className="page-heading">
        <div>
          <span className="eyebrow">ARŞİV</span>
          <h1>Kapanmış işler.</h1>
          <p>
            {`Kapanan işler ${archiveDays} gün sonra (çok kalabalık ekiplerde daha erken) panoyu yavaşlatmasın diye buraya taşınır. Silinmez; raporlarda sayılır, aranır ve gerekirse yeniden açılır.`}
          </p>
        </div>
        <div className="dashboard-heading-actions">
          <button className="button" onClick={() => navigate('tasks')}>
            İş listesine dön
          </button>
        </div>
      </div>
      <div className="archive-search">
        <SearchIcon size={16} />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Başlık ya da açıklamada ara"
          aria-label="Arşivde ara"
        />
        <span className="muted">{loading ? 'Yükleniyor…' : total + ' iş'}</span>
      </div>
      {!loading && !items.length && (
        <div className="empty-state">
          <ArchiveIcon size={22} />
          <p>{query ? 'Aramana uyan arşiv kaydı yok.' : 'Henüz arşive taşınmış iş yok.'}</p>
        </div>
      )}
      <ul className="archive-list">
        {items.map((t) => (
          <li key={t.id} className={open === t.id ? 'open' : ''}>
            <button className="archive-row" onClick={() => toggle(t.id)} aria-expanded={open === t.id}>
              <strong>{t.title}</strong>
              <span className={'status-pill ' + t.status}>{TASK_STATUS_LABELS[t.status] || t.status}</span>
              <span className="muted">{(t.assignees || []).map(memberName).join(', ') || 'Sorumlu yok'}</span>
              <span className="muted">Kapandı: {formatDateTime(t.closedAt || t.completedAt)}</span>
              <ChevronDownIcon size={15} />
            </button>
            {open === t.id && (
              <div className="archive-detail">
                {!detail ? (
                  <p className="muted">Yükleniyor…</p>
                ) : (
                  <>
                    {detail.archivedTask.description && <p>{detail.archivedTask.description}</p>}
                    {!!detail.archivedTask.checklist?.length && (
                      <ul className="archive-checklist">
                        {detail.archivedTask.checklist.map((c) => (
                          <li key={c.id}>{(c.done ? '✓ ' : '○ ') + c.text}</li>
                        ))}
                      </ul>
                    )}
                    <h3>{`Yorumlar (${detail.comments.length})`}</h3>
                    {detail.comments.slice(0, 20).map((c) => (
                      <p key={c.id} className="archive-comment">
                        <strong>{memberName(c.author)}</strong> · {formatDateTime(c.created)}
                        <br />
                        {c.body}
                      </p>
                    ))}
                    <h3>{`Geçmiş (${detail.activities.length})`}</h3>
                    <small className="muted">
                      Açıldı: {formatDateTime(detail.archivedTask.createdAt)} · Arşive taşındı:{' '}
                      {formatDateTime(detail.archivedTask.archivedAt)}
                    </small>
                    {canWrite && (
                      <div>
                        <button className="button" onClick={() => restore(t.id)}>
                          <RotateCcwIcon size={15} />
                          {' Yeniden aç'}
                        </button>
                      </div>
                    )}
                  </>
                )}
              </div>
            )}
          </li>
        ))}
      </ul>
      {items.length < total && (
        <button className="button" disabled={loading} onClick={() => load(items.length)}>
          Daha fazla göster
        </button>
      )}
    </>
  );
}
