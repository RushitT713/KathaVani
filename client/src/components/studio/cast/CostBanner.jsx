import { useState } from 'react'
import { batchItems, sumNeurons, useCastAction } from '../../../hooks/useCast'
import { ErrorNote } from '../common'

const fmt = (n) => Math.round(n).toLocaleString('en-IN')
const resetText = (d) => (d ? new Date(d).toLocaleString('en-IN', { hour: '2-digit', minute: '2-digit', day: 'numeric', month: 'short' }) : '05:30 IST')

/**
 * Neuron cost banner shown before every batch (PRD §9, FR-36): estimate, budget left today, and a confirm step.
 * Generation pauses by itself when the day's budget runs out (jobs resume after the reset).
 */
export default function CostBanner({ projectId, scope, label, cast }) {
  const act = useCastAction(projectId)
  const [confirming, setConfirming] = useState(false)
  const items = batchItems(cast.manifest?.items, scope)
  const est = sumNeurons(items) // includes the ×1.5 retry allowance
  const first = Math.round(items.reduce((s, i) => s + (i.estFirst ?? i.estNeurons), 0) * 100) / 100
  const b = cast.budget
  const over = b && est > b.left
  const waiting = (cast.manifest?.items ?? []).filter((i) => i.scope === scope && i.required && !i.ready && i.status !== 'approved')
  const running = Object.keys(cast.slotJobs ?? {}).filter((s) => items.some((i) => i.slot === s) || (cast.manifest?.items ?? []).some((i) => i.slot === s && i.scope === scope))

  return (
    <div className={`cost-banner ${over ? 'over' : ''}`}>
      <div className="row">
        <b>{label}</b>
        <span className="header-spacer" />
        {items.length > 0 ? (
          <span className="mono">This batch ≈ {fmt(est)} n ({items.length} image{items.length > 1 ? 's' : ''}) · {b ? `${fmt(b.left)} left today` : ''}</span>
        ) : (
          <span className="muted small">{running.length ? `${running.length} running` : waiting.length ? `${waiting.length} waiting for an approval upstream` : 'Nothing to generate'}</span>
        )}
        {items.length > 0 && !confirming && <button className="btn sm" disabled={act.isPending} onClick={() => setConfirming(true)}>Generate…</button>}
      </div>
      {confirming && (
        <div className="row confirm" role="alertdialog" aria-label={`Confirm ${label}`}>
          <span className="small">
            {items.map((i) => i.label).join(', ')}. First attempts {fmt(first)} n; ≈ {fmt(est)} n with the usual judge retries (×1.5), at most {fmt(first * 3)} n.
            {over ? ` This is more than the ${fmt(b.left)} n left today: the batch will pause when the budget runs out and resume after ${resetText(b.resetsAt)}.` : ''}
          </span>
          <button className="btn sm" onClick={() => { act.mutate({ path: '/cast/generate', body: { scope } }); setConfirming(false) }}>Start ({fmt(est)} n)</button>
          <button className="link-btn" onClick={() => setConfirming(false)}>Cancel</button>
        </div>
      )}
      <ErrorNote error={act.error} />
    </div>
  )
}
