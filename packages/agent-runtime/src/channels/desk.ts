/**
 * The one way between the chat programs and the agents of an area (CHN-1). An event is kept before anything is done with it, so the chat program
 * hears at once that it arrived, and the same event a second time is known. Then, in the order of each place:
 *
 * 1. Who is it? Whoever has not shown it gets a link in a chat with them alone, and no answer about anything.
 * 2. May they still be here? Whoever has no role in the area any more is told so, and nothing else.
 * 3. Their words go to the agent as a message of a conversation of the Runtime, with its rules, limits, approvals, checks and record.
 * 4. The answer goes into the outbox, and from there to the place of the question. What is for the asker alone goes to them alone.
 *
 * Any number of programs may do this at the same time, and one that is stopped in the middle leaves nothing behind that the next one does not find.
 */
import { pause } from '../clock/index.ts'
import type { Clock } from '../contracts/index.ts'
import { openSecret, sealSecret, SecretUnreadable } from '../secrets/index.ts'
import {
  addChannelMessage, addTrouble, askedChannelEvent, countRefusedEvents, delayChannelEvent, deleteOldChannelRows, endChannelEvent, findHeldEvent, getArea, getChannelPerson, getChannelTalk, getPersonInArea, holdChannelEvent, hurryChannelMessages, keepChannelEvent,
  keepPrivatePlace, listWhoIsWho, noteChannelState, noteTold, putChannelTalk, seeChannelPerson, sha256, takeChannelEvent, type AreaTx, type ChannelEventRow, type ChannelPersonRow, type PersonInArea,
} from '../store/index.ts'
import { ChannelProblem, type Channel, type ChannelEvent, type Language, type Message, type RawEvent } from './channel.ts'
import { ChannelLinks, codeIn, hasRole } from './links.ts'
import { LEASE_MS, type OutboxDeps, sendNextMessage } from './outbox.ts'
import type { TalkAgent, Talks } from './talks.ts'
import { say, type Words } from './words.ts'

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
}

export interface ChannelDeskDeps extends OutboxDeps {
  clock: Pick<Clock, 'now' | 'waitUntil'>
  talks: Talks
  /** Of the areas in which channels are switched on. */
  channels: ReadonlyMap<string, readonly ChannelOfArea[]>
  /** Where people open the Runtime, `https://agents.example.com`. */
  address: string
}

