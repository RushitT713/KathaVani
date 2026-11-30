import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { api, fmtSeconds, hashOf } from '../../../lib/api'
import { useCast } from '../../../hooks/useCast'
import { useProjectAction } from '../../../hooks/useProject'
import { useStoryboard, useStoryboardAction } from '../../../hooks/useStoryboard'
import { ErrorNote, Loading, StatusChip } from '../common'
import ShotCard from './ShotCard'
import ShotDrawer from './ShotDrawer'
import AnimaticPlayer from './AnimaticPlayer'
import StorybookPreviewStage from '../director/StorybookPreviewStage'

const time = (d) => new Date(d).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' })

function VoiceBar({ projectId, sb }) {
  const act = useStoryboardAction(projectId)
  const { totals: t, quota: q } = sb
  const paused = q.pausedUntil || sb.lines.find((l) => l.job?.pausedUntil)?.job.pausedUntil
  const queued = sb.lines.filter((l) => l.job).length
  const blocked = sb.unapprovedVoices.length > 0
  return (
    <div className="card sb-bar">
      <div className="row wrap">
        <span className="label">Voices</span>
        <span className="mono">{t.voiced}/{t.lines} lines voiced · {t.voiceSec.toFixed(1)} s of speech · {t.ttsRequests} TTS request{t.ttsRequests === 1 ? '' : 's'} used</span>
        <div className="bar sb-progress" aria-hidden="true"><i style={{ width: `${(t.voiced / Math.max(1, t.lines)) * 100}%` }} /></div>
        <span className="header-spacer" />
        <button className="btn sm" disabled={blocked || act.isPending || t.needAudio === 0} title={blocked ? 'Approve every voice first' : undefined}
          onClick={() => act.mutate({ path: '/voices/generate' })}>
          {t.needAudio ? `Generate ${t.needAudio} line${t.needAudio > 1 ? 's' : ''}` : 'All lines voiced'}
        </button>
      </div>
      <p className="small muted">
        Gemini TTS {q.model}: {q.left}/{q.rpd} requests left today ({q.rpm}/min), resets {time(q.resetsAt)}. Lines are batched: narrator lines in up to 2 requests, each dialogue beat in one (split on silence; per-line retry if a split doesn't fit).
        {t.needAudio > 0 && ` ${t.needAudio} line(s) still to voice; the batch pauses at the daily limit and resumes by itself.`}
      </p>
      {paused && <div className="note warn small" role="status"><b>Paused until {time(paused)}</b> (Gemini daily limit). {queued} line job(s) waiting; they resume automatically. To go faster, upload recordings for single lines in the shot drawer.</div>}
      {blocked && (
        <div className="note warn small">
          Approve these voices before generating: {sb.unapprovedVoices.map((v) => `${v.target} (${v.voiceName})`).join(', ')}.{' '}
          <Link to={`/dashboard/p/${projectId}/cast`}>Cast & World</Link> · <Link to="/dashboard/settings">Settings (narrator)</Link>
        </div>
      )}
      <ErrorNote error={act.error} />
    </div>
  )
}

function G4Bar({ project, sb }) {
  const approve = useProjectAction(project._id)
  const approved = project.gates?.g4?.approved
  const dry = useQuery({
    queryKey: ['g4', project._id, sb.totals.voiced, sb.totals.frames, sb.totals.approvedShots],
    queryFn: () => api(`/projects/${project._id}/gates/g4/approve?dryRun=1`, { method: 'POST' }),
    enabled: !approved,
  })
  return (
    <div className="card gate-bar">
      <span className="label">G4</span>
      {approved ? <StatusChip status="approved">Storyboard approved</StatusChip> : <span className="mono">{sb.totals.approvedShots}/{sb.totals.shots} shots approved · {sb.totals.voiced}/{sb.totals.lines} lines voiced</span>}
      <span className="header-spacer" />
      {!approved && <button className="btn sm" disabled={!dry.data?.ok || approve.isPending} onClick={() => approve.mutate({ path: '/gates/g4/approve' })}>Approve storyboard</button>}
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

/** Stage 4 — Storyboard: voices, shot durations, key frames, shot drawer, animatic; G4 (PRD §5, FR-21–FR-26). */
export default function StoryboardStage({ project }) {
  if (project.flow === 'storybook') return <StorybookPreviewStage project={project} />
  return <ClassicStoryboardStage project={project} />
}

function ClassicStoryboardStage({ project }) {
  const g3 = project.gates?.g3?.approved
  const sb = useStoryboard(project._id, { enabled: Boolean(g3) })
  const cast = useCast(project._id, { enabled: Boolean(g3) })
  const act = useStoryboardAction(project._id)
  const [open, setOpen] = useState(null)
  const [animatic, setAnimatic] = useState(false)
  const linesById = useMemo(() => Object.fromEntries((sb.data?.lines ?? []).map((l) => [l.id, l])), [sb.data])

  if (!g3) return <div className="card"><p>Locked until Cast & World is approved (G3).</p><Link className="btn sm" to={`/dashboard/p/${project._id}/cast`}>Go to Cast & World</Link></div>
  if (sb.isPending) return <Loading label="Loading the storyboard…" />
  if (sb.error) return <ErrorNote error={sb.error} onRetry={() => sb.refetch()} />
  const d = sb.data
  const t = d.totals
  const openShot = d.shots.find((s) => s.shotId === open)
  const toFrame = d.shots.filter((s) => !s.frameUrl || s.stale).length

  return (
    <div className="sb-stage">
      <VoiceBar projectId={project._id} sb={d} />
      <div className="card sb-bar row wrap">
        <span className="label">Storyboard</span>
        <span className="mono">{t.shots} shots · {fmtSeconds(t.videoSec)}{t.videoEstimated ? ' (estimated until every line is voiced)' : ''} · frames {t.frames}/{t.shots}</span>
        {d.calibration && <span className="mono small muted" title="Least-squares fit on the voiced lines">pace {d.calibration.wordsPerSec} words/s + {d.calibration.secPerLine} s/line (n={d.calibration.n})</span>}
        <span className="header-spacer" />
        <button className="btn alt sm" disabled={act.isPending || toFrame === 0} onClick={() => act.mutate({ path: '/storyboard/frames' })}>{toFrame ? `Composite ${toFrame} frame${toFrame > 1 ? 's' : ''}` : 'Frames up to date'}</button>
        <button className="btn sm" onClick={() => setAnimatic(true)} disabled={!t.frames}>▶ Play animatic</button>
      </div>
      <ErrorNote error={act.error} />
      <ol className="sb-grid plain">
        {d.shots.map((s) => <ShotCard key={s.shotId} shot={s} lines={s.lineIds.map((id) => linesById[id]).filter(Boolean)} onOpen={() => setOpen(s.shotId)} />)}
      </ol>
      <G4Bar project={project} sb={d} />
      {openShot && (
        <ShotDrawer key={`${openShot.shotId}-${hashOf([openShot.cast, openShot.props, openShot.mood, openShot.shotSize, openShot.camera, openShot.transition])}`} projectId={project._id} shot={openShot}
          lines={openShot.lineIds.map((id) => linesById[id]).filter(Boolean)} propKeys={(cast.data?.props ?? []).map((p) => p.key)} onClose={() => setOpen(null)} />
      )}
      {animatic && <AnimaticPlayer shots={d.shots} linesById={linesById} onClose={() => setAnimatic(false)} />}
    </div>
  )
}
