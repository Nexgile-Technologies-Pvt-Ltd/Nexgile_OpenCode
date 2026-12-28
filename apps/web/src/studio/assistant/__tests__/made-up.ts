/** A chat with the assistant for the tests, each part checked against the schema of its route: no test shows what the server never answers. */
import { StudioChatMessage, StudioChatSummary, StudioDraft, type StudioAssistant } from '@nexgile/platform-client'

export const AT = '2026-12-25T10:00:00.000Z'
export const idOf = (number: number): string => `01a2a000-0000-7000-8000-${String(number).padStart(12, '0')}`
export const CHAT = idOf(100)

export const summary = (more: Partial<StudioChatSummary> = {}): StudioChatSummary => StudioChatSummary.parse({ id: CHAT, title: 'Refund a customer', createdAt: AT, updatedAt: AT, busy: false, draftFiles: 0, ...more })
export const message = (number: number, role: StudioChatMessage['role'], more: Partial<StudioChatMessage> = {}): StudioChatMessage =>
  StudioChatMessage.parse({ id: idOf(number), role, status: 'done', text: '', seq: 0, error: null, questions: null, answers: null, note: null, documents: [], proposals: null, reading: null, rounds: 0, model: null, costUsd: null, createdAt: AT, finishedAt: AT, ...more })
export const writing = (number: number, more: Partial<StudioChatMessage> = {}) => message(number, 'assistant', { status: 'streaming', finishedAt: null, ...more })
export const assistant = (more: Partial<StudioAssistant> = {}): StudioAssistant => ({ readiness: { ready: true, reason: null, canFix: true, connection: null }, chats: [], proposed: null, ...more })

const nobody = { agents: { total: 0, first: [] }, workflows: { total: 0, first: [] }, tests: { total: 0, first: [] } }
const added = (file: string, part: 'workflows' | 'actions', id: string, title: string) =>
  ({ key: part === 'workflows' ? 'workflow' : 'action', kind: 'added', risk: 'riskier', file, part, id, title, inside: [], line: { after: 1 }, by: [], sure: true, touches: 0 })
export const draft = (more: Partial<StudioDraft> = {}): StudioDraft =>
  StudioDraft.parse({
    revision: 3, version: 2, summary: 'Refunds up to 100 euros without a person.',
    files: [{ path: 'workflows/refund.yaml', change: 'added', content: 'id: refund\n' }, { path: 'ontology/actions/pay.yaml', change: 'added', content: 'id: pay\n' }],
    conflicts: [], tests: { changed: [], deleted: [], because: '' }, check: { ok: true, errors: 0, warnings: 0, findings: [], rest: 0, waiting: [] },
    comparison: {
      changes: [added('workflows/refund.yaml', 'workflows', 'refund', 'Refund a customer'), added('ontology/actions/pay.yaml', 'actions', 'pay', 'Pay money back')],
      total: { riskier: 2, unclear: 0, neutral: 0, safer: 0 }, form: [], unreadable: [], touched: [nobody], format: { before: 'current', after: 'current' },
    },
    ...more,
  })
