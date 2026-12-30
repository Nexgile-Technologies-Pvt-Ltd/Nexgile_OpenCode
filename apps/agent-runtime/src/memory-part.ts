/**
 * The memory of agents in the program (docs/agents/memory.md): which fields name a person who signs in here and which memory services an area
 * may use, as the settings say it, and the part that goes on with what people delete together, also after this program or another one was stopped in the middle.
 */
import { deleteOnward, MEMORY_SERVICE_NAMES, type MemoryPeople, type PersonLink, SERVICE_WITHIN_MS } from '@nexgile/agent-runtime/agent-memory'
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

export interface MemoryOfArea {
  people: MemoryPeople
  /** Which memory services of other companies its administrators may connect, by their names. Null: each one that the Runtime knows. Empty: none, and what agents remember stays in this network. */
  services: string[] | null
  /** So long a step waits for such a service, in seconds. Then it goes on with what the database of the Runtime has. */
  waitSeconds: number
}
const USUAL: MemoryOfArea = { people: {}, services: null, waitSeconds: SERVICE_WITHIN_MS / 1000 }

/** `memory` of an area. */
export const memorySchema = z
  .strictObject({
    services: z.array(z.enum(MEMORY_SERVICE_NAMES, { error: `is none of the memory services that the Runtime knows: ${MEMORY_SERVICE_NAMES.join(', ')}` })).nullish().transform((v): string[] | null => (v ? [...new Set(v)] : null)),
    waitSeconds: z.number().min(0.2).max(30).nullish().transform((v) => v ?? USUAL.waitSeconds),
    people: z
      .record(FieldNameSchema, Links)
      .refine((people) => Object.keys(people).length <= 50, 'names more than 50 fields')
      .nullish()
      .transform((v): MemoryPeople => v ?? {}),
  })
  .nullish()
  .transform((v): MemoryOfArea => v ?? USUAL)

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
