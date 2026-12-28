/**
 * Events that a system of the catalogue sends by itself. Its sender proves with a signature that it knows the secret, and only then somebody
 * reads what stands in the event. One address belongs to one connection. A system that knows one address for its whole program sends there what
 * happens in the accounts of the others too, so every connection of the same system is asked whether the event is its own.
 */
import { createHmac, timingSafeEqual } from 'node:crypto'
import { accountIn, entryInEvent, isMeant, signedBytes, startIn, timeFrom } from '@nexgile/agent-connectors/calls'
import type { AppEvent, StartDescription } from '@nexgile/agent-connectors/schema'
import { APPS } from '@nexgile/agent-connectors/all'
import type { AppEntry, EventFound, Json, JsonObject, NotProvenEvent, SentEvent, WaitingStart } from '../../contracts/index.ts'
import { type SecretsToTry, SecretUnreadable } from '../../secrets/index.ts'
import { choiceProblem, entryFor, isWanted } from './happened.ts'
import { type Apps, openApp, type OpenApp } from './settings.ts'

/** An older event may be a copy that somebody sends again. */
const MOST_AGE_MS = 5 * 60_000
/** Whoever sees one event can try secrets at home. The secret of a program comes from its vendor, and is as long as it is. */
const LEAST_OWN_BYTES = 24

export interface AppEventsDeps {
  apps?: Apps
  /** The ready connections of an area: their settings, and the name of the secret with which each signs in. */
  connectionsIn(areaId: string): Promise<ReadonlyArray<{ name: string; settings: JsonObject; secret: string | null }>>
  /** With the one before, while that one goes on: the program that sends the events may still sign with it. */
  secretOf(areaId: string, name: string): Promise<SecretsToTry>
  /** The secrets that are only for events: one, or two while it is changed. */
  eventSecretsOf(areaId: string, connection: string): ReadonlyArray<() => Promise<readonly string[]>>
  /** Whose account a connection has, as the system calls it. Null: nobody can say it now. */
  accountIdOf(areaId: string, connection: string): Promise<string | null>
  now(): Date
}

interface Known {
  name: string
  open: OpenApp
  secret: string | null
}

export class AppEvents {
  constructor(private readonly deps: AppEventsDeps) {}

  /** Whether an event of this connection could be proven. Null: its system sends none, or none that this area allows. */
  hasSecret(areaId: string, { name, settings, secret }: { name: string; settings: JsonObject; secret: string | null }): boolean | null {
    const open = openApp(settings, this.deps.apps ?? APPS)
    const all = open ? this.signaturesOf(open) : []
    if (!open || all.length === 0) return null
    return all.every((one) => this.placesOf(areaId, { name, open, secret }, one).length > 0)
  }

