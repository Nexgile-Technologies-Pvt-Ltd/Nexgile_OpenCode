/**
 * Events that a system of the catalogue sends by itself. Its sender proves with a signature that it knows the secret, or with a token who it is, or
 * it brings the secret itself, and only then somebody uses what stands in the event. One address belongs to one connection. A system that knows one address for its whole program sends there what
 * happens in the accounts of the others too, so every connection of the same system is asked whether the event is its own.
 */
import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import { accountIn, entryInEvent, eventsIn, isAboutTelling, isMeant, saidUnder, secretsIn, signedBytes, startIn, timeFrom, valueAt } from '@nexgile/agent-connectors/calls'
import { parseJson } from '@nexgile/agent-spec/json-text'
import type { AppEvent, AppSenderToken, AppSignature, Place, StartDescription } from '@nexgile/agent-connectors/schema'
import { APPS } from '@nexgile/agent-connectors/all'
import type { AppEntry, EventFound, Json, JsonObject, NotProvenEvent, SentEvent, WaitingStart } from '../../contracts/index.ts'
import { bearerIn, type KeysDeps, KeysNotRead, readToken, SigningKeys } from '../../chat/signing-keys.ts'
import { type SecretsToTry, SecretUnreadable } from '../../secrets/index.ts'
import { choiceProblem, entryFor, isWanted } from './happened.ts'
import { type Apps, openApp, type OpenApp, placed } from './settings.ts'

/** An older event may be a copy that somebody sends again. */
const MOST_AGE_MS = 5 * 60_000
/** Whoever sees one event can try secrets at home. The secret of a program comes from its vendor, and is as long as it is. */
export const LEAST_OWN_BYTES = 24
/** Stands behind our address when the Runtime itself tells it to a system, with some signs that say which secret goes with it. */
export const MARK_OF_SECRET = 'mark'

/** What the operators read when nothing of what was tried has shown who sent an event: the first of these that was found. */
const MOST_TELLING: readonly NotProvenEvent[] = ['old_time', 'wrong_signature', 'wrong_secret', 'wrong_token', 'short_secret', 'no_secret', 'no_sender', 'no_events']

export interface AppEventsDeps extends KeysDeps {
  apps?: Apps
  /** The ready connections of an area: their settings, and the name of the secret with which each signs in. */
  connectionsIn(areaId: string): Promise<ReadonlyArray<{ name: string; settings: JsonObject; secret: string | null }>>
  /** With the one before, while that one goes on: the program that sends the events may still sign with it. */
  secretOf(areaId: string, name: string): Promise<SecretsToTry>
  /** The secrets that are only for events: one, or two while it is changed. `kept`: the names of those that this Runtime keeps for the area, so that one that nobody has given yet is none. */
  eventSecretsOf(areaId: string, connection: string, kept?: ReadonlySet<string>): ReadonlyArray<() => Promise<readonly string[]>>
  /** Whose account a connection has, as the system calls it. Null: nobody can say it now. */
  accountOf(areaId: string, connection: string): Promise<{ id: string; name: string } | null>
}

interface Known {
  name: string
  open: OpenApp
  secret: string | null
}
/** How the sender of an event shows who it is. */
type Shown = { signature: AppSignature } | { token: AppSenderToken } | { inEvent: Pick<AppEvent, 'secret_in' | 'list' | 'inside'> }

/** One event that a start waits for. */
interface Told {
  one: WaitingStart
  start: StartDescription
  event: Json
}

export class AppEvents {
  /** By the address of the keys. */
  private readonly keys = new Map<string, SigningKeys>()

  constructor(private readonly deps: AppEventsDeps) {}

  /** Whether an event of this connection could be proven. Null: its system sends none, or none that this area allows. `kept`: the names of the secrets that this Runtime keeps for the area. */
  hasSecret(areaId: string, { name, settings, secret }: { name: string; settings: JsonObject; secret: string | null }, kept: ReadonlySet<string>): boolean | null {
    const open = openApp(settings, this.deps.apps ?? APPS)
    const all = open ? waysOf(open) : []
    if (!open || all.length === 0) return null
    return all.every((one) => ('token' in one ? Object.hasOwn(open.fields, one.token.email) : this.placesOf(areaId, { name, open, secret }, 'signature' in one ? one.signature : { secret: 'own' }, kept).length > 0))
  }

