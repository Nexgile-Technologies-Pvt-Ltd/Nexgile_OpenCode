/**
 * What a person without an account can do with an opened agent (#2177, docs/agents/public-agents.md), whichever way they come: write, read the
 * answer, stop it, show who they are, reach a person, and have everything deleted. Nothing else of the area can be reached from here.
 *
 * A visitor is known by a secret that their browser has made and that stands here only as a digest. Every message goes the way of the messages of
 * employees (`../conversations`), in the name of one person for all visitors of the agent, so rules, limits, stops, the budget and the record are
 * the same. What is added stands around it: how much one visitor, one network and all together may write in a day.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { type Agent, type AgentPackage, durationMs } from '@nexgile/agent-spec/schema'
import { isForVisitors, languageFor, languagesOfPublic, type PublicLanguage, type VisitorsAgent } from '@nexgile/agent-spec/public-agents'
import { withoutSigns } from '../agent-step/index.ts'
import type { Conversations, LiveTalks, TalkFrame } from '../conversations/index.ts'
import type { AnswerState, MessageView, TalkRefusal, TalkRequest } from '../conversations/types.ts'
import type { Clock } from '../contracts/index.ts'
import { isForTests } from '../for-tests/index.ts'
import { keyedDigests } from '../ledger/keyed-digest.ts'
import { VISITORS_ROLE } from '../people/testers.ts'
import type { RuntimeKeys } from '../record/index.ts'
import {
  addPublicTalk, addPublicVisitor, type AreaTx, countPublic, countPublicFor, countPublicName, deletePublicVisitor, findPublicVisitor, getArea, getPublicAgent, isPublicTalkOf, listChatAgents, listOpenStops, listPublicTalks, notePublicQuestion,
  type PublicAgentRow, type PublicCount, type PublicDoor, readPublicCount, readPublicUsd, seePublicVisitor, type Store, type VisitorRow,
} from '../store/index.ts'
import type { Starts } from '../triggers/index.ts'
import { isStopOf, talkWith } from '../stops/for-new.ts'
import { dayWindow } from './desk.ts'
import { CROWD, DAY, MOST_CONTACT, MOST_HANDED_OVER, MOST_IN_A_MINUTE, MOST_LETTERS, MOST_SITES_NOTED, RIDDLES } from './limits.ts'
import { digestOfNetwork, networkOf, plainDigest } from './network.ts'
import type { ProofAsked, SentAgain, Typed, VisitorProofs } from './proofs.ts'
import { makeRiddle, type Riddle, solvedRiddle } from './riddle.ts'
import { isOrigin, isSiteOf } from './sites.ts'

export interface VisitDeps {
  store: Store
  clock: Pick<Clock, 'now'>
  keys: RuntimeKeys
  releases: { load(areaId: string, digest: string): Promise<AgentPackage | null> }
  proofs: VisitorProofs
  talks: Pick<Conversations, 'begin' | 'send' | 'again' | 'stop' | 'messages' | 'remove'>
  live: Pick<LiveTalks, 'follow'>
  starts: Pick<Starts, 'start'>
  /** So many of one key go on in a minute of this program. Null: this one may. */
  limit: { take(key: string, most: number): { seconds: number } | null }
  /** Asked before each message, with what the administrator says at this moment: another program may have heard of a change first. */
  holds?(areaId: string, row: PublicAgentRow): void
}

/** Which agent somebody has in front of them, and from where. */
export interface Visit {
  areaId: string
  /** In the address. */
  name: string
  door: PublicDoor
  /** The website around the window, as the browser says it. */
  site: string | null
  /** The address of the network. It is written down nowhere, only a digest that is another one each day. */
  address: string
  /** What the browser has made for itself. Null: this visitor has not written anything yet. */
  secret: string | null
  /** In the order in which the visitor wants them. */
  languages: readonly string[]
}

/** `used_up`: the budget of the day is, so no talk begins until tomorrow. `stopped`: somebody of the company has stopped the agent. */
export type FaceState = 'open' | 'used_up' | 'stopped'
/** What the window and the page show before anybody has written a word. */
export interface PublicFace {
  state: FaceState
  name: string
  greeting: string
  /** What becomes of the data. */
  data: string
  questions: string[]
  /** What the package says when the budget of the day is used up. Null: nothing. */
  closed: string | null
  otherWay: string | null
  language: PublicLanguage
  languages: PublicLanguage[]
  look: { color: string | null; sign: string | null }
  privacy: string | null
  canHandOver: boolean
  /** Whether the person who is asked then gets what was said before. */
  takesTalk: boolean
  /** So many days what is said is kept after the last message. */
  keepDays: number
  mostLetters: number
  /** The area is there for tests, and a visitor reads that before their first word. */
  isForTests?: true
}

