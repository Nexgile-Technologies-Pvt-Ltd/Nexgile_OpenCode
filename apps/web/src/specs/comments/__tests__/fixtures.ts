/**
 * SPC-05 test data: comment threads and comments as `specs.comments.*` answers them, a translator with the app's
 * English strings (plurals included), drafts in memory, and a client that answers from a table.
 */
import type { SpecComment, SpecCommentThread } from '@nexgile/platform-client'
import { en } from '../../__tests__/fixtures'
import type { DraftStore, Translate } from '../model'

export const ORG = '01a2273d-97a2-7000-9e62-0000000000a0'
export const PROJECT = '01a2273d-97a2-7000-9e62-0000000000a1'
export const DOCUMENT = '01a2273d-97a2-7000-9e62-0000000000a2'
export const ANA = '01a2273d-97a2-7000-9e62-00000000a0a0'
export const BEN = '01a2273d-97a2-7000-9e62-00000000b0b0'
export const CHEN = '01a2273d-97a2-7000-9e62-00000000c0c0'

export const t: Translate = (key, values) => en(key, values)

let n = 0
const id = (prefix: string) => `01a2273d-97a2-7000-9e62-${prefix}${String(++n).padStart(12 - prefix.length, '0')}`

export function comment(extra: Partial<SpecComment> = {}): SpecComment {
  return {
    id: id('c'),
    threadId: extra.threadId ?? id('d'),
    authorUserId: ANA,
    authorName: 'Ana Silva',
    source: 'person',
    sourceRef: {},
    body: 'Should this be 30 minutes?',
    mentions: [],
    editedAt: null,
    deletedAt: null,
    createdAt: '2026-12-02T10:00:00.000Z',
    attachments: [],
    ...extra,
  }
}

export function thread(extra: Partial<SpecCommentThread> = {}): SpecCommentThread {
  const threadId = extra.id ?? id('e')
  return {
    id: threadId,
    projectId: PROJECT,
    documentId: DOCUMENT,
    anchor: { type: 'range', start: { item: null, assoc: 0 }, end: { item: null, assoc: -1 }, quote: { exact: 'lock the account', prefix: '', suffix: '' } },
    status: 'open',
    orphanedAt: null,
    resolvedBy: null,
    resolvedByName: null,
    resolvedAt: null,
    createdBy: ANA,
    createdByName: 'Ana Silva',
    createdAt: '2026-12-02T10:00:00.000Z',
    updatedAt: '2026-12-02T10:00:00.000Z',
    byAgent: false,
    agentRating: null,
    ratedBy: null,
    ratedByName: null,
    ratedAt: null,
    unread: false,
    kind: null,
    offer: null,
    other: null,
    notAProblem: null,
    suggestion: null,
    comments: [comment({ threadId })],
    ...extra,
  }
}

export function memoryDrafts(initial: Record<string, string> = {}): DraftStore & { all: Map<string, string> } {
  const all = new Map(Object.entries(initial))
  return { all, get: (key) => all.get(key) ?? '', set: (key, text) => void (text === '' ? all.delete(key) : all.set(key, text)) }
}
