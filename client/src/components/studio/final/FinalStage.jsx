import { useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { fmtSeconds } from '../../../lib/api'
import { useFinal, useFinalAction } from '../../../hooks/useFinal'
import { useLatestJob } from '../../../hooks/useJobs'
import { ErrorNote, JobLine, Loading, StatusChip } from '../common'

const time = (d) => new Date(d).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
const mb = (b) => (!b ? '' : b < 1048576 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1048576).toFixed(1)} MB`)
const loudText = (l) => (l ? `${l.I.toFixed(1)} LUFS · ${l.TP.toFixed(1)} dBTP` : '—')

const MOTION_STYLES = [
  { id: 'classic', label: 'Classic', hint: 'Mouths and legs swap a/b frames; camera holds during dialogue.' },
  { id: 'living_tableau', label: 'Living tableau', hint: 'One still pose per shot that breathes and sways; pop-up entrances; the camera moves per shot.' },
  { id: 'storybook', label: 'Storybook', hint: 'Bhasmasura style from a scene plan: empty sets + cut-out figures that pop up, pose crossfades, effects and a keyframed camera (docs/STORYBOOK.md). Uses the imported plan, not the storyboard.' },
]

/** Storybook motion style: import a plan bundle (plan.json + images/ + voices/) and show what is imported. */
function StorybookPlan({ projectId, sb, busy, act }) {
  const fileRef = useRef(null)
  const importJob = useLatestJob(projectId, 'storybook.import')
  const onFile = (e) => {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (!f) return
    const form = new FormData()
    form.append('zip', f)
    act.mutate({ path: '/storybook', form })
  }
  return (
    <div className="card">
      <div className="row wrap">
        <span className="label">Scene plan</span>
        {sb ? <StatusChip status="approved">imported</StatusChip> : <StatusChip status="stale">none yet</StatusChip>}
        <span className="header-spacer" />
        <button className="btn sm" disabled={busy} onClick={() => fileRef.current?.click()}>{sb ? 'Import a new plan bundle…' : 'Import plan bundle…'}</button>
        <input ref={fileRef} type="file" accept=".zip,application/zip" hidden onChange={onFile} />
      </div>
      <JobLine job={importJob} />
      {sb ? (
        <p className="small">{sb.title && <span className="gu">{sb.title} · </span>}{sb.scenes} scenes · {sb.lines} lines · {sb.figures} cut-out figures · imported {time(sb.importedAt)}</p>
      ) : (
        <p className="muted small">A .zip with <span className="mono">plan.json</span>, <span className="mono">images/</span> (empty sets + full images) and optionally <span className="mono">voices/</span>. Lines without audio use this project's voiced lines.</p>
      )}
    </div>
  )
}

function MotionStyle({ value, busy, onChange }) {
  return (
    <div className="card">
      <div className="row wrap">
        <span className="label">Motion style</span>
        {MOTION_STYLES.map((m) => (
          <label key={m.id} className="radio" title={m.hint}>
            <input type="radio" name="motionStyle" checked={value === m.id} disabled={busy} onChange={() => onChange(m.id)} /> {m.label}
          </label>
        ))}
      </div>
      <p className="muted small">{MOTION_STYLES.find((m) => m.id === value)?.hint} Changing it makes the existing renders out of date.</p>
    </div>
  )
}

function RenderCard({ title, r, job, busy, onRender, label }) {
  return (
    <div className="card fin-render">
      <div className="row wrap">
        <span className="label">{title}</span>
        {r && <StatusChip status={r.current ? 'approved' : 'stale'}>{r.current ? 'current' : r.styleMismatch ? 'other motion style' : r.motionStyle === 'storybook' ? 'older than the scene plan' : 'older than the storyboard'}</StatusChip>}
        <span className="header-spacer" />
        <button className="btn sm" disabled={busy} onClick={onRender}>{r ? `Render ${label} again` : `Render ${label}`}</button>
      </div>
      {job && (
        <div className="jobline" aria-live="polite">
          <div className="bar"><i style={{ width: `${job.progress ?? 0}%` }} /></div>
          <span>{job.status === 'queued' ? 'Queued…' : job.msg ?? 'Working…'}</span>
        </div>
      )}
      {r ? (
        <>
          <video className="fin-video" src={r.url} controls preload="metadata" />
          <p className="mono small">
            {r.size?.join('×')} · {fmtSeconds(r.seconds)} · rendered in {fmtSeconds(r.renderSec)} · {loudText(r.loudness)} · {time(r.createdAt)}
            {r.srtUrl && <> · <a href={r.srtUrl} download>subtitles.gu.srt</a></>}
          </p>
          {r.warnings?.length ? <div className="note warn small">{r.warnings.join(' · ')}</div> : null}
        </>
      ) : !job && <p className="muted small">Not rendered yet.</p>}
    </div>
  )
}

/** Stage 5 — Final: preview (720p) and final (1080p) renders, the export package, youtube.txt, G5 (PRD §5, FR-27–FR-34). */
export default function FinalStage({ project }) {
  const g4 = project.gates?.g4?.approved
  const storybook = project.motionStyle === 'storybook'
  const q = useFinal(project._id, { enabled: Boolean(g4 || storybook) })
  const act = useFinalAction(project._id)
  const [copied, setCopied] = useState(false)
  if (!g4 && !storybook) {
    return (
      <div className="card">
        <p>Locked until the Storyboard is approved (G4).</p>
        <div className="row wrap">
          <Link className="btn sm" to={`/dashboard/p/${project._id}/storyboard`}>Go to Storyboard</Link>
          <button className="btn alt sm" disabled={act.isPending} onClick={() => act.mutate({ path: '/render-settings', method: 'PATCH', body: { motionStyle: 'storybook' } })}>Render from a storybook scene plan instead</button>
        </div>
        <ErrorNote error={act.error} />
      </div>
    )
  }
  if (q.isPending) return <Loading label="Loading the final stage…" />
  if (q.error) return <ErrorNote error={q.error} onRetry={() => q.refetch()} />
  const d = q.data
  const renderJob = d.jobs.find((j) => j.type === 'media.render')
  const exportJob = d.jobs.find((j) => j.type === 'media.export')
  const importing = d.jobs.some((j) => j.type === 'storybook.import')
  const busy = act.isPending || Boolean(renderJob) || importing
  const g5 = project.gates?.g5?.approved
  const style = d.motionStyle ?? 'classic'
  const view = (r) => r && { ...r, styleMismatch: (r.motionStyle ?? 'classic') !== style }
  const final = view(d.renders.final)

  return (
    <div className="fin-stage">
      {d.lastFailed && !d.jobs.length && <div className="note err small"><b>Last {d.lastFailed.type === 'media.export' ? 'export' : d.lastFailed.type === 'storybook.import' ? 'plan import' : 'render'} failed:</b> {d.lastFailed.error?.message} {d.lastFailed.error?.hint}</div>}
      <MotionStyle value={style} busy={busy} onChange={(motionStyle) => act.mutate({ path: '/render-settings', method: 'PATCH', body: { motionStyle } })} />
      {style === 'storybook' && <StorybookPlan projectId={project._id} sb={d.storybook} busy={busy} act={act} />}
      <div className="fin-grid">
        <RenderCard title="Preview · 1280×720" label="preview" r={view(d.renders.preview)} job={renderJob?.mode === 'preview' ? renderJob : null} busy={busy}
          onRender={() => act.mutate({ path: '/render', body: { mode: 'preview' } })} />
        <RenderCard title="Final · 1920×1080" label="final" r={final} job={renderJob?.mode === 'final' ? renderJob : null} busy={busy}
          onRender={() => act.mutate({ path: '/render', body: { mode: 'final' } })} />
      </div>
      <ErrorNote error={act.error} />

      <div className="card">
        <div className="row wrap">
          <span className="label">Export package</span>
          {d.export && <StatusChip status={d.export.current ? 'approved' : 'stale'}>{d.export.current ? 'current' : 'from an older render'}</StatusChip>}
          <span className="header-spacer" />
          <button className="btn sm" disabled={act.isPending || Boolean(exportJob) || !final?.current}
            title={!final?.current ? 'Render the final 1080p video first' : undefined}
            onClick={() => act.mutate({ path: '/export' })}>{d.export ? 'Export again' : 'Export'}</button>
        </div>
        {exportJob && <div className="jobline"><div className="bar"><i style={{ width: `${exportJob.progress ?? 0}%` }} /></div><span>{exportJob.msg ?? 'Exporting…'}</span></div>}
        {d.export ? (
          <ul className="plain fin-files">
            {d.export.files.map((f) => <li key={f.name}><a href={f.url} download={f.name}>{f.name}</a> <span className="muted small">{mb(f.bytes)}</span></li>)}
          </ul>
        ) : <p className="muted small">video.mp4, subtitles.gu.srt, thumbnail.jpg and youtube.txt go to <span className="mono">storage/projects/{project._id}/export/</span>.</p>}
        {d.export?.files.some((f) => f.name === 'thumbnail.jpg') && <img className="fin-thumb" src={d.export.files.find((f) => f.name === 'thumbnail.jpg').url} alt="YouTube thumbnail" />}
      </div>

      <div className="card">
        <div className="row">
          <span className="label">youtube.txt</span>
          <span className="header-spacer" />
          <button className="btn alt sm" onClick={() => navigator.clipboard?.writeText(d.youtube).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500) })}>{copied ? 'Copied' : 'Copy'}</button>
        </div>
        <pre className="fin-yt gu">{d.youtube}</pre>
      </div>

      <div className="card gate-bar">
        <span className="label">G5</span>
        {g5 ? <StatusChip status="approved">Published package approved</StatusChip> : <span className="mono">{d.blockers.length ? `${d.blockers.length} item(s) left` : 'Ready to approve'}</span>}
        <span className="header-spacer" />
        {!g5 && <button className="btn sm" disabled={d.blockers.length > 0 || act.isPending} onClick={() => act.mutate({ path: '/gates/g5/approve' })}>Approve final video</button>}
        {!g5 && d.blockers.length > 0 && <ul className="plain small g3-blockers">{d.blockers.map((b) => <li key={b}>{b}</li>)}</ul>}
      </div>
    </div>
  )
}
