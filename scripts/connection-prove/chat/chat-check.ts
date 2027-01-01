/**
 * One check of a bot in a chat program (RDY-3, docs/agents/check-a-connection.md): a person writes to it, reads its answer, presses a button and sends a
 * file, and the check looks at each step whether the channel of a Runtime has understood it. All that the bot has written goes away again.
 */
import { createHash } from 'node:crypto'
import { type Checked, type CheckReport, type Copy, type Difference, type Heard, isKnown, type Journal, type LeftBehind, type Made, type Said, unlikeCopy, type Why } from '@nexgile/agent-connectors/proof'
import { type AtOnce, type Channel, type ChannelEvent, ChannelProblem, type Message, type OutgoingFile, type Read, type SignsIn } from '../../../packages/agent-runtime/src/channels/index.ts'
import type { Bot, ChatProgram, Part } from './bots.ts'
import type { Hears } from './watched.ts'

const SECOND = 1000
const MINUTE = 60 * SECOND
/** So long somebody has for one thing, and so long a chat program may be away. */
const WAIT_MS = 10 * MINUTE
const LATEST_WAIT_MS = 30 * SECOND
/** The names of what stands below these places are numbers of our own. */
const HOW = { ownNames: ['values', 'context', 'blocks'] }

/** Whoever sits there. */
export interface Person {
  /** Says what to do over there. `left`: they do not do it, or have done it and nothing came. */
  does(words: string): { left: Promise<void>; done(): void }
  yes(words: string): Promise<boolean>
}

export interface ChatCheckOptions {
  id: string
  program: ChatProgram
  bot: Bot
  /** Null: there is nothing to hold the answers against. */
  copy: Copy | null
  number: number
  journal: Journal
  person: Person
  /** An administrator has allowed that the bot knows who is signed in. */
  knowsPeople?: boolean
  /** Puts a file where the person finds it, and says where that is. */
  gives(name: string, bytes: Uint8Array): string
  signal: AbortSignal
  tell?(said: Said): void
  now?: () => Date
  sleep?: (ms: number) => Promise<void>
  /** What somebody has done shows within this time, or it does not come. */
  latestMs?: number
}

/** What stands in the journal for each thing. */
interface Kept {
  /** `theirs`: what the person has written. */
  what: 'message' | 'file' | 'home' | 'address' | 'theirs' | 'their_file'
  place: string
  /** With which a chat program finds a message again. */
  key: string
}

class NotTried extends Error {
  constructor(readonly why: Why, readonly about: string | null = null) {
    super(why)
  }
}
class Differs extends Error {
  constructor(readonly difference: Difference) {
    super(difference.what)
  }
}
const result = (at: string): Difference => ({ what: 'result', line: null, at, ours: '', theirs: '' })

export class ChatCheck implements Hears {
  readonly mark: string
  /** Of the part that runs. */
  private heardNow: Heard[] = []
  private slowest: number | null = null
  private odd: Difference[] = []
  private readonly results: Checked[] = []
  private made: Made[] = []
  private count = 0
  private madeCount = 0
  private inbox: ChannelEvent[] = []
  private wakes: (() => void) | null = null
  /** Then it goes on, also when somebody has stopped the check. */
  private isTidying = false
  private signsIn: { person: string; directoryId: string | null } | null = null
  /** The person who has written the first word, where that was, and which message. */
  private who: { id: string; place: string; key: string; event: ChannelEvent } | null = null
  /** The answer of the bot. */
  private said: { id: string; key: string; at: Date } | null = null

  constructor(private readonly options: ChatCheckOptions) {
    this.mark = `Nexgile check ${options.number}`
  }

  heard(heard: Heard): void {
    this.heardNow.push(heard)
  }
  took(ms: number): void {
    this.slowest = Math.max(this.slowest ?? 0, ms)
  }
  private get channel(): Channel {
    return this.options.bot.channel
  }
  private now(): Date {
    return (this.options.now ?? (() => new Date()))()
  }
  private sleep(ms: number): Promise<void> {
    return (this.options.sleep ?? ((wait) => Bun.sleep(wait)))(ms)
  }

