/**
 * The settings of an organisation in a file (CLI-10, docs/cloud/settings-api.md): read them, look at what the file would change, write them. The file of one
 * organisation also sets up another one: it has names in place of ids (`@groups.platform`), which are looked up again where it is written.
 *
 *   export NEXGILE_URL=https://<host> NEXGILE_ORG=<id of the organisation> NEXGILE_TOKEN=<an API token with scopes of the settings>
 *   bun scripts/settings-file.ts read > acme.json
 *   bun scripts/settings-file.ts check acme.json
 *   bun scripts/settings-file.ts write acme.json
 *
 * `--only groups,budgets`: only these kinds. `--whole groups`: of these kinds what the file leaves out is deleted. `--managed`: the pages say that the
 * settings are kept in code. `--invite`: a person of the file who is no member yet is invited. `--secrets`: what is never read back is written again too.
 *
 * It uses nothing but `fetch`, so that it is also an example of how a program uses these routes. It ends with 1 when something was left.
 */
import { readFile } from 'node:fs/promises'
import { setTimeout as sleep } from 'node:timers/promises'

type Json = Record<string, unknown>
interface Kind {
  kind: string
  title: string
  one: boolean
  named: boolean
  may: string[]
  why: string | null
  key: string | null
  fixed: string[]
  writeOnly: string[]
  refs: Record<string, string>
  isOn: boolean
}
interface Item {
  kind: string
  id: string
  value: Json
  about: Json
  etag: string
  managedByCode: object | null
}
export interface Entry {
  kind: string
  /** Its name in the file: `@name` in another one stands for its id. */
  as?: string
  /** What names it where its value does not say it, such as the address of a member. */
  is?: string
  /** Left out: nothing of it is written, others only point at it. */
  value?: Json
  /** Fields that are never read back; whoever makes it anew adds them to `value`. */
  add?: string[]
}
export interface SettingsFile {
  settings: Entry[]
  /** What could not be read, with the reason. */
  left?: { kind: string; why: string }[]
}
export interface Line {
  kind: string
  name: string
  what: 'create' | 'change' | 'delete' | 'invite' | 'nothing'
  /** `field: old → new`, and nothing of a value that is never read back. */
  changes: string[]
  /** Fields that are never read back, which were not written again: nobody can tell whether they are the same (`--secrets`). */
  notAgain?: string[]
  /** Why it was left. */
  problem?: string
}
export interface Options {
  only?: readonly string[]
  whole?: readonly string[]
  managed?: boolean
  invite?: boolean
  secrets?: boolean
  /** Where `env:NAME` is looked up. */
  env?: Record<string, string | undefined>
}
export interface Answer {
  status: number
  body: any
  retryAfter?: number
}
export type Send = (method: string, path: string, body?: object, headers?: Record<string, string>) => Promise<Answer>

const CHECK_AT_ONCE = 500
/** The same request again makes nothing twice, so an answer that was lost, or a platform that is away for a moment, only costs time. */
const TRIES = 6

export function sender({ url, org, token, wait = sleep }: { url: string; org: string; token: string; wait?: (ms: number) => Promise<unknown> }, call: typeof fetch = fetch): Send {
  return async (method, path, body, headers = {}) => {
    for (let tries = 1; ; tries++) {
      let answer: Answer
      try {
        const got = await call(`${url.replace(/\/+$/, '')}/api/v1/orgs/${org}/config${path}`, {
          method,
          headers: { authorization: `Bearer ${token}`, ...(body && { 'content-type': 'application/json' }), ...headers },
          ...(body && { body: JSON.stringify(body) }),
          redirect: 'error',
          signal: AbortSignal.timeout(110_000),
        })
        const text = await got.text()
        answer = { status: got.status, body: text === '' ? null : JSON.parse(text), retryAfter: Number(got.headers.get('retry-after')) || undefined }
      } catch (error) {
        if (tries >= TRIES) throw new Error(`${method} ${path}: no answer from ${url} (${error instanceof Error ? error.message : String(error)})`)
        await wait(1000 * 2 ** (tries - 1))
        continue
      }
      if ((answer.status !== 429 && answer.status < 500) || tries >= TRIES) return answer
      await wait(answer.retryAfter ? answer.retryAfter * 1000 : 1000 * 2 ** (tries - 1))
    }
  }
}

