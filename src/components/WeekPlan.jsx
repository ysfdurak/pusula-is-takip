import { gunEkle } from '../shared/ortak-zaman.js';
import { kurulumAni, kurulumGunu, saatDilimi } from '../shared/saat-dilimi.js';
import { terminAni } from '../shared/termin.js';
import { teamName } from '../shared/workspaceModel.js';

export function WeekPlan({ state, members, onOpen }) {
  let r = kurulumAni(kurulumGunu());
  let i = kurulumAni(gunEkle(kurulumGunu(), 7));
  let matchingTasks = state.tasks.filter(
    (task) =>
      !['done', 'cancelled'].includes(task.status) &&
      (task.dueAt || task.date) &&
      terminAni(task) >= r &&
      terminAni(task) < i,
  );
  return (
    <section className="week-plan">
      <h2>Önümüzdeki 7 gün · Kişi bazında teslimler</h2>
      <p>
        Terminlere göre plan görünümü. Ortak iş her sorumlunun satırında görünür; kapasite veya müsaitlik
        hesabı değildir.
      </p>
      {members
        .filter((member) => matchingTasks.some((task) => task.assignees.includes(member.email)))
        .map((member) => (
          <div className="week-person" key={member.email}>
            <strong>{member.name || member.email}</strong>
            <div>
              {matchingTasks
                .filter((task) => task.assignees.includes(member.email))
                .sort((task, b) => (task.dueAt || task.date).localeCompare(b.dueAt || b.date))
                .map((task) => (
                  <button onClick={() => onOpen(task.id)} key={task.id}>
                    <small>
                      {new Date(terminAni(task)).toLocaleDateString('tr-TR', {
                        timeZone: saatDilimi(),
                        day: 'numeric',
                        month: 'short',
                      })}
                      {' · '}
                      {teamName(task.teamId, state)}
                    </small>
                    {task.title}
                  </button>
                ))}
            </div>
          </div>
        ))}
      {!matchingTasks.length && <p>Bu aralıkta terminli açık iş yok.</p>}
      <small>
        {
          state.tasks.filter(
            (task) => !['done', 'cancelled'].includes(task.status) && !task.dueAt && !task.date,
          ).length
        }
        {' açık iş terminsiz; bu takvimde yer almaz.'}
      </small>
    </section>
  );
}
