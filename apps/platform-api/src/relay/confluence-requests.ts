/**
 * The requests to a Confluence Data Center that go through a customer's relay to publish approved specs, and no others
 * (specs/publishing/confluence.ts asks them). As with a Jira (jira-requests.ts), the relay reads each order with this before it adds a
 * token, and platform-api reads with the same function what it is about to ask.
 *
 * - **Each request says which space it is about**, or which page, whose space the relay looks up. Only `me` is about neither, and the
 *   relay tells of it whether Confluence let the account in.
 * - **What can be done** is to make a page, change its title and text, and attach a picture. No page can be deleted, moved, or opened to
 *   others from here, and there is no search.
 *
 * The path and the body are made again from what was read, so Confluence cannot read another request in them than was read here.
 * Pure, and used in both programs. The documents that a relay reads go another way (apps/relay/src/confluence.ts).
 */
import type { GitRequestMethod } from './git-requests.ts'

export type ConfluenceAbout =
  | 'me'
  /** By its key. */
  | { space: string }
  /** By its number. */
  | { page: string }

export interface ConfluenceRequest {
  about: ConfluenceAbout
  /** The page that a new one is put under: it has to be in the same space. */
  parent: string | null
  changes: boolean
  method: GitRequestMethod
  path: string
  /** What is sent along, as JSON; null: nothing, or a picture. */
  body: string | null
  /** It sends a picture along, which `pictureOf` reads. */
  picture: boolean
}

/** What a request sends along at most: a page of five megabytes is longer as JSON. */
export const CONFLUENCE_BODY_BYTES = 16 * 1024 * 1024
export const SPACE_KEY = /^~?[\p{L}\p{N}._@:-]{1,255}$/u

const NUMBER = /^\d{1,19}$/
const TITLE = /^[^\p{Cc}]{1,255}$/u
const PICTURE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/
const PICTURE_TYPE = /^image\/[a-z0-9.+-]{1,60}$/

type Json = Record<string, unknown>
const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v)
const only = (value: Json, ...keys: string[]) => Object.keys(value).every((key) => keys.includes(key))
const isText = (v: unknown, rule: RegExp): v is string => typeof v === 'string' && rule.test(v)

function objectOf(body: Uint8Array | null): Json | null {
  if (body === null || body.byteLength > CONFLUENCE_BODY_BYTES) return null
  try {
    const value: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body))
    return isObject(value) ? value : null
  } catch {
    return null
  }
}

/** The text of a page as the storage format has it; null: it is something else. */
function storageOf(body: unknown): Json | null {
  if (!isObject(body) || !only(body, 'storage') || !isObject(body.storage) || !only(body.storage, 'value', 'representation')) return null
  const { value, representation } = body.storage
  return typeof value === 'string' && representation === 'storage' ? { storage: { value, representation } } : null
}

/** A new page, or one without a title and a text: Confluence makes none of that, and its answer tells whether the account may make pages. */
function newPageOf(body: Uint8Array | null): { space: string; parent: string | null; body: string } | null {
  const given = objectOf(body)
  if (!given || !only(given, 'type', 'title', 'space', 'ancestors', 'body') || given.type !== 'page') return null
  if (!isObject(given.space) || !only(given.space, 'key') || !isText(given.space.key, SPACE_KEY)) return null
  const space = given.space.key
  if (Object.keys(given).length === 2) return { space, parent: null, body: JSON.stringify({ type: 'page', space: { key: space } }) }
  const text = storageOf(given.body)
  if (!isText(given.title, TITLE) || !text) return null
  const { ancestors } = given
  const [above] = Array.isArray(ancestors) && ancestors.length === 1 ? (ancestors as unknown[]) : []
  const parent = isObject(above) && only(above, 'id') && isText(above.id, NUMBER) ? above.id : null
  if (ancestors !== undefined && parent === null) return null
  return { space, parent, body: JSON.stringify({ type: 'page', title: given.title, space: { key: space }, ...(parent ? { ancestors: [{ id: parent }] } : {}), body: text }) }
}

function changedPageOf(page: string, body: Uint8Array | null): string | null {
  const given = objectOf(body)
  if (!given || !only(given, 'id', 'type', 'title', 'body', 'version') || given.id !== page || given.type !== 'page') return null
  const text = storageOf(given.body)
  const { version } = given
  if (!isText(given.title, TITLE) || !text || !isObject(version) || !only(version, 'number', 'message')) return null
  if (!Number.isSafeInteger(version.number) || typeof version.message !== 'string') return null
  return JSON.stringify({ id: page, type: 'page', title: given.title, body: text, version: { number: version.number, message: version.message } })
}

