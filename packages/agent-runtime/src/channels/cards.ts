/**
 * Approvals and questions as cards in a chat program (CHN-5). Whoever is asked and has shown who they are gets one in the chat with them alone.
 *
 * - A card is a view of the inbox, and never an answer by itself: what is pressed goes through the same door as there (`Asks.answer`), which holds the
 *   row, and so one answer counts.
 * - Every button is signed for one card, one version of it and one answer. What somebody makes or changes by hand does nothing, and operators hear of it.
 * - Before an answer goes on, the card is made once more. When something else stands on it now, that takes the place of the old one, and nobody says
 *   yes to what they have not seen.
 * - Whatever changes an approval or a question touches its cards (`store/channel-cards.ts`), so everybody who was asked sees who answered.
 */
import { timingSafeEqual } from 'node:crypto'
import { keyedDigests } from '../ledger/keyed-digest.ts'
import {
  addTrouble, cardKey, countCardsSince, delayCard, delayChannelEvent, getCard, getChannelPerson, mailInstead, putCard, takeCard, touchCard, type AreaTx, type CardRow, type ChannelEventRow, type ChannelPersonRow, type PersonInArea,
} from '../store/index.ts'
import type { AskAnswer, AskedHere, AskNow, Asks } from './asks.ts'
import type { AskCard, Channel, ChannelEvent, Language, Message } from '../chat/index.ts'
import { LEASE_MS, type OutboxDeps } from './outbox.ts'
import { plain, say, type Words } from './words.ts'

const SECOND = 1000
const MINUTE = 60 * SECOND
/** More of them in this time are nothing that anybody reads in a chat. The email says all of them at once. */
export const MOST_CARDS = 20
export const CARDS_MS = 10 * MINUTE
/** What nobody has touched is looked at once more: a deadline of the clockwork, a run whose data was deleted. */
const LOOK_AGAIN_MS = 60 * MINUTE
const LONGEST_WAIT_MS = 5 * MINUTE

const CARD = 'card:'
export const isOfCard = (choice: string | undefined): choice is string => choice?.startsWith(CARD) ?? false

/** The event of a press, as the desk has it. */
export interface Pressed {
  row: ChannelEventRow
  event: ChannelEvent
  person: ChannelPersonRow
}

/** What the cards need of the desk. */
export interface CardsOfDesk {
  channelOf(areaId: string, kind: string): Channel | null
  /** The chat with this person alone. Null: the chat program lets the bot begin none. */
  privatePlace(areaId: string, channel: Channel, person: ChannelPersonRow): Promise<string | null>
  /** A new message. False: there is one with this key. */
  out(tx: AreaTx, areaId: string, to: { kind: string; channelPersonId: string }, key: string, place: string, message: Message, needsRole: boolean): Promise<boolean>
  /** Another text for a message. False: there is none with this key. */
  rewrite(tx: AreaTx, areaId: string, key: string, message: Message, needsRole: boolean): Promise<boolean>
  /** Ends the event, with a word to the person. */
  end(tx: AreaTx, areaId: string, at: Pressed, result: string, messages: Message[]): Promise<void>
  wake(): void
}

type Button = { id: string; version: number; answer: AskAnswer }

export class Cards {
  private readonly digests: ReturnType<typeof keyedDigests>

  constructor(private readonly deps: OutboxDeps & { asks: Asks }, private readonly desk: CardsOfDesk) {
    this.digests = keyedDigests(deps.keys, 'cards in chat programs')
  }

  /** Makes, changes or ends the next card that is due. False: there is none. */
  async next(areaId: string): Promise<boolean> {
    const { store, clock, log, leaseMs = LEASE_MS } = this.deps
    const now = clock.now()
    const row = await store.inArea(areaId, (tx) => takeCard(tx, now, new Date(now.getTime() + leaseMs)), 'cards.next')
    if (!row) return false
    try {
      await this.look(areaId, row)
    } catch (error) {
      log.warn('channels.card_failed', { area: areaId, channel: row.kind, card: row.id, tries: row.tries, error: error instanceof Error ? error.name : 'unknown' })
      await store.inArea(areaId, (tx) => delayCard(tx, row, new Date(clock.now().getTime() + Math.min(SECOND * 2 ** row.tries, LONGEST_WAIT_MS))), 'cards.later')
    }
    return true
  }

