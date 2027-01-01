/**
 * `nexgile cloud watch`: a thread in the cloud as it works. It answers by itself when the thread changes (`waitFor=change`), and what was written and
 * done comes every two seconds. A person at a terminal answers its questions and approvals here. A program hears of them and ends with a number of
 * its own, because an approval is the word of a person.
 */
import type { CoworkThread } from '@nexgile/platform-client/schemas/cowork-threads'
import { isEndedCoworkThread } from '@nexgile/platform-client/schemas/cowork-threads'
import type { CoworkThreadAnswer, CoworkThreadAsk, CoworkThreadMessage } from '@nexgile/platform-client/schemas/cowork-threads-api'
import { EXIT, type ExitCode } from '../exit-codes'
import type { Output } from '../output'
import type { Prompter } from '../plain/prompt'
import { clean, type Line } from '../screen/text'
import { CloudAwayError, CloudRefusedError, type CloudClient } from './client'
import { askLines, codeOf, endLine, isLong, linesOf, messageJson, sentences, snake, stateOf, text, threadJson } from './show'
import { shortId, type Found } from './where'

/** What a person uses to answer: the part of the `Prompter` that is needed here. */
export type Asking = Pick<Prompter, 'line' | 'write' | 'drop' | 'forget'> & { onInterrupt: () => void }

export interface WatchOptions {
  cloud: CloudClient
  found: Found
  output: Output
  isJson: boolean
  /** Null: nobody sits here */
  person: Asking | null
  /** Without a person: wait until somebody answers elsewhere, instead of ending */
  isWaiting: boolean
  /** The thread was started just now with this task, which need not be said again */
  isNew?: boolean
  /** Ends it from outside (Ctrl+C) */
  stop?: AbortSignal
  /** Milliseconds: between two looks at what was written, between two tries when nothing answers, and until nobody waits any more without a person */
  every?: number
  tries?: readonly number[]
  patience?: number
}

/** How many of the last ones are shown to somebody who comes later. */
const LAST = 20
const PAGE = 100

const isOver = Symbol('over')

export async function watch(options: WatchOptions): Promise<ExitCode> {
  return new Watching(options).run()
}

class Watching {
  private thread: CoworkThread
  private readonly orgId: string
  /** The last message that will not change any more; the next question is for those after it. */
  private after: string | undefined
  private readonly seen = new Map<string, CoworkThreadMessage['step'] | 'said'>()
  private readonly said: string[] = []
  private notice: string | null = null
  private isAway = false
  private isDone = false
  /** What is being asked now, or was answered and is not over yet. */
  private question: string | null = null
  private readonly answered = new Set<string>()
  /** What it waits for, which is told once it has lasted for a moment: most of it is over before anybody has read it */
  private passing: Line | null = null

  constructor(private readonly o: WatchOptions) {
    this.thread = o.found.thread
    this.orgId = o.found.organisation.id
  }

  private get params() { return { orgId: this.orgId, threadId: this.thread.id } }

  // ── what a reader gets ─────────────────────────────────────────────────────

  private show(lines: Line[]): void {
    if (this.o.isJson || !lines.length) return
    if (this.o.person) this.o.person.write(this.o.output.text(lines))
    else this.o.output.note(text(lines))
  }

  private tell(event: Record<string, unknown>): void {
    if (this.o.isJson) this.o.output.out(JSON.stringify(event))
  }

  private note(words: string): void {
    if (this.o.person) this.show([[{ text: words, style: { tone: 'quiet' } }]])
    else this.o.output.note(words)
  }

  // ── a network that comes and goes ──────────────────────────────────────────

  private async reach<T>(ask: () => Promise<T>): Promise<T> {
    const since = Date.now()
    const waits = this.o.tries ?? [1_000, 2_000, 4_000, 8_000, 15_000, 30_000]
    for (let tries = 0; ; tries++) {
      try {
        const value = await ask()
        if (this.isAway) { this.isAway = false; this.note('It answers again.') }
        return value
      } catch (error) {
        if (!(error instanceof CloudAwayError) || this.isDone) throw error
        if (!this.o.person && Date.now() - since > (this.o.patience ?? 15 * 60_000)) throw error
        // One hole of a moment is no news
        if (!this.isAway && tries > 0) { this.isAway = true; this.note(`${error.message} The thread goes on there; this tries again by itself.`) }
        await pause(Math.max(waits[Math.min(tries, waits.length - 1)]!, (error.retryAfterSeconds ?? 0) * 1_000))
      }
    }
  }

