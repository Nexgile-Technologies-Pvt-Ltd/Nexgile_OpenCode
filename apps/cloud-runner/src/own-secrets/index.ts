/**
 * CTL-8 (#2388): the own secrets of the people in a workspace that several of them share (docs/cloud/personal-secrets.md). The platform says what the commands of one
 * person get here; this lays it where those commands look, and nobody else's (`@nexgile/shared/sandbox/session-secrets`).
 *
 * - **A chat or thread** has those of the one person who asked for the work of its turn, as long as the turn goes on and {@link LAST_COMMAND_MS} more. Somebody else
 *   writes into it: they are gone at once. What a schedule, an event or a token of the organisation started has nobody's. A program that goes on in the background
 *   keeps what it began with, until it is taken away from its person.
 * - **A shell** has those of the person who opened it (each has their own, terminal.ts), and so has a person's editor.
 * - **Current within a minute:** a changed `personalSecretsVersion` of the heartbeat makes this ask again for everybody who works. What the platform cannot be asked
 *   about is not given: the command starts without it and says which name is missing. So is everything when nothing was heard for {@link AWAY_MS}.
 * - Without a version (the switch `cloud.personal_secrets` is off, or the organisation allows none) there is nothing, and what was given is taken back.
 *
 * The secrets of the workspace itself are in the environment of each program. What of them changes while one works lies here too, for each chat ({@link ChangedSecrets}).
 *
 * Values are in memory and below a folder of the container's own memory that no command sees, never on the volume. Everything that was handed out is kept there too,
 * so that the results of tools can be cleaned of it, in the processes of the agents as well.
 */
import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { PERSONAL_SECRETS_ROUTE, RunnerPersonalSecrets } from '@nexgile/platform-client/internal'
import { createSecretMask } from '@nexgile/shared/agent/secret-output'
import { OWN_SECRETS_FILES, ownSecretsEnv, ownSecretsFolder, ownSecretsGrant, ownSecretsKnown, shellOf, type OwnSecretsAt, type OwnSecretsHost } from '@nexgile/shared/sandbox'
import { emptyFolder } from '../empty-folder.ts'
import { logEvent, registerSecretValue } from '../log.ts'
import { PlatformApiError, type PlatformApi } from '../platform-api.ts'
import { ChangedSecrets } from './changed.ts'
import { onlyVariables, put, shellText, writeShellFile } from './files.ts'

export interface OwnSecretsOptions {
  /** The folder of the folders: one that no command sees. */
  root: string
  api: PlatformApi
  token(): string
  /** The one person for whom a session works now; null: nobody, or several, or nobody asked for it themselves. */
  personOf(sessionId: string): string | null
  /** The workspace's own variables, by name. */
  everybodys(): Record<string, string>
  /** Those of the names that the rules of this session take away (CTL-6). */
  ruledOut(names: string[], sessionId: string, people: readonly string[] | null): string[]
  /** What the commands of a session, or of a shell (`shellOf`), have is something else now. */
  changed?(key: string): void
  /** The person may not work here any more. */
  left?(personId: string): void
  timeScale?: number
  /** For tests. */
  now?: () => number
}

/** So long the start of a turn or of a shell waits for the platform; its answer still counts when it comes later. */
const WAIT_MS = 4_000
/** An answer that is so new is not asked for again when the next turn begins. */
const FRESH_MS = 10_000
/** A heartbeat comes every 30 seconds. After so long without one, somebody may have ended a secret or left, and this would not know. */
export const AWAY_MS = 75_000
/** A command that the agent starts in the background at the very end of its turn has its sandbox made first: so much later, at most, its shell reads what it gets. */
const LAST_COMMAND_MS = 20_000
/** A person whose shell is open and who left is noticed after so long, also when they had no secret (a change of those is noticed with the next heartbeat). */
const LOOK_AGAIN_MS = 5 * 60_000
const AGAIN_MS = [5_000, 15_000, 30_000, 60_000] as const

