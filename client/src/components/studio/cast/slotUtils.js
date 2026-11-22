// Shared helpers for the Cast & World slots.

/** Mood wall colours (PROMPTS §1.1). Content colours: the same in light and dark mode. */
export const WALL = { day: '#9D1100', drama: '#56150D', night: '#1F3557' }

/** missing | generated | approved | stale (mirrors server lib/slots.js). */
export function slotStatus(v) {
  if (!v?.assetId) return 'missing'
  if (v.stale) return 'stale'
  return v.approved ? 'approved' : 'generated'
}
