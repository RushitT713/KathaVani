import { useState } from 'react'
import { useProjectAction } from '../../hooks/useProject'
import { fmtSeconds } from '../../lib/api'
import { ErrorNote } from './common'

const OP_LABEL = { change: 'changed', add: 'new line', remove: 'removed' }

/** Pending AI revision as a per-line diff (old → new). Accept all, Reject, or tick the lines to accept. */
export default function ProposalPanel({ project }) {
  const p = project.proposal
  const act = useProjectAction(project._id)
  const [picked, setPicked] = useState(() => new Set(p.changes.map((c) => c.lineId)))
  const stale = (project.screenplayVersion ?? 0) !== p.baseVersion
  const speaker = (id) => {
    const s = project.screenplay.speakers.find((x) => x.id === id)
    return s?.characterKey === 'narrator' ? 'Narrator' : project.analysis?.characters?.find((c) => c.key === s?.characterKey)?.name_gu ?? id
  }
  const toggle = (id) => setPicked((cur) => { const n = new Set(cur); if (n.has(id)) n.delete(id); else n.add(id); return n })
  const before = p.before
  const after = p.after
  const title = p.kind === 'note' ? `Revision for “${p.instruction}”` : `Fix with critique · ${p.rounds} round${p.rounds === 1 ? '' : 's'}`

  return (
    <section className="card proposal" aria-label="Proposed changes">
      <header className="row">
        <span className="label">Proposed changes</span>
        <b>{title}</b>
        <span className="header-spacer" />
        <span className="mono small muted">{p.model}</span>
      </header>
      <p className="small muted">
        {p.changes.length} line{p.changes.length === 1 ? '' : 's'} differ. Nothing is applied until you accept. Words {before.wordCount} → {after.wordCount} · ≈ {fmtSeconds(before.estSeconds)} → {fmtSeconds(after.estSeconds)} ·
        {' '}hard-rule errors {before.errors.length} → <b className={after.errors.length ? 'err-text' : ''}>{after.errors.length}</b>
      </p>
      {after.errors.length > 0 && <ul className="errors small">{after.errors.map((e) => <li key={e}>{e}</li>)}</ul>}
      {stale && <div className="note warn"><b>The screenplay changed after this proposal.</b> Reject it and run it again.</div>}

      <ul className="diff">
        {p.changes.map((c) => (
          <li key={c.lineId} className={`diff-${c.op}`}>
            <label>
              <input type="checkbox" checked={picked.has(c.lineId)} disabled={stale} onChange={() => toggle(c.lineId)} aria-label={`Accept line ${c.lineId}`} />
              <span className="mono small">{c.lineId}</span>
              <span className="chip chip-locked">{OP_LABEL[c.op]}</span>
              <span className="small muted">{speaker((c.new ?? c.old).speakerId)}</span>
            </label>
            {c.old && <div className="gu old" lang="gu">{c.old.text}</div>}
            {c.new && <div className="gu new" lang="gu">{c.new.text}</div>}
          </li>
        ))}
      </ul>

      <div className="row">
        <span className="small muted">{picked.size} of {p.changes.length} selected</span>
        <span className="header-spacer" />
        <button className="btn alt sm" disabled={act.isPending} onClick={() => act.mutate({ path: '/screenplay/proposal/reject' })}>Reject</button>
        <button className="btn alt sm" disabled={stale || act.isPending || picked.size === 0} onClick={() => act.mutate({ path: '/screenplay/proposal/accept', body: { lines: [...picked] } })}>
          Accept selected ({picked.size})
        </button>
        <button className="btn sm" disabled={stale || act.isPending} onClick={() => act.mutate({ path: '/screenplay/proposal/accept', body: { lines: 'all' } })}>Accept all</button>
      </div>
      <ErrorNote error={act.error} />
    </section>
  )
}
