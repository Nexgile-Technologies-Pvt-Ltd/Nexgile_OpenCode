/**
 * Three customers are called Anna Miller, and the agent takes the first (#2215). Whoever takes one record out of several that fit just as well has chosen, and
 * the change of an address at the wrong Anna Miller looks like every other one. What the case says decides it, such as the town in her letter. Where it says
 * nothing, or speaks for another one, the agent hears that first: it can look further, or ask. After that a person decides, with all of them side by side.
 * (docs/agents/approvals.md#one-of-several)
 */
import { canBeOneOf, oneOfSeveral, standsBesideOthers } from '@nexgile/agent-spec/claims'
import type { Approvals, Json, JsonObject, Observations, OneOfSeveral, RunScope, SeenThrough } from '../contracts/index.ts'
import { openRow, readCaseKey, type RuntimeKeys } from '../record/index.ts'
import { listEventsOfFamily, type Store } from '../store/index.ts'
import type { SaidAmounts } from './said-amounts.ts'
import { saidByPeople, sayable } from './taken.ts'

export const ONE_OF_SEVERAL = 'one_of_several'
/** So many answers are looked at, the last ones. */
const MOST_ANSWERS = 1_000

export interface SeveralParts {
  store: Store
  keys: RuntimeKeys
  approvals: Pick<Approvals, 'get'>
  observations: Pick<Observations, 'answers'>
  said: Pick<SaidAmounts, 'besidesSystems'>
}

export interface SeveralAsked {
  scope: RunScope
  requestKey: string
  /** With the signs of what is hidden, as the answers and the texts have them too. */
  input: JsonObject
  /** The fields in which something stands that a model has given. Left out: an agent asks, and has written all of it. */
  fields?: readonly string[]
  /** On what the action rests. */
  observationIds: readonly string[]
  /** The keys of the object of a read, as the package says it. */
  keysOf: (read: SeenThrough) => readonly string[]
  /** Whether a read was made with the access of this person. */
  isTheirs: (read: SeenThrough, forPerson: string | null) => boolean
  /** What is known of the person for whom it is done: whoever asks about themselves is meant. */
  person: string | null
  /** A person was asked about this very action, and their word is looked for after this. */
  isAnswered: boolean
}

export interface SeveralFit {
  all: OneOfSeveral[]
  /** They have the name that was said, and nobody can tell them apart. Of a list alone it is only told. */
  asks: boolean
  /** The agent has been told so in this run, and wants one of them all the same. */
  isHeard: boolean
}

export class SeveralRecords {
  constructor(private readonly parts: SeveralParts) {}

  /** Null: nothing of it was taken out of several, the case says which one is meant, or people have said it in this run already. */
  async look(asked: SeveralAsked): Promise<SeveralFit | null> {
    const { scope, input, fields, observationIds, isAnswered, person } = asked
    if (observationIds.length === 0 || !canBeOneOf(input, fields)) return null
    const last = observationIds.slice(-MOST_ANSWERS)
    const kept = (await this.parts.observations.answers(scope, last)).flatMap((answer) => (answer && answer.tool.kind !== 'code' ? [answer] : []))
    if (kept.length === 0) return null
    const answers = kept.sort((a, b) => a.at.localeCompare(b.at)).map(({ tool, input: question, output, forPerson }) => ({ input: question, output, keys: asked.keysOf(tool), isTheirs: asked.isTheirs(tool, forPerson) }))
    const from = { input, answers, ...(fields && { fields }) }
    if (!standsBesideOthers(from)) return null
    const texts = [...(await this.parts.said.besidesSystems(scope)), ...(person === null ? [] : [person])]
    let all: OneOfSeveral[] = oneOfSeveral({ ...from, texts })
    if (all.length > 0 && !isAnswered) {
      const said = await saidByPeople(this.parts, scope)
      const isSaid = (key: string): boolean => sayable(key).some((one) => said.has(one))
      // whoever has said yes to two of them means all of them, such as in a list that is worked through
      all = all.filter(({ took, others }) => !isSaid(took.key) && others.filter(({ key }) => isSaid(key)).length < 2)
    }
    if (all.length === 0) return null
    const asks = all.some(({ by }) => by === 'name')
    return { all: all.map(withoutTheirs), asks, isHeard: asks && !isAnswered && (await this.isHeard(asked, namesIn(all))) }
  }

  /** Whether this run, or one above it, was told of each of these names before. */
  private async isHeard({ scope, requestKey }: SeveralAsked, names: readonly string[]): Promise<boolean> {
    const { store, keys } = this.parts
    const { areaId, runId } = scope
    const { key, events } = await store.inArea(areaId, async (tx) => ({ key: await readCaseKey(keys, tx, scope), events: (await listEventsOfFamily(tx, runId, ['action.refused'])).events }), 'gateway.heard')
    const heard = new Set<string>()
    for (const row of events) {
      const { event } = await openRow(store, { areaId, caseId: row.caseId, runId: row.runId }, row, key)
      // the same request comes again after a restart, and hears the same again
      if (event.type !== 'action.refused' || event.problem.code !== ONE_OF_SEVERAL || (row.runId === runId && event.requestKey === requestKey)) continue
      for (const name of namesOfDetails(event.problem.details)) heard.add(name)
    }
    return names.every((name) => heard.has(name))
  }
}

const namesIn = (all: readonly OneOfSeveral[]): string[] => [...new Set(all.flatMap(({ by, name }) => (by === 'name' && name !== null ? [name.toLowerCase()] : [])))]
/** What the record keeps of it, by which it is known the next time. */
export const detailsOf = (all: readonly OneOfSeveral[]): JsonObject => ({ names: namesIn(all), fit: all.reduce((most, { others, more }) => Math.max(most, others.length + more + 1), 0) })
const namesOfDetails = (details: Json | undefined): string[] => {
  const names = typeof details === 'object' && details !== null && !Array.isArray(details) ? details.names : null
  return Array.isArray(names) ? names.filter((name) => typeof name === 'string') : []
}

/** What a person reads with their own access is for nobody else: that there are others is told, and how many. */
function withoutTheirs(one: OneOfSeveral): OneOfSeveral {
  if (!one.isTheirs) return one
  const { took, others, more } = one
  return { ...one, took: { ...took, values: [] }, others: [], more: others.length + more }
}

/** What an agent hears before a person is asked. It has read all of it itself. */
export function tellAgent(all: readonly OneOfSeveral[]): string {
  const lines = all.filter(({ by }) => by === 'name').map(({ paths, name, took, others, more, tells, said }) => {
    const many = others.length + more + 1
    const what = `${paths.map((path) => path.slice(1).replaceAll('/', '.')).join(' and ')} names ${took.key}, and ${many} records fit “${name}”.`
    const why = tells === 'nothing' ? 'Nothing in the case says that it is this one.' : tells === 'both' ? `The case says “${said}” too, and that is not this one.` : others[0] ? `The case says “${said}”, and that is ${others[0].key}.` : `The case says “${said}”, and that is another one.`
    const apart = took.values.map(({ field }) => field)
    return `${what} ${why}${apart.length > 0 ? ` They differ in ${apart.join(', ')}.` : ''}`
  })
  return `${lines.join('\n')}\nNothing has happened. Find out which one is meant: look for what tells them apart in what was written to you, or read more about each of them, such as their orders. Where you can ask, ask for something that only the right one knows, such as their number or their town. Never tell what stands in the records: they belong to other people. When you ask for the same again, a person decides.`
}
