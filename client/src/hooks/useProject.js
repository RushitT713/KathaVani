import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../lib/api'

export const projectKey = (id) => ['project', id]
export const jobsKey = (id) => ['jobs', id]

export function useProject(id) {
  return useQuery({ queryKey: projectKey(id), queryFn: () => api(`/projects/${id}`).then((r) => r.project) })
}

/**
 * Mutation against a project endpoint. Responses with `project` replace the cached project;
 * responses with `jobId` refresh the jobs list so the drawer starts polling.
 */
export function useProjectAction(id) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ path, method = 'POST', body, form }) => api(`/projects/${id}${path}`, { method, body, form }),
    onSuccess: (res) => {
      if (res?.project) qc.setQueryData(projectKey(id), res.project)
      if (res?.jobId) qc.invalidateQueries({ queryKey: jobsKey(id) })
    },
  })
}
