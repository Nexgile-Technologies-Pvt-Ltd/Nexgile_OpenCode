/** RVW-5 test data: a walk of findings with the agent's questions, and a page whose server answers from it. */
import type { ReviewWalk, ReviewWalkQuestion, ReviewWalkStep, SpecCommentThread, TakenOffer } from '@nexgile/platform-client'
import { ANA, comment, DOCUMENT, memoryDrafts, ORG, thread } from '../../__tests__/fixtures'
import { createOfferDesk, settledBy } from '../../offers'
import { createCommentStore } from '../../store'
import { createWalkStore } from '../store'

export const MADE_AT = '2026-12-28T06:00:00.000Z'
export const finding = (extra: Partial<SpecCommentThread> = {}): SpecCommentThread => thread({ kind: 'missing', byAgent: true, comments: [comment({ body: 'Nothing says what happens to an item that is no longer sold.', source: 'agent' })], ...extra })

export const question = (extra: Partial<ReviewWalkQuestion> = {}): ReviewWalkQuestion => ({
  madeAt: MADE_AT,
  question: 'What happens to an item that is no longer sold?',
  why: '001.3 says nothing about it. Mia asked it in the weekly of 12 December.',
  answers: [
    { title: 'It stays, greyed out, and is not counted', pro: 'Nobody loses sight of what they wanted', con: 'The basket can fill with old things', side: 'here', change: 'insert', text: ' An item that is no longer sold stays, greyed out.', settles: [] },
    { title: 'It is taken out, with a note', pro: 'The basket is clean', con: 'People ask where it went', side: 'here', change: 'replace', text: 'take it out and say so', settles: [] },
    { title: 'It is taken out silently', pro: 'Least work', con: 'Looks like a mistake', side: 'here', change: 'delete', text: '', settles: [] },
  ],
  recommended: 0,
  anchor: { type: 'range', start: { item: null, assoc: 0 }, end: { item: null, assoc: -1 }, quote: { exact: 'lock the account', prefix: '', suffix: '' } },
  ...extra,
})

export const step = (threadId: string, extra: Partial<ReviewWalkStep> = {}): ReviewWalkStep => ({ threadId, state: 'open', by: null, suggestionId: null, because: null, asked: null, question: null, ...extra })
export const walk = (steps: ReviewWalkStep[], extra: Partial<ReviewWalk> = {}): ReviewWalk => ({
  id: '01a2273d-97a2-7000-9e62-0000000000f1',
  startedAt: MADE_AT,
  startedBy: { id: ANA, name: 'Ana Silva' },
  steps,
  others: 0,
  writing: { state: 'done', jobId: '01a2273d-97a2-7000-9e62-0000000000f2', startedAt: MADE_AT, left: 0, problem: null },
  ...extra,
})

export interface Call {
  route: string
  input: { params?: unknown; body?: Record<string, unknown> }
}

/** A page with these findings: `answer` says what the server answers to each request; what it throws is a failure. */
export function world(threads: SpecCommentThread[], first: ReviewWalk, answer: (call: Call, now: ReviewWalk) => unknown = () => undefined) {
  const calls: Call[] = []
  let now = first
  let there = threads
  const me = () => ({ id: ANA, name: 'Ana Silva' })
  const client = {
    call: async (route: string, input: Call['input']) => {
      if (route === 'specs.comments.listThreads') return { items: there, nextCursor: null, reviewedAt: null }
      const call = { route, input }
      calls.push(call)
      const given = await answer(call, now)
      if (given instanceof Error) throw given
      // whoever reads the threads after a press finds the change at its finding
      if (route === 'specs.offers.take') {
        const { items } = given as { items: TakenOffer[] }
        there = there.map((thread) => {
          const item = items.find((i) => i.threadId === thread.id && i.state !== 'refused')
          return item ? settledBy(thread, item, 'here', me()) : thread
        })
      }
      return given ?? now
    },
  } as never
  const comments = createCommentStore({ client, orgId: ORG, documentId: DOCUMENT })
  for (const one of threads) comments.upsert(one)
  const drafts = memoryDrafts()
  const store = createWalkStore({ client, comments, desk: createOfferDesk({ client, store: comments, me }), me, drafts })
  return { store, comments, calls, drafts, routes: () => calls.map((call) => call.route.replace('specs.', '')), becomes: (next: ReviewWalk) => void (now = next) }
}
