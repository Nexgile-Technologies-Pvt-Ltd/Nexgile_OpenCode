import type { ApprovalRequest } from '@nexgile/agent-runtime/contracts'
import { z } from 'zod'

/** Where the values of the input stand in the scan of a pile, in which several papers lie one behind the other. */
export const OutOfPapers = z.object({
  /** The number of the file. It stands in `files` when whoever reads this may see it. */
  file: z.string(),
  /** So many papers lie in it. */
  documents: z.number().int(),
  /** They are out of several of them: the amount of one invoice, and the account of another. */
  isMixed: z.boolean(),
  /** By the pages of each paper: the ways to the fields in `input`, `["lines", "1", "account"]`. */
  parts: z.array(z.object({ from: z.number().int(), to: z.number().int(), fields: z.array(z.array(z.string())) })),
})

export const papersView = ({ papers }: Pick<ApprovalRequest, 'papers'>): z.input<typeof OutOfPapers> | null =>
  papers ? { ...papers, parts: papers.parts.map(({ from, to, paths }) => ({ from, to, fields: paths.map((path) => path.split('/').slice(1)) })) } : null
