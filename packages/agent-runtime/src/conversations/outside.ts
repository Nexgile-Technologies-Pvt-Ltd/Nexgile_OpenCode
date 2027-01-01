/**
 * Conversations in the memory service of another company too (REM-1, docs/agents/conversations.md): brings each message with its answer there, brings back
 * what others have added to the same conversation, and has the service delete what is to go away. What there is to do stands in this database, written by a
 * trigger in the transaction of whoever answers or deletes a message. So nothing is lost while the service does not answer.
 *
 * It has the right to say that a message is there only when the service has shown it. An answer that was lost is looked for before the message goes there
 * once more, so none is there twice.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { forEachOf, type MemoryServices, type OpenService, readTalkId, ServiceProblem, type StandingMessage, talkId, type TalkService, type TalkWork, USER } from '../agent-memory/service/index.ts'
import { withoutSigns } from '../agent-step/index.ts'
import { withTextsOf } from '../classes/index.ts'
import type { Clock, WhyNotTo } from '../contracts/index.ts'
import { addAreaEvent, readCaseKey, type RuntimeKeys } from '../record/index.ts'
import {
  addHeard, countTalksOutside, dropTalkOutside, endTalksOutside, fillTalksOutside, findTalkOutside, getTalkToCarry, type HeardRow, listHeardNames, lostTalksOutside, noteNoLostTalks, noteTalkLookedAt, noteTalkOutside, renewTalkOutside, type Store, takeTalkOutside, type TalkCarried, type TalkOutsideRow, type TalkToCarry,
} from '../store/index.ts'
import { leftOutFor } from './left-out.ts'
import type { TalkTexts } from './texts.ts'

/** So many conversations of an area at the same time. */
const SIDE_BY_SIDE = 4
const FILL_AT_ONCE = 1_000
/** A program that has ended in the middle keeps a conversation from the others for so long. */
const HELD_MS = 180_000
/** So many messages of one conversation before the next one has its turn. */
const MOST_AT_ONCE = 40
/** So long a message can still appear whose answer was lost. */
const APPEARS_WITHIN_MS = 120_000
/** After something went there a second time, somebody looks once more whether both have appeared. */
const LOOK_AFTER_MS = 600_000
const AGAIN_MS = [2_000, 5_000, 15_000, 60_000, 120_000, 300_000, 600_000]
/** The service hears of a longer life of a conversation when it is longer by this. */
const LONGER_MS = 12 * 3_600_000
/** The longest text that comes back from there, and the longest name. */
export const LONGEST_HEARD = 8_000
const LONGEST_NAME = 200

/** What stands there in the place of what stays here. */
const KEPT_HERE = '[This message is kept in the Runtime: the rules of the area do not let it leave.]'
const NOT_TAKEN = '[This message is kept in the Runtime: the service did not take it.]'
const filesHere = (count: number): string => `[${count === 1 ? 'A file' : `${count} files`} came with this message and ${count === 1 ? 'is' : 'are'} kept in the Runtime.]`

export interface OutsideTalksOptions {
  store: Store
  clock: Clock
  keys: RuntimeKeys
  texts: TalkTexts
  /** What of a text may leave the network, by the rules of the area. Null: nothing. */
  forOutside(areaId: string, text: string, about: { to: string }): Promise<string | null>
  /** Why nothing of these texts may go to the service of this kind, because of their class. Without it, no text has a class. */
  whyNotTo?: WhyNotTo
}

interface Message {
  turn: number
  of: 'said' | 'answers'
  author: string
  mark: string
  text: string
  at: Date
}
interface Round {
  isNews: boolean
  isOver: boolean
  deleted: number
}

export class OutsideTalks implements TalkWork {
  private readonly me = `talks-${Bun.randomUUIDv7()}`

  constructor(private readonly options: OutsideTalksOptions) {}

