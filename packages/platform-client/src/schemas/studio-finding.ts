/** One finding of the check, apart from the assistant (`studio-assistant.ts`), so that a release and a test bring none of its chat with them. */
import { z } from 'zod'

export const STUDIO_FINDING_CHARS = 1_000

/** One thing that is wrong with a draft: where, what, and how it is repaired (docs/agents/checks.md). */
export const StudioFinding = z.strictObject({
  code: z.string().max(100),
  severity: z.enum(['error', 'warning']),
  /** Empty for the package as a whole. */
  file: z.string().max(1_000),
  line: z.number().int().min(1).optional(),
  path: z.array(z.union([z.string(), z.number()])).max(100),
  message: z.string().max(STUDIO_FINDING_CHARS),
  fix: z.string().max(STUDIO_FINDING_CHARS),
})
export type StudioFinding = z.infer<typeof StudioFinding>
