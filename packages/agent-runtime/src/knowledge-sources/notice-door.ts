/**
 * Where SharePoint and Google Drive say that something was changed (KNW-7): two addresses for all areas, so that a company opens nothing else to the internet.
 *
 * - A notice proves nothing about what was changed, and nothing in it is believed. It brings the next question to the system forward, and that is asked with the connection of the area.
 * - Each brings the proof that this Runtime gave the system for this one channel. Without it the answer is the same whether area, channel and part are there or not.
 * - Neither a name nor an address of a notice goes into the log.
 */
import { startOfMaybe } from '@nexgile/agent-spec/cut'
import { timingSafeEqual } from 'node:crypto'
import type { Clock } from '../contracts/index.ts'
import { getChannel, type HeardNotice, hearNotices, refuseNotice, type Store } from '../store/index.ts'
import { proofOf, readToken } from './news.ts'

/** What stands in the address of a channel. It finds the channel, and proves nothing. */
export interface ChannelAsked {
  area: string | null
  channel: string | null
}
export type NoticeResult = 'taken' | 'not_proven' | 'not_json'

export interface NoticeDoorParts {
  store: Store
  clock: Pick<Clock, 'now'>
  /** The area is here, and has knowledge bases. */
  isOn(areaId: string): boolean
  /** There is something to ask soon. */
  ring(): void
  log: { info(event: string, details: Record<string, string | number>): void }
}

const SAID_EVERY_MS = 60_000
/** Microsoft puts several into one body, and never so many. */
const MOST_AT_ONCE = 1000
const LIFECYCLE: Readonly<Record<string, HeardNotice['what']>> = { reauthorizationRequired: 'renew', subscriptionRemoved: 'removed', missed: 'change' }

export class NoticeDoor {
  private refused = 0
  private saidAt = -Infinity

  constructor(private readonly parts: NoticeDoorParts) {}

  /** Microsoft asks a new address whether somebody is there, and wants the word back. Null: nobody has asked for notices to it. */
  async answerTo(asked: ChannelAsked, word: string): Promise<string | null> {
    if ((await this.channelOf(asked.area, asked.channel, 'sharepoint')) !== null) return word
    this.count()
    return null
  }

  async takeMicrosoft(asked: ChannelAsked, body: Uint8Array): Promise<NoticeResult> {
    let value: unknown
    try {
      value = (JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body)) as { value?: unknown } | null)?.value
    } catch {
      return 'not_json'
    }
    const all = (Array.isArray(value) ? value : []).slice(0, MOST_AT_ONCE).filter((one): one is Record<string, unknown> => typeof one === 'object' && one !== null)
    const text = (one: unknown): string | null => (typeof one === 'string' && one !== '' && one.length <= 200 ? one : null)
    // all of one address are of one subscription. Whoever puts several proofs into one body gets nothing for the first one
    const [token, there] = [text(all[0]?.clientState), text(all[0]?.subscriptionId)]
    const isOne = all.every((one) => one.clientState === token && one.subscriptionId === there)
    return this.take(asked, 'sharepoint', isOne ? token : null, there, null, all.map((one) => {
      const event = text(one.lifecycleEvent)
      return { what: event === null ? 'change' : (LIFECYCLE[event] ?? 'change'), number: null, id: text(one.id) }
    }))
  }

  async takeGoogle(asked: ChannelAsked, headerOf: (name: string) => string | null): Promise<NoticeResult> {
    const number = Number(headerOf('x-goog-message-number') ?? Number.NaN)
    if (!Number.isSafeInteger(number) || number < 1) return this.refuse(asked, 'google_drive')
    const what = headerOf('x-goog-resource-state') === 'sync' ? 'sync' : 'change'
    return this.take(asked, 'google_drive', headerOf('x-goog-channel-token'), headerOf('x-goog-channel-id'), startOfMaybe(headerOf('x-goog-resource-id'), 500) ?? null, [{ what, number, id: null }])
  }

  private async take(asked: ChannelAsked, system: string, token: string | null, there: string | null, aboutThere: string | null, notices: readonly HeardNotice[]): Promise<NoticeResult> {
    const given = token === null ? null : readToken(token)
    if (given === null || there === null || notices.length === 0) return this.refuse(asked, system)
    const channel = await this.channelOf(given.areaId, given.channel, system)
    const isProven = timingSafeEqual(Buffer.from(proofOf(given.secret), 'hex'), Buffer.from(channel?.proof ?? proofOf(''), 'hex')) && channel !== null
    if (!isProven || (channel.there !== null && channel.there !== there) || (system === 'google_drive' && there !== channel.id)) return this.refuse(asked, system)
    const isHere = await this.parts.store.inArea(given.areaId, (tx) => hearNotices(tx, channel, { there, aboutThere, notices }, this.parts.clock.now()), 'sources.hear')
    if (!isHere) return this.refuse(asked, system)
    this.parts.ring()
    return 'taken'
  }

  private async channelOf(area: string | null, channel: string | null, system: string): ReturnType<typeof getChannel> {
    if (area === null || channel === null || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(channel) || !this.parts.isOn(area)) return null
    const found = await this.parts.store.inArea(area, (tx) => getChannel(tx, channel), 'sources.channel')
    return found?.system === system ? found : null
  }

  /** Counted where people look after the source when it came to an address that is really there, and else in the log. */
  private async refuse({ area, channel }: ChannelAsked, system: string): Promise<'not_proven'> {
    const found = await this.channelOf(area, channel, system)
    if (found) await this.parts.store.inArea(area!, (tx) => refuseNotice(tx, found.watch), 'sources.refuse')
    this.count()
    return 'not_proven'
  }

  /** One line for all of a minute: anybody can send what is wrong. */
  private count(): void {
    this.refused++
    const now = this.parts.clock.now().getTime()
    if (now - this.saidAt < SAID_EVERY_MS) return
    this.parts.log.info('source_notices_refused', { count: this.refused })
    this.saidAt = now
    this.refused = 0
  }
}