/** What the line of script on a website says before anybody has opened the window. */
export interface PublicWindow {
  sites: string[]
  byLink: boolean
  color: string | null
  sign: string | null
  texts: Partial<Record<PublicLanguage, { name: string; otherWay: string | null }>>
}

/**
 * Why a message does not go on. `limit`: this visitor, this network or all together have written as much as there is for a day. `later`: others are
 * just being answered, so the same can go in a moment. `over`: this talk has ended or has as many messages as it can have.
 */
export type VisitRefusal = 'gone' | 'stopped' | 'used_up' | 'too_fast' | 'limit' | 'later' | 'over' | 'empty' | 'too_long' | 'content' | 'away' | 'wrong'
export interface NotTaken {
  kind: 'refused'
  reason: VisitRefusal
  seconds?: number
  /** What the company says itself to whoever wrote this, such as where help is. */
  say?: string
  /** Of `wrong`. */
  field?: 'contact' | 'message' | 'secret' | 'key'
}
/** Before a talk begins, the browser has to count for a moment. */
export interface MustSolve {
  kind: 'riddle'
  riddle: Riddle
}
export type Taken = { kind: 'taken'; conversation: string; turn: number; isNew: boolean }

export interface VisitorMessage {
  turn: number
  at: Date
  said: string
  /** Without the signs of sources. */
  answer: string
  /** When the answer was there or ended without one, and else when the message came. */
  changedAt: Date
  /** `held`: somebody has stopped the agent, and the answer goes on when they let it. */
  state: AnswerState
  canTryAgain: boolean
}
export interface VisitorTalk {
  conversation: string
  messages: VisitorMessage[]
  hasEarlier: boolean
  proofs: ProofAsked[]
  /** The number of the last event that these messages know of. */
  events: number
}

/** What a visitor hears of an answer on its way: its text and how it stands, and not what the agent uses for it. */
export type VisitorFrame = Extract<TalkFrame, { type: 'turn.began' | 'text' | 'turn.ended' | 'again' }> | { type: 'turn.failed'; number: number; turn: number; canTryAgain: boolean } | { type: 'state'; turn: number; state: AnswerState }

interface Opened {
  row: PublicAgentRow
  pkg: AgentPackage
  agent: VisitorsAgent
  state: FaceState
  day: string
  isForTests: boolean
}

/** Takes back what a message has written: a limit was reached in between. */
class NotLet extends Error {
  constructor(readonly answer: NotTaken | MustSolve | 'riddle') {
    super('A visitor may not write this message')
  }
}

/** The browser makes 32 random bytes. */
const SECRET = /^[A-Za-z0-9_-]{43}$/
const KEY = /^[A-Za-z0-9_-]{8,100}$/
const refused = (reason: VisitRefusal, more: Omit<NotTaken, 'kind' | 'reason'> = {}): NotTaken => ({ kind: 'refused', reason, ...more })

const REASONS: Partial<Record<TalkRefusal, VisitRefusal>> = {
  no_such_agent: 'gone', no_such_conversation: 'over', ended: 'over', too_many_messages: 'over', empty: 'empty', too_long: 'too_long', content_refused: 'content', busy: 'later', not_failed: 'over',
}
const WHO = { en: ['Visitor', 'Agent'], de: ['Besucher', 'Agent'] } as const
/** For a workflow that wants the field: somebody can ask for a person before they have said a word. */
const NOTHING_SAID = { en: 'Nothing.', de: 'Nichts.' } as const

export class PublicVisits {
  private readonly digests: ReturnType<typeof keyedDigests>
  /** How many have come in this minute to this program. */
  private crowd = { minute: 0, count: 0 }

  constructor(private readonly deps: VisitDeps) {
    this.digests = keyedDigests(deps.keys, 'visitors: who they are')
  }

  // --- Before the first word ----------------------------------------------------------------------------------------------------------------

