/**
 * CTL-7: the sources of this workspace that each person signs in to with their own account (docs/cloud/personal-sign-ins.md).
 *
 * The platform hears which sources there are (`report.ts`), and says for which of them an administrator chose something. That holds for the
 * **address** of a source: one that somebody points elsewhere is another source. What it said last is kept on the disk, so that a runner
 * that starts while the platform is away goes on with it and does not use the sign-in for all instead. No sign-in ever comes here.
 *
 * - **Each their own**: the sign-in of the workspace is taken out of it, and ended at the source where that can be done.
 * - **What waits** for a sign-in is written down too. It is looked for every few seconds, later every minute, and is told to the chat until
 *   the chat says that it went on. So a kill at any moment loses nothing.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { RunnerPersonSources, type RunnerPersonSource } from '@nexgile/platform-client/internal'
import type { LoadedSource } from '@nexgile/shared/sources'
import { OwnSignInRefusal, ownSignInWords, type OwnSignIn, type OwnSignInCall, type OwnSignInRule, type OwnSignInsHost, type OwnSignInWait, type SourceForOne } from '@nexgile/shared/sources/own-sign-ins'
import { atomicWriteFileSync } from '@nexgile/shared/utils'
import { logEvent } from '../log.ts'
import type { PersonSourcesConnection } from './connection.ts'
import { placeOf, reportOn } from './report.ts'

const FILE = 'person-sources.json'
/** What was found is used again for the servers of the same turn. */
const FOUND_MS = 3_000
/** Several files of a source change at once. */
const CHANGED_MS = 300
const MINUTE = 60_000
/** For so long a chat waits by itself; after that the person's next message, or the card's button, goes on. */
export const WAIT_MS = 7 * 24 * 60 * MINUTE

const Kept = z.object({
  rules: RunnerPersonSources.nullable(),
  waits: z.array(z.object({ sessionId: z.string(), person: z.string(), sourceId: z.string(), since: z.number() })),
})
type Wait = OwnSignInWait & { since: number }

export interface PersonSourcesOptions {
  connection: PersonSourcesConnection
  /** Of the workspace, as they are on the disk now. */
  sources(): LoadedSource[]
  isDevelopment(url: URL): boolean
  configDir: string
  /** Takes the sign-in for all out of the workspace. False: there was none. */
  signOutForAll(source: LoadedSource): Promise<boolean>
  now?: () => number
  timeScale?: number
}

const keyOf = ({ sessionId, person, sourceId }: OwnSignInWait): string => `${sessionId}\n${person}\n${sourceId}`

export class PersonSources implements OwnSignInsHost {
  private rules: RunnerPersonSources | null = null
  private byPlace = new Map<string, RunnerPersonSource>()
  private readonly waits = new Map<string, Wait>()
  /** What the platform heard last, in its words. */
  private told: string | null = null
  private asking: Promise<void> | null = null
  private isAskedAgain = false
  private readonly found = new Map<string, { at: number; states: Promise<ReadonlyMap<string, OwnSignIn>> }>()
  private readonly thereListeners = new Set<Parameters<OwnSignInsHost['onThere']>[0]>()
  private readonly changeListeners = new Set<Parameters<OwnSignInsHost['onChanged']>[0]>()
  private changeTimer: ReturnType<typeof setTimeout> | undefined
  private lookTimer: ReturnType<typeof setTimeout> | undefined
  private looking: Promise<void> | null = null
  private isStarted = false
  private isStopped = false
  private readonly now: () => number
  private readonly scale: number

  constructor(private readonly o: PersonSourcesOptions) {
    this.now = o.now ?? Date.now
    this.scale = o.timeScale ?? 1
    this.recall()
  }

  // ── what holds ─────────────────────────────────────────────────────────────

  /** Asks now, whatever the heartbeat says: before the first chat. */
  begin(): Promise<void> {
    return this.ask()
  }

  /** Every answer of the heartbeat says which version holds; without one it is switched off, or the platform is older. */
  onHeartbeat(version: string | undefined): Promise<void> {
    if (version === undefined) {
      this.take(null)
      return Promise.resolve()
    }
    return version === this.rules?.version && this.words() === this.told ? Promise.resolve() : this.ask()
  }

  hearNow(): Promise<void> {
    return this.rules && !this.isStopped ? this.ask() : Promise.resolve()
  }

  sourcesChanged(): void {
    // Off: the heartbeat says when it is not any more
    if (!this.rules || this.isStopped) return
    clearTimeout(this.changeTimer)
    this.changeTimer = setTimeout(() => { if (this.words() !== this.told) void this.ask() }, CHANGED_MS)
    this.changeTimer.unref?.()
  }

  private report = () => reportOn(this.o.sources(), this.o.isDevelopment)
  private words = () => JSON.stringify(this.report())

