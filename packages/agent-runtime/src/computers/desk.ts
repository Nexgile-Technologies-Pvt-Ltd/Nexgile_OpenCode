/**
 * The computers on which agents work (SBX-4, docs/agents/computer.md). Each act goes through here, whoever does it: a person can have stopped it,
 * the rules of the area say what may leave and what comes in, a person says yes before something is sent, bought, deleted or accepted, and the
 * record has the page, the pictures and the reason before the agent hears what came of it.
 *
 * An act has a name in the box and is done once. So whatever ends in the middle, the same act may be asked for again, and only when the browser
 * itself has ended nobody knows. Then nothing is pressed a second time.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { askedAbout } from '@nexgile/agent-spec/own-questions'
import { companyOf, partyOf } from '@nexgile/agent-spec/mail-addresses'
import type { ComputerStep } from '@nexgile/agent-spec/schema'
import { markAsData } from '../agent-step/data-text.ts'
import type { WroteFile } from '../agent-step/write-step.ts'
import { type ContentNote, noteEvent, saysSomething } from '../content-checks/note.ts'
import { notPutBack } from '../content-checks/signs.ts'
import type { CameAlongFiles, FilesToSend } from '../gateway/parts.ts'
import { besideRefused, checkedOnItsWay, foundIn } from '../gateway/in-files.ts'
import { startersOf } from '../gateway/facts.ts'
import { type WebRules, webRulesOf } from '../gateway/web-rules.ts'
import { type Actor, type ApprovalRequest, type Approvals, type AskedPeople, type ComputerAct, type ComputerAnswer, type ComputerAsks, type ComputerCall, type ComputerEnd, type ComputerHand, type ComputerOpened, type ComputerPage, type ComputerPicture, type ComputerReason, type Computers, type ComputerSaid, type ContentChecks, type DurableEngine, type FoundInFile, isHiddenFromAgents, type JsonObject, type Problem, type Questions, type RunEvent, type RunScope, type RunsTime, type Stops, type WhyNotTo } from '../contracts/index.ts'
import { placeOfName } from '../http/index.ts'
import { notForTests } from '../tries/not-for-tests.ts'
import { canonicalJson } from '../ledger/key.ts'
import { approvalDigest, mayDecide, type RecordInTx, whoOf, whyNotGiven } from '../people/index.ts'
import { personIn } from '../people/testers.ts'
import { type AnswerLengths, answerUntil } from '../work-time/index.ts'
import { digestOf } from '../record/digest.ts'
import { CannotDecrypt, decrypt, encrypt, openCaseKey, readCaseKey, type RuntimeKeys } from '../record/index.ts'
import type { OperatorsWord, Recoveries } from '../recovery/index.ts'
import { SecretUnreadable } from '../secrets/index.ts'
import {
  type AreaTx, beginComputer, type ComputerQuestion, type ComputerRow, filesOfComputer, FINAL_RUN_STATES, getApproval, getComputer, getConnection, getFile, getQuestion, getRecoveryOfRun, getRun, holdRun, isRunMarked, listComputers, noteRefusedSite, type ObjectStore, saveComputer, type Store, whoIsOurs,
  type ComputerState, stateOfComputer,
} from '../store/index.ts'
import type { BrowserPlace, PlaceName } from '../outside-places/index.ts'
import type { PageShower } from '../recognition/index.ts'
import { coversOf, keepPicture, openPicture, wordsInSight } from './pictures.ts'
import { browserForModel, HAND_DETAILS, HAND_FORM, type HandAnswer, pageForModel, titleOfAsk, type Wanted } from './words.ts'

/** What the package says of a computer. It stands in its row, because a person who takes over needs it too. */
export interface WorkOfPackage {
  stepId: string
  workflowId: string
  agentId: string
  browser: ComputerStep['browser']
  /** What the site gives is kept as a file of the case. */
  files: boolean
  /** Null: nobody can be asked, so nothing is sent. */
  ask: Pick<NonNullable<ComputerStep['ask']>, 'to' | 'stand_in'> & AnswerLengths | null
  /** The agent may only read, whoever could be asked. */
  reads: boolean
}
export interface ComputerPlaceInRun { areaId: string; runId: string; step: string }

/** A site for which the area has put a name and a password into its vault. */
export interface SiteSignIn { name: string; password: string }

export interface ComputersOptions {
  store: Store
  /** Why nothing of this run may go to a system of that name: the class of its case (GRD-3). Without it, it may. */
  whyNotTo?: WhyNotTo
  objects: ObjectStore
  clock: { now(): Date }
  keys: RuntimeKeys
  record: RecordInTx
  content: ContentChecks
  stops: Stops
  approvals: Approvals & { giveBack(asked: { areaId: string; approvalId: string; runId: string; requestKey: string }): Promise<void>; notDone(asked: { areaId: string; approvalId: string; runId: string; requestKey: string; reason: string }): Promise<void> }
  questions: Questions
  engine: Pick<DurableEngine, 'signal'>
  shower: Pick<PageShower, 'show'>
  cameAlong: CameAlongFiles
  filesToSend: FilesToSend
  /** The service that makes the boxes. Null: the settings name none. */
  computers: Computers | null
  /** Where browsers of an area may run beside it, in an account of the customer (APP-4). Without it, nowhere. */
  outside?: { browserOf(areaId: string): BrowserPlace | null } | undefined
  /** The operators, after a restore from a backup. */
  operators: Pick<Recoveries, 'ask'>
  /** Whether the settings turn this part on in an area. */
  isHere(areaId: string): boolean
  /** What the vault of the area has for this site of a connection. Null: nothing. Rejects with `SecretUnreadable` while the place of the secret is away. */
  signInOf(areaId: string, connection: string, site: string): Promise<SiteSignIn | null>
}

/** The page as it was last: for people who look at it, and for what comes next. It is encrypted with the key of the case. */
export interface SeenPage {
  at: string
  address: string
  title: string
  /** Of what it is about: what the agent wants to press. */
  picture: ComputerPicture | null
  says: string | null
  focus: { name: string; isField: boolean; isSecret: boolean } | null
  tabs: number
  asks: (Omit<ComputerAsks, 'seal' | 'fields' | 'says'> & { fields: Array<{ name: string; value: string }>; says: string[] }) | null
  /** The names of the lists on it, from which something is chosen. */
  lists: string[]
  /** What a yes is for, and what the page itself has asked. */
  yes: { seal: string; says: string[] } | null
  /** Files that were handed in and in which a rule has found something. */
  inFiles: FoundInFile[]
}

/** One act that an agent wants. */
export interface ActCall {
  scope: RunScope
  /** The step of the run, and the call of the tool in it. */
  step: string
  key: string
  /** Another round is another act in the box. Whoever asks again because nobody has answered asks in the same round. */
  round: number
  actor: Actor
  wanted: Wanted
  /** It waited at a stop. */
  isAgain?: boolean
  /** A person was asked, and the answer is there. */
  approvalId?: string
  question?: { for: ComputerQuestion; answer: HandAnswer | null }
  /** A person has worked on it meanwhile. So it is not done any more: the agent looks first. */
  wasTaken?: boolean
}

export type Acted =
  | { is: 'over'; text: string; isError: boolean; files: WroteFile[]; ms: number }
  | { is: 'asks'; approvalId: string; ms: number }
  | { is: 'person'; questionId: string; for: ComputerQuestion; ms: number }
  /** After a restore: an operator says whether this was sent before it. */
  | { is: 'operators'; questionId: string; ms: number }
  | { is: 'stopped'; stopId: string; ms: number }
  | { is: 'taken'; ms: number }
  /** `isUnclear`: its browser gave an answer that nobody here can read. */
  | { is: 'later'; why: 'busy' | 'away' | 'gone'; isUnclear?: true; message: string; ms: number }
  /** It was approved and sent, and the browser ended before it had said what came of it. */
  | { is: 'unknown'; message: string; ms: number }
  | { is: 'failed'; code: 'no_computer' | 'data_deleted'; message: string; ms: number }

export const COMPUTER_REFUSALS = ['no_run', 'no_computer', 'over', 'not_asked', 'taken', 'not_taken', 'stopped', 'away', 'gone'] as const
export type ComputerRefusal = (typeof COMPUTER_REFUSALS)[number]
type No = { kind: 'refused'; problem: Problem & { code: ComputerRefusal } }
const no = (code: ComputerRefusal, message: string): No => ({ kind: 'refused', problem: { code, message } })
const NO_COMPUTER = no('no_computer', 'This step of the run has no computer.')
const OVER = no('over', 'Nobody works on this computer any more.')

/** Who looks. An access key is no person. */
export interface Watcher { person: string | null; /** Whether they see the values of the cases of this area. */ seesValues: boolean }