  // ── what comes in ──────────────────────────────────────────────────────────

  /** Of `Channel.listen`: keeps what has happened, and says what the chat program wants to hear at once. */
  readonly take = async (read: Read): Promise<AtOnce | null> => {
    // only a bot that works on tasks in channels is told that it was taken out
    if (read.kind === 'nothing' || read.kind === 'ended') return null
    if (read.kind === 'answer') return read
    if (read.kind === 'signs_in') return this.signedIn(read)
    this.inbox.push(read.event)
    this.wakes?.()
    return read.atOnce ?? null
  }
  private async signedIn(read: SignsIn): Promise<AtOnce> {
    const directoryId = await read.directoryId()
    this.signsIn = { person: read.person.id, directoryId }
    this.wakes?.()
    return directoryId === null ? read.unknown : read.known
  }
  private async next(ms: number, ends: Promise<unknown>): Promise<void> {
    const { signal } = this.options
    const { promise, resolve } = Promise.withResolvers<void>()
    const timer = setTimeout(resolve, ms)
    this.wakes = resolve
    signal.addEventListener('abort', () => resolve(), { once: true })
    await Promise.race([promise, ends])
    clearTimeout(timer)
    this.wakes = null
  }

  /** Asks the person to do something, and waits until it has come. */
  private async comes<T>(words: string, finds: () => Promise<T | null>): Promise<T> {
    const { person, signal } = this.options
    const asked = person.does(words)
    let isLeft = false
    void asked.left.then(() => { isLeft = true })
    try {
      for (const until = Date.now() + WAIT_MS; ; ) {
        const found = await finds()
        if (found !== null) return found
        if (signal.aborted) throw new NotTried('stopped')
        if (isLeft || Date.now() > until) break
        await this.next(until - Date.now(), asked.left)
      }
    } finally {
      asked.done()
    }
    if (!(await person.yes('Have you done it, and it does not go on?'))) throw new NotTried(signal.aborted ? 'stopped' : 'not_allowed')
    for (const until = Date.now() + (this.options.latestMs ?? LATEST_WAIT_MS); Date.now() < until && !signal.aborted; ) {
      const found = await finds()
      if (found !== null) return found
      await this.next(until - Date.now(), new Promise(() => {}))
    }
    throw new Differs({ what: 'not_told', line: null, at: null, ours: '', theirs: '' })
  }
  private event(words: string, fits: (event: ChannelEvent) => boolean): Promise<ChannelEvent> {
    return this.comes(words, async () => {
      for (let one = this.inbox.shift(); one !== undefined; one = this.inbox.shift()) {
        const event = one
        const whole = event.rest !== undefined && this.channel.complete ? await this.patiently(() => this.channel.complete!(event)) : event
        if ('nobody' in whole) {
          this.options.tell?.({ kind: 'no', name: 'message-in', words: `Somebody wrote who gets no answer: ${whole.nobody.replaceAll('_', ' ')}.` })
          continue
        }
        // others may write to this bot too
        if ((this.who === null || whole.person?.id === this.who.id) && fits(whole)) return whole
      }
      return null
    })
  }

  // ── what goes out ──────────────────────────────────────────────────────────