  async round(areaId: string, { row, talks }: OpenService & { talks: TalkService }, { mayLeave, signal }: { mayLeave: boolean; signal: AbortSignal }): Promise<boolean> {
    const { store, clock } = this.options
    const round: Round = { isNews: false, isOver: false, deleted: 0 }
    const place = { areaId, service: row.id, kind: row.kind, space: row.space, talks, signal }
    try {
      if (row.talks === 'on' && !row.talksFound) while (!signal.aborted && (await store.inArea(areaId, (tx) => fillTalksOutside(tx, row.id, FILL_AT_ONCE), 'talks.fill')) === FILL_AT_ONCE);
      await forEachOf(Array.from({ length: SIDE_BY_SIDE }, (_, one) => one), async () => {
        while (!signal.aborted && !round.isOver && (await this.deleteOne(place, round)));
        while (mayLeave && row.talks === 'on' && !signal.aborted && !round.isOver && (await this.carryOne(place, round)));
      }, SIDE_BY_SIDE)
      if (row.talks === 'leaving' && !signal.aborted) await this.leave(place, round)
      if (row.talks === 'on' && row.talksLost && mayLeave && !signal.aborted) await this.deleteLost(place, round)
    } finally {
      if (round.deleted > 0) await store.inArea(areaId, (tx) => addAreaEvent(tx, clock, { type: 'conversation.deleted_there', v: 1, actor: { kind: 'system' }, details: { service: row.kind, conversations: round.deleted, left: 0 } }), 'talks.record')
    }
    return round.isNews
  }

  /** Everything that this area has there goes, also what no row names any more: a list of the service says it. */
  private async leave({ areaId, service, space, talks, signal }: Place, round: Round): Promise<void> {
    const { store } = this.options
    const { goes, waits, there } = await store.inArea(areaId, (tx) => countTalksOutside(tx, service), 'talks.count')
    if (goes + waits + there > 0) return
    for (let last = ''; ; ) {
      const { ids: found } = await talks.list(space, null, signal)
      if (found.length === 0) break
      // it shows the same ones once more: it needs a moment, or does not delete
      if (found.join() === last) throw new ServiceProblem('busy', 'It still shows conversations that it was told to delete.')
      last = found.join()
      await forEachOf(found, (id) => talks.delete(space, id, signal))
      round.deleted += found.length
    }
    if (await store.inArea(areaId, (tx) => endTalksOutside(tx, service), 'talks.over')) round.isNews = true
  }

  /** This database came back from a backup. What it has never heard of goes: nobody could delete it any more. */
  private async deleteLost({ areaId, service, space, talks, signal }: Place, round: Round): Promise<void> {
    const { store } = this.options
    let isAll = true
    for (let after: string | null = null; ; ) {
      const { ids, next }: Awaited<ReturnType<TalkService['list']>> = await talks.list(space, after, signal)
      const ours = ids.flatMap((id) => (readTalkId(id) ? [{ id, ...readTalkId(id)! }] : []))
      const { lost, isLater } = await store.inArea(areaId, (tx) => lostTalksOutside(tx, service, ours), 'talks.lost')
      await forEachOf(lost, (at) => talks.delete(space, ours[at]!.id, signal))
      round.deleted += lost.length
      if (isLater || lost.length > 0) isAll = false
      if (next === null || signal.aborted) break
      after = next
    }
    // it is asked once more in the next round, until it shows none
    if (isAll && !signal.aborted) await store.inArea(areaId, (tx) => noteNoLostTalks(tx, service), 'talks.none_lost')
  }

  /** False: nothing is due. */
  private async carryOne(place: Place, round: Round): Promise<boolean> {
    const one = await this.take(place, 'waits')
    if (!one) return false
    if (round.isOver) {
      await this.note(place, one, { isNotBegun: one.begunAt === null })
      return false
    }
    round.isNews = true
    try {
      await this.carry(place, one)
    } catch (error) {
      round.isOver = true
      // it is for whoever comes next, at once. What has never begun and was refused is nowhere else
      await this.note(place, one, { isNotBegun: one.begunAt === null && error instanceof ServiceProblem && error.code !== 'away' }).catch(() => {})
      throw error
    }
    return true
  }

