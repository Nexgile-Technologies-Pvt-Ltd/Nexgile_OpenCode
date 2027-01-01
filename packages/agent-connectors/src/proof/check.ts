/**
 * Tries a connection with the account that it has: each thing that reads, each change on something that the check has made itself, each start, and takes
 * everything away again (RDY-3, docs/agents/check-a-connection.md). What to do in which order says the round of the system;
 * this is whoever does it, through the doors that it gets (`doors.ts`).
 *
 * - Nothing but its own: a change goes out only when it names something that this check has made, or carries its mark.
 * - Nothing is lost: what will be made is written into the journal first. Whatever ends the program, the next start takes it away (`takenAway`).
 * - Nothing private: what comes out names fields, kinds of values, numbers of statuses and codes of ours. No value, no address, no words of the system.
 */
import { durationMs } from '@nexgile/agent-spec/schema'
import type { Json, JsonObject } from '../json.ts'
import type { ActionDescription, AppDescription } from '../schema/index.ts'
import { attemptOf } from '../testing/attempt.ts'
import { Around } from './around.ts'
import { type Copy, isKnown, unlikeCopy } from './copy.ts'
import type { Account, Doors, DoorsOf, Heard, Order, Outcome, OwnFile, Seen } from './doors.ts'
import { type Checked, type CheckReport, type Difference, type LeftBehind, together, type Why } from './results.ts'
import { type Act, type Asks, type Here, type JsonLike, lacks, type Look, missing, needsOf, type PersonDoes, type Round, type StepHow, unlike } from './round.ts'

/** Something that the check makes, as it stands in the journal: enough to find it again and to take it away after a sudden end. */
export interface Made {
  action: string
  /** "Nexgile check 4711 a task" */
  name: string
  /** What the system calls it. */
  at: string | null
  input: JsonObject
  /** Null: it was asked for, and nobody has seen an answer. */
  output: Json | null
  isDone: boolean
  /** A person may have made it at our word, and nobody has seen it yet. */
  isMaybe?: true
  /** When it was asked for. A system may need a while until it shows it. */
  asked: string
  attemptId: string
  key: string | null
  memory: JsonObject | null
  /** What was shown before the yes, for so long as nobody has seen an answer: whoever asks once more needs the same yes. */
  agreed?: Json
  /** What goes along, in base64, for so long as nobody has seen an answer: whoever asks once more has to send the same. */
  files?: ReadonlyArray<Omit<OwnFile, 'data'> & { data: string }>
}
export interface Journal {
  /** Comes back when it is kept. All that stands is there each time, the oldest first. */
  write(made: readonly Made[]): Promise<void>
}

export interface CheckOptions {
  app: AppDescription
  round: Round
  /** Null: there is nothing to hold the answers against, such as while the copy itself is asked. */
  copy: Copy | null
  doors: DoorsOf
  now?: () => Date
  sleep?: (ms: number) => Promise<void>
  /** It stands behind "Nexgile check". */
  number: number
  /** `lasts`: what nobody can take away again. */
  may: { changes: boolean; lasts: boolean }
  given?: Readonly<Record<string, string>>
  journal: Journal
  /** Ends the check after the call that runs. What was made is taken away all the same. */
  signal?: AbortSignal
  /** Ends it at once: what is left then stays, and the report names it. */
  now_or_never?: AbortSignal
  tell?(said: Said): void
  /** Asks somebody to do something over there, and comes back at once: true when they will. Without it, nobody sits there. */
  person?(does: PersonDoes): Promise<boolean>
  hears?(heard: Heard): void
  ended?(name: string, end: string): void
  /** An answer that takes longer is told. */
  slowMs?: number
  /** So long one step waits for a system that is away or takes no more calls. */
  patienceMs?: number
}
/** What happens, for whoever looks on. */
export type Said = { kind: 'begins'; name: string } | { kind: 'ended'; result: Checked } | { kind: 'waits'; why: 'busy' | 'away' | 'late'; ms: number } | { kind: 'takes_away'; name: string }
  /** Whoever was asked to do something over there needs to do nothing more: it is there, or nobody waits for it any longer. */
  | { kind: 'looked_for'; name: string; isThere: boolean }
  /** What we and the system say about a no. It can hold anything, so it is only for whoever sits in front of the screen, and never for a report. */
  | { kind: 'no'; name: string; words: string }

const CALL_MS = 60_000
const CHANGE_MS = 120_000
const SLOW_MS = 10_000
const PATIENCE_MS = 10 * 60_000
const MOST_ENTRIES = 20
/** When a system is asked again for what it does not show yet. */
const PAUSES_MS = [1_000, 2_000, 4_000, 8_000, 10_000]
/** The same for one that is away, or takes no more calls. */
const WAITS_MS = [5_000, 10_000, 20_000, 40_000, 60_000]
/** So often something that breaks over there is tried once more. */
const MOST_BROKEN = 3
/** So much longer than allowed somebody still looks, to say how late it is. */
const MOST_LATE = 3
const LEAST_LATE_MS = 30_000
/** Three no to the sign-in in a row: the account is not let in any more. */
const MOST_NOT_LET_IN = 3
/** So long somebody has for what they are asked to do. */
const PERSON_MS = 10 * 60_000

/** Somebody wants it to end. */
class Ended extends Error {
  constructor(readonly why: Why) { super(why) }
}

const REFUSED_RIGHTLY: Readonly<Record<string, Why>> = { right_missing: 'right_missing', not_allowed: 'right_missing', person_needed: 'person_needed', action_not_allowed: 'settings', start_not_allowed: 'settings', value_not_allowed: 'settings', not_with_this_sign_in: 'other_sign_in' }
const IS_AWAY = new Set(['timeout', 'connection_lost', 'not_reachable', 'system_away', 'settings_away', 'no_settings'])
const NOT_LET_IN = new Set(['sign_in_needed', 'no_person_access'])
/** Nobody can look any more, so waiting brings nothing. */
const isShut = (found: Seen): boolean => found.kind === 'not_known' && NOT_LET_IN.has(found.code)
const PLAN_STATUS = 402

type Done = Extract<Outcome, { kind: 'done' }>

const lengthOf = (duration: string): number => durationMs(duration) ?? 0
/** Of an account that takes no more calls for now, in a minute or in a day. */
const isBusy = (code: string): boolean => code === 'too_many_calls' || code === 'day_used_up'
/** Whether a no with this code goes away by itself. */
export const waitsFor = (code: string): 'busy' | 'away' | null => (isBusy(code) ? 'busy' : IS_AWAY.has(code) ? 'away' : null)
interface Judged { state: Checked['state']; why: Why | null; about?: string | null; differences: Difference[]; output: any; end: string; isOnlyAsked?: true }

