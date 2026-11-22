import { useEffect, useRef, useState } from 'react'
import { useStoryboardAction, playUrl } from '../../../hooks/useStoryboard'
import { ErrorNote, StatusChip } from '../common'
import { ANCHORS, BEHAVIORS, MOODS, MOVES, POSES, SIZES, TRANSITIONS } from '../../../lib/shotOptions'
import { frameStatus } from './frameStatus'

const EDITABLE = ['shotSize', 'mood', 'camera', 'transition', 'cast', 'props']
const pick = (s) => Object.fromEntries(EDITABLE.map((k) => [k, structuredClone(s[k])]))
const off = (o) => ({ x: o?.x ?? 0, y: o?.y ?? 0 })

function Select({ label, value, options, onChange }) {
  return (
    <label className="field">
      <span>{label}</span>
      <select value={value ?? ''} onChange={(e) => onChange(e.target.value)}>
        {options.map((o) => <option key={o} value={o}>{o || '—'}</option>)}
      </select>
    </label>
  )
}

/** ←→↑↓ nudge (10 px; Shift = 50 px), flip, z ±. Offsets are px at 1080p. */
function Placement({ entry, onChange, flip = true }) {
  const o = off(entry.offset)
  const nudge = (dx, dy) => (e) => {
    const k = e.shiftKey ? 5 : 1
    onChange({ offset: { x: o.x + dx * k, y: o.y + dy * k } })
  }
  return (
    <div className="sb-place row small">
      <Select label="Anchor" value={entry.anchor} options={ANCHORS} onChange={(anchor) => onChange({ anchor })} />
      <div className="nudge" role="group" aria-label="Nudge (Shift = ×5)">
        <button className="btn alt sm" onClick={nudge(-10, 0)} aria-label="Nudge left">←</button>
        <button className="btn alt sm" onClick={nudge(10, 0)} aria-label="Nudge right">→</button>
        <button className="btn alt sm" onClick={nudge(0, -10)} aria-label="Nudge up">↑</button>
        <button className="btn alt sm" onClick={nudge(0, 10)} aria-label="Nudge down">↓</button>
        <span className="mono">{o.x},{o.y}</span>
        {(o.x || o.y) ? <button className="link-btn" onClick={() => onChange({ offset: { x: 0, y: 0 } })}>reset</button> : null}
      </div>
      {flip && <button className="btn alt sm" onClick={() => onChange({ facing: entry.facing === 'left' ? 'right' : 'left' })}>Flip (faces {entry.facing ?? 'right'})</button>}
      <span className="mono">z {entry.z ?? 0}</span>
      <button className="btn alt sm" onClick={() => onChange({ z: (entry.z ?? 0) - 1 })} aria-label="Send back">z−</button>
      <button className="btn alt sm" onClick={() => onChange({ z: (entry.z ?? 0) + 1 })} aria-label="Bring forward">z+</button>
    </div>
  )
}