  /** Null: there is no such agent, or it is not open for whoever comes this way. */
  async face(visit: Pick<Visit, 'areaId' | 'name' | 'door' | 'site' | 'languages'>): Promise<{ face: PublicFace; sites: string[]; byLink: boolean; version: string } | null> {
    const opened = await this.opened(visit)
    if (!opened) return null
    const { row, pkg, agent, state } = opened
    const open = agent.chat.public
    const language = languageFor(open, visit.languages)
    const words = open.texts[language]!
    return {
      sites: row.byWindow ? row.sites : [], byLink: row.byLink, version: pkg.manifest.version,
      face: {
        state, name: words.name, greeting: words.greeting, data: words.data, questions: words.questions ?? [], closed: words.closed ?? null, otherWay: words.other_way ?? null, language, languages: languagesOfPublic(open),
        look: { color: open.look?.color ?? null, sign: open.look?.sign ?? null }, privacy: open.privacy ?? null, canHandOver: open.hand_over !== undefined, takesTalk: open.hand_over?.talk !== undefined, keepDays: Math.min(row.keepDays, daysOf(agent)), mostLetters: MOST_LETTERS,
        ...(opened.isForTests && { isForTests: true as const }),
      },
    }
  }

  /** What the script for a website needs, for whoever may see it. Null: no website may show this agent. */
  async window(areaId: string, name: string): Promise<PublicWindow | null> {
    const there = await this.there(areaId, name)
    if (!there?.row.byWindow) return null
    const { texts, look } = there.agent.chat.public
    return {
      sites: there.row.sites, byLink: there.row.byLink, color: look?.color ?? null, sign: look?.sign ?? null,
      texts: Object.fromEntries(languagesOfPublic({ texts }).map((language) => [language, { name: texts[language]!.name, otherWay: texts[language]!.other_way ?? null }])),
    }
  }

  /** A website that nobody has named wants the window. */
  async noteSite(areaId: string, name: string, site: string): Promise<void> {
    if (!isOrigin(site)) return
    await this.deps.store.inArea(areaId, async (tx) => {
      const row = await getPublicAgent(tx, { name })
      if (row?.state !== 'open' || isSiteOf(row.sites, site)) return
      await countPublicName(tx, { publicId: row.id, day: (await dayWindow(tx, this.deps.clock.now())).day, what: 'site' }, startOf(site, 200), MOST_SITES_NOTED)
    }, 'public.site')
  }

  /** Who comes, by their numbers. Null: nobody who has written anything. */
  async who(visit: Visit): Promise<{ visitor: string; agent: string } | null> {
    const come = await this.comes(visit)
    return come?.visitor ? { visitor: come.visitor.id, agent: come.opened.row.id } : null
  }

  // --- The talk -----------------------------------------------------------------------------------------------------------------------------

  /** The talk with which a visitor goes on when they come back. Null: they have none. `handedOver`: today they gave a message to a person, so that nobody sends it again. */
  async last(visit: Visit): Promise<{ conversation: string | null; handedOver: boolean } | null> {
    const come = await this.comes(visit)
    if (!come) return null
    const { visitor, who, opened: { row, day } } = come
    if (!visitor) return { conversation: null, handedOver: false }
    return await this.deps.store.inArea(visit.areaId, async (tx) => {
      const [newest] = await listPublicTalks(tx, visitor.id, 1)
      return { conversation: newest?.isOpen ? newest.conversation : null, handedOver: (await readPublicCount(tx, { publicId: row.id, day, what: 'handed_over', who: `visitor ${who}` })) > 0 }
    }, 'public.last')
  }

  /**
   * The talk of a program that has nothing but its secret (A2A): over that door each visitor has one, so that every number of a message says what it
   * means. Conversation null: they have only left a message for a person until now. Null: this agent has given nobody such a secret.
   */
  async context(visit: Visit): Promise<{ conversation: string | null; isOpen: boolean } | 'gone' | null> {
    const come = await this.comes(visit)
    if (!come) return 'gone'
    const { visitor } = come
    if (visitor?.door !== 'a2a') return null
    const [newest] = await this.deps.store.inArea(visit.areaId, (tx) => listPublicTalks(tx, visitor.id, 1), 'public.context')
    return newest ? { conversation: newest.conversation, isOpen: newest.isOpen } : { conversation: null, isOpen: true }
  }

