import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../lib/api'
import { jobsKey, projectKey } from './useProject'

export const castKey = (id) => ['cast', id]

/** Cast & World view: characters, props, locations, shots, manifest, assets, budget, heights, active slot jobs. */
export function useCast(id, { enabled = true } = {}) {
  return useQuery({
    queryKey: castKey(id),
    queryFn: () => api(`/projects/${id}/cast`),
    enabled,
    refetchInterval: (q) => (Object.keys(q.state.data?.slotJobs ?? {}).length ? 2000 : false),
  })
}

/**
 * Mutation against a project endpoint that returns the cast view (or a jobId).
 * Cast views replace the cache; job ids refresh the jobs list; the project is refetched for gate/stale changes.
 */
export function useCastAction(id) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ path, method = 'POST', body, form }) => api(`/projects/${id}${path}`, { method, body, form }),
    onSuccess: (res) => {
      if (res?.characters) qc.setQueryData(castKey(id), (old) => ({ ...(old ?? {}), ...res }))
      if (res?.jobId || res?.jobIds) {
        qc.invalidateQueries({ queryKey: jobsKey(id) })
        qc.invalidateQueries({ queryKey: castKey(id) })
      }
      qc.invalidateQueries({ queryKey: projectKey(id) })
      qc.invalidateQueries({ queryKey: ['g3', id] })
    },
  })
}

/** Items one batch button would generate (mirrors server lib/manifest.js batchItems). */
export function batchItems(items = [], scope) {
  return items.filter((i) => i.scope === scope && i.required && i.ready && (i.status === 'missing' || i.status === 'stale'))
}

export const sumNeurons = (items) => Math.round(items.reduce((s, i) => s + i.estNeurons, 0) * 100) / 100