/** For people. */
export interface ComputerNow {
  step: string
  title: string
  sites: string[]
  state: ComputerState
  acts: number
  times: number
  activeMs: number
  mostMs: number
  costUsd: string
  mostUsd: string | null
  startedAt: Date
  endedAt: Date | null
  takenBy: string | null
  /** Whoever looks may take it over. */
  mayTake: boolean
  approvalId: string | null
  questionId: string | null
  questionFor: ComputerQuestion | null
  /** Null: there is none yet, or nobody can open it any more. */
  seen: (Omit<SeenPage, 'at' | 'yes' | 'lists' | 'inFiles'> & { at: Date }) | null
}

/** For so long a person who has taken over may do nothing, before the agent goes on. */
export const QUIET_MS = 30 * 60_000
export const handSignal = (step: string): string => `computer:${step}`
/** How the files that a site gave are known in the case. */
export const fieldOfComputer = (step: string): string => `computer:${step}`

const PRESSES = ['press', 'enter'] as const
const SENDS_NOTHING = 'This would send, buy, delete or accept something, and in this step nobody may be asked for a yes. So it was not done.'
const NOT_FOR_AGENTS = 'A step of the workflow has opened this file with a key of the area, and the package lets no agent read it. So it was not attached.'
const NOT_LET_IN = 'What stands on this page holds something that the rules of the area do not let in, so you do not get to read it.'
/** Who asks for a yes to what needs none, because the run has read orders to a model. */
const CONTENT_CHECK = 'content-check'
const LEFT = 'The database came back from a backup, and an operator said that this is not to be done.'
const BEGUN_ANEW = 'The browser had ended, and another one was begun with what the sites remember of the visitor. What you filled in there is gone. This is where it is now: look first, and go on from here.'
const BEGUN_SIGNED_OUT = 'The browser had ended, and another one was begun in an account outside of this network. The sign-in did not go there, so the site can ask for it again. What you filled in there is gone. This is where it is now: look first, and go on from here.'
const WAS_TAKEN = 'A person has worked on the computer in between, so what you wanted to do was not done just now. This is where it is now: look first what is done already.'

export class StoredComputers {
  constructor(private readonly options: ComputersOptions) {}

  // --- The step -----------------------------------------------------------------------------------------------------------------------------

  /** Why no agent can work on such a computer in this area now. Null: nothing is in the way. */
  async whyNot(scope: Pick<RunScope, 'areaId' | 'runId'>, browser: ComputerStep['browser']): Promise<string | null> {
    const { isHere } = this.options
    if (!isHere(scope.areaId)) return 'This area has no computers for agents: its settings do not turn them on.'
    if (this.placesOf(scope.areaId).length === 0) return 'This Runtime has no service that makes sealed boxes, and an agent gets no computer without one.'
    const web = await this.webOf(scope, browser)
    if ('problem' in web) return web.problem
    const { places, why } = await this.placesFor(scope)
    return places.length === 0 ? why : null
  }

  /** Where a browser of this area may run now: the next one takes what the one before cannot. Empty: nowhere. `place`: null is the own box. */
  private placesOf(areaId: string): ComputersAt[] {
    const { computers, outside } = this.options
    const own: ComputersAt[] = computers ? [{ place: null, computers }] : []
    const there = outside?.browserOf(areaId)
    if (!there) return own
    const at: ComputersAt = { place: there.name, computers: there.computers, isOpen: (id) => there.computers.isOpen(id) }
    return there.uses === 'first' ? [at, ...own] : [...own, at]
  }

  /** Those of them that may see the texts of this run: a place outside is one of the systems that a rule for a class of information names (GRD-3). `why`: what such a rule says of one that may not. */
  private async placesFor({ areaId, runId }: Pick<RunScope, 'areaId' | 'runId'>): Promise<{ places: ComputersAt[]; why: string | null }> {
    const places: ComputersAt[] = []
    let why: string | null = null
    for (const one of this.placesOf(areaId)) {
      const says = one.place === null ? null : ((await this.options.whyNotTo?.(areaId, { runId }, one.place)) ?? null)
      if (says === null) places.push(one)
      else why = says
    }
    return { places, why }
  }

  /** Ends the browser of a step, wherever it is, and one that is only on its way. One in a place that the settings do not name any more has been ended with them. */
  private async closes(at: ComputerPlaceInRun, { rules, place }: Pick<ComputerRow, 'rules' | 'place'>): Promise<void> {
    if (rules === null) return
    const id = idOf(at, rules)
    await Promise.all(this.placesOf(at.areaId).map((one) => (one.place === place ? one.computers.close(id) : one.computers.close(id).catch(() => {}))))
  }

  async begin(scope: RunScope, step: string, { title, mostMs, mostUsd, work, forPerson }: { title: string; mostMs: number; mostUsd: string | null; work: WorkOfPackage; forPerson: string | null }): Promise<void> {
    const { store, clock } = this.options
    const { runId, caseId } = scope
    await store.inArea(scope.areaId, (tx) => beginComputer(tx, { runId, step, caseId, title, sites: [...work.browser.sites], mostMs, mostUsd, work: work as unknown as JsonObject, forPerson, startedAt: clock.now() }), 'computers.begin')
  }

  /** The step is over: the box goes with everything in it. `keeps`: a person can let the step go again, and then the sites still know the visitor. */
  async end(scope: RunScope, step: string, keeps: boolean): Promise<void> {
    const { store, clock } = this.options
    const at = { ...scope, step }
    const before = await store.inArea(scope.areaId, (tx) => getComputer(tx, scope.runId, step), 'computers.end')
    if (before === null || before.endedAt !== null) return
    // also one that is only on its way yet
    await this.closes(at, before)
    const over = await this.change(at, async (tx, row) => {
      if (row.endedAt !== null) return
      if (row.takenBy !== null) await this.gives(tx, scope, row, 'over')
      await this.write(tx, scope, `computer.ended:${step}:${row.acts}:${row.times}`, { kind: 'system' }, { type: 'computer.ended', v: 1, step, acts: row.acts, times: row.times })
      waits(row, clock.now())
      Object.assign(row, { endedAt: clock.now(), approvalId: null, questionId: null, questionFor: null, ...(!keeps && { saved: null }) })
    })
    // somebody can have asked for it a moment ago, and from now on nobody does
    if (before.times === 0) await this.closes(at, over)
  }

  /** The files that came to the case with this step, or that its agent wrote. `keys`: under which it worked. */
  filesOf({ areaId, runId }: RunScope, field: string, keys: readonly string[]): Promise<string[]> {
    return this.options.store.inArea(areaId, (tx) => filesOfComputer(tx, { runId, field, keys }), 'computers.files')
  }

  /** The run was canceled. What was open is closed, and nothing of the sites stays. */
  async endAll(areaId: string, runId: string): Promise<void> {
    const { run, open } = await this.options.store.inArea(areaId, async (tx) => ({ run: await holdRun(tx, runId), open: await listComputers(tx, runId) }), 'computers.end_all')
    if (!run) return
    for (const { step, endedAt } of open) if (endedAt === null) await this.end({ areaId, runId, caseId: run.caseId, releaseDigest: run.releaseDigest }, step, false)
  }

  /** The names of the lists on the page as the agent has read it last. */
  async listsOf(scope: RunScope, step: string): Promise<string[]> {
    const { store, keys } = this.options
    const { row, caseKey } = await store.inArea(scope.areaId, async (tx) => ({ row: await getComputer(tx, scope.runId, step), caseKey: await readCaseKey(keys, tx, scope) }), 'computers.lists')
    return row === null ? [] : this.seenIn({ ...scope, step }, caseKey, row).lists
  }

  // --- An act of the agent --------------------------------------------------------------------------------------------------------------------

