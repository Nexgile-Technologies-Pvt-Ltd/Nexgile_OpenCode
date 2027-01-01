/**
 * What a message to a task's address says (AUT-1): read from its bytes, with keys hidden, and as the fields that a run gets.
 *
 * - JSON, the fields of a form, or text, in the character set that it names (UTF-8 without one, UTF-16 by its first bytes). A form whose
 *   only field is `payload` holds the JSON of a tool that sends it so, and what `curl -d '{…}'` calls a form is the JSON that it is.
 * - A number with more digits than a program can keep stays as it was written: the id 9007199254740993 is no other one.
 * - Keys are hidden before anything is stored or handed on (`hidden`): by their form, and everything under a name such as `token`.
 *   Names of servers and addresses of people stay: a task that looks into an alarm needs them, and only the people of the workspace see it.
 * - A field is named by its way: `alert.labels.severity`, `items.0.name`. The text of a message is the field `text`.
 */
import { TASK_START_LIMITS, type TaskMessageIdPlace } from '@nexgile/platform-client'
import { maskSecretLines } from '@nexgile/shared/artifacts/secret-check'
import { TASK_START_FIELD_MAX, TASK_START_FIELD_NAME_MAX, TASK_START_FIELDS_MAX, TASK_START_FIELDS_TOTAL_MAX, type TaskStartField } from '@nexgile/shared/threads/task-starts'
import { SECRET_HIDDEN, SECRET_KEY } from '../../feedback/alarms/hide.ts'
import { mediaType } from '../../http/middleware/content-type.ts'

/** `mark` (AUT-3): which event of GitHub it is, so that a task that also sees it by itself runs for it once. */
export type Content = { kind: 'json' | 'form'; value: unknown; mark?: string } | { kind: 'text'; value: string } | { kind: 'empty'; value: null }
/** Why a message was not taken: the status and the sentence for whoever sent it. */
export type Unread = { ok: false; code: 'bad_request' | 'unsupported_media_type' | 'message_refused'; problem: string }
export type Read = { ok: true; content: Content } | Unread

const no = (code: Unread['code'], problem: string): Unread => ({ ok: false, code, problem })
const TAKES = 'JSON (application/json), the fields of a form (application/x-www-form-urlencoded or multipart/form-data) and text (text/plain)'

