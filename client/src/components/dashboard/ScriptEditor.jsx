import { useState } from 'react'

const id = () => crypto.randomUUID()
function move(items, index, offset) {
  const copy = [...items]
  const target = index + offset
  if (target < 0 || target >= copy.length) return copy
  ;[copy[index], copy[target]] = [copy[target], copy[index]]
  return copy
}

export default function ScriptEditor({ initial, busy, run, approved }) {
  const [script, setScript] = useState(initial)
  const dirty = JSON.stringify(initial) !== JSON.stringify(script)
  function beatChange(index, patch) {
    setScript({ ...script, beats: script.beats.map((beat, at) => at === index ? { ...beat, ...patch } : beat) })
  }
  function lineChange(beat, index, patch) {
    beatChange(beat, { lines: script.beats[beat].lines.map((line, at) => at === index ? { ...line, ...patch } : line) })
  }
  return <div className="plate script-editor">
    <label>Screenplay title<input value={script.title} onChange={(e) => setScript({ ...script, title: e.target.value })} /></label>
    <details><summary>Speakers and appearances</summary>
      {script.speakers.map((speaker, index) => <fieldset key={speaker.id} disabled={busy}>
        <label>Name<input value={speaker.name} onChange={(e) => setScript({ ...script, speakers: script.speakers.map((s, i) => i === index ? { ...s, name: e.target.value } : s) })} /></label>
        <label><input type="checkbox" checked={speaker.visible ?? true} onChange={(e) => setScript({ ...script, speakers: script.speakers.map((s, i) => i === index ? { ...s, visible: e.target.checked } : s) })} /> Visible on screen</label>
        <label>Appearance<textarea value={speaker.appearance || ''} onChange={(e) => setScript({ ...script, speakers: script.speakers.map((s, i) => i === index ? { ...s, appearance: e.target.value } : s) })} /></label>
        <label>Delivery<input value={speaker.direction} onChange={(e) => setScript({ ...script, speakers: script.speakers.map((s, i) => i === index ? { ...s, direction: e.target.value } : s) })} /></label>
        <button className="btn alt sm" disabled={script.beats.some((b) => b.lines.some((l) => l.speaker_id === speaker.id))}
          onClick={() => setScript({ ...script, speakers: script.speakers.filter((s) => s.id !== speaker.id) })}>Remove speaker</button>
      </fieldset>)}
      <button className="btn alt sm" disabled={busy} onClick={() => setScript({ ...script, speakers: [...script.speakers, { id: id(), name: 'નવું પાત્ર', direction: '', visible: true, appearance: '', voice: '' }] })}>Add speaker</button>
    </details>
    {script.beats.map((beat, index) => <fieldset key={beat.id} disabled={busy}>
      <legend>Beat {index + 1}</legend>
      <div className="row">
        <button className="btn alt sm" disabled={!index} onClick={() => setScript({ ...script, beats: move(script.beats, index, -1) })}>Move up</button>
        <button className="btn alt sm" disabled={index === script.beats.length - 1} onClick={() => setScript({ ...script, beats: move(script.beats, index, 1) })}>Move down</button>
        <button className="btn alt sm" onClick={() => setScript({ ...script, beats: script.beats.filter((b) => b.id !== beat.id) })}>Remove beat</button>
      </div>
      <label>Visible action<textarea value={beat.action} onChange={(e) => beatChange(index, { action: e.target.value })} /></label>
      {beat.lines.map((line, at) => <div className="spoken-line" key={line.id}>
        <label>Speaker<select value={line.speaker_id} onChange={(e) => lineChange(index, at, { speaker_id: e.target.value })}>
          {script.speakers.map((speaker) => <option key={speaker.id} value={speaker.id}>{speaker.name}</option>)}
        </select></label>
        <label>Gujarati line<textarea lang="gu" value={line.text} onChange={(e) => lineChange(index, at, { text: e.target.value })} /></label>
        <label>Acting direction<input value={line.direction} onChange={(e) => lineChange(index, at, { direction: e.target.value })} /></label>
        <div className="row">
          <button className="btn alt sm" disabled={!at} onClick={() => beatChange(index, { lines: move(beat.lines, at, -1) })}>Line up</button>
          <button className="btn alt sm" disabled={at === beat.lines.length - 1} onClick={() => beatChange(index, { lines: move(beat.lines, at, 1) })}>Line down</button>
          <button className="btn alt sm" onClick={() => beatChange(index, { lines: beat.lines.filter((l) => l.id !== line.id) })}>Remove line</button>
        </div>
      </div>)}
      <button className="btn alt sm" disabled={!script.speakers.length} onClick={() => beatChange(index, { lines: [...beat.lines, { id: id(), speaker_id: script.speakers[0].id, text: '', direction: '' }] })}>Add line</button>
    </fieldset>)}
    <div className="row">
      <button className="btn alt" disabled={busy} onClick={() => setScript({ ...script, beats: [...script.beats, { id: id(), action: '', lines: [] }] })}>Add beat</button>
      {(!approved || dirty) && <button className="btn" disabled={busy} onClick={() => run('approve', { script })}>Approve screenplay</button>}
      {approved && !dirty && <span className="note">Screenplay approved</span>}
    </div>
    {dirty && <p className="note">Approve these changes before generating a new shot plan.</p>}
    {approved && !dirty && <button className="btn" disabled={busy} onClick={() => run('direct')}>Generate shot plan</button>}
  </div>
}