  async act(call: ActCall, signal: AbortSignal): Promise<Acted> {
    const { store, stops, clock } = this.options
    const { scope, step, wanted } = call
    const from = performance.now()
    const ms = () => Math.round(performance.now() - from)
    const at = { ...scope, step }
    let row = (await store.inArea(scope.areaId, (tx) => getComputer(tx, scope.runId, step), 'computers.row'))!
    const work = row.work as unknown as WorkOfPackage
    if (row.endedAt !== null) return { is: 'failed', code: 'no_computer', message: ENDED, ms: ms() }
    const stop = await stops.covering({ areaId: scope.areaId, runId: scope.runId, workflowId: work.workflowId, agentId: work.agentId, connection: work.browser.connection }, { scope, step: call.key, again: call.isAgain === true })
    if (stop) {
      await this.change(at, async (_tx, now) => waits(now, clock.now()))
      return { is: 'stopped', stopId: stop.stopId, ms: ms() }
    }
    if (row.takenBy !== null) {
      const isQuiet = clock.now().getTime() - (row.handAt ?? row.takenAt!).getTime() >= QUIET_MS
      if (!isQuiet) return { is: 'taken', ms: ms() }
      await this.change(at, async (tx, now) => void (now.takenBy !== null && (await this.gives(tx, scope, now, 'quiet'))))
      call = { ...call, wasTaken: true }
    }
    const web = await this.webOf(scope, work.browser)
    if ('problem' in web) return { is: 'failed', code: 'no_computer', message: web.problem, ms: ms() }
    const opened = await this.opened(at, scope, web, signal)
    if ('is' in opened) return { ...opened, ms: ms() }
    row = opened.row
    const doing: Doing = { call, work, web, row, caseKey: opened.caseKey, id: opened.id, computers: opened.computers, box: call.approvalId === undefined ? `${call.key}#${call.round}` : `${call.key}#yes-${call.approvalId}`, seen: this.seenIn(at, opened.caseKey, row), ms, signal }

    try {
      const done = await this.done(doing, opened.begunAnew)
      return 'is' in done ? done : await this.finish(doing, done.said, done)
    } catch (error) {
      // the place of a password does not answer now
      if (error instanceof SecretUnreadable) return { is: 'later', why: 'away', message: error.message, ms: ms() }
      throw error
    }
  }

  /** Does it, as far as the rules and people let it be done. */
  private async done(doing: Doing, begunAnew: string | null): Promise<Acted | Finished> {
    const { call, work, id, box, seen, signal } = doing
    const { approvals } = this.options
    const { computers } = doing
    const { scope: { areaId, runId }, wanted, approvalId, question } = call
    const looks = async (more: Omit<Finished, 'said'>): Promise<Acted | Finished> => {
      const said = await computers.act(id, `${box}-look`, { do: 'look', by: 'agent' }, signal)
      return said.kind === 'said' ? { said, ...more } : this.lost(doing, said)
    }
    if (approvalId !== undefined) {
      const given = await approvals.get(areaId, approvalId)
      // what needs no yes is no action, and a page with orders in it only makes a person look first
      if (given?.state === 'given' && !call.wasTaken && given.request.askedBy !== CONTENT_CHECK) {
        const word = await this.afterRestore(doing, given.request)
        if (word?.kind === 'waits') return { is: 'operators', questionId: word.questionId, ms: doing.ms() }
        if (word?.kind === 'leave_it' || word?.kind === 'it_happened') {
          const isDone = word.kind === 'it_happened'
          await approvals.notDone({ areaId, approvalId, runId, requestKey: call.key, reason: isDone ? 'An operator has found that it was done before the database came back from a backup.' : LEFT })
          return looks({ does: wanted, end: isDone ? 'done' : 'refused', why: isDone ? 'This was done already, before the database came back from a backup. An operator has looked.' : LEFT, ...(isDone && { wrote: word.where }), approvalId, asks: seen.asks?.for ?? null })
        }
      }
      // a no says why, wherever the page is by now, and else the agent would ask for the same once more
      const isNo = given?.state === 'refused' || given?.state === 'over' || given?.state === 'withdrawn'
      if ((call.wasTaken || begunAnew !== null) && !isNo) {
        // an earlier program may have pressed it, and then the browser ended
        if (given?.state === 'used') return { is: 'unknown', message: UNKNOWN, ms: doing.ms() }
        await approvals.notDone({ areaId, approvalId, runId, requestKey: call.key, reason: call.wasTaken ? 'A person has taken the computer over.' : 'The browser had ended, so the page was not there any more.' })
        return looks({ does: wanted, end: 'refused', why: call.wasTaken ? WAS_TAKEN : begunAnew! })
      }
      return this.withYes(doing, approvalId, given?.request ?? null, looks)
    }
    if (question) {
      const { answer } = question
      if (answer === null) return looks({ does: wanted, end: 'refused', why: 'Nobody was there in time to do this. Without it, this page cannot be reached.' })
      if (answer.answer === 'cannot') return looks({ does: wanted, end: 'refused', why: 'A person says that this cannot be done.', wrote: answer.words ?? null })
      return looks({ does: wanted, end: 'done', why: 'A person has done it. This is where it is now.', wrote: answer.words ?? null })
    }
    if (call.wasTaken) return looks({ does: wanted, end: 'refused', why: WAS_TAKEN })
    const goes = 'act' in wanted && wanted.act.do === 'open'
    if (begunAnew !== null && !goes) return looks({ does: wanted, end: 'refused', why: begunAnew })

    const ready = await this.ready(doing)
    if ('refusal' in ready) return looks({ does: wanted, end: 'refused', why: ready.refusal, notes: ready.notes })
    if ('person' in ready) return this.askPerson(doing, ready.person, null)
    const { act, shown, notes, inFiles } = ready
    if (inFiles) seen.inFiles = [...seen.inFiles, inFiles]
    const isFree = act.do === 'press' && (work.browser.without_asking ?? []).includes(act.on)
    let before: ComputerPicture | null = null
    if ((PRESSES as readonly string[]).includes(act.do)) {
      const aim = await computers.act(id, `${box}-aim`, { ...act, by: 'agent', aim: true } as Parameters<Computers['act']>[2], signal)
      if (aim.kind !== 'said') return this.lost(doing, aim)
      if (aim.end === 'stopped') return { said: aim, does: wanted, shown, notes }
      if (aim.asks) return this.askYes(doing, aim, aim.asks, { shown, notes })
      // nobody needs to say yes to a search, but when a page has tried to give orders, a person looks first
      if (isFree && (await this.isMarked(areaId, runId))) return this.askYes(doing, aim, { for: 'send', on: (act as { on: string }).on, fields: [], to: null, says: [], seal: FREE }, { shown, notes })
      const looked = await this.looked(doing, aim)
      before = looked.picture
      await this.shows(doing, aim, looked, null)
    }
    const said = await computers.act(id, box, { ...act, by: 'agent' } as Parameters<Computers['act']>[2], signal)
    if (said.kind !== 'said') return this.lost(doing, said)
    if (said.asks) return this.askYes(doing, said, said.asks, { shown, notes, before })
    if (said.end === 'code' && work.ask !== null) return this.askPerson(doing, 'code', said)
    return { said, does: wanted, shown, notes, before }
  }

  /** A person has said something to what the page would do. */
  private async withYes(doing: Doing, approvalId: string, asked: ApprovalRequest | null, looks: (more: Omit<Finished, 'said'>) => Promise<Acted | Finished>): Promise<Acted | Finished> {
    const { call, id, box, seen, signal } = doing
    const { approvals } = this.options
    const { computers } = doing
    const { scope: { areaId, runId }, wanted } = call
    const why = { approvalId, asks: seen.asks?.for ?? null }
    if (asked === null || seen.yes === null) return looks({ does: wanted, end: 'refused', why: 'Nobody knows any more what was asked. Begin again with this.', ...why })
    const ready = await this.ready(doing)
    if (!('act' in ready)) return looks({ does: wanted, end: 'refused', why: 'refusal' in ready ? ready.refusal : BEGUN_ANEW, ...why })
    const used = await approvals.use({ areaId, approvalId, runId, requestKey: call.key, digest: asked.digest })
    if (used.kind === 'open') return { is: 'asks', approvalId, ms: doing.ms() }
    if (used.kind !== 'ok') {
      const { says, wrote } = whyNotGiven(used.kind === 'again' ? { code: 'withdrawn', message: used.message } : used.problem)
      return looks({ does: wanted, end: 'refused', why: `${says} So it was not done.`, wrote, ...why })
    }
    const said = await computers.act(id, box, { ...ready.act, by: 'agent', ...(seen.yes.seal !== FREE && { yes: seen.yes }) } as Parameters<Computers['act']>[2], signal)
    // it was sent for sure, and nobody has heard what the site made of it
    if (said.kind === 'gone') return { is: 'unknown', message: UNKNOWN, ms: doing.ms() }
    if (said.kind === 'away') return this.lost(doing, said)
    if (said.asks) {
      // the page has changed or asks something itself, and nothing was sent
      await approvals.giveBack({ areaId, approvalId, runId, requestKey: call.key })
      return this.askYes(doing, said, said.asks, { shown: ready.shown, notes: ready.notes })
    }
    seen.inFiles = []
    if (said.end === 'code' && doing.work.ask !== null) return this.askPerson(doing, 'code', said)
    return { said, does: wanted, shown: ready.shown, notes: ready.notes, ...why, before: seen.picture }
  }

