// API request bodies for /api/projects.
import { z } from 'zod'
import { ACCENTS } from './screenplay.js'

const meta = z.object({
  title: z.string().max(300).optional(),
  origin: z.string().max(100).optional(),
  author: z.string().max(200).optional(),
  translator: z.string().max(200).optional(),
  url: z.string().max(500).optional(),
  license: z.string().max(300).optional(),
})

export const CreateProjectBody = z.object({
  title: z.object({ gu: z.string().trim().min(1, 'Gujarati title is required').max(200), en: z.string().trim().max(200).default('') }),
  sourceType: z.enum(['text', 'photos']).default('text'),
})

export const PatchProjectBody = z.object({
  title: z.object({ gu: z.string().trim().min(1).max(200), en: z.string().trim().max(200) }).partial().optional(),
  status: z.enum(['active', 'archived']).optional(),
  accent: z.enum(ACCENTS).optional(),
  source: z.object({ text: z.string().max(100_000).optional(), meta: meta.optional() }).optional(),
}).strict()

export const PagePatchBody = z.object({
  ocrText: z.string().max(50_000).optional(),
  reverted: z.array(z.boolean()).optional(), // one flag per change, same order
  cleanText: z.string().max(50_000).optional(),
}).strict()

export const SelectTreatmentBody = z.object({ index: z.number().int().min(0).max(1) })
export const NoteResolvedBody = z.object({ resolved: z.boolean() })
// targetSeconds is optional: the handler derives it from the source's word target.
export const DraftBody = z.object({ targetSeconds: z.string().max(20).optional() }).default({})
export const ReviseBody = z.object({ instruction: z.string().trim().min(3).max(600) })
export const AcceptBody = z.object({ lines: z.union([z.literal('all'), z.array(z.string().max(40)).max(500)]) })
