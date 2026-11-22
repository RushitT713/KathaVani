/** Status chip for a shot's key frame. */
export function frameStatus(shot) {
  if (shot.frameJob) return { status: 'active', text: 'compositing' }
  if (!shot.frameUrl) return { status: 'locked', text: 'no frame' }
  if (shot.stale) return { status: 'stale', text: 'frame stale' }
  if (shot.approved) return { status: 'approved', text: 'approved' }
  return { status: 'active', text: 'to review' }
}
