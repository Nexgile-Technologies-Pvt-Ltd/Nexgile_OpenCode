import { describe, expect, test } from 'bun:test'
import { changedPreferences, emptyPreferencesForm, preferencesEditContext, readPreferencesForm, withPreferencesForm } from '../preferences-form'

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

describe('what the agent is told when asked to change the preferences (#1121)', () => {
  test('the tool comes before the file, which its file tools may not open in a cloud workspace', () => {
    const context = preferencesEditContext()
    expect(context.indexOf('update_user_preferences')).toBeGreaterThan(-1)
    expect(context.indexOf('update_user_preferences')).toBeLessThan(context.indexOf('edit the JSON file'))
    expect(context).toContain('do not look for it')
  })

  test('the notes as they stand are in it: the tool replaces the whole text', () => {
    expect(preferencesEditContext('Short answers\nsay "street" 🚰')).toContain('as a JSON string: "Short answers\\nsay \\"street\\" 🚰".')
  })
})
