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
 * Any number of programs may do this at the same time, and one that is stopped in the middle leaves nothing behind that the next one does not find.
 */
import { pause } from '../clock/index.ts'
import type { Clock } from '../contracts/index.ts'
import { openSecret, sealSecret, SecretUnreadable, type SealedSecret } from '../secrets/index.ts'
import {
  addChannelMessage, addTrouble, askedChannelEvent, changeIsSeenTo, countRefusedEvents, delayChannelEvent, deleteOldChannelRows, endChannelEvent, findHeldEvent, getArea, getAsked, getChannelMessage, getChannelPerson, getChannelTalk, getPersonInArea, holdChannelEvent,
  holdQuestion, hurryChannelMessages, keepChannelEvent, keepPrivatePlace, listAskedOf, listWhoIsWho, moveChannelMessage, noteChannelState, noteTold, putChannelTalk, releaseHeldEvents, rewriteChannelMessage, rewriteHeldEvent, seeChannelPerson, sha256, takeChannelEvent,
  type AreaTx, type ChannelEventRow, type ChannelPersonRow, type PersonInArea,
} from '../store/index.ts'
import { ChannelProblem, type AtOnce, type Channel, type ChannelEvent, type Language, type Message, type RawEvent, type SignsIn } from './channel.ts'
import { ChannelLinks, codeIn, hasRole, OFFER_MS } from './links.ts'
import { LEASE_MS, NEVER, type OutboxDeps, sendNextMessage } from './outbox.ts'
import type { TalkAgent, TalkAnswer, Talks, Turn } from './talks.ts'
import { isStop, say, type Words } from './words.ts'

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
const LONGEST_TEXT = 100_000

/** What the settings of an area say about one of its channels. */
export interface ChannelOfArea {
  channel: Channel
  /** The agents that answer there, in this order. */
  agents: readonly string[]
  /** Also in channels of teams, and not only in chats. */
  inChannels?: boolean
}

export interface ChannelDeskDeps extends OutboxDeps {
  clock: Pick<Clock, 'now' | 'waitUntil'>
  talks: Talks
  /** Of the areas in which channels are switched on, also those that have none yet. What it holds may change while the desk works. */
  channels: ReadonlyMap<string, readonly ChannelOfArea[]>
  /** Where people open the Runtime, `https://agents.example.com`. */
  address: string
}

/** `not_proven`: nobody knows whether this comes from the chat program, or there is no such channel. Whoever sent it is told nothing more. */
export type TakenEvent = { kind: 'not_proven' } | { kind: 'kept' | 'repeated' | 'nothing' } | ({ kind: 'answer' } & AtOnce)