  private async carry(place: Place, one: TalkOutsideRow): Promise<void> {
    const { areaId, service, kind, space, talks, signal } = place
    const { store, clock, keys } = this.options
    const found = await store.inArea(areaId, async (tx) => {
      const talk = await getTalkToCarry(tx, one.conversation, { said: one.saidThere, answers: one.answersThere })
      return talk && { talk, key: await readCaseKey(keys, tx, { areaId, caseId: talk.caseId }) }
    }, 'talks.read')
    // it is being deleted, or nobody can read it any more: then there is nothing to bring
    if (!found?.key) return void (await this.note(place, one, { isThere: true, ...(one.begunAt === null && { isNotBegun: true }) }))
    const { talk, key } = found
    const of = { textsOf: [talk.caseId] }
    if (((await this.options.whyNotTo?.(areaId, of, kind)) ?? null) !== null) {
      // its class went up when it stood there already: the copy goes, and nothing takes its place
      return void (one.begunAt === null ? await this.note(place, one, { isThere: true, isNotBegun: true }) : await this.renew(place, one, false))
    }
    const id = talkId(one.conversation, one.part)
    const later = (): Promise<boolean> => this.note(place, one, { after: this.again(one.tries), isInVain: true })
    const known = { said: new Set(one.saidThere), answers: new Set(one.answersThere) }
    const isEmpty = known.said.size + known.answers.size === 0

    const all = (await withTextsOf(of, () => this.messagesOf(areaId, kind, talk, key, id))).filter(({ of, turn }) => !known[of].has(turn))
    // nothing of it has an answer yet
    if (one.begunAt === null && all.length === 0) return void (await this.note(place, one, { isThere: true, isNotBegun: true }))
    if (isEmpty) {
      const isNew = await talks.begin(space, { id, person: one.personId, package: talk.package, agent: talk.agent, until: talk.until }, signal)
      one.begunAt ??= clock.now()
      await this.note(place, one, { keptUntil: talk.until, goesOn: true })
      if (!isNew) one.unsureAt ??= new Date(0)
    }
    if (one.unsureAt !== null) {
      const standing = await this.standing(place, id)
      if (standing === null) return void (isEmpty ? await later() : await this.renew(place, one, true))
      const twice = twiceIn(standing, talk)
      if (twice) return this.renew(place, one, false)
      const marks = marksIn(standing)
      for (const message of all) if (marks.has(markOf(message))) message.isThere = true
      // somebody has begun to send it, and the answer was lost: it can still come
      if (all.some(({ isThere }) => !isThere) && clock.now().getTime() - one.unsureAt.getTime() < APPEARS_WITHIN_MS) return void (await later())
    }

    const due = all.filter(({ isThere }) => !isThere)
    const sent = due.slice(0, MOST_AT_ONCE)
    if (sent.length > 0) {
      // one of before can still appear beside it
      if (one.unsureAt !== null && one.unsureAt.getTime() > 0) one.againAt = clock.now()
      one.unsureAt = clock.now()
      await this.note(place, one, { unsureAt: one.unsureAt, againAt: one.againAt, goesOn: true })
      for (const message of sent) {
        if (await this.add(place, id, message)) continue
        // somebody has deleted it there, or its time was over there. This database has all of it
        return void (isEmpty ? await later() : await this.renew(place, one, true))
      }
      const standing = await this.standing(place, id, Math.min(...sent.map(({ at }) => at.getTime())))
      const texts = new Map(standing?.map((message) => [markOf(message), message.text]))
      if (sent.some((message) => !texts.has(markOf(message)))) return void (await later())
      if (sent.some((message) => texts.get(markOf(message)) !== message.text)) throw new ServiceProblem('refused', 'It keeps another text of a message than it was given.')
      await this.hear(areaId, one.conversation, talk, key, standing!)
    }
    const isLonger = one.keptUntil !== null && talk.until.getTime() - one.keptUntil.getTime() > LONGER_MS
    if (isLonger && !(await talks.keepUntil(space, id, talk.until, signal))) return this.renew(place, one, true)
    for (const message of sent) message.isThere = true
    const nowThere = (of: Message['of']): number[] => {
      const lacking = new Set(all.flatMap((message) => (message.of === of && !message.isThere ? [message.turn] : [])))
      return [...new Set([...known[of], ...all.flatMap((message) => (message.of === of && !lacking.has(message.turn) ? [message.turn] : []))])].sort((a, b) => a - b)
    }
    const numbers = { saidThere: nowThere('said'), answersThere: nowThere('answers'), ...((isEmpty || isLonger) && { keptUntil: talk.until }) }
    const lookAt = one.againAt === null ? null : new Date(one.againAt.getTime() + LOOK_AFTER_MS)
    if (due.length === sent.length && lookAt !== null && lookAt > clock.now()) return void (await this.note(place, one, { ...numbers, after: lookAt }))
    await this.note(place, one, { ...numbers, unsureAt: null, againAt: null, isThere: due.length === sent.length })
  }