  /** A chat program that takes no more for now is asked again. One that is away too, when a second time does no harm. */
  private async patiently<T>(work: () => Promise<T>, { isHarmless = true } = {}): Promise<T> {
    const until = Date.now() + WAIT_MS
    for (let wait = SECOND; ; wait = Math.min(wait * 2, 30 * SECOND)) {
      try {
        return await work()
      } catch (error) {
        if (!(error instanceof ChannelProblem) || !(error.code === 'busy' || (error.code === 'away' && isHarmless))) throw error
        const ms = error.retryAfterMs ?? wait
        if (Date.now() + ms > until || (this.options.signal.aborted && !this.isTidying)) throw error
        if (ms >= 2 * SECOND) this.options.tell?.({ kind: 'waits', why: error.code as 'busy' | 'away', ms })
        await this.sleep(ms)
      }
    }
  }
  private async keep(action: Part, kept: Kept, { at = null, isDone = false, name = this.mark }: { at?: string | null; isDone?: boolean; name?: string } = {}): Promise<Made> {
    const one: Made = { action, name, at, input: { ...kept }, output: null, isDone, asked: this.now().toISOString(), attemptId: `${this.options.number}-${++this.count}`, key: null, memory: null }
    this.made.push(one)
    this.madeCount += 1
    await this.write()
    return one
  }
  private write = (): Promise<void> => this.options.journal.write(this.made)
  private async forget(one: Made): Promise<void> {
    this.made = this.made.filter((each) => each !== one)
    await this.write()
  }
  /** Sends something, and writes down before that it may be there. */
  private async sends(action: Part, what: 'message' | 'file', place: string, work: (key: string) => Promise<string>, name?: string): Promise<{ id: string; key: string; at: Date }> {
    const key = `check-${this.options.number}-${this.count + 1}`
    const at = this.now()
    const kept = await this.keep(action, { what, place, key }, { name })
    for (;;) {
      try {
        const id = await this.patiently(() => work(key), { isHarmless: false })
        Object.assign(kept, { at: id, isDone: true })
        await this.write()
        return { id, key, at }
      } catch (error) {
        if (!(error instanceof ChannelProblem)) throw error
        // it was not sent
        if (error.code !== 'away') {
          await this.forget(kept)
          this.madeCount -= 1
          throw error
        }
        const found = what === 'message' && this.channel.find ? await this.patiently(() => this.channel.find!(place, key, at)) : null
        if (found !== null) {
          Object.assign(kept, { at: found, isDone: true })
          await this.write()
          return { id: found, key, at }
        }
        if (this.options.signal.aborted || !this.channel.find || what === 'file') throw error
      }
    }
  }
  private says(action: Part, place: string, message: Message): Promise<{ id: string; key: string; at: Date }> {
    return this.sends(action, 'message', place, (key) => this.channel.answer(place, message, key))
  }

  /** Before the chat program is told where to bring its messages. */
  async keepsAddress(): Promise<void> {
    if (this.options.bot.leave) await this.keep('message-in', { what: 'address', place: '', key: '' }, { at: 'address', isDone: true, name: `${this.mark}: the address for its messages` })
  }
  get stands(): readonly Made[] {
    return this.made
  }

  // ── the parts ────────────────────────────────────────────────────────────

  async run(): Promise<CheckReport> {
    const { id, program, signal } = this.options
    const from = performance.now()
    this.note({ kind: 'account', name: 'account', state: 'works', why: null, about: null, differences: [], ms: null, times: 1 })
    for (const part of program.parts.filter((one) => one !== 'message-deleted')) await this.part(part, this[part])
    // what the person has written goes last, because it is what everything else hangs on
    const left = await this.tidied()
    return {
      system: id, version: null, day: this.now().toISOString().slice(0, 10), ms: performance.now() - from, isWhole: true, isStopped: signal.aborted,
      results: this.results, made: this.madeCount, takenAway: this.madeCount - left.length, left,
    }
  }