  private async look(areaId: string, row: CardRow): Promise<void> {
    const { store, clock, asks } = this.deps
    const channel = this.desk.channelOf(areaId, row.kind)
    const person = (await store.inArea(areaId, (tx) => getChannelPerson(tx, row.channelPersonId), 'cards.who'))!
    const language = person.language ?? 'en'
    // another person may have shown since that this is their account
    const now: AskNow = channel?.takesCards && person.personId === row.personId ? await asks.look(this.askedOf(areaId, row, language), { looksAgain: row.hasLooked }) : { kind: 'none' }
    const isNew = row.wanted > row.round
    const close = (closed: string, message: Message | null, shown: string | null = null) => this.put(areaId, row, { round: row.round, version: row.version, mark: row.mark, shown, hasLooked: row.hasLooked, closed }, async (tx) => {
      if (message && row.round > 0) await this.desk.rewrite(tx, areaId, cardKey(row.id, row.round), { ...message, isOnlyThere: true }, false)
      if (closed !== 'over') await mailInstead(tx, { cardId: row.id }, clock.now())
    })
    if (now.kind === 'none') {
      const text = JSON.stringify([areaId, row.id, 'none', now.link ?? null])
      // it is looked at again after every change of the roles, and mostly says so already
      return void (await close('not_asked', this.isOne(row.shown, text) ? null : goneOf(now, language), this.digests(text)[0].digest))
    }
    if (now.kind === 'over') return void (await close('over', overOf(now, language)))
    if (!isNew) return void (await this.change(areaId, row, now, language))

    if (row.round === 0 && (await store.inArea(areaId, (tx) => countCardsSince(tx, person.id, new Date(clock.now().getTime() - CARDS_MS)), 'cards.count')) >= MOST_CARDS) {
      const place = await this.desk.privatePlace(areaId, channel!, person)
      const part = Math.floor(clock.now().getTime() / CARDS_MS)
      return void (await this.put(areaId, row, { round: 0, version: 0, mark: null, shown: null, hasLooked: false, closed: 'too_many' }, async (tx) => {
        if (place !== null) await this.desk.out(tx, areaId, { kind: row.kind, channelPersonId: person.id }, `cards:${person.id}:${part}`, place, { text: say(language, 'card_no_room') }, true)
      }))
    }
    const place = await this.desk.privatePlace(areaId, channel!, person)
    if (place === null) return void (await close('no_place', null))
    const [round, version] = [row.round + 1, row.version + 1]
    await this.put(areaId, row, { round, version, ...this.seen(areaId, row, now), hasLooked: row.hasLooked, lookAgainAt: this.later() }, async (tx) => {
      // who has one already hears of it once more: a message that changes is no news
      if (row.round > 0) await this.desk.rewrite(tx, areaId, cardKey(row.id, row.round), { text: say(language, 'card_further_down'), isOnlyThere: true }, false)
      await this.desk.out(tx, areaId, { kind: row.kind, channelPersonId: person.id }, cardKey(row.id, round), place, this.message(areaId, row.id, version, now, language), true)
    })
  }

  /** The card that is there says what holds now. `problem`: and why nothing was done. False: somebody else has changed it since `row`. */
  private async change(areaId: string, row: CardRow, now: Extract<AskNow, { kind: 'open' }>, language: Language, { problem, typed = {}, hasLooked = row.hasLooked, end }: { problem?: string; typed?: Readonly<Record<string, string>>; hasLooked?: boolean; end?: (tx: AreaTx) => Promise<void> } = {}): Promise<boolean> {
    const seen = this.seen(areaId, row, now)
    const isOther = !this.isOne(row.mark, this.partsOf(areaId, row, now).about)
    const isSame = !isOther && problem === undefined && this.isOne(row.shown, this.partsOf(areaId, row, now).all)
    const version = isOther ? row.version + 1 : row.version
    const card: AskCard = { ...now.card, ...(problem !== undefined && { problem }), fields: now.card.fields.map((field) => (Object.hasOwn(typed, field.name) ? { ...field, value: typed[field.name]! } : field)) }
    return this.put(areaId, row, { round: row.round, version, ...seen, ...(problem !== undefined && { shown: null }), hasLooked, lookAgainAt: this.later() }, async (tx) => {
      await end?.(tx)
      if (!isSame) await this.desk.rewrite(tx, areaId, cardKey(row.id, row.round), this.message(areaId, row.id, version, { ...now, card }, language), true)
    })
  }