export function readContent(header: string | null, bytes: Uint8Array): Read {
  if (bytes.byteLength === 0) return { ok: true, content: { kind: 'empty', value: null } }
  const type = mediaType(header)
  if (type === 'multipart/form-data') return no('bad_request', 'The form could not be read.')
  const isJson = /^(?:application|text)\/(?:[\w.+-]+\+)?json$/.test(type)
  const isForm = type === 'application/x-www-form-urlencoded'
  const isText = type.startsWith('text/') || /^application\/(?:[\w.+-]+\+)?(?:xml|yaml|x-yaml|x-ndjson)$/.test(type)
  if (type && !isJson && !isForm && !isText) return no('unsupported_media_type', `An address takes ${TAKES}, not ${type.slice(0, 100)}.`)
  const text = textOf(bytes, /;\s*charset\s*=\s*"?([^\s;"]+)/i.exec(header ?? '')?.[1])
  if (text === null) return no('bad_request', 'The message is not text in the character set that it names (without one: UTF-8).')
  if (text.trim() === '') return { ok: true, content: { kind: 'empty', value: null } }
  if (isJson) return jsonOf(text)
  const looksLikeJson = /^\s*[[{]/.test(text)
  if (looksLikeJson) {
    // a text that only looks like it is the text that it is
    const json = jsonOf(text)
    if (json.ok || json.code === 'message_refused') return json
  }
  return isForm ? formOf([...new URLSearchParams(text)]) : { ok: true, content: { kind: 'text', value: text } }
}

/** A form with files: of a file its name and size are kept, never what is in it. */
export async function readForm(header: string, bytes: Uint8Array): Promise<Read> {
  let entries: Array<[string, string | { name?: string; size: number }]>
  try {
    const form = await new Response(bytes as Uint8Array<ArrayBuffer>, { headers: { 'content-type': header } }).formData()
    entries = [...form.entries()]
  } catch {
    return no('bad_request', 'The form could not be read.')
  }
  return formOf(entries.map(([name, value]) => [name, typeof value === 'string' ? value : `${value.name ?? ''} (a file with ${value.size} bytes; it is not kept)`]))
}

function formOf(entries: ReadonlyArray<[string, string]>): Read {
  if (entries.length === 1 && entries[0]![0] === 'payload' && /^\s*[[{]/.test(entries[0]![1])) {
    const json = jsonOf(entries[0]![1])
    if (json.ok || json.code === 'message_refused') return json
  }
  const fields = new Map<string, string | string[]>()
  for (const [name, value] of entries) {
    const there = fields.get(name)
    // the same list: a form can say one name a hundred thousand times
    if (Array.isArray(there)) there.push(value)
    else fields.set(name, there === undefined ? value : [there, value])
  }
  return { ok: true, content: { kind: 'form', value: Object.fromEntries(fields) } }
}

function textOf(bytes: Uint8Array, named: string | undefined): string | null {
  const [a, b] = bytes
  // JSON of two bytes for a letter begins with a letter that has none in one of them
  const set = a === 0xff && b === 0xfe ? 'utf-16le' : a === 0xfe && b === 0xff ? 'utf-16be' : named && !/^utf-?16$/i.test(named) ? named : a !== 0 && b === 0 ? 'utf-16le' : a === 0 && b !== 0 ? 'utf-16be' : named ? 'utf-16le' : 'utf-8'
  try {
    return new TextDecoder(set as Bun.Encoding, { fatal: true }).decode(bytes)
  } catch {
    return null
  }
}

/** JSON with its levels counted before it is read, and with the numbers that a program cannot keep as they were written. */
function jsonOf(text: string): Read {
  let deep = 0
  let out = ''
  let from = 0
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    if (c === 0x22) {
      for (i++; i < text.length && text.charCodeAt(i) !== 0x22; i++) if (text.charCodeAt(i) === 0x5c) i++
    } else if (c === 0x7b || c === 0x5b) {
      if (++deep > TASK_START_LIMITS.levels) return no('message_refused', `The JSON is more than ${TASK_START_LIMITS.levels} levels deep.`)
    } else if (c === 0x7d || c === 0x5d) deep--
    else if (c === 0x2d || (c >= 0x30 && c <= 0x39)) {
      const start = i
      while (i + 1 < text.length && /[-+.\deE]/.test(text[i + 1]!)) i++
      const number = text.slice(start, i + 1)
      if (number.length > 15 && /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][-+]?\d+)?$/.test(number) && String(Number(number)) !== number) {
        out += `${text.slice(from, start)}"${number}"`
        from = i + 1
      }
    }
  }
  try {
    return { ok: true, content: { kind: 'json', value: JSON.parse(out + text.slice(from)) } }
  } catch {
    return no('bad_request', 'The message is not valid JSON.')
  }
}

// ---- keys ----

/** The shortest text that can hold a key and say so (`pwd: abc`). */
const LEAST = 8
const hideText = (text: string): string => (text.length < LEAST ? text : maskSecretLines(text, undefined, { named: true }).text)

function hideValue(value: unknown): unknown {
  if (typeof value === 'string') return hideText(value)
  if (Array.isArray(value)) return value.map(hideValue)
  if (value === null || typeof value !== 'object') return value
  const out: Array<[string, unknown]> = []
  for (const [name, inside] of Object.entries(value)) {
    const shown = hideText(name)
    if (inside !== null && inside !== '' && typeof inside !== 'boolean' && SECRET_KEY.test(name)) out.push([shown, SECRET_HIDDEN])
    else if (typeof inside === 'string') {
      // the pair in one line too: `passphrase: …` is a key by its name only
      const pair = `${name}: ${inside}`
      out.push([shown, !inside.includes('\n') && hideText(pair) !== pair && hideText(inside) === inside ? SECRET_HIDDEN : hideText(inside)])
    } else out.push([shown, hideValue(inside)])
  }
  return Object.fromEntries(out)
}

