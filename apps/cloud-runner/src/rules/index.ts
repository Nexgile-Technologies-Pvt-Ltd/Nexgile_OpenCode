/**
 * CTL-6 (#2386): the named sets of rules that hold for the work in this workspace (docs/cloud/rule-sets.md).
 *
 *   the platform → one signed answer → this module → `rule-sets/in-force` → the engine, for each chat and thread by what it comes from
 *
 * - `register` and each heartbeat say which version holds (`rulesVersion`; without one the switch is off, or the platform is older, and there are no rules).
 *   Another one is fetched (`runner.rules`), and so is the same one again after some hours: its signature is good for a day.
 * - It is kept beside the workspace, signed as it came, for a start at which the platform does not answer.
 * - What was known holds while the platform is away. After a day, and after an answer that was not genuine, all sets that are known count for everybody,
 *   because nobody can say any more who is in which group; and with no answer at all nothing is allowed.
 * - The platform hears which version is held, and which kinds of rules this version of the runner does not know.
 * - The rules for messages (CTL-13) come with them: `messagesOf` says which count for some work, for `../message-rules`. So does what the organisation says
 *   about plugins (CTL-14), for `../plugins`.
 */
import { readFileSync, rmSync } from 'node:fs'
import { RULES_ANSWER_MAX_BYTES, RULES_ANSWER_SECONDS, RULES_FRESH_SECONDS, RULES_ROUTE, RunnerRules, type RunnerRulesHeld } from '@nexgile/platform-client/internal'
import { type HeldRules, joinRules, whoSaysSo, HELD_KINDS, APPROVAL_ORDER } from '@nexgile/shared/rule-sets/join'
import { NO_RULES, type RulesInForce } from '@nexgile/shared/rule-sets/in-force'
import { atomicWriteJson } from '../atomic-json.ts'
import { logEvent } from '../log.ts'
import type { RulesList } from '../message-rules/protocol.ts'
import type { PlatformApi } from '../platform-api.ts'
import type { PluginRulesHere } from '../plugins/index.ts'
import { type AnswerContext, AnswerRefused, type GenuineAnswer, readAnswer } from './answer.ts'
import { gitHostsOf } from './git-hosts.ts'

export interface WorkspaceRulesOptions extends AnswerContext {
  api: Pick<PlatformApi, 'call'>
  token: () => string
  /** Where the answer is kept: a file that no command of an agent sees. */
  file: string
  /** The clone addresses of the workspace's repositories. */
  repositories: () => readonly string[]
  /** What belongs to the Git host of this installation (`gitHostsOf`). */
  besideGit?: Readonly<Record<string, readonly string[]>>
  /** What the work of a chat comes from (`SessionWork.from`). */
  comesFrom: (sessionId: string) => readonly string[]
  /** Whether each request to a model is looked at here, so that the rules for messages hold. */
  looksAtMessages?: () => boolean
  /** Something else holds from now on. */
  changed: () => void | Promise<void>
  /** How long a start waits for the platform before it goes on with what is kept. */
  startWaitMs?: number
  /** Only for tests: a disk that is full. */
  write?: typeof atomicWriteJson
  now?: () => number
}

/** The rules for messages that count for some work. */
export interface MessageRulesHere extends RulesList {
  contact: string
  excerpts: boolean
}
/** Nobody knows yet which rules there are, so nothing may go to a model. */
export const NOT_KNOWN_YET = 'not_known_yet'

/** Why all sets count for everybody, for the end of a sentence. */
const ALL_COUNT = {
  away: 'the platform has not answered for a day, so all sets of rules count',
  refused: 'the last rules that arrived were not genuine, so all sets of rules count',
} as const

const NOTHING_ALLOWED = {
  models: [], mode: 'safe', approvals: [...APPROVAL_ORDER], network: [], sources: [], skills: [], secrets: [], threadsAtOnce: 0, threadsADay: 0, mergeWhenReady: false, sharing: 'nobody', size: 'small', plugins: [], givenPlugins: [],
} as const satisfies { readonly [K in keyof Required<HeldRules>]: unknown }
const CLOSED: RulesInForce = { rules: structuredClone(NOTHING_ALLOWED) as unknown as HeldRules, saidBy: {}, because: 'this workspace has not got its rules yet, so nothing is allowed' }

