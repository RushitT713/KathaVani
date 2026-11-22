import { useState } from 'react'
import { useJobs, isActive } from '../../../hooks/useJobs'
import { useCastAction } from '../../../hooks/useCast'
import { ErrorNote, JobLine, StatusChip } from '../common'

/** Voice bible on a character card (FR-15): Gemini voice, acting style, pace; Audition plays its first line. */
export default function VoiceBible({ projectId, character, voices = [], assets }) {
  const act = useCastAction(projectId)
  const jobs = useJobs(projectId)
  const v = character.voice ?? {}
  const [draft, setDraft] = useState(null)
  const cur = draft ?? { voiceName: v.voiceName, style: v.style, pace: v.pace ?? 'normal' }
  const dirty = draft && (draft.voiceName !== v.voiceName || draft.style !== v.style || draft.pace !== v.pace)
  const job = jobs.data?.find((j) => j.type === 'voice.audition' && j.payload?.target === character.key) ?? null
  const audio = v.auditionAssetId ? assets?.[v.auditionAssetId] : null
  const save = () => act.mutate({ path: `/characters/${character.key}`, method: 'PATCH', body: { voice: cur } }, { onSuccess: () => setDraft(null) })

  return (
    <section className="voice-bible" aria-label={`${character.key} voice`}>
      <div className="row">
        <span className="label">Voice bible</span>
        <span className="header-spacer" />
        <StatusChip status={v.approved ? 'approved' : 'active'}>{v.approved ? 'Voice approved' : 'Voice not approved'}</StatusChip>
      </div>
      <div className="voice-grid">
        <label className="field"><span>Gemini voice</span>
          <select value={cur.voiceName} onChange={(e) => setDraft({ ...cur, voiceName: e.target.value })}>
            {voices.map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </label>
        <label className="field"><span>Pace</span>
          <select value={cur.pace} onChange={(e) => setDraft({ ...cur, pace: e.target.value })}>
            {['slow', 'normal', 'fast'].map((p) => <option key={p}>{p}</option>)}
          </select>
        </label>
        <label className="field wide"><span>Acting style (English)</span>
          <textarea rows={2} value={cur.style} maxLength={400} onChange={(e) => setDraft({ ...cur, style: e.target.value })} />
        </label>
      </div>
      <div className="row">
        <button className="btn alt sm" disabled={!dirty || act.isPending} onClick={save}>Save voice</button>
        {dirty && <button className="link-btn" onClick={() => setDraft(null)}>Discard</button>}
        <button className="btn sm" disabled={dirty || isActive(job)} onClick={() => act.mutate({ path: `/characters/${character.key}/audition` })}>Audition</button>
        {audio && <audio controls src={audio.url} preload="none" aria-label={`${character.key} audition`} />}
        {audio && (
          <button className="btn alt sm" disabled={dirty || act.isPending} onClick={() => act.mutate({ path: `/characters/${character.key}`, method: 'PATCH', body: { voice: { approved: !v.approved } } })}>
            {v.approved ? 'Unapprove voice' : 'Approve voice'}
          </button>
        )}
      </div>
      {v.auditionText && <p className="gu small muted">“{v.auditionText}”</p>}
      {dirty && <p className="small muted">Save, then audition again: a changed voice needs a fresh listen. Each new audition is one Gemini TTS request (10 a day).</p>}
      <JobLine job={job} />
      <ErrorNote error={act.error} />
    </section>
  )
}
