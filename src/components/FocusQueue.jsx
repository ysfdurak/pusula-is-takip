import { useState } from 'react';
import { ArrowUpRightIcon, CalendarDaysIcon, CheckIcon, FlagIcon, UserRoundIcon } from 'lucide-react';
import { isTaskLate, lateText, shortDate } from '../shared/dateText.js';
import { nextOpenTask } from '../lib/taskViews.js';
import { taskObstacles } from '../shared/taskRules.js';
import { WAITING_REASON_LABELS, taskTeamIds, teamName } from '../shared/workspaceModel.js';

const FOCUS_LIMIT = 10;

export function FocusQueue({
  tasks,
  state,
  user,
  writable,
  busy,
  name,
  onOpen,
  onClaim,
  onStatus,
  canStatus,
  onWait,
  mode,
  pool = [],
  now = Date.now(),
}) {
  // Uzun listede sayfa binlerce piksel uzuyordu (M52): ilk 10 iş, gerisi isteğe bağlı
  const [showAll, setShowAll] = useState(false);
  // İşi olan kişi boş "Bugün" ekranında "işim yok" sanmasın: sıradaki iş söylenir (PUS-04)
  const next = mode === 'today' && !tasks.length ? nextOpenTask(pool) : null;
  const obstaclesOf = (task) => (['done', 'cancelled'].includes(task.status) ? [] : taskObstacles(task, state));
  return (
    <section className="focus-queue">
      <header>
        <h2>
          {mode === 'pool'
            ? 'Ekip havuzu'
            : mode === 'shared'
              ? 'Ekipler arası işler'
              : mode === 'following'
                ? 'Takip ettiğim işler'
                : 'Bugün öncelik vereceklerim'}
        </h2>
        <span>
          {tasks.length}
          {' iş'}
        </span>
      </header>
      {mode === 'pool' && (
        <p>
          Sorumlusu olmayan açık ekip işleri. Üzerine almak statüyü değiştirmez; başlangıcı sen belirlersin.
        </p>
      )}
      {!tasks.length && (
        <div className="empty-state light">
          <CheckIcon size={26} />
          <h3>{next ? 'Bugün için iş yok.' : 'Bu görünümde iş yok.'}</h3>
          {next ? (
            <>
              <p>
                {'Sıradaki: '}
                <button className="text-button" onClick={() => onOpen(next.task.id)}>
                  {next.task.title}
                </button>
                {' · '}
                {next.task.dueAt || next.task.date ? shortDate(next.task.dueAt || next.task.date, { now }) : 'Termin yok'}
              </p>
              {next.count > 1 && <p>{`Toplam ${next.count} açık iş var; hepsi statü panosunda.`}</p>}
            </>
          ) : (
            <p>Diğer açık işlere statü panosundan ulaşabilirsin.</p>
          )}
        </div>
      )}
      <div className="focus-queue-list">
        {(showAll ? tasks : tasks.slice(0, FOCUS_LIMIT)).map((task) => (
          <article key={task.id}>
            <div className="focus-queue-main">
              <small>
                {taskTeamIds(task)
                  .map((e) => teamName(e, state))
                  .join(' + ') || 'Kişisel işler'}
                {task.relatedTeamIds.length > 0 ? ' · Ortak kayıt' : ''}
              </small>
              <button className="focus-task-title" onClick={() => onOpen(task.id)}>
                {task.title}
                <ArrowUpRightIcon size={14} />
              </button>
              <span>
                {task.assignees.map(name).join(', ') || 'Sahiplenilmeyi bekliyor'}
                {task.coordinator ? ' · Koordinatör: ' + name(task.coordinator) : ''}
              </span>
              {task.waitingReason && (
                <button className="waiting-chip" onClick={() => (writable ? onWait(task) : onOpen(task.id))}>
                  <FlagIcon size={12} />
                  {WAITING_REASON_LABELS[task.waitingReason]}
                  {task.waitingNote ? ' · ' + task.waitingNote : ''}
                </button>
              )}
              {obstaclesOf(task).length > 0 && (
                <button className="card-blocker" title={obstaclesOf(task).join(' · ')} onClick={() => onOpen(task.id)}>
                  <span>!</span> {obstaclesOf(task).length}
                  {' engel / ön koşul'}
                  <small>{obstaclesOf(task)[0]}</small>
                </button>
              )}
            </div>
            <div className="focus-queue-end">
              {writable && !task.waitingReason && !['done', 'cancelled'].includes(task.status) && (
                <button
                  className="text-button"
                  disabled={busy}
                  aria-label={`${task.title}: engel / bekleme bildir`}
                  onClick={() => onWait(task)}
                >
                  Engel / bekleme bildir
                </button>
              )}
              <span className={'focus-date' + (isTaskLate(task, now) ? ' late' : '')}>
                <CalendarDaysIcon size={13} />
                {task.dueAt || task.date ? shortDate(task.dueAt || task.date, { now }) : 'Termin yok'}
                {isTaskLate(task, now) && lateText(task, now)}
              </span>
              {writable &&
                !['done', 'cancelled'].includes(task.status) &&
                (mode === 'pool' ? (
                  <button
                    className="button primary small-button"
                    disabled={busy}
                    aria-label={`${task.title}: üzerime al`}
                    onClick={() => onClaim(task)}
                  >
                    <UserRoundIcon size={14} />
                    {' Üzerime al'}
                  </button>
                ) : (
                  <button
                    className="button small-button"
                    disabled={busy || (canStatus && !canStatus(task))}
                    aria-label={task.status === 'todo' ? `${task.title}: başlat` : `${task.title}: tamamla`}
                    onClick={() => onStatus(task, task.status === 'todo' ? 'doing' : 'done')}
                  >
                    {task.status === 'todo' ? 'Başlat' : 'Tamamla'}
                  </button>
                ))}
            </div>
          </article>
        ))}
      </div>
      {tasks.length > FOCUS_LIMIT && (
        <button className="board-show-more" aria-expanded={showAll} onClick={() => setShowAll(!showAll)}>
          {showAll ? 'İlk 10 işi göster' : `Tümünü gör (${tasks.length})`}
        </button>
      )}
    </section>
  );
}