interface Person {
  id: string
  env: Record<string, string>
  /** What they have here, as far as the last answer said. */
  names: string[]
  /** The platform said what is in them. False: nobody knows it at the moment. */
  isKnown: boolean
  /** The `personalSecretsVersion` that the answer was for, and when the first of them ends: with another one, or after that, it may be wrong. */
  version: string | undefined
  nextEnd: number | null
  askedAt: number
  asking: Promise<void> | null
  isAskedAgain: boolean
  failures: number
  timer?: ReturnType<typeof setTimeout>
}

interface Place {
  /** The session's id, or `shellOf` a terminal. */
  key: string
  sessionId: string
  isShell: boolean
  person: string | null
  /** The folder of that person in it; null: there is nothing to show. */
  folder: string | null
  /** Whether its commands may have something now: a turn runs, or it is a shell. */
  isInUse: boolean
  /** The turn is over, and this is when {@link isInUse} is, too. */
  ending?: ReturnType<typeof setTimeout> | undefined
  before: Set<string>
  written: string | null
}

export class OwnSecrets implements OwnSecretsHost {
  readonly root: string
  private readonly people = new Map<string, Person>()
  private readonly places = new Map<string, Place>()
  private readonly known = new Map<string, [name: string, value: string]>()
  private version: string | undefined
  private away: ReturnType<typeof setTimeout> | undefined
  private isStopped = false
  private readonly now: () => number
  private readonly scale: number
  private readonly changed: ChangedSecrets

  constructor(private readonly o: OwnSecretsOptions) {
    this.root = o.root
    this.changed = new ChangedSecrets({ root: o.root, everybodys: o.everybodys, ruledOut: (names, sessionId) => o.ruledOut(names, sessionId, null) })
    this.now = o.now ?? Date.now
    this.scale = o.timeScale ?? 1
    // what an earlier run left belongs to work that this one does not know yet
    rmSync(o.root, { recursive: true, force: true })
    mkdirSync(o.root, { recursive: true, mode: 0o700 })
  }

  /** The switch is on, and the organisation allows them: then each person has a shell of their own, too. */
  get isOn(): boolean {
    return this.version !== undefined && !this.isStopped
  }

  /** At the start and with each heartbeat that the platform answered. */
  onHeartbeat(version: string | undefined): void {
    if (this.isStopped) return
    clearTimeout(this.away)
    const isAnother = version !== this.version
    this.version = version
    if (version === undefined) return this.takeBack()
    this.away = setTimeout(() => this.nothingHeard(), AWAY_MS * this.scale)
    this.away.unref?.()
    // also those whose shell stayed open while the switch was off
    const atShells = new Set([...this.places.values()].flatMap((place) => (place.isShell && place.person !== null ? [place.person] : [])))
    for (const id of new Set([...this.people.keys(), ...atShells])) {
      const person = this.personOf(id)
      if (isAnother || !this.isRight(person) || (atShells.has(id) && this.now() - person.askedAt > LOOK_AGAIN_MS * this.scale)) void this.ask(person)
    }
  }

  // ─── What the sessions and the shells tell ───────────────────────────────

  async turnBegins(sessionId: string): Promise<OwnSecretsAt | null> {
    const personId = this.isOn ? this.o.personOf(sessionId) : null
    const place = this.places.get(sessionId) ?? this.newPlace(sessionId, sessionId, false)
    // what the person before had is gone before anything is asked
    this.belongsTo(place, personId)
    if (personId === null) return null
    const person = await this.ready(personId)
    // while the platform was asked, somebody else may have come, or the switch went off
    if (!this.isOn || this.o.personOf(sessionId) !== personId || this.places.get(sessionId) !== place) return null
    clearTimeout(place.ending)
    place.isInUse = true
    if (person.names.length > 0 || !person.isKnown) this.open(place)
    this.write(place)
    return this.at(place)
  }

  turnChanged(sessionId: string): void {
    const place = this.places.get(sessionId)
    if (place?.person && this.o.personOf(sessionId) !== place.person) this.belongsTo(place, null)
  }

