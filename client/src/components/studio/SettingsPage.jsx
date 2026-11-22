import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../../lib/api'
import { useUsage } from '../../hooks/useJobs'
import { ErrorNote, JobLine, Loading, StatusChip } from './common'

/** Settings (FR-16, FR-35, FR-36, FR-38): the global narrator voice + audition, provider keys, today's usage. */
export default function SettingsPage() {
  const qc = useQueryClient()
  const settings = useQuery({ queryKey: ['settings'], queryFn: () => api('/settings') })
  const usage = useUsage()
  const [draft, setDraft] = useState(null)
  const [jobId, setJobId] = useState(null)
  const job = useQuery({
    queryKey: ['job', jobId],
    queryFn: () => api(`/jobs/${jobId}`).then((r) => r.job ?? r),
    enabled: Boolean(jobId),
    refetchInterval: (q) => (['queued', 'running'].includes(q.state.data?.status) ? 1500 : false),
  })
  const save = useMutation({
    mutationFn: (body) => api('/settings', { method: 'PATCH', body }),
    onSuccess: (r) => {
      qc.setQueryData(['settings'], (old) => ({ ...old, settings: r.settings }))
      setDraft(null)
    },
  })
  const audition = useMutation({
    mutationFn: () => api('/settings/narrator/audition', { method: 'POST', body: {} }),
    onSuccess: (r) => setJobId(r.jobId),
  })
  const status = job.data?.status
  useEffect(() => {
    if (status === 'done') qc.invalidateQueries({ queryKey: ['settings'] })
  }, [status, qc])

  if (settings.isPending) return <main className="studio-main"><Loading /></main>
  if (settings.error) return <main className="studio-main"><ErrorNote error={settings.error} onRetry={() => settings.refetch()} /></main>
  const s = settings.data.settings
  const nv = s.narratorVoice
  const cur = draft ?? { voiceName: nv.voiceName, style: nv.style, pace: nv.pace ?? 'normal' }
  const dirty = draft && (draft.voiceName !== nv.voiceName || draft.style !== nv.style || draft.pace !== nv.pace)
  const keys = settings.data.keys
  const u = usage.data?.usage

  return (
    <main className="studio-main settings">
      <div className="page-head">
        <div>
          <Link className="label crumb" to="/dashboard">← Projects</Link>
          <h1>Settings</h1>
        </div>
      </div>

      <section className="card" aria-labelledby="narrator-h">
        <div className="row">
          <h2 id="narrator-h">Narrator voice</h2>
          <span className="header-spacer" />
          <StatusChip status={nv.approved ? 'approved' : 'active'}>{nv.approved ? 'Approved' : 'Not approved'}</StatusChip>
        </div>
        <p className="muted small">One narrator for every video (FR-16). Gemini TTS <span className="mono">{settings.data.ttsModel}</span>.</p>
        <div className="voice-grid">
          <label className="field"><span>Gemini voice</span>
            <select value={cur.voiceName} onChange={(e) => setDraft({ ...cur, voiceName: e.target.value })}>
              {settings.data.voices.map((v) => <option key={v.name} value={v.name}>{v.name} — {v.tone}</option>)}
            </select>
          </label>
          <label className="field"><span>Pace</span>
            <select value={cur.pace} onChange={(e) => setDraft({ ...cur, pace: e.target.value })}>{['slow', 'normal', 'fast'].map((p) => <option key={p}>{p}</option>)}</select>
          </label>
          <label className="field wide"><span>Acting style (English)</span>
            <textarea rows={3} value={cur.style} maxLength={400} onChange={(e) => setDraft({ ...cur, style: e.target.value })} />
          </label>
        </div>
        <div className="row">
          <button className="btn alt sm" disabled={!dirty || save.isPending} onClick={() => save.mutate({ narratorVoice: cur })}>Save</button>
          {dirty && <button className="link-btn" onClick={() => setDraft(null)}>Discard</button>}
          <button className="btn sm" disabled={dirty || audition.isPending || ['queued', 'running'].includes(status)} onClick={() => audition.mutate()}>Audition</button>
          {nv.auditionUrl && <audio controls src={nv.auditionUrl} preload="none" aria-label="Narrator audition" />}
          {nv.auditionUrl && <button className="btn alt sm" disabled={dirty || save.isPending} onClick={() => save.mutate({ narratorVoice: { approved: !nv.approved } })}>{nv.approved ? 'Unapprove' : 'Approve voice'}</button>}
        </div>
        {nv.auditionText && <p className="gu small muted">“{nv.auditionText}”</p>}
        <JobLine job={job.data} />
        <ErrorNote error={save.error ?? audition.error} />
      </section>

      <section className="card" aria-labelledby="usage-h">
        <h2 id="usage-h">Providers and today’s usage (UTC)</h2>
        <ul className="plain">
          <li>Gemini key: {keys.gemini ? 'present' : <span className="err-text">missing (server/.env)</span>} · text {u?.geminiTextReq ?? 0} req · TTS {u?.geminiTtsReq ?? 0}/{usage.data?.limits?.geminiTtsRpd ?? 10} req</li>
          <li>Cloudflare key: {keys.cloudflare ? 'present' : <span className="err-text">missing (server/.env)</span>} · {Math.round(u?.cfNeurons ?? 0).toLocaleString('en-IN')} / {usage.data?.limits?.cfNeurons?.toLocaleString('en-IN') ?? '10,000'} neurons (resets 05:30 IST)</li>
          <li>Sarvam key: {keys.sarvam ? 'present' : 'not set (optional)'}</li>
        </ul>
      </section>
    </main>
  )
}
