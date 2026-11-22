// Shot durations from audio (PRD FR-23): max(planned seconds, Σ line durations + 0.6 s padding + 0.35 s lead-in).
// Until every line of a shot is voiced, the shot keeps its planned seconds and is flagged as an estimate.
export const PADDING_SEC = 0.6
export const LEAD_IN_SEC = 0.35

const r2 = (n) => Math.round(n * 100) / 100

/**
 * @param {{plannedSeconds:number, lineIds:string[]}} shot
 * @param {Map<string, number>} lineDur  lineId → durationSec of its CURRENT take (missing = not voiced yet)
 * @returns {{durationSec:number|null, seconds:number, estimated:boolean, speechSec:number, missing:string[]}}
 */
export function shotDuration(shot, lineDur) {
  const planned = shot.plannedSeconds ?? 4
  const ids = shot.lineIds ?? []
  const missing = ids.filter((id) => !(lineDur.get(id) > 0))
  const speechSec = ids.reduce((s, id) => s + (lineDur.get(id) ?? 0), 0)
  if (!ids.length) return { durationSec: r2(planned), seconds: r2(planned), estimated: false, speechSec: 0, missing }
  if (missing.length) return { durationSec: null, seconds: r2(Math.max(planned, speechSec + PADDING_SEC + LEAD_IN_SEC)), estimated: true, speechSec: r2(speechSec), missing }
  const d = r2(Math.max(planned, speechSec + PADDING_SEC + LEAD_IN_SEC))
  return { durationSec: d, seconds: d, estimated: false, speechSec: r2(speechSec), missing }
}

/** Line start offsets inside a shot (seconds from the shot start): lead-in, then lines back to back. */
export function lineOffsets(shot, lineDur) {
  let t = LEAD_IN_SEC
  return (shot.lineIds ?? []).map((id) => {
    const at = r2(t)
    t += lineDur.get(id) ?? 0
    return { lineId: id, at }
  })
}