  private async part(name: Part, work: () => Promise<void>): Promise<void> {
    const { id, copy, signal, tell } = this.options
    ;[this.heardNow, this.slowest, this.odd] = [[], null, []]
    const said = (state: Checked['state'], more: Partial<Checked> = {}): void => this.note({ kind: 'channel', name, state, why: null, about: null, differences: [], ms: this.slowest, times: 1, ...more })
    if (signal.aborted) return said('not_tried', { why: 'stopped' })
    if (name !== 'message-in' && this.who === null) return said('not_tried', { why: 'before', about: 'message-in' })
    tell?.({ kind: 'begins', name })
    try {
      await work.call(this)
    } catch (error) {
      if (error instanceof NotTried) return said('not_tried', { why: error.why, about: error.about })
      if (error instanceof Differs) this.odd.push(error.difference)
      else if (error instanceof ChannelProblem) {
        const { code, word } = error
        if (code === 'busy' || code === 'away') return said('not_tried', { why: code })
        if (code === 'login') return said('not_tried', { why: 'sign_in' })
        if (RIGHTS.has(word)) return said('refused', { why: 'right_missing' })
        tell?.({ kind: 'no', name, words: word })
        this.odd.push({ what: 'refusal', line: this.heardNow.findLast(({ status }) => status >= 400)?.line ?? null, at: null, ours: '', theirs: /^[\w.-]{1,60}$/.test(word) ? word : code })
      } else throw error
    }
    const all = [...this.odd, ...(copy ? unlikeCopy(copy, this.heardNow, HOW) : [])]
    const differences = [...new Map(all.map((one) => [JSON.stringify([one.what, one.line, one.at]), one])).values()].filter((one) => !isKnown(id, name, one))
    said(differences.length > 0 ? 'differs' : 'works', { differences })
  }
  private note(result: Checked): void {
    this.results.push(result)
    this.options.tell?.({ kind: 'ended', result })
  }
  /** It says yes, and it is not as it should be. */
  private holds(isSo: boolean, at: string): void {
    if (!isSo) this.odd.push(result(at))
  }

  private async 'message-in'(): Promise<void> {
    const { chatLink } = this.channel
    const event = await this.event(`Open the chat with the bot alone${chatLink ? ` (${chatLink})` : ''}, and write this to it:\n\n  ${this.mark}\n`, ({ kind, text }) => kind === 'message' && text.includes(this.mark))
    this.who = { id: event.person!.id, place: event.place.id, key: event.key, event }
    this.theirs('message-in', event)
    this.holds(event.text === this.mark, 'text')
    this.holds(event.place.isPrivate, 'place')
    this.holds(event.person!.name !== '' && event.person!.name !== event.person!.id, 'person')
  }
  /** What the person has written stands in the journal too: they are told where it is. */
  private theirs(action: Part, { key, place, files }: ChannelEvent): void {
    this.made.push({ action, name: `${this.mark}, your own message`, at: key.slice(key.lastIndexOf('/') + 1), input: { what: files.length > 0 ? 'their_file' : 'theirs', place: place.id, key: '' }, output: null, isDone: true, asked: this.now().toISOString(), attemptId: key, key: null, memory: null })
    this.madeCount += 1
    void this.write()
  }

  private async 'first-word'(): Promise<void> {
    const { id, place, event } = this.who!
    const there = await this.patiently(() => this.channel.openPrivate(id, place))
    this.holds(there === (event.place.within ?? place), 'place')
    await this.says('first-word', there, { text: `${this.mark}: the bot writes by itself.` })
  }
  private async 'is-typing'(): Promise<void> {
    await this.patiently(() => this.channel.works!(this.who!.place))
  }

  private async 'answer-out'(): Promise<void> {
    this.said = await this.says('answer-out', this.who!.place, { text: `${this.mark}: the answer begins`, agent: 'Nexgile check', grows: true })
  }
  private async 'answer-grows'(): Promise<void> {
    if (!this.said) throw new NotTried('before', 'answer-out')
    const { id, key } = this.said
    const place = this.who!.place
    await this.patiently(() => this.channel.change(place, id, { text: `${this.mark}: the answer grows, and`, agent: 'Nexgile check', grows: true }, key))
    const whole: Message = { agent: 'Nexgile check', text: `${this.mark}: **all is here**.\n\n- one\n- two\n\nIt has a source [1].`, sources: [{ title: 'Nexgile', link: 'https://example.com/' }] }
    await this.patiently(() => this.channel.change(place, id, whole, key))
    this.holds(await this.sees('Look at the answer of the bot. Does it say "all is here" in bold, a list with "one" and "two", and a link to its source?'), 'text')
  }
  /** As long as one message may be, and a little more. */
  private async 'answer-long'(): Promise<void> {
    const { place } = this.who!
    const agent = 'Nexgile check'
    let text = `${this.mark}: a long answer.`
    let parts: Message[] = [{ text, agent }]
    for (let line = 1; parts.length < 2 && line < 5000; line++) {
      text += `\n\nLine ${line} of a long answer, with letters such as ÄÖÜ and a <b>sign</b> & more.`
      parts = this.channel.parts({ text, agent })
    }
    for (const part of parts) await this.says('answer-long', place, part)
  }
  private async sees(words: string): Promise<boolean> {
    const { person, signal } = this.options
    const isSo = await person.yes(words)
    if (signal.aborted) throw new NotTried('stopped')
    return isSo
  }
  private async 'found-again'(): Promise<void> {
    if (!this.said) throw new NotTried('before', 'answer-out')
    const { id, key, at } = this.said
    if ((await this.patiently(() => this.channel.find!(this.who!.place, key, at))) !== id) throw new Differs({ what: 'not_found_again', line: null, at: null, ours: '', theirs: '' })
  }

