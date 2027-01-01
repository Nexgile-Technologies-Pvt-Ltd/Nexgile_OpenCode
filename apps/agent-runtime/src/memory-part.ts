/**
 * The memory of agents in the program (docs/agents/memory.md): which fields name a person who signs in here, what programs may add, and which memory
 * services an area may use, as the settings say it, and the part that goes on with what people delete together, also after this program or another one was stopped in the middle.
 */
import { isDeepStrictEqual } from 'node:util'
import { deleteOnward, ENTRY_KINDS, FADING, type HealthRules, IMPORTANCE, type KindRule, MEMORY_SERVICE_NAMES, type MemoryPeople, type MemoryRules, NO_KIND_RULE, type PersonLink, SERVICE_WITHIN_MS, USUAL_HEALTH, USUAL_KINDS, USUAL_OWNERS } from '@nexgile/agent-runtime/agent-memory'
import type { Clock } from '@nexgile/agent-runtime/contracts'
import type { Store } from '@nexgile/agent-runtime/store'
import { whereWaits } from '@nexgile/agent-runtime/waiting'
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

/** Whoever has none of them does not see the page Memory (`READERS` of its routes). */
const MEMORY_ROLES = ['operator', 'auditor'] as const
const MOST_OWN_KINDS = 20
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

const isUsualKind = (kind: string): boolean => (ENTRY_KINDS as readonly string[]).includes(kind)
const Names = (what: string, name: z.ZodType<string>) => z.array(name).min(1, `names nobody, so nobody would have such an entry. Leave "${what}" out when everybody may`).max(100).transform((names) => [...new Set(names)]).nullish().transform((v) => v ?? null)
const AgentName = z.string().regex(/^[a-z0-9][\w-]*(\/[A-Za-z0-9][\w-]*)?$/, 'is not a package, such as offers, or an agent of one, such as offers/writer')
const Importance = z.enum(IMPORTANCE, { error: `is none of ${IMPORTANCE.join(', ')}` })
const Fades = z.enum(FADING, { error: `is none of ${FADING.join(', ')}` })
/** What the area says about one kind of entries. */
const Kind = z
  .strictObject({
    words: z.array(z.string().trim().min(2).max(60).regex(/[\p{L}\p{N}]/u, 'has no letter and no number')).max(50).nullish().transform((v): string[] => [...new Set(v)]),
    importance: Importance.nullish().transform((v) => v ?? null),
    fades: Fades.nullish().transform((v) => v ?? null),
    agents: Names('agents', AgentName),
    programs: Names('programs', z.string().trim().min(1).max(200)),
    roles: Names('roles', z.enum(MEMORY_ROLES, { error: `is not one of the roles that see the memory: ${MEMORY_ROLES.join(', ')}` })),
  })
  .nullish()
  .transform((v): KindRule => v ?? NO_KIND_RULE)
/** Its own kinds as a list, or every kind with what the area says about it, its own ones among them. */
const Kinds = z.unknown().transform((given, ctx): Pick<MemoryRules, 'kinds' | 'ofKind'> => {
  if (given === undefined || given === null) return { kinds: [], ofKind: {} }
  const isList = Array.isArray(given)
  const problem = (path: Array<string | number>, message: string): void => void ctx.addIssue({ code: 'custom', path, message })
  if (typeof given !== 'object') {
    problem([], 'needs a list of kinds, or each kind with what holds for it')
    return z.NEVER
  }
  const [names, ofKind]: [string[], Record<string, KindRule>] = [[], {}]
  for (const [at, [key, rule]] of (isList ? given.map((name: unknown): [unknown, unknown] => [name, null]) : Object.entries(given)).entries()) {
    const path = isList ? [at] : [String(key)]
    const name = KindName.safeParse(key)
    if (!name.success) problem(path, name.error.issues[0]!.message)
    else if (isList && isUsualKind(name.data)) problem(path, 'is a kind that each area has already')
    else {
      if (!isUsualKind(name.data)) names.push(name.data)
      const said = Kind.safeParse(rule)
      if (!said.success) for (const issue of said.error.issues) problem([...path, ...issue.path.map((part) => (typeof part === 'number' ? part : String(part)))], issue.message)
      else if (!isDeepStrictEqual(said.data, NO_KIND_RULE)) ofKind[name.data] = said.data
    }
  }
  const kinds = [...new Set(names)]
  if (kinds.length > MOST_OWN_KINDS) problem([], `names more than ${MOST_OWN_KINDS} kinds of its own`)
  return { kinds, ofKind }
})

