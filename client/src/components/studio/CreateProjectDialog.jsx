import { useEffect, useRef, useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { api } from '../../lib/api'
import { ErrorNote } from './common'

export default function CreateProjectDialog({ onClose, onCreated }) {
  const ref = useRef(null)
  const [gu, setGu] = useState('')
  const [en, setEn] = useState('')
  const [sourceType, setSourceType] = useState('text')
  const create = useMutation({
    mutationFn: () => api('/projects', { method: 'POST', body: { title: { gu, en }, sourceType } }),
    onSuccess: (r) => onCreated(r.project),
  })

  // Open once. No close() in a cleanup and no `close` listener: under StrictMode the dev-only
  // mount → cleanup → remount made close() queue a `close` event that unmounted the dialog right
  // after it opened. Only user actions close it: Escape (`cancel`, user-only) and the Cancel button.
  useEffect(() => {
    const d = ref.current
    if (d && !d.open) d.showModal()
  }, [])

  return (
    <dialog
      ref={ref}
      className="dialog card"
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
      aria-labelledby="new-project-title"
    >
      <form
        method="dialog"
        onSubmit={(e) => {
          e.preventDefault()
          create.mutate()
        }}
      >
        <span className="label">New project</span>
        <h2 id="new-project-title">નવી વાર્તા</h2>
        <label className="field">
          <span>Title (Gujarati) *</span>
          <input className="gu" value={gu} onChange={(e) => setGu(e.target.value)} placeholder="શિયાળ અને મગર" required autoFocus />
        </label>
        <label className="field">
          <span>Title (English, optional)</span>
          <input value={en} onChange={(e) => setEn(e.target.value)} placeholder="The Jackal and the Crocodile" />
        </label>
        <fieldset className="field">
          <legend>Source</legend>
          <label className="radio"><input type="radio" checked={sourceType === 'text'} onChange={() => setSourceType('text')} /> Paste text</label>
          <label className="radio"><input type="radio" checked={sourceType === 'photos'} onChange={() => setSourceType('photos')} /> Page photos (OCR)</label>
        </fieldset>
        <ErrorNote error={create.error} />
        <div className="row end">
          <button type="button" className="btn alt sm" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn sm" disabled={!gu.trim() || create.isPending}>{create.isPending ? 'Creating…' : 'Create'}</button>
        </div>
      </form>
    </dialog>
  )
}
