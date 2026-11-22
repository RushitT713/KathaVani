import { useState } from 'react'
import { useCastAction } from '../../../hooks/useCast'
import { ErrorNote } from '../common'
import { WALL } from './slotUtils'

const PX_PER_HUMAN = 110 // line-up scale (human = 1.0)
const PAD = 16 // cut-out previews carry 16 px of padding for the outline + shadow

/** Height table (PROMPTS §1.2), editable at G3. Render-time only: no image is regenerated. */
export default function HeightsPanel({ projectId, cast }) {
  const act = useCastAction(projectId)
  const h = cast.heights ?? { values: {}, sources: {} }
  const [draft, setDraft] = useState({})
  const dirty = Object.keys(draft).length > 0
  const value = (k) => draft[k] ?? h.values[k]

  const figures = [
    ...cast.characters.map((c) => {
      const p = c.poses?.find((x) => x.name === 'talk_a')
      return { key: c.key, hk: c.heightKey, asset: p?.previewAssetId ? cast.assets[p.previewAssetId] : null }
    }),
    ...cast.props.map((p) => ({ key: p.key, hk: p.heightKey, asset: p.image?.previewAssetId ? cast.assets[p.image.previewAssetId] : null })),
  ]
  const used = new Set(figures.map((f) => f.hk))

  return (
    <section className="card" aria-labelledby="heights-h">
      <h2 id="heights-h">Height table</h2>
      <p className="muted small">Sizes relative to a standing human (1.0). Keys ending in <span className="mono">Length</span> are widths. Every figure's base stands on the plate's ground line. Changing a value only affects rendering.</p>
      <div className="heights">
        <table className="mini-table">
          <thead><tr><th scope="col">Key</th><th scope="col">Value</th><th scope="col">From</th></tr></thead>
          <tbody>
            {Object.keys(h.values).filter((k) => used.has(k) || k === 'human').map((k) => (
              <tr key={k}>
                <th scope="row" className="mono">{k}</th>
                <td><input type="number" step="0.05" min="0.05" max="10" value={value(k)} aria-label={`${k} relative size`}
                  onChange={(e) => setDraft({ ...draft, [k]: Number(e.target.value) })} /></td>
                <td className="small muted">{draft[k] != null ? 'edited' : h.sources[k]}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="lineup" style={{ background: WALL.day }} aria-label="Line-up of approved cut-outs at their relative sizes">
          {figures.map((f) => {
            if (!f.asset) return <span key={f.key} className="lineup-missing mono small">{f.key}: no cut-out yet</span>
            const v = value(f.hk) ?? 1
            const isLength = f.hk.endsWith('Length')
            const inner = { w: f.asset.width - 2 * PAD, h: f.asset.height - 2 * PAD }
            const scale = isLength ? (v * PX_PER_HUMAN) / inner.w : (v * PX_PER_HUMAN) / inner.h
            return (
              <figure key={f.key} className="lineup-fig">
                <img src={f.asset.url} alt={`${f.key} at ${v}`} style={{ width: f.asset.width * scale, height: f.asset.height * scale, marginBottom: -PAD * scale }} />
                <figcaption className="mono small">{f.key} {v}</figcaption>
              </figure>
            )
          })}
          <i className="lineup-ground" aria-hidden="true" />
        </div>
      </div>
      <div className="row">
        <button className="btn alt sm" disabled={!dirty || act.isPending} onClick={() => act.mutate({ path: '/heights', method: 'PATCH', body: { values: draft } }, { onSuccess: () => setDraft({}) })}>Save heights</button>
        {dirty && <button className="link-btn" onClick={() => setDraft({})}>Discard</button>}
      </div>
      <ErrorNote error={act.error} />
    </section>
  )
}
