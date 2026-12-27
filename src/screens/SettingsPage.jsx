// Ayarlar: tercihler, e-posta, bildirim kuralları, termin kuralları. App.jsx'ten ayrıldı; değerleri AppContext üzerinden alır.
import { saatDilimi } from '../shared/saat-dilimi.js';
import {
  ArchiveIcon,
  BellIcon,
  CalendarDaysIcon,
  CompassIcon,
  DownloadIcon,
  MailIcon,
  ShieldCheckIcon,
  PlusIcon,
  SlidersHorizontalIcon,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { useApp } from '../AppContext.js';
import { apiFetch } from '../lib/net.js';
import { ROLE_LABELS } from '../lib/labels.js';
import { FeedbackButton } from '../components/FeedbackButton.jsx';

export function SettingsPage() {
  const {
    archiveDays,
    navigate,
    saveArchiveDays,
    busy,
    currentMember,
    demo,
    exportRecords,
    guestInfo,
    mailConfigured,
    notifyPolicy,
    openModal,
    postAction,
    refresh,
    role,
    savePolicy,
    savePreference,
    setBusy,
    setError,
    setToast,
    workspace,
    workspaceId,
  } = useApp();
  return (
    <>
      <div className="page-heading">
        <div>
          <span className="eyebrow">ÇALIŞMA ALANI</span>
          <h1>Sana göre çalışsın.</h1>
          <p>Bildirimleri ve çalışma tercihlerini buradan yönet.</p>
        </div>
      </div>
      <div className="settings-grid">
        {!demo && (
          <section className="settings-card">
            <h2>{'Geri bildirim'}</h2>
            <p>Neyi beğendin, ne eksik, nerede takıldın? Görüşün Pusula'yı geliştirirken doğrudan kullanılır.</p>
            <FeedbackButton className="button" label=" Geri bildirim gönder" screen="settings" guest={!!guestInfo} />
          </section>
        )}
        <section className="settings-card">
          <h2>
            <CalendarDaysIcon size={19} />
            {' Termin kuralları'}
          </h2>
          <p>
            {'Termin '}
            {workspace.workRules.dueRequired ? 'zorunlu' : 'isteğe bağlı'}
            {'. '}
            {workspace.workRules.maxDurationDays
              ? 'Başlangıçtan en fazla ' + workspace.workRules.maxDurationDays + ' takvim günü.'
              : 'Azami süre sınırı yok.'}
          </p>
          {role === 'owner' && (
            <button className="button" onClick={() => openModal('workRules')}>
              Kuralları düzenle
            </button>
          )}
          <small>
            İşleri alan yöneticisi ve ekip üyeleri oluşturabilir, herkese veya seçili kişilere atayabilir.
          </small>
        </section>
        <section className="settings-card">
          <h2>
            <BellIcon size={19} />
            {' Bana gelen e-postalar'}
          </h2>
          <p>Uygulama içi bildirimlerin her zaman saklanır.</p>
          {/* Gönderim hizmeti bağlı değilken anahtarlar işe yaramıyordu (M48) */}
          {!mailConfigured && <p className="muted mail-off-note">E-posta bağlantısı kurulunca açılır.</p>}
          <label className="switch-row">
            <span>
              İş güncellemelerini e-postayla al
              <small>Atama, yorum ve durum değişiklikleri.</small>
            </span>
            <input
              type="checkbox"
              checked={!!currentMember?.mail_enabled}
              disabled={busy || !mailConfigured}
              onChange={(event) => savePreference('mailEnabled', event.target.checked)}
            />
          </label>
          <label className="switch-row">
            <span>
              Kendi işlemlerimin e-postasını da al
              <small>Kapalıysa yalnızca başkalarının güncellemeleri.</small>
            </span>
            <input
              type="checkbox"
              checked={!!currentMember?.notify_self}
              disabled={busy || !mailConfigured}
              onChange={(event) => savePreference('notifySelf', event.target.checked)}
            />
          </label>
          <label className="switch-row">
            <span>
              Sabah özeti
              <small>
                Hafta içi her sabah 08:00'de geciken, bugün ve bu hafta termini olan işlerin tek e-postada.
              </small>
            </span>
            <input
              type="checkbox"
              checked={!!currentMember?.mail_enabled && currentMember?.digest_enabled !== 0}
              disabled={busy || !mailConfigured || !currentMember?.mail_enabled}
              onChange={(event) => savePreference('digest', event.target.checked)}
            />
          </label>
        </section>
        <section className="settings-card">
          <h2>
            <MailIcon size={19} />
            {' E-posta bağlantısı'}
          </h2>
          <span className={'connection-status ' + (mailConfigured ? 'ready' : '')}>
            {mailConfigured ? 'Bağlantı yapılandırıldı' : 'Bağlantı henüz kurulmadı'}
          </span>
          <p>
            {mailConfigured
              ? 'Gönderim durumunu Bildirimler ekranından izleyebilirsin. Sağlayıcı kabulü teslim teyidi değildir.'
              : 'Şu anda uygulama içi bildirimler çalışıyor. Gerçek e-posta gönderimi için gönderim servisi bağlanmalı.'}
          </p>
          {role === 'owner' && mailConfigured && (
            <button
              className="button"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  await postAction({
                    action: 'flush',
                    id: workspaceId,
                  });
                  await refresh();
                  setToast('Bekleyen gönderimler işlendi');
                } catch (err) {
                  setError(err.message);
                } finally {
                  setBusy(false);
                }
              }}
            >
              Bekleyen e-postaları gönder
            </button>
          )}
        </section>
        <section className="settings-card">
          <h2>
            <SlidersHorizontalIcon size={19} />
            {' Ekibin bildirim kuralları'}
          </h2>
          <p>Sorumlular, işi açan kişi, takipçiler ve önceki yorumcular bilgilendirilir.</p>
          {[
            ['assigned', 'Yeni iş atandığında'],
            ['status', 'İşin durumu değiştiğinde'],
            ['comment', 'Yorum yazıldığında'],
            ['completed', 'İş tamamlandığında'],
            ['managers', 'Yöneticiler de bilgilendirilsin'],
          ].map(([e, t]) => (
            <label className="switch-row" key={e}>
              <span>{t}</span>
              <input
                type="checkbox"
                disabled={role !== 'owner' || busy}
                checked={notifyPolicy[e]}
                onChange={(event) => savePolicy(e, event.target.checked)}
              />
            </label>
          ))}
          <small className="muted">Bu kurallar sonraki gelişmelere uygulanır.</small>
        </section>
        <section className="settings-card">
          <h2>
            <ArchiveIcon size={19} />
            {' Arşiv'}
          </h2>
          <p>
            Kapanan işler bu süre sonunda panodan arşive taşınır. Silinmez: raporlarda sayılır, Arşiv ekranında aranır ve
            gerekirse yeniden açılır.
          </p>
          <label className="switch-row">
            <span>Kapanan işleri arşive taşı</span>
            <select
              aria-label="Arşiv süresi"
              disabled={role !== 'owner' || busy}
              value={archiveDays}
              onChange={(event) => saveArchiveDays(Number(event.target.value))}
            >
              <option value={7}>7 gün sonra</option>
              <option value={30}>30 gün sonra</option>
              <option value={90}>90 gün sonra</option>
            </select>
          </label>
          <small className="muted">
            Çok kalabalık ekiplerde panoyu hızlı tutmak için en eski kapanmış işler bu süreden önce de arşive alınabilir.
          </small>
          <button className="button" onClick={() => navigate('archive')}>
            Arşivi aç
          </button>
        </section>
        {role === 'owner' && <PermissionLog demo={demo} workspaceId={workspaceId} />}
        <section className="settings-card">
          <h2>
            <DownloadIcon size={19} />
            {' Verilerin'}
          </h2>
          <p>
            Görebildiğin işleri (arşiv dahil), proje kayıtlarını, üyeleri, yorumları ve iş geçmişini JSON dosyası olarak indir.
          </p>
          <button className="button" disabled={busy} onClick={exportRecords}>
            <DownloadIcon size={16} />
            {' Kayıtları indir (JSON)'}
          </button>
          <hr />
          <h2>
            <CompassIcon size={19} />
            {' Çalışma alanları'}
          </h2>
          <p>
            Şirket içindeki ekipleri Ekip ekranından tanımla. Ayrı çalışma alanları birbirinden bağımsızdır;
            kişisel pano yalnızca seçili alandaki ekipleri birleştirir.
          </p>
          <button className="button" onClick={() => openModal('workspace')}>
            <PlusIcon size={16} />
            {' Yeni çalışma alanı'}
          </button>
        </section>
      </div>
    </>
  );
}

