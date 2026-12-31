import { describe, expect, test } from 'bun:test'
import type { CommentPlace } from '@nexgile/platform-client'
import { isAbout, saysTheSame, sideOfFlag } from '../report-flags.ts'

const flag = { question: 'How long may a customer send something back?', says: 'The handbook gives 14 days.', wrote: 'Written for now: 30 days, as the code has it.', line: 'the shop SHALL take it back for 30 days' }

describe('what a flag says already (SOU-2)', () => {
  test('a difference of the tree in other words is the same one, with all its numbers', () => {
    for (const text of ['The handbook gives 14 days to send something back, the code 30.', 'handbook: 14 days; code: 30 days', 'Der Code gibt 30 days, the handbook 14.']) expect([text, saysTheSame(flag, text)]).toEqual([text, true])
  })

  test('another number, another subject or no words at all are not', () => {
    for (const text of ['The handbook gives 14 days to send something back, the code 60.', 'A gift card holds for three years in the terms and for one in the code.', 'Who pays the way back is nowhere.', '', '…']) expect([text, saysTheSame(flag, text)]).toEqual([text, false])
  })

  test('a promise is what a flag is about where the words are the same or one holds the other, in the same file or ticket', () => {
    const quote = 'A customer gets a refund within 14 days.'
    const from = { fileId: 'f1', quote: 'gets a refund within 14 days' }
    expect(isAbout({ from }, { fileId: 'f1', ticketKey: null, quote })).toBe(true)
    expect(isAbout({ from }, { fileId: 'f2', ticketKey: null, quote })).toBe(false)
    expect(isAbout({ from }, { fileId: 'f1', ticketKey: null, quote: 'A refund takes 14 days.' })).toBe(false)
    expect(isAbout({ from: { ticket: 'SHOP-7', quote } }, { fileId: null, ticketKey: 'SHOP-7', quote })).toBe(true)
    expect(isAbout({ from: { ticket: 'SHOP-7', quote } }, { fileId: null, ticketKey: 'SHOP-8', quote })).toBe(false)
    expect(isAbout({ from: null }, { fileId: 'f1', ticketKey: null, quote })).toBe(false)
  })

  test('its other place is a side of the line: a file, a ticket, lines of code, a page, or nothing but the words of the agent', () => {
    const shown = { readable: true as const, name: 'x', document: null, anchor: null, fileId: null, code: null, quote: null, offer: null }
    const side = (other: CommentPlace | null, says = 'It says so.') => sideOfFlag({ id: 't1', other, says })
    expect(side({ ...shown, type: 'file', name: 'handbook.md', fileId: 'f1' })).toMatchObject({ who: 'file', name: 'handbook.md', says: 'It says so.', file: { id: 'f1', version: null, passage: null } })
    // an agent that begins with the name of the file: it stands there once
    expect(side({ ...shown, type: 'file', name: 'handbook.md', fileId: 'f1' }, 'handbook.md: "14 days"')).toMatchObject({ name: 'handbook.md', says: '"14 days"' })
    // with its words it opens at them, by the comment or the flag that quotes them
    expect(side({ ...shown, type: 'file', name: 'handbook.md', fileId: 'f1', quote: '14 days' })).toMatchObject({ file: { id: 'f1', passage: 't1' } })
    expect(side({ ...shown, type: 'ticket', name: 'SHOP-7', ticket: { key: 'SHOP-7', comment: null, url: 'https://jira.test/SHOP-7' } })).toMatchObject({ who: 'ticket', name: 'SHOP-7', url: 'https://jira.test/SHOP-7' })
    expect(side({ ...shown, type: 'code', name: 'refund.ts', code: { repository: 'acme/shop', path: 'src/refund.ts', line: 12, endLine: 14, url: 'https://git.test/acme/shop/blob/main/src/refund.ts#L12' } })).toMatchObject({ who: 'code', name: 'src/refund.ts:12', file: null, url: 'https://git.test/acme/shop/blob/main/src/refund.ts#L12' })
    expect(side({ ...shown, type: 'document', name: 'Orders', document: null })).toMatchObject({ who: 'page', name: 'Orders' })
    // the words went with the file that was removed: what it quoted stands in their place, or nothing
    expect(side({ ...shown, type: 'attachment', name: 'notes.txt', quote: 'as agreed' }, '')).toMatchObject({ who: 'file', says: 'as agreed', file: null })
    expect(side(null)).toMatchObject({ who: 'agent', name: null, says: 'It says so.' })
    expect(side(null, '')).toBeNull()
  })
})
