/**
 * MCH-13 (#2338): the sign-in of the workspace's commands to the organisation's own cloud accounts (docs/cloud/cloud-sign-in.md). The platform decides who gets
 * a token for which cloud and signs it; here it is asked for, laid where the clouds' tools look, and renewed as long as the work goes on.
 *
 * - **One folder for each chat or thread**, and one more for the shells that people open in it: the token of a piece of work says whose it is, so no other work may
 *   see it. The sandboxes show each command its own folder alone (`@nexgile/shared/sandbox/session-identity`).
 * - **Renewed** at half of its time, and at once when somebody joined the work or an administrator changed something. While the platform is away the tools go on with
 *   the token that they have. What the platform refuses is gone at once.
 * - An hour after the last command of a piece of work its tokens go away.
 * - `nexgile identity` (`infra/runner/bin/nexgile`) asks at a socket in the folder.
 *
 * With the switch `cloud.identity_tokens` off, or without a sign-in that can count here, there is no folder, and no command notices anything.
 */
import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { IDENTITY_TOKENS_ROUTE, NO_CLOUD_SIGN_INS, RunnerIdentityTokens, type RunnerIdentityTokensRequest } from '@nexgile/platform-client/internal'
import type { CloudSignInHost, SignedInAt } from '@nexgile/shared/sandbox'
import { SESSION_IDENTITY_FILES, sessionIdentityEnv, sessionIdentityFolder, shellOf } from '@nexgile/shared/sandbox'
import { emptyFolder } from '../empty-folder.ts'
import { startLineSocket, type LineSocket } from '../github/line-socket.ts'
import { logEvent } from '../log.ts'
import { PlatformApiError, type PlatformApi } from '../platform-api.ts'
import { firstCommand, usedByThemselves, variablesOf, writeFiles, type IdentityItem } from './files.ts'

/** What a piece of work is, as the platform wants to hear it. */
export type SignInWork = Pick<RunnerIdentityTokensRequest, 'thread' | 'from' | 'repository'>

export interface CloudSignInsOptions {
  /** The folder of the folders: one that no command sees. */
  root: string
  api: PlatformApi
  token(): string
  /** What a chat or thread, or the editor of a person, works at now. Null: it is not here any more. */
  workOf(sessionId: string): Promise<SignInWork | null>
  /** Who sits at the shells that run there now. */
  peopleAt(sessionId: string): readonly string[]
  /** A shell or a dev server of it runs. */
  runsStill(sessionId: string): boolean
  /** The secrets that the commands of a place have by name, the workspace's and the person's own (CTL-8): what somebody saved counts more than what is set here. */
  saved(place: string): Record<string, string>
  timeScale?: number
  /** For tests. */
  now?: () => number
}

/** So long the start of a turn or of a command waits for the platform; its answer still counts when it comes later. */
const WAIT_MS = 4_000
/** Work that ended so long ago needs no token any more. */
const REST_MS = 60 * 60_000
/** Again after a failure, and at most so long after several. */
const AGAIN_MS = [5_000, 15_000, 30_000, 60_000] as const
/** With less than this left, a failure is followed by the next question after 15 seconds: a tool that runs reads the file when it needs it. */
const ENDS_SOON_MS = 2 * 60_000
/** A token with less than this left is not handed out. */
const LEAST_LEFT_MS = 20_000
/** The same refusal for the same audience is not asked for again so soon. */
const REFUSED_MS = 5_000
/** Whether work that got nothing gets something now is asked again after so long. */
const NOTHING_MS = 30_000
const MAX_REQUEST_BYTES = 4_096

interface Held extends IdentityItem {
  /** By this machine's clock, which may be wrong: counted from the moment of the answer. */
  renewAt: number
  endsAt: number
}

interface Place {
  /** The session's id, or `shellOf` it. */
  key: string
  sessionId: string
  isShell: boolean
  folder: string
  socket: Promise<LineSocket>
  held: Held[]
  /** Why there is none. */
  refusal: string | null
  thread: string | null
  /** The work and the version of the sign-ins that `held` is for, and since when. */
  askedFor: string
  askedAt: number
  asking: Promise<void> | null
  timer?: ReturnType<typeof setTimeout>
  failures: number
  usedAt: number
  isInTurn: boolean
}

const NOT_HERE = 'There is no sign-in to a cloud for this work. An administrator allows it under Settings, Cloud sign-in.'
const AWAY = 'The platform does not answer right now, so there is no token. Try again in a minute.'

export class CloudSignIns implements CloudSignInHost {
  private readonly places = new Map<string, Place>()
  private readonly refused = new Map<string, { message: string; until: number }>()
  private version: string | undefined
  private isStopped = false
  readonly root: string
  private readonly now: () => number
  private readonly scale: number

