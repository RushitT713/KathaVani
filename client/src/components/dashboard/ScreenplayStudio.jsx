import ScriptEditor from './ScriptEditor'

const PASS = {
  analyze: 'Source analysis', treatments: 'Treatment writing', draft: 'Screenplay draft',
  critique: 'Critique', revise: 'Revision', direct: 'Shot planning', approve: 'Approval',
}

export default function ScreenplayStudio({ production, source, busy, error, run }) {
  const current = production?.source === source.trim() ? production : null
  const approved = current?.approval_stale ? null : current?.approved_script
  const script = current?.revised && (approved || current.draft)
  function action(name, label, values) {
    return <button type="button" className="btn" disabled={Boolean(busy)} onClick={() => run(name, values)}>{label}</button>
  }

  return (
    <div className="screenplay-studio">
      {busy && <p className="note" role="status">{PASS[busy]} in progressâ€¦</p>}
      {error && <p role="alert">{error}</p>}
      {!error && !busy && current?.failed_pass && <p role="alert">{PASS[current.failed_pass]} failed. Retry this step.</p>}
      {production && !current && <p className="note">The story text changed. Reanalyse it to review the new screenplay and shot plan.</p>}
      {!current?.analysis && <div>{action('analyze', current?.failed_pass === 'analyze' ? 'Retry analysis' : 'Analyse story')}</div>}
      {current?.analysis && (
        <div className="plate">
          <h3>Source analysis</h3>
          {Object.entries({ 'What happens': current.analysis.events, 'Character goals': current.analysis.character_goals,
            'What leads to the ending': current.analysis.causes_of_ending, 'Uncertainties': current.analysis.ambiguities,
            'Keep in the adaptation': current.analysis.preserve }).map(([heading, items]) => items.length > 0 && (
            <div key={heading}><strong>{heading}</strong><ul>{items.map((item, index) => <li key={index}>{item}</li>)}</ul></div>
          ))}
          {!current.treatments.length && action('treatments', 'Write two treatments')}
        </div>
      )}
      {current?.treatments.length > 0 && <div className="grid">
        {current.treatments.map((treatment, index) => (
          <div className="plate" key={index}>
            <h3>{treatment.title}</h3>
            <p>{treatment.opening}</p><p>{treatment.pacing}</p><p>{treatment.approach}</p>
            {current.selected === index && <p className="note">Selected treatment</p>}
            {!approved && action('draft', 'Draft this treatment', { selected: index })}
          </div>
        ))}
      </div>}
      {current?.draft && !current.revised && <div className="plate">
        <h3>{current.draft.title}</h3>
        {current.draft.beats.map((beat) => <div key={beat.id}><p>{beat.action}</p>
          {beat.lines.map((line) => <p key={line.id} lang="gu">{line.text}</p>)}
        </div>)}
        {!current.critique && action('critique', 'Review draft')}
      </div>}
      {current?.critique && <div className="plate">
        <h3>Critique</h3>
        {current.critique.notes.length ? <ul>{current.critique.notes.map(({ priority, note }, index) => (
          <li key={index}><strong>{priority}</strong> â€” {note}</li>
        ))}</ul> : <p>No changes requested.</p>}
        {!current.revised && action('revise', 'Revise screenplay')}
      </div>}
      {script && <ScriptEditor key={current.revision} initial={script} busy={Boolean(busy)} run={run} approved={Boolean(approved)} />}
      {current?.shots.length > 0 && <div className="plate">
        <h3>Shot plan</h3>
        {current.shots_stale && <p className="note">Approve the latest screenplay and refresh this shot plan before using it.</p>}
        <ol>{current.shots.map((shot) => <li key={shot.id}>
          <strong>{shot.framing} Â· {shot.location}</strong>
          <p>{shot.action} Â· {shot.purpose}</p>
          <p>{shot.character_ids.map((id) => current.approved_script?.speakers.find((speaker) => speaker.id === id)?.name || id).join(', ')}</p>
          <p>{shot.line_ids.length ? `Lines ${shot.line_ids.join(', ')}` : 'No speech'} Â· {shot.sound}</p>
        </li>)}</ol>
      </div>}
    </div>
  )
}