/** The clocks of the two copies of the platform may differ a little. */
const CLOCKS_DIFFER_SECONDS = 60
/** The switch comes on while people work here: their work goes on as it is until the first answer is there. When none comes for so long, nothing is allowed any more. */
const FIRST_ANSWER_MS = 60_000

export class WorkspaceRules {
  private isOn = false
  /** When the switch was first seen on, until something holds. */
  private isComingSince: number | null = null
  private held: GenuineAnswer | null = null
  private isRefused = false
  /** The answer that holds and that could not be written down. */
  private notKept: string | null = null
  /** The version and unknown kinds that the platform heard of. */
  private told = ''
  private following: Promise<void> | null = null
  private joined = new Map<string, RulesInForce | null>()
  private messages = new Map<string, MessageRulesHere>()
  private oldAt: ReturnType<typeof setTimeout> | null = null
  private readonly now: () => number

  constructor(private readonly o: WorkspaceRulesOptions) {
    this.now = o.now ?? Date.now
  }

  /** For `setRulesOfSessions`. */
  readonly ofSession = (sessionId: string | null): RulesInForce | null => (this.isOn ? this.rulesFor(sessionId === null ? null : this.o.comesFrom(sessionId)) : null)
  readonly ofWork = (from: readonly string[]): RulesInForce | null => (this.isOn ? this.rulesFor(from) : null)

  /** CTL-13: what is looked for in the texts of this work. `null`: nothing. Work that nobody can name (`from` null) is looked at for everything. */
  messagesOf(from: readonly string[] | null): MessageRulesHere | typeof NOT_KNOWN_YET | null {
    if (!this.isOn) return null
    const { held } = this
    if (!held) return NOT_KNOWN_YET
    if (!held.messages) return null
    const at = this.whyAll() || from === null ? held.sets.map((_, place) => place) : setsFor(held, from)
    const which = `${held.version} ${at.join()}`
    let here = this.messages.get(which)
    if (!here) {
      const { rules, contact, exceptions, excerpts } = held.messages
      const counted = rules.filter(({ set }) => set === null || at.includes(set)).map(({ set: _, ...rule }) => rule)
      here = { key: Bun.hash(JSON.stringify([counted, exceptions])).toString(36), rules: counted, exceptions, contact, excerpts }
      this.messages.set(which, here)
    }
    return here.rules.length === 0 ? null : here
  }

  /** CTL-14: what the organisation says about plugins. */
  plugins(): PluginRulesHere {
    return !this.isOn ? null : this.held ? this.held.plugins : 'unknown'
  }
  /** Plugins that some set gives to the work that it holds for. */
  givenPlugins(): string[] {
    return this.isOn ? [...new Set(this.held?.sets.flatMap(({ rules }) => rules.givenPlugins ?? []))] : []
  }

  /** For the terminals of a chat: the rules of the chat, and those of the people who sit there. */
  atTerminal(sessionId: string, people: readonly string[]): RulesInForce {
    return this.ofWork([...this.o.comesFrom(sessionId), ...people.map((id) => `person:${id}`)]) ?? NO_RULES
  }

  /** Before any chat goes on. It waits a moment for the platform, and goes on with the answer that was kept, or with nothing allowed. */
  async begin(version: string | undefined): Promise<void> {
    if (version === undefined) {
      rmSync(this.o.file, { force: true })
      return
    }
    this.isOn = true
    await this.readFile()
    await Promise.race([this.onHeartbeat(version), Bun.sleep(this.o.startWaitMs ?? 10_000)])
    if (!this.held) logEvent('rules.held', { result: 'closed', version: null, sets: 0 }, 'warn')
  }

  /** Every answer of the heartbeat says the version, so what failed is tried again with the next one. */
  onHeartbeat(version: string | undefined): Promise<void> {
    this.following ??= this.follow(version).finally(() => { this.following = null })
    return this.following
  }

