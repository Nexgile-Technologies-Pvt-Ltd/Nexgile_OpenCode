/**
 * WIS-4 (#2366): the open connections to the databases of customers, in this process. Each is used by one question at a time and again by the next one. When
 * the place or the secret of a connection changes, its open ones end; when nobody asks for a while, too.
 */
import { ASKED_SYSTEMS, type Around, askOver, GoneBefore, type RawAnswer, type Reader, refusalWith, type Session, SessionPool, SqlFailure, type SqlSettings, secretOf, secretsIn, type TablePath, type Taken, testWith, trusting, withoutSecrets } from '@nexgile/agent-runtime/connectors/sql/alone'
import { type DataSystem, isDataApp } from '@nexgile/platform-client'
import { type HiddenThere, NOTHING_HIDDEN } from './hides.ts'
import { type LineRules, lineOf } from './line.ts'
import { type Place, type QuestionLimits, settingsOf, withLimits } from './place.ts'
import { type Dial, RELAY_ACCOUNT, type Relayed, relayedLine } from './relayed.ts'
import type { Turn } from './turns.ts'

/** What one connection is, for a question. */
export interface OpenPlace {
  orgId: string
  id: string
  place: Place
  /** Another one means another place or secret. */
  placeVersion: string
  limits: QuestionLimits
  /** Read out of the database of the platform when somebody signs in, and kept nowhere. */
  secret(): Promise<string>
  /** ACR-5: the person whose own account it is. Their open connections are used for them alone. Null: the one of the connection. */
  personId: string | null
  /** ACR-8: this person signed in on a page of the system, and it is asked with that. Null: with the secret. */
  access: NonNullable<Around['access']> | null
  /** It is in the network of a company, and their relay calls it: what that one says of it now. Rejects with a `SqlFailure` when it is not what somebody chose. Null: it is called from here. */
  relayed: (() => Promise<Relayed>) | null
}
/** ACR-9: the same with a turn. Nothing here asks a source without one (turns.ts), and whoever took it gives it back. */
export interface Turned extends OpenPlace {
  turn: Turn
}

/** Questions of one connection at the same time, in one process of the platform. Where everybody has a budget together, there are as many sessions as that one has places. */
export const AT_ONCE = 6
/** The same with the account of one person. */
const AT_ONCE_OF_PERSON = 3
/** So long a question waits for its turn. */
const TURN_WITHIN_MS = 20_000
/** On top of the time of a question, for a warehouse that has to wake up first. */
export const WAKE_MS = 60_000
const UNUSED_MS = 10 * 60_000
const TRIES = 3
/** What a database hides from an account is asked again after this time: a rule for rows can be new, and it changes seldom. */
const HIDES_MS = 10 * 60_000

interface Kept {
  system: DataSystem
  version: string
  pool: SessionPool
  secrets: string[]
  usedAt: number
  /** What the database hides from this account, for each table that was asked about. */
  hides: Map<string, { at: number; there: HiddenThere }>
}
const keyOf = ({ orgId, id, personId }: Pick<OpenPlace, 'orgId' | 'id' | 'personId'>): string => `${orgId}/${id}${personId === null ? '' : `/${personId}`}`
/** The database lets the account change something, or it cannot be said that it does not. Nobody asks until a check has shown the contrary. */
export class MayWrite extends SqlFailure {
  constructor(message: string) {
    super('refused', 'too_many_rights', message)
  }
}

const systemOf = (settings: SqlSettings) => ASKED_SYSTEMS[settings.system as keyof typeof ASKED_SYSTEMS] as (typeof ASKED_SYSTEMS)['postgresql']
/** The types of the library tie each system to its settings, and here both come from one place. */
const forIt = (settings: SqlSettings) => settings as Extract<SqlSettings, { system: 'postgresql' }>

export class DataSessions {
  private readonly kept = new Map<string, Kept>()

  constructor(
    private readonly rules: LineRules,
    private readonly now: () => number,
    private readonly dial: Dial,
  ) {}

  private around({ orgId, id, relayed }: OpenPlace, settings: SqlSettings): Around {
    const { host, port } = settings as { host?: string; port?: number }
    const line = lineOf(this.rules, { isPlain: settings.tls === 'off' && relayed === null })
    // behind a relay both stand there always (handlers.ts), and at the ones of the web the port has no place in the settings
    const way = relayed === null ? line : relayedLine(this.dial, { orgId, dataConnectionId: id }, { host: host!, port: port ?? 443 }, line)
    return { ...way, now: () => new Date(this.now()), kept: new Map(), area: orgId }
  }

