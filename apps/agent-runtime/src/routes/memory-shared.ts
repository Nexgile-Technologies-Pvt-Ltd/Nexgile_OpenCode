/** What the routes of the memory have in common: who may ask, and how they name whom a memory is about. */
import type { OwnPerson } from '@nexgile/agent-runtime/agent-memory'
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

export const READERS = { kind: 'roles', roles: ['operator', 'auditor'] } as const
export const CHANGERS = { kind: 'roles', roles: ['operator'], people: true } as const
export const OWN = { kind: 'own' } as const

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
