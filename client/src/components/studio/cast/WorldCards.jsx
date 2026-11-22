import { useState } from 'react'
import { useCastAction } from '../../../hooks/useCast'
import { ErrorNote } from '../common'
import AssetSlot from './AssetSlot'
import { WALL } from './slotUtils'

/** Prop card (FR-17b): description, size, height key; one image + cut-out (its own ground stroke removed). */
export function PropCard({ projectId, prop: p, cast }) {
  const act = useCastAction(projectId)
  const [edit, setEdit] = useState(null)
  const slot = `prop:${p.key}`
  const item = cast.manifest?.items?.find((i) => i.slot === slot)
  return (
    <article className="card cast-card world-card" aria-labelledby={`prop-${p.key}`}>
      <header className="row">
        <h3 id={`prop-${p.key}`} className="mono">{p.key}</h3>
        <span className="header-spacer" />
        {item && !item.required && <span className="chip chip-locked">not in the shot plan</span>}
      </header>
      {!edit ? (
        <div className="cast-desc">
          <p>{p.description}</p>
          <p className="small muted">{p.size} · height <span className="mono">{p.heightKey} = {p.relHeight}</span></p>
          <button className="link-btn" onClick={() => setEdit({ description: p.description, size: p.size })}>Edit</button>
        </div>
      ) : (
        <div className="cast-edit">
          <label className="field"><span>Description (one object)</span><textarea rows={2} value={edit.description} onChange={(e) => setEdit({ ...edit, description: e.target.value })} /></label>
          <label className="field"><span>Shape</span>
            <select value={edit.size} onChange={(e) => setEdit({ ...edit, size: e.target.value })}><option value="tall">tall (768×1024)</option><option value="wide">wide (1024×768)</option></select>
          </label>
          <div className="row">
            <button className="btn sm" disabled={act.isPending} onClick={() => act.mutate({ path: `/props/${p.key}`, method: 'PATCH', body: { description: edit.description.trim(), size: edit.size } }, { onSuccess: () => setEdit(null) })}>Save</button>
            <button className="link-btn" onClick={() => setEdit(null)}>Cancel</button>
          </div>
        </div>
      )}
      <ErrorNote error={act.error} />
      <AssetSlot projectId={projectId} slot={slot} label="image" value={p.image} assets={cast.assets} job={cast.slotJobs?.[slot]} item={item} />
    </article>
  )
}

/** Location card (FR-17): description, band, one plate, detected ground line, preview in each mood colour. */
export function LocationCard({ projectId, location: l, cast }) {
  const act = useCastAction(projectId)
  const [edit, setEdit] = useState(null)
  const slot = `loc:${l.key}:plate`
  const item = cast.manifest?.items?.find((i) => i.slot === slot)
  const plate = l.plate ?? {}
  const moods = ['day', 'drama', 'night'].map((m) => [m, plate.moodPreviews?.[m] ? cast.assets?.[plate.moodPreviews[m]] : null])
  const gl = plate.groundLine
  return (
    <article className="card cast-card world-card wide" aria-labelledby={`loc-${l.key}`}>
      <header className="row">
        <h3 id={`loc-${l.key}`} className="gu-title">{l.name || l.key} <small className="mono">{l.key}</small></h3>
        <span className="header-spacer" />
        <span className="chip chip-active">{l.band}</span>
        {item && !item.required && <span className="chip chip-locked">not in the shot plan</span>}
      </header>
      {!edit ? (
        <div className="cast-desc">
          <p>{l.description}</p>
          <button className="link-btn" onClick={() => setEdit({ description: l.description, band: l.band })}>Edit</button>
        </div>
      ) : (
        <div className="cast-edit">
          <label className="field"><span>Description</span><textarea rows={2} value={edit.description} onChange={(e) => setEdit({ ...edit, description: e.target.value })} /></label>
          <label className="field"><span>Band below the ground line</span>
            <select value={edit.band} onChange={(e) => setEdit({ ...edit, band: e.target.value })}>
              <option value="river">river (wavy lines)</option><option value="field">field (short strokes)</option><option value="path">path (scattered dots)</option>
            </select>
          </label>
          <p className="small muted">The plate holds only the ground line, this band and a few grass tufts. Huts and trees are props.</p>
          <div className="row">
            <button className="btn sm" disabled={act.isPending} onClick={() => act.mutate({ path: `/locations/${l.key}`, method: 'PATCH', body: edit }, { onSuccess: () => setEdit(null) })}>Save</button>
            <button className="link-btn" onClick={() => setEdit(null)}>Cancel</button>
          </div>
        </div>
      )}
      <ErrorNote error={act.error} />
      <AssetSlot projectId={projectId} slot={slot} label="plate" value={plate} assets={cast.assets} job={cast.slotJobs?.[slot]} item={item} showCutout={false} />
      {plate.assetId && (
        <div className="plate-info small">
          <span className="mono">
            ground line: {gl ? (gl.found ? `row ${gl.y} (${Math.round(gl.frac * 100)} %)` : 'not found') : 'pending (worker)'}
            {plate.frame ? ` · frame: ${plate.frame.hasFrame ? `trimmed (${Object.entries(plate.frame.insets).filter(([, v]) => v).map(([k, v]) => `${k} ${v}px`).join(', ')})` : 'none'}` : ''}
          </span>
          {gl && !gl.found && <span className="warn-text"> The compositor needs a ground line: regenerate, or upload a plate with a clear straight one.</span>}
        </div>
      )}
      {moods.some(([, a]) => a) && (
        <div className="moods">
          {moods.map(([m, a]) => a && (
            <figure key={m}>
              <div className="mood-img" style={{ background: WALL[m] }}>
                <img src={a.url} alt={`${l.key} plate on the ${m} wall`} loading="lazy" />
                {gl?.found && <i className="ground-mark" style={{ top: `${gl.frac * 100}%` }} aria-hidden="true" />}
              </div>
              <figcaption className="mono small">{m}</figcaption>
            </figure>
          ))}
        </div>
      )}
    </article>
  )
}
