/**
 * An attempt of which nobody knows how it ended, and a loud entry: what was sent, what the system said when it was last asked, and what
 * people said who looked. The ledger holds them (GTW-3); a person answers here.
 */
import type { JsonObject } from '@nexgile/agent-runtime/contracts'
import type { LedgerAttempt } from '@nexgile/agent-runtime/ledger'
import { getRunFacts, listRuns, namesOfIds, placesOfLooks } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import { Id, Time } from '../http/fields.ts'
import { PackageNames } from '../runs/package-names.ts'
import { namesOfRun } from '../runs/packages.ts'
import type { Runtime } from '../runtime.ts'
import { RunOf, runOf } from './run-of.ts'

const ContradictionKind = z.enum(['happened_after_all', 'did_not_happen', 'more_than_once'])

/** A line of the list. */
export const UnknownLine = z.object({
  id: Id,
  /** `unknown`: a person has to look. The others are loud entries: what was seen later does not fit to what was known. */
  kind: z.union([z.literal('unknown'), ContradictionKind]),
  action: z.string(),
  since: Time,
  run: Id,
  caseKey: z.string(),
})
export type UnknownLine = z.input<typeof UnknownLine>

export const UnknownView = z.object({
  id: Id,
  state: z.enum(['claimed', 'sent', 'done', 'failed', 'unknown']),
  action: z.string(),
  values: z.enum(['shown', 'deleted']),
  /** What was sent, and the fields that make it one and the same work. */
  input: z.record(z.string(), z.unknown()),
  key: z.array(z.string()),
  /** The number that the system got with the call: it may show it. Null: it is not sure that it got one. */
  sentKey: z.string().nullable(),
  sentAt: Time.nullable(),
  /** How often it was sent. */
  sent: z.int(),
  /** What the system says now, as far as it was asked. `at`: when it was asked for the last time. Empty words once a person has said it. */
  system: z.object({ code: z.string(), message: z.string(), at: Time.nullable(), nextAt: Time.nullable(), saidDone: z.boolean() }),
  /** Who has looked and could not tell, the oldest first. */
  looks: z.array(z.object({ person: z.string(), at: Time, where: z.string(), words: z.string() })),
  /** Who said how it ended. `saw`: where they looked, and their sentence. */
  answered: z.object({ person: z.string(), saw: z.string(), at: Time }).nullable(),
  contradiction: z.object({ kind: ContradictionKind, message: z.string(), at: Time, times: z.int(), isNoted: z.boolean() }).nullable(),
  /** The step of the run that waits for it. It failed when nobody could say how it ended, and an operator can let it go on. */
  step: z.string(),
  run: RunOf.extend({ state: z.string() }),
  you: z.object({ mayAnswer: z.boolean(), mayNote: z.boolean() }),
  names: PackageNames,
})
export type UnknownView = z.input<typeof UnknownView>

export async function unknownLines(runtime: Runtime, area: string): Promise<UnknownLine[]> {
  const { ledger, store } = runtime
  const [unknown, loud] = await Promise.all([ledger.unknown(area), ledger.loud(area)])
  const all = [...loud, ...unknown.filter(({ attemptId }) => !loud.some((one) => one.attemptId === attemptId))]
  const runs = await store.inArea(area, (tx) => listRuns(tx, { ids: [...new Set(all.map(({ scope }) => scope.runId))], limit: 200 }), 'inbox.unknown')
  return all.map(({ attemptId, actionId, contradiction, changedAt, scope }) => ({
    id: attemptId, kind: contradiction?.kind ?? 'unknown', action: actionId, since: new Date(contradiction?.at ?? changedAt), run: scope.runId, caseKey: runs.find(({ id }) => id === scope.runId)?.caseKey ?? '',
  }))
}

export async function unknownView(runtime: Runtime, area: string, id: string, isOperator: boolean): Promise<UnknownView | null> {
  const { ledger, record, store } = runtime
  const attempt = await ledger.get(area, id)
  // everything else is not a matter for a person, and stands in the run
  if (attempt === null || (attempt.state !== 'unknown' && attempt.contradiction === null && attempt.endedBy !== 'person' && (await looksAt(runtime, area, attempt)).length === 0)) return null
  const { runId } = attempt.scope
  const found = await store.inArea(area, async (tx) => {
    const [run] = await listRuns(tx, { ids: [runId], limit: 1 })
    const facts = await getRunFacts(tx, runId)
    return run && facts && { run: { ...(await runOf(tx, run)), state: run.state }, release: facts.release.digest, valuesDeleted: facts.valuesDeleted }
  }, 'inbox.unknown')
  if (!found) return null
  const numbers = await looksAt(runtime, area, attempt)
  const events = (await Promise.all(numbers.map((number) => record.read({ areaId: area, runId, after: number - 1, limit: 1 })))).flat()
  const looks = events.flatMap(({ at, event }) => (event.type === 'action.looked_for' ? [{ person: event.person, at: new Date(at), where: event.where, words: event.words }] : []))
  const said = attempt.settledBy
  const sayer = said?.actor.kind === 'person' ? said.actor.id : null
  const { people } = await store.inArea(area, (tx) => namesOfIds(tx, { people: [...new Set([...looks.map(({ person }) => person), ...(sayer ? [sayer] : [])])] }), 'inbox.unknown')
  const { contradiction, problem } = attempt
  const isNoted = attempt.notedBy !== null
  return {
    id, state: attempt.state, action: attempt.actionId, values: found.valuesDeleted ? 'deleted' : 'shown', input: attempt.input satisfies JsonObject, key: attempt.key,
    sentKey: attempt.keyIsSent ? attempt.sentKey : null, sentAt: attempt.sentAt, sent: attempt.sent,
    // the sentence of a person stands in `answered`
    system: { code: sayer ? '' : (problem?.code ?? ''), message: sayer ? '' : (problem?.message ?? ''), at: attempt.lookedAt, nextAt: attempt.lookAt, saidDone: attempt.isAnswered },
    looks: looks.map((look) => ({ ...look, person: people[look.person] ?? look.person })),
    answered: sayer === null ? null : { person: people[sayer] ?? sayer, saw: said!.saw, at: new Date(attempt.changedAt) },
    contradiction: contradiction && { kind: contradiction.kind, message: contradiction.message, at: new Date(contradiction.at), times: contradiction.times, isNoted },
    step: attempt.requestKey, run: found.run,
    you: { mayAnswer: isOperator && attempt.state === 'unknown', mayNote: isOperator && contradiction !== null && !isNoted },
    names: await namesOfRun(runtime, area, { release: found.release, workflow: found.run.workflow }),
  }
}

const looksAt = ({ store }: Runtime, area: string, { attemptId, scope }: LedgerAttempt): Promise<number[]> => store.inArea(area, (tx) => placesOfLooks(tx, scope.runId, attemptId), 'inbox.unknown')
