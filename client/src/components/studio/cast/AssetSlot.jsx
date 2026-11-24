import { useRef, useState } from 'react'
import { api } from '../../../lib/api'
import { useCastAction } from '../../../hooks/useCast'
import { ErrorNote, StatusChip } from '../common'
import { WALL, slotStatus } from './slotUtils'

const STATUS = { missing: 'Not generated', generated: 'Awaiting approval', approved: 'Approved', stale: 'Stale' }
const CHIP = { missing: 'locked', generated: 'active', approved: 'approved', stale: 'stale' }

const enc = encodeURIComponent

/** Judge result (advisory): verdict + score, issues on hover/expand. */
export function JudgeBadge({ judge }) {
  if (!judge) return <span className="chip chip-locked" title="Not judged (judge unavailable or manual upload)">judge –</span>
  const cls = judge.verdict === 'pass' ? 'chip-approved' : judge.verdict === 'soft' ? 'chip-stale' : 'chip-p-high'
  return (
    <details className="judge">
      <summary><span className={`chip ${cls}`}>judge {judge.verdict} {Math.round((judge.score ?? 0) * 100)}</span></summary>
      {judge.issues?.length ? <ul className="plain small">{judge.issues.map((i) => <li key={i}>{i}</li>)}</ul> : <p className="small muted">No issues found.</p>}
      {judge.reason && <p className="small muted">{judge.reason}</p>}
    </details>
  )
}

/**
 * One image slot (PRD §5.1): image on the wall, judge, status, and the four actions
 * Regenerate (+note) · Upload · Copy prompt · Approve. Candidates (sheet seeds, retries) can be picked.
 */