  /**
   * The database came back from a backup, and nobody knows whether this was sent since then: no connection can ask the site. So an operator looks, and
   * their word holds for the same thing in this step, also when the page had to be opened again meanwhile. Null: this run knows of everything.
   */
  private async afterRestore({ call: { scope, step }, row, work }: Doing, asked: ApprovalRequest): Promise<OperatorsWord | null> {
    const { store, clock, operators } = this.options
    const restore = await store.inArea(scope.areaId, (tx) => getRecoveryOfRun(tx, scope.runId), 'computers.restore')
    if (restore === null) return null
    const word = await operators.ask({
      scope, requestKey: `computer:${step}:${digestOf(new TextEncoder().encode(canonicalJson(asked.input)))}`, recoveryId: restore.id, action: asked.title, key: work.browser.sites, saw: 'unclear', why: 'No connection can look for this on the site.',
    })
    if (word.kind === 'waits') await this.change({ ...scope, step }, async (_tx, now) => waits(now, clock.now()))
    return word
  }

  /** Whether somebody else reads what is given to this page: its machine is not of this network, and its name not under one of the company. */
  private async isOfOthers(areaId: string, address: string): Promise<boolean> {
    const host = hostOf(address)
    if (host === null) return true
    if (placeOfName(host) === 'inside') return false
    const ours = await this.options.store.inArea(areaId, (tx) => whoIsOurs(tx, []), 'computers.ours')
    return !ours.map(partyOf).includes(companyOf(host))
  }

  /** It is not done before a person has said yes to exactly this. */
  private async askYes(doing: Doing, said: ComputerSaid, asks: ComputerAsks, more: Pick<Finished, 'shown' | 'notes' | 'before'>): Promise<Acted | Finished> {
    const { call, work, row, seen } = doing
    const { store, clock, approvals } = this.options
    const { scope, wanted } = call
    if (work.ask === null || work.reads) return { said: { ...said, end: 'stopped', asks: null }, does: wanted, end: 'refused', why: SENDS_NOTHING, asks: asks.for, ...more }
    const looked = await this.looked(doing, { ...said, asks })
    if (looked.isHeld) return { said, does: wanted, end: 'refused', why: NOT_LET_IN, asks: asks.for, looked, ...more }
    const { on, fields, to, says } = looked.asks!
    const actionId = `computer:${work.stepId}`
    const input: JsonObject = { for: asks.for, on, fields: fields.map((one) => ({ ...one })), to, says, address: looked.page!.address }
    const digest = approvalDigest({ scope, actionId, input, amount: null, seen: [asks.seal] })
    const excluded = await store.inArea(scope.areaId, async (tx) => [...new Set([...(await startersOf(tx, scope.runId)), ...(row.forPerson === null ? [] : [row.forPerson])])], 'computers.starters')
    const { approvalId } = await approvals.ask({
      scope, requestKey: call.key, digest, actionId, input, title: titleOfAsk(row.title, { on }), amount: null, effect: 'final', observationIds: [], askedBy: asks.seal === FREE ? CONTENT_CHECK : actionId,
      ...(seen.inFiles.length > 0 && { inFiles: seen.inFiles }), excluded, twoPeople: false, people: peopleOf(work.ask, approvals, scope.areaId, clock.now()), computer: { step: call.step, picture: looked.picture },
    })
    await this.finish(doing, said, { does: wanted, end: 'asks', why: null, asks: asks.for, approvalId, looked, ...more }, { approvalId, yes: { seal: asks.seal, says: [...asks.says] } })
    return { is: 'asks', approvalId, ms: doing.ms() }
  }

  /** Somebody has to do it with their own hands: to sign in, or to enter a code that only they get. */
  private async askPerson(doing: Doing, what: ComputerQuestion, said: ComputerSaid | null): Promise<Acted | Finished> {
    const { call, work, row, seen, id, box, signal } = doing
    const { questions, clock } = this.options
    const { computers } = doing
    const { scope, wanted } = call
    const page = said ?? (await computers.act(id, `${box}-look`, { do: 'look', by: 'agent' }, signal))
    if (page.kind !== 'said') return this.lost(doing, page)
    if (work.ask === null) return { said: page, does: wanted, end: 'refused', why: 'Only a person can do this, and in this step nobody is asked.' }
    const site = hostOf(page.page.address) ?? work.browser.sites[0]!
    const { questionId } = await questions.ask({
      scope, requestKey: `${call.key}/${what}`, ...askedAbout(what, { step: row.title, site }), form: HAND_FORM as unknown as JsonObject, details: HAND_DETAILS, people: peopleOf(work.ask, questions, scope.areaId, clock.now()),
    })
    seen.inFiles = []
    // the question says it, in the language of whoever reads it
    await this.finish(doing, { ...page, why: null }, { does: wanted, end: what === 'code' ? 'code' : 'asks', why: null }, { questionId, questionFor: what })
    return { is: 'person', questionId, for: what, ms: doing.ms() }
  }

  /** The service or the browser has given no answer. */
  private lost(doing: Doing, answer: Exclude<ComputerAnswer, ComputerSaid>): Acted {
    if (answer.kind === 'away') return { is: 'later', why: 'away', message: answer.why, ms: doing.ms() }
    // the next try begins another browser, and says so
    return { is: 'later', why: 'gone', ...(answer.isUnclear && { isUnclear: true }), message: answer.why, ms: doing.ms() }
  }

  // --- What goes out ------------------------------------------------------------------------------------------------------------------------

  /** The act with the true values, as the rules of the area and of the connection let them go. */
  private async ready({ call, work, row, web, seen, signal }: Doing): Promise<{ act: ComputerAct; shown: Shown; notes: ContentNote[]; inFiles?: FoundInFile } | { refusal: string; notes: ContentNote[] } | { person: ComputerQuestion }> {
    const { content, filesToSend } = this.options
    const { scope, wanted } = call
    const about = { run: scope.runId, workflow: work.workflowId, agent: work.agentId }
    const where = { areaId: scope.areaId, caseId: scope.caseId }
    if ('signIn' in wanted) {
      if (work.browser.sign_in === 'person') return { person: 'sign_in' }
      const site = hostOf(seen.address)
      const signIn = site === null ? null : await this.options.signInOf(scope.areaId, work.browser.connection, site)
      if (site === null || signIn === null) return { refusal: `There is no sign-in for ${site ?? 'this page'} in the vault of the area.`, notes: [] }
      // a password of the vault goes into no browser outside of this network, so a person writes it there
      if (row.place !== null) return { person: 'sign_in' }
      return { act: { do: 'sign_in', site, ...signIn }, shown: { on: site, with: null }, notes: [] }
    }
    if ('attach' in wanted) {
      const { on, file: number } = wanted.attach
      const file = (await filesToSend.of(scope, [number])).get(number)
      if (!file) return { refusal: (await filesToSend.elsewhere?.(scope, [number])) ?? `There is no file with the number ${startOf(number, 100)} in this case.`, notes: [] }
      if (isHiddenFromAgents(file)) return { refusal: NOT_FOR_AGENTS, notes: [] }
      const toOutside = (await this.isOfOthers(scope.areaId, seen.address)) ? ((await filesToSend.toOutside?.(scope)) ?? null) : null
      const { answer: checked, beside } = await checkedOnItsWay({ content, filesToSend }, scope, { field: 'file', file, isOpened: true, rules: await filesToSend.rulesFor(scope), toOutside }, about, signal)
      if (checked.verdict === 'refuse' && beside.length > 0) return { refusal: besideRefused('file', beside), notes: [checked] }
      if (checked.verdict === 'refuse') return { refusal: 'This file holds something that the rules of the area do not let out.', notes: [checked] }
      const name = await this.revealed(where, on)
      if (name === null) return { refusal: notPutBack('a sign'), notes: [checked] }
      const pieces: Uint8Array[] = []
      for await (const piece of file.read(signal)) pieces.push(piece)
      return { act: { do: 'attach', on: name, name: file.name, type: file.mediaType, bytes: Buffer.concat(pieces).toString('base64') }, shown: { on, with: number }, notes: [checked], ...(checked.verdict === 'ask' && { inFiles: foundIn(number, checked, beside) }) }
    }
    const { act } = wanted
    if (act.do === 'look' || act.do === 'back' || act.do === 'tab') return { act, shown: { on: act.do === 'tab' ? String(act.tab) : null, with: null }, notes: [] }
    const leaves = act.do === 'open' ? act.address : 'with' in act ? act.with : null
    const notes: ContentNote[] = []
    let goes: string | null = null
    let shown: string | null = null
    if (leaves !== null) {
      const { value, ...note } = await content.check({ ...where, place: 'to_system', value: leaves, about }, signal)
      notes.push(note)
      if (note.verdict !== 'pass') return { refusal: 'It holds something that the rules of the area do not let out.', notes }
      shown = value
      goes = await this.revealed(where, value)
      if (goes === null) return { refusal: notPutBack('a sign'), notes }
      const { found } = await content.check({ ...where, place: 'to_system', hides: web.hides, onlyHere: true, value: goes }, signal)
      if (found.length > 0) return { refusal: 'It holds something that this connection never tells a site, such as a card number, a bank account, an email address or a key.', notes }
    }
    if (act.do === 'open') return hostOf(goes!) === null ? { refusal: 'This is no address of a page. Write all of it, with "https://" in front.', notes } : { act: { do: 'open', address: goes! }, shown: { on: shown, with: null }, notes }
    // its name stands on the page already
    const on = await this.revealed(where, act.on)
    if (on === null) return { refusal: notPutBack('a sign'), notes }
    return 'with' in act ? { act: { do: act.do, on, with: goes! }, shown: { on: act.on, with: shown }, notes } : { act: { do: act.do, on }, shown: { on: act.on, with: null }, notes }
  }

