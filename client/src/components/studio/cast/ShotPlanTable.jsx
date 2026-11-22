import { useMemo, useState } from 'react'
import { useCastAction } from '../../../hooks/useCast'
import { useJobs, isActive } from '../../../hooks/useJobs'
import { hashOf } from '../../../lib/api'
import { ErrorNote, JobLine } from '../common'

const PURPOSES = ['establishing', 'dialogue', 'travel', 'transition']
const SIZES = ['wide', 'medium', 'close']
const MOODS = ['day', 'drama', 'night']
const MOVES = ['hold', 'push-in', 'pull-out', 'pan-left', 'pan-right']
const TRANSITIONS = ['cut', 'dissolve', 'dip-black']
const ANCHORS = ['left', 'center-left', 'center', 'center-right', 'right']
const BEHAVIORS = ['idle', 'talk', 'walk_in', 'walk_out', 'hop', 'tremble', 'sink', 'jab', 'swim', 'laugh', 'bite']
const POSES = ['', 'happy', 'angry', 'sad', 'sit', 'caught', 'eat']
const EDITABLE = ['purpose', 'locationKey', 'shotSize', 'mood', 'props', 'cast', 'camera', 'transition']

const pick = (s) => Object.fromEntries(EDITABLE.map((k) => [k, structuredClone(s[k])]))

function Select({ value, options, onChange, label }) {
  return (
    <select value={value ?? ''} onChange={(e) => onChange(e.target.value)} aria-label={label}>
      {options.map((o) => <option key={o} value={o}>{o || '—'}</option>)}
    </select>
  )
}

function ShotRow({ projectId, shot, lines, characters, props, locations }) {
  const act = useCastAction(projectId)
  const [draft, setDraft] = useState(() => pick(shot))
  const dirty = JSON.stringify(draft) !== JSON.stringify(pick(shot))
  const set = (patch) => setDraft({ ...draft, ...patch })
  const setCast = (i, patch) => set({ cast: draft.cast.map((c, j) => (j === i ? { ...c, ...patch } : c)) })
  const setProp = (i, patch) => set({ props: draft.props.map((p, j) => (j === i ? { ...p, ...patch } : p)) })
  const missingChars = characters.filter((c) => !draft.cast.some((x) => x.characterKey === c.key))
  const missingProps = props.filter((p) => !draft.props.some((x) => x.propKey === p.key))
  const save = () => act.mutate({ path: `/shots/${shot.shotId}`, method: 'PATCH', body: { ...draft, cast: draft.cast.map((c) => ({ ...c, pose: c.pose || null, on: c.on || null })) } })

  return (
    <tr className={dirty ? 'dirty' : ''}>
      <th scope="row" className="mono">{shot.shotId}</th>
      <td className="shot-lines">
        {shot.lineIds.length ? shot.lineIds.map((id) => (
          <div key={id}><span className="mono small">{id} {lines.get(id)?.speaker}</span> <span className="gu">{lines.get(id)?.text}</span></div>
        )) : <span className="muted small">no lines</span>}
      </td>
      <td>
        <Select label="Purpose" value={draft.purpose} options={PURPOSES} onChange={(v) => set({ purpose: v })} />
        <Select label="Location" value={draft.locationKey} options={locations.map((l) => l.key)} onChange={(v) => set({ locationKey: v })} />
        <div className="row tight">
          <Select label="Shot size" value={draft.shotSize} options={SIZES} onChange={(v) => set({ shotSize: v })} />
          <Select label="Mood" value={draft.mood} options={MOODS} onChange={(v) => set({ mood: v })} />
        </div>
        <div className="row tight">
          <Select label="Camera" value={draft.camera.move} options={MOVES} onChange={(v) => set({ camera: { ...draft.camera, move: v } })} />
          <Select label="Camera intensity" value={String(draft.camera.intensity)} options={['1', '2', '3']} onChange={(v) => set({ camera: { ...draft.camera, intensity: Number(v) } })} />
        </div>
        <Select label="Transition" value={draft.transition} options={TRANSITIONS} onChange={(v) => set({ transition: v })} />
      </td>
      <td className="shot-cast">
        {draft.cast.map((c, i) => (
          <div key={c.characterKey} className="cast-entry">
            <b className="mono small">{c.characterKey}</b>
            <Select label={`${c.characterKey} behaviour`} value={c.behavior} options={BEHAVIORS} onChange={(v) => setCast(i, { behavior: v, pose: ['idle', 'jab', 'hop'].includes(v) ? c.pose : null })} />
            {['idle', 'jab', 'hop'].includes(c.behavior) && <Select label={`${c.characterKey} pose`} value={c.pose ?? ''} options={POSES} onChange={(v) => setCast(i, { pose: v || null })} />}
            <Select label={`${c.characterKey} anchor`} value={c.anchor} options={ANCHORS} onChange={(v) => setCast(i, { anchor: v })} />
            <Select label={`${c.characterKey} facing`} value={c.facing} options={['left', 'right']} onChange={(v) => setCast(i, { facing: v })} />
            {draft.cast.length > 1 && <Select label={`${c.characterKey} rides on`} value={c.on ?? ''} options={['', ...draft.cast.filter((x) => x.characterKey !== c.characterKey).map((x) => x.characterKey)]} onChange={(v) => setCast(i, { on: v || null })} />}
            <button className="link-btn danger" aria-label={`Remove ${c.characterKey}`} onClick={() => set({ cast: draft.cast.filter((_, j) => j !== i) })}>✕</button>
          </div>
        ))}
        {missingChars.length > 0 && (
          <Select label="Add a character" value="" options={['', ...missingChars.map((c) => c.key)]}
            onChange={(k) => k && set({ cast: [...draft.cast, { characterKey: k, behavior: 'idle', pose: null, anchor: 'center', facing: 'right', z: 1, offset: { x: 0, y: 0 } }] })} />
        )}
      </td>
      <td className="shot-cast">
        {draft.props.map((p, i) => (
          <div key={p.propKey} className="cast-entry">
            <b className="mono small">{p.propKey}</b>
            <Select label={`${p.propKey} anchor`} value={p.anchor} options={ANCHORS} onChange={(v) => setProp(i, { anchor: v })} />
            <button className="link-btn danger" aria-label={`Remove ${p.propKey}`} onClick={() => set({ props: draft.props.filter((_, j) => j !== i) })}>✕</button>
          </div>
        ))}
        {missingProps.length > 0 && (
          <Select label="Add a prop" value="" options={['', ...missingProps.map((p) => p.key)]}
            onChange={(k) => k && set({ props: [...draft.props, { propKey: k, anchor: 'right', z: 0, offset: { x: 0, y: 0 } }] })} />
        )}
      </td>
      <td>
        {dirty && <button className="btn sm" disabled={act.isPending} onClick={save}>Save</button>}
        {dirty && <button className="link-btn" onClick={() => setDraft(pick(shot))}>Undo</button>}
        <ErrorNote error={act.error} />
      </td>
    </tr>
  )
}