const saysWhy = ({ status, body }: Answer): string => {
  const { code, message, details } = body?.error ?? {}
  const fields = Array.isArray(details) ? details.map((d: any) => `${String(d.path).replace(/^body\.(value\.)?/, '')} ${d.message}`).join('; ') : ''
  return `${message ?? 'no reason given'}${fields && ` (${fields})`} [${status} ${code ?? ''}]`
}
const good = (answer: Answer, what: string): any => {
  if (answer.status >= 300) throw new Error(`${what}: ${saysWhy(answer)}`)
  return answer.body
}

/** The same text for the same value, whatever the order of its fields. */
const sameText = (value: unknown): string =>
  JSON.stringify(value ?? null, (_key, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v))
const isSame = (a: unknown, b: unknown) => sameText(a) === sameText(b)

const catalogue = async (send: Send): Promise<Kind[]> => good(await send('GET', ''), 'The kinds of settings').kinds
async function itemsOf(send: Send, kind: string): Promise<{ items: Item[]; why?: string }> {
  const items: Item[] = []
  for (let cursor: string | null = ''; cursor !== null; ) {
    const answer: Answer = await send('GET', `/${kind}${cursor && `?cursor=${encodeURIComponent(cursor)}`}`)
    if (answer.status >= 400 && answer.status < 500) return { items: [], why: saysWhy(answer) }
    const page = good(answer, kind)
    items.push(...page.items)
    cursor = page.nextCursor
  }
  return { items }
}

/** What names it: a field of its value, or of what is said about it (`about.email`). */
const nameOf = ({ key }: Kind, { value, about, is }: { value?: Json; about?: Json; is?: string }): string | null => {
  const name = !key ? null : key.startsWith('about.') ? (is ?? about?.[key.slice(6)]) : (value?.[key] ?? is)
  return typeof name === 'string' ? name : null
}
/** The kind that a field of a value points at: some have it in another field (`holder: 'group'` for `holderId`). */
const KIND_WORDS: Record<string, string> = { person: 'members', group: 'groups', repository: 'repositories' }
const refKind = (kind: Kind, field: string, value: Json): string | undefined => {
  const to = kind.refs[field]!
  return Object.hasOwn(value, to) ? KIND_WORDS[String(value[to])] : to
}
/** Every id at `path` of a value, through `to`: of `triggers[].people` in each entry of the list. A list at its end is a list of ids. */
function mapAt(value: unknown, path: string, to: (id: string) => string): unknown {
  if (path === '') return Array.isArray(value) ? value.map((v) => mapAt(v, '', to)) : typeof value === 'string' ? to(value) : value
  const [, name = '', isList, rest = ''] = /^([^.[]+)(\[\])?\.?(.*)$/.exec(path) ?? []
  if (!value || typeof value !== 'object' || !Object.hasOwn(value, name)) return value
  const at = (value as Json)[name]
  return { ...value, [name]: isList && Array.isArray(at) ? at.map((v) => mapAt(v, rest, to)) : mapAt(at, rest, to) }
}
/** Every id that points at another setting, through `to`. */
function mapRefs(kind: Kind, value: Json, to: (id: string, kind: string) => string): Json {
  return Object.keys(kind.refs).reduce((out, path) => {
    const at = refKind(kind, path, value)
    return at ? (mapAt(out, path, (id) => to(id, at)) as Json) : out
  }, value)
}
/** The names of the file that a value points at. */
function pointsAt(kind: Kind, value: Json): string[] {
  const names: string[] = []
  mapRefs(kind, value, (id) => (id.startsWith('@') && names.push(id.slice(1)), id))
  return names
}

export async function readSettings(send: Send, { only }: Options = {}): Promise<SettingsFile> {
  const kinds = await catalogue(send)
  const names = new Map<string, string>()
  const taken = new Set<string>()
  const left: NonNullable<SettingsFile['left']> = []
  const found: { kind: Kind; item: Item; isAsked: boolean }[] = []
  for (const kind of kinds) {
    const { items, why } = await itemsOf(send, kind.kind)
    const isAsked = !only || only.includes(kind.kind)
    if (why && isAsked) left.push({ kind: kind.kind, why })
    for (const item of items) {
      const name = nameOf(kind, item)
      const plain = `${kind.kind}.${(name ?? String(names.size + 1)).normalize('NFKD').replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60)}`
      let as = plain
      for (let n = 2; taken.has(as); n++) as = `${plain}.${n}`
      taken.add(as)
      names.set(`${kind.kind}/${item.id}`, as)
      found.push({ kind, item, isAsked })
    }
  }
  const entries = found.map(({ kind, item, isAsked }): Entry & { isAsked: boolean } => ({
    isAsked,
    kind: kind.kind,
    ...(!kind.one && { as: names.get(`${kind.kind}/${item.id}`)! }),
    ...(kind.named ? { is: item.id } : (!isAsked || kind.key?.startsWith('about.')) && { is: nameOf(kind, item) ?? '' }),
    // what is not there any more keeps its id
    ...(isAsked && { value: mapRefs(kind, item.value, (id, at) => (names.has(`${at}/${id}`) ? `@${names.get(`${at}/${id}`)}` : id)) }),
    ...(isAsked && kind.may.includes('create') && kind.writeOnly.length > 0 && { add: kind.writeOnly }),
  }))
  // of the kinds that nobody asked for only the names of what the others point at
  const pointed = new Set(entries.flatMap((e) => (e.value ? pointsAt(kinds.find((k) => k.kind === e.kind)!, e.value) : [])))
  const settings = entries.filter((e) => e.isAsked || pointed.has(e.as!)).map(({ isAsked: _, ...entry }) => entry)
  return { settings, ...(left.length > 0 && { left }) }
}

/** `env:NAME` in what is never read back stands for a value of the environment, so that no file holds a key. */
function fromEnv(value: unknown, env: Record<string, string | undefined>): unknown {
  if (typeof value === 'string' && value.startsWith('env:')) {
    const name = value.slice(4)
    if (!env[name]) throw new Left(`${name} is not set in the environment`)
    return env[name]
  }
  if (Array.isArray(value)) return value.map((v) => fromEnv(v, env))
  return value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, fromEnv(v, env)])) : value
}

