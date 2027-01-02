import type { listNotReached } from '@nexgile/agent-runtime/store'
import { z } from 'zod'

/** Somebody who was asked, and whom no email about it reaches. `refused`: the mail server does not take their address. `given_up`: their mailbox took none for ten hours. */
export const NotReached = z.object({ name: z.string(), /** It is whoever reads this. */ isYou: z.boolean(), because: z.enum(['refused', 'no_address', 'given_up']) })

export const notReachedView = (people: Awaited<ReturnType<typeof listNotReached>>, reader: string): z.input<typeof NotReached>[] => people.map(({ person, name, because }) => ({ name, isYou: person === reader, because }))