export type TestSent = 'sent' | 'not_linked' | 'no_channel'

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
  /** How far an answer has grown, by its event. Another program that does not know it says the same once more. */
  private readonly grown = new Map<string, string>()

  constructor(private readonly deps: ChannelDeskDeps) {
    this.links = new ChannelLinks(deps)
  }

  of(areaId: string, kind: string): ChannelOfArea | null {
    return this.deps.channels.get(areaId)?.find(({ channel }) => channel.kind === kind) ?? null
  }

  // ── the door ───────────────────────────────────────────────────────────────

  /** Checks an event and keeps it. Nothing else happens before the chat program has its answer. */
  async take(areaId: string, kind: string, raw: RawEvent): Promise<TakenEvent> {
    const of = this.of(areaId, kind)
    if (!of) return { kind: 'not_proven' }
    const proof = await of.channel.check(raw)
    if (proof !== 'right') {
      await this.refuse(areaId, kind, proof)
      return { kind: 'not_proven' }
    }
    const read = of.channel.read(raw)
    if (read.kind === 'signs_in') return { kind: 'answer', ...(await this.signIn(areaId, of, read)) }
    if (read.kind !== 'event') return read
    const { event } = read
    const id = Bun.randomUUIDv7()
    const sealed = this.sealEvent(areaId, id, event)
    const isNew = await this.deps.store.inArea(areaId, (tx) => keepChannelEvent(tx, { id, kind, key: keyOf(event.key), ...(event.about !== undefined && { about: keyOf(event.about) }), place: event.place.id, sealed, at: this.deps.clock.now() }), 'channels.keep')
    if (isNew) this.wake()
    return { kind: isNew ? 'kept' : 'repeated' }
  }

  /** The chat program shows who this is, with a word of the company's own sign-in service. Then nobody needs a link and a number. */
  private async signIn(areaId: string, of: ChannelOfArea, { person: outside, place, language, directoryId, known, unknown }: SignsIn): Promise<AtOnce> {
    const directory = await directoryId()
    if (directory === null) return unknown
    const { kind } = of.channel
    const isKnown = await this.write(areaId, async (tx) => {
      const { id } = await seeChannelPerson(tx, { id: Bun.randomUUIDv7(), kind, outsideId: outside.id, name: outside.name.slice(0, 500), privatePlace: place.isPrivate ? place.id : null, at: this.deps.clock.now() })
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
    return say(language, (await releaseHeldEvents(tx, channelPersonId, this.deps.clock.now())) > 0 ? 'linked_and_answers' : 'linked', { person: name })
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
    const again = async (work: () => Promise<number>, ms: number, wakes: boolean): Promise<void> => {
      while (!signal.aborted) {
        if (this.woken.signal.aborted) this.woken = new AbortController()
        const { woken } = this
        const did = await work()
        if (did === 0) await pause(this.deps.clock, ms, wakes ? AbortSignal.any([signal, woken.signal]) : signal).catch(() => {})
      }
    }
    await Promise.all([
      again(() => this.lookAtBots().then(() => 0), LOOK_MS, false),
      ...[...this.deps.channels.keys()].flatMap((areaId) => [
        again(() => this.each(areaId, () => this.nextEvent(areaId), signal), PAUSE_MS, true),
        again(() => this.each(areaId, () => this.nextMessage(areaId), signal), PAUSE_MS, true),
        again(() => this.keepOrder(areaId).then(() => 0), MINUTE, false),
      ]),
    ])
  }

  /** Does everything that is due now, one after the other. How much it was. For whoever sets the clock, and waits for no loop. */
  async round(): Promise<number> {
    let count = 0
    for (const areaId of this.deps.channels.keys()) {
      count += await this.each(areaId, () => this.nextEvent(areaId))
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

  private nextMessage(areaId: string): Promise<boolean> {
    return sendNextMessage(this.deps, areaId, (kind) => this.of(areaId, kind)?.channel ?? null, (area, personId, ref) => this.deps.talks.file(area, personId, ref))
  }

  /** What was refused since the last word about it, links of people who have left, and rows that are old. */
  private async keepOrder(areaId: string): Promise<void> {
    const now = this.deps.clock.now().getTime()
    try {
      for (const [name, { toldAt }] of this.refused) if ((JSON.parse(name) as string[])[0] === areaId && now - toldAt >= TELL_REFUSED_MS) await this.tellRefused(areaId, name)
      if (now - (this.cleanedAt.get(areaId) ?? -Infinity) < HOUR) return
      await this.links.round(areaId)
      await this.deps.store.inArea(areaId, (tx) => deleteOldChannelRows(tx, new Date(now - KEEP_MS)), 'channels.clean')
      this.cleanedAt.set(areaId, now)
    } catch (error) {
      this.deps.log.warn('channels.not_cleaned', { area: areaId, error: nameOf(error) })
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
      const ends = isLost || (row.state === 'waits' && row.tries >= MOST_TRIES)
      this.deps.log.warn('channels.event_failed', { area: areaId, event: row.id, tries: row.tries, ends: ends ? 1 : 0, error: nameOf(error) })
      const at = this.deps.clock.now()
      await this.deps.store.inArea(areaId, async (tx) => {
        if (!ends) return delayChannelEvent(tx, row.id, new Date(at.getTime() + 2 ** Math.min(row.tries, 8) * SECOND))
        const isMine = await endChannelEvent(tx, row.id, { result: 'failed', at })
        if (isMine && !isLost) {
          const { place, language } = this.eventOf(areaId, row)
          await this.out(tx, areaId, row, `answer:${row.id}:0`, place.id, { text: say(language, 'failed') })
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
    const event = this.eventOf(areaId, row)
    if (event.kind === 'added' || event.kind === 'removed' || event.person === null) return void (await end(event.kind))
    const { person: outside, place } = event
    const known = row.channelPersonId
    const person = known !== null ? (await store.inArea(areaId, (tx) => getChannelPerson(tx, known), 'channels.who'))! : await store.inArea(areaId, (tx) => seeChannelPerson(tx, { id: Bun.randomUUIDv7(), kind: row.kind, outsideId: outside.id, name: outside.name.slice(0, 500), privatePlace: place.isPrivate ? place.id : null, at: row.receivedAt }), 'channels.see')
    const at: AtWork = { row, event, of, person }
    if (row.state === 'asked') return row.turn === null || row.conversation === null ? void (await end(person.personId === null ? 'not_linked' : 'no_choice')) : this.lookForAnswer(areaId, at, { conversation: row.conversation, turn: row.turn })
    if (place.isChannel && !of.inChannels) return void (event.kind === 'message' ? await this.write(areaId, (tx) => this.end(tx, areaId, at, 'only_chats', [this.words(at, 'only_chats', {}, true)]), 'channels.only_chats') : await end('only_chats'))
    if ((event.kind === 'changed' || event.kind === 'deleted') && !row.isInstead && !(await this.seeToChange(areaId, at))) return
    if (person.personId === null) return this.askWhoItIs(areaId, at)
    const account = await store.inArea(areaId, (tx) => getPersonInArea(tx, person.personId!), 'channels.who')
    if (!hasRole(account)) return this.tellNoRole(areaId, at)
    return event.kind === 'file' ? this.giveFile(areaId, at, account) : this.ask(areaId, at, account)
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
    if (!before) return end('too_late')
    const question = this.eventOf(areaId, before)
    const isDeleted = event.kind === 'deleted'
    if (before.conversation === null || before.turn === null || person.personId === null) {
      const { text, files } = event
      return isDeleted ? end('deleted', (tx) => endChannelEvent(tx, before.id, { result: 'deleted', at: now })) : end('changed', (tx) => rewriteHeldEvent(tx, before.id, this.sealEvent(areaId, before.id, { ...question, text, files }), until))
    }
    // some chat programs say so too when they have added a picture to a link
    if (!isDeleted && event.text.trim() === question.text.trim()) return end('same', (tx) => delayChannelEvent(tx, before.id, now))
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

  /** 1. Nobody has shown who this is. In a group, only that is said, and the link goes to the person alone. */
  private async askWhoItIs(areaId: string, at: AtWork): Promise<void> {
    const { store, clock, address } = this.deps
    const { event, person, row } = at
    const code = event.place.isPrivate ? codeIn(event.text) : null
    if (code !== null) {
      const isDone = await this.write(areaId, async (tx) => {
        const held = (await getChannelPerson(tx, person.id, { hold: true }))!
        const { kind, name } = await this.links.finish(tx, held, code)
        if (kind === 'no_offer') return false
        await this.end(tx, areaId, at, kind, [kind === 'linked' ? { place: event.place.id, message: { text: await this.saysLinked(tx, person.id, name!, event.language) } } : this.words(at, kind)])
        return true
      }, 'channels.code')
      if (isDone) return
    }
    const now = clock.now()
    const isTold = person.toldAt !== null && now.getTime() - person.toldAt.getTime() < TELL_LINK_AGAIN_MS && (!event.place.isPrivate || (await store.inArea(areaId, (tx) => this.links.isOffered(tx, person.id), 'channels.offered')))
    const privately = isTold ? null : await this.privatePlace(areaId, at)
    await this.write(areaId, async (tx) => {
      // they have shown it at this moment
      if ((await getChannelPerson(tx, person.id, { hold: true }))!.personId !== null) return delayChannelEvent(tx, row.id, now)
      // what they asked waits as long as the link holds, so that they need not write it again
      await holdChannelEvent(tx, row.id, { channelPersonId: person.id, until: new Date(now.getTime() + OFFER_MS) })
      if (isTold) return
      await noteTold(tx, person.id, now)
      const name = person.name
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

    if ((event.choice === undefined ? isStop(event.text) && event.files.length === 0 : event.choice.startsWith(STOP)) && (await this.stop(areaId, at, person))) return
    // a word about who should answer the question before it
    const held = await store.inArea(areaId, (tx) => findHeldEvent(tx, here), 'channels.held')
    const chosen = event.choice === undefined ? (held && chosenByWords(event.text, agents)) : agents.find(({ id }) => event.choice === `agent:${id}`) ?? null
    if (event.choice !== undefined && !chosen) return void (await answerHere('no_choice', []))
    if (chosen) {
      if (!held) return void (await answerHere('no_choice', []))
      return this.hand(areaId, { ...at, row: { ...row, id: held.id }, event: this.eventOf(areaId, held) }, person, chosen, null, row.id)
    }
    const talk = await store.inArea(areaId, (tx) => getChannelTalk(tx, here), 'channels.talk')
    const before = talk && agents.find(({ id }) => id === talk.agent)
    if (!before && agents.length > 1) {
      const which: Message = { text: `${say(event.language, 'which_agent')}\n\n${agents.map(({ title }, i) => `${i + 1}. ${title}`).join('\n')}`, buttons: agents.map(({ id, title }) => ({ label: title, choice: `agent:${id}` })) }
      return this.write(areaId, async (tx) => {
        await this.put(tx, areaId, at, [{ place: event.place.id, message: which }], 'which')
        await holdChannelEvent(tx, row.id, { channelPersonId: outside.id, until: new Date(clock.now().getTime() + CHOICE_MS) })
        this.wake()
      }, 'channels.which')
    }
    await this.hand(areaId, at, person, before ?? agents[0]!, before ? talk!.conversation : null)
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

  /** `choice`: the event that said who should answer. It ends together with this. */
  private async hand(areaId: string, at: AtWork, person: PersonInArea, agent: TalkAgent, conversation: string | null, choice?: string): Promise<void> {
    const { clock, talks } = this.deps
    const { row, of: { channel }, event, person: outside } = at
    const asks = talks.say({
      areaId, person: { id: person.id, roles: person.roles }, agent: agent.id, conversation, key: `channel:${row.id}`, text: event.text, channel: row.kind, seenBy: event.place.isPrivate ? 'asker' : 'everyone',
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
      await putChannelTalk(tx, { kind: row.kind, place: event.place.id, channelPersonId: outside.id, agent: agent.id, conversation: taken.conversation, at: now })
      await askedChannelEvent(tx, row.id, { channelPersonId: outside.id, conversation: taken.conversation, turn: taken.turn, nextAt: now })
    }, 'channels.asked')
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
    const { answer } = turn
    const isHere = place.isPrivate || answer.seenBy === 'everyone'
    if (turn.kind === 'works') {
      const isShown = isHere && (await this.grow(areaId, at, turn))
      // a chat program shows it for some seconds
      if (!isShown && turn.waits === undefined && row.tries % 3 === 1) await channel.works?.(place.id).catch(() => {})
      const waited = clock.now().getTime() - row.receivedAt.getTime()
      return store.inArea(areaId, (tx) => delayChannelEvent(tx, row.id, new Date(clock.now().getTime() + (waited < MINUTE ? SECOND : waited < 10 * MINUTE ? 3 * SECOND : 30 * SECOND)), row.tries), 'channels.later')
    }
    const isStopped = turn.kind === 'stopped'
    if (isStopped && (!isHere || answer.text === '')) return end('stopped', [this.words(at, 'stopped')])
    const whole = (to: string) => this.messagesOf(at, isStopped ? { ...answer, text: `${answer.text}\n\n*${say(language, 'stopped')}*` } : answer).map((message) => ({ place: to, message }))
    if (isHere) return end(isStopped ? 'stopped' : 'answered', whole(place.id))
    const privately = await this.privatePlace(areaId, at)
    await end('answered_privately', privately === null ? [this.words(at, 'for_you_alone_here', { name: person.name }, true)] : [...whole(privately), this.words(at, 'for_you_alone', { name: person.name })])
  }

  private messagesOf({ event: { place, language }, of: { channel } }: AtWork, { text, agent, sources, files, link, seenBy }: TalkAnswer): Message[] {
    const takesFiles = channel.files === 'everywhere' || (channel.files === 'privately' && (place.isPrivate || seenBy === 'asker'))
    const open = (to: string | null) => (to === null ? {} : { buttons: [{ label: say(language, 'open'), link: to }] })
    return [{ text, agent, sources, ...open(link) }, ...files.map((file): Message => (takesFiles ? { text: '', file } : { text: say(language, 'file_here', { name: file.name }), ...open(file.link) }))]
  }

  /** Shows an answer while it is written, and says once that it waits. False: there is nothing to show yet. */
  private async grow(areaId: string, { row, event: { place, language }, of: { channel } }: AtWork, { answer, waits }: Extract<Turn, { kind: 'works' }>): Promise<boolean> {
    const { store } = this.deps
    const [key, text] = [`grows:${row.id}`, answer.text.trim()]
    if (waits !== undefined) await this.write(areaId, (tx) => this.out(tx, areaId, row, `${waits}:${row.id}`, place.id, { text: say(language, waits) }, true), 'channels.waits')
    const message: Message = { text: `${text} …`, agent: answer.agent, grows: true, buttons: [{ label: say(language, 'stop'), choice: `${STOP}${row.id}` }] }
    // a long one comes in its parts when it is whole
    if ([...text].length < GROWS_FROM || channel.parts(message).length > 1) return this.grown.has(row.id)
    if (this.grown.get(row.id) === text) return true
    const isNew = await store.inArea(areaId, async (tx) => {
      const there = await getChannelMessage(tx, key)
      if (!there) return this.out(tx, areaId, row, key, place.id, message, true)
      if (!there.isOver) await this.rewrite(tx, areaId, key, message)
      return false
    }, 'channels.grows')
    this.grown.set(row.id, text)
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
    const parts = messages.flatMap(({ place, message }) => (message.file ? [message] : channel.parts(message)).map((message) => ({ place, message })))
    const hasGrown = parts[0]?.place === event.place.id && (await this.rewrite(tx, areaId, key, isLate ? { text: say(event.language, 'further_down') } : parts[0].message))
    await this.put(tx, areaId, at, hasGrown && !isLate ? parts.slice(1) : parts, 'answer', needsRole)
  }

  /** The chat with this person alone. Null: the chat program lets the bot begin none. */
  private async privatePlace(areaId: string, { event, person, of: { channel } }: AtWork): Promise<string | null> {
    if (event.place.isPrivate) return event.place.id
    if (person.privatePlace !== null) return person.privatePlace
    try {
      const place = await channel.openPrivate(person.outsideId, event.place.id)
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
    const parts = messages.flatMap(({ place, message }) => (message.file ? [message] : channel.parts(message)).map((part) => ({ place, part })))
    for (const [n, { place, part }] of parts.entries()) await this.out(tx, areaId, { kind: row.kind, channelPersonId: person.id }, `${what}:${row.id}:${n}`, place, part, needsRole)
  }

  /** One message goes out. False: one with this key does already. */
  private out(tx: AreaTx, areaId: string, { kind, channelPersonId }: Pick<ChannelEventRow, 'kind' | 'channelPersonId'>, key: string, place: string, message: Message, needsRole = false): Promise<boolean> {
    const id = Bun.randomUUIDv7()
    return addChannelMessage(tx, { id, kind, place, key, channelPersonId, needsRole, sealed: this.sealMessage(areaId, id, message), at: this.deps.clock.now() })
  }

  /** Another text for a message, also when it is there already. False: there is no such message. */
  private async rewrite(tx: AreaTx, areaId: string, key: string, message: Message): Promise<boolean> {
    const there = await getChannelMessage(tx, key)
    if (there) await rewriteChannelMessage(tx, there.id, this.sealMessage(areaId, there.id, message), this.deps.clock.now())
    return there !== null
  }

  private sealMessage(areaId: string, id: string, message: Message): SealedSecret {
    return sealSecret(this.deps.keys, ['channel_message', areaId, id], JSON.stringify(message))
  }

  private sealEvent(areaId: string, id: string, event: ChannelEvent): SealedSecret {
    return sealSecret(this.deps.keys, ['channel_event', areaId, id], JSON.stringify({ ...event, text: event.text.slice(0, LONGEST_TEXT) } satisfies ChannelEvent))
  }

  // ── from the Console ───────────────────────────────────────────────────────

  /** What an area has. Null: channels are switched off there. */
  inArea(areaId: string): readonly ChannelOfArea[] | null {
    return this.deps.channels.get(areaId) ?? null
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
    const of = this.of(areaId, kind)
    if (!of) return 'no_channel'
    const { store } = this.deps
    const [own] = await store.inArea(areaId, (tx) => listWhoIsWho(tx, { kinds: [kind], personId: person.id, limit: 1 }), 'channels.test')
    const row = own && (await store.inArea(areaId, (tx) => getChannelPerson(tx, own.id), 'channels.test'))
    if (row?.personId !== person.id) return 'not_linked'
    const place = row.privatePlace ?? (await of.channel.openPrivate(row.outsideId))
    await this.write(areaId, async (tx) => {
      const area = (await getArea(tx))!
      await this.out(tx, areaId, { kind, channelPersonId: row.id }, `test:${Bun.randomUUIDv7()}`, place, { text: say(language, 'test', { area: area.name, person: person.name }) }, true)
    }, 'channels.test')
    return 'sent'
  }
}

/** What the button under an answer says that is being written, with the number of its event. */
const STOP = 'stop:'
/** It will not be better the next time, or this was the last one. */
const isForGood = (error: unknown, { tries }: Pick<ChannelEventRow, 'tries'>): boolean => error instanceof ChannelProblem && (NEVER.has(error.code) || error.code === 'login' || tries >= MOST_TRIES)

/** A very long number of an event is known by its digest. */
const keyOf = (key: string): string => (key.length <= 200 ? key : `sha256:${sha256(key)}`)
const nameOf = (error: unknown): string => (error instanceof ChannelProblem ? `${error.code}_${error.word}`.slice(0, 100) : error instanceof Error ? error.name : 'unknown')

function chosenByWords(text: string, agents: readonly TalkAgent[]): TalkAgent | null {
  const word = text.trim().toLowerCase()
  return agents[Number(/^(\d{1,3})\.?$/.exec(word)?.[1] ?? 0) - 1] ?? agents.find(({ title }) => title.toLowerCase() === word) ?? null
}
