import { describe, expect, test } from 'bun:test'
import { changedPreferences, emptyPreferencesForm, readPreferencesForm, withPreferencesForm } from '../preferences-form'

const FILE = JSON.stringify({
  name: 'Priya',
  timezone: 'Europe/Berlin',
  location: { city: 'Berlin', region: 'BE' },
  notes: 'Short answers',
  includeCoAuthoredBy: false,
  diffViewer: { diffStyle: 'split' },
  uiLanguage: 'en',
})

describe('the preferences page and its file', () => {
  test('reads its own fields, and an empty file', () => {
    expect(readPreferencesForm(FILE)).toEqual({ name: 'Priya', timezone: 'Europe/Berlin', city: 'Berlin', country: '', notes: 'Short answers' })
    expect(readPreferencesForm('')).toEqual(emptyPreferencesForm)
    expect(readPreferencesForm('{"name":7,"location":"Berlin"}')).toEqual(emptyPreferencesForm)
  })

  test('a save keeps every other setting of the file', () => {
    const before = readPreferencesForm(FILE)
    const next = JSON.parse(withPreferencesForm(FILE, before, { ...before, name: 'Priya 🚆 Rao', country: 'Germany' }, 5))
    expect(next).toEqual({ ...JSON.parse(FILE), name: 'Priya 🚆 Rao', location: { city: 'Berlin', region: 'BE', country: 'Germany' }, updatedAt: 5 })
  })

  test('what the agent wrote meanwhile stays, unless the page changed that field too', () => {
    const before = readPreferencesForm(FILE)
    const written = JSON.stringify({ ...JSON.parse(FILE), notes: 'Short answers. Works on refunds.' })
    expect(JSON.parse(withPreferencesForm(written, before, { ...before, name: 'P' }, 5))).toMatchObject({ name: 'P', notes: 'Short answers. Works on refunds.' })
    expect(JSON.parse(withPreferencesForm(written, before, { ...before, notes: 'Long answers' }, 5)).notes).toBe('Long answers')
  })

  test('an emptied field leaves the file, and the last one of the place takes the place along', () => {
    const file = JSON.stringify({ name: 'Priya', location: { city: 'Berlin' } })
    expect(JSON.parse(withPreferencesForm(file, readPreferencesForm(file), emptyPreferencesForm, 5))).toEqual({ updatedAt: 5 })
  })

  test('knows what changed, and refuses a file that is no JSON object', () => {
    const before = readPreferencesForm(FILE)
    expect(changedPreferences(before, { ...before })).toEqual([])
    expect(changedPreferences(before, { ...before, city: '' })).toEqual(['city'])
    for (const broken of ['{"name":', '[]', 'null']) {
      expect(() => readPreferencesForm(broken)).toThrow()
      expect(() => withPreferencesForm(broken, before, emptyPreferencesForm, 5)).toThrow()
    }
  })
})