const NEW_MEMBER = 'yeni üye';
const DELETED_KINDS = { task: 'İş', project: 'Proje', decision: 'Karar', blocker: 'Engel', template: 'Şablon' };
const LOG_LABELS = {
  member: 'Üyelik değişti',
  policy: 'Bildirim kuralları değişti',
  archive_days: 'Arşiv süresi değişti',
  owner_removed: 'Yöneticilikten çıkarıldı (kurulum ayarı)',
  delete: 'Kayıt silindi',
  login: 'Giriş yaptı',
  login_denied: 'Girişi reddedildi',
};

/** "ece@… · editor → viewer (pasif)" ayrıntısını rol adlarıyla okunur yazar */
function logDetail(row) {
  if (row.action === 'archive_days') return row.detail ? `${row.detail} gün` : '';
  if (row.action === 'delete') {
    const [kind, ...title] = row.detail.split(' · ');
    return `${DELETED_KINDS[kind] || kind}: ${title.join(' · ')}`;
  }
  if (row.action !== 'member') return row.action === 'login_denied' ? row.detail : '';
  const [target, change = ''] = row.detail.split(' · ');
  const role = (part) => part.replace(/owner|editor|viewer/, (r) => ROLE_LABELS[r]).replace('yeni', NEW_MEMBER);
  return `${target}: ${change.split(' → ').map(role).join(' → ')}`;
}