  // ── somebody has pressed a button ──────────────────────────────────────────

  async press(areaId: string, at: Pressed, person: PersonInArea): Promise<void> {
    const { store, asks } = this.deps
    const { event, person: outside } = at
    const { fields = {} } = event
    const language = outside.language ?? event.language
    const end = (result: string, words: Message[], card?: CardRow) => this.write(areaId, async (tx) => {
      if (card) await touchCard(tx, card.id)
      await this.desk.end(tx, areaId, at, result, words)
    })
    const say_ = (word: keyof Words, values?: Record<string, string>): Message[] => [{ text: say(language, word, values) }]

    const button = this.read(areaId, event.choice!)
    const card = button && (await store.inArea(areaId, (tx) => getCard(tx, button.id), 'cards.get'))
    if (button === null) return this.byHand(areaId, at, 'sign')
    if (card === null) return end('card_over', say_('card_over'))
    if (card.channelPersonId !== outside.id || card.personId !== person.id) return this.byHand(areaId, at, 'person')

    const asked = this.askedOf(areaId, card, language)
    const hasLooked = card.hasLooked || button.answer === 'yes'
    const isBack = button.answer === 'back'
    const now = await asks.look(asked, { looksAgain: hasLooked && !isBack })
    if (now.kind === 'none') return end('card_not_asked', [goneOf(now, language)], card)
    if (now.kind === 'over') return end('card_late', isBack ? say_('card_too_late', { said: now.said }) : now.isOwn ? [] : say_('card_was_first', { said: now.said }), card)
    // they have said it already, and the card is on its way to say so
    if (!now.answers.some(({ answer }) => answer === button.answer)) return end('card_no_answer', [], card)
    if (Object.keys(fields).some((name) => !now.card.fields.some((field) => field.name === name))) return this.byHand(areaId, at, 'fields')

    const replace = async (result: string, problem: string, typed: Readonly<Record<string, string>>): Promise<void> => {
      const isMine = await this.change(areaId, card, now, language, { problem, typed, hasLooked, end: (tx) => this.desk.end(tx, areaId, at, result, []) })
      // somebody has changed the card in this moment: what was pressed is looked at once more
      if (!isMine) await store.inArea(areaId, (tx) => delayChannelEvent(tx, at.row.id, this.deps.clock.now()), 'cards.again')
    }
    // whoever takes their word back has to have seen nothing new for that, and has only some seconds
    if (!isBack && (button.version !== card.version || !this.isOne(card.mark, this.partsOf(areaId, card, now).about))) return replace('card_changed', say(language, 'card_look_again'), fields)
    const answered = await asks.answer(asked, { answer: button.answer, fields, saw: now.saw, ...(now.came !== undefined && { came: now.came }) })
    if (answered.kind === 'refused') return replace('card_refused', answered.problem, answered.keeps ? fields : {})
    if (answered.kind === 'taken') return end('card_answered', [], card)
    const after = await asks.look(asked, { looksAgain: false })
    return end('card_late', after.kind === 'over' ? (isBack ? say_('card_too_late', { said: after.said }) : after.isOwn ? [] : say_('card_was_first', { said: after.said })) : say_('card_over'), card)
  }

  /** Nobody can press such a button in the chat program. Somebody has made it, or has changed one. */
  private async byHand(areaId: string, at: Pressed, why: 'sign' | 'person' | 'fields'): Promise<void> {
    const { kind } = at.row
    const reasons = { sign: 'the button has no right signature', person: 'the card is for another person', fields: 'the card has no such field' }
    await this.write(areaId, async (tx) => {
      const title = this.desk.channelOf(areaId, kind)?.title ?? kind
      await addTrouble(tx, { code: 'channel.button_changed', about: { channel: kind, reason: why, link: at.person.id }, message: `Somebody has sent an answer to an approval or a question in the channel "${title}" that no card here can give: ${reasons[why]}. Nothing was done.`, at: this.deps.clock.now() })
      await this.desk.end(tx, areaId, at, 'card_by_hand', [{ text: say(at.person.language ?? at.event.language, 'card_by_hand') }])
    })
  }

