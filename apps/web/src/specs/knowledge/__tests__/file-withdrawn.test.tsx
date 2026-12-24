/**
 * TRC-3: a withdrawn file on its row, in the search and in the form: since when and why, for each reason; a lost right says
 * until when nobody is asked; who may mark a file, and that one with a source is its source's to say.
 */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { KNOWLEDGE_WITHDRAWAL_REASONS, type KnowledgeFile, type KnowledgeHit } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { FileSource, HitSource } from '../FileSource'
import { FileWithdrawn, WithdrawForm } from '../FileWithdrawn'
import { asksLater, withdrawnReasonKey } from '../withdrawn-model'

const AT = '2026-12-01T10:00:00.000Z'
const SOURCE: NonNullable<KnowledgeFile['source']> = { id: '00000000-0000-4000-8000-000000000d01', kind: 'sharepoint', name: 'Handbook', url: 'https://fabrikam.sharepoint.com/a', state: 'withdrawn', externalId: 'x', version: '1', modifiedAt: null, modifiedBy: null, connectionName: null, connectionAt: null, disconnected: false } as never
const gone = (over: Partial<NonNullable<KnowledgeFile['withdrawn']>> = {}): NonNullable<KnowledgeFile['withdrawn']> => ({ at: AT, reason: 'deleted', note: null, byName: null, ...over })
const set = async () => null
const row = (file: Partial<KnowledgeFile>, maySet = true, busy = false) => render(createElement(FileWithdrawn, { file: { name: 'Refunds.md', withdrawn: null, source: null, ...file }, busy, ...(maySet ? { onSet: set } : {}) }))

describe('the row of a file', () => {
  test('says since when and why, in words, for every reason and for none', () => {
    const said = KNOWLEDGE_WITHDRAWAL_REASONS.map((reason) => textOf(row({ withdrawn: gone({ reason }), source: SOURCE })))
    for (const text of said) expect(text).toStartWith('Withdrawn on Dec 1, 2026')
    expect(new Set(said).size).toBe(KNOWLEDGE_WITHDRAWAL_REASONS.length)
    expect(textOf(row({ withdrawn: gone({ reason: null }), source: SOURCE }))).toContain('Its source no longer has it.')
    for (const reason of [...KNOWLEDGE_WITHDRAWAL_REASONS, null]) expect(en(withdrawnReasonKey(reason))).toEndWith('.')
  })

  test('a lost right is not said to be a deletion, and names the day from which people are asked', () => {
    const mark = { at: new Date(Date.now() - 86_400_000).toISOString(), reason: 'no_access' as const }
    expect(asksLater(mark)).toBe(new Date(Date.parse(mark.at) + 7 * 86_400_000).toISOString())
    const text = textOf(row({ withdrawn: gone(mark), source: SOURCE }))
    expect(text).toContain('No access to the original.')
    expect(text).toContain('If this lasts until')
    expect(asksLater({ at: AT, reason: 'no_access' }, Date.parse('2026-12-08T10:00:01.000Z'))).toBeNull()
    expect(asksLater({ at: new Date().toISOString(), reason: 'deleted' })).toBeNull()
  })

  test('an uploaded file: a person marks it, and takes that back; the note is text, with who wrote it', () => {
    expect(row({})).toContain('aria-label="Mark as withdrawn: Refunds.md"')
    const markup = row({ withdrawn: gone({ reason: 'no_longer_applies', note: '<b>See the new one</b>', byName: 'Ana Editor' }) })
    for (const part of ['It no longer applies.', 'Marked by Ana Editor.', 'It counts again']) expect(textOf(markup)).toContain(part)
    expect(markup).toContain('&lt;b&gt;See the new one&lt;/b&gt;')
    expect(markup).toContain('data-knowledge-withdraw="undo"')
    expect(row({}, true, true)).toMatch(/<button[^>]*disabled=""/)
  })

  test('nobody marks a file that its source keeps; somebody who only reads has no button, and a file that counts says nothing', () => {
    expect(row({ source: { ...SOURCE, state: 'current' } })).toBe('')
    expect(row({ withdrawn: gone(), source: SOURCE })).not.toContain('<button')
    expect(row({ withdrawn: gone() }, false)).not.toContain('<button')
    expect(row({}, false)).toBe('')
  })

  test('its source does not say the same a second time; with the switch off it says what it said before', () => {
    const source = (withdrawn: boolean) => textOf(render(createElement(FileSource, { name: 'Refunds.md', source: SOURCE, withdrawn, canManage: false, locale: 'en' })))
    expect(source(true)).not.toContain('No longer at the source')
    expect(source(false)).toContain('No longer at the source')
    expect(textOf(render(createElement(FileSource, { name: 'Refunds.md', source: { ...SOURCE, state: 'current', notCheckedSince: AT }, canManage: false, locale: 'en' })))).toContain('Not checked since Dec 1, 2026')
  })
})

describe('a search hit', () => {
  const hit = (over: Partial<KnowledgeHit>) => textOf(render(createElement(HitSource, { hit: { name: 'Refunds.md', ...over } as KnowledgeHit })))
  test('names it withdrawn with the day and the reason, also an uploaded file; one that counts says nothing', () => {
    expect(hit({ sourceName: 'Handbook', sourceState: 'withdrawn', withdrawn: { at: AT, reason: 'archived' } })).toContain('From Handbook')
    expect(hit({ sourceName: 'Handbook', sourceState: 'withdrawn', withdrawn: { at: AT, reason: 'archived' } })).toContain('Withdrawn on Dec 1, 2026 The original was archived.')
    expect(hit({ withdrawn: { at: AT, reason: 'no_longer_applies' } })).toContain('It no longer applies.')
    expect(hit({ sourceName: 'Handbook', sourceState: 'withdrawn' })).toContain('No longer at the source')
    expect(hit({})).toBe('')
    // SRC-9: its source lets us in no more
    expect(hit({ sourceName: 'Handbook', sourceState: 'current', notCheckedSince: AT })).toContain('Not checked since Dec 1, 2026')
  })
})

describe('the form', () => {
  test('has the three reasons a person can give, room for a note, what follows, and the error of the last try', () => {
    const markup = render(createElement(WithdrawForm, { name: 'Refunds.md', busy: false, error: 'It did not work.', onSave: () => undefined, onCancel: () => undefined }))
    expect([...markup.matchAll(/data-knowledge-withdraw-reason="(\w+)"/g)].map((m) => m[1])).toEqual(['no_longer_applies', 'archived', 'deleted'])
    const said = textOf(markup)
    for (const part of ['Why does it no longer count?', 'Note (optional)', '0 of 500 characters.', 'agents no longer use it', 'It did not work.', 'Cancel']) expect(said).toContain(part)
    expect(markup).toMatch(/checked=""[^>]*value="no_longer_applies"|value="no_longer_applies"[^>]*checked=""/)
  })
})