/**
 * Yetki geçmişi (yalnız alan yöneticisi): kim kime hangi rolü verdi, kimi pasif yaptı, kim girdi ya da giremedi.
 * Kayıt sunucuda yalnız eklenir; buradan silinemez. Tarayıcı demosunda sunucu olmadığı için gösterilmez.
 */
function PermissionLog({ demo, workspaceId }) {
  const [rows, setRows] = useState(null);
  const [more, setMore] = useState(false);
  const [failed, setFailed] = useState(false);
  async function load(offset = 0) {
    try {
      const { res, body } = await apiFetch(`/api/workspace?id=${encodeURIComponent(workspaceId)}&audit=1&offset=${offset}`);
      if (!res.ok || !body.audit) throw Error(body.error || '');
      setRows((prev) => (offset ? [...(prev || []), ...body.audit.items] : body.audit.items));
      setMore(body.audit.more);
    } catch {
      setFailed(true);
    }
  }
  useEffect(() => {
    if (demo || !workspaceId) return;
    let live = true;
    setRows(null);
    setFailed(false);
    apiFetch(`/api/workspace?id=${encodeURIComponent(workspaceId)}&audit=1`)
      .then(({ res, body }) => {
        if (!live) return;
        if (!res.ok || !body.audit) throw Error();
        setRows(body.audit.items);
        setMore(body.audit.more);
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [demo, workspaceId]);
  return (
    <section className="settings-card permission-log">
      <h2>
        <ShieldCheckIcon size={19} />
        {' Yetki geçmişi'}
      </h2>
      <p>Kim kime hangi rolü verdi, kimi pasif yaptı, hangi kaydı sildi, kim girdi ya da giremedi. Bu kayıt silinemez; yalnız sen görürsün.</p>
      {demo ? (
        <small className="muted">Yetki geçmişi sunucu kurulumunda tutulur; tarayıcı demosunda yoktur.</small>
      ) : failed ? (
        <small className="muted">Yetki geçmişi şu an alınamadı. Sayfayı yenileyip yeniden dene.</small>
      ) : rows === null ? (
        <small className="muted">Yükleniyor…</small>
      ) : !rows.length ? (
        <small className="muted">Henüz kayıt yok.</small>
      ) : (
        <ul className="log-list">
          {rows.map((row, i) => (
            <li key={row.at + '-' + i}>
              <time dateTime={new Date(row.at).toISOString()}>
                {new Date(row.at).toLocaleString('tr-TR', { dateStyle: 'short', timeStyle: 'short', timeZone: saatDilimi() })}
              </time>
              <span>
                <strong>{LOG_LABELS[row.action] || row.action}</strong>
                {logDetail(row) && <small>{logDetail(row)}</small>}
                <small>{row.email === 'system' ? 'Kurulum ayarı' : row.email}</small>
              </span>
            </li>
          ))}
        </ul>
      )}
      {more && (
        <button className="button" onClick={() => load(rows.length)}>
          Daha eski kayıtlar
        </button>
      )}
    </section>
  );
}