  /**
   * What a system wants to hear before it sends events to the address of a connection: its own words back. Null: this one asks no such thing, or nobody
   * has given the secret of its events, so none would be taken. Rejects with `SecretUnreadable` as `read` does.
   */
  async answerTo(areaId: string, connection: string, query: Readonly<Record<string, string | undefined>>): Promise<string | null> {
    const found = (await this.deps.connectionsIn(areaId)).find(({ name }) => name === connection)
    const open = found && openApp(found.settings, this.deps.apps ?? APPS)
    const asked = open ? eventsOf(open).flatMap(({ question }) => (question === undefined ? [] : (query[question] ?? []))).find((one) => one !== '') : undefined
    if (!open || asked === undefined) return null
    for (const { read } of this.placesOf(areaId, { ...found, open }, { secret: 'own' })) if ((await read()).length > 0) return asked
    return null
  }

  /** Rejects with `SecretUnreadable` when the key service is away: the sender comes again later. */
  async read(areaId: string, connection: string, sent: SentEvent, waiting: readonly WaitingStart[]): Promise<EventFound> {
    try {
      return await this.found(areaId, connection, sent, waiting)
    } catch (error) {
      if (error instanceof KeysNotRead) return { kind: 'wait' }
      throw error
    }
  }

  private async found(areaId: string, connection: string, sent: SentEvent, waiting: readonly WaitingStart[]): Promise<EventFound> {
    const { deps } = this
    const all = (await deps.connectionsIn(areaId)).flatMap(({ name, settings, secret }): Known[] => {
      const open = openApp(settings, deps.apps ?? APPS)
      return open ? [{ name, open, secret }] : []
    })
    const addressed = all.find(({ name }) => name === connection)
    if (!addressed) return { kind: 'not_proven', reason: null }
    const proof = await this.proofOf(areaId, addressed, sent)
    if (proof !== null) return { kind: 'not_proven', reason: proof }
    let body: Json
    try {
      body = parseJson(new TextDecoder('utf-8', { fatal: true }).decode(sent.body))
    } catch {
      return { kind: 'not_json' }
    }
    const found: Extract<EventFound, { kind: 'proven' }>['found'] = []
    for (const known of all) {
      const { name, open } = known
      if (open.app.id !== addressed.open.app.id) continue
      const mine = waiting.flatMap((one): Told[] => {
        const start = one.connection === name && one.app === open.app.id && (open.allowed.starts?.has(one.start) ?? true) ? startIn(open.app, one, open.fields) : null
        const { event: about } = start ?? {}
        if (!start || !about || choiceProblem(open, one) !== null) return []
        return eventsIn(about, body).filter((event) => isMeant(about, event) || isAboutTelling(about, event)).map((event) => ({ one, start, event }))
      })
      if (mine.length === 0) continue
      // whoever knows the secret of one connection has shown nothing about another one that has another secret
      if (known !== addressed && (await this.proofOf(areaId, known, sent)) !== null) continue
      let account: ReturnType<AppEventsDeps['accountOf']> | null = null
      const accountOf = () => (account ??= deps.accountOf(areaId, name))
      for (const { one, start, event } of mine) {
        const isOwn = await isAbout(open, start, one.chosen, event, { isAddressed: known === addressed, accountOf })
        if (isOwn === 'wait') return { kind: 'wait' }
        if (!isOwn) continue
        const said = entryInEvent(start, event)
        const entry = said && entryFor(open.app, one.start, start, said, open.app.name)
        if (entry !== null) {
          if (isWanted(open, { start, name: one.start, chosen: one.chosen }, entry.output)) found.push({ trigger: one.trigger, entry })
          continue
        }
        // that something is new is said once, however many events say it
        let news = found.find((other) => other.trigger === one.trigger && other.entry === null)
        if (!news) found.push((news = { trigger: one.trigger, entry }))
        if (isAboutTelling(start.event!, event)) news.renew = true
      }
    }
    return { kind: 'proven', found }
  }