  turnEnded(sessionId: string): void {
    const place = this.places.get(sessionId)
    if (!place?.isInUse) return
    clearTimeout(place.ending)
    place.ending = setTimeout(() => {
      place.isInUse = false
      // The folder stays: the agent's program goes on with it when the next turn is the same person's
      if (this.places.get(sessionId) === place) this.write(place)
    }, LAST_COMMAND_MS * this.scale)
    place.ending.unref?.()
  }

  forget(sessionId: string): void {
    for (const place of [...this.places.values()]) if (place.sessionId === sessionId) this.drop(place)
    this.changed.forget(sessionId)
  }

  commandEnv(sessionId: string): Record<string, string> {
    return { ...ownSecretsEnv(this.places.get(sessionId)?.folder ?? null), ...this.changed.env(sessionId) }
  }

  agentBegins(sessionId: string): void {
    if (!this.isStopped) this.changed.begins(sessionId)
  }

  /** Somebody changed secrets of the workspace itself: commands that start from now on have the new ones, and the old ones stay hidden in results. */
  everybodysChanged(before: Readonly<Record<string, string>>, after: Readonly<Record<string, string>>): void {
    if (this.isStopped) return
    const differ = (one: Readonly<Record<string, string>>, other: Readonly<Record<string, string>>) => Object.fromEntries(Object.entries(one).filter(([name, value]) => other[name] !== value))
    this.remember(differ(before, after))
    this.remember(differ(after, before))
    this.changed.happened()
    // what comes back where a person's own is gone
    for (const place of this.places.values()) this.write(place)
  }

  /** Before the shell of one person starts, or their editor; `id` is the terminal's. */
  async shellOpens(id: string, sessionId: string, personId: string): Promise<void> {
    if (!this.isOn) return
    const key = shellOf(id)
    const place = this.places.get(key) ?? this.newPlace(key, sessionId, true)
    this.belongsTo(place, personId)
    await this.ready(personId)
    if (this.places.get(key) !== place) return
    place.isInUse = true
    // Also without a secret: the one that is saved while the shell is open comes into it
    this.open(place)
    this.write(place)
  }

  shellClosed(id: string): void {
    const place = this.places.get(shellOf(id))
    if (place) this.drop(place)
  }

  /** What the commands of a session or of a shell have of their person: a sign-in to a cloud that is made for them leaves room for it (MCH-13). */
  valuesOf(key: string): Record<string, string> {
    const place = this.places.get(key)
    return place ? this.valuesAt(place).env : {}
  }

  /** The sets of rules say something else now (CTL-6). */
  rulesChanged(): void {
    for (const place of this.places.values()) this.write(place)
    this.changed.write()
  }

  /** Text that others may read, without a value that was handed out here. */
  mask(text: string): string {
    return createSecretMask(ownSecretsKnown(this.root))?.(text) ?? text
  }

  stop(): void {
    this.isStopped = true
    clearTimeout(this.away)
    for (const { timer } of this.people.values()) clearTimeout(timer)
    this.people.clear()
    this.places.clear()
    rmSync(this.root, { recursive: true, force: true })
  }

  // ─── Places ──────────────────────────────────────────────────────────────

  private newPlace(key: string, sessionId: string, isShell: boolean): Place {
    const place: Place = { key, sessionId, isShell, person: null, folder: null, isInUse: false, before: new Set(), written: null }
    this.places.set(key, place)
    return place
  }

  /** From now on its commands are this person's. What was there of somebody else is deleted, so that what they left running reads nothing of it either. */
  private belongsTo(place: Place, personId: string | null): void {
    if (place.person === personId) return
    clearTimeout(place.ending)
    const had = place.folder
    Object.assign(place, { person: personId, folder: null, isInUse: false, before: new Set(), written: null })
    if (had === null) return
    emptyFolder(ownSecretsFolder(this.root, place.key))
    this.o.changed?.(place.key)
  }