class Left extends Error {}

/** What the organisation has, and which of it the file means. */
class Target {
  private readonly kinds = new Map<string, Kind>()
  private readonly items = new Map<string, Promise<{ items: Item[]; why?: string }>>()
  /** The id behind each name of the file, as far as it is there. */
  readonly names = new Map<string, string>()
  /** The same for each entry, also for one without a name. */
  readonly ids = new Map<Entry, string>()
  constructor(private readonly send: Send, readonly order: readonly Kind[]) {
    for (const kind of order) this.kinds.set(kind.kind, kind)
  }
  kind(name: string): Kind {
    const kind = this.kinds.get(name)
    if (!kind) throw new Left('is no kind of setting that this platform knows')
    return kind
  }
  all(kind: string) {
    if (!this.items.has(kind)) this.items.set(kind, itemsOf(this.send, kind))
    return this.items.get(kind)!
  }
  forget(kind: string): void {
    this.items.delete(kind)
  }
  is(entry: Entry, id: string): void {
    this.ids.set(entry, id)
    if (entry.as) this.names.set(entry.as, id)
  }
  /** `@name` for the id it has here. */
  resolved(kind: Kind, value: Json): Json {
    return mapRefs(kind, value, (id) => {
      if (!id.startsWith('@')) return id
      const there = this.names.get(id.slice(1))
      if (!there) throw new Left(`points at ${id}, which is not there`)
      return there
    })
  }
  /** The setting that an entry of the file is about: by what names it, or else by everything that never changes about it. */
  async find(kind: Kind, entry: Entry): Promise<Item | null> {
    const { items, why } = await this.all(kind.kind)
    if (why) throw new Left(why)
    if (kind.one) return items[0] ?? null
    if (kind.named) return items.find((i) => i.id === entry.is) ?? null
    if (kind.key) {
      const name = nameOf(kind, entry)?.toLowerCase()
      const named = name === undefined ? undefined : items.find((i) => nameOf(kind, i)?.toLowerCase() === name)
      // what the platform names itself, such as a key by its fingerprint, has another name when it is made anew: then it is the one with the same value
      const isNamedAnew = kind.key.startsWith('about.') && kind.may.includes('create')
      return named ?? (isNamedAnew ? items.find((i) => isSame(i.value, entry.value)) : null) ?? null
    }
    const value = this.resolved(kind, entry.value ?? {})
    return items.find((i) => kind.fixed.filter((f) => !kind.writeOnly.includes(f)).every((f) => isSame(i.value[f], value[f]))) ?? null
  }
}
const labelOf = (kind: Kind | undefined, entry: Entry) => (kind && nameOf(kind, entry)) ?? entry.is ?? entry.as ?? ''
/** What changes about a field, for a person: with the names of the file in place of ids, and nothing of what is never read back. */
function sentence(target: Target, writeOnly: readonly string[], field: string, from: unknown, to: unknown): string {
  const names = new Map([...target.names].map(([name, id]) => [id, `@${name}`]))
  const short = (value: unknown) => {
    const text = (typeof value === 'string' ? value : sameText(value)).replace(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, (id) => names.get(id) ?? id)
    return text.length > 100 ? `${text.slice(0, 97)}…` : text
  }
  return writeOnly.includes(field) ? `${field}: written` : from === undefined ? `${field}: ${short(to)}` : `${field}: ${short(from)} → ${short(to)}`
}

