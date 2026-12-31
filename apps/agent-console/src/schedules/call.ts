/** What a person writes for a call of a web address by the clock, and the part `call` that becomes of it in the setting of a schedule (docs/agents/schedules.md). */
import type { Answer } from '../api/client.ts'
import type { TextKey } from '../i18n/index.ts'

export type CallOf = NonNullable<Answer<'schedules.get'>['schedule']['call']>
export type CallMethod = CallOf['method']
export type Reachable = Answer<'schedules.choices'>['connections'][number]
export const METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'] as const satisfies readonly CallMethod[]
/** Whether it may change something in the other system. */
export const changes = (method: CallMethod): boolean => method !== 'GET' && method !== 'HEAD'

/** What holds when nobody says it. The Runtime has the same (`schedules/call.ts` there). */
const USUAL = { from: 200, to: 299, within: 30, failed: 3, header: 'Idempotency-Key' }
const [LEAST_STATUS, MOST_STATUS, MOST_SECONDS, MOST_FAILED] = [200, 599, 300, 100]

/** As the setting has it. */
export interface CallValue {
  connection: string
  method: CallMethod
  path: string
  headers?: Record<string, string>
  body?: string
  expects?: { from: number; to: number; contains?: string }
  within?: number
  sameTwice?: { header?: string }
  tell?: { failed?: number; slowerThan?: number }
}

export interface CallDraft {
  connection: string
  method: CallMethod
  path: string
  headers: ReadonlyArray<{ name: string; value: string }>
  body: string
  from: string
  to: string
  contains: string
  within: string
  isSameTwice: boolean
  /** The header with the key of the call. */
  header: string
  isFailed: boolean
  failed: string
  isSlower: boolean
  slower: string
}

export const emptyCall = (connection = ''): CallDraft => ({
  connection, method: 'POST', path: '', headers: [], body: '', from: String(USUAL.from), to: String(USUAL.to), contains: '', within: String(USUAL.within), isSameTwice: false, header: USUAL.header, isFailed: true, failed: String(USUAL.failed), isSlower: false, slower: '10',
})

/** What is saved, as a form. */
export function callDraftOf({ connection, method, path, headers = {}, body = '', expects, within = USUAL.within, sameTwice, tell }: CallValue): CallDraft {
  const { failed = USUAL.failed, slowerThan } = tell ?? {}
  return {
    connection, method, path, headers: Object.entries(headers).map(([name, value]) => ({ name, value })), body, from: String(expects?.from ?? USUAL.from), to: String(expects?.to ?? USUAL.to), contains: expects?.contains ?? '', within: String(within),
    isSameTwice: sameTwice !== undefined, header: sameTwice?.header ?? USUAL.header, isFailed: failed > 0, failed: String(failed > 0 ? failed : USUAL.failed), isSlower: slowerThan !== undefined, slower: String(slowerThan ?? 10),
  }
}

/** Of a program that an administrator has written into the settings file, and of one that a page has made, this is the same. */
export const callValueOf = (value: unknown, call: CallOf): CallValue => {
  const written = (value as { call?: CallValue } | null)?.call
  if (written) return written
  const { connection, method, path, expects, within, sameTwice, tell } = call
  return { connection, method, path, expects: { from: expects.from, to: expects.to, ...(expects.contains !== null && { contains: expects.contains }) }, within, ...(sameTwice && { sameTwice: {} }), tell: { failed: tell.failed, ...(tell.slowerThan !== null && { slowerThan: tell.slowerThan }) } }
}

const wholeIn = (text: string, least: number, most: number): number | null => {
  const number = /^\d{1,4}$/.test(text.trim()) ? Number(text) : NaN
  return number >= least && number <= most ? number : null
}

/** As the Runtime fills it in: whatever else stands between braces goes out as it is. */
const PLACE = /\{\{\s*([A-Za-z][\w-]{0,60})\s*\}\}/g
export const placeFor = (time: string): string => `{{${time}}}`
/** A name between double braces that is no value of the time. */
const isStrange = (text: string, times: readonly string[]): boolean => [...text.matchAll(PLACE)].some(([, name]) => !times.includes(name!))

export interface AroundCall {
  connections: readonly Reachable[]
  /** The names of the values of the time. */
  times: readonly string[]
  /** The person has a role that the area names for calls that change something. */
  mayChangeOutside: boolean
}

