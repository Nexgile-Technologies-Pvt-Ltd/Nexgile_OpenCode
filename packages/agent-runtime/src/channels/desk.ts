/**
 * The one way between the chat programs and the agents of an area (CHN-1). An event is kept before anything is done with it, so the chat program
 * hears at once that it arrived, and the same event a second time is known. Then, in the order of each place:
 *
 * 1. Who is it? Whoever has not shown it gets a link in a chat with them alone, and no answer about anything.
 * 2. May they still be here? Whoever has no role in the area any more is told so, and nothing else.
 * 3. Their words go to the agent as a message of a conversation of the Runtime, with its rules, limits, approvals, checks and record.
 * 4. The answer goes into the outbox, and from there to the place of the question. It grows there while the agent writes it. What is for the asker
 *    alone goes to them alone.
 *
 * What waits for a person goes the other way: they get a card, and answer with its buttons (`cards.ts`).
 *
 * Any number of programs may do this at the same time, and one that is stopped in the middle leaves nothing behind that the next one does not find.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { nameOfSign, withoutStrange } from '@nexgile/agent-spec/signs'
import { pause } from '../clock/index.ts'
import { areaInWords, isForTests, testSentence } from '../for-tests/index.ts'
import { inboxLink } from '../people/index.ts'
import { openSecret, sealSecret, SecretUnreadable, type SealedSecret } from '../secrets/index.ts'
import {
  addChannelMessage, addTrouble, askedChannelEvent, changeIsSeenTo, completeChannelEvent, countRefusedEvents, delayChannelEvent, deleteOldChannelRows, dropChannelTalk, endBeforeItComes, endChannelEvent, findHeldEvent, getArea, getAsked, getChannelMessage, getChannelPerson, getChannelTalk, getPersonInArea, holdChannelEvent, personOfChannel,
  holdArea, holdNewEvent, holdQuestion, hurryChannelMessages, keepChannelEvent, keepPrivatePlace, knownOfPlace, listAskedOf, listLinksBeforeEnd, listWhoIsWho, moveChannelMessage, noteChannelState, noteTold, putChannelTalk, releaseHeldEvents, rewriteChannelMessage, rewriteHeldEvent, rewriteNewEvent, seeChannelPerson, sha256, takeChannelEvent,
  type AreaTx, type ChannelEventRow, type ChannelPersonRow, type PersonInArea,
} from '../store/index.ts'
import type { Asks } from './asks.ts'
import { Cards, isOfCard } from './cards.ts'
import { withWords } from '../claims/index.ts'
import { saidProblem } from '../conversations/sentences.ts'
import { ChannelProblem, type AtOnce, type Channel, type ChannelEvent, type Language, type Message, NEVER, type RawEvent, type Read, type SaidBefore, type SignsIn, wordOf } from '../chat/index.ts'
import { type WhereWaits, whereWaits } from '../waiting/index.ts'
import { ChannelLinks, codeIn, hasRole, OFFER_MS } from './links.ts'
import { LEASE_MS, noteProblem, type OutboxDeps, sendNextMessage } from './outbox.ts'
import type { TalkAgent, TalkAnswer, Talks, Turn } from './talks.ts'
import { isNew, isStop, say, type Words } from './words.ts'

const SECOND = 1000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
/** An event that fails again and again, such as for a mistake in this program, must not stand in front of the others for ever. */
const MOST_TRIES = 6
/** Somebody who writes three lines gets one link. */
const TELL_LINK_AGAIN_MS = MINUTE
const TELL_NO_ROLE_AGAIN_MS = HOUR
/** The operators hear of refused events once in this time: anybody can send what is wrong. */
const TELL_REFUSED_MS = MINUTE
/** So long a question waits for a word about who should answer it. */
const CHOICE_MS = HOUR
/** So long nobody else touches a question while a change of it is seen to. */
const HOLD_MS = 5 * MINUTE
/** An answer is shown while it is written from so many characters on: a word alone says nothing. */
const GROWS_FROM = 20
/** Nobody is told of a message that changes. After this time the answer comes as a new one, so that whoever has gone on to something else hears of it. */
const TELLS_AFTER_MS = 2 * MINUTE
/** A chat program repeats an event for an hour at most. */
const KEEP_MS = 30 * DAY
const PAUSE_MS = SECOND
/** So often each chat program is asked who the bot is. */
const LOOK_MS = 5 * MINUTE
const AT_ONCE = 8
/** So long an event waits for a chat program that is away or does not take the login of the bot. */
const GIVE_UP_MS = HOUR
/** An answer that nobody has looked at for so long is written on by another program, or by nobody. */
const FORGET_MS = 2 * MINUTE
/** What was written longer ago than this is not answered any more: the chat program brings it late when nobody could be reached. */
const TOO_OLD_MS = HOUR
/** So long after the last one, more photos of the same moment are waited for. */
const TOGETHER_MS = 1500
/** On the page that a bot has for each person. */
const MOST_ON_PAGE = 10
const LONGEST_TEXT = 100_000

/** What the settings of an area say about one of its channels. */
export interface ChannelOfArea {
  channel: Channel
  /** The agents that answer there, in this order. */
  agents: readonly string[]
  /** Also in channels of teams, and not only in chats. */
  inChannels?: boolean
}

/** What waits for a person in the Console. */
export interface WaitsForPerson {
  /** The next deadline first. */
  entries: Array<{ title: string; until: Date; link: string }>
  more: number
  /** Where all of it stands. */
  link: string
}

export interface ChannelDeskDeps extends OutboxDeps {
  talks: Talks
  /** What people answer on a card. Without it, nobody gets one. */
  asks?: Asks
  /** Of the areas in which channels are switched on, also those that have none yet. What it holds may change while the desk works. */
  channels: ReadonlyMap<string, readonly ChannelOfArea[]>
  /** Channels are turned off in this area for a while. What people ask is not kept and reaches no agent: they hear that nobody answers here now. */
  rests?(areaId: string): boolean
  /** Brings what `channels` holds up to date. Another copy of the program may have got a channel a moment ago, and its first event comes here. */
  look?(): Promise<void>
  /** Where people open the Runtime, `https://agents.example.com`. */
  address: string
  /** After so many days without a sign-in, people lose the roles that they have through their groups. Without it, they keep them. */
  rolesEndAfterDays?: number
  /** For the page that some chat programs have for each person. Without it, nothing waits for anybody. */
  waitsFor?(areaId: string, person: PersonInArea, most: number): Promise<WaitsForPerson>
}

/** `not_proven`: nobody knows whether this comes from the chat program, or there is no such channel. Whoever sent it is told nothing more. */
export type TakenEvent = { kind: 'not_proven' } | { kind: 'kept' | 'repeated' | 'nothing' } | ({ kind: 'answer' } & AtOnce)

export type TestSent = 'sent' | 'not_linked' | 'no_channel'

/** So many days before they lose the roles of their groups, people who are only in a chat program hear it there: once, and once more when it is near. */
const TELL_END_DAYS = [3, 14] as const

/** Where a person shows who they are. */
export const linkAddress = (address: string, areaId: string, token: string): string => `${address.replace(/\/+$/, '')}/channel-link?${new URLSearchParams({ area: areaId, link: token })}`

interface AtWork {
  row: ChannelEventRow
  event: ChannelEvent
  of: ChannelOfArea
  person: ChannelPersonRow
}

export class ChannelDesk {
  readonly links: ChannelLinks
  private readonly refused = new Map<string, { count: number; toldAt: number }>()
  private woken = new AbortController()
  private readonly cleanedAt = new Map<string, number>()
  /** How far an answer has grown, by its event. Another program that does not know it says the same once more. `at`: when it was changed, and `seenAt`: when somebody looked at it. */
  private readonly grown = new Map<string, { text: string; at: number; seenAt: number }>()
  /** The chat programs that fetch their events themselves, and what ends that. */
  private readonly listening = new Map<Channel, { ends: AbortController; isOver: Promise<void> }>()
  private readonly cards: Cards | null

  constructor(private readonly deps: ChannelDeskDeps) {
    this.links = new ChannelLinks(deps)
    const { asks } = deps
    this.cards = asks === undefined ? null : new Cards({ ...deps, asks }, {
      channelOf: (areaId, kind) => this.of(areaId, kind)?.channel ?? null,
      privatePlace: (areaId, channel, person) => this.chatWith(areaId, channel, person),
      out: (tx, areaId, to, key, place, message, needsRole) => this.out(tx, areaId, to, key, place, message, needsRole),
      rewrite: (tx, areaId, key, message, needsRole) => this.rewrite(tx, areaId, key, message, needsRole),
      end: (tx, areaId, at, result, messages) => {
        // a card is for one person, and so is every word about it
        const place = at.event.place.isPrivate ? at.event.place.id : at.person.privatePlace
        return this.end(tx, areaId, { ...at, of: this.of(areaId, at.row.kind)! }, result, place === null ? [] : messages.map((message) => ({ place, message })))
      },
      wake: () => this.wake(),
    })
  }

  of(areaId: string, kind: string): ChannelOfArea | null {
    return this.deps.channels.get(areaId)?.find(({ channel }) => channel.kind === kind) ?? null
  }

