/** Where the agents of other platforms tell that a task of ours has gone on (OPN-3, docs/agents/other-agents.md). */
import { z } from 'zod'
import { hasFeature } from '../features.ts'
import { HttpError } from '../http/errors.ts'
import { route } from '../http/routes.ts'
import { CALLS_PATH } from '../other-agents-part.ts'

/** The area and the number of the task. */
const ADDRESS = /^([a-z][a-z0-9-]{0,62})\.([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/
/** The protocol names this header. An agent of version 0.3 can send the same word as an access token. */
const WORD_HEADER = 'x-a2a-notification-token'
const WORD = /^[0-9a-f]{64}$/

export const otherAgentRoutes = [
  route({
    id: 'other_agents.called',
    method: 'POST',
    path: `${CALLS_PATH}/:address`,
    who: { kind: 'anyone', why: 'the agent proves itself with a word that only the task has that it speaks of, and what else it sends is not read' },
    summary: 'An agent of another platform tells that a task of ours has gone on. The Runtime then asks that agent at once how the task stands: what stands in the call itself is not read.',
    params: z.object({ address: z.string() }),
    anyText: 'an address that nobody has is answered as one with a wrong word',
    errors: ['not_signed_in'],
    answer: null,
    async handle({ runtime, request: { headers }, params }) {
      const [, area, task] = ADDRESS.exec(params.address) ?? []
      const word = headers.get(WORD_HEADER) ?? /^bearer +(\S+)$/i.exec(headers.get('authorization') ?? '')?.[1] ?? ''
      const isOurs = area !== undefined && task !== undefined && WORD.test(word) && hasFeature(runtime.settings, area, 'a2a') && (await runtime.tasks.called(area, task, word))
      if (!isOurs) throw new HttpError('not_signed_in', 'Nobody here waits for this task, or the word that belongs to it is another one.')
    },
  }),
]