  /** One message, and with the first one a talk begins. `riddle`: solved, when one was asked for. */
  async say(visit: Visit, { text, key, conversation, riddle }: { text: string; key: string; conversation: string | null; riddle?: { text: string; answer: string } }): Promise<Taken | MustSolve | NotTaken> {
    const { talks } = this.deps
    const come = await this.comes(visit)
    if (!come) return refused('gone')
    if (visit.secret === null || !SECRET.test(visit.secret)) return refused('wrong', { field: 'secret' })
    if (!KEY.test(key)) return refused('wrong', { field: 'key' })
    if (text.trim() === '') return refused('empty')
    if ([...text].length > MOST_LETTERS) return refused('too_long')
    const { opened, visitor, who, network } = come
    const { row, day } = opened
    const keyed = this.digestOf('key', who, key)
    const isAgain = visitor?.lastKey === keyed
    const language = languageFor(opened.agent.chat.public, visit.languages)
    if (!isAgain) {
      const not = await this.mayWrite(visit.areaId, come, 'messages')
      if (not) return not
    }
    if (conversation !== null && !(visitor && (await this.isTheirs(visit.areaId, visitor, conversation)))) return refused('over')
    const solved = visitor ? null : await this.mayBegin(visit.areaId, come, riddle)
    if (typeof solved === 'object' && solved !== null) return solved
    const about = { publicId: row.id, day }
    const count = async (tx: AreaTx, one: { who: string; most: number | null }): Promise<void> => {
      if ((await countPublic(tx, { ...about, what: 'messages', ...one })) === null) throw new NotLet(refused('limit'))
    }
    let isNew = false
    const alsoWrite: NonNullable<TalkRequest['alsoWrite']> = async (tx, taken) => {
      const at = this.deps.clock.now()
      await this.assertOpen(tx, row)
      const entered = visitor ? null : await this.enter(tx, visit, come, { riddle: solved, language, at })
      const visitorId = visitor?.id ?? entered!.id
      isNew = entered?.isNew ?? false
      await count(tx, { who: `visitor ${who}`, most: row.perVisitor })
      await count(tx, { who: `network ${network}`, most: row.perNetwork })
      // from here on another message of the same visitor waits for the end of this one
      await seePublicVisitor(tx, visitorId, { language, key: keyed, at })
      if (conversation === null && visit.door === 'a2a' && (await listPublicTalks(tx, visitorId, 1)).length > 0) throw new NotLet(refused('later', { seconds: 1 }))
      if (conversation === null) await addPublicTalk(tx, { conversation: taken.conversation, publicId: row.id, visitorId, at })
      if (taken.sign) await notePublicQuestion(tx, { conversation: taken.conversation, turn: taken.turn - 1, said: taken.sign === 'asked_again' ? 'asked_again' : 'wants_person', at })
    }
    // everybody who writes at this moment counts in these two rows
    const atLast = async (tx: AreaTx): Promise<void> => {
      await count(tx, { who: '', most: row.forAll })
      if (isNew) await countPublic(tx, { ...about, what: 'visitors' })
    }
    const request = { areaId: visit.areaId, person: { id: row.personId, roles: [VISITORS_ROLE] }, text, key: `${who}:${key}`, isVisitor: true as const, keepAtMostMs: row.keepDays * DAY, alsoWrite, atLast }
    try {
      const said = conversation === null ? await talks.begin({ ...request, package: row.package, agent: row.agent }) : await talks.send({ ...request, conversation })
      if (said.kind === 'taken') return { kind: 'taken', conversation: said.conversation, turn: said.turn, isNew: said.isNew }
      return await this.notTaken(visit.areaId, come, said.reason, { say: said.say, isHeld: said.stop?.isHeld })
    } catch (error) {
      if (!(error instanceof NotLet)) throw error
      if (error.answer === 'riddle') return this.riddleFor(visit.areaId, come, 0)
      if (error.answer.kind === 'refused' && error.answer.reason === 'limit') await this.note(visit.areaId, come, 'limit')
      return error.answer
    }
  }

  async messages(visit: Visit, conversation: string, { before }: { before?: number } = {}): Promise<VisitorTalk | null> {
    const come = await this.comes(visit)
    if (!come?.visitor || !(await this.isTheirs(visit.areaId, come.visitor, conversation))) return null
    const { row, agent } = come.opened
    const view = await this.deps.talks.messages(visit.areaId, row.personId, conversation, before === undefined ? {} : { before })
    if (!view) return null
    const { visitor } = come
    const proofs = await this.deps.store.inArea(visit.areaId, (tx) => this.deps.proofs.asked(tx, { visitorId: visitor.id, conversation, open: agent.chat.public, language: languageFor(agent.chat.public, visit.languages) }), 'public.proofs')
    return { conversation, messages: pairsOf(view.messages), hasEarlier: view.hasEarlier, proofs, events: view.events }
  }