  // ── the door ───────────────────────────────────────────────────────────────

  /** Checks an event and keeps it. Nothing else happens before the chat program has its answer. */
  async take(areaId: string, kind: string, raw: RawEvent): Promise<TakenEvent> {
    const before = this.of(areaId, kind)
    const first = await before?.channel.check(raw)
    if (first !== 'right') await this.deps.look?.()
    const of = this.of(areaId, kind)
    if (!of) return { kind: 'not_proven' }
    const proof = of === before ? first! : await of.channel.check(raw)
    if (proof !== 'right') {
      await this.refuse(areaId, kind, proof)
      return { kind: 'not_proven' }
    }
    return this.keep(areaId, of, of.channel.read(raw))
  }

  private async keep(areaId: string, of: ChannelOfArea, read: Read): Promise<TakenEvent> {
    const { kind } = of.channel
    if (read.kind === 'signs_in') return { kind: 'answer', ...(await this.signIn(areaId, of, read)) }
    // only a bot that works on tasks in channels is told this
    if (read.kind === 'ended') return { kind: 'nothing' }
    if (read.kind !== 'event') return read
    const { event, atOnce } = read
    const isNew = await this.deps.store.inArea(areaId, (tx) => (event.together === undefined ? this.keepOne(tx, areaId, kind, event) : this.keepTogether(tx, areaId, kind, event)), 'channels.keep')
    if (isNew) this.wake()
    return atOnce ? { kind: 'answer', ...atOnce } : { kind: isNew ? 'kept' : 'repeated' }
  }

  private keepOne(tx: AreaTx, areaId: string, kind: string, event: ChannelEvent, key = event.key, from?: Date): Promise<boolean> {
    const id = Bun.randomUUIDv7()
    return keepChannelEvent(tx, { id, kind, key: keyOf(key), ...(event.about !== undefined && { about: keyOf(event.about) }), place: event.place.id, sealed: this.sealEvent(areaId, id, event), at: this.deps.clock.now(), ...(from && { from }) })
  }

  /** Photos that somebody has sent as one are one question. The first waits a moment for the others, and one that comes later is a question of its own. */
  private async keepTogether(tx: AreaTx, areaId: string, kind: string, event: ChannelEvent): Promise<boolean> {
    const from = new Date(this.deps.clock.now().getTime() + TOGETHER_MS)
    const key = `together:${event.place.id}:${event.together}`
    if (await this.keepOne(tx, areaId, kind, event, key, from)) return true
    const there = await holdNewEvent(tx, { kind, key: keyOf(key) })
    if (!there) return this.keepOne(tx, areaId, kind, event)
    const { text, files, ...first } = this.eventOf(areaId, there)
    const more = event.files.filter(({ ref }) => !files.some((one) => one.ref === ref))
    if (more.length === 0) return false
    await rewriteNewEvent(tx, there.id, this.sealEvent(areaId, there.id, { ...first, text: [text, event.text].filter((part) => part !== '').join('\n'), files: [...files, ...more] }), from)
    return true
  }

  /** The chat program shows who this is, with a word of the company's own sign-in service. Then nobody needs a link and a number. */
  private async signIn(areaId: string, of: ChannelOfArea, { person: outside, place, language, directoryId, known, unknown }: SignsIn): Promise<AtOnce> {
    const directory = await directoryId()
    if (directory === null) return unknown
    const { kind } = of.channel
    const isKnown = await this.write(areaId, async (tx) => {
      // the record of the area says who was linked, and who changes the settings of a channel holds the area first too
      await holdArea(tx)
      const { id } = await seeChannelPerson(tx, { id: Bun.randomUUIDv7(), kind, outsideId: outside.id, name: startOf(outside.name, 500), privatePlace: place.isPrivate ? place.within ?? place.id : null, language, at: this.deps.clock.now() })
      const person = (await getChannelPerson(tx, id, { hold: true }))!
      // each program of a person, such as the one on the phone, says it for itself
      if (person.personId !== null) return true
      const found = await this.links.byDirectory(tx, person, directory)
      if (found) await this.out(tx, areaId, { kind, channelPersonId: id }, `linked:${Bun.randomUUIDv7()}`, place.id, { text: await this.saysLinked(tx, id, found.name, language) })
      return found !== null
    }, 'channels.sign_in')
    return isKnown ? known : unknown
  }

  /** What they asked before they were known is answered now. */
  private async saysLinked(tx: AreaTx, channelPersonId: string, name: string, language: Language): Promise<string> {
    const held = await releaseHeldEvents(tx, channelPersonId, this.deps.clock.now())
    // whoever only pressed the button that begins a chat has asked nothing yet
    const isQuestion = ({ choice, text, files, rest }: ChannelEvent): boolean => choice === undefined && (text.trim() !== '' || files.length > 0 || rest !== undefined)
    return say(language, held.some((one) => isQuestion(this.eventOf(tx.area, one))) ? 'linked_and_answers' : 'linked', { person: name })
  }

  private async refuse(areaId: string, kind: string, proof: 'wrong' | 'old'): Promise<void> {
    const at = this.deps.clock.now()
    const name = JSON.stringify([areaId, kind, proof])
    const seen = this.refused.get(name) ?? { count: 0, toldAt: -Infinity }
    seen.count += 1
    this.refused.set(name, seen)
    if (at.getTime() - seen.toldAt >= TELL_REFUSED_MS) await this.tellRefused(areaId, name)
  }

  private async tellRefused(areaId: string, name: string): Promise<void> {
    const seen = this.refused.get(name)!
    if (seen.count === 0) return
    const [, kind, proof] = JSON.parse(name) as [string, string, 'wrong' | 'old']
    const [at, count] = [this.deps.clock.now(), seen.count]
    this.refused.set(name, { count: 0, toldAt: at.getTime() })
    const why = proof === 'wrong' ? 'Its proof is wrong. Perhaps the bot has another secret here than there, or somebody tries.' : 'Its time is more than five minutes away from the time of this machine. Perhaps a clock is wrong, or somebody sent a copy.'
    await this.deps.store.inArea(areaId, async (tx) => {
      await countRefusedEvents(tx, kind, count, at)
      await addTrouble(tx, { code: 'channel.refused', about: { channel: kind, reason: proof }, message: `An event for the channel "${this.of(areaId, kind)?.channel.title ?? kind}" was refused. ${why}`, at })
    }, 'channels.refused')
  }

  // ── the clockwork ──────────────────────────────────────────────────────────

  /** Something came in, or is there to be sent: whoever waits looks now. */
  wake(): void {
    this.woken.abort()
  }

  /**
   * Works until `signal` is aborted. What comes in and what goes out have loops of their own, and so has each area: an agent that takes long to
   * accept a message holds up no answer, and a chat program that is away nobody else.
   */
  async run(signal: AbortSignal): Promise<void> {
    const again = async (work: () => Promise<number>, ms: number, wakes: boolean, until = signal): Promise<void> => {
      while (!until.aborted) {
        if (this.woken.signal.aborted) this.woken = new AbortController()
        const { woken } = this
        const did = await work()
        if (did === 0) await pause(this.deps.clock, ms, wakes ? AbortSignal.any([until, woken.signal]) : until).catch(() => {})
      }
    }
    const where = { events: whereWaits(this.deps, 'channels.events_where', ['channelEvents']), messages: whereWaits(this.deps, 'channels.messages_where', ['channelMessages']), cards: whereWaits(this.deps, 'channels.cards_where', ['channelCards']) }
    const due = async (list: WhereWaits, areaId: string, work: () => Promise<boolean>, until: AbortSignal): Promise<number> => ((await list.isIn(areaId)) ? this.each(areaId, work, until) : 0)
    // an area can get its first channel while the desk works, and one that has none any more has no work
    const atWork = new Map<string, { ends: AbortController; isOver: Promise<unknown> }>()
    const over: Array<Promise<unknown>> = []
    const workWhereChannelsAre = (): void => {
      for (const [areaId, { ends, isOver }] of atWork) {
        if (this.deps.channels.has(areaId)) continue
        ends.abort()
        over.push(isOver)
        atWork.delete(areaId)
      }
      for (const areaId of this.deps.channels.keys()) {
        if (atWork.has(areaId)) continue
        const ends = new AbortController()
        const until = AbortSignal.any([signal, ends.signal])
        const isOver = Promise.all([
          again(() => due(where.events, areaId, () => this.nextEvent(areaId), until), PAUSE_MS, true, until),
          again(() => due(where.messages, areaId, () => this.nextMessage(areaId, until), until), PAUSE_MS, true, until),
          again(() => due(where.cards, areaId, () => this.nextCard(areaId), until), PAUSE_MS, true, until),
          again(() => this.keepOrder(areaId).then(() => 0), MINUTE, false, until),
        ])
        atWork.set(areaId, { ends, isOver })
      }
    }
    await Promise.all([
      again(() => this.lookAtBots().then(() => 0), LOOK_MS, false),
      again(() => {
        workWhereChannelsAre()
        return Promise.resolve(this.listen())
      }, PAUSE_MS, true),
    ])
    await Promise.all([...over, ...[...atWork.values()].map(({ isOver }) => isOver)])
    const lines = [...this.listening.values()]
    for (const { ends } of lines) ends.abort()
    await Promise.all(lines.map(({ isOver }) => isOver))
  }

