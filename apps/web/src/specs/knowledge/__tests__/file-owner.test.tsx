/** TRC-5: who keeps a knowledge file, on its row: in words, who says so, who may change or take it back, and the form that names somebody. */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import type { KnowledgeFileOwner } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { FileOwner } from '../FileOwner'
import { hasOwner, ownerRefused, ownerSaidWords, ownerWords } from '../owner-model'

const ADA = '00000000-0000-4000-8000-000000000a01'
const NONE: KnowledgeFileOwner = { userId: null, name: null, by: null, personName: null, at: null, sourceName: null }
const owner = (over: Partial<KnowledgeFileOwner> = {}): KnowledgeFileOwner => ({ ...NONE, ...over })
const client = { call: () => new Promise(() => undefined) } as never
const row = (who: KnowledgeFileOwner | undefined, maySet = true, busy = false) => render(createElement(FileOwner, { file: { name: 'Prices.md', owner: who }, client, orgId: 'o1', busy, ...(maySet ? { onSet: async () => null } : {}) }))
const actions = (markup: string) => [...markup.matchAll(/data-knowledge-owner-(undo|change)=""/g)].map((m) => m[1])
const said = (words: ReturnType<typeof ownerSaidWords>) => words && en(words.key, words.values)

describe('who keeps a file, in words', () => {
  test('a member, a role, somebody without a name, and nobody', () => {
    expect(en(...entry(ownerWords(owner({ userId: ADA, name: 'Ada Admin', by: 'source' }), 'A person')))).toBe('Kept by Ada Admin')
    expect(en(...entry(ownerWords(owner({ name: 'Head of Billing', by: 'person' }), 'A person')))).toBe('Kept by Head of Billing')
    expect(en(...entry(ownerWords(owner({ userId: ADA, by: 'source' }), 'A person')))).toBe('Kept by A person')
    expect(en(...entry(ownerWords(NONE, 'A person')))).toBe('No owner')
    expect([NONE, owner({ name: 'x' }), owner({ userId: ADA })].map(hasOwner)).toEqual([false, true, true])
  })
  test('who says so: its source, with whether they have an account here, or a person and when', () => {
    expect(said(ownerSaidWords(owner({ userId: ADA, name: 'Ada', by: 'source' }), 'Someone'))).toBe('as its source says')
    expect(said(ownerSaidWords(owner({ name: 'Sam', by: 'source' }), 'Someone'))).toBe('as its source says, without an account here')
    expect(said(ownerSaidWords(owner({ name: 'Sam', by: 'person', personName: 'Eve', at: '2026-12-01T10:00:00.000Z' }), 'Someone'))).toBe('said by Eve on Dec 1, 2026')
    expect(said(ownerSaidWords(owner({ name: 'Sam', by: 'person', at: '2026-12-01T10:00:00.000Z' }), 'Someone'))).toBe('said by Someone on Dec 1, 2026')
    expect(ownerSaidWords(NONE, 'Someone')).toBeNull()
  })
  test('a refusal of the person is told from every other one', () => {
    expect(ownerRefused({ code: 'validation_failed', details: [{ path: 'body.owner.userId', message: 'may not open the file' }] })).toBe(true)
    for (const other of [null, 'x', { code: 'validation_failed' }, { code: 'validation_failed', details: [null, { path: 'body.owner.label' }] }, { code: 'forbidden', details: [{ path: 'body.owner.userId' }] }]) expect([other, ownerRefused(other)]).toEqual([other, false])
  })
})

describe('the row of a file', () => {
  test('without an owner it offers to name one; who only reads, or while the switch is off, sees nothing', () => {
    expect(actions(row(NONE))).toEqual(['change'])
    expect(textOf(row(NONE))).toBe('No owner Name an owner')
    expect(row(NONE)).toContain('aria-label="Name an owner of Prices.md"')
    expect([row(NONE, false), row(undefined), row(undefined, false)]).toEqual(['', '', ''])
  })
  test("the source's owner can be changed and not taken back; a person's word goes back to whom the source names", () => {
    const source = row(owner({ userId: ADA, name: 'Ada <b>', by: 'source' }))
    expect(source).toContain('Kept by Ada &lt;b&gt;')
    expect([actions(source), actions(row(owner({ userId: ADA, name: 'Ada', by: 'source' }), false))]).toEqual([['change'], []])
    const person = row(owner({ name: 'Head of Billing', by: 'person', personName: 'Eve', at: '2026-12-01T10:00:00.000Z', sourceName: 'Ada Admin' }))
    expect(actions(person)).toEqual(['undo', 'change'])
    expect(textOf(person)).toContain('Take this back. Its source says Ada Admin')
    expect(textOf(row(owner({ name: 'Head of Billing', by: 'person', at: '2026-12-01T10:00:00.000Z' })))).toContain('Take this back')
    // while something of the file is saved, neither can be pressed
    expect(row(owner({ name: 'Head of Billing', by: 'person', at: '2026-12-01T10:00:00.000Z' }), true, true).match(/<button[^>]*disabled=""/g)).toHaveLength(2)
  })
})

function entry(words: { key: string; values?: Record<string, string | number> | undefined }): [string, Record<string, string | number> | undefined] {
  return [words.key, words.values]
}