  /** Follows the answers of a talk. Null: it is not theirs. */
  async follow(visit: Visit, conversation: string, after: number | undefined, window: { send(frames: readonly VisitorFrame[]): void; end(why: 'gone' | 'closing'): void }): Promise<{ close(): void } | null> {
    const come = await this.comes(visit)
    if (!come?.visitor || !(await this.isTheirs(visit.areaId, come.visitor, conversation))) return null
    return this.deps.live.follow({ areaId: visit.areaId, personId: come.opened.row.personId, conversation, ...(after !== undefined && { after }) }, {
      send: (frames) => {
        const mine = frames.flatMap(frameOf)
        if (mine.length > 0) window.send(mine)
      },
      end: (why) => window.end(why),
    })
  }

  /** `turn`: only the answer to this message. */
  async stop(visit: Visit, conversation: string, turn?: number): Promise<boolean> {
    const come = await this.comes(visit)
    if (!come?.visitor || !(await this.isTheirs(visit.areaId, come.visitor, conversation))) return false
    const stopped = await this.deps.talks.stop(visit.areaId, come.opened.row.personId, conversation, turn)
    return stopped !== null && (turn === undefined || stopped.length > 0)
  }

  /** Lets the last message be answered once more, when its answer has failed. */
  async again(visit: Visit, conversation: string): Promise<Taken | NotTaken> {
    const come = await this.comes(visit)
    if (!come) return refused('gone')
    if (!come.visitor || !(await this.isTheirs(visit.areaId, come.visitor, conversation))) return refused('over')
    const not = await this.mayWrite(visit.areaId, come, 'messages')
    if (not) return not
    const said = await this.deps.talks.again(visit.areaId, { id: come.opened.row.personId, roles: [VISITORS_ROLE] }, conversation)
    return said.kind === 'taken' ? { kind: 'taken', conversation, turn: said.turn, isNew: said.isNew } : this.notTaken(visit.areaId, come, said.reason, { isHeld: said.stop?.isHeld })
  }

  // --- Who the visitor is -------------------------------------------------------------------------------------------------------------------

  async prove(visit: Visit, proofId: string, typed: string): Promise<Typed> {
    const come = await this.comes(visit)
    if (!come?.visitor) return { kind: 'unknown' }
    return this.deps.proofs.type(visit.areaId, { visitorId: come.visitor.id, publicId: come.opened.row.id, proofId, typed: startOf(typed, 200), network: come.network })
  }

  async codeAgain(visit: Visit, proofId: string): Promise<SentAgain> {
    const come = await this.comes(visit)
    return come?.visitor ? this.deps.proofs.again(visit.areaId, { visitorId: come.visitor.id, proofId }) : { kind: 'unknown' }
  }

  // --- A person of the company ---------------------------------------------------------------------------------------------------------------

  /** Begins a case with what the visitor writes and how they can be reached. It works also when the budget of the day is used up, as long as no agent works in the case. */
  async handOver(visit: Visit, { contact, message, key, conversation, riddle }: { contact: string; message: string; key: string; conversation: string | null; riddle?: { text: string; answer: string } }): Promise<{ kind: 'handed_over'; say?: string } | MustSolve | NotTaken> {
    const come = await this.comes(visit)
    const to = come?.opened.agent.chat.public.hand_over
    if (!come || !to) return refused('gone')
    if (visit.secret === null || !SECRET.test(visit.secret)) return refused('wrong', { field: 'secret' })
    if (!KEY.test(key)) return refused('wrong', { field: 'key' })
    if (contact.trim() === '' || [...contact].length > MOST_CONTACT) return refused('wrong', { field: 'contact' })
    if (message.trim() === '') return refused('wrong', { field: 'message' })
    if ([...message].length > MOST_LETTERS) return refused('too_long')
    const { opened, visitor, who, network } = come
    const { row, day, pkg, agent } = opened
    if (opened.state === 'stopped') return refused('stopped')
    if (conversation !== null && !(visitor && (await this.isTheirs(visit.areaId, visitor, conversation)))) return refused('over')
    const solved = visitor ? null : await this.mayBegin(visit.areaId, come, riddle)
    if (typeof solved === 'object' && solved !== null) return solved
    const language = languageFor(agent.chat.public, visit.languages)
    const so = to.talk !== undefined && conversation !== null ? await this.talkSoFar(visit.areaId, row, conversation, language, lettersOf(pkg, to.workflow, to.talk)) : ''
    const talk = so === '' && to.talk !== undefined && pkg.workflows[to.workflow]?.input.required?.includes(to.talk) ? NOTHING_SAID[language] : so
    try {
      const started = await this.deps.starts.start({
        areaId: visit.areaId, workflow: to.workflow, package: row.package, by: { kind: 'person', id: row.personId }, idempotencyKey: `${who}:${key}`, asksForPerson: true,
        input: { [to.contact]: contact.trim(), [to.message]: message.trim(), ...(to.talk !== undefined && talk !== '' && { [to.talk]: talk }) },
        alsoWrite: async (tx) => {
          const at = this.deps.clock.now()
          await this.assertOpen(tx, row)
          if (!visitor) await this.enter(tx, visit, come, { riddle: solved, language, at })
          const about = { publicId: row.id, day, what: 'handed_over' as const }
          for (const one of [{ who: `visitor ${who}`, most: MOST_HANDED_OVER.visitor }, { who: `network ${network}`, most: MOST_HANDED_OVER.network }, { who: '' }]) if ((await countPublic(tx, { ...about, ...one })) === null) throw new NotLet(refused('limit'))
        },
      })
      if (started.kind === 'started') return { kind: 'handed_over', ...(started.say !== undefined && { say: started.say }) }
      if (started.reason === 'content_refused') return refused('content', started.say === undefined ? {} : { say: started.say })
      if (started.reason === 'input_wrong') return refused('wrong', { field: started.fields?.some(({ field }) => field === to.contact) ? 'contact' : 'message' })
      return refused(started.reason === 'busy' || (started.reason === 'budget_over' && started.stop?.isHeld) ? 'later' : 'away')
    } catch (error) {
      if (!(error instanceof NotLet)) throw error
      if (error.answer === 'riddle') return this.riddleFor(visit.areaId, come, 0)
      if (error.answer.kind === 'refused' && error.answer.reason === 'limit') await this.note(visit.areaId, come, 'limit')
      return error.answer
    }
  }