export class Check {
  private readonly doors: Doors
  private readonly results = new Map<string, Checked>()
  private readonly files = new Map<string, OwnFile>()
  /** Everything that was made and still stands, the oldest first. */
  private made: Made[] = []
  /** What could not be taken away. It stays in the journal, so that the next check tries it once more. What nobody can take away stays there until somebody has been told. */
  private readonly stays: Made[] = []
  /** What carries our mark or came from our own things: only this may be changed. */
  private readonly own = new Set<string>()
  private readonly seen = new Set<string>()
  private readonly remembered = new Map<string, JsonObject | null>()
  private heard: Heard[] = []
  private slowest: { ms: number } = { ms: 0 }
  private count = 0
  private countMade = 0
  private countAway = 0
  private notLetIn = 0
  /** The system was away, or took no more calls, for as long as somebody waits for it. */
  private isGivenUp = false
  /** When it was asked the last time, by `clock`. How long the answer itself took says nothing about how late something is there. */
  private asked = 0
  /** For so long the check has waited for a system that was away or took no more calls. */
  private held = 0
  private readonly left: LeftBehind[] = []
  /** For the wait and the look at the end nobody is stopped any more. */
  private isTidying = false
  private began = 0

  /**
   * Of this start of the program. A system that knows our keys takes one that it has heard already for the same change, says yes and does nothing: whoever
   * takes things away after a sudden end must not say the keys of the check that has made them.
   */
  private readonly series: string
  readonly mark: string
  private readonly slug: string
  private readonly now: () => Date
  private readonly sleep: (ms: number) => Promise<void>

  constructor(private readonly options: CheckOptions) {
    const { app, round, now = () => new Date(), number } = options
    this.now = now
    // whoever stops it does not wait for the end of a pause. What was made is taken away with all the time that it needs
    this.sleep = options.sleep ?? ((ms) => pause(ms, ...[options.now_or_never, this.isTidying ? undefined : options.signal].filter((one) => one !== undefined)))
    this.series = now().getTime().toString(36)
    this.mark = `Nexgile check ${number}`
    this.slug = `nexgile-check-${number}`
    this.app = withTidies(app, round)
    this.doors = options.doors({
      app: this.app, own: Object.keys(round.tidies ?? {}), files: this.files, took: (ms) => { this.slowest.ms = Math.max(this.slowest.ms, ms) },
      hears: (heard) => {
        this.heard.push(heard)
        options.hears?.(heard)
      },
    })
    // what a person has named for the check, they have allowed
    for (const one of leavesOf(options.given ?? {})) this.own.add(one)
  }
  private readonly app: AppDescription

  /** `isPatient`: a system that is away, or takes no more calls, is waited for, as with everything else. */
  async account({ isPatient = false } = {}): Promise<Account> {
    if (!isPatient) return this.doors.account()
    let said: Account = { ok: false, code: 'stopped', message: '' }
    const ask = async (): Promise<Outcome> => {
      said = await this.doors.account()
      return said.ok ? { kind: 'done', output: null } : { kind: 'refused', code: said.code, message: said.message }
    }
    await this.patiently(ask).catch((error: unknown) => { if (!(error instanceof Ended)) throw error })
    return said
  }

  async run(account: Extract<Account, { ok: true }>, more: { isProgram: boolean; settings: Readonly<Record<string, string>> }): Promise<CheckReport> {
    const { round, signal, may } = this.options
    this.began = this.now().getTime()
    this.note({ kind: 'account', name: 'account', state: 'works', why: null, about: null, differences: [], ms: null, times: 1 })
    let why: Why = 'not_reached'
    try {
      // what a round makes it cannot find when it may make nothing. So it looks at what is there
      await this.going(() => (may.changes ? round.run(this.here(account, more)) : this.looksAround(account, more.isProgram)))
    } catch (error) {
      if (!(error instanceof Ended)) throw error
      why = error.why
    }
    await this.tidied()
    this.fill(why)
    return this.report(signal?.aborted === true)
  }

  /** Takes away what a check before this one has made, when it came to a sudden end. */
  async takenAway(made: readonly Made[]): Promise<{ takenAway: number; left: LeftBehind[] }> {
    this.made = structuredClone(made) as Made[]
    for (const one of this.made) {
      this.owns(one.output, one.input)
      for (const { data, ...file } of one.files ?? []) this.files.set(file.id, { ...file, data: Uint8Array.fromBase64(data) })
    }
    await this.tidied()
    return { takenAway: this.countAway, left: this.left }
  }