  private open(place: Place): void {
    if (place.folder !== null) return
    const folder = ownSecretsFolder(this.root, place.key)
    const name = ownSecretsGrant(place.key, place.person!)
    try {
      mkdirSync(join(folder, name), { recursive: true, mode: 0o700 })
      put(join(folder, OWN_SECRETS_FILES.now), name)
      place.folder = join(folder, name)
    } catch (error) {
      logEvent('own_secrets.files', { result: 'not_written', reason: said(error) }, 'error')
    }
  }

  private drop(place: Place): void {
    clearTimeout(place.ending)
    this.places.delete(place.key)
    rmSync(ownSecretsFolder(this.root, place.key), { recursive: true, force: true })
    if (place.person && ![...this.places.values()].some((one) => one.person === place.person)) this.dismiss(place.person)
  }

  private dismiss(personId: string): void {
    clearTimeout(this.people.get(personId)?.timer)
    this.people.delete(personId)
  }

  /** What its commands have now, or would have if there were some (`ifInUse`). */
  private valuesAt(place: Place, ifInUse = false): { env: Record<string, string>; missing: string[] | null } {
    const person = place.person === null || !(place.isInUse || ifInUse) || !this.isOn ? undefined : this.people.get(place.person)
    if (!person) return { env: {}, missing: [] }
    if (!person.isKnown && person.names.length === 0) return { env: {}, missing: null }
    const out = new Set(this.o.ruledOut(person.names, place.sessionId, place.isShell ? [person.id] : null))
    return {
      env: Object.fromEntries(Object.entries(person.env).filter(([name]) => !out.has(name))),
      missing: person.isKnown ? [] : person.names.filter((name) => !out.has(name)),
    }
  }

  private at(place: Place): OwnSecretsAt {
    const { env, missing } = this.valuesAt(place)
    return { names: Object.keys(env), missing }
  }

  private write(place: Place): void {
    if (place.folder === null) return
    const { env, missing } = this.valuesAt(place)
    // between two turns what is still the person's own stays with a program that began with it
    const kept = place.isInUse ? {} : this.valuesAt(place, true).env
    const text = shellText({ env, missing, before: [...place.before].filter((name) => !(name in kept)), everybodys: this.o.everybodys() })
    if (text === place.written) return
    const file = join(place.folder, OWN_SECRETS_FILES.shell)
    try {
      this.remember(env)
      writeShellFile(file, text)
      place.written = text
      for (const name of Object.keys(env)) place.before.add(name)
    } catch (error) {
      // No room left: nothing is better than what may be an old one
      rmSync(file, { force: true })
      place.written = null
      logEvent('own_secrets.files', { result: 'not_written', reason: said(error) }, 'error')
    }
    this.o.changed?.(place.key)
  }

  /** Before a command can print it. */
  private remember(env: Readonly<Record<string, string>>): void {
    const before = this.known.size
    for (const [name, value] of Object.entries(env)) {
      this.known.set(`${name}\0${value}`, [name, value])
      registerSecretValue(value)
    }
    if (this.known.size !== before) put(join(this.root, OWN_SECRETS_FILES.known), JSON.stringify([...this.known.values()]))
  }

  // ─── Asking the platform ─────────────────────────────────────────────────

  private personOf(id: string): Person {
    let person = this.people.get(id)
    if (!person) {
      person = { id, env: {}, names: [], isKnown: false, version: undefined, nextEnd: null, askedAt: -Infinity, asking: null, isAskedAgain: false, failures: 0 }
      this.people.set(id, person)
    }
    return person
  }

  /** What is known of them is what the platform would say now, as far as its last heartbeat goes. */
  private isRight = (person: Person): boolean => person.isKnown && person.version === this.version && (person.nextEnd === null || this.now() < person.nextEnd)