  // --- The end ------------------------------------------------------------------------------------------------------------------------------

  /** Everything that this visitor has said and proven is deleted. `kept`: so many talks have to stay for a legal case, and nobody is named in them any more. */
  async forget(visit: Visit): Promise<{ kept: number } | null> {
    const come = await this.comes(visit)
    if (!come?.visitor) return null
    const { visitor, opened: { row } } = come
    let kept = 0
    // a page of them at a time: each one that is deleted leaves the list
    for (;;) {
      const talks = await this.deps.store.inArea(visit.areaId, (tx) => listPublicTalks(tx, visitor.id, 100), 'public.talks')
      const before = kept
      kept = 0
      for (const { conversation } of talks) if (typeof (await this.deps.talks.remove(visit.areaId, row.personId, conversation)) === 'object') kept++
      if (talks.length < 100 || kept === talks.length || kept === before) break
    }
    await this.deps.store.inArea(visit.areaId, (tx) => deletePublicVisitor(tx, visitor.id), 'public.forget')
    return { kept }
  }

  // --- Inside -------------------------------------------------------------------------------------------------------------------------------

  private digestOf(...parts: string[]): string {
    return this.digests(plainDigest(...parts))[0].digest
  }

  /** The agent as it is now. Null: nobody can talk with it, or not over this door. */
  private async opened({ areaId, name, door, site }: Pick<Visit, 'areaId' | 'name' | 'door' | 'site'>): Promise<Opened | null> {
    const there = await this.there(areaId, name)
    if (!there) return null
    const { row } = there
    return (door === 'page' ? row.byLink : door === 'a2a' ? row.byA2a : row.byWindow && site !== null && isSiteOf(row.sites, site)) ? there : null
  }
  /** Whichever way somebody comes. */
  private async there(areaId: string, name: string): Promise<Opened | null> {
    const found = await this.deps.store.inArea(areaId, async (tx) => {
      const row = await getPublicAgent(tx, { name })
      if (row?.state !== 'open') return null
      const [active] = await listChatAgents(tx, { package: row.package, agent: row.agent })
      if (active?.releaseState !== 'installed') return null
      const { day } = await dayWindow(tx, this.deps.clock.now())
      const isStopped = (await listOpenStops(tx)).some((stop) => isStopOf(stop, talkWith(active)))
      const isUsedUp = Number(await readPublicUsd(tx, row.personId, day)) >= Number(row.dayUsd)
      return { row, isForTests: isForTests((await getArea(tx))!), digest: active.releaseDigest, day, state: isStopped ? ('stopped' as const) : isUsedUp ? ('used_up' as const) : ('open' as const) }
    }, 'public.opened')
    if (!found) return null
    const { row, digest, day, state, isForTests: isTest } = found
    const pkg = await this.deps.releases.load(areaId, digest)
    const agent: Agent | undefined = pkg && Object.hasOwn(pkg.agents, row.agent) ? pkg.agents[row.agent] : undefined
    this.deps.holds?.(areaId, row)
    return pkg && agent && isForVisitors(agent) ? { row, pkg, agent, day, state, isForTests: isTest } : null
  }

