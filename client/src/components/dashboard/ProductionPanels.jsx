import { useState } from 'react'
import { currentAsset, downloadUrl, mediaUrl } from '../../services/production'

export function AssetCard({ kind, target, assets, jobs, work, upload, approve, children }) {
  const current = currentAsset(assets, kind, target)
  const asset = current || assets.find((a) => a.kind === kind && a.target === target)
  const pending = jobs.some((j) => j.kind === kind && j.target === target && ['queued', 'running'].includes(j.status))
  const audio = ['line', 'audition'].includes(kind)
  return <div className="asset-card">
    {children}
    {asset && (audio ? <audio controls src={mediaUrl(asset.url)} /> : <img className="production-image" src={mediaUrl(asset.url)} alt={`${kind} reference`} />)}
    {current?.art_review && <div className="note" aria-label="Visual review">
      {current.correction_unavailable && <p>The correction attempt was unavailable. The first version is shown.</p>}
      {current.art_review.status === 'passed' ? 'Visual check passed' : <><strong>{current.approved ? 'Accepted after review' : 'Check this image'}</strong>
        <ul>{current.art_review.issues.map((issue, i) => <li key={i}>{issue}</li>)}</ul>
        {current.art_review.correction && <p>Next generation: {current.art_review.correction}</p>}</>}
    </div>}
    {asset?.stale && <p className="note">Previous version — regenerate for current inputs.</p>}
    {pending && <p role="status" className="note">Generation queued or running…</p>}
    <div className="row">
      <button className="btn sm" disabled={pending} onClick={() => work(kind, target, Boolean(current))}>{current ? 'Regenerate' : 'Generate'}</button>
      {kind !== 'audition' && <label className="btn alt sm upload-label">Upload replacement
        <input type="file" accept={audio ? 'audio/*' : 'image/*'} disabled={pending} onChange={(e) => { if (e.target.files[0]) upload(kind, target, e.target.files[0]); e.target.value = '' }} />
      </label>}
      {current && (['character', 'location'].includes(kind) || (kind === 'shot' && current.art_review && current.art_review.status !== 'passed')) && <button className="btn alt sm" disabled={current.approved} onClick={() => approve(current.id)}>{current.approved ? 'Approved' : 'Approve ' + kind}</button>}
    </div>
    {assets.filter((a) => a.kind === kind && a.target === target).length > 1 && <details><summary>Previous versions</summary>
      {assets.filter((a) => a.kind === kind && a.target === target).slice(1).map((a) => <p key={a.id}><a target="_blank" rel="noreferrer" href={mediaUrl(a.url)}>Open version from {new Date(a.created_at).toLocaleString()}</a></p>)}
    </details>}
  </div>
}

export function CastPanel({ p, run, ...props }) {
  const script = p.approved_script
  return <>
    <p className="note">Approve each character’s appearance before generating shots. All artwork follows the fixed Pattachitra–Kalamkari brief.</p>
    {script.speakers.filter((s) => s.visible && !s.id.toLowerCase().includes('narr') && !s.name.includes('કથાકાર')).map((speaker) => (
      <div className="plate" key={speaker.id}>
        <h3>{speaker.name}</h3>
        <CharacterDescription key={p.revision} speaker={speaker} script={script} run={run} />
        <AssetCard {...props} kind="character" target={speaker.id} />
      </div>
    ))}
  </>
}

function CharacterDescription({ speaker, script, run }) {
  const [appearance, setAppearance] = useState(speaker.appearance || '')
  return <><label>Appearance (age, features, exact clothing colours)<textarea value={appearance} onChange={(e) => setAppearance(e.target.value)} /></label>
    {appearance !== speaker.appearance && <button className="btn alt sm" onClick={() => run('approve', { script: { ...script, speakers: script.speakers.map((s) => s.id === speaker.id ? { ...s, appearance } : s) } })}>Save appearance</button>}</>
}

