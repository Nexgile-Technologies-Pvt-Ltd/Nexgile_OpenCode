/**
 * A Postman collection, version 2.0 or 2.1: requests that somebody kept, in folders, some with an answer. Its keys, its variables with
 * values and its programs are not read: only what is called, and with which fields.
 *
 * https://schema.getpostman.com/json/collection/v2.1.0/collection.json, read on 28 December 2026.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { PACKAGE_LIMITS } from '@nexgile/agent-spec/schema'
import { field, fieldsOf, listOf, textOf, type Fields, type Value } from './file.ts'
import { holdsSecret } from './keep-out.ts'
import { addressOf, cleanProse, headerOf, isJsonType, pairsIn, partsIn, pathOf, valueOrVariable, withoutSecrets, type ExampleBody, type ExampleRequest, type Pair, type TakenOut } from './requests.ts'

/** Folders in one another. */
const DEEPEST = 20
const MOST_REQUESTS = 5_000

/** Whether these values are a collection, and of which version. */
export function postmanVersion(root: Fields): 'v2' | 'v1' | null {
  const schema = textOf(field(field(root, 'info'), 'schema')) ?? ''
  if (/collection\/(?:json\/)?v2\b|collection\/v2\./i.test(schema) && Array.isArray(field(root, 'item'))) return 'v2'
  if (field(field(root, 'info'), '_postman_id') !== undefined && Array.isArray(field(root, 'item'))) return 'v2'
  return Array.isArray(field(root, 'requests')) && (field(root, 'order') !== undefined || field(root, 'folders') !== undefined) ? 'v1' : null
}

const wordsIn = (value: unknown): string | undefined => { const text = textOf(value) ?? textOf(field(value, 'content')); return text === null || text.trim() === '' ? undefined : cleanProse(startOf(text, 20_000), true) }
const isOn = (value: unknown): boolean => field(value, 'disabled') !== true
const plain = (value: unknown): string => (typeof value === 'string' ? value : typeof value === 'number' || typeof value === 'boolean' ? String(value) : '')

/** Headers as a list, or as the text in which older collections keep them. */
const headersIn = (value: Value | undefined): Pair[] =>
  typeof value === 'string'
    ? value.split(/\r?\n/).flatMap((line): Pair[] => { const at = line.indexOf(':'); return at > 0 && !line.startsWith('//') ? [[line.slice(0, at).trim(), line.slice(at + 1).trim()]] : [] })
    : listOf(value).filter(isOn).flatMap((one): Pair[] => { const name = textOf(field(one, 'key'))?.trim(); return name ? [[name, valueOrVariable(plain(field(one, 'value')))]] : [] })

/** The JSON of a body that a person wrote: with variables in the place of numbers, and with lines that they put aside. */
function jsonIn(text: string): Value | undefined {
  const quoted = text.replace(/("(?:[^"\\]|\\.)*")|\{\{[^{}"]*\}\}/g, (whole, string?: string) => string ?? JSON.stringify(whole))
  for (const one of [text, quoted, quoted.replace(/^\s*\/\/.*$/gm, '')]) {
    try {
      return JSON.parse(one) as Value
    } catch {
      // the next way of reading it, and the caller says when none was right
    }
  }
  return undefined
}

function bodyIn(body: Value | undefined, headers: readonly Pair[]): ExampleBody | null {
  const type = headerOf(headers, 'content-type')?.split(';')[0]!.trim().toLowerCase()
  const fields = (name: string): Pair[] => listOf(field(body, name)).filter(isOn).flatMap((one): Pair[] => { const key = textOf(field(one, 'key')); return key ? [[key, field(one, 'type') === 'file' ? null : valueOrVariable(plain(field(one, 'value')))]] : [] })
  switch (field(body, 'mode')) {
    case 'raw': {
      const text = textOf(field(body, 'raw')) ?? ''
      if (text.trim() === '') return null
      const language = textOf(field(field(field(body, 'options'), 'raw'), 'language'))
      const value = jsonIn(text)
      const jsonType = type !== undefined && isJsonType(type) ? type : 'application/json'
      if (value !== undefined && (typeof value === 'object' || language === 'json' || jsonType === type)) return { kind: 'json', type: jsonType, value }
      return { kind: 'other', type: language === 'json' || jsonType === type ? jsonType : (type ?? (language === 'xml' ? 'application/xml' : 'text/plain')) }
    }
    case 'urlencoded': { const all = fields('urlencoded'); return all.length > 0 ? { kind: 'form', fields: all } : null }
    case 'formdata': {
      const all = fields('formdata')
      const files = listOf(field(body, 'formdata')).filter(isOn).flatMap((one) => (field(one, 'type') === 'file' ? (textOf(field(one, 'key')) ?? []) : []))
      return all.length > 0 ? { kind: 'parts', fields: all, ...(files.length > 0 ? { files } : {}) } : null
    }
    case 'graphql': return { kind: 'json', type: 'application/json', value: { query: plain(field(field(body, 'graphql'), 'query')), ...(typeof field(field(body, 'graphql'), 'variables') === 'string' ? { variables: jsonIn(plain(field(field(body, 'graphql'), 'variables'))) ?? {} } : {}) } }
    case 'file': return { kind: 'other', type: type ?? 'application/octet-stream', isFile: true }
    default: return null
  }
}

/** The address with what the collection says about its variables, such as `{{baseUrl}}`. A value that looks like a key is not used. */
function filledIn(text: string, variables: ReadonlyMap<string, string>): string {
  let result = text
  for (let round = 0; round < 3; round++) result = result.replace(/^\s*((?:https?:\/\/)?)\{\{\s*(?!\s)([^{}]*[^{}\s])\s*\}\}/i, (whole, scheme: string, name: string) => { const value = variables.get(name); return value === undefined || value === '' || holdsSecret(value) ? whole : `${/^https?:\/\//i.test(value) ? '' : scheme}${value.replace(/\/+$/, '')}` })
  return result
}

