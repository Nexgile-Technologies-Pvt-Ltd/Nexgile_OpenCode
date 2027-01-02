import type { ApprovalRequest, AskedOtherwise as Found } from '@nexgile/agent-runtime/contracts'
import { z } from 'zod'
import { hasFeature } from '../features.ts'
import type { Runtime } from '../runtime.ts'

const Clock = z.string().regex(/^\d{2}:\d{2}$/)

/** Somebody has written how they want to be reached, and this would reach them in another way (docs/agents/how-to-reach.md). */
export const AskedOtherwise = z.object({
  /** At most three. */
  wishes: z.array(z.object({
    /**
     * What stands against it: it calls them, sends them a text message or an email, goes to the address or the number that they name (`there`), calls them at another time
     * (`hours`), goes to somebody near them who must hear nothing of it (`secret`), or an agent has written it, and they want a person (`person`).
     */
    what: z.enum(['call', 'text', 'email', 'there', 'hours', 'secret', 'person']) satisfies z.ZodType<Found['wishes'][number]['what']>,
    /** As it was written. A long one is cut. */
    sentence: z.string(),
    /** "Never call me again": it is meant for more than this case. */
    isForGood: z.boolean(),
    /** With `hours`: from when until when they can be called, or cannot be called (`isNot`). `00:00` at the end is midnight. */
    hours: z.object({ from: Clock, until: Clock, isNot: z.boolean() }).nullable(),
  })),
  /** So many more that are not in `wishes`. */
  more: z.int(),
  /** One was read with the access of a person, so it stands in `wishes` for nobody. */
  isTheirs: z.boolean(),
  /** What the clock showed where they are, when a person was asked. Only with `hours`. */
  time: Clock.nullable(),
  /** Who can note that no agent writes to them any more (`said_no.add`): this person, others of the area, or nobody, because the area has no such list. */
  notesNo: z.enum(['you', 'others', 'nobody']),
})

export const askedOtherwiseView = ({ settings }: Pick<Runtime, 'settings'>, area: string, { askedOtherwise }: Pick<ApprovalRequest, 'askedOtherwise'>, roles: readonly string[]): z.input<typeof AskedOtherwise> | null =>
  (askedOtherwise ? { ...askedOtherwise, notesNo: !hasFeature(settings, area, 'organization_rules') ? 'nobody' : roles.includes('operator') ? 'you' : 'others' } : null)
