/**
 * The memory of agents in the program (docs/agents/memory.md): which fields name a person who signs in here, as the settings say it, and the
 * part that goes on with what people delete together, also after this program or another one was stopped in the middle.
 */
import { deleteOnward, type MemoryPeople, type PersonLink } from '@nexgile/agent-runtime/agent-memory'
import type { Clock } from '@nexgile/agent-runtime/contracts'
import type { Store } from '@nexgile/agent-runtime/store'
import { FieldNameSchema } from '@nexgile/agent-spec/schema'
import { z } from 'zod'
import { errorWords, type Log } from './log.ts'
import { lookingPart, type Part } from './parts.ts'
import type { Settings } from './settings.ts'

const Link = z.union([z.literal('email'), z.strictObject({ group: z.string().max(300).refine((name) => name.split('*').length === 2 && name.length > 1) })])
/** One, or a list of them. */
const Links = z.unknown().transform((given, ctx): PersonLink[] => {
  const links = Array.isArray(given) ? (given as unknown[]) : [given]
  if (links.length === 0 || links.length > 10) ctx.addIssue({ code: 'custom', message: 'needs one to ten ways in which a sign-in says this value' })
  return links.flatMap((link, at) => {
    const { data } = Link.safeParse(link)
    if (data !== undefined) return [data]
    ctx.addIssue({ code: 'custom', path: Array.isArray(given) ? [at] : [], message: 'is neither "email" nor a group such as { group: "staff-*" }, with one "*" where the value of the field stands' })
    return []
  })
})

/** `memory` of an area. */
export const memorySchema = z
  .strictObject({
    people: z
      .record(FieldNameSchema, Links)
      .refine((people) => Object.keys(people).length <= 50, 'names more than 50 fields')
      .nullish()
      .transform((v): MemoryPeople => v ?? {}),
  })
  .nullish()
  .transform((v): { people: MemoryPeople } => v ?? { people: {} })

const LOOK_EVERY_MS = 5_000

/** Goes on with every deletion that is not over. */
export function memoryPart({ settings, store, clock, log }: { settings: Pick<Settings, 'areas'>; store: Store; clock: Clock; log: Log }): Part {
  let isOver = false
  const look = async (): Promise<void> => {
    for (const { id } of settings.areas) {
      try {
        await deleteOnward({ store, clock }, id, () => isOver)
      } catch (err) {
        log.error('memory_deletion_waits', { area: id, ...errorWords(err) })
      }
    }
  }
  return lookingPart('memory', look, LOOK_EVERY_MS, () => void (isOver = true))
}