  /** With the true values in place of the signs. Null: one of them cannot be put back. */
  private async revealed(where: { areaId: string; caseId: string }, value: string): Promise<string | null> {
    const back = await this.options.content.reveal({ ...where, value })
    return back.unknown.length > 0 ? null : back.value
  }

  private isMarked(areaId: string, runId: string): Promise<boolean> {
    return this.options.store.inArea(areaId, (tx) => isRunMarked(tx, runId), 'computers.marked')
  }

  // --- What comes in -----------------------------------------------------------------------------------------------------------------------

  /** The page as the rules of the area let it in. The picture has the same words black that the text does not show. */
  private async looked({ call: { scope }, work, caseKey, signal }: Place, said: ComputerSaid): Promise<Looked> {
    const { content, objects, shower } = this.options
    const { page, sight, asks, why, notes, focus } = said
    const inSight = sight ? wordsInSight(sight) : ''
    const value = {
      title: page.title, address: page.address, text: page.text, controls: page.controls.map(({ name, value: holds = '' }) => ({ name, holds })), tabs: page.tabs.map((tab) => ({ ...tab })), inSight, says: [why ?? '', ...notes], focus: focus?.name ?? '',
      asks: asks ? { on: asks.on, fields: asks.fields.map((one) => ({ ...one })), to: asks.to ?? '', says: [...asks.says] } : { on: '', fields: [], to: '', says: [] },
    }
    const { value: checked, ...note } = await content.check({ areaId: scope.areaId, caseId: scope.caseId, place: 'from_outside', value: value as unknown as JsonObject, about: { run: scope.runId, workflow: work.workflowId, agent: work.agentId }, ...(said.hadUnseen && { marks: [{ kind: 'unseen_text', by: 'browser' }] }) }, signal)
    if (note.verdict !== 'pass') return { isHeld: true, note, page: null, picture: null, says: null, notes: [], asks: null, focus: null }
    const shown = checked as unknown as typeof value
    // when not every word is known, nobody can say what has to be black
    const hides = shown.inSight !== inSight
    const canShow = sight !== null && caseKey !== null && !(hides && sight.isCut)
    const picture = canShow ? await keepPicture({ objects, shower }, scope, caseKey, sight, coversOf(sight, inSight, shown.inSight), signal) : null
    const [says = '', ...others] = shown.says
    return {
      isHeld: false, note, picture, says: says === '' ? null : says, notes: others,
      page: { address: shown.address, title: shown.title, text: shown.text, controls: page.controls.map((one, nth) => ({ ...one, name: shown.controls[nth]!.name, ...(one.value !== undefined && { value: shown.controls[nth]!.holds }) })), tabs: shown.tabs, here: page.here },
      asks: asks && { for: asks.for, on: shown.asks.on, fields: shown.asks.fields, to: asks.to === null ? null : shown.asks.to, says: shown.asks.says },
      focus: focus && { name: shown.focus, isField: focus.isField, isSecret: focus.isSecret },
    }
  }

  /** What the site gave is kept as a file of the case, when the package wants that. */
  private async kept({ call: { scope, step, key }, work, box, signal }: Place, file: NonNullable<ComputerSaid['file']>): Promise<{ id: string | null; says: string; files: WroteFile[] }> {
    const name = file.name.length > 150 ? `${startOf(file.name, 150)}…` : file.name
    if (!work.files) return { id: null, says: `The site gave the file "${name}". This step keeps no files, so it was thrown away.`, files: [] }
    const { cameAlong, store } = this.options
    const [kept] = await cameAlong.keep(scope, { key: `${box}/file`, requestKey: key, connection: work.browser.connection }, [{ name: file.name, mediaType: null, bytes: file.bytes, field: fieldOfComputer(step) }], signal)
    if (!kept || !('id' in kept)) return { id: null, says: `The site gave the file "${name}", and it was not kept. ${kept?.why ?? ''}`.trim(), files: [] }
    const row = await store.inArea(scope.areaId, (tx) => getFile(tx, kept.id), 'computers.file')
    return { id: kept.id, says: `The site gave the file "${name}". It is kept with the number ${kept.id}.`, files: row === null ? [] : [{ id: row.id, name: row.name, size: row.size, digest: row.digest ?? '', version: row.version ?? 1, isNew: true, isTold: false }] }
  }

  /** Writes down what came of it, and says it to the agent. */
  private async finish(doing: Doing, said: ComputerSaid, { does, shown, end = said.end, why, wrote = null, asks = null, approvalId = null, notes = [], before = null, looked }: Omit<Finished, 'said'>, waitsFor: Partial<Pick<ComputerRow, 'approvalId' | 'questionId' | 'questionFor'>> & { yes?: SeenPage['yes'] } = {}): Promise<Acted> {
    const { call, box, seen } = doing
    const seenNow = looked ?? (await this.looked(doing, said))
    const file = said.file && (await this.kept(doing, said.file))
    const { page } = seenNow
    const byPerson = wrote ? [`They wrote: ${wrote}`] : []
    const { yes = null, ...waiting } = waitsFor
    const isWaiting = waiting.approvalId !== undefined || waiting.questionId !== undefined
    const isAim = end === 'asks'
    await this.written(doing, { key: box, actor: call.actor, notes: [...notes, seenNow.note], isWaiting, waiting, seen: this.seenOf(said, seenNow, { yes, inFiles: seen.inFiles }, seen), saved: said.saved, event: {
      act: 'act' in does ? does.act.do : 'attach' in does ? 'attach' : 'sign_in', on: shown?.on ?? onOf(does), with: shown?.with ?? null, why: does.why, end, says: [why ?? seenNow.says, ...byPerson, ...seenNow.notes, file?.says].filter((one) => one).join(' ') || null, asks, approvalId,
      page: page && (page.title !== '' || page.text !== '') ? { address: page.address, title: page.title, text: page.text } : null, before: isAim ? null : before, picture: seenNow.picture, refused: [...said.refused], file: file?.id ?? null, ms: doing.ms(),
    } })
    const byBrowser = [why ? null : seenNow.says, ...seenNow.notes, file?.says, ...(said.refused.length > 0 ? [`The page wanted something from sites that are not on the list, and did not get it: ${said.refused.slice(0, 10).join(', ')}.`] : [])].filter((one) => one) as string[]
    const told = [why, wrote ? `They wrote:\n${markAsData('the person', wrote)}` : null, byBrowser.length > 0 ? browserForModel(byBrowser) : null, seenNow.isHeld ? NOT_LET_IN : pageForModel(page!)]
    return { is: 'over', text: told.filter((one) => one).join('\n'), isError: end !== 'done', files: file?.files ?? [], ms: doing.ms() }
  }

  /** People who watch see where it is about to press. */
  private async shows(doing: Doing, said: ComputerSaid, looked: Looked, yes: SeenPage['yes']): Promise<void> {
    if (looked.isHeld) return
    const { call: { scope, step }, caseKey, seen } = doing
    const at = { ...scope, step }
    await this.change(at, async (_tx, row) => void (row.seen = closed(at, 'seen', caseKey, JSON.stringify(this.seenOf(said, looked, { yes, inFiles: seen.inFiles }, seen)))))
  }

  private seenOf({ page }: ComputerSaid, { page: shown, picture, says, asks, focus }: Looked, { yes, inFiles }: Pick<SeenPage, 'yes' | 'inFiles'>, before?: SeenPage): SeenPage {
    const isShown = page.text === '' && page.title === '' && before !== undefined
    return {
      at: this.options.clock.now().toISOString(), address: shown?.address ?? '', title: isShown ? before.title : shown?.title ?? '', picture, says, focus, tabs: page.tabs.length, yes, inFiles, asks: asks && { for: asks.for, on: asks.on, fields: asks.fields, to: asks.to, says: asks.says },
      // whoever only points at something reads nothing anew
      lists: isShown ? before.lists : (shown?.controls ?? []).flatMap(({ kind, name }) => (kind === 'list' ? [name] : [])),
    }
  }

