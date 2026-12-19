// locked: kayıtlı işi yönetmeyen kişi (18 Aralık kararı, Tur 2): ana ekip, koordinatör ve ilgili ekibi çıkarma kapalı;
// sunucu da reddeder (workspaceModel › ROUTE_DENIED). İlgili ekip eklemek açık kalır.
export function TaskRouting({ task, state, teams, members, onChange, locked = false }) {
  // Ekiplerde iş türü tanımlı değilse alan gösterilmez: tek seçeneği "Seçilmedi" olan liste kafa karıştırıyordu (M57)
  const workTypes = [
    ...new Set(
      [
        ...state.teams.filter((team) => teams.some((t) => t.id === team.id)).flatMap((team) => team.workTypes),
        task.workType,
      ].filter(Boolean),
    ),
  ];
  return (
    <div className="task-routing">
      <div className={workTypes.length ? 'form-two' : ''}>
        <label className="form-label">
          Ana ekip
          <select
            aria-label="İşin ana ekibi"
            value={task.teamId}
            disabled={locked}
            aria-describedby={locked ? 'yonlendirme-kilit' : undefined}
            onChange={(event) =>
              onChange({
                ...task,
                teamId: event.target.value,
                relatedTeamIds: task.relatedTeamIds.filter(
                  (teamId) => teamId !== event.target.value && !!event.target.value,
                ),
              })
            }
          >
            <option value="">Kişisel iş (yalnız sen ve sorumlular görür)</option>
            {teams
              .filter((team) => team.active || team.id === task.teamId)
              .map((team) => (
                <option value={team.id} key={team.id}>
                  {team.name}
                  {team.active ? '' : ' · Pasif'}
                </option>
              ))}
          </select>
        </label>
        {workTypes.length > 0 && (
          <label className="form-label">
            İş türü
            <select
              value={task.workType}
              onChange={(event) => {
                let team = state.teams.find(
                  (team) =>
                    team.active &&
                    team.workTypes.includes(event.target.value) &&
                    teams.some((t) => t.id === team.id),
                );
                onChange({
                  ...task,
                  workType: event.target.value,
                  ...(locked
                    ? {}
                    : {
                        teamId: team?.id || task.teamId,
                        relatedTeamIds: task.relatedTeamIds.filter((teamId) => teamId !== team?.id),
                      }),
                });
              }}
            >
              <option value="">Seçilmedi</option>
              {workTypes.map((e) => (
                <option key={e}>{e}</option>
              ))}
            </select>
          </label>
        )}
      </div>
      <details className="form-details">
        <summary>Ekipler arası ortak çalışma</summary>
        <p className="form-footnote">
          İlgili ekiplerin panosunda aynı kayıt görünür. Bu ekiplerin üyeleri işe erişebilir. Üye olmadığın
          ekipleri yalnızca çalışma alanı yöneticisi ekleyebilir.
        </p>
        {task.teamId &&
          teams
            .filter((team) => team.active && team.id !== task.teamId)
            .map((team) => (
              <label className="check-label" key={team.id}>
                <input
                  type="checkbox"
                  checked={task.relatedTeamIds.includes(team.id)}
                  disabled={locked && task.relatedTeamIds.includes(team.id)}
                  onChange={(event) =>
                    onChange({
                      ...task,
                      relatedTeamIds: event.target.checked
                        ? [...task.relatedTeamIds, team.id]
                        : task.relatedTeamIds.filter((teamId) => teamId !== team.id),
                    })
                  }
                />
                {team.name}
              </label>
            ))}
        <label className="form-label">
          Koordinatör (isteğe bağlı)
          <select
            value={task.coordinator}
            disabled={locked}
            onChange={(event) =>
              onChange({
                ...task,
                coordinator: event.target.value,
              })
            }
          >
            <option value="">Belirlenmedi</option>
            {members
              .filter((member) => member.active && member.role !== 'viewer')
              .map((member) => (
                <option value={member.email} key={member.email}>
                  {member.name || member.email}
                </option>
              ))}
          </select>
          <small>Koordinatör işin takibini üstlenir; tek başına tamamlanma sorumlusu yerine geçmez.</small>
        </label>
      </details>
      {locked && (
        <small className="muted" id="yonlendirme-kilit">
          İşin ekibini ve koordinatörünü işi yöneten değiştirir
        </small>
      )}
    </div>
  );
}
