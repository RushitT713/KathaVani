import { useMutation, useQueryClient } from '@tanstack/react-query'
import { api } from '../../lib/api'
import { jobsKey } from '../../hooks/useProject'
import { useJobs, useUsage } from '../../hooks/useJobs'
import { ErrorNote, Loading } from './common'

const JOB_NAMES = {
  'source.ocr': 'OCR pages',
  'source.cleanup': 'OCR cleanup',
  'screenplay.analyse': 'Analyse story',
  'screenplay.treatments': 'Treatments',
  'screenplay.draft': 'Draft → critique → revise',
  'shotplan.generate': 'Shot plan',
  'image.generate': 'Image',
  'media.cutout': 'Cut-out (worker)',
  'media.plate': 'Plate split (worker)',
  'voice.audition': 'Voice audition',
}
const time = (d) => (d ? new Date(d).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }) : '')

export default function JobsDrawer({ projectId }) {
  const qc = useQueryClient()
  const jobs = useJobs(projectId)
  const usage = useUsage()
  const act = useMutation({
    mutationFn: ({ id, action }) => api(`/jobs/${id}/${action}`, { method: 'POST' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: jobsKey(projectId) }),
  })
  const u = usage.data?.usage

  return (
    <aside id="jobs-drawer" className="jobs-drawer" aria-label="Jobs and usage">
      <section>
        <span className="label">Today’s usage (UTC)</span>
        {usage.isPending && <Loading />}
        {u && (
          <dl className="meters">
            <div><dt>Gemini text</dt><dd>{u.geminiTextReq ?? 0} req</dd></div>
            <div><dt>Gemini TTS</dt><dd>{u.geminiTtsReq ?? 0} req</dd></div>
            <div className="wide">
              <dt>Cloudflare neurons</dt>
              <dd>{Math.round(u.cfNeurons ?? 0).toLocaleString()} / {usage.data.limits.cfNeurons.toLocaleString()}</dd>
              <div className="bar"><i style={{ width: `${Math.min(100, ((u.cfNeurons ?? 0) / usage.data.limits.cfNeurons) * 100)}%` }} /></div>
            </div>
          </dl>
        )}
      </section>
      <section>
        <span className="label">Jobs</span>
        {jobs.isPending && <Loading />}
        <ErrorNote error={jobs.error} onRetry={() => jobs.refetch()} />
        <ErrorNote error={act.error} />
        {jobs.data?.length === 0 && <p className="muted">No jobs yet. Steps like Analyse or Draft run here.</p>}
        <ul className="job-list">
          {jobs.data?.map((j) => {
            const last = [...(j.log ?? [])].reverse().find((l) => !/^claimed by/.test(l.msg))?.msg
            return (
              <li key={j._id} className={`job job-${j.status}`}>
                <div className="row">
                  <b>{JOB_NAMES[j.type] ?? j.type}{(j.payload?.slot ?? j.payload?.target) && <span className="mono"> {j.payload.slot ?? j.payload.target}</span>}</b>
                  <span className="header-spacer" />
                  <span className={`chip chip-job-${j.status}`}>{j.pausedUntil && j.status === 'queued' ? 'paused' : j.status}</span>
                </div>
                {j.pausedUntil && j.status === 'queued' && <div className="small warn-text">Paused until {new Date(j.pausedUntil).toLocaleString('en-IN', { hour: '2-digit', minute: '2-digit', day: 'numeric', month: 'short' })}</div>}
                {['queued', 'running'].includes(j.status) && <div className="bar"><i style={{ width: `${j.progress ?? 0}%` }} /></div>}
                <div className="muted small">{time(j.createdAt)} · attempt {j.attempts}/{j.maxAttempts}{last ? ` · ${last}` : ''}</div>
                {j.error && (
                  <div className="small err-text">
                    {j.error.message} {j.error.hint && <em>{j.error.hint}</em>}
                  </div>
                )}
                <div className="row end">
                  {['failed', 'cancelled'].includes(j.status) && <button className="link-btn" onClick={() => act.mutate({ id: j._id, action: 'retry' })}>Retry</button>}
                  {['queued', 'running'].includes(j.status) && <button className="link-btn" onClick={() => act.mutate({ id: j._id, action: 'cancel' })}>Cancel</button>}
                </div>
              </li>
            )
          })}
        </ul>
      </section>
    </aside>
  )
}