  constructor(private readonly o: CloudSignInsOptions) {
    this.root = o.root
    this.now = o.now ?? Date.now
    this.scale = o.timeScale ?? 1
    // what an earlier run left belongs to work that this one does not know yet
    rmSync(o.root, { recursive: true, force: true })
    mkdirSync(o.root, { recursive: true, mode: 0o700 })
  }

  private get isOn(): boolean {
    return this.version !== undefined && this.version !== NO_CLOUD_SIGN_INS && !this.isStopped
  }

  /** At the start and with each heartbeat. */
  onHeartbeat(version: string | undefined): void {
    if (version === this.version) return
    this.version = version
    this.refused.clear()
    if (!this.isOn) return this.dropAll()
    for (const place of this.places.values()) void this.ask(place)
  }

  // ─── What the sessions and the shells tell ───────────────────────────────

  async turnBegins(sessionId: string): Promise<SignedInAt[]> {
    if (!this.isOn) return []
    const place = this.place(sessionId, sessionId, false)
    if (!place) return []
    place.isInTurn = true
    await this.ready(place)
    return this.isOn ? this.says(place) : []
  }

  turnChanged(sessionId: string): void {
    const place = this.places.get(sessionId)
    if (place) void this.ask(place)
  }

  turnEnded(sessionId: string): void {
    const place = this.places.get(sessionId)
    if (!place) return
    place.isInTurn = false
    place.usedAt = this.now()
  }

  forget(sessionId: string): void {
    this.drop(sessionId, true)
    this.drop(shellOf(sessionId), true)
  }

  commandEnv(sessionId: string): Record<string, string> {
    const place = this.places.get(sessionId)
    return place ? sessionIdentityEnv(place.folder) : {}
  }

  /** Before a command of a session, or of a shell of it, starts. */
  async commandBegins(sessionId: string, isShell: boolean): Promise<void> {
    const place = this.isOn ? this.place(isShell ? shellOf(sessionId) : sessionId, sessionId, isShell) : null
    if (place) await this.ready(place)
  }

  /** Somebody opened a shell of the session, or typed into one: from then on it is their work, too. */
  shellChanged(sessionId: string): void {
    const place = this.places.get(shellOf(sessionId))
    if (place) void this.ask(place)
  }

  /** The commands of the place (a session's id, or `shellOf` a terminal) have other secrets now: one of them may take the place of a sign-in, or not any more. */
  savedChanged(key: string): void {
    const place = this.places.get(key)
    if (place && place.held.length > 0) this.hold(place, place.held)
  }

  stop(): void {
    this.isStopped = true
    this.dropAll()
  }

  // ─── Places ──────────────────────────────────────────────────────────────

  /** Null: its folder cannot be made, as with no room left. The command runs all the same, without a sign-in. */
  private place(key: string, sessionId: string, isShell: boolean): Place | null {
    let place = this.places.get(key)
    if (!place) {
      const folder = sessionIdentityFolder(this.o.root, key)
      const made: Place = { key, sessionId, isShell, folder, socket: null!, held: [], refusal: null, thread: null, askedFor: '', askedAt: 0, asking: null, failures: 0, usedAt: this.now(), isInTurn: false }
      try {
        mkdirSync(folder, { recursive: true, mode: 0o700 })
        writeFiles(folder, [], { thread: null, saved: {} })
      } catch (error) {
        logEvent('cloud_sign_in.tokens', { result: 'not_written', reason: said(error) }, 'error')
        return null
      }
      made.socket = startLineSocket({
        path: join(folder, SESSION_IDENTITY_FILES.socket),
        name: 'cloud sign-in',
        maxBytes: MAX_REQUEST_BYTES,
        readMs: 5_000,
        maxConnections: 32,
        answer: (line) => this.answer(made, line),
        refused: (reason) => logEvent('cloud_sign_in.socket', { result: 'refused', reason }, 'warn'),
      })
      made.socket.catch((error: unknown) => {
        logEvent('cloud_sign_in.socket', { result: 'error', reason: said(error) }, 'error')
        this.drop(key)
      })
      place = made
      this.places.set(key, place)
    }
    place.usedAt = this.now()
    return place
  }

  /** What the place holds is right for the work as it is now, or the platform had its time to answer. */
  private async ready(place: Place): Promise<void> {
    await place.socket.catch(() => undefined)
    if (await this.isFresh(place)) return
    let timer: ReturnType<typeof setTimeout> | undefined
    await Promise.race([this.ask(place), new Promise<void>((done) => { timer = setTimeout(done, WAIT_MS * Math.max(this.scale, 0.25)) })])
    clearTimeout(timer)
  }