  private async written({ call: { scope, step }, caseKey }: Place, { key, actor, notes, isWaiting, waiting, seen, saved, event, isHand = false }: { key: string; actor: Actor; notes: readonly ContentNote[]; isWaiting: boolean; waiting: Partial<ComputerRow>; seen: SeenPage; saved: string | null; event: Omit<ActedEvent, 'type' | 'v' | 'step' | 'number'>; isHand?: boolean }): Promise<void> {
    const at = { ...scope, step }
    const now = this.options.clock.now()
    await this.change(at, async (tx, row) => {
      for (const [nth, note] of notes.entries()) {
        if (!saysSomething(note)) continue
        const { event: checked } = noteEvent(null, nth === notes.length - 1 ? 'from_outside' : 'to_system', note)
        await this.write(tx, scope, `content.checked:${key}:${nth}`, { kind: 'system' }, { ...checked, requestKey: key } as RunEvent)
      }
      await this.write(tx, scope, `computer.acted:${key}:${event.end}`, actor, { type: 'computer.acted', v: 1, step, number: row.acts + 1, ...event })
      if (row.done !== `${key}:${event.end}`) Object.assign(row, { acts: row.acts + 1, done: `${key}:${event.end}` })
      const refusedSite = event.refused.at(-1)
      if (row.place !== null && refusedSite !== undefined) await noteRefusedSite(tx, { runId: at.runId, step, site: refusedSite, at: now })
      row.seen = closed(at, 'seen', caseKey, JSON.stringify(seen))
      if (saved !== null) row.saved = closed(at, 'saved', caseKey, saved)
      if (isHand) return void (row.handAt = now)
      Object.assign(row, { approvalId: null, questionId: null, questionFor: null, ...waiting })
      if (isWaiting) waits(row, now)
    })
  }

  // --- The box --------------------------------------------------------------------------------------------------------------------------------

  /** What the connection of the area allows of what the package wants. It is read for each act, so a change holds from the next one on. */
  private async webOf({ areaId, runId }: Pick<RunScope, 'areaId' | 'runId'>, { connection, sites }: ComputerStep['browser']): Promise<WebRules | { problem: string }> {
    const { row, run } = await this.options.store.inArea(areaId, async (tx) => ({ row: await getConnection(tx, connection), run: await getRun(tx, runId) }), 'computers.connection')
    if (row?.kind !== 'web') return { problem: `This area has no connection "${connection}" of the kind "web".` }
    if (run?.isTry && !row.forTests) return { problem: notForTests(connection) }
    const ofClass = await this.options.whyNotTo?.(areaId, { runId }, connection)
    if (ofClass) return { problem: ofClass }
    const rules = webRulesOf(row.settings, sites)
    if (rules === null) return { problem: `The connection "${connection}" opens no pages in a browser: its settings do not say "browser: true".` }
    if (rules.sites.length === 0) return { problem: `The connection "${connection}" does not let anybody open ${sites.join(', ')}.` }
    return rules
  }

  /** The browser, begun or found again. */
  private async opened(at: ComputerPlaceInRun, scope: RunScope, { sites, never, forms, language }: WebRules, signal: AbortSignal): Promise<Opened | WithoutMs<Acted>> {
    const { store, clock, keys } = this.options
    const { row, caseKey, restore } = await store.inArea(scope.areaId, async (tx) => ({
      caseKey: await openCaseKey(keys, tx, scope), row: (await getComputer(tx, at.runId, at.step))!, restore: await getRecoveryOfRun(tx, at.runId),
    }), 'computers.open')
    if (caseKey === null) return { is: 'failed', code: 'data_deleted', message: 'The data of this case is deleted, so nobody works on it any more.' }
    const { places, why } = await this.placesFor(at)
    if (places.length === 0) {
      await this.closes(at, row)
      return { is: 'failed', code: 'no_computer', message: why ?? 'This Runtime has no service that makes sealed boxes any more.' }
    }
    const work = row.work as unknown as WorkOfPackage
    const rules = { sites, never, forms, free: work.reads || work.ask === null ? [] : [...(work.browser.without_asking ?? [])], language, keepSeconds: Math.min(86_400, Math.max(60, Math.ceil(row.mostMs / 1000))) } satisfies Omit<ComputerCall, 'id' | 'of' | 'saved'>
    // a browser that went on while the database went back is on a page that the agent does not know, and has answers to other acts of the same names
    const digest = digestOf(new TextEncoder().encode(canonicalJson(restore?.isOlder ? { ...rules, restore: restore.id } : rules)))
    const id = idOf(at, digest)
    // the case can have a class since the last act that its browser out there must not see
    if (row.rules !== digest || (row.times > 0 && !places.some(({ place }) => place === row.place))) await this.closes(at, row)
    // one that is there stays where it is. A new one begins in the first place that takes it
    const known = row.times > 0 && row.rules === digest ? places.find(({ place }) => place === row.place) : undefined
    const stays = known && (known.isOpen === undefined || (await known.isOpen(id))) ? known : undefined
    // written down before it is there: whoever ends the step meanwhile knows what to close
    if (row.rules !== digest) await this.change(at, (_tx, held) => void (held.rules = digest))
    const saved = opened_(at, 'saved', caseKey, row.saved)
    // what a site remembers after a sign-in from the vault is as good as the password, and that never leaves this network
    const isSecret = work.browser.sign_in === 'vault' && row.place === null
    const no: Array<Extract<ComputerOpened, { kind: 'refused' }>> = []
    for (const { place, computers } of stays ? [stays, ...places.filter((one) => one !== stays)] : places) {
      const signedOut = place !== null && isSecret ? withoutSignIn(saved) : undefined
      const opened = await computers.open({ id, of: { areaId: at.areaId, connection: work.browser.connection }, ...rules, saved: signedOut === undefined ? saved : signedOut }, signal).catch(async (error: unknown) => {
        const now = await store.inArea(scope.areaId, (tx) => getComputer(tx, at.runId, at.step), 'computers.row').catch(() => null)
        if (now !== null && now.endedAt !== null) await computers.close(id)
        throw error
      })
      if (opened.kind === 'refused') no.push(opened)
      else return this.begun(at, scope, { row, caseKey, id, digest, place, computers, opened, signedOut, sites, never, forms })
    }
    // as long as one of them may take it later, the step waits for that
    const later = no.find(({ code }) => code === 'busy') ?? no.find(({ code }) => code === 'no_box')
    const message = [...new Set((later ? no : no.slice(-1)).map((one) => one.message))].join(' ')
    if (!later) return { is: 'failed', code: 'no_computer', message }
    // nobody works on it meanwhile, and the clock stands still
    await this.change(at, async (_tx, held) => waits(held, clock.now()))
    return { is: 'later', why: later.code === 'busy' ? 'busy' : 'away', message }
  }

  /** There is a browser, and the record says so when it is a new one. */
  private async begun(at: ComputerPlaceInRun, scope: RunScope, { row, caseKey, id, digest, place, computers, opened, signedOut, sites, never, forms }: Pick<Opened, 'row' | 'caseKey' | 'id' | 'computers'> & Pick<WebRules, 'sites' | 'never' | 'forms'> & { digest: string; place: PlaceName | null; opened: Extract<ComputerOpened, { kind: 'open' }>; signedOut: string | null | undefined }): Promise<Opened | WithoutMs<Acted>> {
    const { clock } = this.options
    // one that a Runtime opened in another place, and that nobody wrote down because it ended just then, is a new one too
    const isAnew = row.times > 0 && (opened.isNew || row.place !== place)
    const isNew = opened.isNew || row.times === 0 || row.place !== place
    const now = await this.change(at, async (tx, held) => {
      if (held.endedAt !== null) return
      if (isNew) {
        // the time until a browser was there is no work
        waits(held, new Date(clock.now().getTime() - opened.startMs))
        Object.assign(held, { times: held.times + 1, rules: digest, place, ...(signedOut !== undefined && { saved: signedOut === null ? null : closed(at, 'saved', caseKey, signedOut) }) })
        await this.write(tx, scope, `computer.opened:${at.step}:${held.times}`, { kind: 'system' }, { type: 'computer.opened', ...(place === null ? { v: 1 } : { v: 2, place }), step: at.step, times: held.times, sites, never, forms, ms: opened.startMs })
      }
      // what a person does with their own hands is no work of the agent
      if (held.takenBy === null) held.workingSince ??= clock.now()
    })
    if (now.endedAt !== null) {
      // the run was canceled a moment ago
      await computers.close(id)
      return { is: 'failed', code: 'no_computer', message: ENDED }
    }
    return { id, row: now, caseKey, begunAnew: !isAnew ? null : signedOut === undefined ? BEGUN_ANEW : BEGUN_SIGNED_OUT, computers }
  }