  /** One question at a time; whoever asks meanwhile gets the next one. */
  private ask(): Promise<void> {
    if (this.asking) {
      this.isAskedAgain = true
      return this.asking
    }
    this.asking = (async () => {
      do {
        this.isAskedAgain = false
        const report = this.report()
        const answer = await this.o.connection.report(report)
        if (answer === null) return
        this.told = answer === 'off' ? null : JSON.stringify(report)
        this.take(answer === 'off' ? null : answer)
      } while (this.isAskedAgain && !this.isStopped)
    })()
      .catch((error: unknown) => logEvent('person_sources.rules', { result: 'failed', reason: error instanceof Error ? error.message.slice(0, 200) : String(error) }, 'warn'))
      .finally(() => { this.asking = null })
    return this.asking
  }

  private take(rules: RunnerPersonSources | null): void {
    if (this.isStopped) return
    if (rules?.version !== this.rules?.version) {
      const sources = this.rules || rules ? this.o.sources() : []
      const said = (source: LoadedSource) => { const rule = this.ruleOf(source); return rule && `${rule.id} ${rule.mode} ${rule.isKey}` }
      const before = new Map(sources.map((source) => [source, said(source)]))
      this.hold(rules)
      this.found.clear()
      this.keep()
      logEvent('person_sources.rules', { result: 'ok', sources: rules?.sources.length ?? 0 })
      const slugs = new Set(sources.filter((source) => before.get(source) !== said(source)).map(({ config }) => config.slug))
      if (slugs.size > 0) for (const listener of this.changeListeners) listener(slugs)
      this.endWaits()
    }
    if (rules) void this.signOutForAll()
  }

  private hold(rules: RunnerPersonSources | null): void {
    this.rules = rules
    this.byPlace = new Map((rules?.sources ?? []).map((source) => [`${source.kind} ${source.address}`, source]))
  }

  ruleOf({ config }: Pick<LoadedSource, 'config'>): OwnSignInRule | null {
    if (this.byPlace.size === 0) return null
    const place = placeOf(config, this.o.isDevelopment)
    const rule = place && this.byPlace.get(`${place.kind} ${place.address}`)
    // by the name that it has here
    return rule ? { id: rule.id, slug: config.slug, name: config.name || rule.name, mode: rule.mode, isKey: rule.isKey, address: rule.address } : null
  }

  pageOf(rule: OwnSignInRule): string {
    if (!this.rules) return ''
    const page = new URL(this.rules.page)
    page.searchParams.set('source', rule.id)
    return page.href
  }

  onChanged(listener: Parameters<OwnSignInsHost['onChanged']>[0]): () => void {
    this.changeListeners.add(listener)
    return () => this.changeListeners.delete(listener)
  }

  private signingOut: Promise<void> | null = null
  /** Where each person has their own, nothing is left that everybody in the workspace could use. */
  private signOutForAll(): Promise<void> {
    this.signingOut ??= (async () => {
      for (const source of this.o.sources()) {
        if (this.ruleOf(source)?.mode !== 'own') continue
        try {
          if (await this.o.signOutForAll(source)) logEvent('person_sources.for_all', { result: 'signed_out' })
        } catch (error) {
          logEvent('person_sources.for_all', { result: 'failed', reason: error instanceof Error ? error.message.slice(0, 200) : String(error) }, 'warn')
        }
      }
    })().finally(() => { this.signingOut = null })
    return this.signingOut
  }

  // ── who is signed in, and the calls ────────────────────────────────────────

  async signInsOf(who: SourceForOne, rules: readonly OwnSignInRule[]): Promise<ReadonlyMap<string, OwnSignIn>> {
    const ids = [...new Set(rules.map(({ id }) => id))].sort()
    const key = JSON.stringify([who, ids])
    const known = this.found.get(key)
    if (known && this.now() - known.at < FOUND_MS) return known.states
    const states = this.look(who, ids)
    this.found.set(key, { at: this.now(), states })
    const found = await states
    // What is missing may be there with the next question
    if ([...found.values()].some(({ state }) => state !== 'signed_in') || this.found.size > 100) this.found.delete(key)
    return found
  }

  private async look(who: SourceForOne, ids: readonly string[]): Promise<ReadonlyMap<string, OwnSignIn>> {
    const answer = await this.o.connection.states(who, ids)
    const found = new Map<string, OwnSignIn>()
    if (answer === null || answer === 'off') return found
    for (const id of ids) {
      const at = answer.states.find((state) => state.id === id)
      // Of work that nobody waits for, the platform names only the sources that allow it
      if (!answer.person || (!at && who.kind === 'work')) found.set(id, { state: 'nobody' })
      else if (at) found.set(id, at.state === 'signed_in' && at.signIn ? { state: 'signed_in', person: answer.person, signIn: at.signIn } : { state: at.state === 'ended' ? 'ended' : 'needed', person: answer.person, ...(answer.name ? { name: answer.name } : {}) })
      else void this.ask()
    }
    return found
  }