  /** Rejects with `SecretUnreadable` when the key service is away: the sender comes again later. */
  async read(areaId: string, connection: string, sent: SentEvent, waiting: readonly WaitingStart[]): Promise<EventFound> {
    const { deps } = this
    const all = (await deps.connectionsIn(areaId)).flatMap(({ name, settings, secret }): Known[] => {
      const open = openApp(settings, deps.apps ?? APPS)
      return open ? [{ name, open, secret }] : []
    })
    const addressed = all.find(({ name }) => name === connection)
    if (!addressed) return { kind: 'not_proven', reason: null }
    const proof = await this.proofOf(areaId, addressed, sent)
    if (proof !== null) return { kind: 'not_proven', reason: proof }
    let event: Json
    try {
      event = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(sent.body)) as Json
    } catch {
      return { kind: 'not_json' }
    }
    const found: Array<{ trigger: string; entry: AppEntry | null }> = []
    for (const known of all) {
      const { name, open } = known
      if (open.app.id !== addressed.open.app.id) continue
      const mine = waiting.flatMap((one): Array<[WaitingStart, StartDescription]> => {
        const start = one.connection === name && one.app === open.app.id && (open.allowed.starts?.has(one.start) ?? true) ? startIn(open.app, one, open.fields) : null
        return start?.event && isMeant(start.event, event) && choiceProblem(open, one) === null ? [[one, start]] : []
      })
      if (mine.length === 0) continue
      // whoever knows the secret of one connection has shown nothing about another one that has another secret
      if (known !== addressed && (await this.proofOf(areaId, known, sent)) !== null) continue
      const accounts = new Set(mine.map(([, { event: about }]) => accountIn(about!, event)))
      const isOwn = await this.isOwn(areaId, name, accounts, known === addressed)
      if (isOwn === 'wait') return { kind: 'wait' }
      if (!isOwn) continue
      for (const [one, start] of mine) {
        const said = entryInEvent(start, event)
        const entry = said && entryFor(start, said, open.app.name)
        if (entry === null || isWanted(open, { start, name: one.start, chosen: one.chosen }, entry.output)) found.push({ trigger: one.trigger, entry })
      }
    }
    return { kind: 'proven', found }
  }

  /** `undefined` in `accounts`: this system does not say whose an event is. Then it belongs to the connection with this address. */
  private async isOwn(areaId: string, connection: string, accounts: ReadonlySet<string | null | undefined>, isAddressed: boolean): Promise<boolean | 'wait'> {
    if (accounts.has(undefined)) return isAddressed
    if (accounts.has(null)) return false
    const own = await this.deps.accountIdOf(areaId, connection)
    return own === null ? 'wait' : accounts.has(own)
  }

  private signaturesOf({ app, allowed }: OpenApp): Array<AppEvent['signature']> {
    const starts = Object.entries(app.starts ?? {}).filter(([id]) => allowed.starts?.has(id) ?? true)
    const all = starts.flatMap(([id, start]) => [start, ...(app.older_starts?.[id] ?? [])]).flatMap(({ event }) => (event ? [event.signature] : []))
    return [...new Map(all.map((one) => [JSON.stringify(one), one])).values()]
  }

  /** One that is only for events comes first: a person's key says nothing about the program that sends them. */
  private placesOf(areaId: string, { name, open, secret }: Known, signature: AppEvent['signature']): Array<{ read: () => Promise<string[]>; isOwn: boolean }> {
    const own = this.deps.eventSecretsOf(areaId, name).map((read) => ({ read: async () => [...(await read())], isOwn: true }))
    if (own.length > 0 || signature.secret === 'own' || secret === null) return own
    const { sign_in: signIn } = open
    const isOfProgram = typeof signIn === 'object' && ('oauth' in signIn || 'area' in signIn || 'person' in signIn)
    const read = async () => {
      const { value, old } = await this.deps.secretOf(areaId, secret)
      return [value, ...(old ? [old.value] : [])]
    }
    return isOfProgram ? [{ read, isOwn: false }] : []
  }

  /** Null: the sender knows the secret, and signed it just now. */
  private async proofOf(areaId: string, known: Known, sent: SentEvent): Promise<NotProvenEvent | null> {
    const signatures = this.signaturesOf(known.open)
    if (signatures.length === 0) return 'no_events'
    let reason: NotProvenEvent = 'no_secret'
    let away: unknown = null
    for (const signature of signatures) {
      for (const { read, isOwn } of this.placesOf(areaId, known, signature)) {
        let secrets: string[]
        try {
          secrets = await read()
        } catch (error) {
          if (!(error instanceof SecretUnreadable)) throw error
          // that a secret cannot be read, the operators know from whoever reads it
          if (error.code === 'away') away = error
          reason = 'wrong_signature'
          continue
        }
        for (const secret of secrets) {
          const key = Buffer.from(secret, 'utf8')
          if (isOwn && key.byteLength < LEAST_OWN_BYTES) {
            reason = 'short_secret'
            continue
          }
          const found = held(signature, key, sent, this.deps.now())
          if (found === null) return null
          if (reason !== 'old_time') reason = found
        }
      }
    }
    if (away !== null) throw away
    return reason
  }
}

function held(signature: AppEvent['signature'], key: Uint8Array, { headerOf, body }: SentEvent, now: Date): 'wrong_signature' | 'old_time' | null {
  const { header, form, before = '', time } = signature
  const given = headerOf(header)
  const bytes = signedBytes(signature, headerOf, body)
  if (given === null || bytes === null || !given.startsWith(before)) return 'wrong_signature'
  const wanted = createHmac('sha256', key).update(bytes).digest()
  const said = Buffer.from(given.slice(before.length), form)
  if (said.byteLength !== wanted.byteLength || !timingSafeEqual(said, wanted)) return 'wrong_signature'
  if (time === undefined) return null
  const at = timeSaid(headerOf(time))
  return at !== null && Math.abs(now.getTime() - at) <= MOST_AGE_MS ? null : 'old_time'
}

/** The time of a signature, in thousandths of a second. Systems write it as seconds, as thousandths, or as we do. */
function timeSaid(text: string | null): number | null {
  if (text === null || text.trim() === '') return null
  const at = timeFrom(/^\d+(?:\.\d+)?$/.test(text) ? Number(text) : text)
  const ms = typeof at === 'string' && /^\d{4}-\d\d-\d\dT/.test(at) ? Date.parse(at) : NaN
  return Number.isNaN(ms) ? null : ms
}