  // --- What people do -----------------------------------------------------------------------------------------------------------------------

  /**
   * The computers of a run that somebody may watch, as far as the rules of the area let people see them: whoever sees the values of its cases, and
   * whoever may take over. The person for whom it works is none of them by that alone: the sites know the account of the area, and show it more
   * than this person may read. Null: there is no such run.
   */
  async look(areaId: string, runId: string, watcher: Watcher): Promise<ComputerNow[] | null> {
    const { store, keys, clock } = this.options
    const found = await store.inArea(areaId, async (tx) => {
      const run = await getRun(tx, runId)
      if (!run) return null
      const rows = await Promise.all((await listComputers(tx, runId)).map(async (row) => ({ ...row, mayTake: watcher.person !== null && (await this.mayTake(tx, row, watcher.person)) === null })))
      return { rows: rows.filter(({ mayTake }) => mayTake || watcher.seesValues), caseKey: await readCaseKey(keys, tx, { areaId, caseId: run.caseId }) }
    }, 'computers.look')
    if (!found) return null
    const now = clock.now()
    return found.rows.map(({ mayTake, ...row }) => {
      const { step, title, sites, acts, times, mostMs, mostUsd, costUsd, startedAt, endedAt, takenBy, approvalId, questionId, questionFor } = row
      return {
        step, title, sites, acts, times, mostMs, mostUsd, costUsd, takenBy, mayTake, approvalId, questionId, questionFor, startedAt, endedAt, activeMs: activeMsOf(row, now), seen: forPeople(this.seenIn({ areaId, runId, step }, found.caseKey, row)),
        state: stateOfComputer(row),
      }
    })
  }

  /** WebP. Null: there is none with this digest in this run. */
  async picture(areaId: string, runId: string, digest: string): Promise<Uint8Array | null> {
    const { store, keys, objects } = this.options
    const caseKey = await store.inArea(areaId, async (tx) => {
      const run = await getRun(tx, runId)
      return run && (await readCaseKey(keys, tx, { areaId, caseId: run.caseId }))
    }, 'computers.picture')
    return caseKey ? openPicture({ objects }, { areaId, runId }, caseKey, digest) : null
  }

  /** The person works on it with their own hands, and the agent waits. */
  async take({ areaId, runId, step, person }: ComputerPlaceInRun & { person: string }): Promise<{ kind: 'done' } | No> {
    const { store, clock } = this.options
    return store.inArea(areaId, async (tx) => {
      const held = await this.held(tx, { areaId, runId, step }, person)
      if ('kind' in held) return held
      const { row, scope } = held
      if (row.takenBy === person) return { kind: 'done' }
      if (row.takenBy !== null) return no('taken', 'Somebody else works on this computer already.')
      const now = clock.now()
      await this.write(tx, scope, `computer.taken:${step}:${now.toISOString()}:${person}`, { kind: 'person', id: person }, { type: 'computer.taken', v: 1, step, person, for: row.questionFor ?? 'own' })
      Object.assign(row, { takenBy: person, takenAt: now, handAt: null })
      waits(row, now)
      await saveComputer(tx, row)
      return { kind: 'done' }
    }, 'computers.take')
  }

  /** The agent goes on from where the person has left it. Whoever was asked to do something on it has done it then. */
  async giveBack({ areaId, runId, step, person }: ComputerPlaceInRun & { person: string }): Promise<{ kind: 'done' } | No> {
    const { store, questions, clock } = this.options
    const given = await store.inArea(areaId, async (tx) => {
      const held = await this.held(tx, { areaId, runId, step }, person, true)
      if ('kind' in held) return held
      const { row, scope } = held
      // a second press is no error
      if (row.takenBy === null) return { questionId: null }
      if (row.takenBy !== person) return no('taken', 'Somebody else works on this computer.')
      await this.gives(tx, scope, row, 'person')
      // the agent goes on in this moment, also when it was still thinking. While it waits for an answer, the clock stands still until its next act
      if (row.approvalId === null && row.questionId === null) row.workingSince = clock.now()
      await saveComputer(tx, row)
      return { questionId: row.questionId }
    }, 'computers.give_back')
    if ('kind' in given) return given
    if (given.questionId !== null) await questions.answer({ areaId, questionId: given.questionId, person, answer: { answer: 'done' } })
    await this.tells(runId, step)
    return { kind: 'done' }
  }

  /** One act with their own hands: a place of the picture, a text for the field that has the focus, a key. `key`: the same request twice is done once. */
  async hand({ areaId, runId, step, person, act, key }: ComputerPlaceInRun & { person: string; act: ComputerHand; key: string }, signal: AbortSignal): Promise<{ kind: 'seen'; seen: ComputerNow['seen'] } | No> {
    const { store, stops, clock } = this.options
    const from = performance.now()
    const found = await store.inArea(areaId, async (tx) => {
      const held = await this.held(tx, { areaId, runId, step }, person)
      if ('kind' in held) return held
      const { row, scope } = held
      if (row.takenBy !== person) return row.takenBy === null ? no('not_taken', 'The agent works on it. Take the computer over first.') : no('taken', 'Somebody else works on this computer.')
      const isOwn = (await startersOf(tx, runId)).includes(person) || row.forPerson === person
      row.handAt = clock.now()
      await saveComputer(tx, row)
      return { row, scope, isOwn }
    }, 'computers.hand')
    if ('kind' in found) return found
    const { scope, row, isOwn } = found
    const work = row.work as unknown as WorkOfPackage
    const stop = await stops.covering({ areaId, runId, workflowId: work.workflowId, agentId: work.agentId, connection: work.browser.connection })
    if (stop) return no('stopped', 'A person has stopped this, so nobody works on it now.')
    const web = await this.webOf(scope, work.browser)
    if ('problem' in web) return no('gone', web.problem)
    const at = { ...scope, step }
    const opened = await this.opened(at, scope, web, signal)
    if ('is' in opened) return no(opened.is === 'later' ? 'away' : 'gone', 'message' in opened ? opened.message : '')
    const box = `hand:${key}`
    // whoever may not approve it cannot press it either: it is their own run
    const said = await opened.computers.act(opened.id, box, opened.begunAnew !== null ? { do: 'look', by: 'person' } : { ...act, by: isOwn ? 'self' : 'person' }, signal)
    if (said.kind !== 'said') return no(said.kind === 'gone' ? 'gone' : 'away', said.why)
    const place = { call: { scope, step, key: box }, work, caseKey: opened.caseKey, box, signal }
    const looked = await this.looked(place, said)
    const file = said.file && (await this.kept(place, said.file))
    const refusal = isOwn && said.asks ? 'You started this run or it happens in your name, so somebody else has to press this.' : opened.begunAnew !== null ? 'The browser had ended, and another one was begun. Look first where it is now.' : null
    const seen = this.seenOf(said, { ...looked, says: refusal ?? looked.says }, { yes: this.seenIn(at, opened.caseKey, row).yes, inFiles: [] })
    const { page } = looked
    await this.written(place, {
      key: box, actor: { kind: 'person', id: person }, notes: [looked.note], isWaiting: false, waiting: {}, seen, saved: said.saved, isHand: true,
      event: {
        act: act.do, on: said.asks ? looked.asks?.on ?? null : null, with: act.do === 'key' ? act.name : null, why: null, end: refusal ? 'refused' : said.end, says: [seen.says, ...looked.notes, file?.says].filter((one) => one).join(' ') || null, asks: isOwn ? said.asks?.for ?? null : null, approvalId: null,
        page: page && { address: page.address, title: page.title, text: page.text }, before: null, picture: looked.picture, refused: [...said.refused], file: file?.id ?? null, ms: Math.round(performance.now() - from),
      },
    })
    return { kind: 'seen', seen: forPeople(seen) }
  }

  /** What the person may is asked before anything else is said about it. `isGivenBack`: whoever has it may give it back, also when they lost their role since, and once more is no error. */
  private async held(tx: AreaTx, { areaId, runId, step }: ComputerPlaceInRun, personId: string, isGivenBack = false): Promise<{ row: ComputerRow; scope: RunScope } | No> {
    const run = await holdRun(tx, runId)
    if (!run) return no('no_run', 'There is no such run in this area.')
    const row = await getComputer(tx, runId, step, { hold: true })
    if (!row) return NO_COMPUTER
    const refused = isGivenBack && (row.takenBy ?? personId) === personId ? null : await this.mayTake(tx, row, personId)
    if (refused) return refused
    if (row.endedAt !== null || (FINAL_RUN_STATES as readonly string[]).includes(run.state)) return OVER
    return { row, scope: { areaId, runId, caseId: run.caseId, releaseDigest: run.releaseDigest } }
  }

