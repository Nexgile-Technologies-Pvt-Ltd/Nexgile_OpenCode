/**
 * A chat program that lies in memory, and conversations in which the test answers. It refuses what the real ones refuse: a wrong signature, an old
 * event, a message that is too long, a place in which the bot is not. Its proof is that of Slack: HMAC with SHA-256 over the time and the body.
 */
import { createHmac, timingSafeEqual } from 'node:crypto'
import { ChannelProblem, type AnswerFile, type Channel, type ChannelEvent, type Message, type OutgoingFile, type RawEvent } from '../channel.ts'
import type { Asked, Said, TalkAgent, TalkAnswer, Talks, Turn } from '../talks.ts'

const LONGEST = 4000
const OLD_MS = 5 * 60_000

export interface Sent {
  id: string
  place: string
  key: string
  message: Message
  changed: number
}

/** What an agent says, with everything else empty. */
export const saying = (text: string, more: Partial<TalkAnswer> = {}): TalkAnswer => ({ text, agent: 'Help desk', sources: [], files: [], link: null, seenBy: 'asker', ...more })

/** What happens to the next calls, once each. `lost_answer`: the message is there, and nobody hears it. */
export type Fault = 'busy' | 'away' | 'login' | 'refused' | 'gone' | 'lost_answer'

export class MadeUpChannel implements Channel {
  readonly sent: Sent[] = []
  readonly works_: string[] = []
  readonly faults: Fault[] = []
  /** How long a call takes. */
  delayMs = 0
  busyForMs = 1000
  /** Places in which the bot is not. */
  readonly without = new Set<string>()
  bot = 'Finance agents'
  files: 'everywhere' | 'privately' = 'everywhere'
  takesCards: boolean | 'names' = true
  /** It answers in chats with one person alone. */
  isForOne = false
  chatLink?: string
  /** Files that people have sent, by `ref`, and those that they have taken, by `to`. */
  readonly there = new Map<string, Uint8Array>()

  constructor(
    readonly kind: string,
    private readonly secret: string,
    private readonly now: () => Date,
    /** `chat`: "Made-up chat". */
    readonly title: string = `Made-up ${kind}`,
  ) {}

  /** An event as the chat program sends it. */
  event(event: Partial<ChannelEvent> & { key: string }, more: { at?: Date; secret?: string } = {}): RawEvent {
    const person = event.person === undefined ? { id: 'T1/mia', name: 'Mia M.' } : event.person
    const whole: ChannelEvent = { kind: 'message', person, place: { id: `dm:${person?.id}`, isPrivate: true }, text: '', files: [], language: 'en', ...event }
    const body = new TextEncoder().encode(JSON.stringify(whole))
    const time = String((more.at ?? this.now()).getTime())
    return { headers: new Headers({ 'x-time': time, 'x-signature': this.sign(more.secret ?? this.secret, time, body) }), body }
  }

  private sign(secret: string, time: string, body: Uint8Array): string {
    return createHmac('sha256', secret).update(`v0:${time}:`).update(body).digest('hex')
  }

  check({ headers, body }: RawEvent): Promise<'right' | 'wrong' | 'old'> {
    const time = headers.get('x-time') ?? ''
    const [given, wanted] = [Buffer.from(headers.get('x-signature') ?? ''), Buffer.from(this.sign(this.secret, time, body))]
    if (given.length !== wanted.length || !timingSafeEqual(given, wanted)) return Promise.resolve('wrong')
    return Promise.resolve(Math.abs(this.now().getTime() - Number(time)) > OLD_MS ? 'old' : 'right')
  }

  read({ body }: RawEvent): ReturnType<Channel['read']> {
    const event = JSON.parse(new TextDecoder().decode(body)) as ChannelEvent & { hello?: string; signsIn?: string | null }
    if (event.signsIn !== undefined) {
      const { person, place, language, signsIn } = event
      return { kind: 'signs_in', person: person!, place, language, directoryId: () => Promise.resolve(signsIn), known: { body: 'known', type: 'text/plain' }, unknown: { body: 'unknown', type: 'text/plain', status: 412 } }
    }
    return event.hello === undefined ? { kind: 'event', event } : { kind: 'answer', body: event.hello, type: 'text/plain' }
  }

  parts({ text, ...rest }: Message): Message[] {
    const texts = text.length === 0 ? [''] : (text.match(new RegExp(`[^]{1,${LONGEST}}`, 'gu')) ?? [])
    return texts.map((part, i) => (i === texts.length - 1 ? { text: part, ...rest } : { text: part }))
  }

  private async call(place?: string): Promise<Fault | undefined> {
    if (this.delayMs > 0) await Bun.sleep(this.delayMs)
    if (place !== undefined && this.without.has(place)) throw new ChannelProblem('gone', 'not_in_channel')
    const fault = this.faults.shift()
    if (fault !== undefined && fault !== 'lost_answer') throw new ChannelProblem(fault, fault === 'busy' ? 'rate_limited' : `made_up_${fault}`, fault === 'busy' ? this.busyForMs : null)
    return fault
  }