  /** One that is only for events comes first: a person's key says nothing about the program that sends them. */
  private placesOf(areaId: string, { name, open, secret }: Known, signature: Pick<AppSignature, 'secret'>, kept?: ReadonlySet<string>): Array<{ read: () => Promise<string[]>; isOwn: boolean }> {
    const own = this.deps.eventSecretsOf(areaId, name, kept).map((read) => ({ read: async () => [...(await read())], isOwn: true }))
    if (own.length > 0 || signature.secret === 'own' || secret === null) return own
    const { sign_in: signIn } = open
    const isOfProgram = typeof signIn === 'object' && ('oauth' in signIn || 'area' in signIn || 'person' in signIn)
    const read = async () => {
      const { value, old } = await this.deps.secretOf(areaId, secret)
      return [value, ...(old ? [old.value] : [])]
    }
    return isOfProgram ? [{ read, isOwn: false }] : []
  }

  /** Null: the sender has shown who it is, and just now. */
  private async proofOf(areaId: string, known: Known, sent: SentEvent): Promise<NotProvenEvent | null> {
    const ways = waysOf(known.open)
    if (ways.length === 0) return 'no_events'
    const wrong = new Set<NotProvenEvent>()
    const away: unknown[] = []
    for (const one of ways) {
      const found = 'token' in one ? await this.tokenProblem(one.token, known.open, sent)
        : 'signature' in one ? await this.secretProblem(areaId, known, one.signature, 'wrong_signature', (key) => held(one.signature, key, sent, this.deps.now()), away)
        : await this.secretProblem(areaId, known, { secret: 'own' }, 'wrong_secret', (key) => (isBroughtBy(sent.body, one.inEvent, key) ? null : 'wrong_secret'), away)
      if (found === null) return null
      wrong.add(found)
    }
    if (away.length > 0) throw away[0]
    return MOST_TELLING.find((reason) => wrong.has(reason))!
  }

  /** `problemOf`: what is wrong with the event when this is the secret. Null: nothing. `unread`: what the operators read when nobody can read the secret. */
  private async secretProblem(areaId: string, known: Known, signature: Pick<AppSignature, 'secret'>, unread: NotProvenEvent, problemOf: (key: Uint8Array) => NotProvenEvent | null, away: unknown[]): Promise<NotProvenEvent | null> {
    const wrong = new Set<NotProvenEvent>(['no_secret'])
    for (const { read, isOwn } of this.placesOf(areaId, known, signature)) {
      let secrets: string[]
      try {
        secrets = await read()
      } catch (error) {
        if (!(error instanceof SecretUnreadable)) throw error
        // that a secret cannot be read, the operators know from whoever reads it
        if (error.code === 'away') away.push(error)
        wrong.add(unread)
        continue
      }
      for (const secret of secrets) {
        const key = Buffer.from(secret, 'utf8')
        const problem = isOwn && key.byteLength < LEAST_OWN_BYTES ? 'short_secret' : problemOf(key)
        if (problem === null) return null
        wrong.add(problem)
      }
    }
    return MOST_TELLING.find((reason) => wrong.has(reason))!
  }

  /** The token names who sends the event, for whom it is made and until when it holds. */
  private async tokenProblem({ issuer, keys: published, email }: AppSenderToken, { fields, made_up }: OpenApp, { headerOf, address: ours }: SentEvent): Promise<NotProvenEvent | null> {
    if (!Object.hasOwn(fields, email)) return 'no_sender'
    const token = bearerIn(headerOf('authorization'))
    if (token === null) return 'wrong_token'
    const from = { issuer: placed(issuer, made_up), keys: placed(published, made_up) }
    const keys = this.keys.get(from.keys) ?? new SigningKeys(from, this.deps)
    this.keys.set(from.keys, keys)
    const read = await readToken(token, keys, this.deps.now(), ours)
    if (read === 'old') return 'old_time'
    const said = read?.said
    return said && said.email_verified === true && typeof said.email === 'string' && isSameName(said.email, fields[email]!) ? null : 'wrong_token'
  }
}