  stop(): void {
    if (this.oldAt) clearTimeout(this.oldAt)
    this.oldAt = null
  }

  private async follow(version: string | undefined): Promise<void> {
    if (version === undefined) return this.off()
    this.isComingSince ??= this.now()
    if (this.held?.version !== version || this.isRefused || this.ageSeconds() > RULES_FRESH_SECONDS) await this.fetch()
    else if (this.notKept !== null) this.keep(this.notKept)
    if (this.held?.version === version && !this.isRefused) await this.tell({ version, ...(this.held.unknown.length > 0 && { unknown: this.held.unknown.slice(0, 50) }), ...(this.held.messages && !this.held.messages.isPart && this.o.looksAtMessages?.() && { messages: true as const }), ...(this.held.plugins && this.held.plugins !== 'unknown' && { plugins: this.held.plugins.stamp }) })
    if (this.isOn || this.now() - this.isComingSince < FIRST_ANSWER_MS) return
    this.isOn = true
    this.isOther('closed')
  }

  private off(): void {
    this.isComingSince = null
    if (!this.isOn) return
    this.isOn = false
    this.held = null
    this.notKept = null
    this.isRefused = false
    this.told = ''
    this.stop()
    rmSync(this.o.file, { force: true })
    this.isOther('off')
  }

  private async fetch(): Promise<void> {
    try {
      const { answer: signed } = await this.o.api.call({ method: 'GET', route: RULES_ROUTE, token: this.o.token(), schema: RunnerRules })
      const answer = await readAnswer(signed, this.o)
      if (!answer) return
      if (answer.iat + RULES_ANSWER_SECONDS < this.now() / 1000 || (this.held && answer.iat + CLOCKS_DIFFER_SECONDS < this.held.iat)) throw new AnswerRefused('too_old')
      this.keep(signed)
      this.take(answer)
    } catch (error) {
      if (!(error instanceof AnswerRefused)) {
        logEvent('rules.answer', { result: 'failed', reason: error instanceof Error ? error.message.slice(0, 200) : String(error) }, 'warn')
        return
      }
      logEvent('rules.answer', { result: 'refused', reason: error.refusal }, 'error')
      if (!this.isRefused) {
        this.isRefused = true
        this.isOther('refused')
      }
      await this.tell({ version: this.held?.version ?? 'none', refused: error.refusal })
    }
  }

  /**
   * For the next start. On a full disk the new rules hold all the same, else filling the disk would be a way around them; the ones before go, so that a start
   * without the platform begins with nothing allowed instead of with them. Each heartbeat tries again.
   */
  private keep(signed: string): void {
    try {
      (this.o.write ?? atomicWriteJson)(this.o.file, { answer: signed })
      this.notKept = null
    } catch (error) {
      if (this.notKept === null) logEvent('rules.held', { result: 'not_kept', reason: error instanceof Error ? error.message.slice(0, 200) : String(error) }, 'error')
      this.notKept = signed
      rmSync(this.o.file, { force: true })
    }
  }

  private take(answer: GenuineAnswer): void {
    const isSame = this.held?.version === answer.version && !this.whyAll()
    this.held = answer
    this.isRefused = false
    this.watchAge()
    if (isSame) return
    if (answer.messages?.isPart) logEvent('rules.answer', { result: 'not_all_known', kinds: 'messages' }, 'warn')
    if (answer.unknown.length > 0) logEvent('rules.answer', { result: 'not_all_known', kinds: answer.unknown.join(',') }, 'warn')
    this.isOther('taken')
  }

  private isOther(result: string): void {
    this.joined.clear()
    this.messages.clear()
    if (result !== 'off') this.isOn = true
    logEvent('rules.held', { result, version: this.held?.version ?? null, sets: this.held?.sets.length ?? 0 })
    void Promise.resolve(this.o.changed()).catch((error: unknown) => { logEvent('rules.held', { result: 'not_all_told', reason: error instanceof Error ? error.message.slice(0, 200) : String(error) }, 'error') })
  }

