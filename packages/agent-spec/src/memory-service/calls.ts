/**
 * The open description of a memory service, for a company that has a memory which nobody here knows (REM-2, #2166): seven calls over HTTP with JSON.
 * `docs/agents/own-memory-service.md` says the same for whoever writes one. Version 1. A later version can add fields, so both sides pass over those
 * that they do not know.
 *
 *   write   POST   /areas/{area}/entries           { key, owner, memory, agent, text, at, until }   → { id }. With a key that is there: the same entry
 *   find    POST   /areas/{area}/find              { question, most, owner?, memory? }              → { entries: [{ id, likeness? }] }
 *   read    GET    /areas/{area}/entries/{id}                                                       → { id, key, text }, or 404
 *   change  PUT    /areas/{area}/entries/{id}      { text, until }                                  → anything, or 404
 *   delete  DELETE /areas/{area}/entries/{id}                                                       → anything, or 404
 *   list    GET    /areas/{area}/entries           ?owner &memory &after                            → { entries: [{ id, key, text }], next }
 *   forget  DELETE /areas/{area}/owners/{owner}                                                     → anything, or 404
 *
 * Each request has `Authorization: Bearer <key>`, and gets 401 with another one. No sentence of this file quotes an answer: it can hold a text.
 */
import { isGroup } from '../company-checks/words.ts'

export const MEMORY_CALLS = ['write', 'find', 'read', 'change', 'delete', 'list', 'forget'] as const
export type MemoryCall = (typeof MEMORY_CALLS)[number]
/** The Runtime does something else instead of these, and says so before anybody connects a service that does not have them. */
export const CALLS_TO_DO_WITHOUT = ['find', 'list', 'forget'] as const satisfies readonly MemoryCall[]
export type CallToDoWithout = (typeof CALLS_TO_DO_WITHOUT)[number]

/** An entry, as the Runtime gives it. */
export interface NewMemory {
  /** Names it in the Runtime. */
  key: string
  /** Of whom it is: letters and digits that say nothing about them. */
  owner: string
  /** Which memory of which agent. */
  memory: string
  /** For people who look at the service: the package and the agent that wrote it. */
  agent: string
  text: string
  at: string
  /** From then on nobody reads it any more, and the Runtime deletes it. */
  until: string
}
/** An entry, as the service shows it. */
export interface KeptMemory {
  id: string
  /** Null: the Runtime has not written it. */
  key: string | null
  text: string
}

export interface MemoryRequest {
  call: MemoryCall
  method: 'GET' | 'POST' | 'PUT' | 'DELETE'
  /** Below the address of the service. */
  path: string
  body: Record<string, unknown> | null
  /** What of it stands in the path, once more in words: for whoever carries the call another way than over HTTP. */
  of: Within & { area: string; id?: string; after?: string | null }
}
interface Within {
  owner?: string
  memory?: string
}

const inArea = (area: string, rest: string): string => `/areas/${encodeURIComponent(area)}${rest}`
const entryAt = (area: string, id: string): string => inArea(area, `/entries/${encodeURIComponent(id)}`)

export const memoryCalls = {
  write: (area: string, { key, owner, memory, agent, text, at, until }: NewMemory): MemoryRequest => ({ call: 'write', method: 'POST', path: inArea(area, '/entries'), body: { key, owner, memory, agent, text, at, until }, of: { area, owner, memory } }),
  /** Without an owner: in the whole area. */
  find: (area: string, question: string, most: number, { owner, memory }: Within = {}): MemoryRequest => ({ call: 'find', method: 'POST', path: inArea(area, '/find'), body: { question, most, ...(owner !== undefined && { owner }), ...(memory !== undefined && { memory }) }, of: { area, owner, memory } }),
  read: (area: string, id: string): MemoryRequest => ({ call: 'read', method: 'GET', path: entryAt(area, id), body: null, of: { area, id } }),
  change: (area: string, id: string, { text, until }: Pick<NewMemory, 'text' | 'until'>): MemoryRequest => ({ call: 'change', method: 'PUT', path: entryAt(area, id), body: { text, until }, of: { area, id } }),
  delete: (area: string, id: string): MemoryRequest => ({ call: 'delete', method: 'DELETE', path: entryAt(area, id), body: null, of: { area, id } }),
  /** `after`: what the page before has said with `next`. */
  list(area: string, { owner, memory }: Within = {}, after: string | null = null): MemoryRequest {
    const asked = new URLSearchParams({ ...(owner !== undefined && { owner }), ...(memory !== undefined && { memory }), ...(after !== null && { after }) }).toString()
    return { call: 'list', method: 'GET', path: inArea(area, `/entries${asked && `?${asked}`}`), body: null, of: { area, owner, memory, after } }
  },
  forget: (area: string, owner: string): MemoryRequest => ({ call: 'forget', method: 'DELETE', path: inArea(area, `/owners/${encodeURIComponent(owner)}`), body: null, of: { area, owner } }),
} as const satisfies Record<MemoryCall, unknown>

