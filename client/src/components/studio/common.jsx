// Small shared pieces: error notes, job progress, status chips.

export function ErrorNote({ error, onRetry }) {
  if (!error) return null
  return (
    <div className="note err" role="alert">
      <b>{error.message}</b>
      {error.hint && <span> {error.hint}</span>}
      {onRetry && <button className="btn alt sm" onClick={onRetry}>Try again</button>}
    </div>
  )
}

const STATUS_TEXT = { locked: 'Locked', active: 'In progress', approved: 'Approved', stale: 'Stale' }
export function StatusChip({ status, children }) {
  return <span className={`chip chip-${status}`}>{children ?? STATUS_TEXT[status] ?? status}</span>
}

/** Inline progress for the job a button started. */
export function JobLine({ job }) {
  if (!job) return null
  const last = [...(job.log ?? [])].reverse().find((l) => !/^claimed by/.test(l.msg))?.msg
  if (job.status === 'failed') {
    return (
      <div className="note err" role="alert">
        <b>{job.error?.message ?? 'The job failed.'}</b> {job.error?.hint ?? 'Retry it from the jobs drawer.'}
      </div>
    )
  }
  if (!['queued', 'running'].includes(job.status)) return null
  return (
    <div className="jobline" aria-live="polite">
      <div className="bar"><i style={{ width: `${job.progress ?? 0}%` }} /></div>
      <span>{job.status === 'queued' ? (job.error ? `Waiting to retry: ${job.error.message}` : 'Queued…') : last ?? 'Working…'}</span>
    </div>
  )
}

export function Loading({ label = 'Loading…' }) {
  return <p className="muted loading">{label}</p>
}