  async call(who: SourceForOne, rule: OwnSignInRule, call: OwnSignInCall): Promise<Response> {
    try {
      return await this.o.connection.call(who, rule, call)
    } catch (error) {
      if (!(error instanceof OwnSignInRefusal)) throw error
      this.found.clear()
      if (error.why === 'changed') void this.ask()
      if (error.why !== 'sign_in_needed' && error.why !== 'sign_in_ended') throw error
      const person = who.kind === 'person' ? who.id : await this.personBehind(who, rule.id)
      throw person ? new OwnSignInRefusal(error.why, error.message, person) : new OwnSignInRefusal('nobody', ownSignInWords.nobody(rule))
    }
  }

  private async personBehind(who: SourceForOne, id: string): Promise<string | null> {
    const answer = await this.o.connection.states(who, [id])
    return answer === null || answer === 'off' ? null : answer.person
  }

  // ── what waits ─────────────────────────────────────────────────────────────

  /** The chats are there: what waits is looked for from now on. */
  start(): void {
    this.isStarted = true
    this.endWaits()
    this.lookNow()
  }

  waitFor(wait: OwnSignInWait): void {
    this.waits.set(keyOf(wait), { sessionId: wait.sessionId, person: wait.person, sourceId: wait.sourceId, since: this.now() })
    this.keep()
    this.plan()
  }

  stopWaiting(sessionId: string, one?: Omit<OwnSignInWait, 'sessionId'>): void {
    const before = this.waits.size
    if (one) this.waits.delete(keyOf({ ...one, sessionId }))
    else for (const [key, wait] of this.waits) if (wait.sessionId === sessionId) this.waits.delete(key)
    if (this.waits.size !== before) this.keep()
  }

  onThere(listener: Parameters<OwnSignInsHost['onThere']>[0]): () => void {
    this.thereListeners.add(listener)
    return () => this.thereListeners.delete(listener)
  }

  lookNow(): void {
    this.found.clear()
    this.plan(0)
  }

  private tell(wait: Wait, how: 'signed_in' | 'over'): void {
    this.found.clear()
    for (const listener of this.thereListeners) listener({ sessionId: wait.sessionId, person: wait.person, sourceId: wait.sourceId }, how)
  }

  /** For sources that nobody signs in to themselves any more. */
  private endWaits(): void {
    if (!this.isStarted) return
    const ids = new Set(this.rules?.sources.map(({ id }) => id))
    for (const wait of [...this.waits.values()]) if (!ids.has(wait.sourceId)) this.tell(wait, 'over')
  }

  private plan(inMs?: number): void {
    if (!this.isStarted || this.isStopped) return
    clearTimeout(this.lookTimer)
    if (this.waits.size === 0) return
    const youngest = this.now() - Math.max(...[...this.waits.values()].map(({ since }) => since))
    const pause = youngest < 10 * MINUTE ? 5_000 : youngest < 60 * MINUTE ? 15_000 : MINUTE
    this.lookTimer = setTimeout(() => { this.looking ??= this.lookForAll().finally(() => { this.looking = null; this.plan() }) }, inMs ?? Math.max(50, pause * this.scale))
    this.lookTimer.unref?.()
  }

  private async lookForAll(): Promise<void> {
    const old = [...this.waits].filter(([, { since }]) => this.now() - since > WAIT_MS)
    for (const [key] of old) this.waits.delete(key)
    if (old.length > 0) this.keep()
    const people = Map.groupBy(this.waits.values(), ({ person }) => person)
    for (const [person, waits] of people) {
      const states = await this.look({ kind: 'person', id: person }, [...new Set(waits.map(({ sourceId }) => sourceId))]).catch(() => new Map<string, OwnSignIn>())
      for (const wait of waits) if (states.get(wait.sourceId)?.state === 'signed_in' && this.waits.has(keyOf(wait))) this.tell(wait, 'signed_in')
    }
    this.endWaits()
  }

  // ── over a restart ─────────────────────────────────────────────────────────

  private recall(): void {
    try {
      const kept = Kept.parse(JSON.parse(readFileSync(join(this.o.configDir, FILE), 'utf8')))
      this.hold(kept.rules)
      for (const wait of kept.waits) this.waits.set(keyOf(wait), wait)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') logEvent('person_sources.file', { result: 'not_read', reason: error instanceof Error ? error.message.slice(0, 200) : String(error) }, 'warn')
    }
  }

  private keep(): void {
    try {
      atomicWriteFileSync(join(this.o.configDir, FILE), JSON.stringify({ rules: this.rules, waits: [...this.waits.values()] } satisfies z.infer<typeof Kept>))
    } catch (error) {
      logEvent('person_sources.file', { result: 'not_kept', reason: error instanceof Error ? error.message.slice(0, 200) : String(error) }, 'warn')
    }
  }

  stop(): void {
    this.isStopped = true
    clearTimeout(this.changeTimer)
    clearTimeout(this.lookTimer)
  }
}