  /** What stands so far, for whoever keeps it while the check runs. */
  report(isStopped = false): CheckReport {
    const { app, may } = this.options
    const order = ['account', ...Object.keys(app.actions), ...Object.keys(app.starts ?? {}), ...Object.keys(app.choices ?? {})]
    const results = [...this.results.values()].sort((a, b) => KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind) || order.indexOf(a.name) - order.indexOf(b.name))
    return {
      system: app.id, version: versionOf(app), day: new Date(this.began).toISOString().slice(0, 10), ms: this.now().getTime() - this.began, isWhole: may.changes, isStopped,
      results, made: this.countMade, takenAway: this.countAway, left: this.left,
    }
  }

  // ---- what a round can do

  private here(account: { name: string; id: string }, { isProgram, settings }: { isProgram: boolean; settings: Readonly<Record<string, string>> }): Here {
    const { may, given = {} } = this.options
    const { mark, now } = this
    const today = now()
    const dayOf = (time: number) => new Date(time).toISOString().slice(0, 10)
    const quarter = 15 * 60_000
    return {
      account, isProgram, settings, mark, system: this.app.id,
      mail: (word) => `${this.slug}-${word}@example.com`,
      given: (name) => (given[name] ?? '').trim() || missing({ why: 'not_told', about: name }),
      name: (words) => `${mark} ${words}`,
      day: (days) => dayOf(today.getTime() + days * 86_400_000),
      at: (minutes) => new Date(Math.ceil((today.getTime() + minutes * 60_000) / quarter) * quarter).toISOString().replace('.000Z', 'Z'),
      file: (name, type, content, link) => (lacks(link) === null ? this.file(name, type, content, link) : link),
      read: (action, input, how) => this.step('action', action, [input, how?.has], () => this.reads(action, input, how)),
      make: async (action, input, how) => {
        if (!may.changes) return this.not(action, 'not_allowed')
        const lasts = this.options.round.lasts?.includes(action) === true
        if (lasts === Object.hasOwn(this.options.round.back, action)) throw new Error(`The round has to say of "${action}" either how it is taken away, or that it lasts.`)
        return this.orUndone(input, lasts && !may.lasts ? await this.not(action, 'lasts') : await this.step('action', action, input, () => this.makes(action, input, how)))
      },
      change: async (action, input, how) => {
        if (!may.changes) return this.not(action, 'not_allowed')
        return this.orUndone(input, await this.step('action', action, input, async () => {
          this.guard(action, input)
          const judged = await this.changes(action, input, how)
          this.owns(judged.output, input)
          return judged.end === 'bad_input' && how?.elseMissing ? { ...judged, state: 'not_tried', why: 'thing_missing', about: how.elseMissing, differences: [] } : judged
        }))
      },
      ours: (found, field) => {
        if (lacks(found)) return found
        if (!leavesOf(found).some((one) => one.includes(mark) || one.includes(this.slug))) throw new Error(`The round says that a "${field}" is its own, and nothing in it says so.`)
        this.own.add(found[field])
        return found[field]
      },
      gone: async (output) => {
        const at = this.made.findLastIndex((one) => one.isDone && JSON.stringify(one.output) === JSON.stringify(output))
        if (lacks(output) || at === -1) return
        this.made.splice(at, 1)
        this.countAway++
        await this.keep()
      },
      before: async (name, chosen) => {
        if (!may.changes) return
        await this.step('start', name, chosen, () => this.tellsBefore(name, chosen), true)
      },
      start: (name, chosen, finds, how) => this.step('start', name, [chosen, finds], () => this.tells(name, chosen, finds, how)),
      choices: (of, within = {}, how) => this.step('choice', of, [within, how?.has], () => this.toChoose(of, within, how)),
      // a kind that the company has made has a number or a name of its own, and neither belongs into a report
      fields: (kind) => this.step('fields', kind === 'kinds' || Object.hasOwn(this.app.fields_of?.kinds ?? {}, String(kind)) ? kind : 'one of its own', { kind }, () => this.fieldsOf(kind)),
      refused: async (action, input, code) => {
        const isChange = this.actionOf(action).changes
        if (isChange && !may.changes) return void (await this.not(action, 'not_allowed'))
        await this.step('action', action, input, () => this.refuses(action, input, code), true)
      },
      skip: (actions, why, about) => {
        for (const name of actions) if (!this.results.has(keyOf('action', name))) this.note(untried('action', name, why, about))
      },
      pick: (list, is, what) => {
        const entries = Array.isArray(list) ? list : []
        const found = entries.find(is)
        const lack = lacks(list)
        return found ?? missing(lack ?? { why: 'thing_missing', about: what })
      },
      part: (steps) => this.going(steps),
      person: (name, does, is) => this.asksPerson(name, does, is),
      wait: (seconds) => this.waits(seconds * 1_000),
    }
  }

  private async asksPerson(name: string, does: PersonDoes, is: (found: any) => boolean = () => true): Promise<any> {
    const lack = lacks(does)
    if (lack) return missing(lack)
    if (!this.options.may.changes) return missing({ why: 'not_allowed', about: null })
    // it stands in the journal before anybody does it: when the check ends meanwhile, it is looked for
    const made: Made = { action: name, name: this.mark, at: null, input: {}, output: null, isDone: false, isMaybe: true, asked: this.now().toISOString(), attemptId: '', key: null, memory: null }
    this.made.push(made)
    await this.keep()
    const unseen = missing({ why: 'not_done', about: name })
    if (!(await this.options.person?.(does))) {
      this.made = this.made.filter((one) => one !== made)
      await this.keep()
      return unseen
    }
    const began = this.now()
    made.asked = began.toISOString()
    await this.keep()
    // what is missing says yes to every question. So nothing is found where somebody may not look: else a thing of another person would count as ours
    let unread: string | null = null
    const asks = this.asksFor(async (action, input, how) => {
      const output = await this.step('action', action, [input, how?.has], () => this.reads(action, input, how))
      if (!lacks(output)) return output
      unread = action
      throw new Unseen()
    })
    let found: any
    try {
      while (this.now().getTime() < began.getTime() + PERSON_MS) {
        found = (await this.brought(name, asks)).find(is)
        if (found !== undefined) break
        await this.waits(5_000)
      }
    } catch (error) {
      if (!(error instanceof Unseen)) throw error
    } finally {
      this.options.tell?.({ kind: 'looked_for', name, isThere: found !== undefined })
    }
    if (found === undefined) return unread === null ? unseen : missing({ why: 'before', about: unread })
    this.sawBrought(made, found)
    await this.keep()
    return found
  }
  private asksFor(read: Here['read']): Asks {
    const today = this.now().getTime()
    return { read, mark: this.mark, seen: new Set(), at: (minutes) => new Date(today + minutes * 60_000).toISOString() }
  }
  /** What persons have made at our word and does not stand among our things yet. */
  private async brought(name: string, asks: Asks): Promise<any[]> {
    const all = await this.options.round.finds![name]!(asks)
    const known = new Set([...this.stays, ...this.made].map(({ at }) => at))
    return Array.isArray(all) ? all.filter((one) => !lacks(one) && !known.has(addressIn(one))) : []
  }
  private sawBrought(made: Made, found: Json): void {
    Object.assign(made, { output: found, at: addressIn(found), name: nameIn(found, this.mark), isDone: true, isMaybe: undefined })
    // they did it for this check. A word such as "paid" or "eur" names nothing of theirs
    for (const one of leavesOf(found)) if (/\d/.test(one)) this.own.add(one)
    this.countMade++
  }

  /** Runs steps to their end. An answer that has not what the round takes from it ends only these. */
  private async going(steps: () => Promise<void>): Promise<void> {
    try {
      await steps()
    } catch (error) {
      if (!(error instanceof TypeError)) throw error
      this.wasOdd = true
    }
  }
  private wasOdd = false

  private async step(kind: Checked['kind'], name: string, wants: unknown, work: () => Promise<Judged>, isSilent = false): Promise<any> {
    if (this.options.signal?.aborted) throw new Ended('stopped')
    const lack = lacks(wants)
    if (lack) {
      this.note(untried(kind, name, lack.why, lack.about))
      return missing(lack)
    }
    this.heard = []
    this.slowest = { ms: 0 }
    this.options.tell?.({ kind: 'begins', name })
    let judged = await work()
    // whoever ends it at once has cut this step too, so nothing of it says anything about the system
    if (this.options.now_or_never?.aborted && judged.end !== 'done') throw new Ended('stopped')
    if (judged.state === 'differs' && judged.end !== 'done' && this.isMoot(wants)) judged = { ...judged, state: 'not_tried', why: 'before', differences: [] }
    const { app, slowMs = SLOW_MS } = this.options
    const differences = [...judged.differences, ...(judged.state === 'not_tried' ? [] : this.compared())]
    if (this.slowest.ms > slowMs) differences.push({ what: 'slow', line: this.heard.at(-1)?.line ?? null, at: null, ours: secondsOf(slowMs), theirs: secondsOf(this.slowest.ms) })
    const news = differences.filter((one) => !isKnown(app.id, name, one))
    const state = judged.state === 'not_tried' ? 'not_tried' : news.length > 0 ? 'differs' : judged.state === 'differs' ? 'works' : judged.state
    this.note({ kind, name, state, why: state === 'refused' || state === 'not_tried' ? judged.why : null, about: judged.about ?? null, differences: news, ms: this.slowest.ms, times: 1, ...(judged.isOnlyAsked && { isOnlyAsked: true }) })
    this.options.ended?.(name, judged.end)
    if (NOT_LET_IN.has(judged.end)) {
      if (++this.notLetIn >= MOST_NOT_LET_IN) throw new Ended('sign_in')
    } else if (judged.end === 'done') this.notLetIn = 0
    if (judged.output === undefined && !isSilent) return missing({ why: 'before', about: name })
    return judged.output
  }
  /** For each of our own things the change that came last, by the numbers in what it was asked with. */
  private readonly last = new Map<string, string>()
  /** Of our own things, those with which something was to be done that nobody did. They look other than the round thinks, and that says nothing about the system. */
  private readonly undone = new Set<string>()
  private orUndone(input: JsonObject, output: any): any {
    if (lacks(output)) for (const one of leavesOf(input)) if (this.own.has(one) || one.includes(this.mark) || one.includes(this.slug)) this.undone.add(one)
    return output
  }
  private isMoot = (...about: unknown[]): boolean => this.undone.size > 0 && about.some((one) => leavesOf(one).some((leaf) => this.undone.has(leaf)))

  private async not(action: string, why: Why): Promise<any> {
    if (this.options.signal?.aborted) throw new Ended('stopped')
    this.note(untried('action', action, why))
    return missing({ why, about: null })
  }

  private isOwn = (action: string): boolean => Object.hasOwn(this.options.round.tidies ?? {}, action)
  private note(one: Checked): void {
    // what only the check does stands in no catalogue, and nobody asks whether it works
    if (one.state === 'works' && one.kind === 'action' && this.isOwn(one.name)) return
    const key = keyOf(one.kind, one.name)
    const before = this.results.get(key)
    // that it was not tried in one way says nothing when it was in another
    const now = before ? together(before, one) : one
    this.results.set(key, now)
    this.options.tell?.({ kind: 'ended', result: now })
  }
  /** What the round did not come to. */
  private fill(why: Why): void {
    const { app } = this.options
    const reason: Why = why === 'not_reached' && this.wasOdd ? 'odd' : why
    for (const [kind, names] of [['action', app.actions], ['start', app.starts ?? {}], ['choice', app.choices ?? {}]] as const) {
      for (const name of Object.keys(names)) if (!this.results.has(keyOf(kind, name))) this.note(untried(kind, name, reason))
    }
  }

  // ---- what is there already

  /** Everything that reads, on what the account has. */
  private async looksAround(account: { name: string; id: string }, isProgram: boolean): Promise<void> {
    const { app, given = {}, round: { there = {}, mailboxIn = '' } } = this.options
    const around = new Around(given, account, this.now().getTime())
    // a program has no mailbox, so each call says whose
    const whose = ({ input: { properties } }: { input: { properties: object } }): JsonObject => (isProgram && given.mailbox !== undefined && Object.hasOwn(properties, mailboxIn) ? { [mailboxIn]: given.mailbox } : {})
    const open: Array<() => Promise<boolean>> = [
      ...Object.entries(app.choices ?? {}).map(([of, { within = {} }]) => () => this.oneOf(around.withinFor(within), 'choice', of, async (one) => {
        const judged = await this.toChoose(of, one)
        if (judged.end === 'done') around.seesChoices(of, one, judged.output)
        return judged
      })),
      ...(app.fields_of && !app.fields_of.by_name ? (app.fields_of.kinds ? Object.keys(app.fields_of.kinds) : ['kinds']).map((kind) => () => this.oneOf([{}], 'fields', kind, () => this.fieldsOf(kind))) : []),
      ...Object.entries(app.actions).filter(([, { changes }]) => !changes).map(([name, action]) => () => this.oneOf(around.inputsFor(action, there[name]), 'action', name, async (input) => {
        const look = (one: JsonObject) => this.reads(name, { ...whose(action), ...one }, { limit: FEW_ENTRIES })
        let [judged, said] = [await look(input), input]
        for (const more of this.isOurs(judged) ? around.narrower(action, there[name], input) : []) {
          const other = await look(more)
          if (this.isOurs(other)) continue
          ;[judged, said] = [other, more]
          // it may have found nothing with this
          if (other.end !== 'done' || !Array.isArray(other.output) || other.output.length > 0) break
        }
        if (judged.end === 'done') around.sees(judged.output, said)
        return judged
      })),
      ...Object.entries(app.starts ?? {}).map(([name, start]) => () => this.oneOf(around.inputsFor(start, there[name]), 'start', name, (chosen) => this.tells(name, { ...whose(start), ...chosen }, null))),
    ]
    // what one of them shows, another one needs
    for (let isNews = true; isNews; ) {
      isNews = false
      for (const [at, step] of open.entries()) if (step !== DONE && (await step())) [open[at], isNews] = [DONE, true]
    }
    const missing = (kind: Checked['kind'], names: string[]) => { for (const name of names) if (!this.results.has(keyOf(kind, name))) this.note(untried(kind, name, 'thing_missing')) }
    missing('choice', Object.keys(app.choices ?? {}))
    missing('action', Object.keys(app.actions).filter((name) => !app.actions[name]!.changes))
    missing('start', Object.keys(app.starts ?? {}))
    for (const [name, { changes }] of Object.entries(app.actions)) if (changes) this.note(untried('action', name, 'not_allowed'))
  }
  /** A no that comes from us and not from over there: we want to hear what to look for, or this workbook has no table. */
  private isOurs({ end }: Judged): boolean {
    return end === 'bad_input' && this.heard.every(({ status }) => status < 400)
  }
  /** The first of these ways that works says how it is. False: nobody knows yet with what to ask. */
  private async oneOf<Input extends JsonObject>(ways: readonly Input[], kind: Checked['kind'], name: string, work: (input: Input) => Promise<Judged>): Promise<boolean> {
    if (ways.length === 0) return false
    await this.step(kind, name, null, async () => {
      let said: Judged | null = null
      for (const input of ways.slice(0, MOST_WAYS)) {
        this.heard = []
        const judged = await work(input)
        // it may be of another kind, or gone since
        const isMissing = judged.end === 'not_found' || this.isOurs(judged) || (judged.end === 'bad_input' && this.heard.at(-1)?.status === 404)
        if (judged.end === 'done' && Array.isArray(judged.output) && judged.output.length === 0) {
          said = judged
          continue
        }
        if (judged.end === 'done' || judged.why === 'sign_in' || judged.why === 'busy' || judged.why === 'away') return judged
        // what the first one says that is no gap counts
        if (!said || said.why === 'thing_missing') said = isMissing ? { ...judged, state: 'not_tried', why: 'thing_missing', differences: [] } : judged
      }
      return said!
    }, true)
    return true
  }

  // ---- the kinds of steps

  private async reads(action: string, input: JsonObject, { has, within, limit, holds }: StepHow = {}): Promise<Judged> {
    const wanted = has ?? undefined
    const patience = within === undefined ? 0 : lengthOf(within)
    const began = this.clock()
    for (let time = 0; ; time++) {
      const outcome = await this.patiently(() => this.doors.read(this.callOf(action, input, limit)))
      // a question for the end of something that is not over yet: it is asked again, as in a run
      if (outcome.kind !== 'done' && outcome.code === 'still_at_work' && this.asked - began < patience) {
        await this.waitsForIt(time)
        continue
      }
      if (outcome.kind !== 'done') return this.judge(outcome, action)
      this.sees(outcome.output)
      const wrong = unlike(outcome.output, wanted) ?? (holds === undefined || (await holdsWords(outcome, holds)) ? null : 'file')
      const took = this.asked - began
      if (wrong !== null && took >= patience && this.isMoot(input, outcome.output, has, needsOf(has))) return good(outcome.output)
      if (wrong === null) return { ...good(outcome.output), ...(patience > 0 && took > patience && { state: 'differs' as const, differences: [{ what: 'late' as const, line: null, at: null, ours: secondsOf(patience), theirs: secondsOf(took) }] }) }
      if (took >= (patience === 0 ? 0 : Math.max(patience * MOST_LATE, LEAST_LATE_MS))) return { ...good(outcome.output), state: 'differs', differences: [{ what: 'result', line: null, at: wrong || null, ours: '', theirs: '' }] }
      await this.waitsForIt(time)
    }
  }

  private async makes(action: string, input: JsonObject, how: StepHow = {}): Promise<Judged> {
    if (how.unnamed === undefined) this.guard(action, input)
    // what the system says in the middle is the only way to find a thing whose answer never comes, so it stands in the journal before the next request goes
    const call = this.callOf(action, input, undefined, async (known) => {
      made.memory = known
      await this.keep()
    })
    const made: Made = { action, name: nameIn(input, this.mark), at: null, input, output: null, isDone: false, asked: this.now().toISOString(), attemptId: call.attemptId!, key: call.key, memory: null, files: this.filesOf(input) }
    // nobody can lose what stands here
    this.made.push(made)
    await this.keep()
    const judged = await this.changes(action, input, how, call, async (agreed) => {
      made.agreed = agreed
      await this.keep()
    })
    if (judged.end === 'done') {
      Object.assign(made, { output: judged.output as Json, isDone: true, at: addressIn(judged.output), files: undefined, agreed: undefined })
      this.countMade++
      this.owns(judged.output, input)
      if (isNothing(this.backOf(made))) this.made.pop()
    } else if (judged.end !== 'not_known') this.made.pop()
    await this.keep()
    return judged
  }

  private async changes(action: string, input: JsonObject, { has, isUnseen }: StepHow = {}, call = this.callOf(action, input), agrees?: (to: Json) => Promise<void>): Promise<Judged> {
    const description = this.actionOf(action)
    if (description.shows) {
      const shown = await this.patiently(() => this.doors.shows(call))
      if (shown.kind !== 'done') return this.judge(shown, action)
      await agrees?.(shown.output)
      call = { ...call, agreed: shown.output }
    }
    let isOpen = false
    const outcome = await this.patiently(async () => {
      const outcome = await this.doors.write(call)
      if (outcome.kind !== 'not_known') return outcome
      isOpen = true
      return this.settled(action, call, outcome)
    })
    // it may be done since a try before this one, and a no to doing it again says nothing about the system
    if (outcome.kind === 'refused' && isOpen && waitsFor(outcome.code) === null) return { output: undefined, state: 'not_tried', why: 'away', differences: [], end: 'not_known' }
    if (outcome.kind !== 'done') return this.judge(outcome, action)
    this.sees(outcome.output)
    for (const one of leavesOf(input)) if (this.own.has(one)) this.last.set(one, action)
    const differences: Difference[] = []
    const wrong = unlike(outcome.output, has)
    if (wrong !== null && !this.isMoot(input, has)) differences.push({ what: 'result', line: null, at: wrong || null, ours: '', theirs: '' })
    if (description.repeat === 'look') differences.push(...(await this.foundAgain(description, call, isUnseen)))
    return { ...good(outcome.output), ...(differences.length > 0 && { state: 'differs' as const, differences }) }
  }

  /** A change of which nobody knows whether it was done: the mark says it, and a system that knows our key can be asked once more. */
  private async settled(action: string, call: Order, outcome: Exclude<Outcome, { kind: 'done' }>): Promise<Outcome> {
    const { repeat } = this.actionOf(action)
    // the same key once more is no second change
    if (repeat === 'key') return outcome
    if (repeat === 'look') {
      const found = await this.lookedFor(call, this.lateOf(action))
      if (found.kind === 'found') return { kind: 'done', output: found.output }
      // for sure it was not done, so it may go once more
      if (found.kind === 'not_found') return { ...outcome, kind: 'not_sent' }
    }
    this.unsettled.add(outcome)
    return outcome
  }
  /** Nobody can say anything about these, so nothing of them goes once more. */
  private readonly unsettled = new WeakSet<Outcome>()

  private async lookedFor(call: Order, lateMs: number): Promise<Seen> {
    const began = this.clock()
    for (let time = 0; ; time++) {
      let found: Seen | null = null
      await this.patiently(async () => {
        found = await this.doors.look(call)
        return found.kind === 'not_known' ? { ...found, kind: 'refused', message: '' } : { kind: 'done', output: null }
      })
      if (found!.kind === 'found' || isShut(found!) || this.clock() - began >= lateMs) return found!
      await this.waitsForIt(time)
    }
  }
  private lateOf(action: string): number {
    const { look } = this.actionOf(action)
    return look?.late === undefined ? 0 : lengthOf(look.late)
  }
  /** After a lost answer, only our mark says that it was done. So it is looked for each time. */
  private async foundAgain(description: ActionDescription, call: Order, isUnseen?: true): Promise<Difference[]> {
    const late = description.look?.late === undefined ? 0 : lengthOf(description.look.late)
    const [heard, began] = [this.heard, this.clock()]
    const found = await this.lookedFor(call, isUnseen ? 0 : Math.max(late * MOST_LATE, LEAST_LATE_MS))
    const took = this.asked - began
    // how often it was asked says nothing
    this.heard = [...heard, ...this.heard.slice(heard.length).slice(-1)]
    if (isUnseen && found.kind === 'not_known') return []
    // the sign-in has ended just now, which says nothing about the mark. The next step hears it too
    if (isShut(found)) return []
    if (found.kind !== 'found' || found.times !== 1) return [{ what: 'not_found_again', line: null, at: null, ours: '', theirs: found.kind === 'found' ? `${found.times} times` : '' }]
    return late > 0 && took > late ? [{ what: 'late', line: null, at: null, ours: secondsOf(late), theirs: secondsOf(took) }] : []
  }

  private async refuses(action: string, input: JsonObject, code: string): Promise<Judged> {
    const call = this.callOf(action, input)
    const outcome = await this.patiently(() => (this.actionOf(action).changes ? this.doors.write(call) : this.doors.read(call)))
    // it is still there, because nobody was allowed to take it away
    if (outcome.kind === 'done' && this.isMoot(input)) return good(undefined)
    if (outcome.kind === 'done') return { ...good(undefined), end: 'done', state: 'differs', differences: [{ what: 'taken', line: this.heard.at(-1)?.line ?? null, at: null, ours: code, theirs: '' }] }
    if (outcome.code === code) return { ...good(undefined), end: code }
    const judged = this.judge(outcome, action)
    return judged.state === 'differs' ? { ...judged, differences: judged.differences.map((one) => (one.what === 'refusal' ? { ...one, ours: code } : one)) } : judged
  }

  private startCall(name: string, chosen: JsonObject, since: number) {
    const start = this.options.app.starts![name]!
    return { start: name, version: start.version, chosen, since: new Date(since), until: new Date(this.now().getTime() + 1_000) }
  }
  private async tellsBefore(name: string, chosen: JsonObject): Promise<Judged> {
    const answer = await this.patiently(() => this.doors.happened({ ...this.startCall(name, chosen, this.began), remembered: null }))
    if (answer.kind !== 'done') return this.judge(answer, name)
    this.remembered.set(name, ((answer.output as { remember?: JsonObject }).remember ?? null))
    return good(null)
  }
  private async tells(name: string, chosen: JsonObject, finds: JsonLike | null, { within }: Pick<StepHow, 'within'> = {}): Promise<Judged> {
    const start = this.options.app.starts![name]!
    const patience = Math.max(within === undefined ? 0 : lengthOf(within), start.ask.behind === undefined ? 0 : lengthOf(start.ask.behind), start.ask.whole_minutes ? 60_000 : 0)
    const began = this.clock()
    for (let time = 0; ; time++) {
      // the clock of the system may be some minutes behind ours
      const answer = await this.patiently(() => this.doors.happened({ ...this.startCall(name, chosen, this.began - 5 * 60_000), remembered: this.remembered.get(name) ?? null }))
      if (answer.kind !== 'done') return this.judge(answer, name)
      const { entries } = answer.output as { entries: Json[] }
      if (finds === null) return { ...good(entries[0] ?? null), ...(entries.length === 0 && { isOnlyAsked: true as const }) }
      const found = entries.find((one) => unlike(one, finds) === null)
      const took = this.asked - began
      if (found === undefined && took >= patience && this.isMoot(chosen, finds)) return { ...good(null), isOnlyAsked: true }
      if (found === undefined && entries.length > 0) this.options.tell?.({ kind: 'no', name, words: `It tells ${entries.length} other entries.` })
      if (found !== undefined) return { ...good(found), ...(took > Math.max(patience, 5_000) && { state: 'differs' as const, differences: [{ what: 'late' as const, line: null, at: null, ours: secondsOf(patience), theirs: secondsOf(took) }] }) }
      if (took >= Math.max(patience * MOST_LATE, LEAST_LATE_MS)) return { ...good(undefined), state: 'differs', differences: [{ what: 'not_told', line: null, at: null, ours: '', theirs: '' }] }
      await this.waitsForIt(time)
    }
  }

  private async toChoose(of: string, within: Record<string, string>, { has }: { has?: JsonLike } = {}): Promise<Judged> {
    const answer = await this.patiently(() => this.doors.choices(of, within))
    if (answer.kind !== 'done') return this.judge(answer, of)
    this.sees(answer.output)
    const wrong = unlike(answer.output, has)
    return { ...good(answer.output), ...(wrong !== null && { state: 'differs' as const, differences: [{ what: 'result' as const, line: null, at: null, ours: '', theirs: '' }] }) }
  }
  private async fieldsOf(kind: string): Promise<Judged> {
    const answer = await this.patiently(() => (kind === 'kinds' ? this.doors.kinds() : this.doors.fields(kind)))
    return answer.kind === 'done' ? good(answer.output) : this.judge(answer, kind)
  }

  // ---- what an end means

  private judge(outcome: Exclude<Outcome, { kind: 'done' }>, name: string): Judged {
    const { code } = outcome
    const end = outcome.kind === 'not_known' ? 'not_known' : code
    const status = this.heard.at(-1)?.status ?? null
    const no = { output: undefined, differences: [], end }
    this.options.tell?.({ kind: 'no', name, words: outcome.message })
    if (REFUSED_RIGHTLY[code]) return { ...no, state: 'refused', why: REFUSED_RIGHTLY[code]! }
    const wait = waitsFor(code)
    if (wait !== null) return { ...no, state: 'not_tried', why: wait }
    if (NOT_LET_IN.has(code)) return { ...no, state: 'not_tried', why: 'sign_in' }
    if (status === PLAN_STATUS) return { ...no, state: 'refused', why: 'plan' }
    const line = this.heard.at(-1)?.line ?? null
    if (code === 'bad_answer') return { ...no, state: 'differs', why: null, differences: [{ what: 'unreadable', line, at: null, ours: '', theirs: '' }] }
    // a no that comes from us, before anything went out, is a mistake of the round or of the description
    const theirs = this.heard.length === 0 ? code : `${code}${status !== null && status >= 400 ? `, ${status}` : ''}`
    return { ...no, state: 'differs', why: null, differences: [{ what: 'refusal', line, at: null, ours: '', theirs }] }
  }

  /** Where the answers of this step are not as those of the copy. */
  private compared(): Difference[] {
    const { copy, round } = this.options
    const all = copy ? unlikeCopy(copy, this.heard, round) : []
    // what nobody was allowed to fill in stays empty, and what nobody was allowed to empty stays as it is
    return this.undone.size === 0 ? all : all.filter(({ what, ours }) => what !== 'empty' && !(what === 'kind' && ours === 'empty'))
  }

  // ---- one call

  private callOf(action: string, input: JsonObject, limit?: number, keeps?: (known: JsonObject) => Promise<void>): Order {
    const { changes, repeat, output } = this.actionOf(action)
    const attemptId = changes ? attemptOf(this.options.number * 10_000 + ++this.count, this.now()) : null
    return this.callWith(action, input, { attemptId, key: repeat === 'key' ? `check-${this.options.number}/${this.series}/${this.count}` : null, known: null, keeps, ...(!changes && output.type === 'array' && { limit: limit ?? MOST_ENTRIES }) })
  }
  private callWith(action: string, input: JsonObject, { attemptId, key, known, keeps, limit }: { attemptId: string | null; key: string | null; known: JsonObject | null; keeps?: (known: JsonObject) => Promise<void>; limit?: number }): Order {
    let kept = known
    return {
      action, version: this.actionOf(action).version, input, ...(limit !== undefined && { limit }), attemptId, key, allowed: this.allowedOf(action, input), ...(this.isTidying && { takesAway: true as const }),
      memory: attemptId === null ? null : { get known() { return kept }, write: async (value) => { kept = value; await keeps?.(value) } },
    }
  }
  private actionOf(name: string): ActionDescription {
    const action = Object.hasOwn(this.app.actions, name) ? this.app.actions[name]! : null
    if (!action) throw new Error(`The round names "${name}", which ${this.app.name} does not have.`)
    return action
  }

  /** Again and again while the system is away or takes no more calls, for as long as somebody has patience. */
  private async patiently(work: () => Promise<Outcome>): Promise<Outcome> {
    const { patienceMs = PATIENCE_MS } = this.options
    // who has waited so long for nothing asks for each further thing only once, until something answers again
    const until = this.now().getTime() + (this.isGivenUp ? 0 : patienceMs)
    for (let time = 0; ; time++) {
      this.asked = this.clock()
      const outcome = await work()
      if (outcome.kind === 'done') {
        this.isGivenUp = false
        return outcome
      }
      // it says that something broke there: that can pass, or it answers so to each of these
      const why = waitsFor(outcome.code) ?? (outcome.code === 'server_error' && time < MOST_BROKEN ? 'away' : null)
      if (why === null || this.unsettled.has(outcome)) return outcome
      const ms = WAITS_MS[Math.min(time, WAITS_MS.length - 1)]!
      if (this.now().getTime() + ms > until) {
        this.isGivenUp = true
        return outcome
      }
      this.options.tell?.({ kind: 'waits', why, ms })
      this.held += ms
      await this.waits(ms)
    }
  }
  private clock(): number {
    return this.now().getTime() - this.held
  }
  /** It says yes, and does not show it yet. */
  private async waitsForIt(time: number): Promise<void> {
    // some answer to one request as if the sign-in were over. When it is, nothing comes any more: a start can wait a minute before it asks for the first time
    if (this.notLetIn > 0 && !this.isTidying) {
      const account = await this.doors.account()
      if (!account.ok && NOT_LET_IN.has(account.code)) throw new Ended('sign_in')
      this.notLetIn = 0
    }
    const ms = PAUSES_MS[Math.min(time, PAUSES_MS.length - 1)]!
    this.options.tell?.({ kind: 'waits', why: 'late', ms })
    await this.waits(ms)
  }
  private async waits(ms: number): Promise<void> {
    await this.sleep(ms)
    // without this, whatever waits for something would ask again and again without a pause
    if (this.options.now_or_never?.aborted || (!this.isTidying && this.options.signal?.aborted)) throw new Ended('stopped')
  }

  // ---- only what is its own

  /** Everything that somebody can name in a request. */
  private sees(output: unknown): void {
    for (const one of leavesOf(output)) if (!this.own.has(one)) this.seen.add(one)
  }
  /** What a change has given back is ours, when nobody had seen it before. */
  private owns(output: unknown, input: unknown): void {
    const asked = new Set(leavesOf(input))
    for (const one of leavesOf(output)) if (!asked.has(one) && !this.seenBefore.has(one)) this.own.add(one)
  }
  private seenBefore = new Set<string>()
  private guard(action: string, input: JsonObject): void {
    const leaves = leavesOf(input)
    if (!leaves.some((one) => this.own.has(one) || one.includes(this.mark) || one.includes(this.slug) || this.files.has(one))) throw new Error(`The round wants to do "${action}" with something that this check has not made.`)
    // what was seen up to here belongs to somebody else
    this.seenBefore = new Set(this.seen)
  }
  /** What the settings have to allow by name: exactly what this call says. */
  private allowedOf(action: string, input: JsonObject): Order['allowed'] {
    const { bounds = {} } = this.actionOf(action)
    const said = (field: string): string[] => {
      const all = [...walked(input[field])]
      return bounds[field]!.of === 'mail_domains' ? all.filter((one) => one.includes('@')).map((one) => one.slice(one.lastIndexOf('@') + 1).toLowerCase()) : all
    }
    return Object.fromEntries(Object.keys(bounds).filter((field) => input[field] !== undefined).map((field) => [field, said(field)]))
  }

  private file(name: string, mediaType: string, content: string | Uint8Array, link?: string): string {
    const data = typeof content === 'string' ? new TextEncoder().encode(content) : content
    const id = `check-file-${this.files.size + 1}`
    this.files.set(id, { id, name, mediaType, data, ...(link !== undefined && { link }) })
    return id
  }

  private filesOf(input: JsonObject): Made['files'] {
    const all = [...walked(input)].flatMap((one) => this.files.get(one) ?? [])
    return all.length === 0 ? undefined : all.map(({ data, ...file }) => ({ ...file, data: data.toBase64() }))
  }

  // ---- taking away

  private keep(): Promise<void> {
    return this.options.journal.write([...this.stays, ...this.made])
  }
  private backOf({ action, output, input }: Made): readonly Act[] | Look | null {
    const back = Object.hasOwn(this.options.round.back, action) ? this.options.round.back[action]! : null
    const acts = back?.(output, input)
    if (!back) return null
    if (!acts) return []
    if ('look' in acts) return acts
    return (Array.isArray(acts[0]) ? acts : [acts]) as readonly Act[]
  }
  /** From the last one to the first: what was made inside of something goes before it. */
  private async tidied(): Promise<void> {
    this.isTidying = true
    this.isGivenUp = false
    for (let made = this.made.at(-1); made; made = this.made.at(-1)) {
      if (this.options.now_or_never?.aborted) {
        for (const one of this.made.toReversed()) this.left.push({ action: one.action, name: one.name, at: one.at, isForGood: false })
        return
      }
      this.options.tell?.({ kind: 'takes_away', name: made.name })
      const end = await this.isAway(made).catch((error: unknown) => {
        if (error instanceof Ended && this.options.now_or_never?.aborted) return null
        throw error
      })
      // somebody ends it at once, so what is left is named above
      if (end === null) continue
      if (end === 'away') this.countAway++
      else if (end !== 'never') this.left.push({ action: made.action, name: made.name, at: made.at, isForGood: end === 'for_good' })
      this.made.pop()
      if (end === 'left' || end === 'for_good') this.stays.push(made)
      await this.keep()
    }
  }
  private async isAway(made: Made): Promise<'away' | 'left' | 'for_good' | 'never'> {
    if (made.isMaybe) {
      const asks = this.asksFor(async (action, input) => {
        const outcome = await this.patiently(() => this.doors.read(this.callOf(action, input as JsonObject)))
        if (outcome.kind !== 'done') throw new Unseen()
        return outcome.output
      })
      const until = Date.parse(made.asked) + BROUGHT_LATE_MS
      try {
        let found = await this.brought(made.action, asks)
        for (let time = 0; found.length === 0 && this.now().getTime() < until; time++) {
          await this.waitsForIt(time)
          found = await this.brought(made.action, asks)
        }
        if (found.length === 0) return 'never'
        this.sawBrought(made, found[0])
        // somebody did it more than once
        for (const more of found.slice(1)) {
          const other = { ...made }
          this.sawBrought(other, more)
          this.made.unshift(other)
        }
      } catch (error) {
        if (error instanceof Unseen) return 'left'
        throw error
      }
    }
    if (!made.isDone) {
      const { repeat, shows } = this.actionOf(made.action)
      // the end came before the yes, so nobody has asked for it
      if (shows && made.agreed === undefined) return 'never'
      const call = { ...this.callWith(made.action, made.input, { attemptId: made.attemptId, key: made.key, known: made.memory }), ...(made.agreed !== undefined && { agreed: made.agreed }) }
      const patience = Date.parse(made.asked) + Math.max(this.lateOf(made.action), 10_000) - this.now().getTime()
      let found = repeat === 'look' ? await this.lookedFor(call, patience) : null
      // the system says that it cannot tell yet, because its search does not know what is new
      for (let time = 0; found?.kind === 'not_known' && !isShut(found) && this.now().getTime() < Date.parse(made.asked) + TOLD_LATE_MS; time++) {
        await this.waitsForIt(time)
        found = await this.lookedFor(call, 0)
      }
      // a part of it may be there, and only who has made the rest knows all that has to go
      const isPart = found?.kind === 'not_found' && found.goesOn === true && made.memory !== null
      // whoever knows our key gives the same answer once more
      const again = repeat === 'key' || isPart ? await this.patiently(() => this.doors.write(call)) : null
      if (found?.kind === 'not_found' && !isPart) return 'never'
      const output = found?.kind === 'found' ? found.output : again?.kind === 'done' ? again.output : null
      if (output === null) return 'left'
      Object.assign(made, { output, isDone: true, at: addressIn(output), agreed: undefined })
      this.countMade++
      this.owns(output, made.input)
    }
    const back = this.backOf(made)
    if (back === null) return 'for_good'
    // it can be a short number here, or a part of a name, because it stands in what this very change has given
    const given = [...walked(made.output)]
    let acts = back as readonly Act[]
    if ('look' in back) {
      const more = await this.lookedAround(back, made, given)
      if (more === null) return 'left'
      acts = [...more, ...back.and]
    }
    for (const [action, input] of acts) {
      if (lacks(input)) return 'left'
      // the round has taken it away, and the settings did not let it bring it back
      const wasLast = leavesOf(input).some((one) => this.last.get(one) === action)
      this.heard = []
      this.slowest = { ms: 0 }
      if (![...walked(input)].some((one) => given.includes(one) || (one.length >= 3 && given.some((leaf) => leaf.includes(one))))) return 'left'
      const judged = await this.changes(action, input).catch((error: unknown) => { if (error instanceof TypeError) return null; throw error })
      // some say in their own words that it is not there: whoever deletes it a second time hears so
      const isGone = judged?.end === 'done' || judged?.end === 'not_found' || [404, 410].includes(this.heard.at(-1)?.status ?? 0) || (wasLast && judged?.end === 'bad_input')
      if (judged?.end === 'done') this.note({ kind: 'action', name: action, state: 'works', why: null, about: null, differences: this.compared().filter((one) => !isKnown(this.app.id, action, one)), ms: this.slowest.ms, times: 1 })
      this.options.ended?.(action, judged?.end ?? 'odd')
      if (!isGone) return 'left'
    }
    return 'away'
  }
  /** What goes beside the thing itself. Null: nobody can say whether there is something. `given` takes the numbers of what was found. */
  private async lookedAround({ look: [action, input], within, picks }: Look, made: Made, given: string[]): Promise<readonly Act[] | null> {
    const numbers = leavesOf(made.output)
    const until = Date.parse(made.asked) + lengthOf(within)
    for (let time = 0; ; time++) {
      const outcome = await this.patiently(() => this.doors.read(this.callOf(action, input as JsonObject)))
      if (outcome.kind !== 'done') return null
      // only what carries our mark or the number of the thing is ours
      const ours = [outcome.output].flat().filter((one) => leavesOf(one).some((leaf) => leaf.includes(this.mark) || numbers.includes(leaf)))
      const isLast = this.now().getTime() >= until
      const acts = picks(ours, isLast)
      if (acts.length > 0 || isLast) {
        given.push(...walked(ours))
        return acts
      }
      await this.waitsForIt(time)
    }
  }
}