  /** Lets each chat program listen that fetches its events itself, and ends that for each that the settings do not name any more. */
  private listen(): 0 {
    const all = new Map([...this.deps.channels].flatMap(([areaId, channels]) => channels.flatMap((of) => (of.channel.listen ? [[of.channel, { areaId, of }] as const] : []))))
    for (const [channel, { ends }] of this.listening) {
      if (all.has(channel)) continue
      ends.abort()
      this.listening.delete(channel)
    }
    for (const [channel, { areaId, of }] of all) {
      if (this.listening.has(channel)) continue
      const ends = new AbortController()
      const isOver = channel.listen!({
        take: async (read) => {
          const taken = await this.keep(areaId, of, read)
          return taken.kind === 'answer' ? taken : null
        },
        changed: () => void this.lookAtBot(areaId, channel.kind),
      }, ends.signal).catch((error: unknown) => {
        this.deps.log.warn('channels.not_listening', { area: areaId, channel: channel.kind, error: nameOf(error) })
        this.listening.delete(channel)
      })
      this.listening.set(channel, { ends, isOver })
    }
    return 0
  }

  /** Does everything that is due now, one after the other. How much it was. For whoever sets the clock, and waits for no loop. */
  async round(): Promise<number> {
    let count = 0
    for (const areaId of this.deps.channels.keys()) {
      count += await this.each(areaId, () => this.nextEvent(areaId))
      count += await this.each(areaId, () => this.nextCard(areaId))
      count += await this.each(areaId, () => this.nextMessage(areaId))
      await this.keepOrder(areaId)
    }
    return count
  }

  /** Until nothing is due. Several at a time as soon as there is something, and one look when there is nothing. */
  private async each(areaId: string, work: () => Promise<boolean>, signal?: AbortSignal): Promise<number> {
    let count = 0
    const all = async (): Promise<void> => {
      while (!signal?.aborted && (await work())) count += 1
    }
    try {
      if (signal?.aborted || !(await work())) return 0
      count = 1
      await Promise.all(Array.from({ length: AT_ONCE }, all))
    } catch (error) {
      this.deps.log.warn('channels.round_failed', { area: areaId, error: nameOf(error) })
      // the database is away: nothing of what waits is lost
      return 0
    }
    return count
  }

  private nextCard(areaId: string): Promise<boolean> {
    return this.rests(areaId) ? Promise.resolve(false) : (this.cards?.next(areaId) ?? Promise.resolve(false))
  }

  private nextMessage(areaId: string, signal?: AbortSignal): Promise<boolean> {
    return sendNextMessage(this.deps, areaId, (kind) => this.of(areaId, kind)?.channel ?? null, (area, personId, ref) => this.deps.talks.file(area, personId, ref), signal)
  }

  /** Links of people who have left, and rows that are old. Also in an area that has no bot any more. */
  async clean(areaId: string): Promise<number> {
    await this.links.round(areaId)
    const before = new Date(this.deps.clock.now().getTime() - KEEP_MS)
    return await this.deps.store.inArea(areaId, (tx) => deleteOldChannelRows(tx, before), 'channels.clean')
  }

  /** What was refused since the last word about it, and what has no use any more. */
  private async keepOrder(areaId: string): Promise<void> {
    const now = this.deps.clock.now().getTime()
    try {
      for (const [name, { toldAt }] of this.refused) if ((JSON.parse(name) as string[])[0] === areaId && now - toldAt >= TELL_REFUSED_MS) await this.tellRefused(areaId, name)
      for (const [id, { seenAt }] of this.grown) if (now - seenAt > FORGET_MS) this.grown.delete(id)
      if (now - (this.cleanedAt.get(areaId) ?? -Infinity) < HOUR) return
      await this.tellRolesEnd(areaId)
      await this.clean(areaId)
      this.cleanedAt.set(areaId, now)
    } catch (error) {
      this.deps.log.warn('channels.not_cleaned', { area: areaId, error: nameOf(error) })
    }
  }

  /**
   * Whoever approves and asks in a chat program alone never opens the Console, and would lose their roles without a word: nothing that they do there
   * shows whether they are still in their groups. Those who cannot be told now are looked at again after an hour.
   */
  private async tellRolesEnd(areaId: string): Promise<void> {
    const { store, clock, rolesEndAfterDays: days } = this.deps
    if (days === undefined) return
    const now = clock.now().getTime()
    const { area, links } = await store.inArea(areaId, async (tx) => ({ area: (await getArea(tx))!, links: await listLinksBeforeEnd(tx, new Date(now - (days - TELL_END_DAYS.at(-1)!) * DAY)) }), 'channels.roles_end')
    for (const { id, kind, seenAt } of links) {
      const of = this.of(areaId, kind)
      const person = of && (await store.inArea(areaId, (tx) => getChannelPerson(tx, id), 'channels.roles_end'))
      if (!of || !person?.personId) continue
      const until = new Date(seenAt.getTime() + days * DAY)
      const near = TELL_END_DAYS.find((one) => until.getTime() - now <= one * DAY)!
      const key = `roles_end:${id}:${seenAt.getTime()}:${near}`
      if (await store.inArea(areaId, (tx) => getChannelMessage(tx, key), 'channels.roles_end')) continue
      try {
        const place = await this.chatWith(areaId, of.channel, person)
        if (place === null) continue
        const language = person.language ?? 'en'
        const day = new Intl.DateTimeFormat(language === 'de' ? 'de-DE' : 'en-GB', { timeZone: area.timeZone, dateStyle: 'long' })
        const text = say(language, 'roles_end', { area: areaInWords(area.name, isForTests(area), language), seen: day.format(seenAt), days: String(days), until: day.format(Math.max(until.getTime(), now)) })
        await this.write(areaId, (tx) => this.out(tx, areaId, { kind, channelPersonId: id }, key, place, { text, buttons: [{ label: say(language, 'sign_in_button'), link: inboxLink(this.deps.address, areaId) }] }, true), 'channels.roles_end')
      } catch (error) {
        this.deps.log.warn('channels.roles_end_not_told', { area: areaId, channel: kind, error: nameOf(error) })
      }
    }
  }

  /** Asks each chat program who the bot is there. So the page says whether its login holds, also before somebody writes. */
  async lookAtBots(): Promise<void> {
    await Promise.all([...this.deps.channels].flatMap(([areaId, channels]) => channels.map(({ channel }) => this.lookAtBot(areaId, channel.kind))))
  }

  /** The same for one of them, after somebody has set it up or given it another secret. */
  async lookAtBot(areaId: string, kind: string): Promise<void> {
    const of = this.of(areaId, kind)
    if (!of) return
    const seen = await of.channel.about().then((about) => ({ state: 'works' as const, ...about }), (error: unknown) => ({ state: error instanceof ChannelProblem && error.code === 'login' ? 'login' as const : 'away' as const }))
    // it has become another bot in the meantime
    if (this.of(areaId, kind)?.channel !== of.channel) return
    const at = this.deps.clock.now()
    await this.deps.store.inArea(areaId, async (tx) => {
      if ((await noteChannelState(tx, kind, seen, at)) && seen.state === 'works') await hurryChannelMessages(tx, kind, at)
    }, 'channels.look').catch((error: unknown) => this.deps.log.warn('channels.not_looked_at', { area: areaId, channel: kind, error: nameOf(error) }))
  }

  // ── one event ──────────────────────────────────────────────────────────────

  /** False: nothing is due. */
  private async nextEvent(areaId: string): Promise<boolean> {
    const now = this.deps.clock.now()
    const row = await this.deps.store.inArea(areaId, (tx) => takeChannelEvent(tx, now, new Date(now.getTime() + (this.deps.leaseMs ?? LEASE_MS))), 'channels.next')
    if (!row) return false
    try {
      await this.work(areaId, row)
    } catch (error) {
      const isLost = error instanceof SecretUnreadable && error.code === 'not_usable'
      const at = this.deps.clock.now()
      // the chat program itself is away: then the answer could not come there either
      const isAway = error instanceof ChannelProblem && !NEVER.has(error.code)
      const ends = isLost || (row.state === 'waits' && (isAway ? at.getTime() - row.receivedAt.getTime() > GIVE_UP_MS : row.tries >= MOST_TRIES))
      this.deps.log.warn('channels.event_failed', { area: areaId, event: row.id, tries: row.tries, ends: ends ? 1 : 0, error: nameOf(error) })
      const wait = Math.max(isAway ? Math.min(error.retryAfterMs ?? 0, 5 * MINUTE) : 0, 2 ** Math.min(row.tries, isAway ? 6 : 8) * SECOND)
      await this.deps.store.inArea(areaId, async (tx) => {
        if (isAway) await noteProblem(tx, { kind: row.kind, title: this.of(areaId, row.kind)?.channel.title ?? row.kind }, error, at)
        if (!ends) return delayChannelEvent(tx, row.id, new Date(at.getTime() + wait))
        const isMine = await endChannelEvent(tx, row.id, { result: 'failed', at })
        if (isMine && !isLost && !isAway) {
          const { place, language, choice } = this.eventOf(areaId, row)
          await this.out(tx, areaId, row, `answer:${row.id}:0`, place.id, { text: say(language, isOfCard(choice) ? 'card_failed' : 'failed', { number: row.id }) })
        }
        await addTrouble(tx, { code: 'channel.not_answered', about: { channel: row.kind }, message: `A message in the channel "${this.of(areaId, row.kind)?.channel.title ?? row.kind}" got no answer, because it could not be worked on. The log has more under "channels.event_failed".`, at })
      }, 'channels.failed')
    }
    return true
  }

