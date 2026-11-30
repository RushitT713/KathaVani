import { useRef } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { api } from '../../../lib/api'
import { useDirector, useDirectorAction } from '../../../hooks/useDirector'
import { useFinal } from '../../../hooks/useFinal'
import { useProjectAction } from '../../../hooks/useProject'
import { isActive, useLatestJob } from '../../../hooks/useJobs'
import { ErrorNote, JobLine, Loading, StatusChip } from '../common'

const FLAG_TEXT = { short: 'too short', long: 'too long', repeated: 'read twice?', missing: 'missing', boundary: 'check the cut' }

function LineRow({ line, act }) {
  const fileRef = useRef(null)
  const flags = line.checks?.flags ?? []
  const upload = (e) => {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (!f) return
    const form = new FormData()
    form.append('audio', f)
    act.mutate({ path: `/lines/${line.lineId}/voice/upload`, form })
  }
  return (
    <tr className={flags.length ? 'flagged' : ''}>
      <td className="mono small">{line.lineId}</td>
      <td className="small">{line.speakerId}</td>
      <td className="gu-body small">{line.text}</td>
      <td>{line.url ? <audio controls preload="none" src={line.url} aria-label={`${line.lineId} take`} /> : <span className="muted small">no take</span>}</td>
      <td className="mono small">{line.durationSec != null ? `${line.durationSec.toFixed(1)} s` : '–'}{line.checks?.ratio ? <span className="muted"> ×{line.checks.ratio}</span> : null}</td>
      <td className="small">
        {flags.map((f) => <StatusChip key={f} status="stale">{FLAG_TEXT[f] ?? f}</StatusChip>)}
        {line.retried && <span className="muted"> retried</span>}
        {line.checks?.retry && !line.retried && <span className="muted"> {line.checks.retry}</span>}
        {!line.current && <span className="warn-text"> needs a take</span>}
      </td>
      <td className="row">
        <button className="btn alt sm" disabled={act.isPending} onClick={() => act.mutate({ path: `/voices/${line.lineId}/retry` })} title="One single-line TTS request">Retry</button>
        <button className="btn alt sm" disabled={act.isPending} onClick={() => fileRef.current?.click()}>Upload</button>
        <input ref={fileRef} type="file" accept="audio/*" hidden onChange={upload} aria-label={`Upload a recording for ${line.lineId}`} />
      </td>
    </tr>
  )
}

function VoicesPanel({ project, voices, act }) {
  const speakJob = useLatestJob(project._id, 'voice.speaker')
  const alignJob = useLatestJob(project._id, 'audio.align')
  if (!voices) return null
  const todo = voices.speakers.filter((s) => s.todo > 0)
  const flagged = voices.lines.filter((l) => l.checks?.flags?.length)
  return (
    <section className="card" aria-label="Voices">
      <div className="row">
        <h2 className="h-sm">Voices</h2>
        <span className="small muted">one TTS request per speaker, aligned by a Gemini text model, cut at real pauses</span>
        <span className="header-spacer" />
        {voices.budgetLeft != null && <span className="mono small">TTS budget left today: {voices.budgetLeft}</span>}
      </div>
      <p className="small">{voices.speakers.map((s) => `${s.speakerId} (${s.voiceName ?? 'no voice'}) ${s.total - s.todo}/${s.total}`).join(' · ')}</p>
      <div className="row">
        <button className="btn sm" disabled={!todo.length || act.isPending || isActive(speakJob) || (voices.budgetLeft != null && voices.budgetLeft < todo.length)}
          onClick={() => act.mutate({ path: '/voices/speakers', body: {} })}>
          {todo.length ? `Voice ${todo.length} speaker(s) (${todo.length} request${todo.length > 1 ? 's' : ''})` : 'Every line has a take'}
        </button>
        {flagged.length > 0 && <span className="small warn-text">{flagged.length} line(s) flagged: listen, retry once, or upload a recording.</span>}
      </div>
      <JobLine job={speakJob} />
      <JobLine job={alignJob} />
      <div className="table-wrap">
        <table className="lines-table">
          <thead><tr><th>Line</th><th>Speaker</th><th>Text</th><th>Take</th><th>Length</th><th>Checks</th><th /></tr></thead>
          <tbody>{voices.lines.map((l) => <LineRow key={l.lineId} line={l} act={act} />)}</tbody>
        </table>
      </div>
    </section>
  )
}

