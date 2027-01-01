/**
 * One text for one content, and its digest. An approval is bound to it, so the same content has the same digest in Studio, in the
 * Runtime and in the command line, and in the browser, in Node.js and in Bun.
 */
import type { EntryKind } from '../kinds.ts'
import type { EntryContent } from './entry.ts'

/**
 * Fields that the program writes about a content. They are not a part of what somebody approves. `version`: which version of the library a table is (FLW-4).
 * `company_map`: from when on the same text counted in the company map (CMP-5).
 */
const NOT_CONTENT = new Set(['state', 'approved', 'version', 'company_map'])

/**
 * JSON with sorted keys and without spaces (as in RFC 8785, for the values of a package: texts, whole numbers, true, false, null, lists and
 * groups). A field that is `undefined` is not there. Everything else is refused, because it would come back as something different.
 */
export function canonicalText(value: unknown): string {
  if (value === null || typeof value === 'boolean') return String(value)
  if (typeof value === 'string' && value.isWellFormed()) return JSON.stringify(value)
  if (typeof value === 'number' && Number.isSafeInteger(value)) return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(canonicalText).join(',')}]`
  if (typeof value === 'object' && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)) {
    // Written without lists in between, because a map with 20,000 entries comes here for each of its fields
    let text = ''
    for (const key of Object.keys(value).sort()) {
      const item = (value as Record<string, unknown>)[key]
      if (item !== undefined) text += `${text === '' ? '' : ','}${canonicalText(key)}:${canonicalText(item)}`
    }
    return `{${text}}`
  }
  throw new TypeError(`This value cannot stand in an entry: ${typeof value === 'number' ? `the number ${value}` : typeof value === 'string' ? 'a text with half of a character' : Object.prototype.toString.call(value)}.`)
}

/**
 * The content of an entry as text: without `state`, `approved`, `version` and `company_map`, and without the time at which a source was read, because reading the same
 * thing again is not a change. A variant of a table that belongs to whoever its rule belongs to says nothing about it: another owner of the rule is
 * a change of the rule alone.
 */
export function contentText(content: EntryContent): string {
  const { source } = content
  if (content.owner_of_rule === true) {
    const { owner: _owner, owner_of_rule: _of, ...own } = content
    return contentText(own)
  }
  const timeless = (one: unknown) => (typeof one === 'object' && one !== null ? { ...one, read_at: undefined } : one)
  const kept = Object.fromEntries(Object.entries(content).filter(([field]) => !NOT_CONTENT.has(field)))
  return canonicalText({ ...kept, ...(source === undefined ? {} : { source: Array.isArray(source) ? source.map(timeless) : timeless(source) }) })
}

/** The same, or null for a content with a value that no entry can have, such as a number with a point: a person can type that into a file. */
export function contentTextOrNull(content: EntryContent): string | null {
  try {
    return contentText(content)
  } catch {
    return null
  }
}

/** `sha256:` and 64 digits over the kind and the content of an entry. */
export async function entryDigest(entry: { kind: EntryKind; content: EntryContent }): Promise<string> {
  return await textDigest(`nexgile.agents/v1 ${entry.kind}\n${contentText(entry.content)}`)
}

/** The digest of a text, for the words of a source. */
export async function textDigest(text: string): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return `sha256:${[...new Uint8Array(hash)].map((byte) => byte.toString(16).padStart(2, '0')).join('')}`
}