  private eventOf(areaId: string, { id, sealed }: Pick<ChannelEventRow, 'id' | 'sealed'>): ChannelEvent {
    return JSON.parse(openSecret(this.deps.keys, ['channel_event', areaId, id], sealed)) as ChannelEvent
  }

  private async work(areaId: string, row: ChannelEventRow): Promise<void> {
    const { store, clock } = this.deps
    const of = this.of(areaId, row.kind)
    const end = (result: string) => store.inArea(areaId, (tx) => endChannelEvent(tx, row.id, { result, at: clock.now() }), 'channels.end')
    if (!of) return void (await end('no_channel'))
    const event = await this.whole(areaId, of, row)
    if (event === null) return
    if ('nobody' in event) return void (await end(event.nobody))
    // an answer that is on its way still comes
    if (row.state !== 'asked' && this.rests(areaId)) return this.tellResting(areaId, of, row, event)
    if (event.kind === 'added' && of.channel.isForOne && !event.place.isPrivate) return this.tellForOne(areaId, of, row, event)
    if (event.kind === 'added' && event.isWaitingForWords && event.person !== null) return this.tellWhoItIs(areaId, of, row, { ...event, person: event.person })
    if (event.kind === 'added' || event.kind === 'removed' || event.person === null) return void (await end(event.kind))
    const { person: outside, place } = event
    const known = row.channelPersonId
    const person = known !== null ? (await store.inArea(areaId, (tx) => getChannelPerson(tx, known), 'channels.who'))! : await store.inArea(areaId, (tx) => seeChannelPerson(tx, { id: Bun.randomUUIDv7(), kind: row.kind, outsideId: outside.id, name: startOf(outside.name, 500), privatePlace: place.isPrivate ? place.within ?? place.id : null, language: event.language, at: row.receivedAt }), 'channels.see')
    const at: AtWork = { row, event, of, person }
    if (row.state === 'asked') return row.turn === null || row.conversation === null ? void (await end(person.personId === null ? 'not_linked' : 'no_choice')) : this.lookForAnswer(areaId, at, { conversation: row.conversation, turn: row.turn })
    if (event.kind === 'home') return this.showHome(areaId, at)
    if (place.isShared) return this.tellShared(areaId, at)
    if (place.isChannel && !of.inChannels) return void (event.kind === 'message' ? await this.write(areaId, (tx) => this.end(tx, areaId, at, 'only_chats', [this.words(at, 'only_chats', {}, true)]), 'channels.only_chats') : await end('only_chats'))
    if ((event.kind === 'changed' || event.kind === 'deleted') && !row.isInstead && !(await this.seeToChange(areaId, at))) return
    // a change that is the question now was written in time, or the question of before is not answered any more
    if (event.kind !== 'changed' && event.writtenAt !== undefined && row.receivedAt.getTime() - Date.parse(event.writtenAt) > TOO_OLD_MS) return this.tellTooOld(areaId, at)
    if (person.personId === null) return this.askWhoItIs(areaId, at)
    const account = await store.inArea(areaId, (tx) => getPersonInArea(tx, person.personId!), 'channels.who')
    if (!hasRole(account)) return this.tellNoRole(areaId, at)
    if (isOfCard(event.choice) && this.cards) return this.cards.press(areaId, at, account)
    return event.kind === 'file' ? this.giveFile(areaId, at, account) : this.ask(areaId, at, account)
  }

  /** With all that the chat program knows of it. Null: it goes elsewhere than it seemed, and has to wait there for what came before it. */
  private async whole(areaId: string, { channel }: ChannelOfArea, row: ChannelEventRow): Promise<ChannelEvent | { nobody: string } | null> {
    const event = this.eventOf(areaId, row)
    if (event.rest === undefined || !channel.complete) return event
    const whole = await channel.complete(event)
    if ('nobody' in whole) return whole
    const isElsewhere = whole.place.id !== row.place
    await this.deps.store.inArea(areaId, async (tx) => {
      await completeChannelEvent(tx, row.id, { place: whole.place.id, sealed: this.sealEvent(areaId, row.id, whole) })
      if (isElsewhere) await delayChannelEvent(tx, row.id, this.deps.clock.now())
    }, 'channels.whole')
    return isElsewhere ? null : whole
  }

  /** People of another company would read the question and the answer. Whoever asked hears why nobody answers, and nobody else hears anything. */
  private async tellShared(areaId: string, at: AtWork): Promise<void> {
    const { row, event, person } = at
    const hour = Math.floor(this.deps.clock.now().getTime() / HOUR)
    const privately = event.kind === 'message' ? await this.privatePlace(areaId, at) : null
    await this.write(areaId, async (tx) => {
      const isMine = await endChannelEvent(tx, row.id, { result: 'shared_channel', channelPersonId: person.id, at: this.deps.clock.now() })
      if (isMine && privately !== null) await this.out(tx, areaId, { kind: row.kind, channelPersonId: person.id }, `shared:${person.id}:${sha256(event.place.id.split('/')[0]!).slice(0, 16)}:${hour}`, privately, { text: say(event.language, 'shared_channel') })
    }, 'channels.shared')
  }

  private rests = (areaId: string): boolean => this.deps.rests?.(areaId) === true

  /** An administrator has turned this off. Each place where somebody writes hears that once an hour, and neither who they are nor what they wrote is looked at. */
  private async tellResting(areaId: string, of: ChannelOfArea, row: ChannelEventRow, event: ChannelEvent): Promise<void> {
    const { clock } = this.deps
    if (event.kind === 'home' && event.person !== null) await of.channel.showHome?.(event.person.id, { language: event.language, text: say(event.language, 'resting'), agents: [], waiting: null, buttons: [] })
    const isAsked = event.person !== null && !event.place.isShared && (event.kind === 'message' || event.kind === 'file')
    await this.write(areaId, async (tx) => {
      if (!(await endChannelEvent(tx, row.id, { result: 'resting', at: clock.now() })) || !isAsked) return
      const { place, message } = this.words({ event, of }, 'resting')
      await this.out(tx, areaId, { kind: row.kind, channelPersonId: null }, `resting:${sha256(JSON.stringify(place)).slice(0, 32)}:${Math.floor(clock.now().getTime() / HOUR)}`, place, message)
    }, 'channels.resting')
  }

  /** Somebody has added the bot to a group, in which it never answers. The group hears that once. */
  private async tellForOne(areaId: string, of: ChannelOfArea, row: ChannelEventRow, event: ChannelEvent): Promise<void> {
    const at = { event, of }
    await this.write(areaId, async (tx) => {
      const { place, message } = this.words(at, 'only_alone', {}, true)
      if (await endChannelEvent(tx, row.id, { result: 'added', at: this.deps.clock.now() })) await this.out(tx, areaId, { kind: row.kind, channelPersonId: null }, `added:${sha256(place).slice(0, 32)}`, place, message)
    }, 'channels.added')
  }

  /** Somebody has put the bot into their own chats. They read once who answers here, and what to do first. */
  private async tellWhoItIs(areaId: string, of: ChannelOfArea, row: ChannelEventRow, event: ChannelEvent & { person: NonNullable<ChannelEvent['person']> }): Promise<void> {
    const { store, clock, talks } = this.deps
    const { person, area } = await store.inArea(areaId, async (tx) => ({ person: await personOfChannel(tx, row.kind, event.person.id), area: (await getArea(tx))! }), 'channels.who')
    const all = hasRole(person) ? await talks.agents(areaId, person) : []
    const agents = of.agents.flatMap((id) => all.find((agent) => agent.id === id)?.title ?? [])
    const { place, message } = this.words({ event, of }, agents.length > 0 ? 'added_known' : 'added', { area: areaInWords(area.name, isForTests(area), event.language), agents: agents.join(', ') })
    await this.write(areaId, async (tx) => {
      if (await endChannelEvent(tx, row.id, { result: 'added', at: clock.now() })) await this.out(tx, areaId, { kind: row.kind, channelPersonId: null }, `added:${sha256(place).slice(0, 32)}`, place, message)
    }, 'channels.added')
  }

  /** It has come late, and nobody wants an answer to it any more. Whoever wrote hears that once for all of it. */
  private async tellTooOld(areaId: string, { row, event, person }: AtWork): Promise<void> {
    const hour = Math.floor(row.receivedAt.getTime() / HOUR)
    await this.write(areaId, async (tx) => {
      const isMine = await endChannelEvent(tx, row.id, { result: 'too_old', channelPersonId: person.id, at: this.deps.clock.now() })
      if (isMine && event.kind === 'message' && event.place.isPrivate) await this.out(tx, areaId, { kind: row.kind, channelPersonId: person.id }, `old:${person.id}:${hour}`, event.place.id, { text: say(event.language, 'too_old') })
    }, 'channels.too_old')
  }