/** The message with its keys hidden. */
export function hidden(content: Content): Content {
  if (content.kind === 'empty') return content
  if (content.kind === 'text') return { kind: 'text', value: hideText(content.value) }
  return { kind: content.kind, value: hideValue(content.value) }
}

// ---- fields ----

const isPlain = (value: unknown): boolean => value === null || typeof value !== 'object'
const plain = (value: unknown): string => (typeof value === 'string' ? value : String(value))
const shown = (value: unknown): string => (isPlain(value) ? plain(value) : Array.isArray(value) && value.every(isPlain) ? value.map(plain).join(', ') : JSON.stringify(value))

/** Every field with its way, the smallest parts only; at most `most`. */
export function fieldsOf(content: Content, most: number): { fields: Array<{ name: string; value: string }>; left: number } {
  const fields: Array<{ name: string; value: string }> = []
  let left = 0
  const add = (name: string, value: string) => void (fields.length < most && name.length <= TASK_START_FIELD_NAME_MAX ? fields.push({ name, value }) : left++)
  const walk = (value: unknown, way: string): void => {
    if (isPlain(value) || (Array.isArray(value) && value.every(isPlain))) return void (way && add(way, shown(value)))
    const entries = Object.entries(value as object)
    if (entries.length === 0 && way) return add(way, shown(value))
    for (const [name, inside] of entries) walk(inside, way ? `${way}.${name}` : name)
  }
  if (content.kind === 'text') add('text', content.value)
  else if (content.kind !== 'empty') {
    // a JSON that is one value, or a list of them, has no names
    if (isPlain(content.value) || (Array.isArray(content.value) && content.value.every(isPlain))) add('text', shown(content.value))
    else walk(content.value, '')
  }
  return { fields, left }
}

/** What stands at a way; undefined: nothing. A name can have a dot in it: the longest one that is there counts. */
export function valueAt(content: Content, name: string): string | undefined {
  if (content.kind === 'empty') return undefined
  if (content.kind === 'text') return name === 'text' ? content.value : undefined
  const at = (value: unknown, parts: readonly string[]): { value: unknown } | null => {
    if (parts.length === 0) return { value }
    if (value === null || typeof value !== 'object') return null
    for (let n = parts.length; n > 0; n--) {
      const key = parts.slice(0, n).join('.')
      if (!Object.hasOwn(value, key)) continue
      const found = at((value as Record<string, unknown>)[key], parts.slice(n))
      if (found) return found
    }
    return null
  }
  const found = at(content.value, name.split('.'))
  if (found) return shown(found.value)
  return name === 'text' && (isPlain(content.value) || (Array.isArray(content.value) && content.value.every(isPlain))) ? shown(content.value) : undefined
}

export interface RunFields {
  fields: TaskStartField[]
  /** Fields that were asked for and are not there. */
  missing: string[]
  left: number
}

/**
 * What a run gets of a message: the fields that the task's instructions ask for, and then the ones that a person picked (`picked`), or
 * without a choice all of them, as far as they fit.
 */
