/**
 * OLD-1: one decision on everything that a run wrote from the code, without a browser: which documents it takes, in which order, what it says of
 * those where something was left, how it is stopped, waits for its turn and ends without an answer, and what Undo knows of it. The page with the
 * button and the documents are in `e2e/specs/specs-old-system.e2e.ts`, the server is in `old-system.integration.ts`.
 */
import { describe, expect, test } from 'bun:test'
import type { PendingSuggestionsDocument, PlatformClient, UndoDecisionReason } from '@nexgile/platform-client'
import { en, render } from '../../__tests__/fixtures'
import { decidedRunWords, decideRun, NAMED_LEFT, partsOfRun, readRun, runFilters, waitingIn } from '../decide-run'
import { RunOutcome } from '../RunDecision'
import { undoDecision, undoWords } from '../undo-decision'
import { createUndoStack } from '../undo-stack'

const id = (n: number) => `01a2273d-97a2-7000-9e62-${String(n).padStart(12, '0')}`
const [ORG, PROJECT, RUN] = [id(1), id(2), id(3)]
const PLACE = { orgSlug: 'acme', projectKey: 'POL' }
const t = (key: string, values?: Record<string, unknown>) => en(key, values)
const doc = (n: number, over: Partial<PendingSuggestionsDocument> = {}): PendingSuggestionsDocument => ({ documentId: id(100 + n), specId: null, specSlug: null, specName: null, kind: 'feature', name: `feature-${n}`, title: `Feature ${n}`, locked: false, pending: 2, ...over })
const docs = (count: number) => Array.from({ length: count }, (_, i) => doc(i + 1))
const failed = (status: number, over: Record<string, unknown> = {}) => Object.assign(new Error('no'), { status, ...over })

type Answer = Error | { decided: string[]; skipped: Array<{ id: string; reason: string }> }
/** Decides whatever it is asked for, unless `answers` has something else for the document; several answers come one after the other. */
function server(answers: Record<string, Answer[]> = {}) {
  const asked: Array<{ documentId: string; body: unknown }> = []
  const client = { call: async (_route: string, { params, body }: { params: { documentId: string }; body: unknown }) => {
    asked.push({ documentId: params.documentId, body })
    const answer = answers[params.documentId]?.shift() ?? { decided: [`${params.documentId}-a`, `${params.documentId}-b`], skipped: [] }
    if (answer instanceof Error) throw answer
    return { decided: answer.decided.map((one) => ({ id: one })), skipped: answer.skipped }
  } } as unknown as Pick<PlatformClient, 'call'>
  return { client, asked }
}
const at = { orgId: ORG, runId: RUN }

describe('the documents of a run', () => {
  const list = (all: PendingSuggestionsDocument[], size: number) => {
    const queries: Array<Record<string, unknown>> = []
    const client = { call: async (_route: string, { query }: { query: Record<string, unknown> }) => {
      queries.push(query)
      const from = query.after ? all.findIndex((d) => d.documentId === query.after) + 1 : 0
      const others = [...all.slice(from), ...all.slice(0, from)].filter((d) => d.documentId !== query.after)
      return { documents: others.slice(0, size), total: others.length, place: null, waiting: { documents: 0, suggestions: 0 } }
    } } as unknown as Pick<PlatformClient, 'call'>
    return { client, queries }
  }
  const read = (client: Pick<PlatformClient, 'call'>) => readRun(client, { orgId: ORG, projectId: PROJECT, runId: RUN })

  test('all of them, however many the server lists at once, each once and in its order', async () => {
    for (const [count, size, asks] of [[0, 50, 1], [3, 50, 1], [50, 50, 1], [7, 3, 3], [120, 50, 3]] as const) {
      const { client, queries } = list(docs(count), size)
      expect((await read(client)).map((d) => d.name)).toEqual(docs(count).map((d) => d.name))
      expect(queries).toHaveLength(asks)
      expect(queries[0]).toEqual({ source: 'agent', recovery: RUN })
    }
  })

  test('an approved one is listed and not counted', () => {
    expect(waitingIn([doc(1), doc(2, { locked: true, pending: 9 }), doc(3, { pending: 5 })])).toEqual({ documents: 2, suggestions: 7 })
    expect(waitingIn([])).toEqual({ documents: 0, suggestions: 0 })
  })
})

