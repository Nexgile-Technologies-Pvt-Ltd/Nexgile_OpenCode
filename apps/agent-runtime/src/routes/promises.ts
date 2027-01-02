/**
 * The days that somebody outside counts on, and nobody has them (#2215, docs/agents/promises.md): what agents have promised in letters and answers, and what a letter
 * wants of us by a day. The sentence is for whoever may read the run that wrote or read it.
 */
import { WANTED_KINDS } from '@nexgile/agent-spec/set-days'
import { todayIn } from '@nexgile/agent-runtime/person-requests'
import type { ShownPromise } from '@nexgile/agent-runtime/promises'
import { PROMISE_LISTS, PROMISE_STATES, talkersOfRuns } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import type { Caller } from '../http/caller.ts'
import { HttpError } from '../http/errors.ts'
import { cursorOf, Day, Time, UuidCursor } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import { fileView, InFile } from '../runs/letter-file.ts'
import { WORDS, wordsForAll } from '../runs/others-data.ts'
import type { Runtime } from '../runtime.ts'
import { ChangedBy, namesIn, personOf } from './people.ts'

const FEATURE = 'organization_rules'
const LIMIT = 50
const READERS = { kind: 'roles', roles: ['operator', 'auditor'] } as const
const CHANGERS = { kind: 'roles', roles: ['operator'], people: true } as const
const ALL = '/api/v1/areas/:area/promises'
const NOT_THERE = 'There is no such promise in this area.'
const params = z.object({ area: z.string(), promise: z.uuid() })

const Promised = {
  id: z.uuid(),
  /** They have set the day in a letter of theirs. False: an agent of ours has promised it. */
  isWanted: z.boolean(),
  /** `answer`: somebody calls or writes. `money`: they get money. `send`: something is sent to them. `do`: something else is done for them. `offer`: until then we can take what they offer. */
  what: z.enum(WANTED_KINDS),
  /** They have said so to an agent, in their conversation, and in no letter. */
  inTalk: z.boolean(),
  /** They say what happens otherwise. */
  isLast: z.boolean(),
  /** The sentence, as it went out or came in. Null: `words` says why, or the data of its case is deleted. */
  sentence: z.string().nullable(),
  words: z.enum(WORDS),
  file: InFile,
  /** In whose conversation it was said, when the sentence is for them alone. */
  person: ChangedBy.nullable(),
  /** By then it has to be done, where the area is. */
  due: Day,
  /** False: nobody has named a day, and this is the third working day. */
  saysDay: z.boolean(),
  isLate: z.boolean(),
  /** When it went out, or when their letter came. */
  madeAt: Time,
  /** The action with which it went out. Null: it was the answer of a conversation, or they have set the day. */
  action: z.string().nullable(),
  run: z.object({ id: z.string(), package: z.string(), workflow: z.string() }),
  /** An action in the same case that has to do with it. Null: there is none. */
  done: z.object({ action: z.string(), run: z.string(), at: Time }).nullable(),
  /** A run of the same case that is not over. */
  openRun: z.string().nullable(),
  /** And it waits for a person: then nobody has what a letter wants. Null: it does not wait for one. */
  waitsFor: z.enum(['approval', 'question']).nullable(),
  /** `elsewhere`: another system sees to it, and nothing of this kind from this workflow is noted any more. */
  state: z.enum(PROMISE_STATES),
  decidedBy: ChangedBy.nullable(),
  decidedAt: Time.nullable(),
}
async function shown(runtime: Runtime, area: string, caller: Caller, promises: readonly ShownPromise[]) {
  const runs = promises.map(({ runId }) => runId)
  const [words, talkers] = [await wordsForAll(runtime, area, runs, caller), await runtime.store.inArea(area, (tx) => talkersOfRuns(tx, runs), 'promises.talkers')]
  const whose = ({ runId, forPerson }: ShownPromise): string | null => (words.get(runId) === 'others_data' ? (talkers.get(runId) ?? forPerson) : null)
  const names = await namesIn(runtime, area, promises.flatMap((one) => [whose(one), one.decidedBy].flatMap((id) => id ?? [])))
  const personOfId = (id: string | null) => (id === null ? null : { id, name: names.get(id) ?? null })
  return promises.map((one) => {
    const { id, fromThem: isWanted, what, inTalk, isLast, said, file, dueOn: due, saysDay, isLate, madeAt, action, runId, package: pkg, workflow, done, openRun, waitsFor, state, decidedBy, decidedAt } = one
    const may = words.get(runId)!
    return {
      id, isWanted, what, inTalk, isLast, sentence: may === 'shown' ? said : null, words: may, file: fileView(file, may), person: personOfId(whose(one)), due, saysDay, isLate, madeAt, action, run: { id: runId, package: pkg, workflow },
      done: done && { action: done.action, run: done.runId, at: done.at }, openRun, waitsFor, state, decidedBy: personOfId(decidedBy), decidedAt,
    }
  })
}