export function FramesPanel({ p, save, ...props }) {
  const locations = [...new Set(p.shots.map((shot) => shot.location))]
  return <>
    <ShotPlanEditor key={p.revision} p={p} save={save} />
    <details open><summary>Location references</summary>
      <div className="grid">{locations.map((location) => <div className="plate" key={location}>
        <h3>{location}</h3><p>{p.shots.find((s) => s.location === location)?.location_description}</p>
        <AssetCard {...props} kind="location" target={location} />
      </div>)}</div>
    </details>
    {p.shots.map((shot, index) => <div className="plate" key={shot.id}>
      <h3>Shot {index + 1} · {shot.location}</h3>
      <p><strong>{shot.framing}</strong> · {shot.action}</p>
      <p className="note">{shot.purpose}</p>
      {shot.line_ids.length > 0 && <details><summary>Spoken lines in this shot</summary>{shot.line_ids.map(id => {
        const line = p.approved_script.beats.find(b => b.id === shot.beat_id)?.lines.find(l => l.id === id)
        return line && <p key={id} lang="gu">{p.approved_script.speakers.find(s => s.id === line.speaker_id)?.name} · {line.text}</p>
      })}</details>}
      {p.artwork_version >= 4 && <div className="row">{[...shot.character_ids.map(id => ['character', id]), ['location', shot.location]].map(([kind, target]) => {
        const ref = currentAsset(props.assets, kind, target)
        return ref?.approved && <figure key={kind + target}><img width="96" src={mediaUrl(ref.url)} alt={target} /><figcaption>{kind === 'location' ? (p.artwork_version >= 5 && shot.character_ids.length ? target + ' · setting guide' : target) : p.approved_script.speakers.find(s => s.id === target)?.name}</figcaption></figure>
      })}</div>}
      <ShotEditor key={p.revision} shot={shot} p={p} save={save} />
      <AssetCard {...props} kind="shot" target={shot.id} />
    </div>)}
  </>
}

function ShotPlanEditor({ p, save }) {
  const [shots, setShots] = useState(p.shots)
  const change = (index, patch) => setShots(shots.map((s, at) => at === index ? { ...s, ...patch } : s))
  const reorder = (index, delta) => {
    const other = index + delta
    if (other < 0 || other >= shots.length) return
    const result = [...shots]
    ;[result[index], result[other]] = [result[other], result[index]]
    setShots(result)
  }
  return <details className="plate"><summary>Edit shot order and line assignments</summary>
    <p className="note">Keep beat order and assign every line once in screenplay order. Save the complete plan after splitting or moving lines.</p>
    {shots.map((shot, index) => <fieldset key={shot.id}><legend>Shot {index + 1}</legend>
      <label>Beat<select value={shot.beat_id} onChange={(e) => change(index, { beat_id: e.target.value })}>{p.approved_script.beats.map((b) => <option key={b.id} value={b.id}>{b.action}</option>)}</select></label>
      <label>Action<textarea value={shot.action} onChange={(e) => change(index, { action: e.target.value })} /></label>
      <label>Ordered line IDs<input value={shot.line_ids.join(', ')} onChange={(e) => change(index, { line_ids: e.target.value.split(',').map((v) => v.trim()).filter(Boolean) })} /></label>
      <div className="row"><button className="btn alt sm" disabled={!index} onClick={() => reorder(index, -1)}>Move up</button>
        <button className="btn alt sm" disabled={index === shots.length - 1} onClick={() => reorder(index, 1)}>Move down</button>
        <button className="btn alt sm" onClick={() => setShots(shots.flatMap((s, at) => at === index ? [s, { ...s, id: crypto.randomUUID(), line_ids: [] }] : [s]))}>Split shot</button>
        <button className="btn alt sm" onClick={() => setShots(shots.filter((s) => s.id !== shot.id))}>Remove shot</button>
      </div>
    </fieldset>)}
    <button className="btn" onClick={() => save({ shots })}>Save complete shot plan</button>
  </details>
}