  /** Null: they may. Whoever stands in may once they are asked, as with the question itself: what they do here answers it. */
  private async mayTake(tx: AreaTx, { work, approvalId, questionId }: Pick<ComputerRow, 'work' | 'approvalId' | 'questionId'>, personId: string): Promise<No | null> {
    const { ask } = work as unknown as WorkOfPackage
    if (ask === null) return no('not_asked', 'In this step the agent only reads, and the package names nobody who may take over.')
    const person = await personIn(tx, personId)
    const asked = questionId !== null ? await getQuestion(tx, { id: questionId }) : approvalId !== null ? await getApproval(tx, approvalId) : null
    const standInAsked = asked != null && asked.standInAskedAt !== null
    const may = person && mayDecide({ role: whoOf(ask.to), standInRole: ask.stand_in === undefined ? null : whoOf(ask.stand_in), standInAsked, excluded: [], ownAllowed: null, wantedBy: [], neverBy: asked?.neverBy ?? [] }, person)
    return may?.may ? null : no('not_asked', 'Only the people whom this step asks can take over its computer.')
  }

  private async gives(tx: AreaTx, scope: RunScope, row: ComputerRow, because: 'person' | 'quiet' | 'over'): Promise<void> {
    const { step, takenBy, takenAt } = row
    await this.write(tx, scope, `computer.given_back:${step}:${takenAt!.toISOString()}`, because === 'person' ? { kind: 'person', id: takenBy! } : { kind: 'system' }, { type: 'computer.given_back', v: 1, step, person: takenBy!, because })
    Object.assign(row, { takenBy: null, takenAt: null, handAt: null })
  }

  /** The agent waits for this, and looks by itself after a while when it does not come. */
  private async tells(runId: string, step: string): Promise<void> {
    try {
      await this.options.engine.signal({ runId, name: handSignal(step), signalId: `${handSignal(step)}:${Bun.randomUUIDv7()}`, value: null })
    } catch (error) {
      if (!(error instanceof Error) || error.name !== 'UnknownRun') throw error
    }
  }

  // --- The row ------------------------------------------------------------------------------------------------------------------------------

  /** The row of the run is held first, as the record does it: so two of these never wait for each other. */
  private change(at: ComputerPlaceInRun, change: (tx: AreaTx, row: ComputerRow) => Promise<void> | void): Promise<ComputerRow> {
    return this.options.store.inArea(at.areaId, async (tx) => {
      await holdRun(tx, at.runId)
      const row = (await getComputer(tx, at.runId, at.step, { hold: true }))!
      await change(tx, row)
      await saveComputer(tx, row)
      return row
    }, 'computers.change')
  }

  private async write(tx: AreaTx, scope: RunScope, eventKey: string, actor: Actor, event: RunEvent): Promise<void> {
    await this.options.record.appendIn(tx, { scope, eventKey, actor, event })
  }

  private seenIn(at: ComputerPlaceInRun, caseKey: Uint8Array | null, { seen }: Pick<ComputerRow, 'seen'>): SeenPage {
    const text = opened_(at, 'seen', caseKey, seen)
    return text === null ? { at: '', address: '', title: '', picture: null, says: null, focus: null, tabs: 0, asks: null, lists: [], yes: null, inFiles: [] } : (JSON.parse(text) as SeenPage)
  }
}

const forPeople = ({ at, address, title, picture, says, focus, tabs, asks }: SeenPage): ComputerNow['seen'] => (at === '' ? null : { at: new Date(at), address, title, picture, says, focus, tabs, asks })

/** What one act belongs to, whoever does it. `box`: the name of the act in the box. */
interface ComputersAt { place: PlaceName | null; computers: Computers; /** Left out: nobody knows before they open it. */ isOpen?(id: string): Promise<boolean> }
interface Opened { id: string; row: ComputerRow; caseKey: Uint8Array | null; /** What an agent hears when this one was begun because the one before had ended. */ begunAnew: string | null; /** Of the place in which it is. */ computers: Computers }
interface Place {
  call: Pick<ActCall, 'scope' | 'step' | 'key'>
  work: WorkOfPackage
  caseKey: Uint8Array | null
  box: string
  signal: AbortSignal
}
interface Doing extends Place {
  call: ActCall
  web: WebRules
  row: ComputerRow
  /** Of the box. */
  id: string
  computers: Computers
  /** The page as it was before. */
  seen: SeenPage
  ms(): number
}
/** What an act was about, as people may read it. */
interface Shown { on: string | null; with: string | null }
interface Looked {
  isHeld: boolean
  note: ContentNote
  page: ComputerPage | null
  picture: ComputerPicture | null
  says: string | null
  notes: string[]
  asks: SeenPage['asks']
  focus: SeenPage['focus']
}
/** What came of an act, before it is written down. `why`: in place of what the box says. */
interface Finished {
  said: ComputerSaid
  does: Wanted
  shown?: Shown
  end?: ComputerEnd
  /** In our words. Without it, those of the browser count. */
  why?: string | null
  /** What a person wrote about it. */
  wrote?: string | null
  asks?: ComputerReason | null
  approvalId?: string | null
  /** Of the values that went out. */
  notes?: readonly ContentNote[]
  before?: ComputerPicture | null
  looked?: Looked
}
type ActedEvent = Extract<RunEvent, { type: 'computer.acted' }>
type WithoutMs<T> = T extends unknown ? Omit<T, 'ms'> : never

/** In place of a seal: a person was asked although the package says that nobody needs to be. */
const FREE = 'free'
const ENDED = 'The computer of this step is there no more: the step or its run is over.'
const UNKNOWN = 'A person had said yes and it was sent, and then the browser ended. Nobody knows what the site has made of it. Look there before somebody lets this go on.'

export const idOf = ({ areaId, runId, step }: ComputerPlaceInRun, rules: string): string => digestOf(new TextEncoder().encode(canonicalJson([areaId, runId, step, rules])))
const hostOf = (address: string): string | null => {
  const at = URL.parse(address)
  return at?.protocol === 'https:' && at.username === '' && at.password === '' ? at.hostname.replace(/\.$/, '') : null
}
const onOf = (does: Wanted): string | null => ('attach' in does ? does.attach.on : 'act' in does ? ('on' in does.act ? does.act.on : 'address' in does.act ? does.act.address : null) : null)
const peopleOf = ({ to, stand_in, ...lengths }: NonNullable<WorkOfPackage['ask']>, asks: RunsTime, areaId: string, now: Date): AskedPeople => ({
  role: to, standInRole: stand_in ?? null, ...answerUntil(asks, areaId, now, lengths),
})

export const activeMsOf = ({ activeMs, workingSince }: Pick<ComputerRow, 'activeMs' | 'workingSince'>, now: Date): number => activeMs + (workingSince === null ? 0 : Math.max(0, now.getTime() - workingSince.getTime()))
/** The clock of its work stands still. */
function waits(row: ComputerRow, now: Date): void {
  row.activeMs = activeMsOf(row, now)
  row.workingSince = null
}

const placeOf = ({ areaId, runId, step }: ComputerPlaceInRun, what: 'seen' | 'saved'): string => `computer ${canonicalJson([areaId, runId, step, what])}`
const closed = (at: ComputerPlaceInRun, what: 'seen' | 'saved', key: Uint8Array | null, text: string): Uint8Array | null => (key === null ? null : encrypt(key, placeOf(at, what), new TextEncoder().encode(text)))
/** Where a browser was, without anything that a site remembers after a sign-in: this may go into an account outside. An address can have such a thing behind its path. */
function withoutSignIn(saved: string | null): string | null {
  try {
    const { tabs, here } = JSON.parse(saved ?? 'null') as { tabs: Array<{ address: string }>; here: number }
    const plain = (address: string): string => (address.startsWith('https:') ? `${new URL(address).origin}${new URL(address).pathname.replace(/;.*$/, '')}` : 'about:blank')
    return JSON.stringify({ v: 1, state: { cookies: [], origins: [] }, tabs: tabs.map(({ address }) => ({ address: plain(address), session: {}, filled: [] })), here })
  } catch {
    return null
  }
}
function opened_(at: ComputerPlaceInRun, what: 'seen' | 'saved', key: Uint8Array | null, bytes: Uint8Array | null): string | null {
  if (key === null || bytes === null) return null
  try {
    return new TextDecoder().decode(decrypt(key, placeOf(at, what), bytes))
  } catch (error) {
    if (error instanceof CannotDecrypt) return null
    throw error
  }
}
