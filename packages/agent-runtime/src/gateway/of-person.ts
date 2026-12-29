/**
 * The person for whom the run works, in what an action or a read tells its system (docs/agents/package-format.md, "The person in an action").
 * It comes from the list of people of the area, for each request anew: no model, no text of a chat and no file has a say in it.
 */
import { ofRunPerson, type RunPerson, type RunPersonField } from '@nexgile/agent-spec/expr'
import { signsIn } from '../content-checks/signs.ts'
import type { JsonObject, RunScope } from '../contracts/index.ts'
import type { GatewayFacts, PersonFacts } from './parts.ts'
import type { OfPerson, PreparedTool } from './release.ts'
import { Refused } from './refused.ts'

export const asRunPerson = (id: string, { name, email }: Pick<PersonFacts, 'name' | 'email'>): RunPerson => ({ id, name, email })

/** Also somebody who has no access any more: what was done for them is still looked after, and can be taken back. */
export async function personNow(facts: Pick<GatewayFacts, 'person'>, areaId: string, id: string | null): Promise<RunPerson | null> {
  const known = id === null ? null : await facts.person(areaId, id)
  return known && asRunPerson(id!, known)
}

const WORDS: Readonly<Record<RunPersonField, string>> = { email: 'the email address', name: 'the name', id: 'the number' }
/** Why it is not done: it needs something of the person that nobody knows. */
export function lacksOf({ needed }: OfPerson, person: RunPerson | null): Refused | null {
  const field = needed.find((one) => ofRunPerson(person, one) === null)
  if (field === undefined) return null
  if (person === null) return new Refused('no_person', `This needs ${WORDS[field]} of the person for whom you work, and this run works for nobody. No input can say who it is.`)
  const why = field === 'email' ? 'The sign-in service has confirmed no email address of theirs.' : 'Their account has none.'
  return new Refused('person_unknown', `This needs ${WORDS[field]} of the person for whom you work, and it is not known here. ${why} No input can say it, so do not ask them for it.`)
}

/**
 * The input with the person in it. Whoever asks cannot write these fields. `kept`: of an undo, whose input comes from what was done before, and so
 * names the person of that time.
 */
export function withPersonIn({ person: uses }: Pick<PreparedTool, 'person'>, input: JsonObject, person: RunPerson | null, kept = false): JsonObject {
  if (!uses || uses.fields.length === 0) return input
  const given = uses.fields.find(([name]) => Object.hasOwn(input, name))
  if (given && !kept) throw new Refused('bad_input', `The input does not fit. ${given[0]}: leave it out. The Runtime writes ${WORDS[given[1]]} of the person for whom you work into it, and nobody else can.`)
  const filled = uses.fields.flatMap(([name, of]) => {
    const value = Object.hasOwn(input, name) ? null : ofRunPerson(person, of)
    return value === null ? [] : [[name, value] as const]
  })
  return { ...input, ...Object.fromEntries(filled) }
}

const LONGEST_NAME = 200
/** For whoever decides about it: which fields of the input nobody but the Runtime has written, and what the person is called. A value that the area hides stays hidden. */
export function shownPerson({ person: uses }: Pick<PreparedTool, 'person'>, shown: JsonObject, person: RunPerson | null): { person?: { name: string; fields: string[] } } {
  const fields = (uses?.fields ?? []).flatMap(([name]) => (Object.hasOwn(shown, name) && signsIn(String(shown[name])).length === 0 ? [name] : []))
  const name = person?.name?.trim()
  return name && fields.length > 0 ? { person: { name: [...name].slice(0, LONGEST_NAME).join(''), fields } } : {}
}

/** For what the steps of a run know of them: `forPerson` as in `RunStart`, and in a channel whoever wrote the message. */
export const peopleOfRuns = (facts: Pick<GatewayFacts, 'person' | 'talkers'>) => ({
  async of({ scope: { areaId, runId }, forPerson }: { scope: Pick<RunScope, 'areaId' | 'runId'>; forPerson: string | null }): Promise<RunPerson | null> {
    return personNow(facts, areaId, forPerson ?? (await facts.talkers(areaId, [runId])).get(runId) ?? null)
  },
})

/** What the call itself tells the system of the person, for the checks of what leaves. */
export const toldOf = (uses: Pick<OfPerson, 'named'>, person: RunPerson | null): JsonObject =>
  Object.fromEntries(uses.named.flatMap((field) => { const value = ofRunPerson(person, field); return value === null ? [] : [[field, value] as const] }))
