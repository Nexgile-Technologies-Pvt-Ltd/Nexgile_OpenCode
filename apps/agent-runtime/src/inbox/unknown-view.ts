/**
 * An attempt of which nobody knows how it ended, and a loud entry: what was sent, what the system said when it was last asked, and what
 * people said who looked. The ledger holds them (GTW-3); a person answers here.
 */
import type { JsonObject } from '@nexgile/agent-runtime/contracts'
import { mayQuoteSystem } from '@nexgile/agent-runtime/gateway'
import type { LedgerAttempt } from '@nexgile/agent-runtime/ledger'
import { getRelease, getRunFacts, listRuns, namesOfIds, placesOfLooks } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import { Id, RunNames, runNames, Time } from '../http/fields.ts'
import { PackageNames } from '../runs/package-names.ts'
import { looksAs, type Reader } from '../runs/others-data.ts'
import { namesOfRun, packageOf } from '../runs/packages.ts'
import { EVENTS_PAGE } from '../runs/told.ts'
import type { Runtime } from '../runtime.ts'
import { Fields, fieldsOf, inOrder } from './fields.ts'
import { KeptField } from './kept-otherwise.ts'
import { RunOf, runOf } from './run-of.ts'

export const ContradictionKind = z.enum(['happened_after_all', 'did_not_happen', 'more_than_once', 'kept_otherwise'])
export type ContradictionKind = z.infer<typeof ContradictionKind>

/** A line of the list. */
export const UnknownLine = z.object({
  id: Id,
  /** `unknown`: a person has to look. The others are loud entries: what was seen later does not fit to what was known. */
  kind: z.union([z.literal('unknown'), ContradictionKind]),
  action: z.string(),
  /** What the package of the run calls the action. Null: it does not say, or it cannot be read now. */
  title: z.string().nullable(),
  since: Time,
  run: Id,
  ...RunNames,
})
export type UnknownLine = z.input<typeof UnknownLine>

export const UnknownView = z.object({
  id: Id,
  state: z.enum(['claimed', 'sent', 'done', 'failed', 'unknown']),
  action: z.string(),
  values: z.enum(['shown', 'deleted']),
  /** What was sent, and the fields that make it one and the same work. */
  input: z.record(z.string(), z.unknown()),
  inputFields: Fields,
  key: z.array(z.string()),
  /** The number that the system got with the call: it may show it. Null: it is not sure that it got one. */
  sentKey: z.string().nullable(),
  sentAt: Time.nullable(),
  /** How often it was sent. */
  sent: z.int(),
  /**
   * What the system says now, as far as it was asked. `at`: when it was asked for the last time. Empty words once a person has said it.
   * `asPerson`: with whose own access it was asked. Then its words are for this person and for auditors: `other_person` says that the reader
   * is neither.
   */
  system: z.object({ code: z.string(), message: z.string(), at: Time.nullable(), nextAt: Time.nullable(), saidDone: z.boolean(), asPerson: z.string().nullable(), values: z.enum(['shown', 'other_person']) }),
  /** Who has looked and could not tell, the oldest first. */
  looks: z.array(z.object({ person: z.string(), at: Time, where: z.string(), words: z.string() })),
  /** Who said how it ended. `saw`: where they looked, and their sentence. */
  answered: z.object({ person: z.string(), saw: z.string(), at: Time }).nullable(),
  contradiction: z.object({ kind: ContradictionKind, message: z.string(), at: Time, times: z.int(), isNoted: z.boolean() }).nullable(),
  /**
   * What stood there otherwise than it was sent, when the check looked. `now`: what stood there, with signs in place of hidden values; null when that was nothing. `other_person`: it
   * was read with the own access of a person, and the reader is neither this person nor an auditor.
   */
  otherwise: z.array(KeptField.extend({ isForPerson: z.boolean(), now: z.string().nullable(), values: z.enum(['shown', 'other_person']) })),
  /** The step of the run that waits for it. It failed when nobody could say how it ended, and an operator can let it go on. */
  step: z.string(),
  run: RunOf.extend({ state: z.string() }),
  you: z.object({ mayAnswer: z.boolean(), mayNote: z.boolean() }),
  names: PackageNames,
})
export type UnknownView = z.input<typeof UnknownView>

/** So many lines stand on one page. When a system was away for an hour, there can be thousands. */
export const MOST_UNKNOWN = 200

/** What waits for a person: the loud entries first, then what nobody knows, the oldest first in both. */
async function waiting({ ledger }: Runtime, area: string): Promise<LedgerAttempt[]> {
  const [unknown, loud] = await Promise.all([ledger.unknown(area, MOST_UNKNOWN), ledger.loud(area, MOST_UNKNOWN)])
  const known = new Set(loud.map(({ attemptId }) => attemptId))
  return [...loud, ...unknown.filter(({ attemptId }) => !known.has(attemptId))].slice(0, MOST_UNKNOWN)
}

/** All of them, also those for which a page has no room. */
export const countUnknown = (runtime: Runtime, area: string): Promise<number> => runtime.ledger.forPeople(area)