  /** What is known of the person is right, or the platform had its time to answer: then nothing is given, never what may be an old one. */
  private async ready(personId: string): Promise<Person> {
    const person = this.personOf(personId)
    if (this.isRight(person) && !person.asking && this.now() - person.askedAt < FRESH_MS * this.scale) return person
    let timer: ReturnType<typeof setTimeout> | undefined
    await Promise.race([this.ask(person), new Promise<void>((done) => { timer = setTimeout(done, WAIT_MS * Math.max(this.scale, 0.25)) })])
    clearTimeout(timer)
    if (!this.isRight(person)) this.withdraw(person)
    return person
  }

  /** One question at a time for each person; when something changed while it was under way, one more after it. */
  private ask(person: Person): Promise<void> {
    if (person.asking) {
      person.isAskedAgain = true
      return person.asking
    }
    person.asking = (async () => {
      do {
        person.isAskedAgain = false
        await this.askNow(person)
      } while (person.isAskedAgain && this.people.get(person.id) === person)
    })().finally(() => { person.asking = null })
    return person.asking
  }

  private async askNow(person: Person): Promise<void> {
    clearTimeout(person.timer)
    const version = this.version
    const at = this.now()
    let answer: RunnerPersonalSecrets
    try {
      answer = await this.o.api.call({ method: 'POST', route: PERSONAL_SECRETS_ROUTE, token: this.o.token(), body: { person: person.id }, schema: RunnerPersonalSecrets })
    } catch (error) {
      return this.failed(person, error)
    }
    if (this.people.get(person.id) !== person || !this.isOn) return
    const env = onlyVariables(answer.env)
    const nextEnd = answer.nextEnd === null ? null : Date.parse(answer.nextEnd)
    Object.assign(person, { env, names: Object.keys(env), isKnown: true, version, nextEnd, askedAt: at, failures: 0 })
    if (nextEnd !== null) this.later(person, nextEnd - this.now() + 500)
    this.writeFor(person)
    logEvent('own_secrets.fetch', { result: 'ok', person: person.id, names: person.names.length })
    if (answer.isHere === false) this.o.left?.(person.id)
  }

  private failed(person: Person, error: unknown): void {
    const status = error instanceof PlatformApiError ? error.status : null
    logEvent('own_secrets.fetch', { result: 'error', person: person.id, status, reason: said(error) }, 'warn')
    if (this.people.get(person.id) !== person || !this.isOn) return
    if (status === 404 || status === 400) {
      // It was switched off in this moment, or it is nobody that the platform knows
      Object.assign(person, { env: {}, names: [], isKnown: true, version: this.version, nextEnd: null, askedAt: this.now() })
      return this.writeFor(person)
    }
    // While the heartbeats say that nothing changed, what the last answer said is still right
    if (!this.isRight(person)) this.withdraw(person)
    this.later(person, AGAIN_MS[Math.min(person.failures++, AGAIN_MS.length - 1)]! * this.scale)
  }

  private later(person: Person, ms: number): void {
    clearTimeout(person.timer)
    // a day at most: a timer that is longer than 24 days would be over at once
    person.timer = setTimeout(() => void this.ask(person), Math.min(Math.max(10, ms), 86_400_000))
    person.timer.unref?.()
  }

  /** The names stay, so that a command can say what is missing. */
  private withdraw(person: Person): void {
    Object.assign(person, { env: {}, isKnown: false })
    this.writeFor(person)
  }

  private nothingHeard(): void {
    logEvent('own_secrets.withdrawn', { reason: 'nothing was heard from the platform', people: this.people.size }, 'warn')
    for (const person of this.people.values()) this.withdraw(person)
  }

  /** The switch is off, or the organisation allows none: a shell that is open loses them at its next prompt. */
  private takeBack(): void {
    for (const id of [...this.people.keys()]) this.dismiss(id)
    for (const place of this.places.values()) this.write(place)
  }

  private writeFor(person: Person): void {
    for (const place of this.places.values()) if (place.person === person.id) this.write(place)
  }
}

const said = (error: unknown): string => (error instanceof Error ? error.message.slice(0, 200) : 'error')