  private async nextState(): Promise<void> {
    const { version } = this.thread
    const next = await this.reach(() => this.o.cloud.call('threads.read', { params: this.params, query: { waitFor: 'change', seconds: 50, version } }))
    if (next.version === version) return
    const isOther = next.state !== this.thread.state || next.pause !== this.thread.pause
    this.thread = next
    this.tell({ type: 'thread', ...threadJson(this.o.found.organisation, next) })
    if (isOther) this.passing = next.state === 'queued' || next.state === 'starting' || next.pause ? [stateOf(next)] : null
  }

  /** What was written since the last look. */
  private async news(): Promise<CoworkThreadMessage[]> {
    const fresh: CoworkThreadMessage[] = []
    let after = this.after
    for (;;) {
      const page = await this.reach(() => this.o.cloud.call('threads.messages', { params: this.params, query: { ...(after === undefined ? {} : { after }), limit: PAGE, steps: 'true' } }))
      if (page.notice !== null && page.notice !== this.notice && page.state !== 'not_started') {
        this.notice = page.notice
        // One that has ended says what it did in its report
        if (!isEndedCoworkThread(this.thread.state)) this.note(clean(page.notice))
      }
      let isSettled = after === this.after
      for (const item of page.items) {
        const now = item.from === 'step' ? item.step ?? 'done' : 'said'
        if (this.seen.get(item.id) !== now) {
          // A step is shown when it begins, and again only when it went wrong
          if (!this.seen.has(item.id) || now === 'failed') fresh.push(item)
          this.seen.set(item.id, now)
        }
        // A step that still runs is asked for again, and everything after it
        isSettled &&= now !== 'running'
        if (isSettled) this.after = item.id
        after = item.id
      }
      if (page.nextCursor === null || page.items.length === 0) return fresh
    }
  }

  private async showNews(isFirst = false): Promise<void> {
    let items = await this.news()
    if (isFirst && this.o.isNew && items[0]?.from === 'person') items = items.slice(1)
    for (const item of items) {
      if (item.from === 'agent') this.said.push(item.text)
      this.tell(messageJson(item))
    }
    if (isFirst && items.length > LAST && !this.o.isJson) {
      this.note(`… ${items.length - LAST} earlier ones: nexgile cloud logs ${shortId(this.thread.id)}`)
      items = items.slice(-LAST)
    }
    this.show(items.flatMap((item) => linesOf(item, this.cells)))
  }

  /** How wide the window is; nothing where no person sits at one. */
  private get cells(): number | undefined {
    return this.o.person ? process.stdout.columns || 80 : undefined
  }

  // ── what the thread wants of a person ──────────────────────────────────────

  /** A number to end with when nobody here can answer. */
  private async look(): Promise<ExitCode | null> {
    const { question, state, since, link } = this.thread
    const { person, cloud } = this.o
    const isAsked = state === 'needs_you' && question !== null
    if (!isAsked) { this.leave(); return null }
    if (question.needs === 'approval') {
      const { items, mayAnswer, notice } = await this.reach(() => cloud.call('threads.asks', { params: this.params }))
      const ask = items.find((one) => !this.answered.has(one.id))
      // It was decided in this moment; the thread says what comes next
      if (!ask) { if (notice === null) this.leave(); return null }
      if (this.question === ask.id) return null
      this.leave()
      this.question = ask.id
      this.tell({ type: 'approval', ...snake(ask), link })
      if (!person && !this.o.isJson) this.show(askLines(ask))
      if (!person) return this.nobody(`It waits for the yes of a person: ${link ?? 'in the app'}`)
      this.begin(ask.id, this.askApproval(person, ask, mayAnswer))
      return null
    }
    const key = `${since} ${question.needs} ${question.text}`
    if (this.question === key) return null
    this.leave()
    this.question = key
    this.tell({ type: 'question', ...snake(question), link })
    const isHere = question.needs === 'question' || question.needs === 'blocked'
    if (!this.o.isJson) this.show(sentences(question.text, this.cells, 'warn'))
    // Nobody can choose a number here, but whoever reads it answers with one of these
    if (!person && isHere && !this.o.isJson) this.show(question.choices.map((one) => [{ text: `  ${clean(one)}` }]))
    if (!person) return this.nobody(isHere ? `It waits for an answer: nexgile cloud send ${shortId(this.thread.id)} --answer "…"` : `Decide it in the app: ${link ?? ''}`)
    if (isHere) this.begin(key, this.askQuestion(person, question.choices.map(clean)))
    else this.note(`Decide it in the app, and it goes on here: ${link ?? ''}`)
    return null
  }