  private async isFresh(place: Place): Promise<boolean> {
    if (place.asking || place.askedFor === '') return false
    const work = await this.workAt(place)
    if (work === null || place.askedFor !== this.named(work)) return false
    return place.held.length > 0 ? place.held.every((one) => one.renewAt > this.now()) : this.now() - place.askedAt < NOTHING_MS * this.scale
  }

  /** `isGone`: with its chat. Otherwise the folder itself stays, which the chat's agent has in view. */
  private drop(key: string, isGone = false): void {
    const place = this.places.get(key)
    if (!place) return
    this.places.delete(key)
    clearTimeout(place.timer)
    // the files first: from now on nobody finds a token here
    rmSync(join(place.folder, SESSION_IDENTITY_FILES.tokens), { recursive: true, force: true })
    void place.socket.then((socket) => socket.close(), () => undefined).then(() => {
      // a folder of the same name may have been made meanwhile
      if (this.places.has(key)) return
      if (isGone) rmSync(place.folder, { recursive: true, force: true })
      else emptyFolder(place.folder)
    })
  }

  private dropAll(): void {
    for (const key of [...this.places.keys()]) this.drop(key)
  }

  private isUsed(place: Place): boolean {
    return place.isInTurn || (place.isShell ? this.o.peopleAt(place.sessionId).length > 0 : false) || this.o.runsStill(place.sessionId) || this.now() - place.usedAt < REST_MS * this.scale
  }

  // ─── Asking the platform ─────────────────────────────────────────────────

  private async workAt(place: Place): Promise<SignInWork | null> {
    const work = await this.o.workOf(place.sessionId).catch(() => null)
    if (!work || !place.isShell) return work
    return { ...work, from: [...new Set([...work.from, ...this.o.peopleAt(place.sessionId).map((id) => `person:${id}`)])] }
  }

  private named = (work: SignInWork): string => JSON.stringify([this.version, work.thread, [...work.from].sort(), work.repository])

  private call(body: RunnerIdentityTokensRequest): Promise<RunnerIdentityTokens> {
    return this.o.api.call({ method: 'POST', route: IDENTITY_TOKENS_ROUTE, token: this.o.token(), body, schema: RunnerIdentityTokens })
  }

  /** One question at a time for each place; what changed while it was under way is asked for after it. */
  private ask(place: Place): Promise<void> {
    if (place.asking) {
      place.askedFor = ''
      return place.asking
    }
    place.asking = this.askNow(place).finally(() => {
      place.asking = null
    })
    return place.asking
  }

  private async askNow(place: Place): Promise<void> {
    for (let turn = 0; turn < 3 && this.places.get(place.key) === place; turn++) {
      const work = await this.workAt(place)
      if (!work) return this.drop(place.key)
      const askedFor = this.named(work)
      place.askedFor = askedFor
      let answer: RunnerIdentityTokens
      const at = this.now()
      place.askedAt = at
      try {
        answer = await this.call(work)
      } catch (error) {
        this.failed(place, error)
        return
      }
      if (this.places.get(place.key) !== place) return
      place.failures = 0
      place.thread = work.thread
      place.refusal = answer.items.length > 0 ? null : (answer.refusal?.message ?? NOT_HERE)
      this.hold(place, answer.items.map((item) => ({ ...item, ...this.times(item, at) })))
      if (place.askedFor === askedFor) return
    }
  }

  private times(item: IdentityItem, at: number): Pick<Held, 'renewAt' | 'endsAt'> {
    const lasts = item.seconds * 1_000
    return { renewAt: at + (lasts / 2) * this.scale, endsAt: at + lasts }
  }

  private failed(place: Place, error: unknown): void {
    // no token is better than one for work that the platform does not take (any more); with 401 the runner itself signs in again
    const isRefusal = error instanceof PlatformApiError && [400, 403, 404, 409, 410, 422].includes(error.status ?? 0)
    logEvent('cloud_sign_in.tokens', { result: 'error', reason: said(error), held: isRefusal ? 0 : place.held.length }, 'warn')
    if (this.places.get(place.key) !== place) return
    // asked again by the next command, too
    place.askedFor = ''
    if (isRefusal) this.hold(place, [])
    const endsSoon = place.held.some((one) => one.endsAt - this.now() < ENDS_SOON_MS)
    this.later(place, Math.min(AGAIN_MS[Math.min(place.failures++, AGAIN_MS.length - 1)]!, endsSoon ? AGAIN_MS[1] : Infinity) * this.scale)
  }

