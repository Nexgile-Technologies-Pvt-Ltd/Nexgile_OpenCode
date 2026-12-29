/** QAL-1: "Draft from a requirement" and "Make work items" begin at once, on the page itself where only one can be meant. */
import { describe, expect, test } from 'bun:test'
import type { AskAtOnceInput } from '../../agent/ask-at-once'
import { draftNext, isInTurn, type DraftKind, type DraftNextInput } from '../draft-next'

const spec = (n: number, kinds: string[] = ['requirements', 'design', 'tasks']) =>
  ({ id: `spec-${n}`, slug: `page-${n}`, title: `Page ${n}`, documents: kinds.map((kind) => ({ id: `${kind}-${n}`, kind })) }) as never
const phase = (name: string, state: string, more: object = {}) => ({ phase: name, state, pendingSuggestions: 0, ...more })

interface Setup { kind: DraftKind | null; specs?: unknown[]; approvals?: { phases: object[]; nextToWrite?: string }; lost?: 'specs' | 'approvals' }
async function press({ kind, specs = [spec(1)], approvals = { phases: [] }, lost }: Setup) {
  const asked: AskAtOnceInput[] = []
  const opened: string[] = []
  const input: DraftNextInput = {
    kind, org: { orgId: 'org', slug: 'rain' }, project: { id: 'project', key: 'RL' }, source: 'builtin/one', from: null,
    client: { call: async () => (lost === 'approvals' ? Promise.reject(new Error('no answer')) : approvals) } as never,
    specs: async () => (lost === 'specs' ? Promise.reject(new Error('no answer')) : (specs as never)),
    request: 'Which one?', requestFor: (title) => `Draft ${title}`,
  }
  const outcome = await draftNext(input, { ask: async (one) => (asked.push(one), 'sent'), open: (path) => void opened.push(path) })
  return { outcome, opened, asked: asked.map(({ request, source, context }) => ({ request, source, context })) }
}
const WHICH = { request: 'Which one?', source: 'builtin/one', context: null }

describe('the only page that can be meant', () => {
  test('its design is in turn: the page opens and the draft is asked for there', async () => {
    const approvals = { phases: [phase('requirements', 'approved'), phase('design', 'current', { starter: true }), phase('tasks', 'waiting')] }
    expect(await press({ kind: 'design', approvals, specs: [spec(1), spec(2, ['bugfix', 'tasks'])] })).toEqual({
      outcome: 'sent', opened: ['/o/rain/specs/RL/s/page-1/design'],
      asked: [{ request: 'Draft Page 1', source: null, context: { kind: 'document', documentId: 'design-1' } }],
    })
  })
  test('a design that is written, waits for a look or is not in turn is opened, and nothing is asked', async () => {
    for (const design of [phase('design', 'current', { starter: false }), phase('design', 'current', { starter: true, pendingSuggestions: 2 }), phase('design', 'waiting'), phase('design', 'approved')]) {
      expect(await press({ kind: 'design', approvals: { phases: [design] } })).toEqual({ outcome: 'opened', opened: ['/o/rain/specs/RL/s/page-1/design'], asked: [] })
    }
    expect((await press({ kind: 'design', lost: 'approvals' })).outcome).toBe('opened')
  })
  test('work items: on the page of the tasks when they are in turn, else the agent asks', async () => {
    expect(await press({ kind: 'tasks', approvals: { phases: [phase('tasks', 'current', { starter: true })] } })).toMatchObject({ opened: ['/o/rain/specs/RL/s/page-1/tasks'], asked: [{ request: 'Draft Page 1' }] })
    expect(await press({ kind: 'tasks', approvals: { phases: [phase('design', 'current', { starter: true }), phase('tasks', 'waiting')] } })).toEqual({ outcome: 'sent', opened: [], asked: [WHICH] })
  })
})

test('several pages, none, no answer, or no page at all: the agent asks which one', async () => {
  for (const setup of [{ kind: 'design', specs: [spec(1), spec(2)] }, { kind: 'design', specs: [] }, { kind: 'design', lost: 'specs' }, { kind: null }] as Setup[]) {
    expect(await press(setup)).toEqual({ outcome: 'sent', opened: [], asked: [WHICH] })
  }
})

test('a quick spec has no phase in turn, but a document that nobody wrote', () => {
  expect(isInTurn({ phases: [], nextToWrite: 'design' }, 'design')).toBe(true)
  expect(isInTurn({ phases: [], nextToWrite: 'tasks' }, 'design')).toBe(false)
})