export default function AssetSlot({ projectId, slot, label, value, assets, job, item, wall = WALL.day, showCutout = true, compact = false }) {
  const act = useCastAction(projectId)
  const [note, setNote] = useState('')
  const [noteOpen, setNoteOpen] = useState(false)
  const [view, setView] = useState('cutout')
  const [copied, setCopied] = useState(null)
  const [copyError, setCopyError] = useState(null)
  const fileRef = useRef(null)
  const status = slotStatus(value)
  const main = value?.assetId ? assets?.[value.assetId] : null
  const preview = value?.previewAssetId ? assets?.[value.previewAssetId] : null
  const shown = showCutout && view === 'cutout' && preview ? preview : main
  const busy = Boolean(job) || act.isPending
  const paused = job?.pausedUntil && job.status === 'queued'
  const blocked = item && !item.ready
  const candidates = (value?.candidates ?? []).map((c) => assets?.[c]).filter(Boolean)
  const showCandidates = candidates.length > 1

  const generate = () => {
    act.mutate({ path: `/slots/${enc(slot)}/generate`, body: note.trim() ? { note: note.trim() } : {} })
    setNoteOpen(false)
  }
  const upload = (e) => {
    const f = e.target.files?.[0]
    if (!f) return
    const form = new FormData()
    form.append('image', f)
    act.mutate({ path: `/slots/${enc(slot)}/upload`, form })
    e.target.value = ''
  }
  const copyPrompt = async () => {
    setCopyError(null)
    try {
      const r = await api(`/projects/${projectId}/slots/${enc(slot)}/prompt${note.trim() ? `?note=${enc(note.trim())}` : ''}`)
      await navigator.clipboard.writeText(r.text)
      setCopied(r.missing?.length ? `Copied. Approve first: ${r.missing.join(', ')}` : `Copied (${r.refs.length ? `attach ${r.refs.length} image${r.refs.length > 1 ? 's' : ''}` : 'no images to attach'})`)
      setTimeout(() => setCopied(null), 6000)
    } catch (e) {
      setCopyError(e)
    }
  }

  return (
    <figure className={`slot slot-${status} ${compact ? 'compact' : ''}`} aria-busy={busy}>
      <figcaption className="slot-head">
        <b className="mono">{label}</b>
        <span className="header-spacer" />
        <StatusChip status={CHIP[status]}>{STATUS[status]}</StatusChip>
      </figcaption>
      <div className="slot-img" style={{ background: wall }}>
        {shown ? <img src={shown.url} alt={`${label} (${view === 'cutout' && preview ? 'cut-out' : 'generated image'})`} loading="lazy" /> : <span className="slot-empty">{blocked ? `Waiting: ${item.blockedBy}` : 'Empty'}</span>}
        {busy && <span className="slot-busy">{paused ? `Paused until ${new Date(job.pausedUntil).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}` : job?.status === 'running' ? `Working… ${job.progress ?? 0}%` : 'Queued…'}</span>}
      </div>
      <div className="slot-meta row">
        {main && <JudgeBadge judge={main.judge ?? value?.judge} />}
        {main && <span className="small muted">{main.origin === 'uploaded' ? 'uploaded' : main.provider === 'kaggle' ? `Kaggle LoRA · seed ${main.seed ?? '–'}` : `seed ${main.seed ?? '–'} · ${main.neurons ?? '–'} n`}</span>}
        {preview && main && (
          <button className="link-btn" onClick={() => setView(view === 'cutout' ? 'source' : 'cutout')} aria-pressed={view === 'source'}>
            {view === 'cutout' ? 'Show source' : 'Show cut-out'}
          </button>
        )}
        {main && showCutout && !preview && status !== 'missing' && <span className="small warn-text">cut-out pending</span>}
        {value?.processing?.error && <span className="small err-text">{value.processing.error}</span>}
      </div>
      {showCandidates && (
        <div className="candidates" role="group" aria-label={`${label} candidates`}>
          {candidates.slice(-4).map((c) => (
            <button key={c._id} className={`cand ${String(c._id) === String(value.assetId) ? 'on' : ''}`} style={{ background: wall }}
              onClick={() => act.mutate({ path: `/slots/${enc(slot)}/select`, body: { assetId: String(c._id) } })}
              disabled={busy || String(c._id) === String(value.assetId)} title={`seed ${c.seed ?? '–'} · judge ${c.judge?.verdict ?? '–'}`}>
              <img src={c.url} alt={`candidate seed ${c.seed ?? ''}`} loading="lazy" />
            </button>
          ))}
        </div>
      )}
      <div className="slot-actions">
        <button className="btn sm" disabled={busy || blocked} onClick={() => (noteOpen ? generate() : setNoteOpen(true))}
          title={item ? `≈ ${item.estNeurons} neurons${item.seeds > 1 ? ` (${item.seeds} seeds)` : ''}` : undefined}>
          {status === 'missing' ? 'Generate' : 'Regenerate'}{noteOpen ? ' now' : '…'}
        </button>
        <button className="btn alt sm" disabled={busy} onClick={() => fileRef.current?.click()}>Upload</button>
        <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={upload} aria-label={`Upload an image for ${label}`} />
        <button className="btn alt sm" onClick={copyPrompt}>Copy prompt</button>
        {status !== 'missing' && (
          status === 'approved'
            ? <button className="btn alt sm" disabled={busy} onClick={() => act.mutate({ path: `/slots/${enc(slot)}/approve`, body: { approved: false } })}>Unapprove</button>
            : <button className="btn sm approve" disabled={busy} onClick={() => act.mutate({ path: `/slots/${enc(slot)}/approve`, body: {} })}>{status === 'stale' ? 'Keep as is' : 'Approve'}</button>
        )}
      </div>
      {noteOpen && (
        <div className="slot-note row">
          <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Optional note, e.g. make the tail bushier" aria-label={`Note for regenerating ${label}`} maxLength={300}
            onKeyDown={(e) => e.key === 'Enter' && generate()} />
          <button className="link-btn" onClick={() => setNoteOpen(false)}>Cancel</button>
          {item && <span className="small muted">≈ {item.estFirst ?? item.estNeurons} n per attempt{item.seeds > 1 ? ` (${item.seeds} seeds)` : ''}; ≈ {item.estNeurons} n with the usual judge retries</span>}
        </div>
      )}
      {copied && <p className="small ok-text" role="status">{copied}</p>}
      <ErrorNote error={copyError} />
      <ErrorNote error={act.error} />
    </figure>
  )
}
