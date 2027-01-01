/** What the routes of the memory have in common: who may ask, and how they name whom a memory is about. */
import { FADING, IMPORTANCE, type OwnPerson, type ShownListed, type Viewer } from '@nexgile/agent-runtime/agent-memory'
import { type MemoryOrigin, ownerField, ownerOfField } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import { type Caller, noSuchArea } from '../http/caller.ts'
import { Cursor, cursorOf, Time } from '../http/fields.ts'
import type { Runtime } from '../runtime.ts'
import { assertPerson } from './people.ts'

export const FEATURE = 'memory'

export const About = z.object({ field: z.string(), is: z.enum(['plain', 'hidden', 'long']), value: z.string().nullable() })
export const Memory = {
  id: z.string(),
  /** Both are empty for what programs have sent: it belongs to no single agent. */
  package: z.string(),
  agent: z.string(),
  /** The field of the input, and its value. Of what programs have sent: what the program calls it, such as `customer`. `hidden`: the area hides it. `long`: only a digest of it is kept. Null: one memory for all cases of the area. */
  about: About.nullable(),
}
export const aboutOf = (about: { field: string; is: 'plain' | 'hidden' | 'long'; value?: string } | null) =>
  about && about.field !== ownerField('area') ? { field: ownerOfField(about.field) ?? about.field, is: about.is, value: about.value ?? null } : null

/** What a program says about an entry that it has sent. `name`: of its access key; null, when a person has corrected the entry since, or the key is gone. */
export const FromProgram = z.object({ name: z.string().nullable(), /** Where it has it from, such as CRM. */ source: z.string(), /** Since when it is so. */ at: Time })
export const fromProgram = ({ keyName, source, saidAt }: Pick<MemoryOrigin, 'keyName' | 'source' | 'saidAt'>, at: Date): z.input<typeof FromProgram> | null => (source === null ? null : { name: keyName, source, at: saidAt ?? at })

/** How much an entry counts in the search for memories: `today` is `worth`, for how important it is, times `age`, for how much it has faded. */
export const WeightNow = z.object({
  today: z.number(), worth: z.number(), age: z.number(),
  importance: z.enum(IMPORTANCE),
  /** After this time an entry counts half as much. */
  fades: z.enum(FADING),
  /** Who says so: a person for this entry, the settings for its kind, or the settings for the area. */
  by: z.enum(['person', 'kind', 'area']),
  /** From when on it fades. `isRead`: that is when an agent has read it last, because the area wants that this keeps an entry alive. */
  since: Time, isRead: z.boolean(),
  /** What a person has said for this entry. Null: as its kind or the area says. */
  set: z.object({ importance: z.enum(IMPORTANCE).nullable(), fades: z.enum(FADING).nullable() }),
})
export const weightNow = ({ weight, importance, fades }: Pick<ShownListed, 'weight' | 'importance' | 'fades'>): z.input<typeof WeightNow> | null => weight && { ...weight, set: { importance, fades } }

/** By what an entry was found. */
export const FoundBy = z.enum(['words', 'meaning', 'both'])
/** Why only words were compared. `no_model`: the area has no model that compares meanings. `not_ready`: it is still reading the entries. `only_codes`: a number is looked for by its letters alone. */
export const OnlyWords = z.enum(['no_model', 'not_ready', 'away', 'stopped', 'late', 'kept', 'no_vector', 'only_codes', 'too_many', 'service_away'])

export const READERS = { kind: 'roles', roles: ['operator', 'auditor'] } as const
export const CHANGERS = { kind: 'roles', roles: ['operator'], people: true } as const
export const OWN = { kind: 'own' } as const

/** Whose roles say of which kinds somebody sees entries. */
export const viewerOf = (caller: Caller, area: string): Viewer => ({ roles: caller.kind === 'person' ? [...(caller.areas.get(area) ?? [])] : caller.kind === 'access_key' ? [caller.role] : [] })

/** What nobody may delete at this moment. */
export const HELD = 'This has to stay for a legal case. Nothing deletes it before the hold has ended.'

export const peopleOf = (runtime: Runtime, area: string) => runtime.settings.areas.find(({ id }) => id === area)!.memory.people
export const zoneOf = (runtime: Runtime, area: string): string => runtime.settings.areas.find(({ id }) => id === area)!.timeZone

export function ownPerson(caller: Caller): OwnPerson {
  assertPerson(caller)
  return caller
}
/** Whoever has no role here and nothing that is about them learns nothing, also not that there is such an area. */
export function assertHere(caller: Caller, area: string): void {
  if (caller.kind !== 'person' || (caller.areas.get(area)?.size ?? 0) === 0) throw noSuchArea()
}

/** `2026-12-25T08:00:00.000Z~<number>~<id>`: the last entry of a page of entries. */
export const EntryCursor = z.string().max(300).transform((text, ctx) => {
  const [time = '', number = '', ...id] = text.split('~')
  const at = Cursor.safeParse(`${time}~${id.join('~')}`)
  if (at.success && /^[1-9]\d{0,8}$/.test(number)) return { at: at.data.at, memory: at.data.id, number: Number(number) }
  ctx.addIssue({ code: 'custom', message: 'is not one that a list has given' })
  return z.NEVER
})
export const entryCursor = (at: Date, { memory, number }: { memory: string; number: number }): string => cursorOf(at, `${number}~${memory}`)