  async answer(place: string, message: Message, key: string): Promise<string> {
    const fault = await this.call(place)
    if (message.text.length > LONGEST) throw new ChannelProblem('refused', 'msg_too_long')
    const id = `m${this.sent.length + 1}`
    this.sent.push({ id, place, key, message, changed: 0 })
    if (fault === 'lost_answer') throw new TypeError('the line is gone')
    return id
  }

  async change(place: string, id: string, message: Message): Promise<void> {
    await this.call(place)
    const there = this.sent.find((one) => one.id === id && one.place === place)
    if (!there) throw new ChannelProblem('refused', 'message_not_found')
    Object.assign(there, { message, changed: there.changed + 1 })
  }

  async sendFile(place: string, { name, bytes }: OutgoingFile, key: string): Promise<string> {
    return this.answer(place, { text: `${name}: ${new TextDecoder().decode(await bytes())}` }, key)
  }

  async upload(to: string, { bytes }: OutgoingFile): Promise<string> {
    await this.call()
    this.there.set(to, await bytes())
    return `at ${to}`
  }

  async file(ref: string): Promise<Uint8Array> {
    await this.call()
    const bytes = this.there.get(ref)
    if (!bytes) throw new ChannelProblem('refused', 'file_not_found')
    return bytes
  }

  async openPrivate(personId: string): Promise<string> {
    await this.call(`dm:${personId}`)
    return `dm:${personId}`
  }

  async find(place: string, key: string): Promise<string | null> {
    await this.call(place)
    return this.sent.find((one) => one.place === place && one.key === key)?.id ?? null
  }

  works(place: string): Promise<void> {
    this.works_.push(place)
    return Promise.resolve()
  }

  async about(): Promise<{ bot: string; place: string }> {
    await this.call()
    return { bot: this.bot, place: 'acme-dev' }
  }

  /** What stands in a place, in its order. */
  in(place: string): string[] {
    return this.sent.filter((one) => one.place === place).map(({ message }) => message.text)
  }
}

/** Conversations in which the test says what an agent answers. The same key gives the same turn, as those of the Runtime do. */
export class MadeUpTalks implements Talks {
  readonly said: Said[] = []
  readonly turns = new Map<string, { said: Said; conversation: string; turn: Turn }>()
  offered: TalkAgent[] = [{ id: 'help.desk', title: 'Help desk' }]
  /** Null: the agent works until the test answers by hand. */
  answer: ((said: Said) => Turn) | null = ({ text, seenBy }) => ({ kind: 'done', answer: saying(`About "${text}"`, { seenBy }) })
  refuses: string | null = null
  /** The files of answers, by `ref`, for `owner` alone. */
  readonly files = new Map<string, { owner: string; file: AnswerFile; bytes: Uint8Array }>()

  agents(): Promise<TalkAgent[]> {
    return Promise.resolve(this.offered)
  }

  async say(said: Said): ReturnType<Talks['say']> {
    if (this.refuses !== null) return { kind: 'refused', message: this.refuses }
    const there = this.turns.get(said.key)
    if (there) return { kind: 'taken', conversation: there.conversation, turn: said.key }
    for (const { bytes } of said.files) await bytes()
    this.said.push(said)
    const conversation = said.conversation ?? `talk-${this.turns.size + 1}`
    this.turns.set(said.key, { said, conversation, turn: this.answer?.(said) ?? { kind: 'works', answer: saying('', { seenBy: said.seenBy }) } })
    return { kind: 'taken', conversation, turn: said.key }
  }

  /** The agent has written so far, or is done with it. */
  now(text: string, turn: { kind: 'works'; waits?: 'for_person' | 'held' } | { kind: 'done' } = { kind: 'works' }): void {
    const last = [...this.turns.values()].at(-1)!
    last.turn = { ...turn, answer: saying(text, { seenBy: last.said.seenBy }) }
  }

  stop(_areaId: string, { personId, turn }: Asked): Promise<boolean> {
    const there = this.turns.get(turn)
    if (there?.turn.kind !== 'works' || there.said.person.id !== personId) return Promise.resolve(false)
    there.turn = { kind: 'stopped', answer: there.turn.answer }
    return Promise.resolve(true)
  }

  file(_areaId: string, personId: string, ref: string): ReturnType<Talks['file']> {
    const there = this.files.get(ref)
    return Promise.resolve(there?.owner === personId ? there : null)
  }

  turn(_areaId: string, { turn }: { turn: string }): Promise<Turn> {
    return Promise.resolve(this.turns.get(turn)?.turn ?? { kind: 'gone' })
  }
}