  /** Another part takes the place of this one. What others have added to it comes back first. */
  private async renew({ areaId, service }: Place, one: TalkOutsideRow, isGone: boolean): Promise<void> {
    await this.options.store.inArea(areaId, (tx) => renewTalkOutside(tx, service, one, this.me, { isGone }), 'talks.renew')
  }

  /** What the service does not have yet, as it goes there. */
  private async messagesOf(areaId: string, to: string, { turns, agent }: TalkToCarry, key: Uint8Array, id: string): Promise<Array<Message & { isThere: boolean }>> {
    const all: Array<Message & { isThere: boolean }> = []
    const texts = async (text: string): Promise<string> => (await this.options.forOutside(areaId, text, { to })) ?? KEPT_HERE
    const nameOfAgent = agent === USER ? `agent-${agent}` : agent
    for (const { number: turn, runId, said: closed, saidAt, answered, answeredAt } of turns) {
      const place = { areaId, runId }
      const [said, answer] = [await this.options.texts.openSaid(place, key, closed), answered && (await this.options.texts.openAnswer(place, key, answered))]
      const own = { turn, mark: runId, isThere: false }
      if (said) {
        // what others wrote in another copy of the conversation, which is gone there now
        for (const [index, { by, at, text, id: from }] of (said.before ?? []).entries()) if (from !== undefined && !from.startsWith(`${id}/`)) all.push({ ...own, of: 'said', mark: `${runId}.${index}`, author: by, text: await texts(text), at: new Date(at) })
        const words = leftOutFor(answer) ?? [...(said.text === '' ? [] : [await texts(said.text)]), ...(said.files?.length ? [filesHere(said.files.length)] : [])].join('\n\n')
        if (words !== '') all.push({ ...own, of: 'said', author: USER, text: words, at: saidAt })
      }
      const words = answer ? withoutSigns(answer.text).trim() : ''
      if (words !== '') all.push({ ...own, of: 'answers', author: nameOfAgent, text: await texts(words), at: new Date(Math.max(answeredAt!.getTime(), saidAt.getTime() + 1)) })
    }
    return all
  }

  /** False: the conversation is not there. */
  private async add({ space, talks, signal }: Place, id: string, message: Message): Promise<boolean> {
    try {
      return await talks.add(space, id, message, signal)
    } catch (error) {
      // this one text, and not the service
      if (!(error instanceof ServiceProblem) || error.code !== 'refused') throw error
      message.text = NOT_TAKEN
      return talks.add(space, id, message, signal)
    }
  }

  /** Its messages there. `since`: those from this time on, and perhaps more. Null: the conversation is not there. */
  private async standing({ space, talks, signal }: Pick<Place, 'space' | 'talks' | 'signal'>, id: string, since = -Infinity): Promise<StandingMessage[] | null> {
    const all: StandingMessage[] = []
    for (let after: string | null = null; ; ) {
      const page: Awaited<ReturnType<TalkService['messages']>> = await talks.messages(space, id, after, signal)
      if (page === null) return null
      all.push(...page.messages)
      if (page.next === null || (page.messages.at(-1)?.at.getTime() ?? Infinity) < since) return all
      after = page.next
    }
  }

