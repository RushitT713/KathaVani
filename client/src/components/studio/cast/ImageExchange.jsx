import { useRef, useState } from 'react'
import { useCastAction } from '../../../hooks/useCast'
import { isActive, useLatestJob } from '../../../hooks/useJobs'
import { ErrorNote, JobLine } from '../common'

/**
 * Export the slots waiting for an image as a jobs zip for the Kaggle LoRA notebook, and import its results.zip
 * (docs/LORA.md §6). Imported images land in their slots as candidates, like an upload: cut-out, then Approve.
 */
export default function ImageExchange({ projectId }) {
  const act = useCastAction(projectId)
  const exportJob = useLatestJob(projectId, 'image.export')
  const importJob = useLatestJob(projectId, 'image.import')
  const [includeGenerated, setIncludeGenerated] = useState(false)
  const fileRef = useRef(null)
  const exported = exportJob?.status === 'done' ? exportJob.result : null
  const imported = importJob?.status === 'done' ? importJob.result : null

  const onFile = (e) => {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (!f) return
    const form = new FormData()
    form.append('zip', f)
    act.mutate({ path: '/images/import', form })
  }

  return (
    <div className="exchange-strip" aria-label="Kaggle LoRA image exchange">
      <div className="row">
        <b className="small">Kaggle LoRA</b>
        <button className="btn alt sm" disabled={act.isPending || isActive(exportJob)} onClick={() => act.mutate({ path: '/images/export', body: { includeGenerated } })}>
          Export image jobs
        </button>
        <label className="small">
          <input type="checkbox" checked={includeGenerated} onChange={(e) => setIncludeGenerated(e.target.checked)} /> include unapproved images
        </label>
        <button className="btn alt sm" disabled={act.isPending || isActive(importJob)} onClick={() => fileRef.current?.click()}>
          Import image results…
        </button>
        <input ref={fileRef} type="file" accept=".zip,application/zip" hidden onChange={onFile} />
        {exported && (
          <a className="small" href={exported.url} download>
            Download jobs zip ({exported.count} slot{exported.count === 1 ? '' : 's'})
          </a>
        )}
      </div>
      <JobLine job={exportJob} />
      <JobLine job={importJob} />
      {imported && (
        <p className="small muted" role="status">
          Imported {imported.images} image{imported.images === 1 ? '' : 's'} into {imported.imported.length} slot{imported.imported.length === 1 ? '' : 's'}: review and approve them below.
          {imported.skipped.length > 0 && ` Skipped: ${imported.skipped.map((s) => `${s.slot} (${s.reason})`).join('; ')}.`}
        </p>
      )}
      <ErrorNote error={act.error} />
    </div>
  )
}
