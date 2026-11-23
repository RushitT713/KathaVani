import { useProjectAction } from '../../hooks/useProject'
import { ErrorNote } from './common'

const SCORE_NAMES = { fidelity: 'Fidelity', logic: 'Logic', hook: 'Hook', pacing: 'Pacing', naturalness: 'Gujarati', subtitleFit: 'Subtitles', safety: 'Family-safe', reverence: 'Reverence' }

export default function CritiquePanel({ project }) {
  const act = useProjectAction(project._id)
  const { scores, notes = [] } = project.critique
  const open = notes.filter((n) => !n.resolved).length
  const at = project.critique.appliesTo
  const current = project.screenplayVersion ?? 0
  const when = at?.at ? new Date(at.at).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : null
  return (
    <aside className="card critique" aria-label="Critique notes">
      <span className="label">{at ? (at.kind === 'draft' ? 'Critique of the first draft' : `Critique of screenplay v${at.version}`) : 'Critique'}{when ? ` · ${when}` : ''}</span>
      {at && at.kind !== 'draft' && at.version !== current && <p className="small warn-text">The screenplay is now v{current}; this critique was written for v{at.version}. Notes on lines you changed are marked resolved.</p>}
      <p className="small muted">{at?.kind === 'draft' ? 'The automatic revision already applied the high and medium notes. ' : ''}A note is marked resolved automatically when its line changes. You can also tick one by hand.</p>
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
                {n.resolvedBy === 'edit' && <span className="mono small muted"> · auto-resolved (line changed)</span>}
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