function LineRow({ projectId, line }) {
  const act = useStoryboardAction(projectId)
  const [note, setNote] = useState(line.note ?? '')
  const file = useRef(null)
  const busy = act.isPending || Boolean(line.job && !line.job.pausedUntil)
  return (
    <li className="sb-line-row">
      <div className="row small">
        <button className="btn alt sm" onClick={() => playUrl(line.url)} disabled={!line.url}>▶ Play</button>
        <span className="label">{line.id} · {line.target} · {line.voiceName}</span>
        <span className="mono">{line.durationSec ? `${line.durationSec.toFixed(2)} s` : ''}</span>
        <span className="header-spacer" />
        {line.status === 'ready'
          ? <label className="small"><input type="checkbox" checked={line.approved} onChange={(e) => act.mutate({ path: `/lines/${line.id}/voice`, method: 'PATCH', body: { approved: e.target.checked } })} /> approved</label>
          : <StatusChip status={line.status === 'stale' ? 'stale' : 'locked'}>{line.job?.pausedUntil ? `paused until ${new Date(line.job.pausedUntil).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : line.status}</StatusChip>}
      </div>
      <p className="gu sb-text">{line.text}</p>
      <p className="muted small">{line.emotion} · {line.direction}{line.origin === 'uploaded' ? ' · uploaded take' : ''}</p>
      <div className="row small">
        <input className="sb-note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note for the voice, e.g. slower, more surprised" maxLength={300} aria-label={`Note for ${line.id}`} />
        <button className="btn sm" disabled={busy} onClick={() => act.mutate({ path: `/lines/${line.id}/voice`, body: { note: note.trim() || null } })}>Regenerate</button>
        <button className="btn alt sm" disabled={busy} onClick={() => file.current?.click()}>Upload…</button>
        <input ref={file} type="file" accept="audio/*" hidden onChange={(e) => {
          const f = e.target.files?.[0]
          if (!f) return
          const form = new FormData()
          form.append('audio', f)
          act.mutate({ path: `/lines/${line.id}/voice/upload`, form })
          e.target.value = ''
        }} />
      </div>
      <ErrorNote error={act.error} />
    </li>
  )
}

/** Side drawer for one shot (FR-25): re-pose, placement, size/mood/props, camera/transition, voice lines, approve. */
export default function ShotDrawer({ projectId, shot, lines, propKeys, onClose }) {
  const ref = useRef(null)
  const act = useStoryboardAction(projectId)
  const [draft, setDraft] = useState(() => pick(shot))
  const dirty = JSON.stringify(draft) !== JSON.stringify(pick(shot))

  useEffect(() => {
    const d = ref.current
    if (d && !d.open) d.showModal()
  }, [])

  const set = (patch) => setDraft({ ...draft, ...patch })
  const setCast = (i, patch) => set({ cast: draft.cast.map((c, j) => (j === i ? { ...c, ...patch } : c)) })
  const setProp = (i, patch) => set({ props: draft.props.map((p, j) => (j === i ? { ...p, ...patch } : p)) })
  const save = () => act.mutate({ path: `/shots/${shot.shotId}`, method: 'PATCH', body: { ...draft, cast: draft.cast.map((c) => ({ ...c, pose: c.pose || null, on: c.on || null })) } })
  const fs = frameStatus(shot)
  const freeProps = propKeys.filter((k) => !draft.props.some((p) => p.propKey === k))

  return (
    <dialog ref={ref} className="sb-drawer" onClose={onClose} aria-labelledby="sb-drawer-title">
      <header className="row">
        <h2 id="sb-drawer-title" className="mono">{shot.shotId}</h2>
        <span className="muted small">{shot.purpose} · {shot.locationKey} · {shot.seconds.toFixed(1)} s{shot.estimated ? ' est.' : ''}</span>
        <span className="header-spacer" />
        <button className="btn alt sm" onClick={() => ref.current?.close()} aria-label="Close">✕</button>
      </header>

      <div className="sb-drawer-frame">
        {shot.frameUrl ? <img src={shot.frameUrl} alt={`Key frame of ${shot.shotId}`} /> : <p className="muted">No key frame yet.</p>}
        <div className="row small">
          <StatusChip status={fs.status}>{fs.text}</StatusChip>
          {shot.frameMeta?.staging?.map((s) => <span key={s} className="chip">{s}</span>)}
          <span className="header-spacer" />
          <button className="btn sm" disabled={act.isPending || !shot.frameUrl || shot.stale || Boolean(shot.frameJob)} onClick={() => act.mutate({ path: `/shots/${shot.shotId}/approve`, body: { approved: !shot.approved } })}>{shot.approved ? 'Unapprove shot' : 'Approve shot'}</button>
        </div>
        {shot.frameMeta?.warnings?.length ? <div className="note warn small">{shot.frameMeta.warnings.join(' · ')}</div> : null}
      </div>

      <section>
        <h3 className="label">Shot</h3>
        <div className="row wrap">
          <Select label="Size" value={draft.shotSize} options={SIZES} onChange={(shotSize) => set({ shotSize })} />
          <Select label="Mood" value={draft.mood} options={MOODS} onChange={(mood) => set({ mood })} />
          <Select label="Camera" value={draft.camera?.move} options={MOVES} onChange={(move) => set({ camera: { ...draft.camera, move } })} />
          <Select label="Intensity" value={String(draft.camera?.intensity ?? 1)} options={['1', '2', '3']} onChange={(v) => set({ camera: { ...draft.camera, intensity: Number(v) } })} />
          <Select label="Transition" value={draft.transition} options={TRANSITIONS} onChange={(transition) => set({ transition })} />
        </div>
      </section>

      <section>
        <h3 className="label">Cast</h3>
        {draft.cast.length ? draft.cast.map((c, i) => (
          <div key={c.characterKey} className="sb-entry">
            <div className="row wrap">
              <b>{c.characterKey}</b>
              <Select label="Behaviour" value={c.behavior} options={BEHAVIORS} onChange={(behavior) => setCast(i, { behavior })} />
              <Select label="Pose" value={c.pose ?? ''} options={POSES} onChange={(pose) => setCast(i, { pose })} />
              <Select label="Rides on" value={c.on ?? ''} options={['', ...draft.cast.filter((x) => x.characterKey !== c.characterKey).map((x) => x.characterKey)]} onChange={(on) => setCast(i, { on })} />
            </div>
            <Placement entry={c} onChange={(patch) => setCast(i, patch)} />
          </div>
        )) : <p className="muted small">No characters in this shot.</p>}
      </section>

      <section>
        <h3 className="label">Props</h3>
        {draft.props.map((p, i) => (
          <div key={p.propKey} className="sb-entry">
            <div className="row"><b>{p.propKey}</b><span className="header-spacer" /><button className="link-btn danger" onClick={() => set({ props: draft.props.filter((_, j) => j !== i) })}>Remove</button></div>
            <Placement entry={p} flip={false} onChange={(patch) => setProp(i, patch)} />
          </div>
        ))}
        {freeProps.length > 0 && (
          <Select label="Add prop" value="" options={['', ...freeProps]} onChange={(k) => k && set({ props: [...draft.props, { propKey: k, anchor: 'center', z: 0, offset: { x: 0, y: 0 } }] })} />
        )}
      </section>

      <div className="row sb-save">
        <button className="btn" disabled={!dirty || act.isPending} onClick={save}>Save & recomposite</button>
        <button className="btn alt" disabled={!dirty} onClick={() => setDraft(pick(shot))}>Undo</button>
        <span className="muted small">Recompositing costs no image generation. A behaviour that needs new pose frames sends you back to Cast & World.</span>
      </div>
      <ErrorNote error={act.error} />

      <section>
        <h3 className="label">Voice lines</h3>
        {lines.length ? <ul className="plain">{lines.map((l) => <LineRow key={`${l.id}-${l.status}`} projectId={projectId} line={l} />)}</ul> : <p className="muted small">No line in this shot.</p>}
      </section>
    </dialog>
  )
}