  /** The platform hears each thing once; when it does not, with the next heartbeat. */
  private async tell(body: RunnerRulesHeld): Promise<void> {
    const said = JSON.stringify(body)
    if (said === this.told) return
    try {
      await this.o.api.call({ method: 'POST', route: `${RULES_ROUTE}/held`, token: this.o.token(), body })
      this.told = said
    } catch (error) {
      logEvent('rules.answer', { result: 'platform_not_told', reason: error instanceof Error ? error.message.slice(0, 200) : String(error) }, 'warn')
    }
  }

  private async readFile(): Promise<void> {
    let kept: string
    try {
      kept = readFileSync(this.o.file, 'utf8')
    } catch {
      return // the first start
    }
    try {
      const { answer: signed } = RunnerRules.parse(JSON.parse(kept.length > RULES_ANSWER_MAX_BYTES * 1.1 ? '{}' : kept))
      const answer = await readAnswer(signed, this.o)
      if (answer) this.take(answer)
    } catch (error) {
      const reason = error instanceof AnswerRefused ? error.refusal : 'changed'
      // The disk of a thread's machine is a copy of its workspace's, with the answer that was meant for that one
      logEvent('rules.answer', { result: 'refused', from: 'file', reason }, reason === 'other_workspace' ? 'info' : 'error')
    }
  }

  private ageSeconds(): number {
    return this.held ? this.now() / 1000 - this.held.iat : Infinity
  }

  private watchAge(): void {
    this.stop()
    const left = (RULES_ANSWER_SECONDS - this.ageSeconds()) * 1000
    if (left <= 0) return
    this.oldAt = setTimeout(() => { this.isOther('away') }, left + 1_000)
    this.oldAt.unref()
  }

  private whyAll(): string | null {
    return this.isRefused ? ALL_COUNT.refused : this.held && this.ageSeconds() > RULES_ANSWER_SECONDS ? ALL_COUNT.away : null
  }

  private rulesFor(from: readonly string[] | null): RulesInForce | null {
    const { held } = this
    if (!held) return CLOSED
    const why = this.whyAll()
    const at = why ? held.sets.map((_, place) => place) : setsFor(held, from)
    const key = `${why ? 'all' : ''}${at.join()}`
    let joined = this.joined.get(key)
    if (joined === undefined) {
      joined = join(at.flatMap((place) => held.sets[place] ?? []), why)
      this.joined.set(key, joined)
    }
    if (!joined?.rules.network) return joined
    return { ...joined, rules: { ...joined.rules, network: [...joined.rules.network, ...gitHostsOf(this.o.repositories(), this.o.besideGit)] } }
  }
}

/** By their place in `sets`, each once and in order. `from` null: for the workspace itself. */
export function setsFor({ here, people, tasks, automations, doors, owner }: Pick<GenuineAnswer, 'here' | 'people' | 'tasks' | 'automations' | 'doors' | 'owner'>, from: readonly string[] | null): number[] {
  const at = new Set(here.map(({ set }) => set))
  const lists = new Map([['person', people], ['task', tasks], ['automation', automations], ['door', doors]])
  const add = (list: ReadonlyArray<{ id: string; sets: readonly number[] }>, id: string) => { for (const set of list.find((one) => one.id === id)?.sets ?? []) at.add(set) }
  // Whoever is behind work that nobody known asked for is the owner of the workspace
  const all = from === null || from.some((one) => one.startsWith('person:')) ? from ?? [] : [...from, `person:${owner}`]
  for (const one of all) {
    const colon = one.indexOf(':')
    const id = one.slice(colon + 1)
    const list = lists.get(one.slice(0, colon))
    if (list) add(list, id)
  }
  return [...at].sort((a, b) => a - b)
}

function join(sets: GenuineAnswer['sets'], why: string | null): RulesInForce | null {
  const all = sets.map(({ rules }) => rules)
  const rules = joinRules(all)
  const kinds = HELD_KINDS.filter((kind) => rules[kind] !== undefined)
  if (kinds.length === 0) return null
  return { rules, saidBy: Object.fromEntries(kinds.map((kind) => [kind, whoSaysSo(kind, all).map((at) => sets[at]!.name)])), ...(why && { because: why }) }
}