export const promiseRoutes = [
  route({
    id: 'promises.list',
    method: 'GET',
    path: ALL,
    who: READERS,
    feature: FEATURE,
    summary: 'The days that somebody outside counts on: what agents have promised ("A colleague will call you on Friday"), and what letters want of us ("If we do not hear from you by 12 January"). `nobody`: nothing was done since in the same case, or the case waits for a person. `held`: a run of the case is at work, or something was done. `over`: a person has decided. The nearest day first, 50 at a time.',
    query: z.object({ list: z.enum(PROMISE_LISTS).default('nobody'), /** `us`: what agents have promised. `them`: what a letter wants by a day. Left out: both. */ of: z.enum(['us', 'them']).optional(), after: UuidCursor.optional() }),
    answer: z.object({
      promises: z.array(z.object(Promised)),
      next: z.string().nullable(),
      /** So many nobody has. */
      nobody: z.number().int(),
      /** Of so many of them the day is over. */
      late: z.number().int(),
      today: Day,
    }),
    async handle({ runtime, area, caller, query: { list, of, after } }) {
      const found = await runtime.promises.list(area, { list, fromThem: of && of === 'them', after: after ? { at: after.at.toISOString().slice(0, list === 'over' ? undefined : 10), id: after.id } : null, limit: LIMIT })
      const page = found.promises.slice(0, LIMIT)
      const last = page.at(-1)
      const at = last && (list === 'over' ? last.decidedAt! : new Date(`${last.dueOn}T00:00:00Z`))
      const { timeZone } = runtime.settings.areas.find(({ id }) => id === area)!
      return { promises: await shown(runtime, area, caller, page), next: at && found.promises.length > LIMIT ? cursorOf(at, last!.id) : null, nobody: found.nobody, late: found.late, today: todayIn(timeZone, runtime.clock.now()) }
    },
  }),
  route({
    id: 'promises.get',
    method: 'GET',
    path: `${ALL}/:promise`,
    who: READERS,
    feature: FEATURE,
    summary: 'One of these days, with its sentence.',
    params,
    answer: z.object(Promised),
    async handle({ runtime, area, caller, params: { promise } }) {
      const found = await runtime.promises.get(area, promise)
      if (!found) throw new HttpError('not_found', NOT_THERE)
      return (await shown(runtime, area, caller, [found]))[0]!
    },
  }),
  route({
    id: 'promises.decide',
    method: 'PUT',
    path: `${ALL}/:promise/state`,
    who: CHANGERS,
    feature: FEATURE,
    summary: 'Says that it is kept or done (`kept`), that the sentence says nothing of the kind (`none`), or that another system sees to all of its kind from this workflow (`elsewhere`): then no more of them are noted. `open` takes that back. The record gets the kind and the day, and not the sentence.',
    params,
    body: z.strictObject({ state: z.enum(PROMISE_STATES) }),
    answer: null,
    async handle({ runtime, area, caller, params: { promise }, body: { state } }) {
      if ((await runtime.promises.decide(area, promise, state, personOf(caller))) === 'not_there') throw new HttpError('not_found', NOT_THERE)
    },
  }),
]