export async function unknownLines(runtime: Runtime, area: string): Promise<UnknownLine[]> {
  const all = await waiting(runtime, area)
  const { runs, releases } = await runtime.store.inArea(area, async (tx) => {
    const found = await listRuns(tx, { ids: [...new Set(all.map(({ scope }) => scope.runId))] })
    return { runs: new Map(found.map((run) => [run.id, run])), releases: (await Promise.all([...new Set(found.map(({ releaseId }) => releaseId))].map((id) => getRelease(tx, id)))).flatMap((one) => one ?? []) }
  }, 'inbox.unknown')
  const packages = new Map(await Promise.all(releases.map(async ({ id, digest }) => [id, await packageOf(runtime, area, digest)] as const)))
  return all.map(({ attemptId, actionId, contradiction, changedAt, scope }) => {
    const run = runs.get(scope.runId)
    const actions = (run && packages.get(run.releaseId)?.actions) ?? {}
    return {
      id: attemptId, kind: contradiction?.kind ?? 'unknown', action: actionId, title: Object.hasOwn(actions, actionId) ? actions[actionId]!.title : null,
      since: new Date(contradiction?.at ?? changedAt), run: scope.runId, ...runNames(run),
    }
  })
}

export async function unknownView(runtime: Runtime, area: string, id: string, { isOperator, ...reader }: Reader & { isOperator: boolean }): Promise<UnknownView | null> {
  const { ledger, record, store } = runtime
  const attempt = await ledger.get(area, id)
  // everything else is not a matter for a person, and stands in the run
  if (attempt === null || (attempt.state !== 'unknown' && attempt.contradiction === null && attempt.endedBy !== 'person' && attempt.otherwise.length === 0 && (await looksAt(runtime, area, attempt)).length === 0)) return null
  const { runId } = attempt.scope
  const found = await store.inArea(area, async (tx) => {
    const [run] = await listRuns(tx, { ids: [runId], limit: 1 })
    const facts = await getRunFacts(tx, runId)
    return run && facts && { run: { ...(await runOf(tx, run, null)), state: run.state }, release: facts.release.digest, valuesDeleted: facts.valuesDeleted }
  }, 'inbox.unknown')
  if (!found) return null
  const numbers = await looksAt(runtime, area, attempt)
  const events = await record.withNumbers({ areaId: area, runId, numbers, size: EVENTS_PAGE })
  const looks = events.flatMap(({ at, event }) => (event.type === 'action.looked_for' ? [{ person: event.person, at: new Date(at), where: event.where, words: event.words }] : []))
  const said = attempt.settledBy
  const sayer = said?.actor.kind === 'person' ? said.actor.id : null
  const { contradiction } = attempt
  // the sentence of a person stands in `answered`
  const problem = sayer ? null : attempt.problem
  const forPerson = typeof attempt.note?.forPerson === 'string' ? attempt.note.forPerson : null
  const pack = await packageOf(runtime, area, found.release)
  const schema = pack && Object.hasOwn(pack.actions, attempt.actionId) ? pack.actions[attempt.actionId]!.input : undefined
  const asPerson = forPerson !== null && looksAs(pack, attempt.actionId) !== 'itself' ? forPerson : null
  const isOfOther = !reader.isAuditor && asPerson !== null && asPerson !== reader.person
  const isHidden = isOfOther && problem !== null && mayQuoteSystem(problem)
  const { people } = await store.inArea(area, (tx) => namesOfIds(tx, { people: [...new Set([...looks.map(({ person }) => person), ...[sayer, asPerson].flatMap((one) => one ?? [])])] }), 'inbox.unknown')
  const isNoted = attempt.notedBy !== null
  return {
    id, state: attempt.state, action: attempt.actionId, values: found.valuesDeleted ? 'deleted' : 'shown', input: inOrder(schema, attempt.input) as JsonObject, inputFields: fieldsOf(schema), key: attempt.key,
    sentKey: attempt.keyIsSent ? attempt.sentKey : null, sentAt: attempt.sentAt, sent: attempt.sent,
    system: {
      code: problem?.code ?? '', message: isHidden ? '' : (problem?.message ?? ''), at: attempt.lookedAt, nextAt: attempt.lookAt, saidDone: attempt.isAnswered,
      asPerson: asPerson && (people[asPerson] ?? asPerson), values: isHidden ? 'other_person' : 'shown',
    },
    looks: looks.map((look) => ({ ...look, person: people[look.person] ?? look.person })),
    answered: sayer === null ? null : { person: people[sayer] ?? sayer, saw: said!.saw, at: new Date(attempt.changedAt) },
    contradiction: contradiction && { kind: contradiction.kind, message: contradiction.message, at: new Date(contradiction.at), times: contradiction.times, isNoted },
    otherwise: attempt.otherwise.map((one) => ({ ...one, ...(isOfOther ? { now: null, values: 'other_person' as const } : { values: 'shown' as const }) })),
    step: attempt.requestKey, run: found.run,
    you: { mayAnswer: isOperator && attempt.state === 'unknown', mayNote: isOperator && contradiction !== null && !isNoted },
    names: await namesOfRun(runtime, area, { release: found.release, workflow: found.run.workflow }),
  }
}

const looksAt = ({ store }: Runtime, area: string, { attemptId, scope }: LedgerAttempt): Promise<number[]> => store.inArea(area, (tx) => placesOfLooks(tx, scope.runId, attemptId), 'inbox.unknown')