  private nobody(words: string): ExitCode | null {
    if (!this.o.isJson) this.o.output.note(words.trim())
    return this.o.isWaiting ? null : EXIT.refused
  }

  /** Nobody waits for the last question any more. */
  private leave(): void {
    if (this.question !== null && this.isTyping) {
      this.o.person?.drop()
      this.note('It was answered somewhere else.')
    }
    this.question = null
    this.isTyping = false
  }

  private isTyping = false

  private begin(key: string, asking: Promise<boolean>): void {
    this.isTyping = true
    void asking.then((isAnswered) => {
      if (this.question !== key) return
      this.isTyping = false
      if (isAnswered) this.answered.add(key)
    }, (error: unknown) => { this.fail(error) })
  }

  private fail: (error: unknown) => void = () => {}

  private async sent(send: () => Promise<unknown>): Promise<boolean> {
    try {
      await this.reach(send)
      return true
    } catch (error) {
      if (!(error instanceof CloudRefusedError) || error.refusal.status !== 409) throw error
      this.note('It does not ask that any more: somebody else was faster.')
      return true
    }
  }

  private async askQuestion(person: Asking, choices: string[]): Promise<boolean> {
    const yes = choices.find((one) => /^(yes|y)\b/i.test(one))
    const no = choices.find((one) => /^(no|n)\b/i.test(one))
    const isYesNo = choices.length === 2 && yes !== undefined && no !== undefined
    const words = isYesNo ? '[y/n] ' : choices.length ? `1 to ${choices.length}, or your own words: ` : 'Your answer: '
    if (choices.length && !isYesNo) this.show(choices.map((one, i) => [{ text: `  ${i + 1}. ${one}` }]))
    person.forget()
    for (;;) {
      const typed = (await person.line(words))?.trim()
      if (typed === undefined) return false
      if (typed === '') { this.note('Write an answer. Ctrl+C leaves, and the thread waits.'); continue }
      const answer = isYesNo && /^(y|yes)$/i.test(typed) ? yes : isYesNo && /^(n|no)$/i.test(typed) ? no : /^\d$/.test(typed) && !isYesNo ? choices[Number(typed) - 1] ?? typed : typed
      // The thread may go on before the answer of the platform is here: that is no answer of somebody else
      this.isTyping = false
      const key = crypto.randomUUID()
      return this.sent(() => this.o.cloud.call('threads.send', { params: this.params, body: { answer } }, key))
    }
  }

  private async askApproval(person: Asking, ask: CoworkThreadAsk, mayAnswer: boolean): Promise<boolean> {
    const lines = askLines(ask)
    this.show(lines)
    const { link } = this.thread
    if (!mayAnswer) { this.note(`You may not decide that. Somebody who may work in this workspace does it in the app: ${link ?? ''}`); return true }
    if (isLong(lines)) this.note(`These are ${lines.length} lines. Look at the first ones before you say yes.`)
    if (ask.inApp) this.note(`A yes to this is given in the app, where all of it can be seen: ${link ?? ''}`)
    const words = ask.inApp ? 'n says no here, Enter leaves it: ' : 'Allow it? y once, a also later in this thread, n no: '
    // What was typed before the question stood there is no answer to it
    person.forget()
    for (;;) {
      const typed = (await person.line(words))?.trim().toLowerCase()
      if (typed === undefined) return false
      if (ask.inApp && typed === '') return true
      const answer: CoworkThreadAnswer | null = typed === 'n' || typed === 'no' ? 'deny' : ask.inApp ? null : typed === 'y' || typed === 'yes' ? 'approve' : typed === 'a' || typed === 'always' ? 'allow_thread' : null
      if (answer === null) continue
      this.isTyping = false
      const key = crypto.randomUUID()
      return this.sent(() => this.o.cloud.call('threads.answer', { params: { ...this.params, askId: ask.id }, body: { answer } }, key))
    }
  }