function ShotEditor({ shot, p, save }) {
  const [draft, setDraft] = useState(shot)
  const change = (field, value) => setDraft({ ...draft, [field]: value })
  return <details><summary>Edit shot and camera</summary>
    {['framing', 'action', 'location', 'location_description', 'props', 'continuity'].map((field) => <label key={field}>{field.replaceAll('_', ' ')}
      <textarea value={draft[field] || ''} onChange={(e) => change(field, e.target.value)} /></label>)}
    <label>Visible characters<select multiple value={draft.character_ids} onChange={(e) => change('character_ids', [...e.target.selectedOptions].map((o) => o.value))}>
      {p.approved_script.speakers.filter((s) => s.visible).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
    </select></label>
    <label>Line IDs in playback order<input value={draft.line_ids.join(', ')} onChange={(e) => change('line_ids', e.target.value.split(',').map((s) => s.trim()).filter(Boolean))} /></label>
    <p className="note">Available lines in this beat: {p.approved_script.beats.find((b) => b.id === shot.beat_id)?.lines.map((l) => `${l.id} (${l.text})`).join(' · ')}</p>
    <label>Camera<select value={draft.camera} onChange={(e) => change('camera', e.target.value)}>{['hold', 'pan', 'push-in', 'pullback'].map((v) => <option key={v}>{v}</option>)}</select></label>
    <div className="row">{['hold_seconds', 'pause_before', 'pause_after'].map((field) => <label key={field}>{field.replaceAll('_', ' ')}<input type="number" min={0} step={0.1} value={draft[field]} onChange={(e) => change(field, Number(e.target.value))} /></label>)}</div>
    <button className="btn alt sm" onClick={() => save({ shots: p.shots.map((s) => s.id === shot.id ? draft : s) })}>Save shot</button>
  </details>
}

export function VoicesPanel({ p, run, ...props }) {
  const script = p.approved_script
  return <>{script.speakers.filter((s) => script.beats.some((b) => b.lines.some((l) => l.speaker_id === s.id))).map((speaker) => <div className="plate" key={speaker.id}>
    <h3>{speaker.name}</h3>
    <VoiceEditor key={p.revision} speaker={speaker} script={script} run={run} />
    <AssetCard {...props} kind="audition" target={speaker.id}><p className="note">Audition the first line before generating the full performance.</p></AssetCard>
    {script.beats.flatMap((beat) => beat.lines).filter((l) => l.speaker_id === speaker.id).map((line) => <AssetCard key={line.id} {...props} kind="line" target={line.id}>
      <p lang="gu">{line.text}</p><p className="note">{line.direction}</p>
    </AssetCard>)}
  </div>)}</>
}

function VoiceEditor({ speaker, script, run }) {
  const narrator = !speaker.visible || speaker.id.toLowerCase().includes('narr') || speaker.name.includes('કથાકાર')
  const index = script.speakers.filter((s) => s.visible && !s.id.toLowerCase().includes('narr') && !s.name.includes('કથાકાર')).findIndex((s) => s.id === speaker.id)
  const defaultVoice = narrator ? 'Sulafat' : ['Puck', 'Algenib', 'Kore', 'Charon', 'Aoede', 'Fenrir', 'Leda', 'Orus'][Math.max(0, index) % 8]
  const choices = ['Sulafat', 'Puck', 'Algenib', 'Kore', 'Charon', 'Aoede', 'Fenrir', 'Leda', 'Orus']
  const [voice, setVoice] = useState(choices.includes(speaker.voice) ? speaker.voice : defaultVoice)
  const [direction, setDirection] = useState(speaker.direction)
  return <><label>Voice<select value={voice} onChange={(e) => setVoice(e.target.value)}>{['Sulafat', 'Puck', 'Algenib', 'Kore', 'Charon', 'Aoede', 'Fenrir', 'Leda', 'Orus'].map((v) => <option key={v}>{v}</option>)}</select></label>
    <label>Performance direction<textarea value={direction} onChange={(e) => setDirection(e.target.value)} /></label>
    <button className="btn alt sm" onClick={() => run('approve', { script: { ...script, speakers: script.speakers.map((s) => s.id === speaker.id ? { ...s, voice, direction } : s) } })}>Save voice settings</button>
  </>
}

export function SoundPanel({ p, save, library, uploadSound }) {
  return <div className="plate">
    <h3>Music, ambience and effects</h3>
    <details><summary>Add to reusable sound library</summary>
      <form onSubmit={async (e) => { e.preventDefault(); const form = e.currentTarget; if (await uploadSound(new FormData(form))) form.reset() }}>
        <label>Title<input required name="title" /></label>
        <label>Category<select name="category"><option value="music">Music</option><option value="ambience">Ambience</option><option value="effect">Effect</option></select></label>
        <label>Tags<input name="tags" placeholder="river, water, forest" /></label>
        <label>Licence<input required name="licence" placeholder="Licence or source URL" /></label>
        <label>Required attribution<textarea name="attribution" /></label>
        <label>Audio file<input required name="file" type="file" accept="audio/*" /></label>
        <button className="btn sm">Upload sound</button>
      </form>
    </details>
    {library.length > 0 && <details><summary>Library ({library.length})</summary>{library.map((sound) => <div key={sound.id}><p>{sound.title} · {sound.category} · {sound.licence}</p><audio controls src={mediaUrl(sound.url)} /></div>)}</details>}
    {p.shots.map((shot, index) => <SoundCue key={`${shot.id}:${p.revision}`} shot={shot} index={index} p={p} save={save} library={library} />)}
  </div>
}

function SoundCue({ shot, index, p, save, library }) {
  const existing = p.sound_placements.filter((s) => s.shot_id === shot.id)
  const [placements, setPlacements] = useState(existing)
  const [omit, setOmit] = useState(shot.omit_sound)
  const terms = shot.sound.toLowerCase().split(/\W+/).filter((t) => t.length > 3)
  const suggestions = library.filter((s) => terms.some((t) => `${s.tags} ${s.title} ${s.category}`.toLowerCase().includes(t)))
  const patch = (id, field, value) => setPlacements(placements.map((s) => s.id === id ? { ...s, [field]: value } : s))
  return <fieldset>
    <legend>Shot {index + 1}</legend><p>{shot.sound || 'No sound cue requested.'}</p>
    {!!shot.sound && !existing.length && !shot.omit_sound && <p className="note">Select sounds or omit this cue before export.</p>}
    {suggestions.length > 0 && <p className="note">Suggested matches: {suggestions.map((s) => s.title).join(', ')}</p>}
    {placements.map((placement) => <div className="sound-placement" key={placement.id}>
      <label>Sound<select value={placement.library_id} onChange={(e) => patch(placement.id, 'library_id', e.target.value)}>{library.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}</select></label>
      <label>Anchor<select value={placement.anchor} onChange={(e) => patch(placement.id, 'anchor', e.target.value)}>{['start', 'end', 'offset'].map((v) => <option key={v}>{v}</option>)}</select></label>
      <div className="row">{['offset', 'gain_db', 'fade_in', 'fade_out'].map((field) => <label key={field}>{field.replaceAll('_', ' ')}<input type="number" step={0.1} value={placement[field]} onChange={(e) => patch(placement.id, field, Number(e.target.value))} /></label>)}</div>
      <label><input type="checkbox" checked={placement.loop} onChange={(e) => patch(placement.id, 'loop', e.target.checked)} /> Loop within this shot</label>
      <button className="btn alt sm" onClick={() => setPlacements(placements.filter((s) => s.id !== placement.id))}>Remove sound</button>
    </div>)}
    <div className="row">
      <button className="btn alt sm" disabled={!library.length} onClick={() => setPlacements([...placements, { id: crypto.randomUUID(), shot_id: shot.id, library_id: suggestions[0]?.id || library[0].id, anchor: 'start', offset: 0, gain_db: -18, fade_in: .2, fade_out: .4, loop: false }])}>Add sound</button>
      <label><input type="checkbox" checked={omit} onChange={(e) => setOmit(e.target.checked)} /> Omit unmatched cue</label>
      <button className="btn sm" onClick={() => save({ shots: p.shots.map((s) => s.id === shot.id ? { ...s, omit_sound: omit } : s), sound_placements: [...p.sound_placements.filter((s) => s.shot_id !== shot.id), ...placements] })}>Save sound placement</button>
    </div>
  </fieldset>
}

export function ExportPanel({ p, assets, jobs, work, approve, upload }) {
  const preview = currentAsset(assets, 'preview', 'preview')
  const previous = preview || assets.find((a) => a.kind === 'preview')
  const exported = currentAsset(assets, 'export', 'export')
  const rendering = jobs.some((j) => ['preview', 'export'].includes(j.kind) && ['queued', 'running'].includes(j.status))
  const download = () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(p, null, 2)], { type: 'application/json' }))
    const a = document.createElement('a'); a.href = url; a.download = 'kathavani-production.json'; a.click(); URL.revokeObjectURL(url)
  }
  return <div className="plate">
    {previous && <><video controls className="production-video" src={mediaUrl(previous.url)}><track kind="subtitles" /></video>
      <p>Duration {previous.duration?.toFixed(1)} seconds · target {p.target_seconds} seconds</p>
      {!preview && <p className="note">Previous preview — render again to include current changes.</p>}</>}
    <div className="row">
      <button className="btn" disabled={rendering} onClick={() => work('preview', 'preview', Boolean(preview))}>{rendering ? 'Render queued or running…' : 'Render preview'}</button>
      {preview && <button className="btn alt" disabled={preview.approved} onClick={() => approve(preview.id)}>{preview.approved ? 'Preview approved' : 'Approve preview'}</button>}
      <button className="btn" disabled={!preview?.approved || rendering} onClick={() => work('export', 'export')}>Build YouTube package</button>
      <button className="btn alt" onClick={download}>Download project</button>
    </div>
    <label className="btn alt sm upload-label">Replace thumbnail<input type="file" accept="image/*" onChange={(e) => { if (e.target.files[0]) upload('thumbnail', 'thumbnail', e.target.files[0]); e.target.value = '' }} /></label>
    {exported && <><p>Export ready</p><div className="row"><a className="btn" href={downloadUrl(exported, 'package')}>Download YouTube package</a>
      <a className="btn alt" href={downloadUrl(exported, 'video')}>MP4</a>
      {Object.keys(exported.files).filter((name) => name !== 'package').map((name) => <a className="btn alt sm" key={name} href={downloadUrl(exported, name)}>{name}</a>)}
    </div><img className="production-image" alt="YouTube thumbnail" src={mediaUrl(exported.files.thumbnail)} /></>}
  </div>
}