/** So many of a list are enough to see what one of them looks like. */
const FEW_ENTRIES = 5
/** With so many things of the account something is tried, before it is said that it does not work. */
const MOST_WAYS = 6
const DONE = (): Promise<boolean> => Promise.resolve(false)

/** Whether something is there cannot be seen now. */
class Unseen extends Error {}
/** So long after somebody has said that they do it now, it may still come. */
const BROUGHT_LATE_MS = 60_000
/** So long after it was asked for, somebody waits until the system can say whether a change was done: a search that takes longer is asked by the next check. */
const TOLD_LATE_MS = 2 * 60_000
const isNothing = (back: readonly Act[] | Look | null): boolean => back !== null && 'length' in back && back.length === 0

const KINDS: ReadonlyArray<Checked['kind']> = ['account', 'action', 'start', 'choice', 'fields', 'channel']
const keyOf = (kind: Checked['kind'], name: string): string => `${kind} ${name}`
const untried = (kind: Checked['kind'], name: string, why: Why, about: string | null = null): Checked => ({ kind, name, state: 'not_tried', why, about, differences: [], ms: null, times: 0 })
const good = (output: unknown): Judged => ({ state: 'works', why: null, differences: [], output, end: 'done' })
const secondsOf = (ms: number): string => `${ms < 10_000 ? Math.round(ms / 100) / 10 : Math.round(ms / 1000)} s`