function urlText(url: Value | undefined): string {
  if (typeof url === 'string') return url
  const raw = textOf(field(url, 'raw'))
  if (raw !== null && raw.trim() !== '') return raw
  const joined = (value: Value | undefined, between: string) => (typeof value === 'string' ? value : listOf(value).map((one) => plain(typeof one === 'object' ? field(one, 'value') : one)).join(between))
  const [host, port, protocol] = [joined(field(url, 'host'), '.'), plain(field(url, 'port')), plain(field(url, 'protocol'))]
  return `${protocol === '' ? '' : `${protocol.replace(/:?\/*$/, '')}://`}${host}${port === '' ? '' : `:${port}`}/${joined(field(url, 'path'), '/').replace(/^\//, '')}`
}

/** All requests of a collection, without a secret, and where one was. */
export function requestsOfPostman(root: Fields): { title: string; requests: ExampleRequest[]; taken: TakenOut[] } {
  const variables = new Map(listOf(field(root, 'variable')).filter(isOn).map((one) => [plain(field(one, 'key') ?? field(one, 'id')), plain(field(one, 'value'))]))
  const requests: ExampleRequest[] = []
  const taken: TakenOut[] = []
  const take = (more: readonly TakenOut[]) => { for (const one of more) if (!taken.some(({ where, name }) => where === one.where && name === one.name)) taken.push(one) }
  const signIn = (auth: Value | undefined) => {
    const type = textOf(field(auth, 'type'))
    if (type === null || type === 'noauth') return
    // 2.1 has a list of pairs, and 2.0 one group
    const said = (name: string) => { const all = field(auth, type); return plain(Array.isArray(all) ? field(all.find((one) => field(one, 'key') === name), 'value') : field(all, name)) }
    if (type !== 'apikey') { take([type === 'bearer' || type === 'oauth2' ? { where: 'header', name: 'Authorization' } : { where: 'account', name: type }]); return }
    const name = said('key')
    if (name !== '' && !holdsSecret(name)) take([{ where: said('in') === 'query' ? 'query' : 'header', name }])
  }
  signIn(field(root, 'auth'))
  const walk = (items: readonly Value[], folder: string | undefined, level: number): void => {
    for (const item of items) {
      if (requests.length >= MOST_REQUESTS) return
      const name = wordsIn(field(item, 'name'))
      const inside = field(item, 'item')
      if (Array.isArray(inside)) { signIn(field(item, 'auth')); if (level < DEEPEST) walk(inside, name ?? folder, level + 1); continue }
      const request = field(item, 'request')
      const one = request === undefined ? null : requestIn(request, item)
      if (!one) continue
      signIn(field(request, 'auth'))
      take(one.taken)
      requests.push({ ...one.request, ...(name === undefined ? {} : { title: startOf(name, PACKAGE_LIMITS.title) }), ...(folder === undefined ? {} : { group: folder }) })
    }
  }
  const requestIn = (request: Value, item: Value): { request: ExampleRequest; taken: TakenOut[] } | null => {
    const url = typeof request === 'string' ? request : field(request, 'url')
    const address = addressOf(filledIn(urlText(url), variables))
    if (typeof address === 'string') return null
    // what a variable for the address has behind the host belongs to the address of the service
    const own = addressOf(urlText(url))
    const base = typeof own !== 'string' && own.server.includes('{{') && address.path.endsWith(own.path) ? address.path.slice(0, address.path.length - own.path.length) : ''
    const headers = headersIn(field(request, 'header'))
    const inQuery = listOf(field(url, 'query'))
    const listed = inQuery.flatMap((one): Pair[] => { const key = textOf(field(one, 'key')); return key ? [[key, valueOrVariable(plain(field(one, 'value')))]] : [] })
    const inPath = Object.fromEntries(listOf(field(url, 'variable')).map((one) => [plain(field(one, 'key') ?? field(one, 'id')), valueOrVariable(plain(field(one, 'value')))]).filter(([key]) => key !== '' && key !== '__proto__')) as Record<string, string | null>
    const route = pathOf(partsIn(address.path.slice(base.length)), inPath)
    const about = Object.fromEntries([...inQuery, ...listOf(field(url, 'variable')), ...listOf(field(request, 'header'))].flatMap((one) => { const [key, words] = [textOf(field(one, 'key')), wordsIn(field(one, 'description'))]; return key && key !== '__proto__' && words !== undefined ? [[key, words]] : [] })) as Record<string, string>
    const answers = listOf(field(item, 'response')).flatMap((one) => { const code = field(one, 'code'); const value = typeof code === 'number' && code >= 200 && code < 300 ? jsonIn(plain(field(one, 'body'))) : undefined; return value === undefined ? [] : [value] })
    const words = wordsIn(field(request, 'description')) ?? wordsIn(field(item, 'description'))
    const cleaned = withoutSecrets({
      ...(words === undefined ? {} : { description: words }),
      method: (textOf(field(request, 'method')) ?? 'GET').toUpperCase(), server: `${address.server}${base}`, ...route,
      query: listed.length > 0 ? listed : pairsIn(address.query), headers, body: bodyIn(field(request, 'body'), headers), answers, about,
    })
    return { request: cleaned.request, taken: [...(address.hadUser ? [{ where: 'address', name: 'user' } as const] : []), ...cleaned.taken] }
  }
  walk(listOf(field(root, 'item')), undefined, 0)
  return { title: wordsIn(field(field(root, 'info'), 'name')) ?? '', requests, taken }
}
