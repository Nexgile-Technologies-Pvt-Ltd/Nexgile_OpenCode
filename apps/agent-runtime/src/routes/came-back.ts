/**
 * Mails of agents that came back as undeliverable after their run was over (#2215, docs/agents/came-back.md). Whom one did not reach is for whoever may read the run that has sent it.
 */
import type { ShownLetter } from '@nexgile/agent-runtime/letters-out'
import { CAME_BACK_WHYS, LETTER_DECISIONS, LETTER_LISTS, talkersOfRuns } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import type { Caller } from '../http/caller.ts'
import { HttpError } from '../http/errors.ts'
import { cursorOf, Time, UuidCursor } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import { WORDS, wordsForAll } from '../runs/others-data.ts'
import type { Runtime } from '../runtime.ts'
import { ChangedBy, namesIn, personOf } from './people.ts'

const FEATURE = 'organization_rules'
const LIMIT = 50
const READERS = { kind: 'roles', roles: ['operator', 'auditor'] } as const
const CHANGERS = { kind: 'roles', roles: ['operator'], people: true } as const
const ALL = '/api/v1/areas/:area/came-back'
const NOT_THERE = 'There is no such mail in this area.'
const params = z.object({ area: z.string(), letter: z.uuid() })

const Letter = {
  /** The attempt of the action that has sent it. */
  id: z.uuid(),
  /** `no_address`: there is no such mailbox, or it is closed. `full`: it takes nothing more. `too_large`: the mail was too large. `refused`: the other side does not want it. `not_reached`: nobody has answered over there for days. `other`: the system does not say it. */
  why: z.enum(CAME_BACK_WHYS),
  /** Its system goes on trying, so it can arrive after all. */
  isLate: z.boolean(),
  /** Whom it did not reach, as far as the system says it. Null: `words` says why, or the data of its case is deleted. */
  who: z.array(z.string()).nullable(),
  /** In the words of the other side. */
  said: z.string().nullable(),
  words: z.enum(WORDS),
  /** In whose conversation it was sent, when it is for them alone. */
  person: ChangedBy.nullable(),
  sentAt: Time,
  cameAt: Time,
  action: z.string(),
  /** Of the area. */
  connection: z.string(),
  run: z.object({ id: z.string(), package: z.string(), workflow: z.string() }),
  /** `done`: somebody has seen to it. `right`: the address takes mail after all. Null: nobody has said anything. */
  decision: z.enum(LETTER_DECISIONS).nullable(),
  /** Null beside `right`: a later mail to the same address has arrived. */
  decidedBy: ChangedBy.nullable(),
  decidedAt: Time.nullable(),
}
async function shown(runtime: Runtime, area: string, caller: Caller, letters: readonly ShownLetter[]) {
  const runs = letters.map(({ runId }) => runId)
  const [words, talkers] = [await wordsForAll(runtime, area, runs, caller), await runtime.store.inArea(area, (tx) => talkersOfRuns(tx, runs), 'came_back.talkers')]
  const whose = ({ runId, forPerson }: ShownLetter): string | null => (words.get(runId) === 'others_data' ? (talkers.get(runId) ?? forPerson) : null)
  const names = await namesIn(runtime, area, letters.flatMap((one) => [whose(one), one.decidedBy].flatMap((id) => id ?? [])))
  const personOfId = (id: string | null) => (id === null ? null : { id, name: names.get(id) ?? null })
  return letters.map((one) => {
    const { id, why, state, said, sentAt, cameAt, action, connection, runId, package: pkg, workflow, decision, decidedBy, decidedAt } = one
    const may = words.get(runId)!
    const open = may === 'shown' ? said : null
    return {
      id, why: why!, isLate: state === 'late', who: open?.who ?? null, said: open?.said ?? null, words: may, person: personOfId(whose(one)), sentAt, cameAt: cameAt!, action, connection, run: { id: runId, package: pkg, workflow },
      decision, decidedBy: personOfId(decidedBy), decidedAt,
    }
  })
}

export const cameBackRoutes = [
  route({
    id: 'came_back.list',
    method: 'GET',
    path: ALL,
    who: READERS,
    feature: FEATURE,
    summary: 'Mails that agents have sent and that did not arrive, the newest first. `open`: nobody has seen to them. `late`: their system goes on trying. `over`: somebody has seen to them, or the address takes mail after all. `notAsked` names the connections over which something went out and where nobody can look whether it arrived.',
    query: z.object({ list: z.enum(LETTER_LISTS).default('open'), after: UuidCursor.optional() }),
    answer: z.object({
      letters: z.array(z.object(Letter)),
      next: z.string().nullable(),
      /** So many came back and nobody has seen to them. */
      open: z.number().int(),
      /** `why`: the code of what the system has said. `count`: so many mails of the last days. */
      notAsked: z.array(z.object({ connection: z.string(), why: z.string(), count: z.number().int() })),
    }),
    async handle({ runtime, area, caller, query: { list, after } }) {
      const found = await runtime.lettersOut.list(area, { list, after: after ? { at: after.at.toISOString(), id: after.id } : null, limit: LIMIT })
      const page = found.letters.slice(0, LIMIT)
      const last = page.at(-1)
      const next = last && found.letters.length > LIMIT ? cursorOf((list === 'over' ? last.decidedAt : last.cameAt)!, last.id) : null
      return { letters: await shown(runtime, area, caller, page), next, open: found.open, notAsked: found.notAsked }
    },
  }),
  route({
    id: 'came_back.get',
    method: 'GET',
    path: `${ALL}/:letter`,
    who: READERS,
    feature: FEATURE,
    summary: 'One of these mails. Its number is the one of the attempt that has sent it.',
    params,
    answer: z.object(Letter),
    async handle({ runtime, area, caller, params: { letter } }) {
      const found = await runtime.lettersOut.get(area, letter)
      if (!found) throw new HttpError('not_found', NOT_THERE)
      return (await shown(runtime, area, caller, [found]))[0]!
    },
  }),
  route({
    id: 'came_back.decide',
    method: 'PUT',
    path: `${ALL}/:letter/state`,
    who: CHANGERS,
    feature: FEATURE,
    summary: 'Says that somebody has seen to it (`done`), or that the address takes mail after all (`right`): then nobody is asked any more before the next mail goes there. `open` takes that back.',
    params,
    body: z.strictObject({ state: z.enum(['open', ...LETTER_DECISIONS]) }),
    answer: null,
    errors: ['conflict'],
    async handle({ runtime, area, caller, params: { letter }, body: { state } }) {
      const became = await runtime.lettersOut.decide(area, letter, state, personOf(caller))
      if (became === 'not_there') throw new HttpError('not_found', NOT_THERE)
      if (became === 'is_late') throw new HttpError('conflict', 'Its system still tries to deliver it, so nobody has to see to it yet.', { reason: 'still_tried' })
    },
  }),
]
