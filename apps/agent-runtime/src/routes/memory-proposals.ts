/** What a model has found worth keeping in a case, and what a person says to it: Keep, or Not (docs/agents/memory.md). */
import type { ProposalAnswer, ProposalDeed, ShownProposal } from '@nexgile/agent-runtime/agent-memory'
import { z } from 'zod'
import { HttpError } from '../http/errors.ts'
import { Cursor, cursorOf, Id, Time } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import { aboutOf, assertHere, CHANGERS, FEATURE, FromProgram, HELD, Memory, OWN, ownPerson, READERS, viewerOf, zoneOf } from './memory-shared.ts'
import { namesIn, personOf } from './people.ts'

const LIMIT = 50

/** A fact that waits for an answer. */
export const Proposal = z.object({
  id: z.string(),
  memory: z.string(),
  package: z.string(),
  agent: z.string(),
  about: Memory.about,
  /** The run in which it was found, and the key of its case. Null for the case: the record of the run is deleted. Null for both: a program has sent it. */
  run: z.string().nullable(),
  case: z.string().nullable(),
  /** What the package says is worth keeping. */
  kind: z.string(),
  /** What the entry will be, one of the kinds of the area, such as preference. Null: nobody has said one. */
  entryKind: z.string().nullable(),
  text: z.string(),
  /** The sentence of the case that says it. A value that the area hides is a sign in it. Null: a program has sent it. */
  sentence: z.string().nullable(),
  /** Where the sentence stands: a field of the input, or the name of a file. Empty: in the message of a person. */
  place: z.string(),
  /** The program that has sent it: the name of its access key, where it has it from, and since when it is so. Null: it was found in a case. */
  program: FromProgram.nullable(),
  /** From then on it is no longer right, as the case says. */
  overAt: Time.nullable(),
  /** The entry that says something else. `now`: how it stands at this moment, or null when it is gone. */
  against: z.object({ number: z.number(), now: z.object({ version: z.number(), text: z.string() }).nullable() }).nullable(),
  at: Time,
  /** Without an answer it is deleted then. */
  expiresAt: Time,
})

export const proposalOf = ({ id, memory, runId, caseKey, kind, entryKind, text, sentence, place, program, overAt, against, at, expiresAt }: ShownProposal): z.input<typeof Proposal> => ({
  id, memory: memory.id, package: memory.package, agent: memory.agent, about: aboutOf(memory.about), run: runId, case: caseKey, kind, entryKind, text, sentence, place, program: program && { name: program.name, source: program.source, at: program.saidAt }, overAt, against: against && { number: against.number, now: against.now }, at, expiresAt,
})

const params = z.object({ area: z.string(), proposal: Id })

async function assertAnswered(deed: ProposalDeed, namesOf: (id: string) => Promise<string | null>): Promise<Extract<ProposalDeed, { is: 'kept' | 'refused' }>> {
  switch (deed.is) {
    case 'gone':
      throw new HttpError('not_found', 'This proposal is not there any more.')
    case 'decided':
      throw new HttpError('conflict', `Somebody has answered this proposal already: ${(await namesOf(deed.by)) ?? 'a person who is not here any more'}.`, { reason: 'decided' })
    case 'changed':
      throw new HttpError('conflict', 'The entry that says something else has changed meanwhile. Read it again.', { reason: 'changed' })
    case 'full':
      throw new HttpError('conflict', 'This memory is full. Delete an entry that is no longer needed, or keep this one in the place of another.', { reason: 'full' })
    case 'held':
      throw new HttpError('conflict', HELD, { reason: 'held' })
    default:
      return deed
  }
}

export const memoryProposalRoutes = [
  route({
    id: 'memory.proposals',
    method: 'GET',
    path: '/api/v1/areas/:area/memory-proposals',
    who: READERS,
    feature: FEATURE,
    summary: 'What was found worth keeping in cases and waits for a person, the newest first, 50 at a time.',
    query: z.object({ package: Id.optional(), agent: Id.optional(), after: Cursor.optional() }),
    answer: z.object({
      proposals: z.array(Proposal),
      /** Of all pages. */
      count: z.number(),
      next: z.string().nullable(),
      /** Each one of which something waits, whatever the query asks for. */
      agents: z.array(z.object({ package: z.string(), agent: z.string() })),
      /** Of the area. All times of the page stand in it. */
      timeZone: z.string(),
    }),
    async handle({ runtime, area, caller, query: { package: name, agent, after } }) {
      const { proposals, count, agents } = await runtime.memoryProposals.list(area, { package: name ?? null, agent: agent ?? null, memories: null }, { after: after ?? null, limit: LIMIT }, viewerOf(caller, area))
      const page = proposals.slice(0, LIMIT)
      const last = page.at(-1)
      return { proposals: page.map(proposalOf), count, next: last && proposals.length > LIMIT ? cursorOf(last.at, last.id) : null, agents, timeZone: zoneOf(runtime, area) }
    },
  }),
  route({
    id: 'memory.answer_proposal',
    method: 'POST',
    path: '/api/v1/areas/:area/memory-proposals/:proposal',
    who: CHANGERS,
    feature: FEATURE,
    summary: 'Says what becomes of a proposal. `keep`: it becomes an entry of its own. `replace`: it becomes the next version of the entry that says something else, of which `version` was read. `refuse`: it is not kept, and the same sentence is not proposed again. Refused (`conflict`): `decided`, when somebody was faster, `changed`, when the other entry is another one by now, `full`, and `held`, when it has to stay for a legal case.',
    params,
    body: z.discriminatedUnion('does', [
      z.strictObject({ does: z.literal('keep') }),
      z.strictObject({ does: z.literal('replace'), version: z.number().int().min(1).max(1_000_000_000) }),
      z.strictObject({ does: z.literal('refuse') }),
    ]),
    errors: ['conflict'],
    answer: z.object({ /** The entry that it became. Null: it is not kept. */ entry: z.object({ memory: z.string(), number: z.number(), version: z.number() }).nullable() }),
    async handle({ runtime, area, caller, params: { proposal }, body }) {
      const actor = personOf(caller)
      const deed = await assertAnswered(await runtime.memoryProposals.answer(area, proposal, body satisfies ProposalAnswer, actor, { viewer: viewerOf(caller, area) }), async (id) => (await namesIn(runtime, area, [id])).get(id) ?? null)
      runtime.log.info('memory_proposal_answered', { area, proposal, answer: body.does, by: actor.id })
      return { entry: deed.is === 'kept' ? { memory: deed.memory, number: deed.number, version: deed.version } : null }
    },
  }),
  route({
    id: 'my_memory.refuse_proposal',
    method: 'POST',
    path: '/api/v1/areas/:area/my-memory/proposals/:proposal/refuse',
    who: OWN,
    feature: FEATURE,
    summary: 'Whoever is signed in says no to something that was found about them and waits for an answer. Refused (`conflict`): `held`, when it has to stay for a legal case.',
    params,
    errors: ['conflict'],
    answer: null,
    async handle({ runtime, area, caller, params: { proposal } }) {
      const actor = personOf(caller)
      const deed = await runtime.ownMemory.refuse(area, ownPerson(caller), proposal, actor)
      if (deed === 'gone') {
        assertHere(caller, area)
        throw new HttpError('not_found', 'This proposal is not there any more.')
      }
      if (deed === 'held') throw new HttpError('conflict', HELD, { reason: 'held' })
      runtime.log.info('own_memory_proposal_refused', { area, proposal, by: actor.id })
    },
  }),
]