  // ── the whole way ──────────────────────────────────────────────────────────

  async run(): Promise<ExitCode> {
    const { person, stop } = this.o
    const broken = new Promise<never>((_, reject) => { this.fail = reject })
    broken.catch(() => {})
    const stopped = new Promise<typeof isOver>((done) => {
      if (stop?.aborted) done(isOver)
      stop?.addEventListener('abort', () => done(isOver), { once: true })
      if (person) person.onInterrupt = () => done(isOver)
    })
    const going = this.follow(broken)
    going.catch(() => {})
    const ended = await Promise.race([going, stopped])
    this.isDone = true
    if (ended !== isOver) return ended
    this.tell({ type: 'end', outcome: 'left', code: EXIT.interrupted, thread: this.thread.id })
    if (!this.o.isJson) this.note(`The thread goes on in the cloud. nexgile cloud watch ${shortId(this.thread.id)} comes back to it, and nexgile cloud stop ${shortId(this.thread.id)} ends it.`)
    return EXIT.interrupted
  }

  private async follow(broken: Promise<never>): Promise<ExitCode> {
    this.tell({ type: 'thread', ...threadJson(this.o.found.organisation, this.thread) })
    let isFirst = true
    let changed = this.nextState()
    changed.catch(() => {})
    for (;;) {
      const { state } = this.thread
      if (state !== 'queued' && state !== 'starting') {
        await this.showNews(isFirst)
        isFirst = false
      }
      // The news were of the state before: those of this one come first
      if (this.thread.state !== state) continue
      if (isEndedCoworkThread(state)) return this.end()
      const code = await this.look()
      if (code !== null) {
        this.tell({ type: 'end', outcome: 'needs_you', code, ...this.ending() })
        return code
      }
      const woke = await Promise.race([changed.then(() => true), pause(this.o.every ?? 2_000), broken])
      if (this.isDone) return EXIT.interrupted
      if (woke === true) { changed = this.nextState(); changed.catch(() => {}) } else if (this.passing) { this.show([this.passing]); this.passing = null }
    }
  }

  private ending() {
    const { id, link, report, error, pullRequest, branch, costUsd, costKnown } = this.thread
    return { thread: id, link, report, error, pull_request: pullRequest, branch, cost_usd: costKnown ? costUsd : null }
  }

  private end(): ExitCode {
    this.leave()
    const { thread, o: { isJson, person, output } } = this
    const code = codeOf(thread)
    if (isJson) {
      this.tell({ type: 'end', outcome: code === EXIT.limit ? 'limit' : thread.state, code, ...this.ending() })
      return code
    }
    const report = thread.report === null ? '' : clean(thread.report).trim()
    // The last words of the thread are its report; they stand there already when they could be read
    const isSaid = this.said.some((one) => clean(one).trim().startsWith(report.slice(0, 500)))
    if (person) {
      this.show([...(report && !isSaid ? sentences(report, this.cells) : []), endLine(thread), ...(thread.pullRequest ? [[{ text: `  ${thread.pullRequest.url}`, style: { tone: 'accent' } }] as Line] : [])])
      return code
    }
    // For a program: the answer alone goes to the output
    output.note(text([endLine(thread)]))
    if (report) output.out(report)
    if (thread.pullRequest) output.out(thread.pullRequest.url)
    return code
  }
}

const pause = (ms: number): Promise<void> => new Promise((done) => { setTimeout(done, ms) })
