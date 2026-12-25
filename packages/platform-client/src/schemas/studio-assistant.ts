/**
 * The assistant of a Studio project (STU-3, docs/agents/assistant.md): a person says what an agent or a workflow shall do, and gets a draft
 * of the files. The draft waits beside the project. Only the person saves it, as a whole or in part.
 */
import { z } from 'zod'

export const STUDIO_ASSISTANT_LIMITS = {
  /** Files that one draft changes, and their bytes together. */
  draftFiles: 200,
  draftBytes: 4 * 1024 * 1024,
  /** Findings of the check in one answer, and characters of each sentence. */
  findings: 50,
  findingChars: 1_000,
  /** How often the assistant may repair its draft in one answer. After that the person sees what is still wrong. */
  rounds: 5,
} as const
const L = STUDIO_ASSISTANT_LIMITS

/** One thing that is wrong with a draft: where, what, and how it is repaired (docs/agents/checks.md). */
export const StudioFinding = z.strictObject({
  code: z.string().max(100),
  severity: z.enum(['error', 'warning']),
  /** Empty for the package as a whole. */
  file: z.string().max(1_000),
  line: z.number().int().min(1).optional(),
  path: z.array(z.union([z.string(), z.number()])).max(100),
  message: z.string().max(L.findingChars),
  fix: z.string().max(L.findingChars),
})
export type StudioFinding = z.infer<typeof StudioFinding>