export function runFields(content: Content, uses: readonly string[], picked: readonly string[] | null): RunFields {
  const out: RunFields = { fields: [], missing: [], left: 0 }
  const there = new Set<string>()
  let room = TASK_START_FIELDS_TOTAL_MAX
  const add = (name: string, value: string): void => {
    if (there.has(name)) return
    there.add(name)
    const most = Math.min(TASK_START_FIELD_MAX, room)
    if (out.fields.length >= TASK_START_FIELDS_MAX || (most < 50 && value.length > most)) return void out.left++
    const kept = cutTo(value, most)
    room -= kept.length
    out.fields.push({ name, value: kept, ...(kept.length < value.length ? { cut: value.length - kept.length } : {}) })
  }
  for (const name of new Set([...uses, ...(picked ?? [])])) {
    const value = valueAt(content, name)
    if (value === undefined) out.missing.push(name)
    else add(name, value)
  }
  if (picked === null) {
    const all = fieldsOf(content, 5_000)
    // what a wider field of the instructions holds already does not come twice
    for (const { name, value } of all.fields) if (!uses.some((wide) => name.startsWith(`${wide}.`) && there.has(wide))) add(name, value)
    out.left += all.left
  }
  return out
}

/** At most `max` characters, never half of one. */
export function cutTo(text: string, max: number): string {
  if (text.length <= max) return text
  const cut = text.slice(0, max)
  return /[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut
}

const TITLES = ['title', 'subject', 'summary', 'name', 'message', 'text']
export const TITLE_MAX = 120

/** The first words of a message, for the list and for the name of its run. */
export function titleOf(content: Content): string | null {
  const all = fieldsOf(content, 2_000).fields
  let best: { value: string; rank: number } | null = null
  for (const { name, value } of all) {
    const way = name.split('.')
    const at = TITLES.indexOf(way.at(-1)!.toLowerCase())
    if (at < 0 || way.length > 4 || value.trim() === '' || value === 'null') continue
    const rank = way.length * TITLES.length + at
    if (!best || rank < best.rank) best = { value, rank }
  }
  const line = (best?.value.toWellFormed() ?? '').split('\n').map((l) => l.replace(/[\s\p{Cc}]+/gu, ' ').trim()).find(Boolean)
  if (!line) return null
  return line.length > TITLE_MAX ? `${cutTo(line, TITLE_MAX - 1).trimEnd()}…` : line
}

// ---- its id ----

/**
 * Where the usual tools name a message, so that one that they send again is the same (docs/cloud/start-a-task.md names their documents,
 * read on 30 December 2026). `when`: only of the tool that sends this header too, because others mean something else with the name:
 * `X-Webhook-Id` is often the id of the setting, the same in every message. For the same reason these are not here: GitLab's
 * `X-Gitlab-Event-UUID` (messages that follow from each other share it) and `X-Request-Id`, which a proxy on the way writes.
 */
export const ID_PLACES: ReadonlyArray<{ header?: string; field?: string; when?: string }> = [
  { header: 'idempotency-key' },
  { header: 'webhook-id' },
  { header: 'svix-id' },
  { header: 'x-github-delivery' },
  { header: 'x-gitea-delivery' },
  { header: 'x-forgejo-delivery' },
  { header: 'x-request-uuid' },
  { header: 'x-atlassian-webhook-identifier' },
  { header: 'linear-delivery' },
  { header: 'x-shopify-webhook-id' },
  { header: 'x-webhook-id', when: 'x-pagerduty-signature' },
  { field: 'id', when: 'stripe-signature' },
]

type HeadersLike = { get(name: string): string | null }
const text = (value: string | null | undefined): string | null => (value && value.trim() !== '' && value !== 'null' ? value.trim() : null)
const headerOf = (headers: HeadersLike, name: string): string | null => {
  try {
    return text(headers.get(name))
  } catch {
    return null
  }
}

/** The id of a message; null when it has none: then it is a new one each time. */
export function idOf(place: TaskMessageIdPlace | null, headers: HeadersLike, content: Content): string | null {
  if (place) return place.in === 'field' ? text(valueAt(content, place.name)) : headerOf(headers, place.name)
  for (const { header, field, when } of ID_PLACES) {
    if (when && headerOf(headers, when) === null) continue
    const value = header ? headerOf(headers, header) : text(valueAt(content, field!))
    if (value) return value
  }
  return null
}