  /** False: nothing is due. */
  private async deleteOne(place: Place, round: Round): Promise<boolean> {
    const { areaId, service, space, talks, signal } = place
    const { store, clock, keys } = this.options
    const one = await this.take(place, 'goes')
    if (!one) return false
    if (round.isOver) {
      await this.note(place, one, {})
      return false
    }
    round.isNews = true
    try {
      const id = talkId(one.conversation, one.part)
      // the conversation goes on here, so what others have said there comes back before it goes
      const lives = await store.inArea(areaId, async (tx) => {
        const talk = await getTalkToCarry(tx, one.conversation, { said: [], answers: [] })
        return talk && { talk, key: await readCaseKey(keys, tx, { areaId, caseId: talk.caseId }) }
      }, 'talks.read')
      if (lives?.key) {
        const standing = await this.standing(place, id)
        if (standing) await this.hear(areaId, one.conversation, lives.talk, lives.key, standing)
      }
      await talks.delete(space, id, signal)
      const isLate = one.unsureAt !== null && clock.now().getTime() - one.unsureAt.getTime() < APPEARS_WITHIN_MS
      if (await talks.isThere(space, id, signal)) await this.note(place, one, { after: this.again(one.tries), isInVain: true })
      // what it was given a moment ago and has not shown can still appear there
      else if (isLate) await this.note(place, one, { after: new Date(one.unsureAt!.getTime() + APPEARS_WITHIN_MS) })
      else if (await store.inArea(areaId, (tx) => dropTalkOutside(tx, service, one, this.me), 'talks.deleted')) round.deleted++
    } catch (error) {
      round.isOver = true
      await this.note(place, one, {}).catch(() => {})
      throw error
    }
    return true
  }

  // --- What others have said there ---------------------------------------------------------------------------------------------------------

  /** Looks what others have added to this conversation, if nobody has for so long. False: nothing of it is there. The caller sets how long that may take. */
  async look(areaId: string, conversation: string, open: OpenService & { talks: TalkService }, { olderThanMs, signal }: { olderThanMs: number; signal: AbortSignal }): Promise<boolean> {
    const { store, clock, keys } = this.options
    const found = await store.inArea(areaId, async (tx) => {
      const stands = await findTalkOutside(tx, conversation)
      const talk = stands && stands.service === open.row.id ? await getTalkToCarry(tx, conversation, { said: [], answers: [] }) : null
      return talk && { stands: stands!, talk, key: await readCaseKey(keys, tx, { areaId, caseId: talk.caseId }), names: await listHeardNames(tx, conversation) }
    }, 'talks.look')
    if (!found?.key) return false
    const { stands, talk, key, names } = found
    if (stands.lookedAt !== null && clock.now().getTime() - stands.lookedAt.getTime() < olderThanMs) return true
    const id = talkId(conversation, stands.part)
    const own = new Set(talk.runIds)
    const standing: StandingMessage[] = []
    // the newest first: a page on which nothing is new ends it
    for (let after: string | null = null; ; ) {
      const page: Awaited<ReturnType<TalkService['messages']>> = await open.talks.messages(open.row.space, id, after, signal)
      if (page === null) return false
      standing.push(...page.messages)
      if (page.next === null || !page.messages.some((message) => isOfOthers(message, own) && !names.has(message.id))) break
      after = page.next
    }
    await this.hear(areaId, conversation, talk, key, standing)
    await store.inArea(areaId, (tx) => noteTalkLookedAt(tx, stands, clock.now()), 'talks.looked')
    return true
  }

  private async hear(areaId: string, conversation: string, { first, firstRunId, runIds }: TalkToCarry, key: Uint8Array, standing: readonly StandingMessage[]): Promise<void> {
    const { store, texts } = this.options
    const own = new Set(runIds)
    // where the oldest messages are deleted, what others said among them does not come back
    const since = first && first.number > 1 ? first.at.getTime() : -Infinity
    const others = standing.filter((message) => isOfOthers(message, own) && first !== null && message.at.getTime() >= since)
    if (others.length === 0) return
    const known = await store.inArea(areaId, (tx) => listHeardNames(tx, conversation), 'talks.known')
    const rows: HeardRow[] = []
    for (const { id, author, text, at } of others) {
      if (!known.has(id)) rows.push({ id, at, body: await texts.closeHeard({ areaId, runId: firstRunId }, key, { by: startOf(author, LONGEST_NAME), at: at.toISOString(), text: text.length > LONGEST_HEARD ? `${startOf(text, LONGEST_HEARD)} […]` : text }) })
    }
    if (rows.length > 0) await store.inArea(areaId, (tx) => addHeard(tx, conversation, rows), 'talks.hear')
  }

