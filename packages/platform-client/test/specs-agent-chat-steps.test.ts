/** LIV-1: the steps and the to-do list of an answer, as the API and the answer stream carry them. */
import { describe, expect, test } from 'bun:test'
import {
  AGENT_CHAT_STEP_LIMITS,
  AgentChatMessage,
  AgentChatStep,
  AgentChatStepEvent,
  AgentChatStepsQuery,
  AgentChatStepTarget,
  AgentChatTodo,
  AgentChatTodoEvent,
  SharedAgentChatMessage,
  SPECS_AGENT_CHAT_ROUTES,
} from '../src/index.ts'

const ID = '0193a1b2-0000-7000-8000-000000000001'
const AT = '2026-12-28T00:00:00.000Z'
const step = { position: 1, kind: 'read', name: 'Read Saved basket › Requirements', target: { kind: 'document', id: ID, title: 'Requirements', documentKind: 'requirements', projectKey: 'NEX', specSlug: 'saved-basket', specName: 'Saved basket', documentName: null }, state: 'done', startedAt: AT, endedAt: AT }
const todo = { lines: [{ id: 't1', words: 'Read the requirements', state: 'done' }, { id: 't2', words: 'Answer', state: 'doing' }], more: 0 }
const message = { id: ID, chatId: ID, role: 'agent', text: 'Kept.', status: 'done', errorCode: null, seq: 9, citations: [], proposals: [], toolsUnreachable: false, costUsd: null, model: null, createdAt: AT, finishedAt: AT }

describe('LIV-1: the steps of an answer', () => {
  test('a step with each kind of target, and with none', () => {
    const targets = [
      step.target,
      { ...step.target, specSlug: null, specName: null, documentName: 'product.md' },
      { kind: 'workItem', id: ID, key: 'NEX-12', title: 'Keep the basket' },
      { kind: 'feedbackItem', id: ID, number: 3, title: 'Empty basket' },
      { kind: 'theme', id: ID, number: 1, title: 'Baskets' },
      { kind: 'knowledgeFile', id: ID, name: 'Weekly.md' },
      { kind: 'skill', id: ID, name: 'write-short', title: 'Write short' },
      { kind: 'testCase', id: ID, key: 'TC-4', title: 'After 30 days' },
      { kind: 'code', repository: 'acme/shop', path: 'src/<b>.ts', line: 12, url: 'https://github.test/acme/shop/blob/main/src/%3Cb%3E.ts#L12' },
      { kind: 'code', repository: 'acme/shop', path: 'src/a.ts', line: null, url: null },
      { kind: 'repository', repository: 'acme/shop', url: null },
    ]
    for (const target of [...targets, null]) expect(AgentChatStep.parse({ ...step, target })).toEqual({ ...step, target } as never)
  })

  test('nothing else is in one: no argument, no result, no link that runs something', () => {
    for (const over of [{ input: { query: 'x' } }, { result: 'x' }, { state: 'paused' }, { kind: 'think' }, { position: 0 }, { name: '' }, { target: { ...step.target, text: 'x' } }]) expect(AgentChatStep.safeParse({ ...step, ...over }).success).toBe(false)
    for (const url of ['javascript:alert(1)', 'data:text/html,x', 'file:///etc/passwd', '/relative']) expect(AgentChatStepTarget.safeParse({ kind: 'code', repository: 'a/b', path: 'c', line: null, url }).success).toBe(false)
  })

  test('a to-do list has 1 to 30 lines of at most 300 characters', () => {
    expect(AgentChatTodo.parse(todo)).toEqual(todo as never)
    const lines = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `t${i + 1}`, words: 'x', state: 'open' }))
    expect([0, 1, 30, 31].map((n) => AgentChatTodo.safeParse({ lines: lines(n), more: 0 }).success)).toEqual([false, true, true, false])
    for (const over of [{ words: '' }, { words: 'x'.repeat(301) }, { state: 'later' }, { id: '1' }]) expect(AgentChatTodo.safeParse({ lines: [{ ...todo.lines[0], ...over }], more: 0 }).success).toBe(false)
  })

  test('an answer and its shared copy may have them; one without is as before', () => {
    expect(AgentChatMessage.parse(message)).toEqual(message as never)
    expect(AgentChatMessage.parse({ ...message, todo, stepCount: 6 })).toEqual({ ...message, todo, stepCount: 6 } as never)
    expect(AgentChatMessage.safeParse({ ...message, stepCount: 0 }).success).toBe(false)
    const shared = { role: 'agent', text: 'Kept.', status: 'done', citations: [], skills: [], createdAt: AT }
    expect(SharedAgentChatMessage.parse(shared)).toEqual(shared as never)
    expect(SharedAgentChatMessage.parse({ ...shared, todo, stepCount: 1, steps: [step] })).toEqual({ ...shared, todo, stepCount: 1, steps: [step] } as never)
  })

  test('the events of the stream carry the count of the text', () => {
    expect(AgentChatStepEvent.safeParse({ messageId: ID, seq: 4, step }).success).toBe(true)
    expect(AgentChatTodoEvent.safeParse({ messageId: ID, seq: 5, todo }).success).toBe(true)
    expect(AgentChatStepEvent.safeParse({ messageId: ID, step }).success).toBe(false)
  })

  test('a page of steps: 100 at most, from a place', () => {
    expect(AgentChatStepsQuery.parse({})).toEqual({ limit: AGENT_CHAT_STEP_LIMITS.page })
    expect(AgentChatStepsQuery.parse({ limit: '20', cursor: '40' })).toEqual({ limit: 20, cursor: '40' })
    for (const bad of [{ limit: '0' }, { limit: '101' }, { cursor: '0' }, { cursor: 'x' }, { cursor: '1234567' }, { page: '2' }]) expect(AgentChatStepsQuery.safeParse(bad).success).toBe(false)
    expect(SPECS_AGENT_CHAT_ROUTES['specs.agentChats.steps'].response.safeParse({ items: [step], nextCursor: '1' }).success).toBe(true)
  })
})