describe('one decision on all of them', () => {
  test('goes document by document, takes what the run wrote and nothing else, and says how far it is', async () => {
    const { client, asked } = server()
    const steps: number[] = []
    const decided = await decideRun(client, at, docs(3), 'accept', { onStep: (n) => steps.push(n) })
    expect(asked).toEqual([1, 2, 3].map((n) => ({ documentId: id(100 + n), body: { decision: 'accept', source: 'agent', recovery: RUN } })))
    expect([steps, decided.done, decided.ended]).toEqual([[1, 2, 3], 3, 'through'])
    expect(decidedRunWords(decided, docs(3), t, 'en')).toEqual(['Accepted 6 suggestions in 3 documents.'])
    expect(decidedRunWords(await decideRun(server().client, at, docs(1), 'reject'), docs(1), t, 'en')).toEqual(['Rejected 2 suggestions in 1 document.'])
  })

  test('what cannot be decided is passed over and said: approved, no right, deleted, not stored, changed by somebody', async () => {
    const all = [...docs(5), doc(6, { locked: true })]
    const { client, asked } = server({
      [id(101)]: [failed(403, { code: 'forbidden' })],
      [id(102)]: [failed(404, { code: 'not_found' })],
      [id(103)]: [failed(503, { code: 'unavailable' })],
      [id(104)]: [{ decided: ['a'], skipped: [{ id: 'b', reason: 'changed_after_proposal' }] }],
      [id(105)]: [failed(409, { code: 'change_request_required' })],
    })
    const decided = await decideRun(client, at, all, 'accept')
    expect(asked.map((a) => a.documentId)).not.toContain(id(106))
    expect([decided.done, decided.ended]).toEqual([6, 'through'])
    const words = decidedRunWords(decided, all, t, 'en')
    expect(words[0]).toBe('Accepted 1 suggestion in 1 document.')
    expect(words.slice(1, 1 + NAMED_LEFT).map((line) => /Feature \d/.exec(line)?.[0])).toEqual(['Feature 1', 'Feature 2', 'Feature 3', 'Feature 4', 'Feature 5'])
    // one more than are named
    expect(words.slice(1 + NAMED_LEFT)).toEqual(['In 1 more document something was left too.'])
  })

  test('a person can stop it: what was decided stays, the rest was never asked for', async () => {
    const { client, asked } = server()
    let done = 0
    const decided = await decideRun(client, at, docs(4), 'accept', { onStep: (n) => (done = n), isStopped: () => done === 2 })
    expect([asked.length, decided.ended]).toEqual([2, 'stopped'])
    expect(decidedRunWords(decided, docs(4), t, 'en')).toEqual(['Accepted 4 suggestions in 2 documents.', 'You stopped after 2 of 4 documents. The rest still waits.'])
  })

  test('it waits for its turn when it was too fast, as long as the server says, and goes on with the same document', async () => {
    const { client, asked } = server({ [id(102)]: [failed(429, { code: 'rate_limited', retryAfterSeconds: 12 }), failed(429, { code: 'rate_limited' })] })
    const waited: number[] = []
    const decided = await decideRun(client, at, docs(3), 'accept', { wait: async (ms) => void waited.push(ms) })
    expect(waited).toEqual([12_000, 5_000])
    expect(asked.map((a) => a.documentId)).toEqual([id(101), id(102), id(102), id(102), id(103)])
    expect(decidedRunWords(decided, docs(3), t, 'en')).toEqual(['Accepted 6 suggestions in 3 documents.'])
  })

  test('nobody waits through a hundred documents for a server that is gone, or once they are signed out', async () => {
    for (const status of [0, 401]) {
      const { client, asked } = server({ [id(102)]: [failed(status)] })
      const decided = await decideRun(client, at, docs(100), 'accept')
      expect([asked.length, decided.done, decided.ended]).toEqual([2, 1, 'no_answer'])
      expect(decidedRunWords(decided, docs(100), t, 'en')).toEqual(['Accepted 2 suggestions in 1 document.', 'The connection broke off after 1 of 100 documents. The rest still waits: try again.'])
    }
    const none = await decideRun(server({ [id(101)]: [failed(0)] }).client, at, docs(2), 'accept')
    expect(decidedRunWords(none, docs(2), t, 'en')).toEqual(['No suggestion was accepted.', 'The connection broke off after 0 of 2 documents. The rest still waits: try again.'])
  })
})