/** The query with exactly these names, each once and with a good value; null: it is another one. */
function queryOf(query: string, rules: Readonly<Record<string, RegExp | string>>): string | null {
  const given = [...new URLSearchParams(query)]
  if (given.length !== Object.keys(rules).length) return null
  for (const [name, rule] of Object.entries(rules)) {
    const value = given.find(([key]) => key === name)?.[1]
    if (value === undefined || (typeof rule === 'string' ? value !== rule : !rule.test(value))) return null
  }
  return given.length === 0 ? '' : `?${new URLSearchParams(given)}`
}

function decoded(part: string): string | null {
  try {
    return decodeURIComponent(part)
  } catch {
    return null
  }
}

const CONTENT = '/rest/api/content'

/** What a request to a Confluence is, by its method, its path below the address with the query, and what it sends along; null: none that goes through a relay. */
export function readConfluenceRequest(method: string, target: string, body: Uint8Array | null): ConfluenceRequest | null {
  const at = target.indexOf('?')
  const [path, query] = at === -1 ? [target, ''] : [target.slice(0, at), target.slice(at + 1)]
  const made = (about: ConfluenceAbout, more: string | null, o: Partial<Pick<ConfluenceRequest, 'parent' | 'changes' | 'body' | 'picture'>> & { path?: string } = {}): ConfluenceRequest | null =>
    more === null ? null : { about, parent: o.parent ?? null, changes: o.changes ?? false, method: method as GitRequestMethod, path: `${o.path ?? path}${more}`, body: o.body ?? null, picture: o.picture ?? false }

  const [, page, below] = /^\/rest\/api\/content\/(\d{1,19})(\/child\/attachment)?$/.exec(path) ?? []
  if (method === 'POST' && query === '') {
    if (page) return below && body !== null && body.byteLength <= CONFLUENCE_BODY_BYTES ? made({ page }, '', { changes: true, picture: true }) : null
    const fresh = path === CONTENT ? newPageOf(body) : null
    return fresh && made({ space: fresh.space }, '', { changes: true, parent: fresh.parent, body: fresh.body })
  }
  if (method === 'PUT' && query === '' && page && !below) {
    const change = changedPageOf(page, body)
    return change === null ? null : made({ page }, '', { changes: true, body: change })
  }
  if (method !== 'GET' || body !== null || below) return null

  if (page) {
    return (
      made({ page }, queryOf(query, { expand: 'version' })) ??
      made({ page }, queryOf(query, { expand: 'version,body.storage' })) ??
      made({ page }, queryOf(query, { expand: 'version,body.storage', status: 'historical', version: /^\d{1,9}$/ }))
    )
  }
  if (path === '/rest/api/user/current') return made('me', queryOf(query, {}))
  if (path === CONTENT) {
    const space = new URLSearchParams(query).get('spaceKey')
    return space === null ? null : made({ space }, queryOf(query, { spaceKey: SPACE_KEY, title: TITLE, type: 'page', limit: '1' }))
  }
  const key = decoded(/^\/rest\/api\/space\/([^/]{1,3000})$/.exec(path)?.[1] ?? '')
  return key && SPACE_KEY.test(key) ? made({ space: key }, queryOf(query, { expand: 'homepage' }), { path: `/rest/api/space/${encodeURIComponent(key)}` }) : null
}

/** The picture of a request that attaches one, packed again; null: something else is sent along. */
export async function pictureOf(contentType: string, body: Uint8Array): Promise<{ contentType: string; body: Uint8Array<ArrayBuffer> } | null> {
  const form = await new Response(body as Uint8Array<ArrayBuffer>, { headers: { 'content-type': contentType } }).formData().catch(() => null)
  const fields = [...(form ?? [])]
  const file = fields.find(([name]) => name === 'file')?.[1]
  if (fields.length !== 2 || !(file instanceof File) || form!.get('minorEdit') !== 'true') return null
  const type = file.type.split(';', 1)[0]!.trim()
  if (!PICTURE_NAME.test(file.name) || !PICTURE_TYPE.test(type)) return null
  const again = new FormData()
  again.set('file', new Blob([await file.bytes()], { type }), file.name)
  again.set('minorEdit', 'true')
  const packed = new Response(again)
  return { contentType: packed.headers.get('content-type')!, body: new Uint8Array(await packed.arrayBuffer()) }
}
