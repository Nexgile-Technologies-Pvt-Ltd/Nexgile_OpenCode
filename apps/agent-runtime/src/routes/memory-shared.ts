/** What the routes of the memory have in common: who may ask, and how they name whom a memory is about. */
import type { OwnPerson } from '@nexgile/agent-runtime/agent-memory'
import { z } from 'zod'
import { type Caller, noSuchArea } from '../http/caller.ts'
import type { Runtime } from '../runtime.ts'
import { assertPerson } from './people.ts'

export const FEATURE = 'memory'

export const About = z.object({ field: z.string(), is: z.enum(['plain', 'hidden', 'long']), value: z.string().nullable() })
export const Memory = {
  id: z.string(),
  package: z.string(),
  agent: z.string(),
  /** The field of the input, and its value. `hidden`: the area hides it. `long`: only a digest of it is kept. Null: one memory for all cases of the area. */
  about: About.nullable(),
}
export const aboutOf = (about: { field: string; is: 'plain' | 'hidden' | 'long'; value?: string } | null) => about && { field: about.field, is: about.is, value: about.value ?? null }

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