describe('Undo of all of them', () => {
  const entry = async (count: number) => {
    const all = docs(count)
    const stack = createUndoStack(null, 'x')
    stack.add({ orgId: ORG, projectId: PROJECT, chatId: RUN, decision: 'accept', parts: partsOfRun(await decideRun(server().client, at, all, 'accept'), all, PLACE, RUN, t) })
    return stack
  }
  const undoing = (answers: Record<string, Array<Error | UndoDecisionReason>> = {}) => {
    const asked: string[] = []
    const client = { call: async (_route: string, { params, body }: { params: { documentId: string }; body: { ids: string[] } }) => {
      asked.push(params.documentId)
      const answer = answers[params.documentId]?.shift()
      if (answer instanceof Error) throw answer
      return answer ? { undone: [], refused: [{ id: body.ids[0], reason: answer }] } : { undone: [{ id: `${params.documentId}-a` }, { id: `${params.documentId}-b` }], refused: [] }
    } } as unknown as Pick<PlatformClient, 'call'>
    return { client, asked }
  }

  test('it knows each document where something was decided, with the page that goes on through the run', async () => {
    const all = [doc(1), doc(2)]
    const decided = await decideRun(server({ [id(101)]: [{ decided: [], skipped: [{ id: 'a', reason: 'outdated' }] }] }).client, at, all, 'accept')
    expect(partsOfRun(decided, all, PLACE, RUN, t)).toEqual([{ documentId: id(102), name: 'Feature 2', href: `/o/acme/specs/POL/features/feature-2?source=agent&recovery=${RUN}`, id: `${id(102)}-a`, count: 2 }])
    expect(runFilters(RUN.toUpperCase()).recovery).toBe(RUN)
  })

  test('few documents are named, many are counted', async () => {
    expect(undoWords((await entry(2)).entries()[0]!, t)).toBe('Undo: 4 changes accepted in Feature 1, Feature 2')
    const stack = await entry(28)
    expect(undoWords(stack.entries()[0]!, t)).toBe('Undo: 56 changes accepted in 28 documents')
    const { client, asked } = undoing({ [id(103)]: ['changed'], [id(104)]: ['gone'], [id(105)]: ['changed'] })
    const done = await undoDecision(client, stack, stack.entries()[0]!, t)
    expect(asked).toHaveLength(28)
    expect(done.words).toEqual(['50 changes in 25 documents wait again.', 'The text in Feature 3, Feature 5 was changed since, so your decision stays.', 'The change in Feature 4 is no longer there, so nothing was undone.'])
    expect([done.back.size, done.problem, stack.entries()]).toEqual([25, null, []])
  })

  test('beside what came of a decision it is about that decision alone, not about one of before', () => {
    const [stack, parts] = [createUndoStack(null, 'x', () => 3_000), (n: number) => [{ documentId: id(100 + n), name: `Feature ${n}`, href: null, id: id(n), count: 1 }]]
    const shown = (decidedAt: number | null, runId: string | null = RUN) => render(<RunOutcome words={['Accepted.']} at={decidedAt} client={undoing().client} stack={stack} runId={runId} onUndone={() => {}} onClose={() => {}} />)
    stack.add({ orgId: ORG, projectId: PROJECT, chatId: RUN, decision: 'accept', parts: parts(1) }, 1_000)
    stack.add({ orgId: ORG, projectId: PROJECT, chatId: RUN, decision: 'accept', parts: parts(2) }, 2_000)
    expect(shown(2_000)).toContain('title="Undo: 1 change accepted in Feature 2"')
    // undone, or nothing was decided at all: the one of before is brought back where it was made
    stack.remove(stack.entries()[0]!.key)
    for (const html of [shown(2_000), shown(null), shown(1_000, id(4)), shown(1_000, null)]) expect(html).not.toContain('data-run-undo')
    expect(shown(1_000)).toContain('data-run-undo')
  })

  test('it waits for its turn, and what had no answer can still be undone', async () => {
    const stack = await entry(8)
    const waited: number[] = []
    const { client, asked } = undoing({ [id(102)]: [failed(429, { retryAfterSeconds: 3 })], [id(106)]: [failed(0)] })
    const done = await undoDecision(client, stack, stack.entries()[0]!, t, async (ms) => void waited.push(ms))
    expect([waited, asked.length]).toEqual([[3000], 7])
    expect(done.words).toEqual(['10 changes in 5 documents wait again.'])
    expect(done.problem).not.toBeNull()
    expect(stack.entries().map((e) => e.parts.map((p) => p.name))).toEqual([['Feature 6', 'Feature 7', 'Feature 8']])
    // and the second try brings those back
    expect((await undoDecision(undoing().client, stack, stack.entries()[0]!, t)).back.size).toBe(3)
    expect(stack.entries()).toEqual([])
  })
})
