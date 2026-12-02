/**
 * OPS-14 (#475): which changed legal documents the line `web.legal.updated` still shows (../updated.ts): closing it
 * hides those versions in this browser; a newer version shows again; a storage that is unreadable or refuses writes
 * changes nothing else.
 */
import { describe, expect, test } from 'bun:test'
import en from '@nexgile/shared/i18n/locales/en.json' with { type: 'json' }
import { SHARED_APP_KEY_PREFIX } from '../../security/clear-browser-data'
import { dismiss, LEGAL_UPDATED_KEY, readDismissed, stillToShow } from '../updated'

const TERMS = { document: 'terms' as const, version: '2027-03-01', url: '/legal/terms' }
const PRIVACY = { document: 'privacy' as const, version: '2027-03-01', url: '/legal/privacy' }

function memory(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial))
  return { values, getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => void values.set(key, value) }
}

describe('the changed-documents line', () => {
  test('shows each changed document until it is closed; a newer version of it shows again', () => {
    const storage = memory()
    expect(stillToShow([TERMS, PRIVACY], readDismissed(storage))).toEqual([TERMS, PRIVACY])
    dismiss(storage, [TERMS])
    expect(JSON.parse(storage.values.get(LEGAL_UPDATED_KEY)!)).toEqual(['terms@2027-03-01'])
    expect(stillToShow([TERMS, PRIVACY], readDismissed(storage))).toEqual([PRIVACY])
    expect(stillToShow([{ ...TERMS, version: '2027-06-01' }], readDismissed(storage))).toEqual([{ ...TERMS, version: '2027-06-01' }])
    expect(en['web.legal.updated']).toBeString()
  })

  test('a broken, foreign or missing value reads as nothing closed; a storage that throws is left alone', () => {
    for (const value of ['not json', '{"a":1}', '[1, null, "terms@2027-03-01"]']) {
      expect(readDismissed(memory({ [LEGAL_UPDATED_KEY]: value }))).toEqual(new Set(value.includes('terms@') ? ['terms@2027-03-01'] : []))
    }
    expect(readDismissed(null)).toEqual(new Set())
    const throwing = { getItem: () => { throw new Error('denied') }, setItem: () => { throw new Error('denied') } }
    expect(readDismissed(throwing)).toEqual(new Set())
    expect(() => dismiss(throwing, [TERMS])).not.toThrow()
    expect(() => dismiss(null, [TERMS])).not.toThrow()
  })

  test('keeps at most 50 versions, the newest; the key stays after sign-out (no workspace data)', () => {
    const storage = memory()
    for (let i = 0; i < 60; i++) dismiss(storage, [{ ...TERMS, version: `2027-01-${String((i % 28) + 1).padStart(2, '0')}`, document: i < 30 ? 'terms' : 'privacy' }])
    expect(JSON.parse(storage.values.get(LEGAL_UPDATED_KEY)!).length).toBeLessThanOrEqual(50)
    // Sign-out removes the shared app's `craft-` keys only (security/clear-browser-data.ts)
    expect(LEGAL_UPDATED_KEY.startsWith(SHARED_APP_KEY_PREFIX)).toBe(false)
  })
})