  /** Who answers here and what waits for this person, on the page that the bot has for them. */
  private async showHome(areaId: string, { row, event: { language }, of: { channel, agents }, person: outside }: AtWork): Promise<void> {
    const { store, clock, talks, waitsFor } = this.deps
    const { person, area } = await store.inArea(areaId, async (tx) => ({ person: outside.personId === null ? null : await getPersonInArea(tx, outside.personId), area: (await getArea(tx))! }), 'channels.who')
    const isHere = hasRole(person)
    const [all, waiting] = isHere ? [await talks.agents(areaId, person), await waitsFor?.(areaId, person, MOST_ON_PAGE)] : [[], undefined]
    const time = new Intl.DateTimeFormat(language === 'de' ? 'de-DE' : 'en-GB', { timeZone: area.timeZone, dateStyle: 'medium', timeStyle: 'short' })
    await channel.showHome?.(outside.outsideId, {
      language, text: [...testSentence(isForTests(area), language), say(language, isHere ? 'home_ask' : outside.personId === null ? 'home_who' : 'home_no_role')].join(' '),
      agents: agents.flatMap((id) => all.find((one) => one.id === id) ?? []).map(({ title, description = null }) => ({ title, description })),
      waiting: waiting ? { ...waiting, entries: waiting.entries.map(({ until, ...entry }) => ({ ...entry, until: time.format(until) })) } : null,
      buttons: outside.personId === null ? [{ label: say(language, 'sign_in_button'), choice: SIGN_IN }] : [],
    })
    await store.inArea(areaId, (tx) => endChannelEvent(tx, row.id, { result: 'home', channelPersonId: outside.id, at: clock.now() }), 'channels.end')
  }

  /**
   * Somebody has changed or deleted a message. While its answer is on its way, that one ends, and a changed question is asked anew. After the answer
   * nothing happens: whoever repairs a letter then does not want to hear it again. True: from here on, this event is the question.
   */
  private async seeToChange(areaId: string, { row, event, person }: AtWork): Promise<boolean> {
    const { store, clock, talks } = this.deps
    const now = clock.now()
    const until = new Date(now.getTime() + HOLD_MS)
    const end = async (result: string, more: (tx: AreaTx) => Promise<unknown> = async () => {}): Promise<false> => {
      await this.write(areaId, async (tx) => {
        await more(tx)
        await endChannelEvent(tx, row.id, { result, channelPersonId: person.id, at: now })
      }, 'channels.changed')
      return false
    }
    const before = event.about === undefined ? null : await store.inArea(areaId, (tx) => holdQuestion(tx, { channelPersonId: person.id, kind: row.kind, about: keyOf(event.about!) }, until), 'channels.before')
    const isDeleted = event.kind === 'deleted'
    if (!before) return (await this.comesFirst(areaId, row, event)) ? !isDeleted || end('deleted') : end('too_late')
    const question = this.eventOf(areaId, before)
    // a newer change was here first, and the question says already what the person wrote last
    if (!isDeleted && event.writtenAt !== undefined && question.writtenAt !== undefined && Date.parse(event.writtenAt) < Date.parse(question.writtenAt)) return end('older', (tx) => this.goesOn(tx, before, now))
    if (before.conversation === null || before.turn === null || person.personId === null) {
      const { text, files, writtenAt } = event
      return isDeleted ? end('deleted', (tx) => endChannelEvent(tx, before.id, { result: 'deleted', at: now })) : end('changed', (tx) => rewriteHeldEvent(tx, before.id, this.sealEvent(areaId, before.id, { ...question, text, files, ...(writtenAt !== undefined && { writtenAt }) })))
    }
    // some chat programs say so too when they have added a picture to a link
    if (!isDeleted && event.text.trim() === question.text.trim()) return end('same', (tx) => this.goesOn(tx, before, now))
    await talks.stop(areaId, { personId: person.personId, conversation: before.conversation, turn: before.turn })
    const grows = `grows:${before.id}`
    if (isDeleted) {
      return end('deleted', async (tx) => {
        if (await endChannelEvent(tx, before.id, { result: 'deleted', at: now })) await this.rewrite(tx, areaId, grows, { text: say(event.language, 'question_deleted') })
      })
    }
    await store.inArea(areaId, async (tx) => {
      await endChannelEvent(tx, before.id, { result: 'changed', at: now })
      await moveChannelMessage(tx, grows, `grows:${row.id}`)
      await changeIsSeenTo(tx, row.id)
    }, 'channels.changed')
    return true
  }

  /** Of a question with an agent, the answer is looked for again now. One that waits for a word of the person waits as long as before. */
  private goesOn = (tx: AreaTx, { id, turn }: { id: string; turn: string | null }, now: Date): Promise<void> => (turn === null ? Promise.resolve() : delayChannelEvent(tx, id, now))

  /**
   * The change or the deletion of a message that has not come yet: the chat program brings what nobody took once more, and a minute later. What the person
   * wrote last counts, so the message is over when it comes, and a change is the question from here on. Only where every message is for the bot: elsewhere,
   * it may not have got this one because nobody called it.
   */
  private async comesFirst(areaId: string, row: ChannelEventRow, { kind, place, about, saidAt }: ChannelEvent): Promise<boolean> {
    if (!place.isPrivate || about === undefined || saidAt === undefined || row.receivedAt.getTime() - Date.parse(saidAt) > TOO_OLD_MS) return false
    return this.write(areaId, async (tx) => {
      const isFirst = await endBeforeItComes(tx, { id: Bun.randomUUIDv7(), kind: row.kind, key: keyOf(about), place: place.id, result: kind, at: this.deps.clock.now() })
      if (isFirst && kind === 'changed') await changeIsSeenTo(tx, row.id)
      return isFirst
    }, 'channels.comes_first')
  }

  /** 1. Nobody has shown who this is. In a group, only that is said, and the link goes to the person alone. */
  private async askWhoItIs(areaId: string, at: AtWork): Promise<void> {
    const { store, clock, address } = this.deps
    const { event, person, row } = at
    const code = event.place.isPrivate ? codeIn(event.text) : null
    if (code !== null) {
      const isDone = await this.write(areaId, async (tx) => {
        await holdArea(tx)
        const held = (await getChannelPerson(tx, person.id, { hold: true }))!
        const { kind, name } = await this.links.finish(tx, held, code)
        if (kind === 'no_offer') return false
        await this.end(tx, areaId, at, kind, [kind === 'linked' ? { place: event.place.id, message: { text: await this.saysLinked(tx, person.id, name!, event.language) } } : this.words(at, kind)])
        return true
      }, 'channels.code')
      if (isDone) return
    }
    if (await store.inArea(areaId, (tx) => this.links.hasGuessed(tx, person.id), 'channels.guessed')) return void (await store.inArea(areaId, (tx) => endChannelEvent(tx, row.id, { result: 'has_guessed', channelPersonId: person.id, at: clock.now() }), 'channels.end'))
    const now = clock.now()
    const offered = event.place.isPrivate ? await store.inArea(areaId, (tx) => this.links.offered(tx, person.id), 'channels.offered') : null
    const isTold = person.toldAt !== null && now.getTime() - person.toldAt.getTime() < TELL_LINK_AGAIN_MS && offered !== 'nothing'
    const privately = isTold || offered === 'number' ? null : await this.privatePlace(areaId, at)
    await this.write(areaId, async (tx) => {
      // they have shown it at this moment
      if ((await getChannelPerson(tx, person.id, { hold: true }))!.personId !== null) return delayChannelEvent(tx, row.id, now)
      // what they asked waits as long as the link holds, so that they need not write it again
      await holdChannelEvent(tx, row.id, { channelPersonId: person.id, until: new Date(now.getTime() + OFFER_MS) })
      if (isTold) return
      await noteTold(tx, person.id, now)
      const name = person.name
      // another link would take the number away that they look at
      if (offered === 'number') return this.put(tx, areaId, at, [this.words(at, 'write_number')], 'who')
      if (privately === null) return this.put(tx, areaId, at, [this.words(at, 'write_privately', { name }, true)], 'who')
      const { token } = await this.links.offer(tx, person.id)
      const offer: Message = { text: say(event.language, 'sign_in'), asksWho: true, buttons: [{ label: say(event.language, 'sign_in_button'), link: linkAddress(address, areaId, token) }] }
      await this.put(tx, areaId, at, [{ place: privately, message: offer }, ...(event.place.isPrivate ? [] : [this.words(at, 'wrote_privately', { name })])], 'who')
    }, 'channels.offer')
  }

  /** 2. The link is there, and the person has no role any more. It says nothing of what was asked. */
  private async tellNoRole(areaId: string, at: AtWork): Promise<void> {
    const now = this.deps.clock.now()
    const isTold = at.person.toldAt !== null && now.getTime() - at.person.toldAt.getTime() < TELL_NO_ROLE_AGAIN_MS
    await this.write(areaId, (tx) => this.end(tx, areaId, at, 'no_role', isTold ? [] : [this.words(at, 'no_role')], { tells: !isTold }), 'channels.no_role')
  }