/** The entries of the file in the order in which they are written, so that what one points at is there before it: first by kind, and in a kind by what they point at. */
function inOrder(target: Target, file: SettingsFile, only: Options['only']): Entry[] {
  const at = new Map(target.order.map((k, i) => [k.kind, i]))
  const byName = new Map(file.settings.map((e) => [e.as, e]))
  const out = new Set<Entry>()
  const add = (entry: Entry, on: readonly Entry[]) => {
    const kind = target.order.find((k) => k.kind === entry.kind)
    for (const name of kind && entry.value ? pointsAt(kind, entry.value) : []) {
      const other = byName.get(name)
      if (other?.kind === entry.kind && !out.has(other) && !on.includes(other)) add(other, [...on, entry])
    }
    out.add(entry)
  }
  for (const entry of [...file.settings].sort((a, b) => (at.get(a.kind) ?? 0) - (at.get(b.kind) ?? 0))) if (!out.has(entry)) add(entry, [])
  return [...out].filter((e) => !only || only.includes(e.kind))
}
/** Finds what is there of the file, for the others to point at. */
async function nameThe(target: Target, file: SettingsFile): Promise<void> {
  for (const entry of inOrder(target, file, undefined)) {
    try {
      const kind = target.kind(entry.kind)
      const there = await target.find(kind, entry)
      if (there) target.is(entry, there.id)
    } catch (error) {
      if (!(error instanceof Left)) throw error
    }
  }
}

