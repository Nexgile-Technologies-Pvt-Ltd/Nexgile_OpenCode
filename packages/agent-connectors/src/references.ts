/** What a description says about references and settings, without the library that checks its schema: the pages of the Console need no more. */

const REFERENCE = /\$\{([^{}]*)\}/g
/** The references in a value, each as its parts: `["input", "due", "date"]`. */
export function referencesIn(value: unknown): string[][] {
  if (typeof value === 'string') return [...value.matchAll(REFERENCE)].map((match) => match[1]!.split('.'))
  if (Array.isArray(value)) return value.flatMap(referencesIn)
  return typeof value === 'object' && value !== null ? Object.entries(value).flatMap(([name, item]) => [...referencesIn(name), ...referencesIn(item)]) : []
}

/** Letters, digits and hyphens: so nobody can lead an address to another host. */
export const USUAL_SETTING = '^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$'