  /** 3. The words go to an agent. */
  private async ask(areaId: string, at: AtWork, person: PersonInArea): Promise<void> {
    const { store, clock, talks } = this.deps
    const { row, of, event, person: outside } = at
    const here = { kind: row.kind, place: event.place.id, channelPersonId: outside.id }
    const all = await talks.agents(areaId, person)
    const agents = of.agents.flatMap((id) => all.find((agent) => agent.id === id) ?? [])
    const answerHere = (result: string, messages: Array<{ place: string; message: Message }>) => this.write(areaId, (tx) => this.end(tx, areaId, at, result, messages), 'channels.answer')
    if (agents.length === 0) return void (await answerHere('no_agent', [this.words(at, 'no_agent')]))

    // the button of a page that they have not opened again since
    if (event.choice === SIGN_IN) return this.showHome(areaId, at)
    if (event.cannotTake !== undefined) return void (await answerHere('cannot_take', [this.words(at, event.cannotTake)]))
    if (isEmpty(event) && (await this.before(areaId, at, null)).length === 0) return void (await answerHere('help', [this.words(at, of.channel.isForOne ? 'help_alone' : 'help', { agents: agents.map(({ title }) => title).join(', ') })]))
    if ((event.choice === undefined ? isStop(event.text) && event.files.length === 0 : event.choice.startsWith(STOP)) && (await this.stop(areaId, at, person))) return
    // what the agent has heard so far goes no further, and neither do its version and the choice of who answers here
    if (event.choice === undefined && isNew(event.text) && event.files.length === 0) {
      return this.write(areaId, async (tx) => {
        await dropChannelTalk(tx, here)
        await this.end(tx, areaId, at, 'begins_anew', [this.words(at, 'begins_anew')])
      }, 'channels.begins_anew')
    }
    // a word about who should answer the question before it
    const held = await store.inArea(areaId, (tx) => findHeldEvent(tx, here), 'channels.held')
    const chosen = event.choice === undefined ? (held && chosenByWords(event.text, agents)) : agents.find(({ id }) => event.choice === choiceOf(id) || event.choice === `agent:${id}`) ?? null
    if (event.choice !== undefined && !chosen) return void (await answerHere('no_choice', []))
    if (chosen) {
      if (!held) return void (await answerHere('no_choice', []))
      return this.hand(areaId, { ...at, row: { ...row, id: held.id }, event: this.eventOf(areaId, held) }, person, chosen.id, null, { choice: row.id })
    }
    const talk = await store.inArea(areaId, (tx) => getChannelTalk(tx, here), 'channels.talk')
    const before = talk && agents.find(({ id }) => id === talk.agent)
    if (!before && agents.length > 1) {
      const which: Message = { text: `${say(event.language, 'which_agent')}\n\n${agents.map(({ title }, i) => `${i + 1}. ${title}`).join('\n')}`, buttons: agents.map(({ id, title }) => ({ label: title, choice: choiceOf(id) })) }
      return this.write(areaId, async (tx) => {
        await this.put(tx, areaId, at, [{ place: event.place.id, message: which }], 'which')
        await holdChannelEvent(tx, row.id, { channelPersonId: outside.id, until: new Date(clock.now().getTime() + CHOICE_MS) })
        this.wake()
      }, 'channels.which')
    }
    await this.hand(areaId, at, person, (before ?? agents[0]!).id, before ? talk!.conversation : null)
  }

  /** Ends the answers that are on their way to this person here, or the one whose button they pressed. False: the word was meant for the agent, because there is none. */
  private async stop(areaId: string, at: AtWork, person: PersonInArea): Promise<boolean> {
    const { store, talks, clock } = this.deps
    const { row, event, person: outside } = at
    const id = event.choice?.slice(STOP.length)
    const asked = await store.inArea(areaId, async (tx) => {
      const one = id === undefined ? null : await getAsked(tx, id)
      return id === undefined ? (await listAskedOf(tx, { channelPersonId: outside.id, kind: row.kind, place: event.place.id })).map((it) => ({ ...it, channelPersonId: outside.id })) : one ? [one] : []
    }, 'channels.asked_of')
    if (asked.length === 0 && id === undefined) return false
    const mine = asked.filter((one) => one.channelPersonId === outside.id)
    for (const { conversation, turn } of mine) await talks.stop(areaId, { personId: person.id, conversation, turn })
    await this.write(areaId, async (tx) => {
      for (const one of mine) await delayChannelEvent(tx, one.id, clock.now())
      await this.end(tx, areaId, at, 'stop', mine.length > 0 ? [] : [this.words(at, asked.length > 0 ? 'not_yours_to_stop' : 'nothing_to_stop')])
    }, 'channels.stop')
    return true
  }

  /** The person has said where they want a file of an answer. */
  private async giveFile(areaId: string, at: AtWork, person: PersonInArea): Promise<void> {
    const { row, event, of: { channel } } = at
    const answerHere = (result: string, messages: Array<{ place: string; message: Message }>, needsRole = false) => this.write(areaId, (tx) => this.end(tx, areaId, at, result, messages, { needsRole }), 'channels.file')
    const { ref, to } = event.file!
    if (to === null) return answerHere('file_not_wanted', [])
    const found = await this.deps.talks.file(areaId, person.id, ref)
    if (!found || !channel.upload) return answerHere('file_is_gone', [this.words(at, 'file_not_given')])
    try {
      const stands = await channel.upload(to, { ...found.file, bytes: () => Promise.resolve(found.bytes) })
      await answerHere('file_given', [{ place: event.place.id, message: { text: '', file: { ...found.file, stands } } }], true)
    } catch (error) {
      if (!isForGood(error, row)) throw error
      await answerHere('file_not_given', [this.words(at, 'file_not_given')])
    }
  }

  /** `choice`: the event that said who should answer. It ends together with this. `alone`: for the person alone, in this place, instead of the answer with this number. */
  private async hand(areaId: string, at: AtWork, person: PersonInArea, agent: string, conversation: string | null, { choice, alone }: { choice?: string; alone?: { place: string; instead: string } } = {}): Promise<void> {
    const { clock, talks } = this.deps
    const { row, of: { channel }, event, person: outside } = at
    const before = await this.before(areaId, at, alone ? null : conversation)
    const asks = talks.say({
      areaId, person: { id: person.id, roles: person.roles }, agent, conversation, key: `channel:${row.id}${alone ? ':alone' : ''}`, text: event.text, channel: row.kind, seenBy: alone || event.place.isPrivate ? 'asker' : 'everyone', before,
      files: channel.file ? event.files.map(({ name, type, size, ref }) => ({ name, type, size, bytes: () => channel.file!(ref) })) : [],
    })
    // the chat program does not give what they have sent
    let notRead: string | null = null
    const taken = await asks.catch((error: unknown) => {
      if (!isForGood(error, row)) throw error
      notRead = (error as ChannelProblem).word
      return { kind: 'refused' as const, message: say(event.language, 'file_not_read') }
    })
    const now = clock.now()
    await this.write(areaId, async (tx) => {
      if (notRead !== null) await addTrouble(tx, { code: 'channel.file_not_read', about: { channel: row.kind, code: notRead }, message: `A file that somebody sent in the channel "${channel.title}" could not be read (${notRead}).${notRead === 'no_certificate' ? ' The bot needs a certificate for files: an administrator of the area gives it under "Channels".' : ''}`, at: now })
      if (choice !== undefined) await endChannelEvent(tx, choice, { result: 'chosen', channelPersonId: outside.id, at: now })
      if (taken.kind === 'refused') return this.end(tx, areaId, at, 'refused', [{ place: event.place.id, message: { text: taken.message } }], { needsRole: true })
      await putChannelTalk(tx, { kind: row.kind, place: alone?.place ?? event.place.id, channelPersonId: outside.id, agent, conversation: taken.conversation, at: now })
      await askedChannelEvent(tx, row.id, { channelPersonId: outside.id, conversation: taken.conversation, turn: taken.turn, nextAt: now }, alone?.instead)
    }, 'channels.asked')
  }

  /**
   * Before others, an agent works in nobody's name. When it needs the rights of whoever asked, the same question goes to it once more for them alone,
   * and the answer comes to their own chat. False: that cannot be, and the answer that is there has to do.
   */
  private async askAlone(areaId: string, at: AtWork, { conversation, turn }: { conversation: string; turn: string }): Promise<boolean> {
    const { store } = this.deps
    const { row, event, person: outside } = at
    const talkIn = (tx: AreaTx, place: string) => getChannelTalk(tx, { kind: row.kind, place, channelPersonId: outside.id })
    const { person, talk } = await store.inArea(areaId, async (tx) => ({ person: await getPersonInArea(tx, outside.personId!), talk: await talkIn(tx, event.place.id) }), 'channels.alone')
    if (!hasRole(person) || talk?.conversation !== conversation) return false
    const place = await this.privatePlace(areaId, at)
    if (place === null) await this.write(areaId, (tx) => this.endWithAnswer(tx, areaId, at, 'answered_privately', [this.words(at, 'for_you_alone_here', { name: outside.name }, true)], true), 'channels.answer')
    else {
      const own = await store.inArea(areaId, (tx) => talkIn(tx, place), 'channels.talk')
      await this.hand(areaId, at, person, talk.agent, own?.agent === talk.agent ? own.conversation : null, { alone: { place, instead: turn } })
    }
    return true
  }