  /** Where it is and how the account signs in, read anew for each sign-in. */
  private async signIn({ place, relayed, secret, personId }: OpenPlace): Promise<{ settings: SqlSettings; text: string }> {
    const by = await relayed?.()
    if (by?.signsIn && personId !== null) throw new SqlFailure('refused', 'no_login', 'The relay signs in to this database by itself now, so nobody can ask it with an account of their own.', false)
    if (by?.signsIn) return { settings: settingsOf({ ...place, settings: { ...place.settings, user: RELAY_ACCOUNT.user, ...(by.authority !== null && { ca: by.authority }) } }), text: RELAY_ACCOUNT.password }
    const text = await secret()
    if (by && text === '') throw new SqlFailure('refused', 'no_login', 'The relay does not sign in to this database by itself any more. Enter an account for it.', false)
    return { settings: settingsOf(by?.authority ? { ...place, settings: { ...place.settings, ca: by.authority } } : place), text }
  }

  /** How the program of this connection is known there, and the way of a call that is no question: for a person who signs in on a page of the system (own-sign-in.ts). */
  async wayTo(open: OpenPlace): Promise<{ settings: SqlSettings; secret: string; fetch: Around['fetch'] }> {
    const { settings, text } = await this.signIn(open)
    return { settings, secret: text, fetch: trusting(this.around(open, settings).fetch, settings as Parameters<typeof trusting>[1]) }
  }

  private of(open: Turned): Kept {
    const { placeVersion, limits } = open
    const at = this.now()
    for (const [key, { usedAt, pool }] of this.kept) if (at - usedAt > UNUSED_MS) this.kept.delete(key) && pool.close()
    const key = keyOf(open)
    const atOnce = open.personId === null ? Math.max(AT_ONCE, open.turn.places) : AT_ONCE_OF_PERSON
    const version = `${placeVersion}/${limits.seconds}/${limits.bytes}/${limits.calls}/${atOnce}`
    const before = this.kept.get(key)
    if (before?.version === version) return Object.assign(before, { usedAt: at })
    before?.pool.close()
    let around: Around | null = null
    const kept: Kept = {
      system: open.place.system, version, usedAt: at, secrets: [], hides: new Map(),
      pool: new SessionPool(atOnce, async (signal) => {
        const { settings: found, text } = await this.signIn(open)
        const settings = withLimits(found, limits)
        const parts = secretOf(settings, text)
        kept.secrets = secretsIn(text, parts)
        const system = systemOf(settings)
        const { access } = open
        around ??= { ...this.around(open, settings), ...(access && { access: async (refused) => {
          const token = await access(refused)
          if (!kept.secrets.includes(token)) kept.secrets.push(token)
          return token
        } }) }
        const session = await system.open(forIt(settings), parts, signal, around)
        try {
          // a right that somebody gave the account since the last check is seen here, before the first question
          const report = await session.inspect(signal)
          // of a system that is no database a person sees what they see there, and can mostly change some of it too. Nothing here can send a change (apps/client.ts), so their own sign-in may have that right
          const canChange = open.personId !== null && isDataApp(settings.system) ? null : report.canChange
          const refusal = refusalWith(system as never, settings, { ...report, canChange }) ?? (canChange === null ? null : `The account can change something (${canChange}).`)
          if (refusal !== null) throw new MayWrite(refusal)
          return session
        } catch (error) {
          session.destroy()
          throw error
        }
      }),
    }
    this.kept.set(key, kept)
    return kept
  }

  /** At this moment, by the kind of database: open connections, and questions that wait because all connections of a source have one. */
  nowBySystem(): Map<DataSystem, { open: number; waiting: number }> {
    const found = new Map<DataSystem, { open: number; waiting: number }>()
    for (const { system, pool } of this.kept.values()) {
      const [before, { open, waiting }] = [found.get(system) ?? { open: 0, waiting: 0 }, pool.now()]
      found.set(system, { open: before.open + open, waiting: before.waiting + waiting })
    }
    return found
  }

  /** Ends what is open of a connection that is gone or paused, with every account. */
  forget(orgId: string, id: string): void {
    const key = keyOf({ orgId, id, personId: null })
    for (const [one, { pool }] of this.kept) {
      if (one !== key && !one.startsWith(`${key}/`)) continue
      pool.close()
      this.kept.delete(one)
    }
  }

  /** The same for the account of one person. */
  forgetPerson(orgId: string, id: string, personId: string): void {
    const key = keyOf({ orgId, id, personId })
    this.kept.get(key)?.pool.close()
    this.kept.delete(key)
  }

  /** Signs in once, and looks that the account can only read. Rejects with a `SqlFailure`. Gives the name of the account, where the system says it. */
  tryOut(open: Turned, signal: AbortSignal): Promise<string | null> {
    return this.run(open, signal, async (session) => (await session.whoAmI?.(signal)) ?? null)
  }

  close(): void {
    for (const { pool } of this.kept.values()) pool.close()
    this.kept.clear()
  }