  private async 'approval'(): Promise<void> {
    const place = this.who!.place
    const [yes, no] = [`check:${this.options.number}:approve`, `check:${this.options.number}:refuse`]
    const buttons: Message['buttons'] = [{ label: 'Approve', isMain: true, choice: yes }, { label: 'Refuse', choice: no }]
    const takesFields = this.channel.takesCards === true
    const text = `${this.mark} asks for an approval. Nothing happens with it.`
    const asks = await this.says('approval', place, takesFields
      ? { text, buttons, card: { title: `${this.mark}: an approval`, asked: 'whoever runs the check is asked', rows: [{ name: 'Amount', value: '12.00 EUR' }], notes: ['Nothing happens with it.'], fields: [{ kind: 'text', name: 'reason', label: 'Reason', longest: 100, isRequired: true }] } }
      : { text, buttons })
    const event = await this.event(takesFields ? 'The bot asks for an approval. Write "yes" as the reason, and press "Approve".' : 'The bot asks for an approval. Press "Approve".', ({ choice }) => choice === yes || choice === no)
    this.holds(event.choice === yes, 'choice')
    if (takesFields) this.holds(/^\s*yes\s*$/i.test(event.fields?.reason ?? ''), 'fields.reason')
    await this.patiently(() => this.channel.change(place, asks.id, { text: `${this.mark}: approved.` }, asks.key))
  }

  private async 'file-in'(): Promise<void> {
    const name = `nexgile-check-${this.options.number}.txt`
    const bytes = new TextEncoder().encode(`${this.mark}: a file for the bot. ÄÖÜ äöü ß 你好\n`)
    const path = this.options.gives(name, bytes)
    const event = await this.event(`Send this file to the bot: ${path}`, ({ kind, files }) => kind === 'message' && files.some((one) => one.name === name))
    this.theirs('file-in', event)
    const [file] = event.files.filter((one) => one.name === name)
    this.holds(file!.size === null || file!.size === bytes.length, 'files.size')
    const got = await this.patiently(() => this.channel.file!(file!.ref))
    this.holds(hashOf(got) === hashOf(bytes), 'file')
  }
  private async 'file-out'(): Promise<void> {
    const place = this.who!.place
    const bytes = new TextEncoder().encode(`${this.mark}: a file from the bot. ÄÖÜ äöü ß 你好\n`)
    const file: OutgoingFile = { ref: `check:${this.options.number}`, name: `nexgile-check-${this.options.number}-from-the-bot.txt`, type: 'text/plain', size: bytes.length, link: null, bytes: async () => bytes }
    await this.sends('file-out', this.channel.upload ? 'message' : 'file', place, (key) => this.channel.sendFile(place, file, key), `${this.mark}: a file`)
    if (this.channel.upload) {
      const event = await this.event(`The bot offers you a file with the name "${file.name}". Press "Allow".`, ({ kind, file: asked }) => kind === 'file' && asked?.ref === file.ref)
      if (event.file!.to === null) throw new NotTried('not_allowed')
      const stands = await this.patiently(() => this.channel.upload!(event.file!.to!, file))
      this.made.push({ action: 'file-out', name: `${file.name}, in your own files, in the folder "Applications" of OneDrive`, at: null, input: { what: 'their_file', place, key: '' }, output: null, isDone: true, asked: this.now().toISOString(), attemptId: `${file.ref}:stands`, key: null, memory: null })
      this.madeCount += 1
      const { bytes: _, ...about } = file
      await this.says('file-out', place, { text: file.name, file: { ...about, stands } })
    }
    this.holds(await this.sees(`Open the file "${file.name}" in the chat. Does it say "${this.mark}: a file from the bot", and letters such as ÄÖÜ?`), 'file')
  }

