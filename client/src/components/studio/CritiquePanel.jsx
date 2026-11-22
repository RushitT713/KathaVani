import { useProjectAction } from '../../hooks/useProject'
import { ErrorNote } from './common'

const SCORE_NAMES = { fidelity: 'Fidelity', logic: 'Logic', hook: 'Hook', pacing: 'Pacing', naturalness: 'Gujarati', subtitleFit: 'Subtitles', safety: 'Family-safe', reverence: 'Reverence' }

export default function CritiquePanel({ project }) {
  const act = useProjectAction(project._id)
  const { scores, notes = [] } = project.critique
  const open = notes.filter((n) => !n.resolved).length
  return (
    <aside className="card critique" aria-label="Critique notes">
      <span className="label">Critique of the first draft</span>
      <p className="small muted">The revision already applied the high and medium notes. Tick a note once you have checked it.</p>
      <dl className="scores">
        {Object.entries(SCORE_NAMES).map(([k, label]) => (
          scores[k] == null ? null : <div key={k}><dt>{label}</dt><dd><span className="dots" aria-label={`${scores[k]} of 5`}>{'●'.repeat(scores[k])}{'○'.repeat(5 - scores[k])}</span></dd></div>
        ))}
      </dl>
      <span className="label">{open} open · {notes.length - open} resolved</span>
      <ul className="notes">
        {notes.map((n, i) => (
          <li key={i} className={`n-${n.priority} ${n.resolved ? 'resolved' : ''}`}>
            <label>
              <input type="checkbox" checked={Boolean(n.resolved)} onChange={(e) => act.mutate({ path: `/critique/notes/${i}`, method: 'PATCH', body: { resolved: e.target.checked } })} />
              <span>
                <span className={`chip chip-p-${n.priority}`}>{n.priority}</span>
                {n.category && <span className="chip chip-locked"> {n.category}</span>}
                {n.lineId && <span className="mono small"> {n.lineId}</span>}
                {n.source === 'checker' && <span className="mono small muted"> checker</span>}
                <span className="issue"> {n.issue}</span>
                <span className="suggestion gu">{n.suggestion}</span>
              </span>
            </label>
          </li>
        ))}
      </ul>
      <ErrorNote error={act.error} />
    </aside>
  )
}