/** The events that this area allows to start something, in every version that a package can know. */
function eventsOf({ app, allowed }: OpenApp): AppEvent[] {
  const starts = Object.entries(app.starts ?? {}).filter(([id]) => allowed.starts?.has(id) ?? true)
  return starts.flatMap(([id, start]) => [start, ...(app.older_starts?.[id] ?? [])]).flatMap(({ event }) => event ?? [])
}
/** Every way in which they show who sent them. */
function waysOf(open: OpenApp): Shown[] {
  const all = eventsOf(open).map(({ signature, token, secret_in, list, inside }): Shown => (signature ? { signature } : token ? { token } : { inEvent: { secret_in, list, inside } }))
  return [...new Map(all.map((one) => [JSON.stringify(one), one])).values()]
}

const isSameName = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase()

/** Whether an event is about the account with which this start works. A system that does not say whose it is means the connection with this address. */
async function isAbout({ app, way, acts_for }: OpenApp, { event: about }: StartDescription, chosen: JsonObject, event: Json, { isAddressed, accountOf }: { isAddressed: boolean; accountOf(): ReturnType<AppEventsDeps['accountOf']> }): Promise<boolean | 'wait'> {
  const said = accountIn(about!, event)
  if (said === undefined) return isAddressed
  if (said === null) return false
  if (way === 'service_account') {
    const person = chosen[app.sign_in.service_account!.person]
    return isSameName(said, typeof person === 'string' && person !== '' ? person : acts_for![0]!)
  }
  const own = await accountOf()
  return own === null ? 'wait' : about!.account_by === 'name' ? isSameName(said, own.name) : said === own.id
}

/** Whether each event in this body brings the secret. A body without one shows nothing. */
function isBroughtBy(body: Uint8Array, about: Pick<AppEvent, 'secret_in' | 'list' | 'inside'>, key: Uint8Array): boolean {
  let read: Json
  try {
    read = parseJson(new TextDecoder('utf-8', { fatal: true }).decode(body))
  } catch {
    return false
  }
  const digest = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest()
  const wanted = digest(key)
  return secretsIn(about, read)?.every((one) => timingSafeEqual(digest(one), wanted)) ?? false
}

function held(signature: AppSignature, key: Uint8Array, { headerOf, body, address }: SentEvent, now: Date): 'wrong_signature' | 'old_time' | null {
  const { header, part, form, before = '', time } = signature
  const given = headerOf(header)
  const bytes = signedBytes(signature, headerOf, body, address)
  if (given === null || bytes === null) return 'wrong_signature'
  const wanted = createHmac('sha256', key).update(bytes).digest()
  // a system that changes its secret signs with both for some days
  const all = (part === undefined ? [given] : saidUnder(given, part)).filter((one) => one.startsWith(before)).map((one) => Buffer.from(one.slice(before.length), form))
  if (!all.some((said) => said.byteLength === wanted.byteLength && timingSafeEqual(said, wanted))) return 'wrong_signature'
  if (time === undefined) return null
  const at = timeSaid(typeof time === 'string' ? headerOf(time) : 'part' in time ? (saidUnder(given, time.part)[0] ?? null) : inBody(body, time.at))
  return at !== null && Math.abs(now.getTime() - at) <= MOST_AGE_MS ? null : 'old_time'
}

/** What stands at a place of a body that is signed. */
function inBody(body: Uint8Array, place: Place): string | null {
  try {
    const value = valueAt(parseJson(new TextDecoder('utf-8', { fatal: true }).decode(body)), place)
    return typeof value === 'string' || typeof value === 'number' ? String(value) : null
  } catch {
    return null
  }
}

/** The time of a signature, in thousandths of a second. Systems write it as seconds, as thousandths, or as we do. */
function timeSaid(text: string | null): number | null {
  if (text === null || text.trim() === '') return null
  const at = timeFrom(/^\d+(?:\.\d+)?$/.test(text) ? Number(text) : text)
  const ms = typeof at === 'string' && /^\d{4}-\d\d-\d\dT/.test(at) ? Date.parse(at) : NaN
  return Number.isNaN(ms) ? null : ms
}
