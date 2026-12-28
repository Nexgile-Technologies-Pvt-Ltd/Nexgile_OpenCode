/** LIV-2: made-up answers with steps, a to-do list and (LIV-4) helpers, for the tests of the chat. */
import type { AgentChatHelper, AgentChatMessage, AgentChatStep, AgentChatTodo, AgentChatTodoState } from '@nexgile/platform-client'

export const ANSWER = '01a2273d-97a2-7000-9e62-0000000000b2'
const DOC = '01a2273d-97a2-7000-9e62-0000000000d'
export const PLACE = { orgSlug: 'acme', projectKey: 'SHOP' }
export const START = Date.parse('2026-12-28T10:00:00.000Z')
export const at = (seconds: number) => new Date(START + seconds * 1000).toISOString()

export const answer = (over: Partial<AgentChatMessage> = {}): AgentChatMessage => ({
  id: ANSWER, chatId: '01a2273d-97a2-7000-9e62-0000000000a1', role: 'agent', text: '', status: 'streaming', errorCode: null, seq: 0, citations: [], proposals: [],
  toolsUnreachable: false, costUsd: null, model: null, createdAt: at(0), finishedAt: null, ...over,
})

export function step(position: number, over: Partial<AgentChatStep> = {}): AgentChatStep {
  return { position, kind: 'other', name: `Step ${position}`, target: null, state: 'done', startedAt: at(position), endedAt: over.state === 'running' ? null : at(position + 1), ...over }
}

/** Reads the document number `n` (0 to 9). */
export const readDocument = (position: number, n: number, over: Partial<AgentChatStep> = {}): AgentChatStep =>
  step(position, {
    kind: 'read',
    name: `${over.state === 'running' ? 'Reading' : 'Read'} Document ${n}`,
    target: { kind: 'document', id: `${DOC}${n}`, title: `Document ${n}`, documentKind: 'requirements', projectKey: 'SHOP', specSlug: `document-${n}`, specName: `Document ${n}`, documentName: null },
    ...over,
  })

export const searchCode = (position: number, over: Partial<AgentChatStep> = {}): AgentChatStep => step(position, { kind: 'code', name: 'Searched the code', ...over })

/** A list of lines, one state each. */
export const todo = (states: readonly AgentChatTodoState[], more = 0): AgentChatTodo => ({ lines: states.map((state, i) => ({ id: `t${i + 1}`, words: `Line ${i + 1}`, state })), more })

/** LIV-4: the helper number `n`: as it stands `over`, by itself done after two minutes. */
export const helper = (n: number, over: Partial<AgentChatHelper> = {}): AgentChatHelper => {
  const { state = 'done' } = over
  return {
    id: `h${n}`, title: `Part ${n} and what belongs to it`, state, reason: null, stoppedBy: null, costUsd: 0.1, hasResult: state === 'done',
    startedAt: state === 'waiting' ? null : at(n), endedAt: state === 'waiting' || state === 'running' ? null : at(120 + n), ...over,
  }
}
