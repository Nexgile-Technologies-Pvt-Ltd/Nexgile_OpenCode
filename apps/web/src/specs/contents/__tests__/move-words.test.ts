/** What a move says to a person: the name of what moved and where it is now, or why it stayed. */
import { describe, expect, test } from 'bun:test'
import texts from '@nexgile/shared/i18n/locales/en.json'
import { movedWords, refusedWords, stayedWords, type Placed } from '../move-words'

const words = texts as Record<string, string>
const en = (key: string, values: Record<string, unknown> = {}) => (words[key] ?? words[`${key}_${values.count === 1 ? 'one' : 'other'}`] ?? `?${key}`).replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(values[name]))
const folder = (id: string, name: string) => ({ id, name, parentId: null, position: 'i', description: null, updatedAt: '2026-12-28T10:00:00.000Z' })
const placed: Placed = {
  folders: [folder('basket', 'Basket'), folder('checkout', 'Checkout')],
  items: [{ kind: 'spec', id: 'saved', title: 'Saved basket', folderId: 'basket', position: 'i' }, { kind: 'document', id: 'vision', title: 'Vision', folderId: null, position: null }],
}
const saved = { kind: 'spec', id: 'saved' } as const
const basket = { kind: 'folder', id: 'basket' } as const

describe('the words of a move', () => {
  test('into a folder, to the top, out of its folder; several at once are counted', () => {
    expect(movedWords(en, placed, { entries: [saved], to: 'checkout' })).toBe('Saved basket is now in Checkout.')
    expect(movedWords(en, placed, { entries: [basket], to: null })).toBe('Basket is now at the top level.')
    expect(movedWords(en, placed, { entries: [saved], to: null })).toBe('Saved basket is now in no folder.')
    expect(movedWords(en, placed, { entries: [saved, { kind: 'document', id: 'vision' }], to: 'checkout' })).toBe('2 parts is now in Checkout.')
  })

  test('why it stayed, with the name of what stands in the way; what the server refused', () => {
    expect(stayedWords(en, placed, { ok: false, reason: 'last', key: 'spec:saved' })).toBe('Saved basket is already the last in its folder.')
    expect(stayedWords(en, placed, { ok: false, reason: 'top', key: 'folder:basket' })).toBe('Basket is already at the top level.')
    expect(stayedWords(en, placed, { ok: false, reason: 'too_deep', key: null })).toBe('Folders go 5 levels deep at most.')
    expect(refusedWords(en, placed, { entries: [saved], to: 'gone' }, { key: 'specs.contents.moved.out', values: {}, silent: false } as Parameters<typeof refusedWords>[3])).toContain('Saved basket')
  })
})