const HealthSaid = z.strictObject({
  at: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'is no time of day, such as "02:00"').nullish().transform((v) => v ?? USUAL_HEALTH.at),
  days: z.int().min(1).max(3_650).nullish().transform((v) => v ?? USUAL_HEALTH.days),
  usd: z.number().min(0).max(1_000).nullish().transform((v) => v ?? USUAL_HEALTH.usd),
})
/** `false`: nobody looks for what is wrong. */
const Health = z.unknown().transform((given, ctx): HealthRules | null => {
  if (given === false) return null
  const said = HealthSaid.nullish().safeParse(given)
  if (said.success) return said.data ?? USUAL_HEALTH
  for (const issue of said.error.issues) ctx.issues.push({ ...issue, input: given } as (typeof ctx.issues)[number])
  return z.NEVER
})

export interface MemoryOfArea extends MemoryRules {
  /** Which memory services of other companies its administrators may connect, by their names. Null: each one that the Runtime knows. Empty: none, and what agents remember stays in this network. */
  services: string[] | null
  /** So long a step waits for such a service, in seconds. Then it goes on with what the database of the Runtime has. */
  waitSeconds: number
  /** When the Runtime looks every night for what is wrong in the memory, and what that may cost. Null: it does not. */
  health: HealthRules | null
}
const USUAL: MemoryOfArea = { people: {}, owners: USUAL_OWNERS, ...USUAL_KINDS, programs: { ask: false, longestMs: PROGRAM_DAYS * DAY_MS }, services: null, waitSeconds: SERVICE_WITHIN_MS / 1000, health: USUAL_HEALTH }

/** The settings say nothing of their own there. */
export const isUsualFor = (name: 'owners' | 'programs' | 'kinds' | 'usualKinds' | 'ofKind' | 'weight' | 'health', memory: MemoryOfArea): boolean => isDeepStrictEqual(memory[name], USUAL[name])

/** `memory` of an area. */
export const memorySchema = z
  .strictObject({
    services: z.array(z.enum(MEMORY_SERVICE_NAMES, { error: `is none of the memory services that the Runtime knows: ${MEMORY_SERVICE_NAMES.join(', ')}` })).nullish().transform((v): string[] | null => (v ? [...new Set(v)] : null)),
    health: Health.prefault(null),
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
    kinds: Kinds.prefault(null),
    usualKinds: z.array(z.enum(ENTRY_KINDS, { error: `is none of the usual kinds: ${ENTRY_KINDS.join(', ')}` })).nullish().transform((v): string[] | null => (v ? ENTRY_KINDS.filter((kind) => v.includes(kind)) : null)),
    weight: z
      .strictObject({ importance: Importance.nullish().transform((v) => v ?? 'usual'), fades: Fades.nullish().transform((v) => v ?? 'never'), readingKeeps: z.boolean().nullish().transform((v) => v ?? false) })
      .nullish()
      .transform((v): MemoryRules['weight'] => v ?? USUAL.weight),
    programs: z
      .strictObject({ ask: z.boolean().nullish().transform((v) => v ?? false), days: z.int().min(1).max(3_650).nullish().transform((v) => v ?? PROGRAM_DAYS) })
      .nullish()
      .transform((v): MemoryRules['programs'] => (v ? { ask: v.ask, longestMs: v.days * DAY_MS } : USUAL.programs)),
  })
  .superRefine(({ kinds: { kinds, ofKind }, usualKinds }, ctx) => {
    const left = usualKinds === null ? [] : Object.keys(ofKind).filter((kind) => isUsualKind(kind) && !usualKinds.includes(kind))
    for (const kind of left) ctx.addIssue({ code: 'custom', path: ['kinds', kind], message: 'is not among the "usualKinds" of this area' })
    if (usualKinds?.length === 0 && kinds.length === 0) ctx.addIssue({ code: 'custom', path: ['usualKinds'], message: 'leaves no kind at all. Name one, or a kind of your own under "kinds"' })
  })
  .transform(({ kinds, ...rest }): MemoryOfArea => ({ ...rest, ...kinds }))
  .nullish()
  .transform((v): MemoryOfArea => v ?? USUAL)

/** What the settings say about the memory of an area, for the parts of it that the switch `memory` brings. Null: the switch is off there. */
export const memoryRules = (settings: Pick<Settings, 'areas'>) => (area: string): MemoryRules | null => (hasFeature(settings, area, 'memory') ? (settings.areas.find(({ id }) => id === area)?.memory ?? null) : null)

const LOOK_EVERY_MS = 5_000

/** Goes on with every deletion that is not over. */
export function memoryPart({ settings, store, clock, log }: { settings: Pick<Settings, 'areas'>; store: Store; clock: Clock; log: Log }): Part {
  let isOver = false
  const where = whereWaits({ store, clock }, 'memory.where_deletions', ['memoryDeletions'])
  const look = async (): Promise<void> => {
    for (const id of await where.among(settings.areas.map((area) => area.id))) {
      try {
        await deleteOnward({ store, clock }, id, () => isOver)
      } catch (err) {
        log.error('memory_deletion_waits', { area: id, ...errorWords(err) })
      }
    }
  }
  return lookingPart('memory', look, LOOK_EVERY_MS, () => void (isOver = true))
}