  private async comes(visit: Visit): Promise<Come | null> {
    const opened = await this.opened(visit)
    if (!opened) return null
    const { secret } = visit
    const isKnown = secret !== null && SECRET.test(secret)
    const digests = isKnown ? this.digests(plainDigest('secret', opened.row.id, secret)).map(({ digest }) => digest) : []
    const found = isKnown ? await this.deps.store.inArea(visit.areaId, async (tx) => {
      // also one who came before the key of the Runtime was changed
      for (const digest of digests) {
        const row = await findPublicVisitor(tx, opened.row.id, digest)
        if (row) return { row, digest }
      }
      return null
    }, 'public.visitor') : null
    return { opened, visitor: found?.row ?? null, secret: digests[0] ?? '', who: (found?.digest ?? digests[0] ?? '').slice(0, 32), network: digestOfNetwork(this.digests, { day: opened.day, network: networkOf(visit.address) }) }
  }

  /** Somebody can be closing it at this moment: then this waits, and nothing begins. Or they wait, and find it among what they end. */
  private async assertOpen(tx: AreaTx, { id }: PublicAgentRow): Promise<void> {
    if ((await getPublicAgent(tx, { id }, { isOpenFor: true }))?.state !== 'open') throw new NotLet(refused('gone'))
  }

  private isTheirs(areaId: string, visitor: VisitorRow, conversation: string): Promise<boolean> {
    return this.deps.store.inArea(areaId, (tx) => isPublicTalkOf(tx, visitor.id, conversation), 'public.is_theirs')
  }

  /** What is known before anything is looked at closely, so that whoever writes too much costs nothing more. */
  private async mayWrite(areaId: string, come: Come, what: 'messages'): Promise<NotTaken | null> {
    const { opened: { row, state, day }, who, network } = come
    if (state === 'stopped') return refused('stopped')
    if (state === 'used_up') return this.notTaken(areaId, come, 'budget_over', {})
    const fast = this.deps.limit.take(`${areaId} ${row.id} ${who}`, MOST_IN_A_MINUTE)
    if (fast) {
      await this.note(areaId, come, 'too_fast')
      return refused('too_fast', { seconds: fast.seconds })
    }
    const isFull = await this.deps.store.inArea(areaId, async (tx) => {
      const about = { publicId: row.id, day, what }
      return (await readPublicCount(tx, { ...about, who: `visitor ${who}` })) >= row.perVisitor || (await readPublicCount(tx, { ...about, who: `network ${network}` })) >= row.perNetwork || (row.forAll !== null && (await readPublicCount(tx, about)) >= row.forAll)
    }, 'public.may_write')
    if (!isFull) return null
    await this.note(areaId, come, 'limit')
    return refused('limit')
  }

  /** Whether somebody new may come in: the number of the riddle that they have solved, null when none is asked for, or what they have to do first. */
  private async mayBegin(areaId: string, come: Come, given: { text: string; answer: string } | undefined): Promise<string | null | MustSolve> {
    const { opened: { row, day }, network } = come
    const already = await this.deps.store.inArea(areaId, (tx) => readPublicCount(tx, { publicId: row.id, day, what: 'visitors', who: `network ${network}` }), 'public.may_begin')
    const now = this.deps.clock.now()
    const minute = Math.floor(now.getTime() / 60_000)
    this.crowd = this.crowd.minute === minute ? { minute, count: this.crowd.count + 1 } : { minute, count: 1 }
    const bits = Math.max(RIDDLES.findLast(({ from }) => already >= from)?.bits ?? 0, this.crowd.count > CROWD.inAMinute ? CROWD.bits : 0)
    if (bits === 0 && given === undefined) return null
    const solved = given && solvedRiddle(this.deps.keys, { ...given, whom: `${areaId} ${row.id} ${network}`, atLeast: bits, now })
    return solved ?? (bits === 0 ? null : this.riddleFor(areaId, come, bits))
  }

  private async riddleFor(areaId: string, come: Come, bits: number): Promise<MustSolve> {
    await this.note(areaId, come, 'riddle')
    return { kind: 'riddle', riddle: makeRiddle(this.deps.keys, { whom: `${areaId} ${come.opened.row.id} ${come.network}`, bits: Math.max(bits, RIDDLES[0].bits), now: this.deps.clock.now() }) }
  }

