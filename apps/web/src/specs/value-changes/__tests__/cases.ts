/** A changed value with its places, as the server answers it. */
import type { ValueChange, ValueChangePlace } from '@nexgile/platform-client'

export const ID = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
export const AT = '2026-12-20T12:00:00.000Z'
export const CHANGE_ID = ID(900)
export const PAGE_ID = ID(1)

let count = 0
export function place(over: Partial<ValueChangePlace> = {}): ValueChangePlace {
  const sentence = over.sentence ?? 'An invoice up to 5,000 euros needs one approval.'
  const written = over.written ?? '5,000'
  return {
    id: ID(100 + count++), foundOn: 'page', pageKind: 'feature', name: 'Approval', ref: null, heading: null, documentId: ID(2), page: { kind: 'feature', name: 'approval', specSlug: null },
    objectId: null, objectKey: null, field: null, path: null, line: null, sentence, at: sentence.indexOf(written), written, nowText: '10,000', isNear: false, isExample: false, means: 'same', why: null, judgedBy: 'agent', stays: null,
    isWritable: true, way: 'change', state: 'open', reason: null, suggestionId: null, flagId: null, ...over,
  }
}

export function change(places: ValueChangePlace[], over: Partial<ValueChange> = {}): ValueChange {
  const texts = places.filter((p) => p.foundOn !== 'code' && p.foundOn !== 'file')
  const n = (state: ValueChangePlace['state']) => texts.filter((p) => p.state === state).length
  return {
    id: CHANGE_ID, kind: 'value', was: '5,000 euros', now: '10,000 euros', state: 'open', documentId: PAGE_ID, documentTitle: 'Approve an invoice',
    origins: [{ documentId: PAGE_ID, ref: '002.1', was: 'up to 5,000 euros', now: 'up to 10,000 euros' }], how: 'typed', decidedBy: { id: ID(9), name: 'Olivia Owner' }, decidedAt: AT, meeting: null, createdAt: AT,
    counts: { places: texts.length, open: texts.filter((p) => p.state === 'open' && (p.stays === null || p.stays === 'approved') && p.means !== 'other').length, same: texts.filter((p) => p.state === 'open' && p.means === 'same').length, changed: n('changed'), suggested: n('suggested'), flagged: n('flagged'), code: places.filter((p) => p.foundOn === 'code' && p.means === 'same').length },
    meaning: 'said', meaningError: null, isWhole: true, places, hidden: 0, more: 0, item: null, error: null, putAt: null, putBy: null, backAt: null, backBy: null, costUsd: 0, allowed: ['change', 'flag', 'other'], ...over,
  }
}