  private hold(place: Place, held: Held[]): void {
    place.held = held
    try {
      writeFiles(place.folder, held, { thread: place.thread, saved: this.o.saved(place.key) })
    } catch (error) {
      logEvent('cloud_sign_in.tokens', { result: 'not_written', reason: said(error) }, 'error')
      return this.later(place, AGAIN_MS[1] * this.scale)
    }
    if (held.length === 0) return clearTimeout(place.timer)
    this.later(place, Math.min(...held.map((one) => one.renewAt)) - this.now())
  }

  private later(place: Place, ms: number): void {
    clearTimeout(place.timer)
    place.timer = setTimeout(() => {
      if (!this.isUsed(place)) return this.drop(place.key)
      void this.ask(place)
    }, Math.max(10, ms))
  }

  // ─── What the commands and the agent hear ────────────────────────────────

  private says(place: Place): SignedInAt[] {
    const alone = new Set(usedByThemselves(place.held, this.o.saved(place.key)).map((one) => one.name))
    return place.held.map((item) => {
      const first = firstCommand(item, place.folder)
      return { name: item.name, cloud: item.settings.cloud, audience: item.audience, isUsedByItself: alone.has(item.name), ...(first !== null && { first }) }
    })
  }

  private async answer(place: Place, line: string): Promise<object> {
    let asked: { op?: unknown; name?: unknown; audience?: unknown }
    try {
      asked = JSON.parse(line) as typeof asked
    } catch {
      return { error: 'bad_request' }
    }
    if (typeof asked !== 'object' || asked === null) return { error: 'bad_request' }
    place.usedAt = this.now()
    await this.ready(place)
    if (this.places.get(place.key) !== place) return { error: 'refused', message: NOT_HERE }
    const noneAtAll = () => (place.refusal === null ? { error: 'unavailable', message: AWAY } : { error: 'refused', message: place.refusal })
    switch (asked.op) {
      case 'list':
        return place.held.length === 0 ? noneAtAll() : { signIns: this.says(place).map((one) => ({ ...one, endsInSeconds: Math.max(0, Math.round((place.held.find(({ name }) => name === one.name)!.endsAt - this.now()) / 1_000)) })) }
      case 'env': {
        const item = place.held.find((one) => one.name === asked.name)
        if (!item) return place.held.length === 0 ? noneAtAll() : this.unknown(place, String(asked.name))
        const variables = variablesOf(item, place.folder, place.thread)
        return Object.keys(variables).length > 0 ? { env: variables } : { error: 'refused', message: `The sign-in "${item.name}" has no variables: ${item.settings.cloud === 'other' ? 'no tool knows this service. Use: nexgile identity token --name ' + item.name : 'names of the cloud are missing. An administrator enters them under Settings, Cloud sign-in.'}` }
      }
      case 'token': {
        const { name, audience } = asked
        if (typeof name === 'string') {
          const item = place.held.find((one) => one.name === name)
          if (item) return this.handOut(item)
          return place.held.length === 0 ? noneAtAll() : this.unknown(place, name)
        }
        if (typeof audience !== 'string' || audience === '' || audience.length > 600) return { error: 'bad_request' }
        const item = place.held.find((one) => one.audience === audience)
        return item ? this.handOut(item) : this.askFor(place, audience)
      }
      default:
        return { error: 'bad_request' }
    }
  }

  private unknown(place: Place, name: string): object {
    return { error: 'refused', message: `This work has no sign-in with the name "${name.slice(0, 80)}". It has: ${place.held.map((one) => one.name).join(', ')}.` }
  }

  private handOut(item: Held): object {
    if (item.endsAt - this.now() < LEAST_LEFT_MS) return { error: 'unavailable', message: AWAY }
    return { token: item.token, name: item.name, audience: item.audience, expiresAt: item.expiresAt }
  }

  /** One that the work has not: the platform says why, or somebody allowed it in this moment. */
  private async askFor(place: Place, audience: string): Promise<object> {
    const key = `${place.key} ${audience}`
    const before = this.refused.get(key)
    if (before && before.until > this.now()) return { error: 'refused', message: before.message }
    const work = await this.workAt(place)
    if (!work) return { error: 'refused', message: NOT_HERE }
    const at = this.now()
    try {
      const { items, refusal } = await this.call({ ...work, audience })
      const [item] = items
      if (item) return this.handOut({ ...item, ...this.times(item, at) })
      const message = refusal?.message ?? NOT_HERE
      if (this.refused.size > 500) this.refused.clear()
      this.refused.set(key, { message, until: this.now() + REFUSED_MS })
      return { error: 'refused', message }
    } catch (error) {
      logEvent('cloud_sign_in.tokens', { result: 'error', reason: said(error) }, 'warn')
      return { error: 'unavailable', message: AWAY }
    }
  }
}

const said = (error: unknown): string => (error instanceof Error ? error.message.slice(0, 200) : 'error')
