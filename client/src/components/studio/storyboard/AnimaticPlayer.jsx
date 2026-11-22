import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { fmtSeconds } from '../../../lib/api'

const TICK_MS = 100

/**
 * FR-26 animatic: key frames + line audio in sequence, no motion. Each shot holds for its duration; its lines start
 * at their offsets (0.35 s lead-in, then back to back). Shots without audio hold silently for their planned time.
 */
export default function AnimaticPlayer({ shots, linesById, onClose }) {
  const ref = useRef(null)
  const audio = useRef({})
  const starts = useMemo(() => {
    let t = 0
    return shots.map((s) => {
      const at = t
      t += s.seconds
      return at
    })
  }, [shots])
  const total = shots.reduce((a, s) => a + s.seconds, 0)
  const [i, setI] = useState(0)
  const [t, setT] = useState(0) // seconds into shot i
  const [playing, setPlaying] = useState(false)

  useEffect(() => {
    const d = ref.current
    if (d && !d.open) d.showModal()
    const cache = audio.current
    return () => Object.values(cache).forEach((a) => a.pause())
  }, [])

  const stopAudio = () => Object.values(audio.current).forEach((a) => { a.pause() })
  const clip = useCallback((line) => {
    if (!line?.url) return null
    if (!audio.current[line.id] || audio.current[line.id].src.endsWith(line.url) === false) audio.current[line.id] = new Audio(line.url)
    return audio.current[line.id]
  }, [])

  const shot = shots[i]
  // Start / seek the lines that should be sounding at time t of the current shot.
  const syncAudio = useCallback((shotIdx, at) => {
    stopAudio()
    const s = shots[shotIdx]
    if (!s) return
    for (const o of s.lineOffsets ?? []) {
      const line = linesById[o.lineId]
      const a = clip(line)
      if (!a || !line.durationSec) continue
      if (at >= o.at && at < o.at + line.durationSec) {
        a.currentTime = at - o.at
        a.play().catch(() => {})
      }
    }
  }, [shots, linesById, clip])

  useEffect(() => {
    if (!playing) return undefined
    const started = performance.now() - t * 1000
    const fired = new Set((shot?.lineOffsets ?? []).filter((o) => o.at < t).map((o) => o.lineId))
    const id = setInterval(() => {
      const now = (performance.now() - started) / 1000
      for (const o of shot?.lineOffsets ?? []) {
        if (!fired.has(o.lineId) && now >= o.at) {
          fired.add(o.lineId)
          const a = clip(linesById[o.lineId])
          if (a) { a.currentTime = 0; a.play().catch(() => {}) }
        }
      }
      if (now >= shot.seconds) {
        clearInterval(id)
        if (i + 1 < shots.length) { setI(i + 1); setT(0) } else { setPlaying(false); setT(shot.seconds) }
      } else setT(now)
    }, TICK_MS)
    return () => clearInterval(id)
    // t is read once per shot start/resume on purpose
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, i])

  const go = (n) => {
    const k = Math.max(0, Math.min(shots.length - 1, n))
    setI(k)
    setT(0)
    stopAudio()
  }
  const toggle = () => {
    if (playing) { setPlaying(false); stopAudio(); return }
    if (i === shots.length - 1 && t >= (shot?.seconds ?? 0)) { setI(0); setT(0) }
    syncAudio(i, t)
    setPlaying(true)
  }

  const sub = (shot?.lineOffsets ?? []).map((o) => ({ o, line: linesById[o.lineId] })).find(({ o, line }) => t >= o.at && t < o.at + (line?.durationSec ?? 2.5))?.line
  const clock = (starts[i] ?? 0) + t

  return (
    <dialog ref={ref} className="animatic" onClose={() => { stopAudio(); onClose() }} aria-label="Animatic">
      <div className="animatic-stage">
        {shot?.frameUrl ? <img src={shot.frameUrl} alt={`Shot ${shot.shotId}`} /> : <div className="animatic-empty">No key frame for {shot?.shotId}</div>}
        {sub && <p className="animatic-sub gu">{sub.text}</p>}
      </div>
      <div className="row animatic-controls">
        <button className="btn sm" onClick={toggle} autoFocus>{playing ? 'Pause' : 'Play'}</button>
        <button className="btn alt sm" onClick={() => go(i - 1)} disabled={i === 0} aria-label="Previous shot">◀</button>
        <button className="btn alt sm" onClick={() => go(i + 1)} disabled={i >= shots.length - 1} aria-label="Next shot">▶</button>
        <span className="mono">{shot?.shotId} · {fmtSeconds(clock)} / {fmtSeconds(total)}{shots.some((s) => s.estimated) ? ' (some durations estimated)' : ''}</span>
        <span className="header-spacer" />
        <button className="btn alt sm" onClick={() => ref.current?.close()}>Close</button>
      </div>
      <div className="animatic-scrub" role="group" aria-label="Jump to shot">
        {shots.map((s, k) => (
          <button key={s.shotId} className={k === i ? 'on' : ''} style={{ flexGrow: s.seconds }} onClick={() => { go(k); if (playing) syncAudio(k, 0) }} title={`${s.shotId} · ${s.seconds.toFixed(1)} s`} aria-label={`Shot ${s.shotId}`} />
        ))}
      </div>
    </dialog>
  )
}