  /** What others have written before the question in its thread. What the conversation has already does not come twice. */
  private async before(areaId: string, { row, event, of: { channel }, person }: AtWork, conversation: string | null): Promise<SaidBefore[]> {
    if (!channel.before) return []
    const { since, sent } = conversation === null ? { since: null, sent: [] } : await this.deps.store.inArea(areaId, (tx) => knownOfPlace(tx, { kind: row.kind, place: event.place.id, channelPersonId: person.id, id: row.id }), 'channels.known')
    return channel.before(event.place.id, event.about ?? event.key, { since, without: new Set(sent) }).catch(async (error: unknown) => {
      if (!isForGood(error, row)) throw error
      const word = wordOf(error as ChannelProblem)
      await this.deps.store.inArea(areaId, (tx) => addTrouble(tx, { code: 'channel.thread_not_read', about: { channel: row.kind, code: word }, message: `An agent was asked in a thread of the channel "${channel.title}" and could not read what stands before the question (${word}). It has answered the question alone.`, at: this.deps.clock.now() }), 'channels.thread')
      return []
    })
  }

  /** 4. The answer, when the agent has one. */
  private async lookForAnswer(areaId: string, at: AtWork, asked: { conversation: string; turn: string }): Promise<void> {
    const { store, clock, talks } = this.deps
    const { row, of: { channel }, event, person } = at
    const { place, language } = event
    const end = (result: string, messages: Array<{ place: string; message: Message }>, needsRole = true) => this.write(areaId, (tx) => this.endWithAnswer(tx, areaId, at, result, messages, needsRole), 'channels.answer')
    // the link was undone meanwhile: nobody knows any more whom the answer is for
    if (person.personId === null) return void (await store.inArea(areaId, (tx) => endChannelEvent(tx, row.id, { result: 'unlinked', at: clock.now() }), 'channels.end'))
    const turn = await talks.turn(areaId, asked)
    if (turn.kind === 'gone') return end('gone', [this.words(at, 'gone')], false)
    const { caseId } = turn.answer
    const mayStand = caseId === undefined || !this.deps.classes || (await store.inArea(areaId, async (tx) => this.deps.classes!.mayStandIn(tx, caseId, row.kind, turn.answer.seenBy === 'everyone' && !place.isPrivate ? null : (await getPersonInArea(tx, person.personId!))?.roles ?? []), 'channels.class'))
    // nothing of it is shown while it is written either
    const answer: TalkAnswer = mayStand ? { ...turn.answer, ...(turn.answer.failed && { text: saidProblem(language, turn.answer.failed) }) } : { ...turn.answer, text: '', unsourced: [], sources: [], files: [], beside: [] }
    const isHere = place.isPrivate || answer.seenBy === 'everyone'
    if (turn.kind === 'done' && turn.needsThem && !place.isPrivate && (await this.askAlone(areaId, at, asked))) return
    if (turn.kind === 'works') {
      const { waits } = turn
      const to = waits === undefined ? null : isHere ? place.id : await this.privatePlace(areaId, at)
      if (to !== null) await this.write(areaId, (tx) => this.out(tx, areaId, row, `${waits!}:${row.id}`, to, { text: say(language, waits!), ...opens(language, answer.link) }, true), 'channels.waits')
      const isShown = isHere && mayStand && !turn.needsThem && (await this.grow(areaId, at, answer))
      // a chat program shows it for some seconds
      if (!isShown && turn.waits === undefined && row.tries % 3 === 1) await channel.works?.(place.id).catch(() => {})
      const waited = clock.now().getTime() - row.receivedAt.getTime()
      return store.inArea(areaId, (tx) => delayChannelEvent(tx, row.id, new Date(clock.now().getTime() + (waited < MINUTE ? SECOND : waited < 10 * MINUTE ? 3 * SECOND : 30 * SECOND)), row.tries), 'channels.later')
    }
    const isStopped = turn.kind === 'stopped'
    if (isStopped && (!isHere || answer.text === '')) return end('stopped', [this.words(at, 'stopped')])
    if (!mayStand) return end('only_in_console', [{ place: place.id, message: { text: say(language, 'only_in_console'), ...opens(language, answer.link) } }])
    const whole = (to: string) => this.messagesOf(at, isStopped ? { ...answer, text: `${answer.text}\n\n*${say(language, 'stopped')}*` } : answer).map((message) => ({ place: to, message }))
    if (isHere) return end(isStopped ? 'stopped' : 'answered', whole(place.id))
    const privately = await this.privatePlace(areaId, at)
    await end('answered_privately', privately === null ? [this.words(at, 'for_you_alone_here', { name: person.name }, true)] : [...whole(privately), this.words(at, 'for_you_alone', { name: person.name })])
  }

  private messagesOf({ event: { place, language }, of: { channel } }: AtWork, { text: bare, unsourced = [], leftOut = [], agent, sources, files, beside = [], link, caseId, seenBy }: TalkAnswer): Message[] {
    const text = seen(withWords(bare, unsourced, { said: `*(${say(language, 'no_source')})*`, did: `*(${say(language, 'not_done')})*`, will: `*(${say(language, 'nobody_will')})*` }) + (leftOut.length === 0 ? '' : `\n\n*${say(language, 'left_out', { what: seen(leftOut.join('; ')) })}*`))
    const takesFiles = channel.files === 'everywhere' || (channel.files === 'privately' && (place.isPrivate || seenBy === 'asker'))
    const messages = [{ text, agent, sources: sources.map((one) => ({ ...one, title: seen(one.title) })), ...opens(language, link) }, ...files.map((file): Message => (takesFiles ? { text: '', file } : { text: say(language, 'file_here', { name: file.name }), ...opens(language, file.link) })), ...besideIt(language, beside)]
    return caseId === undefined ? messages : messages.map((one) => ({ ...one, ofCase: { id: caseId, toAll: seenBy === 'everyone' && !place.isPrivate } }))
  }

  /** Shows an answer while it is written. False: there is nothing to show yet. A chat program that shows no other sign gets a sentence first. */
  private async grow(areaId: string, { row, event: { place, language }, of: { channel } }: AtWork, answer: TalkAnswer): Promise<boolean> {
    const { store } = this.deps
    const [key, text] = [`grows:${row.id}`, seen(answer.text.trim())]
    const isShort = [...text].length < GROWS_FROM
    const message: Message = { ...(isShort ? { text: say(language, 'looking') } : { text: `${text} …`, agent: answer.agent, ...(answer.caseId !== undefined && { ofCase: { id: answer.caseId, toAll: !place.isPrivate } }) }), grows: true, buttons: [{ label: say(language, 'stop'), choice: `${STOP}${row.id}` }] }
    const now = this.deps.clock.now().getTime()
    const before = this.grown.get(row.id)
    if (before) before.seenAt = now
    // a long one comes in its parts when it is whole
    if ((isShort && !channel.beginsInWords) || channel.parts(message).length > 1) return before !== undefined
    if (before && (before.text === message.text || now - before.at < (channel.growsEveryMs ?? 0) * this.grown.size)) return true
    const isNew = await store.inArea(areaId, async (tx) => {
      const there = await getChannelMessage(tx, key)
      if (!there) return this.out(tx, areaId, row, key, place.id, message, true)
      if (!there.isOver) await this.rewrite(tx, areaId, key, message)
      return false
    }, 'channels.grows')
    this.grown.set(row.id, { text: message.text, at: now, seenAt: now })
    if (isNew) this.wake()
    return true
  }

  /** The message that has grown becomes the answer. When that took long, the answer is a new message instead. */
  private async endWithAnswer(tx: AreaTx, areaId: string, at: AtWork, result: string, messages: Array<{ place: string; message: Message }>, needsRole: boolean): Promise<void> {
    const { row, event, person, of: { channel } } = at
    const now = this.deps.clock.now()
    if (!(await endChannelEvent(tx, row.id, { result, channelPersonId: person.id, tries: row.tries, at: now }))) return
    this.grown.delete(row.id)
    const key = `grows:${row.id}`
    const isLate = now.getTime() - row.receivedAt.getTime() > TELLS_AFTER_MS
    const parts = messages.flatMap(({ place, message }) => partsOf(channel, message).map((message) => ({ place, message })))
    // what is for the person alone goes to their own chat, and here stands a word about that
    const here = parts.findIndex(({ place }) => place === event.place.id)
    const hasGrown = here >= 0 && (await this.rewrite(tx, areaId, key, isLate ? { text: say(event.language, 'further_down') } : parts[here]!.message))
    await this.put(tx, areaId, at, hasGrown && !isLate ? parts.toSpliced(here, 1) : parts, 'answer', needsRole)
  }

  /** The chat with this person alone. Null: the chat program lets the bot begin none. */
  private async privatePlace(areaId: string, { event, person, of: { channel } }: AtWork): Promise<string | null> {
    return event.place.isPrivate ? event.place.id : this.chatWith(areaId, channel, person, event.place.id)
  }

