// Thin fetch wrapper for /api. Errors carry the server's { code, message, hint }.

export class ApiError extends Error {
  constructor(status, { code = 'error', message = 'Request failed', hint } = {}) {
    super(message)
    this.status = status
    this.code = code
    this.hint = hint
  }
}

export async function api(path, { method = 'GET', body, form } = {}) {
  let res
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: body ? { 'content-type': 'application/json' } : undefined,
      body: form ?? (body ? JSON.stringify(body) : undefined),
    })
  } catch {
    throw new ApiError(0, { code: 'network', message: 'The Studio server is not reachable.', hint: 'Start it with `npm run dev` and try again.' })
  }
  const json = await res.json().catch(() => null)
  if (!res.ok) throw new ApiError(res.status, json?.error ?? { message: `HTTP ${res.status}` })
  return json
}

export const STAGES = [
  { n: 1, key: 'source', label: 'Source', gu: 'સ્રોત', gate: 'g1' },
  { n: 2, key: 'screenplay', label: 'Screenplay', gu: 'પટકથા', gate: 'g2' },
  { n: 3, key: 'cast', label: 'Cast & World', gu: 'પાત્રો', gate: 'g3' },
  { n: 4, key: 'storyboard', label: 'Storyboard', gu: 'દૃશ્યપટ', gate: 'g4' },
  { n: 5, key: 'final', label: 'Final', gu: 'અંતિમ', gate: 'g5' },
]

export const GU_DIGITS = ['૦', '૧', '૨', '૩', '૪', '૫', '૬', '૭', '૮', '૯']
export const guNum = (n) => String(n).replace(/\d/g, (d) => GU_DIGITS[d])

const STALE_BY_STAGE = {
  source: [],
  screenplay: ['analysis', 'treatments', 'screenplay'],
  cast: ['shotplan', 'cast'],
  storyboard: ['storyboard'],
  final: ['final'],
}

/** locked | active | approved | stale */
export function stageStatus(project, stage) {
  if (STALE_BY_STAGE[stage.key].some((k) => project.stale?.[k])) return 'stale'
  if (project.gates?.[stage.gate]?.approved) return 'approved'
  return stage.n > project.stage ? 'locked' : 'active'
}

export const fmtSeconds = (s) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`

/** Small stable string hash (djb2), for React keys derived from server content. */
export function hashOf(value) {
  const s = JSON.stringify(value ?? null)
  let h = 5381
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0
  return (h >>> 0).toString(36)
}