  // ── what a card says ───────────────────────────────────────────────────────

  private askedOf(areaId: string, { kind, personId, about, aboutId }: CardRow, language: Language): AskedHere {
    return { areaId, channel: kind, personId, about, id: aboutId, language, onlyName: this.desk.channelOf(areaId, kind)?.takesCards === 'names' }
  }

  private message(areaId: string, id: string, version: number, now: Extract<AskNow, { kind: 'open' }>, language: Language): Message {
    const buttons = now.answers.map(({ answer, label, isMain }) => ({ label, choice: this.buttonOf(areaId, { id, version, answer }), ...(isMain && { isMain }) }))
    return { text: textOf(now.card), card: now.card, buttons: [...buttons, { label: say(language, 'open'), link: now.link }], ...ofCase(now) }
  }

  private partsOf(areaId: string, { id }: Pick<CardRow, 'id'>, now: Extract<AskNow, { kind: 'open' }>): { about: string; all: string } {
    return { about: JSON.stringify([areaId, id, 'about', now.about]), all: JSON.stringify([areaId, id, 'all', now.about, now.card, now.answers]) }
  }

  private seen(areaId: string, row: Pick<CardRow, 'id'>, now: Extract<AskNow, { kind: 'open' }>): { mark: string; shown: string } {
    const { about, all } = this.partsOf(areaId, row, now)
    return { mark: this.digests(about)[0].digest, shown: this.digests(all)[0].digest }
  }

  /** Also with a key of the Runtime of before. */
  private isOne(digest: string | null, text: string): boolean {
    return digest !== null && this.digests(text).some((one) => isEqual(one.digest, digest))
  }

  private buttonOf(areaId: string, { id, version, answer }: Button): string {
    return `${CARD}${id}:${version}:${answer}:${this.digests(JSON.stringify([areaId, 'button', id, version, answer]))[0].digest}`
  }

  private read(areaId: string, choice: string): Button | null {
    const [, id, version, answer, sign] = /^card:([\w-]{1,60}):(\d{1,9}):(yes|no|answer|back):([0-9a-f]{64})$/.exec(choice) ?? []
    if (sign === undefined) return null
    const button = { id: id!, version: Number(version), answer: answer as AskAnswer }
    return this.digests(JSON.stringify([areaId, 'button', button.id, button.version, button.answer])).some(({ digest }) => isEqual(digest, sign)) ? button : null
  }

  private later(): Date {
    return new Date(this.deps.clock.now().getTime() + LOOK_AGAIN_MS)
  }

  /** What goes out with a card holds together with it, or not at all. */
  private put(areaId: string, row: CardRow, now: Parameters<typeof putCard>[2], more: (tx: AreaTx) => Promise<void>): Promise<boolean> {
    return this.write(areaId, async (tx) => {
      if (!(await putCard(tx, row, now, this.deps.clock.now()))) return false
      await more(tx)
      return true
    })
  }

  private async write<T>(areaId: string, work: (tx: AreaTx) => Promise<T>): Promise<T> {
    const result = await this.deps.store.inArea(areaId, work, 'cards.write')
    this.desk.wake()
    return result
  }
}

const isEqual = (a: string, b: string): boolean => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b))

/** The same in words, for the notice about it and for a chat program that does not take the card. */
const textOf = ({ title, text, rows, notes }: AskCard): string => [title, ...(text === undefined ? [] : [text]), ...rows.map(({ name, value }) => `${name}: ${value}`), ...notes].map((line) => plain(line.replace(/\s+/g, ' '))).join('\n\n')

const goneOf = ({ link }: Extract<AskNow, { kind: 'none' }>, language: Language): Message => (link === undefined ? { text: say(language, 'card_for_nobody') } : { text: say(language, 'card_in_console'), buttons: [{ label: say(language, 'open'), link }] })
const overOf = ({ card, link, caseId }: Extract<AskNow, { kind: 'over' }>, language: Language): Message => ({ text: textOf(card), card, buttons: [{ label: say(language, 'open'), link }], ...ofCase({ caseId }) })
/** A card stands in the chat with one person alone. */
const ofCase = ({ caseId }: { caseId?: string | undefined }): Pick<Message, 'ofCase'> => (caseId === undefined ? {} : { ofCase: { id: caseId, toAll: false } })