  private take({ areaId, service }: Place, what: 'waits' | 'goes'): Promise<TalkOutsideRow | null> {
    const now = this.options.clock.now()
    return this.options.store.inArea(areaId, (tx) => takeTalkOutside(tx, service, what, { holder: this.me, now, until: new Date(now.getTime() + HELD_MS) }), 'talks.take')
  }
  private note({ areaId, service }: Place, one: TalkOutsideRow, carried: TalkCarried): Promise<boolean> {
    return this.options.store.inArea(areaId, (tx) => noteTalkOutside(tx, service, one, this.me, carried), 'talks.note')
  }
  private again = (tries: number): Date => new Date(this.options.clock.now().getTime() + AGAIN_MS[Math.min(tries, AGAIN_MS.length - 1)]!)
}

/** Where the copy of a conversation stands, for a program that goes on with it there. */
export interface OutsidePlace {
  /** What the company calls it, such as "Vertex AI Sessions". */
  service: string
  address: string
  /** The name of the person of the conversation there. It says nothing about them. */
  person: string
}
/** What a conversation has to know about its copy (`Conversations`). */
export interface TalksElsewhere {
  /** Brings back what others have added there, within the time that a step waits for the service. When it does not answer, the conversation goes on without. */
  look(areaId: string, conversation: string, olderThanMs?: number): Promise<void>
  /** What the service is called that has the conversations of the area too. Null: none has them. */
  serviceOf(areaId: string): Promise<string | null>
  /** Null: nothing of it is anywhere else. */
  whereIs(areaId: string, conversation: string): Promise<OutsidePlace | null>
}
export function talksElsewhere(services: Pick<MemoryServices, 'withTalks' | 'ask'>, talks: OutsideTalks, store: Store): TalksElsewhere {
  return {
    serviceOf: async (areaId) => (await services.withTalks(areaId))?.kind.talks?.title ?? null,
    async look(areaId, conversation, olderThanMs = 0) {
      const open = await services.withTalks(areaId)
      if (open) await services.ask(areaId, (signal) => talks.look(areaId, conversation, open, { olderThanMs, signal }))
    },
    async whereIs(areaId, conversation) {
      const open = await services.withTalks(areaId)
      const stands = open && (await store.inArea(areaId, (tx) => findTalkOutside(tx, conversation), 'talks.where'))
      return stands && stands.service === open.row.id ? { service: open.kind.talks!.title, ...open.talks.whereIs(open.row.space, talkId(conversation, stands.part), stands.personId) } : null
    },
  }
}

interface Place {
  areaId: string
  /** The id of the row of the service. */
  service: string
  kind: string
  space: string
  talks: TalkService
  signal: AbortSignal
}

/** The messages of this Runtime are marked with the run that answers them. */
const isOfOthers = ({ mark }: Pick<StandingMessage, 'mark'>, own: ReadonlySet<string>): boolean => !own.has(mark.split('.')[0]!)
const markOf = ({ mark, author }: Pick<StandingMessage, 'mark' | 'author'>): string => `${mark} ${author === USER ? USER : 'agent'}`
const marksIn = (standing: readonly StandingMessage[]): Set<string> => new Set(standing.map(markOf))
/** One of ours is there two times: its answer was lost, and it came later than anybody waited. */
function twiceIn(standing: readonly StandingMessage[], { runIds }: Pick<TalkToCarry, 'runIds'>): boolean {
  const own = new Set(runIds)
  const ours = standing.filter((message) => !isOfOthers(message, own)).map(markOf)
  return new Set(ours).size < ours.length
}