  /** Writes a new visitor down. They are not yet counted among all of them. */
  private async enter(tx: AreaTx, visit: Visit, { opened: { row, day }, secret, network }: Come, { riddle, language, at }: { riddle: string | null; language: string; at: Date }): Promise<{ id: string; isNew: boolean }> {
    const id = Bun.randomUUIDv7()
    if (!(await addPublicVisitor(tx, { id, publicId: row.id, secret, door: visit.door, site: visit.door === 'window' ? visit.site : null, language, riddle, at }))) {
      // two messages at once are one visitor
      const other = await findPublicVisitor(tx, row.id, secret)
      if (other) return { id: other.id, isNew: false }
      throw new NotLet('riddle')
    }
    await countPublic(tx, { publicId: row.id, day, what: 'visitors', who: `network ${network}` })
    return { id, isNew: true }
  }

  private async notTaken(areaId: string, come: Come, reason: TalkRefusal, { say, isHeld = false }: { say?: string | undefined; isHeld?: boolean | undefined }): Promise<NotTaken> {
    if (reason === 'budget_over') {
      if (isHeld) return refused('later', { seconds: 3 })
      await this.note(areaId, come, 'money')
      return refused('used_up')
    }
    if (reason === 'content_refused') await this.note(areaId, come, 'content')
    if (reason === 'other_message') return refused('wrong', { field: 'key' })
    return refused(REASONS[reason] ?? 'away', say === undefined ? {} : { say })
  }

  private async note(areaId: string, { opened: { row, day }, who }: Come, what: PublicCount): Promise<void> {
    await this.deps.store.inArea(areaId, (tx) => countPublicFor(tx, { publicId: row.id, day, what }, `visitor ${who}`), 'public.note')
  }

  private async talkSoFar(areaId: string, row: PublicAgentRow, conversation: string, language: PublicLanguage, most: number): Promise<string> {
    const view = await this.deps.talks.messages(areaId, row.personId, conversation, {})
    const [visitor, agent] = WHO[language]
    const lines = pairsOf(view?.messages ?? []).flatMap(({ said, answer }) => [`${visitor}: ${said}`, ...(answer === '' ? [] : [`${agent}: ${answer}`])])
    // the end is what the case is about
    let text = lines.join('\n\n')
    while ([...text].length > most && lines.length > 1) text = `…\n\n${(lines.shift(), lines).join('\n\n')}`
    return [...text].slice(-most).join('')
  }
}

interface Come {
  opened: Opened
  /** Null: they have not written anything yet. */
  visitor: VisitorRow | null
  /** Digest of what their browser has made. */
  secret: string
  /** Under which name the limits know them. */
  who: string
  network: string
}

const daysOf = ({ chat }: VisitorsAgent): number => Math.max(1, Math.ceil(durationMs(chat.keep)! / DAY))
function lettersOf(pkg: AgentPackage, workflow: string, field: string): number {
  const shape = pkg.workflows[workflow]?.input.properties[field]
  return shape?.type === 'string' && shape.maxLength !== undefined ? shape.maxLength : 20_000
}

const textIn = ({ parts }: Pick<MessageView, 'parts'>): string => parts.flatMap((part) => (part.kind === 'text' ? [part.text] : [])).join('\n')
function pairsOf(messages: readonly MessageView[]): VisitorMessage[] {
  const all = new Map<number, VisitorMessage>()
  for (const message of messages) {
    if (message.role === 'person') all.set(message.turn, { turn: message.turn, at: message.at, said: textIn(message), answer: '', state: 'works', canTryAgain: false, changedAt: message.at })
    else {
      const before = all.get(message.turn)
      if (before) all.set(message.turn, { ...before, answer: withoutSigns(textIn(message)), state: message.state, canTryAgain: message.canTryAgain, changedAt: message.at })
    }
  }
  return [...all.values()]
}

function frameOf(frame: TalkFrame): VisitorFrame[] {
  switch (frame.type) {
    case 'turn.began':
    case 'text':
    case 'turn.ended':
    case 'again':
      return [frame]
    case 'turn.failed':
      return [{ type: 'turn.failed', number: frame.number, turn: frame.turn, canTryAgain: frame.canTryAgain }]
    case 'state':
      return [{ type: 'state', turn: frame.turn, state: frame.state }]
    default:
      return []
  }
}
