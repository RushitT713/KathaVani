import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../lib/api'
import { jobsKey, projectKey } from './useProject'

export const finalKey = (id) => ['final', id]

/** Stage 5 view: latest renders, export package, active render/export jobs, youtube.txt, G5 blockers. Polls while a job runs. */
export function useFinal(id, { enabled = true } = {}) {
  return useQuery({
    queryKey: finalKey(id),
    queryFn: () => api(`/projects/${id}/final`),
    enabled,
    refetchInterval: (q) => (q.state.data?.jobs?.length ? 2000 : false),
  })
}

export function useFinalAction(id) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ path, method = 'POST', body, form }) => api(`/projects/${id}${path}`, { method, body, form }),
    onSuccess: (res) => {
      if (res?.project) qc.setQueryData(projectKey(id), res.project)
      qc.invalidateQueries({ queryKey: projectKey(id) })
      qc.invalidateQueries({ queryKey: finalKey(id) })
      qc.invalidateQueries({ queryKey: jobsKey(id) })
    },
  })
}