  /** Rejects with a `SqlFailure` without a secret in it, or with the reason of `signal`. */
  private async run<T>(open: Turned, signal: AbortSignal, work: (session: Session, spentMs: number) => Promise<T>, withinMs = Infinity): Promise<T> {
    const kept = this.of(open)
    // whether a source is back is asked once
    const tries = open.turn.isTry ? 1 : TRIES
    let used: Session | null = null
    /** What the database took for the tries that it ended itself. */
    let spentMs = 0
    for (let attempt = 1; ; attempt++) {
      let begun = performance.now()
      try {
        return await kept.pool.use(signal, (session) => {
          begun = performance.now()
          return work(used = session, spentMs)
        }, TURN_WITHIN_MS)
      } catch (error) {
        // it can go on over there after nobody waits for it here
        const isOver = (used as Session | null)?.isOver ?? null
        if (signal.aborted || isOver) open.turn.stops(isOver)
        signal.throwIfAborted()
        // an old connection had ended, which says nothing of how the source is now
        if (error instanceof GoneBefore && attempt < TRIES) continue
        if (!(error instanceof SqlFailure)) throw error
        const waitMs = 500 * attempt ** 2
        // nothing was asked yet, and it passes in a moment
        if (error.mayPass && error.kind === 'not_sent' && attempt < tries) {
          await Bun.sleep(waitMs)
          continue
        }
        // something else needed the same table: a copy of a database ends a question that is in the way of a change that it has to write. It gave nothing, and a question changes nothing. All tries
        // together have the time of one
        if (error.mayPass && error.code === 'conflict' && attempt < TRIES && (spentMs += performance.now() - begun) + waitMs < withinMs) {
          await Bun.sleep(waitMs)
          continue
        }
        const message = withoutSecrets(error.message, kept.secrets)
        throw error instanceof MayWrite ? new MayWrite(message) : new SqlFailure(error.kind, error.code, message, error.mayPass)
      }
    }
  }

  /** The bytes that a statement would read, by the word of the warehouse. Null: it does not say it. `taken`: of a system whose calls are counted, those of the question. */
  estimate(open: Turned, sql: string, tables: readonly TablePath[], signal: AbortSignal, { person, taken }: { person?: string | undefined; taken?: Taken | undefined } = {}): Promise<number | null> {
    return this.run(open, signal, async (session) => (await session.estimate?.({ kind: 'query', parts: [sql], values: new Map(), isRead: true }, tables, signal, person, taken)) ?? null)
  }

  /** `person`: whom the rules of the database itself hear about, and the tables that have to have one. */
  read(open: Turned, { sql, rows, isInLists = false, questionId, person = null, taken }: { sql: string; rows: number; isInLists?: boolean; questionId: string; person?: Reader | null; taken?: Taken | undefined }, signal: AbortSignal): Promise<RawAnswer> {
    const timeoutMs = open.limits.seconds * 1000
    return this.run(open, signal, (session, spentMs) => {
      const leftMs = Math.ceil(timeoutMs - spentMs)
      return session.read({ question: { kind: 'query', parts: [sql], values: new Map(), isRead: true, ...(isInLists && { isInLists }) }, limit: rows, label: { area: 'chat', agent: null, run: questionId }, person, taken, timeoutMs: leftMs, withinMs: leftMs + WAKE_MS }, signal)
    }, timeoutMs)
  }

  /** What the database hides from the account in these tables, in their order (hides.ts). Each is asked about once in ten minutes. Rejects as a question does. */
  async hides(open: Turned, tables: readonly TablePath[], signal: AbortSignal): Promise<HiddenThere[]> {
    const { hides } = this.of(open)
    const at = this.now()
    const wanted = tables.map((path) => ({ schema: path.at(-2) ?? '', name: path.at(-1)! }))
    const keyOfTable = ({ schema, name }: { schema: string; name: string }): string => JSON.stringify([schema, name])
    const asked = wanted.filter((table) => { const known = hides.get(keyOfTable(table)); return known === undefined || at - known.at > HIDES_MS })
    if (asked.length > 0) {
      const found = (await ASKED_SYSTEMS[open.place.system].reader(this.asking(open, signal), 'hides').hides?.(asked)) ?? []
      for (const [place, table] of asked.entries()) hides.set(keyOfTable(table), { at, there: found[place] ?? NOTHING_HIDDEN })
    }
    return wanted.map((table) => hides.get(keyOfTable(table))?.there ?? NOTHING_HIDDEN)
  }

  /** For the list of what is in it. With one place among those of everybody it asks one question after the other. */
  asking(open: Turned, signal: AbortSignal) {
    const { system } = open.place
    return askOver({ use: (inner, work) => this.of(open).pool.use(AbortSignal.any([inner, signal]), work, TURN_WITHIN_MS) }, { connections: open.turn.isOfAll ? 1 : AT_ONCE, timeoutMs: 60_000, waitMs: 90_000, signal, title: ASKED_SYSTEMS[system].title, secrets: this.of(open).secrets })
  }

  /** The check: the way there, the certificate, the account, and that it can only read. With a connection of its own. */
  async test(open: Turned) {
    const { settings, text } = await this.signIn(open)
    const parts = secretOf(settings, text)
    const found = await testWith(systemOf(settings) as never, settings, parts, this.around(open, settings))
    const secrets = secretsIn(text, parts)
    return { ...found, warnings: found.warnings.map((line) => withoutSecrets(line, secrets)), steps: found.steps.map((step) => ({ ...step, message: withoutSecrets(step.message, secrets) })) }
  }
}