  private async chatWith(areaId: string, channel: Channel, person: ChannelPersonRow, near?: string): Promise<string | null> {
    if (person.privatePlace !== null) return person.privatePlace
    try {
      const place = await channel.openPrivate(person.outsideId, near)
      await this.deps.store.inArea(areaId, (tx) => keepPrivatePlace(tx, person.id, place), 'channels.private')
      return place
    } catch (error) {
      if (error instanceof ChannelProblem && (error.code === 'gone' || error.code === 'refused')) return null
      throw error
    }
  }

  /** `withChat`: and a button that opens the chat with the bot alone. */
  private words({ event, of: { channel } }: Pick<AtWork, 'event' | 'of'>, word: keyof Words, values?: Record<string, string>, withChat = false): { place: string; message: Message } {
    const { place, language } = event
    return { place: place.id, message: { text: say(language, word, values), ...(withChat && channel.chatLink !== undefined && { buttons: [{ label: say(language, 'open_chat'), link: channel.chatLink }] }) } }
  }

  /** Rows of messages are written, and whoever sends them looks as soon as they are there. */
  private async write<T>(areaId: string, work: (tx: AreaTx) => Promise<T>, name: string): Promise<T> {
    const result = await this.deps.store.inArea(areaId, work, name)
    this.wake()
    return result
  }

  /** Ends the event and writes down what goes out for it, together. When somebody else has ended it already, nothing goes out. */
  private async end(tx: AreaTx, areaId: string, at: AtWork, result: string, messages: Array<{ place: string; message: Message }>, { needsRole = false, tells = false }: { needsRole?: boolean; tells?: boolean } = {}): Promise<void> {
    const now = this.deps.clock.now()
    // everybody holds the person first, and then what belongs to them
    if (tells) await getChannelPerson(tx, at.person.id, { hold: true })
    if (!(await endChannelEvent(tx, at.row.id, { result, channelPersonId: at.person.id, at: now }))) return
    if (tells) await noteTold(tx, at.person.id, now)
    await this.put(tx, areaId, at, messages, 'answer', needsRole)
  }

  private async put(tx: AreaTx, areaId: string, { row, of: { channel }, person }: AtWork, messages: Array<{ place: string; message: Message }>, what: string, needsRole = false): Promise<void> {
    const parts = messages.flatMap(({ place, message }) => partsOf(channel, message).map((part) => ({ place, part })))
    for (const [n, { place, part }] of parts.entries()) await this.out(tx, areaId, { kind: row.kind, channelPersonId: person.id }, `${what}:${row.id}:${n}`, place, part, needsRole)
  }

  /** One message goes out. False: one with this key does already. */
  private out(tx: AreaTx, areaId: string, { kind, channelPersonId }: Pick<ChannelEventRow, 'kind' | 'channelPersonId'>, key: string, place: string, message: Message, needsRole = false): Promise<boolean> {
    const id = Bun.randomUUIDv7()
    return addChannelMessage(tx, { id, kind, place, key, channelPersonId, needsRole, sealed: this.sealMessage(areaId, id, message), at: this.deps.clock.now() })
  }

  /** Another text for a message, also when it is there already. False: there is no such message. */
  private async rewrite(tx: AreaTx, areaId: string, key: string, message: Message, needsRole?: boolean): Promise<boolean> {
    const there = await getChannelMessage(tx, key)
    if (there) await rewriteChannelMessage(tx, there.id, this.sealMessage(areaId, there.id, message), this.deps.clock.now(), needsRole)
    return there !== null
  }

  private sealMessage(areaId: string, id: string, message: Message): SealedSecret {
    return sealSecret(this.deps.keys, ['channel_message', areaId, id], JSON.stringify(message))
  }

  private sealEvent(areaId: string, id: string, event: ChannelEvent): SealedSecret {
    return sealSecret(this.deps.keys, ['channel_event', areaId, id], JSON.stringify({ ...event, text: startOf(event.text, LONGEST_TEXT) } satisfies ChannelEvent))
  }

  // ── from the Console ───────────────────────────────────────────────────────

  /** What an area has. Null: channels are switched off there. */
  inArea(areaId: string): readonly ChannelOfArea[] | null {
    return this.rests(areaId) ? null : (this.deps.channels.get(areaId) ?? null)
  }

  /** Those that can answer in a channel of this area. */
  agentsIn(areaId: string): Promise<TalkAgent[]> {
    return this.deps.talks.agents(areaId, null)
  }

  /** The agents of a channel, as the page shows them. Null as a title: no such agent is active in the area, or nobody may talk with it. */
  async agentsOf(areaId: string): Promise<Map<string, Array<{ id: string; title: string | null }>>> {
    const all = new Map((await this.deps.talks.agents(areaId, null)).map(({ id, title }) => [id, title]))
    return new Map((this.inArea(areaId) ?? []).map(({ channel, agents }) => [channel.kind, agents.map((id) => ({ id, title: all.get(id) ?? null }))]))
  }

  /** A message to the one who asks for it, in their own chat with the bot. */
  async sendTest(areaId: string, kind: string, person: { id: string; name: string }, language: Language): Promise<TestSent> {
    const of = this.rests(areaId) ? null : this.of(areaId, kind)
    if (!of) return 'no_channel'
    const { store } = this.deps
    const [own] = await store.inArea(areaId, (tx) => listWhoIsWho(tx, { kinds: [kind], personId: person.id, limit: 1 }), 'channels.test')
    const row = own && (await store.inArea(areaId, (tx) => getChannelPerson(tx, own.id), 'channels.test'))
    if (row?.personId !== person.id) return 'not_linked'
    const place = row.privatePlace ?? (await of.channel.openPrivate(row.outsideId))
    await this.write(areaId, async (tx) => {
      const area = (await getArea(tx))!
      await this.out(tx, areaId, { kind, channelPersonId: row.id }, `test:${Bun.randomUUIDv7()}`, place, { text: say(language, 'test', { area: areaInWords(area.name, isForTests(area), language), person: person.name }) }, true)
    }, 'channels.test')
    return 'sent'
  }
}

/** What the button under an answer says that is being written, with the number of its event. */
const STOP = 'stop:'
/** What the button on the page of a bot says to whom it does not know. */
const SIGN_IN = 'sign_in'
/** What the button with the name of an agent says. Some chat programs take no more than 64 letters. */
const choiceOf = (agent: string): string => (agent.length <= 50 ? `agent:${agent}` : `agent:${sha256(agent).slice(0, 50)}`)
/** The button that opens it in the Console. */
/** Each part of a long message is about the same case. */
const partsOf = (channel: Channel, message: Message): Message[] =>
  message.file ? [message] : channel.parts(message).map((part) => ({ ...part, ...(message.ofCase && { ofCase: message.ofCase }) }))
const opens = (language: Language, link: string | null): Pick<Message, 'buttons'> => (link === null ? {} : { buttons: [{ label: say(language, 'open'), link }] })
/** An answer can repeat what somebody has sent, and a chat program shows nothing of a sign that turns the direction of a text: it is written out, as in the Console. */
const seen = (text: string): string => withoutStrange(text, (sign) => `[${nameOfSign(sign)}]`)
/** Teams takes six buttons. What is more stands in the Console beside the others. */
const MOST_BESIDE = 6
/** Where the person sees what stands beside an answer, in one message for all of it. */
function besideIt(language: Language, beside: NonNullable<TalkAnswer['beside']>): Message[] {
  const [first, ...others] = beside.map((one) => ({ ...one, title: one.title === null ? null : seen(one.title) }))
  if (!first) return []
  if (others.length === 0) return [{ text: first.title === null ? say(language, 'beside_unnamed') : say(language, 'beside_one', { title: first.title }), ...opens(language, first.link) }]
  const named = [first, ...others].map(({ title, link }) => ({ label: title ?? say(language, 'beside_no_name'), link }))
  return [{ text: say(language, 'beside_many', { titles: named.map(({ label }) => label).join(', ') }), buttons: named.slice(0, MOST_BESIDE).map(({ label, link }) => ({ label: [...label].slice(0, 40).join(''), link })) }]
}
/** A name of the bot, and nothing behind it. */
const isEmpty = ({ kind, choice, text, files }: ChannelEvent): boolean => kind === 'message' && choice === undefined && files.length === 0 && !/[^\s\p{Cf}\p{Cc}]/u.test(text)
/** It will not be better the next time, or this was the last one. */
const isForGood = (error: unknown, { tries }: Pick<ChannelEventRow, 'tries'>): boolean => error instanceof ChannelProblem && (NEVER.has(error.code) || error.code === 'login' || tries >= MOST_TRIES)

/** A very long number of an event is known by its digest. */
const keyOf = (key: string): string => (key.length <= 200 ? key : `sha256:${sha256(key)}`)
const nameOf = (error: unknown): string => (error instanceof ChannelProblem ? `${error.code}_${error.word}`.slice(0, 100) : error instanceof Error ? error.name : 'unknown')

function chosenByWords(text: string, agents: readonly TalkAgent[]): TalkAgent | null {
  const word = text.trim().toLowerCase()
  return agents[Number(/^(\d{1,3})\.?$/.exec(word)?.[1] ?? 0) - 1] ?? agents.find(({ title }) => title.toLowerCase() === word) ?? null
}