/** What writing the file would change. Nothing changes: the platform tries it and takes it back. */
export async function checkSettings(send: Send, file: SettingsFile, options: Options = {}): Promise<Line[]> {
  const target = new Target(send, await catalogue(send))
  await nameThe(target, file)
  const lines: Line[] = []
  const asked: { line: Line; entry: Entry; question: Json; needs: string[] }[] = []
  for (const entry of inOrder(target, file, options.only)) {
    if (!entry.value) continue
    const line: Line = { kind: entry.kind, name: labelOf(undefined, entry), what: 'nothing', changes: [] }
    lines.push(line)
    try {
      const kind = target.kind(entry.kind)
      line.name = labelOf(kind, entry)
      const id = target.ids.get(entry)
      const value = valueFor(kind, entry, !id, options)
      if (id) line.notAgain = notAgain(kind, entry, options)
      if (!id && !kind.may.includes('create')) {
        if (canInvite(entry, options)) line.what = 'invite'
        else throw new Left(notHere(kind))
        continue
      }
      asked.push({ line, entry, needs: pointsAt(kind, value).filter((n) => !target.names.has(n)), question: { kind: entry.kind, ...(id ? { id } : {}), ...(entry.as && { as: entry.as }), value: mapRefs(kind, value, (v) => (v.startsWith('@') ? (target.names.get(v.slice(1)) ?? v) : v)) } })
    } catch (error) {
      if (!(error instanceof Left)) throw error
      line.problem = error.message
    }
  }
  const byName = new Map(asked.map((a) => [a.question.as, a]))
  /** What is not there yet and is pointed at goes into the same question. */
  const withNeeds = (one: (typeof asked)[number], into: Set<(typeof asked)[number]>) => {
    for (const name of one.needs) if (byName.has(name)) withNeeds(byName.get(name)!, into)
    into.add(one)
  }
  const whole = (options.whole ?? []).filter((k) => !options.only || options.only.includes(k))
  const done = new Set<Line>()
  for (let from = 0; from < asked.length || (from === 0 && whole.length > 0); ) {
    const question = new Set<(typeof asked)[number]>()
    while (from < asked.length) {
      const more = new Set(question)
      withNeeds(asked[from]!, more)
      if (more.size > CHECK_AT_ONCE) break
      for (const one of more) question.add(one)
      from++
    }
    if (question.size === 0 && asked.length > 0) throw new Error(`${asked[from]!.line.name} points at more than ${CHECK_AT_ONCE} settings that are not there yet`)
    const { settings } = good(await send('POST', '/check', { settings: [...question].map((q) => q.question) }), 'The check')
    for (const [i, { line, entry, question: q }] of [...question].entries()) {
      if (done.has(line)) continue
      done.add(line)
      const { what, differences, problem } = settings[i]
      line.what = what
      line.changes = differences.map((d: any) => sentence(target, d.isSecret ? [d.field] : [], d.field, what === 'create' ? undefined : d.from, d.to))
      if (problem) line.problem = saysWhy({ status: 0, body: { error: problem } }).replace(' [0 ', ' [') + (what === 'create' ? toAdd(target.kind(line.kind), entry) : '')
      else if (q.id === undefined && what !== 'create') line.name ||= String(settings[i].id)
    }
    if (asked.length === 0) break
  }
  return [...lines, ...(await gone(target, whole, lines)).map((g) => g.line)]
}

const cannot = (kind: Kind, what: string) => `${what}${kind.why ? `: ${kind.why}` : ''}`
const notHere = (kind: Kind) => cannot(kind, 'is not there, and a token cannot make it')
/** What nobody can read back is not in a file that was read. */
const toAdd = (kind: Kind, entry: Entry) => {
  const missing = kind.writeOnly.filter((field) => !Object.hasOwn(entry.value ?? {}, field))
  return missing.length > 0 ? ` Never read back, and not in the file: ${missing.join(', ')}.` : ''
}
const canInvite = (entry: Entry, { invite }: Options) => entry.kind === 'members' && invite === true && entry.value?.role !== 'owner'

/** What is sent of an entry: a field that is never read back only with something new, or when it was asked for, because nobody can tell whether it is the same. */
function valueFor(kind: Kind, entry: Entry, isNew: boolean, { secrets, env = process.env }: Options): Json {
  return Object.fromEntries(Object.entries(entry.value ?? {}).flatMap(([field, v]) => (!kind.writeOnly.includes(field) ? [[field, v]] : isNew || secrets ? [[field, fromEnv(v, env)]] : [])))
}
const notAgain = (kind: Kind, entry: Entry, { secrets }: Options) => (secrets ? [] : kind.writeOnly.filter((field) => Object.hasOwn(entry.value ?? {}, field)))
/**
 * Of the kinds that the file holds whole: what it leaves out, and first what points at something else. While an entry of such a kind was left, nothing of
 * that kind goes: what looks left out could be the one that was meant.
 */
async function gone(target: Target, whole: readonly string[], lines: readonly Line[]): Promise<{ kind: Kind; item: Item; line: Line }[]> {
  const kept = new Set([...target.ids].map(([entry, id]) => `${entry.kind}/${id}`))
  const out: { kind: Kind; item: Item; line: Line }[] = []
  for (const kind of [...target.order].reverse()) {
    if (!whole.includes(kind.kind) || !kind.may.includes('delete')) continue
    const isUnsure = lines.some((l) => l.kind === kind.kind && l.problem)
    for (const item of (await target.all(kind.kind)).items) {
      if (kept.has(`${kind.kind}/${item.id}`)) continue
      out.push({ kind, item, line: { kind: kind.kind, name: nameOf(kind, item) ?? item.id, what: 'delete', changes: [], ...(isUnsure && { problem: 'stays, because another one of its kind was left' }) } })
    }
  }
  return out
}

