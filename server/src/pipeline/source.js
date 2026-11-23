// Stage 1 Source: OCR (PROMPTS §3.1) and OCR cleanup (§3.2), page by page.
import { readFile } from 'node:fs/promises'
import { config } from '../config.js'
import { Asset } from '../models/Asset.js'
import { Project } from '../models/Project.js'
import { generateText } from '../providers/gemini.js'
import { renderPrompt, loadPrompt } from '../lib/template.js'
import { safeResolve } from '../lib/files.js'
import { OcrSchema, CleanupSchema, applyChanges } from '../lib/schemas/source.js'
import { staleUpdate, mergeUpdates } from '../lib/stale.js'
import { loadProject, provenance, stepError, systemPrompt } from './common.js'

/** The source text composed from the pages (clean text when present, else OCR text). */
export const composePages = (pages) => pages.map((p) => p.cleanText ?? p.ocrText ?? '').filter(Boolean).join('\n\n')

/** Write a new source text and propagate staleness (PRD §5.2 row "Source text"). */
export async function setSourceText(project, text, extraSet = {}) {
  const changed = text !== project.source?.text
  const update = mergeUpdates({ $set: { 'source.text': text, ...extraSet } }, changed ? staleUpdate(project, 'source') : null)
  return Project.findByIdAndUpdate(project._id, update, { new: true }).lean()
}

export async function runOcr({ projectId }, ctx) {
  const project = await loadProject(projectId)
  const pages = project.source?.pages ?? []
  const todo = pages.map((p, i) => ({ p, i })).filter(({ p }) => p.ocrText == null)
  if (!todo.length) throw stepError('nothing_to_do', 'Every page already has OCR text.', 'Upload more pages or edit the text directly.')
  let model = null
  for (const [n, { p, i }] of todo.entries()) {
    await ctx.checkCancelled()
    const asset = await Asset.findById(p.assetId).lean()
    const file = asset && safeResolve(config.storageDir, asset.path)
    if (!file) throw stepError('missing_file', `Page ${i + 1} image is missing.`, 'Re-upload the page.')
    const buffer = await readFile(file)
    const out = await generateText({ system: systemPrompt(), prompt: loadPrompt('text-ocr'), schema: OcrSchema, images: [{ buffer, mimeType: asset.mime }], temperature: 0 }, { ctx, label: `ocr page ${i + 1}` })
    model = out.model
    await Project.updateOne({ _id: projectId }, {
      $set: { [`source.pages.${i}.ocrText`]: out.data.text, [`source.pages.${i}.ocrConfidence`]: out.data.confidence, [`source.pages.${i}.unreadable`]: out.data.unreadable, [`source.pages.${i}.cleanText`]: null, [`source.pages.${i}.changes`]: [] },
    })
    await ctx.progress(Math.round(((n + 1) / todo.length) * 100), `page ${i + 1} read (${out.data.confidence})`)
  }
  const fresh = await loadProject(projectId)
  await setSourceText(fresh, composePages(fresh.source.pages), provenance('ocr', model))
  return { pages: todo.length }
}

export async function runCleanup({ projectId }, ctx) {
  const project = await loadProject(projectId)
  const pages = project.source?.pages ?? []
  const todo = pages.map((p, i) => ({ p, i })).filter(({ p }) => p.ocrText)
  if (!todo.length) throw stepError('nothing_to_do', 'No OCR text to clean up.', 'Run OCR first.')
  let model = null
  let total = 0
  for (const [n, { p, i }] of todo.entries()) {
    await ctx.checkCancelled()
    const out = await generateText({ system: systemPrompt(), prompt: renderPrompt('text-ocr-cleanup', { ocrText: p.ocrText }), schema: CleanupSchema, temperature: 0 }, { ctx, label: `cleanup page ${i + 1}` })
    model = out.model
    // Keep only changes that apply to the OCR text, so every change can be reverted deterministically.
    const changes = out.data.changes.filter((c) => c.before && c.before !== c.after && p.ocrText.includes(c.before)).map((c) => ({ ...c, reverted: false }))
    total += changes.length
    await Project.updateOne({ _id: projectId }, { $set: { [`source.pages.${i}.changes`]: changes, [`source.pages.${i}.cleanText`]: applyChanges(p.ocrText, changes) } })
    await ctx.progress(Math.round(((n + 1) / todo.length) * 100), `page ${i + 1}: ${changes.length} fixes`)
  }
  const fresh = await loadProject(projectId)
  await setSourceText(fresh, composePages(fresh.source.pages), provenance('cleanup', model))
  return { pages: todo.length, changes: total }
}