  private async 'command'(): Promise<void> {
    const event = await this.event(`Write this in the chat with the bot, or in a channel:\n\n  /nexgile-check ${this.mark}\n`, ({ key, kind, text }) => key.startsWith('command:') && kind === 'message' && text.includes(String(this.options.number)))
    this.holds(event.text === this.mark, 'text')
    this.holds(event.place.isPrivate, 'place')
    await this.says('command', event.place.id, { text: `${this.mark}: the answer to the command.` })
  }
  private async 'home-page'(): Promise<void> {
    const { id, event: { language } } = this.who!
    const kept = await this.keep('home-page', { what: 'home', place: id, key: '' }, { name: `${this.mark}: the page of the bot` })
    await this.patiently(() => this.channel.showHome!(id, { language, text: `${this.mark}: the page of the bot.`, agents: [{ title: 'Nexgile check', description: 'It only looks whether this page works.' }], waiting: null, buttons: [] }))
    Object.assign(kept, { at: 'home', isDone: true })
    await this.write()
    await this.event('Open the tab "Home" of the bot. When it is open already, open another one and come back.', ({ kind }) => kind === 'home')
    this.holds(await this.sees(`Does the page say "${this.mark}: the page of the bot"?`), 'view')
  }

  /** Where the person has named the bot in a channel. */
  private inChannel: ChannelEvent | null = null
  private async 'in-channel'(): Promise<void> {
    const readsBefore = this.channel.before !== undefined
    const words = readsBefore
      ? `Go to a channel in which the bot is. Write there first:\n\n  ${this.mark}: before\n\nThen answer this message in its thread, and name the bot with @ in front of:\n\n  ${this.mark}: in a channel\n`
      : `Go to a channel of a team in which the bot is, name the bot with @, and write behind it:\n\n  ${this.mark}: in a channel\n`
    const event = await this.event(words, ({ kind, place, text }) => kind === 'message' && place.isChannel === true && text.includes(this.mark))
    this.inChannel = event
    this.theirs('in-channel', event)
    this.holds(event.text === `${this.mark}: in a channel`, 'text')
    this.holds(!event.place.isPrivate, 'place')
    await this.says('in-channel', event.place.id, { text: `${this.mark}: the answer in the thread.` })
  }
  private async 'thread-before'(): Promise<void> {
    if (!this.inChannel) throw new NotTried('before', 'in-channel')
    const { place, key } = this.inChannel
    const before = await this.patiently(() => this.channel.before!(place.id, key, { since: null, without: new Set() }))
    const first = before.find(({ text }) => text === `${this.mark}: before`)
    this.holds(first !== undefined, 'text')
    // the bot is told of its name only, so nobody else has said where this one stands
    if (first) {
      const thread = place.id.slice(place.id.indexOf('/') + 1)
      this.theirs('thread-before', { ...this.inChannel, key: `${place.id.split('/')[0]}/${thread}` })
    }
  }

  private async 'known-person'(): Promise<void> {
    if (!this.options.knowsPeople) throw new NotTried('not_allowed')
    this.signsIn = null
    const place = this.who!.place
    await this.says('known-person', place, { text: `${this.mark}: who are you?`, asksWho: true, buttons: [{ label: 'Show who I am', link: 'https://example.com/nexgile-check' }] })
    const { person, directoryId } = await this.comes('Look at the chat. Teams answers this question for you, and asks you at most once whether it may.', async () => this.signsIn)
    this.holds(person === this.who!.id, 'person')
    this.holds(directoryId === this.who!.id, 'token')
  }

