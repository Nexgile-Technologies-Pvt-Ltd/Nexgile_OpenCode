/**
 * The memory of agents in the program (docs/agents/memory.md): which fields name a person who signs in here, what programs may add, and which memory
 * services an area may use, as the settings say it, and the part that goes on with what people delete together, also after this program or another one was stopped in the middle.
 */
import { isDeepStrictEqual } from 'node:util'
import { deleteOnward, ENTRY_KINDS, MEMORY_SERVICE_NAMES, type MemoryPeople, type MemoryRules, type PersonLink, SERVICE_WITHIN_MS, USUAL_OWNERS } from '@nexgile/agent-runtime/agent-memory'
import type { Clock } from '@nexgile/agent-runtime/contracts'
import type { Store } from '@nexgile/agent-runtime/store'
import { FieldNameSchema } from '@nexgile/agent-spec/schema'
import { z } from 'zod'
import { hasFeature } from './features.ts'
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

const DAY_MS = 24 * 60 * 60 * 1000
/** So long an entry of a program is kept when nothing else is said. */
const PROGRAM_DAYS = 365

/** What has entries of its own: `customer`. It stands in an answer and in the record as `customer-3.1`. */
const OwnerName = z.string().regex(/^[a-z][a-z0-9_]{0,39}$/, 'needs small letters from a to z, numbers and "_", at most 40, and begins with a letter')
const Fields = z.unknown().transform((given, ctx): string[] => {
  const fields = Array.isArray(given) ? (given as unknown[]) : [given]
  if (fields.length === 0 || fields.length > 20) ctx.addIssue({ code: 'custom', message: 'needs one to twenty names of fields' })
  return [...new Set(fields.flatMap((field, at) => {
    const { data } = FieldNameSchema.safeParse(field)
    if (data !== undefined) return [data]
    ctx.addIssue({ code: 'custom', path: Array.isArray(given) ? [at] : [], message: 'is not the name of a field' })
    return []
  }))]
})
const KindName = z.string().trim().regex(/^\p{L}[\p{L}\p{N} _-]{0,39}$/u, 'needs letters, numbers, spaces, "_" and "-", at most 40, and begins with a letter')

export interface MemoryOfArea extends MemoryRules {
  /** Which memory services of other companies its administrators may connect, by their names. Null: each one that the Runtime knows. Empty: none, and what agents remember stays in this network. */
  services: string[] | null
  /** So long a step waits for such a service, in seconds. Then it goes on with what the database of the Runtime has. */
  waitSeconds: number
}
const USUAL: MemoryOfArea = { people: {}, owners: USUAL_OWNERS, kinds: [], programs: { ask: false, longestMs: PROGRAM_DAYS * DAY_MS }, services: null, waitSeconds: SERVICE_WITHIN_MS / 1000 }

/** The settings say nothing of their own there. */
export const isUsualFor = (name: 'owners' | 'programs', memory: MemoryOfArea): boolean => isDeepStrictEqual(memory[name], USUAL[name])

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
    owners: z
      .record(OwnerName, Fields)
      .superRefine((owners, ctx) => {
        if (Object.keys(owners).length > 20) ctx.addIssue({ code: 'custom', message: 'names more than 20 kinds' })
        if (Object.hasOwn(owners, 'area')) ctx.addIssue({ code: 'custom', path: ['area'], message: 'is the area itself, which no field names' })
      })
      .nullish()
      .transform((v): MemoryRules['owners'] => ({ ...USUAL_OWNERS, ...v })),
    kinds: z
      .array(KindName)
      .max(20, 'names more than 20 kinds')
      .superRefine((kinds, ctx) => {
        for (const [at, kind] of kinds.entries()) if ((ENTRY_KINDS as readonly string[]).includes(kind)) ctx.addIssue({ code: 'custom', path: [at], message: 'is a kind that each area has already' })
      })
      .nullish()
      .transform((v): string[] => [...new Set(v)]),
    programs: z
      .strictObject({ ask: z.boolean().nullish().transform((v) => v ?? false), days: z.int().min(1).max(3_650).nullish().transform((v) => v ?? PROGRAM_DAYS) })
      .nullish()
      .transform((v): MemoryRules['programs'] => (v ? { ask: v.ask, longestMs: v.days * DAY_MS } : USUAL.programs)),
  })
  .nullish()
  .transform((v): MemoryOfArea => v ?? USUAL)

/** What the settings say about the memory of an area, for the parts of it that the switch `memory` brings. Null: the switch is off there. */
export const memoryRules = (settings: Pick<Settings, 'areas'>) => (area: string): MemoryRules | null => (hasFeature(settings, area, 'memory') ? (settings.areas.find(({ id }) => id === area)?.memory ?? null) : null)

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
