/**
 * The fields of the preferences file (preferences.json) that Settings > Preferences shows. The file also
 * holds other settings (the diff view's layout, the co-author line, the app's language and zoom) and the
 * agent writes to it too, so a save changes only the fields that were changed on the page.
 */

export interface PreferencesFormState {
  name: string
  timezone: string
  city: string
  country: string
  notes: string
}

export const emptyPreferencesForm: PreferencesFormState = { name: '', timezone: '', city: '', country: '', notes: '' }

type JsonObject = Record<string, unknown>

const isObject = (value: unknown): value is JsonObject => typeof value === 'object' && value !== null && !Array.isArray(value)
const text = (value: unknown): string => (typeof value === 'string' ? value : '')

/** The file's content as an object: `{}` when empty; throws when it is not a JSON object. */
export function preferencesObject(content: string): JsonObject {
  if (content.trim() === '') return {}
  const parsed: unknown = JSON.parse(content)
  if (!isObject(parsed)) throw new Error('preferences.json is not a JSON object')
  return parsed
}

export function readPreferencesForm(content: string): PreferencesFormState {
  const prefs = preferencesObject(content)
  const location = isObject(prefs.location) ? prefs.location : {}
  return {
    name: text(prefs.name),
    timezone: text(prefs.timezone),
    city: text(location.city),
    country: text(location.country),
    notes: text(prefs.notes),
  }
}

/** The fields that differ between two states of the page. */
export function changedPreferences(before: PreferencesFormState, after: PreferencesFormState): (keyof PreferencesFormState)[] {
  return (Object.keys(after) as (keyof PreferencesFormState)[]).filter(field => after[field] !== before[field])
}

/**
 * The file's new content after the page's fields went from `before` to `after`: every other field of the
 * file stays, also a field of the page that somebody else changed meanwhile and this page did not.
 * Throws when the file does not parse, so it is not written over.
 */
export function withPreferencesForm(content: string, before: PreferencesFormState, after: PreferencesFormState, now: number): string {
  const prefs = { ...preferencesObject(content) }
  const location = { ...(isObject(prefs.location) ? prefs.location : {}) }
  for (const field of changedPreferences(before, after)) {
    const target = field === 'city' || field === 'country' ? location : prefs
    if (after[field]) target[field] = after[field]
    else delete target[field]
  }
  if (Object.keys(location).length > 0) prefs.location = location
  else delete prefs.location
  prefs.updatedAt = now
  return JSON.stringify(prefs, null, 2)
}
