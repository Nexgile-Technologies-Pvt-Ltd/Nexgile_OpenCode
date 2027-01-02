import type { ApprovalRequest } from '@nexgile/agent-runtime/contracts'
import { z } from 'zod'

/** A telephone that the action reaches, and what its number says about itself (docs/agents/telephone-numbers.md). */
export const PhoneOfApproval = z.object({
  /** The way to the field in `input`: `["to"]`. */
  path: z.array(z.string()),
  /** By ISO 3166, such as `DE`. Null: it belongs to no country, or nobody can tell. */
  country: z.string().nullable(),
  /** `costly`: to ring it costs more than an ordinary call. Null: nobody can tell, such as in the United States. */
  kind: z.enum(['mobile', 'landline', 'costly', 'satellite']).nullable(),
  /** The number says no country itself, so `country` is where such a number is at home in this area. */
  isHome: z.boolean(),
  /** Who has said this number in the case: a system that was read (`title`: with which tool), a person, an answer to a question, what the case began with, or the package itself. Null: nobody. */
  from: z.object({ by: z.enum(['system', 'person', 'answer', 'others', 'package']), title: z.string().nullable() }).nullable(),
})

export const phonesView = ({ phones = [] }: Pick<ApprovalRequest, 'phones'>): z.input<typeof PhoneOfApproval>[] =>
  phones.map(({ path, country, kind, isHome, from }) => ({ path: path.split('/').slice(1), country, kind, isHome: isHome === true, from: from ? { by: from.by, title: from.title ?? null } : null }))