/** What the Runtime would keep, and what the form can say by itself. By its place: `call.connection`, `call.path`, `call.headers` … */
export function readCall(draft: CallDraft, { connections, times, mayChangeOutside }: AroundCall): { value: CallValue; problems: ReadonlyMap<string, TextKey> } {
  const problems = new Map<string, TextKey>()
  const { connection, method, headers, body, contains, isSameTwice, header, isFailed, isSlower } = draft
  const path = draft.path.trim()
  const isChange = changes(method)
  const reached = connections.find(({ name }) => name === connection)
  if (connection === '') problems.set('call.connection', 'schedules.call.connection.missing')
  else if (!reached) problems.set('call.connection', 'schedules.call.trouble.gone')
  else if (reached.trouble) problems.set('call.connection', `schedules.call.trouble.${reached.trouble}`)
  if (isChange && !mayChangeOutside) problems.set('call.method', 'schedules.call.method.mayNot')
  if (/^([a-z][a-z0-9+.-]*:|\/\/)/i.test(path)) problems.set('call.path', 'schedules.call.path.whole')
  else if (path !== '' && !path.startsWith('/')) problems.set('call.path', 'schedules.call.path.slash')
  else if (isStrange(path, times)) problems.set('call.path', 'schedules.call.strange')
  if (isChange && isStrange(body, times)) problems.set('call.body', 'schedules.call.strange')
  const written = headers.map(({ name, value }) => ({ name: name.trim(), value: value.trim() })).filter(({ name, value }) => name !== '' || value !== '')
  if (written.some(({ name }) => name === '')) problems.set('call.headers', 'schedules.call.headers.name')
  else if (new Set(written.map(({ name }) => name.toLowerCase())).size < written.length) problems.set('call.headers', 'schedules.call.headers.twice')
  else if (written.some(({ value }) => isStrange(value, times))) problems.set('call.headers', 'schedules.call.strange')
  const [from, to] = [wholeIn(draft.from, LEAST_STATUS, MOST_STATUS), wholeIn(draft.to, LEAST_STATUS, MOST_STATUS)]
  if (from === null || to === null || from > to) problems.set('call.expects', 'schedules.call.expects.wrong')
  const within = wholeIn(draft.within, 1, MOST_SECONDS)
  if (within === null) problems.set('call.within', 'schedules.call.within.wrong')
  const failed = isFailed ? wholeIn(draft.failed, 1, MOST_FAILED) : 0
  if (failed === null) problems.set('call.failed', 'schedules.call.failed.wrong')
  const slower = isSlower ? wholeIn(draft.slower, 1, MOST_SECONDS) : null
  if (isSlower && slower === null) problems.set('call.slower', 'schedules.call.within.wrong')
  else if (slower !== null && within !== null && slower >= within) problems.set('call.slower', 'schedules.call.slower.late')
  const isKey = isChange && isSameTwice
  if (isKey && header.trim() === '') problems.set('call.sameTwice', 'schedules.call.headers.name')

  const words = method === 'HEAD' ? '' : contains.trim()
  const isUsual = from === USUAL.from && to === USUAL.to && words === ''
  const value: CallValue = {
    connection, method, path,
    ...(written.length > 0 && { headers: Object.fromEntries(written.map(({ name, value }) => [name, value])) }),
    ...(isChange && body !== '' && { body }),
    ...(!isUsual && !problems.has('call.expects') && { expects: { from: from!, to: to!, ...(words !== '' && { contains: words }) } }),
    ...(within !== null && within !== USUAL.within && { within }),
    ...(isKey && { sameTwice: header.trim() === USUAL.header ? {} : { header: header.trim() } }),
    ...((failed !== null && failed !== USUAL.failed) || slower !== null ? { tell: { ...(failed !== null && failed !== USUAL.failed && { failed }), ...(slower !== null && { slowerThan: slower }) } } : {}),
  }
  return { value, problems }
}

/** What counts of it, for the question whether the form holds something else than what is saved. */
export const wholeCall = (draft: CallDraft): unknown => {
  const { method, body, isSameTwice, header, headers, isFailed, failed, isSlower, slower, path, contains, ...more } = draft
  const isKey = changes(method) && isSameTwice
  return {
    ...more, method, path: path.trim(), body: changes(method) ? body : '', key: isKey && header.trim(), headers: headers.filter(({ name, value }) => name.trim() !== '' || value.trim() !== '').map(({ name, value }) => [name.trim(), value.trim()]), failed: isFailed && failed.trim(),
    slower: isSlower && slower.trim(), contains: method === 'HEAD' ? '' : contains.trim(),
  }
}

/** Whoever has the whole address puts it into the field for the path: the connection whose address it begins with, and what comes behind. Null: there is none, or it is only a path. */
export function pathBehind(text: string, connections: readonly Reachable[]): { connection: string; path: string } | null {
  const whole = text.trim()
  const starts = connections.map(({ name, address }) => ({ name, base: address.replace(/\/+$/, '') })).filter(({ base }) => base !== '' && whole.toLowerCase().startsWith(base.toLowerCase()) && /^([/?]|$)/.test(whole.slice(base.length)))
  // of two, the one that says more of it
  const [best] = starts.toSorted((a, b) => b.base.length - a.base.length)
  if (!best) return null
  const path = whole.slice(best.base.length)
  return { connection: best.name, path: path.startsWith('?') ? `/${path}` : path }
}

/** The place in the form of a field of the call that the Runtime names: `expects.from`, `headers.X-Kind`, `tell.slowerThan`. */
export function placeOfCall([first, second]: readonly string[]): string {
  if (first === 'tell') return second === 'slowerThan' ? 'call.slower' : 'call.failed'
  return `call.${first ?? 'connection'}`
}

/** `https://stock.example.com/api` and `/export` as one, to be read. */
export const wholeAddress = (address: string, path: string): string => `${address.replace(/\/+$/, '')}${path}`