  private async 'message-changed'(): Promise<void> {
    const { key } = this.who!
    const event = await this.event(`Change your first message "${this.mark}" into:\n\n  ${this.mark}: changed\n`, ({ kind, about }) => kind === 'changed' && about === key)
    this.holds(event.text === `${this.mark}: changed`, 'text')
  }
  /** Never called as a step of its own: it stands at the end, with everything else that goes away. */
  private async 'message-deleted'(): Promise<void> {
    const { key } = this.who!
    await this.event(`Delete your first message "${this.mark}" in the chat with the bot.`, ({ kind, about }) => kind === 'deleted' && about === key)
    this.made = this.made.filter(({ attemptId }) => attemptId !== key)
    await this.write()
  }

  // ── taking away ───────────────────────────────────────────────────────────

  private async tidied(): Promise<LeftBehind[]> {
    const { program } = this.options
    if (program.parts.includes('message-deleted')) await this.part('message-deleted', this['message-deleted'])
    return this.takenAway(this.made)
  }
  /** What an earlier check has made, or this one. */
  async takenAway(made: readonly Made[]): Promise<LeftBehind[]> {
    const { program, person, tell } = this.options
    this.isTidying = true
    this.made = [...made]
    const left: LeftBehind[] = []
    const theirs: Made[] = []
    for (const one of [...made].reverse()) {
      const kept = one.input as unknown as Kept
      const isTheirs = kept.what === 'theirs' || kept.what === 'their_file'
      if (isTheirs && !(program.removesTheirs && one.at !== null)) {
        theirs.unshift(one)
        continue
      }
      tell?.({ kind: 'takes_away', name: one.name })
      try {
        await this.away(one, kept)
        await this.forget(one)
      } catch (error) {
        if (!(error instanceof ChannelProblem)) throw error
        left.push({ action: one.action, name: one.name, at: one.at, isForGood: one.at === null })
      }
    }
    if (theirs.length > 0) {
      const names = theirs.map(({ action, name }) => `  - ${name}${action === 'in-channel' || action === 'thread-before' ? ', in the channel' : ''}`).join('\n')
      const isGone = await person.yes(`A bot cannot delete what you have written. Please delete it yourself:\n${names}\nIs it gone?`)
      for (const one of theirs) {
        if (isGone) await this.forget(one)
        else left.push({ action: one.action, name: one.name, at: one.at, isForGood: false })
      }
    }
    return left
  }
  private async away(one: Made, kept: Kept): Promise<void> {
    const { bot } = this.options
    const goes = async (work: () => Promise<void>): Promise<void> => {
      await this.patiently(work).catch((error: unknown) => {
        if (!(error instanceof ChannelProblem) || error.code !== 'gone') throw error
      })
    }
    if (kept.what === 'address') return goes(() => bot.leave!())
    if (kept.what === 'home') return goes(() => bot.emptyHome!(kept.place))
    if (kept.what === 'theirs' || kept.what === 'their_file') return goes(() => bot.removeMessage(kept.place, one.at!))
    const { place, key, what } = kept
    if (what === 'message' && one.at !== null) return goes(() => bot.removeMessage(place, one.at!))
    // a file stands in a message, which has a number of its own
    if (what === 'file' && one.at !== null && !bot.removeFile) return goes(() => bot.removeMessage(place, one.at!))
    const message = this.channel.find ? await this.patiently(() => this.channel.find!(place, key, new Date(one.asked))) : null
    if (message !== null) await goes(() => bot.removeMessage(place, message))
    if (what === 'file' && one.at !== null) return goes(() => bot.removeFile!(one.at!))
    // nobody has seen its number, and nothing can look for it
    if (message === null && !this.channel.find) throw new ChannelProblem('refused', 'nobody_knows_where')
  }
}

const hashOf = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')
/** With these words a chat program says that the bot lacks a right. */
const RIGHTS = new Set(['missing_scope', 'not_allowed', 'restricted_action', 'MissingPermission', 'BotDisabledByAdmin'])