function Animatic({ project, view, act }) {
  const final = useFinal(project._id)
  const compileJob = useLatestJob(project._id, 'storybook.compile')
  const renderJob = useLatestJob(project._id, 'media.render')
  const sb = view.storybook
  const preview = final.data?.renders?.preview
  return (
    <section className="card" aria-label="Animatic">
      <div className="row">
        <h2 className="h-sm">Storybook plan + 720p animatic</h2>
        <span className="header-spacer" />
        {sb?.compiled && <span className="small mono">compiled {new Date(sb.importedAt).toLocaleString('en-IN')} · {sb.scenes} scenes · {sb.lines} lines · {sb.seconds} s</span>}
      </div>
      <div className="row">
        <button className="btn sm" disabled={act.isPending || isActive(compileJob) || !view.director?.approved} onClick={() => act.mutate({ path: '/storybook/compile' })}>Compile the plan</button>
        <button className="btn sm" disabled={act.isPending || isActive(renderJob) || !sb?.compiled} onClick={() => act.mutate({ path: '/render', body: { mode: 'preview' } })}>Render 720p preview</button>
        {sb?.compiled && <span className={`small ${sb.clips || sb.titleOverlaps ? 'warn-text' : 'ok-text'}`}>framing: {sb.clips ?? 0} clipped character(s), {sb.titleOverlaps ?? 0} title(s) over a character</span>}
      </div>
      <JobLine job={compileJob} />
      <JobLine job={renderJob} />
      {preview?.url && (
        <div>
          <video className="preview-video" controls src={preview.url} />
          <p className="small muted">{preview.current ? 'Current: rendered from the latest compiled plan.' : 'Older than the compiled plan: render again.'}</p>
        </div>
      )}
      <ErrorNote error={final.error} />
    </section>
  )
}

function G4Bar({ project }) {
  const approve = useProjectAction(project._id)
  const approved = project.gates?.g4?.approved
  const dry = useQuery({
    queryKey: ['g4', project._id, 'storybook'],
    queryFn: () => api(`/projects/${project._id}/gates/g4/approve?dryRun=1`, { method: 'POST' }),
    enabled: !approved,
    refetchInterval: 10_000,
  })
  return (
    <div className="card gate-bar">
      <span className="label">G4</span>
      {approved ? <StatusChip status="approved">Animatic approved</StatusChip> : <span className="small">Approve the animatic when the voices, timing and framing are right.</span>}
      <span className="header-spacer" />
      {approved
        ? <Link className="btn sm" to={`/dashboard/p/${project._id}/final`}>Next stage →</Link>
        : <button className="btn sm" disabled={!dry.data?.ok || approve.isPending} onClick={() => approve.mutate({ path: '/gates/g4/approve' })}>Approve animatic (G4)</button>}
      {!approved && dry.data && !dry.data.ok && (
        <details className="g3-blockers small">
          <summary>{dry.data.blockers.length} item(s) still block G4</summary>
          <ul className="plain">{dry.data.blockers.map((b) => <li key={b}>{b}</li>)}</ul>
        </details>
      )}
      <ErrorNote error={approve.error ?? dry.error} />
    </div>
  )
}

/** Stage 4 in the storybook flow (Phase 3): voices v2, compiled plan, 720p animatic, G4. */
export default function StorybookPreviewStage({ project }) {
  const view = useDirector(project._id)
  const act = useDirectorAction(project._id)
  if (view.isPending) return <Loading label="Loading…" />
  if (view.error) return <ErrorNote error={view.error} onRetry={() => view.refetch()} />
  const g3 = project.gates?.g3?.approved
  return (
    <div className="stage-body">
      {view.data.director?.approved
        ? <VoicesPanel project={project} voices={view.data.voices} act={act} />
        : <p className="note warn">Approve the director plan in Cast & World first: it chooses the voices.</p>}
      {g3
        ? <Animatic project={project} view={view.data} act={act} />
        : (
          <section className="card empty">
            <p className="muted">The animatic needs the director plan and every image approved (G3). Voices can be made already.</p>
            <Link className="btn alt sm" to={`/dashboard/p/${project._id}/cast`}>← Cast & World</Link>
          </section>
        )}
      <ErrorNote error={act.error} />
      <G4Bar project={project} />
    </div>
  )
}