/** Shot plan (FR-13): LLM plan, code-checked (dialogue holds the camera), editable row by row. */
export default function ShotPlanTable({ project, cast }) {
  const act = useCastAction(project._id)
  const jobs = useJobs(project._id)
  const job = jobs.data?.find((j) => j.type === 'shotplan.generate') ?? null
  const lines = useMemo(() => {
    const speakers = new Map((project.screenplay?.speakers ?? []).map((s) => [s.id, s.characterKey]))
    return new Map((project.screenplay?.beats ?? []).flatMap((b) => b.lines).map((l) => [l.id, { text: l.text, speaker: speakers.get(l.speakerId) }]))
  }, [project.screenplay])
  const checks = cast.shotplan?.checks
  const shots = cast.shots ?? []

  return (
    <section className="card" aria-labelledby="shotplan-h">
      <div className="row">
        <h2 id="shotplan-h">Shot plan</h2>
        {project.stale?.shotplan && <span className="chip chip-stale">stale: the screenplay changed</span>}
        <span className="header-spacer" />
        <button className={`btn sm ${shots.length ? 'alt' : ''}`} disabled={isActive(job)} onClick={() => act.mutate({ path: '/shotplan' })}>
          {shots.length ? 'Re-plan shots' : 'Plan shots'}
        </button>
      </div>
      <p className="muted small">1–2 lines per shot. The camera holds in dialogue; it pans or pushes only on establishing, travel and transition shots (enforced on save). Re-planning keeps the old plan archived.</p>
      <JobLine job={job} />
      <ErrorNote error={act.error} />
      {checks && (checks.errors?.length > 0 || checks.warnings?.length > 0 || checks.fixes?.length > 0) && (
        <details className="checks">
          <summary className="small">{checks.errors?.length ?? 0} errors · {checks.warnings?.length ?? 0} warnings · {checks.fixes?.length ?? 0} automatic fixes</summary>
          <ul className="plain small">
            {checks.errors?.map((e) => <li key={e} className="err-text">{e}</li>)}
            {checks.warnings?.map((e) => <li key={e} className="warn-text">{e}</li>)}
            {checks.fixes?.map((e) => <li key={e} className="muted">fixed: {e}</li>)}
          </ul>
        </details>
      )}
      {shots.length === 0 ? (
        <p className="empty muted">No shot plan yet. It decides which poses, props and plates the cast needs.</p>
      ) : (
        <div className="table-wrap">
          <table className="shot-table">
            <thead><tr><th scope="col">#</th><th scope="col">Lines</th><th scope="col">Shot</th><th scope="col">Cast</th><th scope="col">Props</th><th scope="col"><span className="sr-only">Save</span></th></tr></thead>
            <tbody>
              {shots.map((s) => (
                <ShotRow key={`${s.shotId}-${hashOf(s)}`} projectId={project._id} shot={s} lines={lines} characters={cast.characters} props={cast.props} locations={cast.locations} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