/** The service says that it does not have this call. An answer to `read`, `change` and `delete` with 404 is about the entry. */
export const isLeftOut = (call: MemoryCall, status: number): boolean => status === 501 || (CALLS_TO_DO_WITHOUT.some((one) => one === call) && (status === 404 || status === 405))

type Read<T> = { ok: true; value: T } | { ok: false; problem: string }
const wrong = (problem: string): { ok: false; problem: string } => ({ ok: false, problem })
const MOST_ID = 500

/** A text, or a number. */
const idIn = (value: unknown): string | null => (typeof value === 'number' && Number.isFinite(value) ? String(value) : typeof value === 'string' && value !== '' && value.length <= MOST_ID ? value : null)
const placeIn = (at: number | null): string => (at === null ? '' : ` of the entry at place ${at + 1}`)
const noId = (at: number | null): string => `"id"${placeIn(at)} is missing, or neither a number nor a text of at most ${MOST_ID} characters.`

/** Out of the answer to `write`. */
export function readMemoryId(json: unknown): Read<string> {
  const id = isGroup(json) ? idIn(json.id) : null
  return id === null ? wrong(isGroup(json) ? noId(null) : NO_OBJECT) : { ok: true, value: id }
}
const NO_OBJECT = 'The answer is no JSON object with fields.'

function entryIn(json: unknown, at: number | null): Read<KeptMemory> {
  if (!isGroup(json)) return wrong(at === null ? NO_OBJECT : `The entry at place ${at + 1} is no object with fields.`)
  const id = idIn(json.id)
  if (id === null) return wrong(noId(at))
  if (typeof json.text !== 'string') return wrong(`"text"${placeIn(at)} is missing, or no text.`)
  if (json.key !== undefined && json.key !== null && typeof json.key !== 'string') return wrong(`"key"${placeIn(at)} is no text.`)
  return { ok: true, value: { id, key: json.key ?? null, text: json.text } }
}
/** The answer to `read`. */
export const readMemoryEntry = (json: unknown): Read<KeptMemory> => entryIn(json, null)

/** The answer to `list`. */
export function readMemoryPage(json: unknown): Read<{ entries: KeptMemory[]; next: string | null }> {
  if (!isGroup(json)) return wrong(NO_OBJECT)
  if (!Array.isArray(json.entries)) return wrong('"entries" is missing, or no list.')
  const entries: KeptMemory[] = []
  for (const [at, one] of json.entries.entries()) {
    const read = entryIn(one, at)
    if (!read.ok) return read
    entries.push(read.value)
  }
  const { next = null } = json
  if (next !== null && typeof next !== 'string' && typeof next !== 'number') return wrong('"next" is neither a text nor a number. After the last page it is null.')
  return { ok: true, value: { entries, next: next === null || next === '' ? null : String(next) } }
}

/** The answer to `find`: the best one first, whatever order it came in. One without `likeness` stands behind the one before it. */
export function readFoundMemory(json: unknown): Read<Array<{ id: string; likeness: number }>> {
  if (!isGroup(json)) return wrong(NO_OBJECT)
  if (!Array.isArray(json.entries)) return wrong('"entries" is missing, or no list.')
  const found: Array<{ id: string; likeness: number }> = []
  const all = json.entries.length
  for (const [at, one] of json.entries.entries()) {
    const id = isGroup(one) ? idIn(one.id) : null
    if (id === null) return wrong(noId(at))
    const { likeness = null } = one as Record<string, unknown>
    if (likeness !== null && !(typeof likeness === 'number' && Number.isFinite(likeness))) return wrong(`"likeness"${placeIn(at)} is no number.`)
    found.push({ id, likeness: likeness === null ? 1 - at / (2 * all) : Math.min(1, Math.max(0, likeness)) })
  }
  return { ok: true, value: found.toSorted((one, other) => other.likeness - one.likeness) }
}