/** Writes the file. What the platform refuses is left, with its reason, and the rest goes on. */
export async function writeSettings(send: Send, file: SettingsFile, options: Options = {}, said: (line: Line) => void = () => {}): Promise<Line[]> {
  const target = new Target(send, await catalogue(send))
  if (options.only) await nameThe(target, file)
  const isWritten = (entry: Entry): entry is Entry & { value: Json } => entry.value !== undefined
  const lines: Line[] = []
  const mark = options.managed ? { managedByCode: true } : {}
  const step = async (line: Line, work: () => Promise<void>) => {
    try {
      await work()
    } catch (error) {
      if (!(error instanceof Left)) throw error
      line.problem = error.message
    }
    lines.push(line)
    said(line)
  }
  for (const entry of inOrder(target, file, options.only)) {
    if (!isWritten(entry)) {
      await nameThe(target, { settings: [entry] })
      continue
    }
    const line: Line = { kind: entry.kind, name: labelOf(undefined, entry), what: 'nothing', changes: [] }
    await step(line, async () => {
      const kind = target.kind(entry.kind)
      line.name = labelOf(kind, entry)
      let was = await target.find(kind, entry)
      if (was) target.is(entry, was.id)
      const wanted = target.resolved(kind, entry.value)
      if (!was) {
        if (canInvite(entry, options)) return invite(send, entry, line)
        if (!kind.may.includes('create')) throw new Left(notHere(kind))
        line.what = 'create'
        const value = valueFor(kind, { ...entry, value: wanted }, true, options)
        const made = await send('POST', `/${kind.kind}`, { value, ...mark })
        const there = made.body?.error?.details
        if (made.status === 409 && there?.reason === 'exists' && there.kind === kind.kind) {
          // it came since, or the answer to the same request was lost
          target.forget(kind.kind)
          was = (await target.all(kind.kind)).items.find((i) => i.id === there.id) ?? null
        }
        if (!was) {
          if (made.status !== 201) throw new Left(saysWhy(made) + toAdd(kind, entry))
          target.forget(kind.kind)
          target.is(entry, made.body.id)
          line.changes = Object.keys(value).map((f) => sentence(target, kind.writeOnly, f, undefined, value[f]))
          return
        }
      }
      target.is(entry, was.id)
      line.notAgain = notAgain(kind, entry, options)
      await change(kind, was, valueFor(kind, { ...entry, value: wanted }, false, options), line)
    })
  }
  async function change(kind: Kind, was: Item, wanted: Json, line: Line): Promise<void> {
    line.what = 'nothing'
    for (let tries = 1; ; tries++) {
      const value = Object.fromEntries(Object.entries(wanted).filter(([f, v]) => kind.writeOnly.includes(f) || !isSame(v, was.value[f])))
      const isMarked = !options.managed || was.managedByCode !== null
      if (Object.keys(value).length === 0 && isMarked) return
      if (!kind.may.includes('change') && Object.keys(value).length > 0) {
        line.what = 'change'
        throw new Left(cannot(kind, 'cannot be changed by a token'))
      }
      if (!kind.may.includes('change')) return
      const answer = await send('PATCH', `/${kind.kind}/${was.id}`, { value, ...mark }, { 'if-match': was.etag })
      if (answer.status === 412 && tries < 3) {
        // somebody changed it since it was read: their other fields stay
        was = good(await send('GET', `/${kind.kind}/${was.id}`), `${kind.kind} ${line.name}`)
        continue
      }
      const other = Object.keys(value).filter((f) => kind.writeOnly.includes(f) || answer.status >= 300 || !isSame(answer.body.value[f], was.value[f]))
      if (other.length > 0) line.what = 'change'
      line.changes = other.map((f) => sentence(target, kind.writeOnly, f, was.value[f] ?? null, answer.status >= 300 ? value[f] : answer.body.value[f]))
      if (answer.status >= 300) throw new Left(saysWhy(answer))
      target.forget(kind.kind)
      return
    }
  }
  const whole = (options.whole ?? []).filter((k) => !options.only || options.only.includes(k))
  for (const { kind, item, line } of await gone(target, whole, lines)) {
    await step(line, async () => {
      if (line.problem) return
      const answer = await send('DELETE', `/${kind.kind}/${item.id}`, undefined, { 'if-match': item.etag })
      if (answer.status >= 300 && answer.status !== 404) throw new Left(saysWhy(answer))
    })
  }
  return lines
}

