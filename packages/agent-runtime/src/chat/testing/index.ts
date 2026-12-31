/**
 * A chat program that lies in memory. It refuses what the real ones refuse: a wrong signature, an old
 * event, a message that is too long, a place in which the bot is not. Its proof is that of Slack: HMAC with SHA-256 over the time and the body.
 */
import { createHmac, timingSafeEqual } from 'node:crypto'
import { ChannelProblem, type Channel, type ChannelEvent, type Message, type OutgoingFile, type RawEvent } from '../channel.ts'

export { buttonsIn, certificate, wordsIn, wordsOfCard } from './shown.ts'

const LONGEST = 4000
const OLD_MS = 5 * 60_000

export interface Sent {
  id: string
  place: string
  key: string
  message: Message
  changed: number
}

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
