import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { api } from '../../../lib/api'
import { useCast, useCastAction } from '../../../hooks/useCast'
import { useProjectAction } from '../../../hooks/useProject'
import { ErrorNote, Loading, StatusChip } from '../common'
import ShotPlanTable from './ShotPlanTable'
import CharacterCard from './CharacterCard'
import { PropCard, LocationCard } from './WorldCards'
import HeightsPanel from './HeightsPanel'
import CostBanner from './CostBanner'
import ImageExchange from './ImageExchange'
import DirectorStage from '../director/DirectorStage'
import { useDirectorAction } from '../../../hooks/useDirector'

const TABS = [
  { key: 'shots', label: 'Shot plan' },
  { key: 'characters', label: 'Characters' },
  { key: 'props', label: 'Props' },
  { key: 'locations', label: 'Locations' },
  { key: 'heights', label: 'Heights' },
]

function G3Bar({ project, cast }) {
  const approve = useProjectAction(project._id)
  const approved = project.gates?.g3?.approved
  const dry = useQuery({
    queryKey: ['g3', project._id, cast.manifest?.totals?.approved, cast.shots?.length],
    queryFn: () => api(`/projects/${project._id}/gates/g3/approve?dryRun=1`, { method: 'POST' }),
    enabled: !approved,
  })
  const t = cast.manifest?.totals
  return (
    <div className="card gate-bar">
      <span className="label">G3</span>
      {approved ? <StatusChip status="approved">Cast & World approved</StatusChip> : <span className="mono">{t?.approved ?? 0}/{t?.required ?? 0} manifest items approved</span>}
      <span className="header-spacer" />
      {approved
        ? <Link className="btn sm" to={`/dashboard/p/${project._id}/storyboard`}>Next stage →</Link>
        : <button className="btn sm" disabled={!dry.data?.ok || approve.isPending} onClick={() => approve.mutate({ path: '/gates/g3/approve' })}>Approve Cast & World</button>}
      {!approved && dry.data && !dry.data.ok && (
        <details className="g3-blockers small">
          <summary>{dry.data.blockers.length} item(s) still block G3</summary>
          <ul className="plain">{dry.data.blockers.map((b) => <li key={b}>{b}</li>)}</ul>
        </details>
      )}
      <ErrorNote error={approve.error ?? dry.error} />
    </div>
  )
}

function Budget({ cast }) {
  const b = cast.budget
  if (!b) return null
  const t = cast.manifest?.totals
  return (
    <div className="budget-strip mono small" role="status">
      <span>Neurons today {Math.round(b.usedToday).toLocaleString('en-IN')} / {b.limit.toLocaleString('en-IN')}</span>
      <div className="bar" aria-hidden="true"><i style={{ width: `${Math.min(100, (b.usedToday / b.limit) * 100)}%` }} /></div>
      <span>{t ? `still to generate ≈ ${Math.round(t.estNeurons).toLocaleString('en-IN')} n (${t.toGenerate} images)` : ''}</span>
      <span>TTS today {b.ttsToday}/10</span>
    </div>
  )
}

/** Stage 3 — Cast & World: shot plan, characters, props, locations, heights; G3 (PRD §5, FR-13–FR-20). */
export default function CastStage({ project }) {
  if (project.flow === 'storybook' && project.gates?.g2?.approved) return <DirectorStage project={project} />
  return <ClassicCastStage project={project} />
}

function ClassicCastStage({ project }) {
  const g2 = project.gates?.g2?.approved
  const cast = useCast(project._id, { enabled: Boolean(g2) })
  const flow = useDirectorAction(project._id)
  const act = useCastAction(project._id)
  const [tab, setTab] = useState(() => localStorage.getItem('kv-cast-tab') ?? 'shots')
  const choose = (k) => {
    localStorage.setItem('kv-cast-tab', k)
    setTab(k)
  }

  if (!g2) {
    return (
      <section className="card empty">
        <p className="gu-title">પાત્રો</p>
        <p className="muted">Locked until the screenplay is approved (G2).</p>
        <Link className="btn alt sm" to={`/dashboard/p/${project._id}/screenplay`}>← Screenplay</Link>
      </section>
    )
  }
  if (cast.isPending) return <Loading label="Loading the cast…" />
  if (cast.error) return <ErrorNote error={cast.error} onRetry={() => cast.refetch()} />
  const c = cast.data

  if (!c.characters.length) {
    return (
      <section className="card empty">
        <p className="gu-title">પાત્રો</p>
        <p className="muted">Choose how this story is made. <b>Storybook flow</b> (Phase 3, like ભસ્માસુર): the Scene Director plans scenes and beats, each beat is one painted scene, cut out and animated. <b>Classic</b>: one sheet and pose frames per character, props and plates, composited per shot.</p>
        <div className="row">
          <button className="btn sm" disabled={flow.isPending} onClick={() => flow.mutate({ path: '/flow', body: { flow: 'storybook' } })}>Use the storybook flow</button>
          <button className="btn alt sm" disabled={act.isPending} onClick={() => act.mutate({ path: '/cast/init' })}>Set up the classic cast</button>
        </div>
        <ErrorNote error={act.error ?? flow.error} />
      </section>
    )
  }

  return (
    <div className="stage-body cast-stage">
      <div className="stage-intro">
        <p className="muted">Plan the shots, then make every image the video needs: one approved sheet per character, its pose frames (each <span className="mono">_b</span> is an edit of its <span className="mono">_a</span>), the props and one plate per location. Every slot can be regenerated, uploaded or copied as a prompt for another tool.</p>
        <Budget cast={c} />
        <ImageExchange projectId={project._id} />
      </div>
      <div className="tabs" role="tablist" aria-label="Cast & World">
        {TABS.map((t) => (
          <button key={t.key} role="tab" aria-selected={tab === t.key} className={tab === t.key ? 'on' : ''} onClick={() => choose(t.key)}>{t.label}</button>
        ))}
      </div>
      <div role="tabpanel" className="tab-panel">
        {tab === 'shots' && <ShotPlanTable project={project} cast={c} />}
        {tab === 'characters' && (
          <>
            {!c.shots.length && <p className="note warn">No shot plan yet: only the sheets and the idle frame (talk_a) are listed. Plan the shots to add the frames each character needs.</p>}
            <div className="card banners">
              <CostBanner projectId={project._id} scope="sheets" label="1 · Character sheets (2 seeds each)" cast={c} />
              <CostBanner projectId={project._id} scope="frames-a" label="2 · _a frames and singles (from the approved sheet)" cast={c} />
              <CostBanner projectId={project._id} scope="frames-b" label="3 · _b frames (edits of the approved _a)" cast={c} />
            </div>
            {c.characters.map((ch) => <CharacterCard key={ch.key} projectId={project._id} character={ch} cast={c} />)}
          </>
        )}
        {tab === 'props' && (
          <>
            <div className="card banners"><CostBanner projectId={project._id} scope="props" label="Props" cast={c} /></div>
            <div className="world-grid">{c.props.map((p) => <PropCard key={p.key} projectId={project._id} prop={p} cast={c} />)}</div>
          </>
        )}
        {tab === 'locations' && (
          <>
            <div className="card banners"><CostBanner projectId={project._id} scope="plates" label="Location plates (2048×768)" cast={c} /></div>
            {c.locations.map((l) => <LocationCard key={l.key} projectId={project._id} location={l} cast={c} />)}
          </>
        )}
        {tab === 'heights' && <HeightsPanel key={JSON.stringify(c.heights?.values)} projectId={project._id} cast={c} />}
      </div>
      <G3Bar project={project} cast={c} />
    </div>
  )
}