/** `not_proven`: nobody knows whether this comes from the chat program, or there is no such channel. Whoever sent it is told nothing more. */
export type TakenEvent = { kind: 'not_proven' } | { kind: 'kept' | 'repeated' | 'nothing' } | { kind: 'answer'; body: string; type: string }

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
    if (read.kind !== 'event') return read
    const { event } = read
    const id = Bun.randomUUIDv7()
    const sealed = sealSecret(this.deps.keys, ['channel_event', areaId, id], JSON.stringify({ ...event, text: event.text.slice(0, LONGEST_TEXT) } satisfies ChannelEvent))
    const isNew = await this.deps.store.inArea(areaId, (tx) => keepChannelEvent(tx, { id, kind, key: keyOf(event.key), place: event.place.id, sealed, at: this.deps.clock.now() }), 'channels.keep')
    if (isNew) this.wake()
    return { kind: isNew ? 'kept' : 'repeated' }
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
    return sendNextMessage(this.deps, areaId, (kind) => this.of(areaId, kind)?.channel ?? null)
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
    await Promise.all([...this.deps.channels].flatMap(([areaId, channels]) => channels.map(async ({ channel }) => {
      const seen = await channel.about().then((about) => ({ state: 'works' as const, ...about }), (error: unknown) => ({ state: error instanceof ChannelProblem && error.code === 'login' ? 'login' as const : 'away' as const }))
      const at = this.deps.clock.now()
      await this.deps.store.inArea(areaId, async (tx) => {
        if ((await noteChannelState(tx, channel.kind, seen, at)) && seen.state === 'works') await hurryChannelMessages(tx, channel.kind, at)
      }, 'channels.look').catch((error: unknown) => this.deps.log.warn('channels.not_looked_at', { area: areaId, channel: channel.kind, error: nameOf(error) }))
    })))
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
        await endChannelEvent(tx, row.id, { result: 'failed', at })
        await addTrouble(tx, { code: 'channel.not_answered', about: { channel: row.kind }, message: `A message in the channel "${this.of(areaId, row.kind)?.channel.title ?? row.kind}" got no answer, because it could not be worked on. The log has more under "channels.event_failed".`, at })
      }, 'channels.failed')
    }
    return true
  }

  private async work(areaId: string, row: ChannelEventRow): Promise<void> {
    const { store, clock } = this.deps
    const of = this.of(areaId, row.kind)
    const end = (result: string) => store.inArea(areaId, (tx) => endChannelEvent(tx, row.id, { result, at: clock.now() }), 'channels.end')
    if (!of) return void (await end('no_channel'))
    const event = JSON.parse(openSecret(this.deps.keys, ['channel_event', areaId, row.id], row.sealed)) as ChannelEvent
    if (event.kind !== 'message' || event.person === null) return void (await end(event.kind))
    const { person: outside, place } = event
    const known = row.channelPersonId
    const person = known !== null ? (await store.inArea(areaId, (tx) => getChannelPerson(tx, known), 'channels.who'))! : await store.inArea(areaId, (tx) => seeChannelPerson(tx, { id: Bun.randomUUIDv7(), kind: row.kind, outsideId: outside.id, name: outside.name.slice(0, 500), privatePlace: place.isPrivate ? place.id : null, at: row.receivedAt }), 'channels.see')
    const at: AtWork = { row, event, of, person }
    if (row.state === 'asked') return row.turn === null || row.conversation === null ? void (await end('no_choice')) : this.lookForAnswer(areaId, at, { conversation: row.conversation, turn: row.turn })
    if (person.personId === null) return this.askWhoItIs(areaId, at)
    const account = await store.inArea(areaId, (tx) => getPersonInArea(tx, person.personId!), 'channels.who')
    return hasRole(account) ? this.ask(areaId, at, account) : this.tellNoRole(areaId, at)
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
        await this.end(tx, areaId, at, kind, [this.words(at, kind, kind === 'linked' ? { person: name! } : {})])
        return true
      }, 'channels.code')
      if (isDone) return
    }
    const now = clock.now()
    const isTold = person.toldAt !== null && now.getTime() - person.toldAt.getTime() < TELL_LINK_AGAIN_MS && (!event.place.isPrivate || (await store.inArea(areaId, (tx) => this.links.isOffered(tx, person.id), 'channels.offered')))
    const privately = isTold ? null : await this.privatePlace(areaId, at)
    await this.write(areaId, async (tx) => {
      await getChannelPerson(tx, person.id, { hold: true })
      if (isTold) return void (await endChannelEvent(tx, row.id, { result: 'not_linked', channelPersonId: person.id, at: now }))
      const name = person.name
      if (privately === null) return void (await this.end(tx, areaId, at, 'not_linked', [this.words(at, 'write_privately', { name })], { tells: true }))
      const { token } = await this.links.offer(tx, person.id)
      const offer: Message = { text: say(event.language, 'sign_in'), buttons: [{ label: say(event.language, 'sign_in_button'), link: linkAddress(address, areaId, token) }] }
      await this.end(tx, areaId, at, 'not_linked', [{ place: privately, message: offer }, ...(event.place.isPrivate ? [] : [this.words(at, 'wrote_privately', { name })])], { tells: true })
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

    // a word about who should answer the question before it
    const held = await store.inArea(areaId, (tx) => findHeldEvent(tx, here), 'channels.held')
    const chosen = event.choice === undefined ? (held && chosenByWords(event.text, agents)) : agents.find(({ id }) => event.choice === `agent:${id}`) ?? null
    if (event.choice !== undefined && !chosen) return void (await answerHere('no_choice', []))
    if (chosen) {
      if (!held) return void (await answerHere('no_choice', []))
      const question = JSON.parse(openSecret(this.deps.keys, ['channel_event', areaId, held.id], held.sealed)) as ChannelEvent
      return this.hand(areaId, { ...at, row: { ...row, id: held.id }, event: question }, person, chosen, null, row.id)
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

  /** `choice`: the event that said who should answer. It ends together with this. */
  private async hand(areaId: string, at: AtWork, person: PersonInArea, agent: TalkAgent, conversation: string | null, choice?: string): Promise<void> {
    const { clock, talks } = this.deps
    const { row, of: { channel }, event, person: outside } = at
    const taken = await talks.say({
      areaId, person: { id: person.id, roles: person.roles }, agent: agent.id, conversation, key: `channel:${row.id}`, text: event.text, channel: row.kind, seenBy: event.place.isPrivate ? 'asker' : 'everyone',
      files: channel.file ? event.files.map(({ name, type, size, ref }) => ({ name, type, size, bytes: () => channel.file!(ref) })) : [],
    })
    const now = clock.now()
    await this.write(areaId, async (tx) => {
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
    // the link was undone meanwhile: nobody knows any more whom the answer is for
    if (person.personId === null) return void (await store.inArea(areaId, (tx) => endChannelEvent(tx, row.id, { result: 'unlinked', at: clock.now() }), 'channels.end'))
    const turn = await talks.turn(areaId, asked)
    if (turn.kind === 'works') {
      await channel.works?.(place.id).catch(() => {})
      const waited = clock.now().getTime() - row.receivedAt.getTime()
      return store.inArea(areaId, (tx) => delayChannelEvent(tx, row.id, new Date(clock.now().getTime() + (waited < MINUTE ? SECOND : waited < 10 * MINUTE ? 3 * SECOND : 30 * SECOND))), 'channels.later')
    }
    if (turn.kind === 'gone') return void (await this.write(areaId, (tx) => this.end(tx, areaId, at, 'gone', [this.words(at, 'gone')]), 'channels.answer'))
    const { text, sources, link, seenBy } = turn.answer
    const answer: Message = { text, sources, ...(link !== null && { buttons: [{ label: say(language, 'open'), link }] }) }
    if (place.isPrivate || seenBy === 'everyone') return void (await this.write(areaId, (tx) => this.end(tx, areaId, at, 'answered', [{ place: place.id, message: answer }], { needsRole: true }), 'channels.answer'))
    const privately = await this.privatePlace(areaId, at)
    const messages = privately === null ? [this.words(at, 'for_you_alone_here', { name: person.name })] : [{ place: privately, message: answer }, this.words(at, 'for_you_alone', { name: person.name })]
    await this.write(areaId, (tx) => this.end(tx, areaId, at, 'answered_privately', messages, { needsRole: true }), 'channels.answer')
  }

  /** The chat with this person alone. Null: the chat program lets the bot begin none. */
  private async privatePlace(areaId: string, { event, person, of: { channel } }: AtWork): Promise<string | null> {
    if (event.place.isPrivate) return event.place.id
    if (person.privatePlace !== null) return person.privatePlace
    try {
      const place = await channel.openPrivate(person.outsideId)
      await this.deps.store.inArea(areaId, (tx) => keepPrivatePlace(tx, person.id, place), 'channels.private')
      return place
    } catch (error) {
      if (error instanceof ChannelProblem && (error.code === 'gone' || error.code === 'refused')) return null
      throw error
    }
  }

  private words({ event }: Pick<AtWork, 'event'>, word: keyof Words, values?: Record<string, string>): { place: string; message: Message } {
    return { place: event.place.id, message: { text: say(event.language, word, values) } }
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
    const parts = messages.flatMap(({ place, message }) => channel.parts(message).map((part) => ({ place, part })))
    for (const [n, { place, part }] of parts.entries()) {
      const id = Bun.randomUUIDv7()
      await addChannelMessage(tx, { id, kind: row.kind, place, key: `${what}:${row.id}:${n}`, channelPersonId: person.id, needsRole, sealed: sealSecret(this.deps.keys, ['channel_message', areaId, id], JSON.stringify(part)), at: this.deps.clock.now() })
    }
  }

  // ── from the Console ───────────────────────────────────────────────────────

  /** What an area has. Null: channels are switched off there. */
  inArea(areaId: string): readonly ChannelOfArea[] | null {
    return this.deps.channels.get(areaId) ?? null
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
    const { store, keys, clock } = this.deps
    const [own] = await store.inArea(areaId, (tx) => listWhoIsWho(tx, { kinds: [kind], personId: person.id, limit: 1 }), 'channels.test')
    const row = own && (await store.inArea(areaId, (tx) => getChannelPerson(tx, own.id), 'channels.test'))
    if (row?.personId !== person.id) return 'not_linked'
    const place = row.privatePlace ?? (await of.channel.openPrivate(row.outsideId))
    await this.write(areaId, async (tx) => {
      const area = (await getArea(tx))!
      const id = Bun.randomUUIDv7()
      const message: Message = { text: say(language, 'test', { area: area.name, person: person.name }) }
      await addChannelMessage(tx, { id, kind, place, key: `test:${id}`, channelPersonId: row.id, needsRole: true, sealed: sealSecret(keys, ['channel_message', areaId, id], JSON.stringify(message)), at: clock.now() })
    }, 'channels.test')
    return 'sent'
  }
}

/** A very long number of an event is known by its digest. */
const keyOf = (key: string): string => (key.length <= 200 ? key : `sha256:${sha256(key)}`)
const nameOf = (error: unknown): string => (error instanceof ChannelProblem ? `${error.code}_${error.word}`.slice(0, 100) : error instanceof Error ? error.name : 'unknown')

function chosenByWords(text: string, agents: readonly TalkAgent[]): TalkAgent | null {
  const word = text.trim().toLowerCase()
  return agents[Number(/^(\d{1,3})\.?$/.exec(word)?.[1] ?? 0) - 1] ?? agents.find(({ title }) => title.toLowerCase() === word) ?? null
}