async function invite(send: Send, entry: Entry, line: Line): Promise<void> {
  line.what = 'invite'
  const answer = await send('POST', '/invitations', { value: { email: entry.is, role: entry.value?.role } })
  const isInvited = answer.status === 409 && answer.body?.error?.details?.reason === 'exists'
  if (answer.status !== 201 && !isInvited) throw new Left(saysWhy(answer))
  throw new Left(isInvited ? 'was invited and did not come yet. Write the file again afterwards.' : 'is invited now. Write the file again when they came.')
}

const SIGNS = { create: '+', change: '~', delete: '-', invite: '@', nothing: '=' } as const
const LISTS = ['only', 'whole'] as const
const WORDS = ['managed', 'invite', 'secrets'] as const

export async function main(args: readonly string[], env: Record<string, string | undefined> = process.env, call: typeof fetch = fetch): Promise<number> {
  const [command, ...rest] = args
  const options: Options = { env }
  let path: string | undefined
  for (let i = 0; i < rest.length; i++) {
    const name = rest[i]!.replace(/^--/, '')
    if (!rest[i]!.startsWith('--') && path === undefined) path = rest[i]
    else if (LISTS.includes(name as never)) options[name as (typeof LISTS)[number]] = (rest[++i] ?? '').split(',').filter(Boolean)
    else if (WORDS.includes(name as never)) options[name as (typeof WORDS)[number]] = true
    else throw new Error(`${rest[i]} is not known here`)
  }
  const { NEXGILE_URL: url, NEXGILE_ORG: org, NEXGILE_TOKEN: token } = env
  if (!url || !org || !token) throw new Error('NEXGILE_URL, NEXGILE_ORG and NEXGILE_TOKEN say where, for which organisation and with which API token')
  const send = sender({ url, org, token }, call)
  if (command === 'read') {
    const file = await readSettings(send, options)
    console.log(JSON.stringify(file, null, 2))
    console.error(`${file.settings.length} settings${file.left ? `, and ${file.left.length} kinds could not be read: ${file.left.map((l) => l.kind).join(', ')}` : ''}`)
    return 0
  }
  if ((command !== 'check' && command !== 'write') || !path) throw new Error('read, check <file> or write <file>')
  const file: SettingsFile = JSON.parse(await readFile(path, 'utf8'))
  const says = (line: Line) => {
    if (line.what !== 'nothing' || line.problem) console.log(`${SIGNS[line.what]} ${line.kind} ${line.name}${line.changes.map((c) => `\n    ${c}`).join('')}${line.problem ? `\n    left: ${line.problem}` : ''}`)
  }
  const lines = command === 'check' ? await checkSettings(send, file, options) : await writeSettings(send, file, options, says)
  if (command === 'check') lines.forEach(says)
  const left = lines.filter((l) => l.problem).length
  const count = (what: Line['what']) => lines.filter((l) => l.what === what && !l.problem).length
  console.log(`${count('create')} new, ${count('change')} changed, ${count('delete')} deleted, ${count('nothing')} as they are${left ? `, ${left} left` : ''}${command === 'check' ? '. Nothing was changed.' : ''}`)
  const again = lines.filter((l) => l.notAgain?.length).length
  if (again > 0) console.log(`Of ${again} settings the key or value stays as it is, because it is never read back. --secrets writes it again.`)
  return left > 0 ? 1 : 0
}

if (import.meta.main) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (error: Error) => {
      console.error(error.message)
      process.exit(2)
    },
  )
}