/** The version of the interface: what a header or an address says of it. */
export function versionOf({ headers = {}, addresses }: AppDescription): string | null {
  const said = Object.entries(headers).find(([name, value]) => /version/i.test(name) && /\d/.test(value))?.[1]
  return said ?? /\/(v?\d[\w.-]*)(?:\/|$)/.exec(addresses.api!.replace(/^https?:\/\/[^/]+/, ''))?.[1] ?? null
}

function* walked(value: unknown): Generator<string> {
  if (typeof value === 'string') yield value
  else if (typeof value === 'number') yield String(value)
  else if (typeof value === 'object' && value !== null) for (const one of Object.values(value)) yield* walked(one)
}
/** Texts and numbers that can name something. A short one such as "1" or "open" names nothing. */
const leavesOf = (value: unknown): string[] => [...walked(value)].filter((one) => one.length >= 3 && one.length <= 500)

const nameIn = (input: unknown, mark: string): string => {
  const found = [...walked(input)].find((one) => one.includes(mark))
  return found === undefined ? mark : (found.slice(found.indexOf(mark)).split('\n', 1)[0]!).slice(0, 200)
}
/** Its address over there, or else its number. */
function addressIn(output: unknown): string | null {
  if (typeof output !== 'object' || output === null) return null
  const all = Object.entries(output as Record<string, unknown>)
  const url = all.find(([, value]) => typeof value === 'string' && /^https?:\/\//.test(value))?.[1]
  // what an action makes says its number first
  const id = all.find(([, value]) => (typeof value === 'string' && /^\S{1,200}$/.test(value)) || typeof value === 'number')?.[1]
  return typeof url === 'string' ? url : id === undefined ? null : String(id)
}

async function holdsWords({ files = [] }: Done, words: string): Promise<boolean> {
  return files.some((file) => new TextDecoder().decode(file.bytes).includes(words))
}

/** What the catalogue does not offer and takes something of the check away, as further actions. */
function withTidies(app: AppDescription, { tidies = {} }: Round): AppDescription {
  const [first] = Object.values(app.actions)
  const all = Object.entries(tidies).map(([name, more]) => [name, { version: '1', title: { en: name, de: name }, words: first!.words, docs: first!.docs, changes: true, undo: null, repeat: 'never', output: { type: 'object', properties: {} }, ...more }] as const)
  return { ...app, actions: { ...app.actions, ...(Object.fromEntries(all) as unknown as Record<string, ActionDescription>) } }
}

const pause = (ms: number, ...signals: AbortSignal[]): Promise<void> =>
  new Promise((resolve) => {
    if (signals.some(({ aborted }) => aborted)) return resolve()
    const over = () => {
      clearTimeout(timer)
      for (const signal of signals) signal.removeEventListener('abort', over)
      resolve()
    }
    const timer = setTimeout(over, ms)
    for (const signal of signals) signal.addEventListener('abort', over)
  })
