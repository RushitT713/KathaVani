// Shared helpers for pipeline steps.
import { Project } from '../models/Project.js'
import { AppError, notFound } from '../lib/errors.js'
import { loadPrompt } from '../lib/template.js'

export const systemPrompt = () => loadPrompt('text-system')

export async function loadProject(projectId) {
  const project = await Project.findById(projectId).lean()
  if (!project) throw notFound('Project', 'It may have been deleted; go back to the projects list.')
  return project
}

/** Non-retryable job error with an API-style code/hint. */
export function stepError(code, message, hint) {
  const err = new AppError(409, code, message, hint)
  err.retryable = false
  return err
}

export const json = (v) => JSON.stringify(v, null, 1)

export const provenance = (step, model, extra = {}) => ({ [`provenance.${step}`]: { model, at: new Date(), ...extra } })
