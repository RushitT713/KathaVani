import { useState } from 'react'
import { useCastAction } from '../../../hooks/useCast'
import { ErrorNote } from '../common'
import AssetSlot from './AssetSlot'
import { slotStatus } from './slotUtils'
import PairFlip from './PairFlip'
import VoiceBible from './VoiceBible'

/** Character card (FR-15): locked description, sheet (2 seeds → pick), pose pairs with A/B flip, singles, voice. */
export default function CharacterCard({ projectId, character: c, cast }) {
  const act = useCastAction(projectId)
  const [edit, setEdit] = useState(null)
  const items = (cast.manifest?.items ?? []).filter((i) => i.owner === c.key && i.slot.startsWith('char:'))
  const itemOf = (slot) => items.find((i) => i.slot === slot)
  const frames = items.filter((i) => i.scope !== 'sheets').map((i) => i.slot.split(':').pop())
  const extra = (c.poses ?? []).map((p) => p.name).filter((n) => !frames.includes(n))
  const all = [...frames, ...extra]
  const pose = (n) => c.poses?.find((p) => p.name === n)
  const pairs = [...new Set(all.filter((n) => /_[ab]$/.test(n)).map((n) => n.slice(0, -2)))] // every pair the manifest needs (talk, walk, swim, run, laugh, bite…)
  const singles = all.filter((n) => !/_[ab]$/.test(n))
  const slotProps = (slot, label, value) => ({ projectId, slot, label, value, assets: cast.assets, job: cast.slotJobs?.[slot], item: itemOf(slot) })
  const approvedCount = items.filter((i) => i.status === 'approved').length

  const startEdit = () => setEdit({ visualDescription: c.visualDescription, signatureFeatures: c.signatureFeatures.join(', '), heightKey: c.heightKey, relHeight: c.relHeight })
  const save = () => {
    const body = {
      visualDescription: edit.visualDescription.trim(),
      signatureFeatures: edit.signatureFeatures.split(',').map((s) => s.trim()).filter(Boolean),
      heightKey: edit.heightKey.trim(),
      relHeight: Number(edit.relHeight),
    }
    act.mutate({ path: `/characters/${c.key}`, method: 'PATCH', body }, { onSuccess: () => setEdit(null) })
  }
  const hasImages = Boolean(c.sheet?.assetId)

  return (
    <article className="card cast-card" aria-labelledby={`char-${c.key}`}>
      <header className="row">
        <h3 id={`char-${c.key}`} className="gu-title">{c.name?.gu || c.key} <small>{c.name?.en}</small></h3>
        <span className="header-spacer" />
        <span className="mono small">{approvedCount}/{items.length} approved</span>
      </header>

      {!edit ? (
        <div className="cast-desc">
          <p>{c.visualDescription}</p>
          <p className="small muted">Signature features: {c.signatureFeatures.join(', ') || '–'} · height <span className="mono">{c.heightKey} = {c.relHeight}</span>{c.heightKey.endsWith('Length') ? ' (a length)' : ''}</p>
          <button className="link-btn" onClick={startEdit}>Edit description</button>
        </div>
      ) : (
        <div className="cast-edit">
          <label className="field"><span>Visual description (English, paintable as a white Warli silhouette)</span>
            <textarea rows={3} value={edit.visualDescription} onChange={(e) => setEdit({ ...edit, visualDescription: e.target.value })} />
          </label>
          <label className="field"><span>Signature features (comma-separated)</span>
            <input value={edit.signatureFeatures} onChange={(e) => setEdit({ ...edit, signatureFeatures: e.target.value })} />
          </label>
          <div className="row">
            <label className="field"><span>Height key</span><input value={edit.heightKey} onChange={(e) => setEdit({ ...edit, heightKey: e.target.value })} /></label>
            <label className="field"><span>Relative height (human = 1)</span><input type="number" step="0.05" min="0.05" value={edit.relHeight} onChange={(e) => setEdit({ ...edit, relHeight: e.target.value })} /></label>
          </div>
          {hasImages && edit.visualDescription.trim() !== c.visualDescription && <p className="note warn small">Saving a new description marks the sheet and every frame stale (they are kept until you regenerate or keep them).</p>}
          <div className="row">
            <button className="btn sm" disabled={act.isPending} onClick={save}>Save</button>
            <button className="link-btn" onClick={() => setEdit(null)}>Cancel</button>
          </div>
        </div>
      )}
      <ErrorNote error={act.error} />

      <div className="sheet-row">
        <AssetSlot {...slotProps(`char:${c.key}:sheet`, 'sheet', c.sheet)} showCutout={false} />
        <p className="small muted sheet-help">Two seeds are generated; pick one below the image, then approve it. Every frame is drawn from the approved sheet.</p>
      </div>

      {pairs.length > 0 && <span className="label">Pose pairs</span>}
      {pairs.map((p) => {
        const a = pose(`${p}_a`)
        const b = pose(`${p}_b`)
        const pa = a?.previewAssetId ? cast.assets?.[a.previewAssetId] : null
        const pb = b?.previewAssetId ? cast.assets?.[b.previewAssetId] : null
        const ok = slotStatus(a) !== 'missing' && slotStatus(b) !== 'missing'
        return (
          <div key={p} className="pair-row">
            <AssetSlot {...slotProps(`char:${c.key}:pose:${p}_a`, `${p}_a`, a)} compact />
            <AssetSlot {...slotProps(`char:${c.key}:pose:${p}_b`, `${p}_b`, b)} compact />
            {ok && pa && pb ? <PairFlip label={p} a={pa} b={pb} fps={p === 'walk' ? 6 : 8} /> : <p className="small muted flip-wait">A/B preview appears when both cut-outs exist.</p>}
            {b?.processing?.pair && <p className="small mono">box shared: {b.processing.pair.sameSize ? 'yes' : 'NO'} · IoU {b.processing.pair.iou} · centroid shift {b.processing.pair.centroidShiftPx} px</p>}
          </div>
        )
      })}
      {singles.length > 0 && <span className="label">Singles</span>}
      <div className="singles">
        {singles.map((n) => <AssetSlot key={n} {...slotProps(`char:${c.key}:pose:${n}`, n, pose(n))} compact />)}
      </div>

      <VoiceBible projectId={projectId} character={c} voices={cast.voices} assets={cast.assets} />
    </article>
  )
}
