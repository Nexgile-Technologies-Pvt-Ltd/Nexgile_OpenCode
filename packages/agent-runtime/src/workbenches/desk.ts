/**
 * The workbenches on which agents work (TOL-4, docs/agents/workbench.md). Each act goes through here, whoever does it: a person can have stopped it, the
 * rules of the area say what may leave and what comes in, the limits of the step are counted, and the record has the command, its end and its output
 * before the agent hears of them.
 *
 * A command has a name in its box and runs once. What it has changed in the folder lies in the object store before the record says that it is over. So
 * whatever ends in the middle, the step goes on with the folder as it was after the last finished command, and no finished one is done again. When the box
 * itself has ended in the middle of a command, the agent hears that, and decides.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { packageNameProblem, type PackagesFrom, USUAL_WORKBENCH, type Workbench } from '@nexgile/agent-spec/schema'
import { markAsData } from '../agent-step/data-text.ts'
import type { WroteFile } from '../agent-step/write-step.ts'
import { type Made, MadeFiles, ON_WORKBENCH } from '../calculations/index.ts'
import { idFrom } from '../calculations/ids.ts'
import { checkOut, hidden } from '../code/content.ts'
import { type ContentNote, noteEvent, saysSomething } from '../content-checks/note.ts'
import { markOf } from '../content-checks/opened.ts'
import { signsIn } from '../content-checks/signs.ts'
import {
  type Actor, type Approvals, type AskedPeople, type BenchAnswer, type BenchCall, type Benches, type BenchLook, type BenchNet, type ContentChecks, type ContentShape, type DurableEngine, isHiddenFromAgents, type Json, type JsonObject, KINDS_FOR_AGENTS, type Observations, type PackageSource, type Problem, type RunEvent, type RunScope, type RunsTime, type Stop, type StopPlace, type Stops, type WorkbenchDoes, type WorkbenchEnd, type WhyNotTo,
} from '../contracts/index.ts'
import { fileName, type Files, MOST_OF_A_MADE_FILE } from '../files/index.ts'
import { startersOf } from '../gateway/facts.ts'
import { checkedFile } from '../gateway/in-files.ts'
import type { FilesToSend } from '../gateway/parts.ts'
import { type BenchRules, benchRulesOf, hiddenFromSites, isPackageOf, packagesOfArea, samePackage } from '../gateway/web-rules.ts'
import { lengthOf } from '../interpreter/checked.ts'
import { type Known, knownValues } from '../interpreter/hidden.ts'
import { canonicalJson } from '../ledger/key.ts'
import { askedOf } from '../people/change.ts'
import { approvalDigest, mayDecide, mayDecideNow, type RecordInTx, sightOfApproval, whoOf, whyNotGiven } from '../people/index.ts'
import { personIn } from '../people/testers.ts'
import { answerUntil } from '../work-time/index.ts'
import { digestOf } from '../record/digest.ts'
import { CannotDecrypt, decrypt, encrypt, openCaseKey, readCaseKey, type RuntimeKeys } from '../record/index.ts'
import type { Recoveries } from '../recovery/index.ts'
import { SecretUnreadable } from '../secrets/index.ts'
import {
  addPart, allowedInRun, type RepositoryState, type ChecksNow, type AreaTx, beginWorkbench, type ComputerState, filesOfComputer, FINAL_RUN_STATES, forgetFolder, getApproval, getConnection, getFile, getRecoveryOfRun, getRun, getWorkbench, holdRun, listFoldersDue, listOpenWorkbenches,
  listApprovalsOfRun, listParts, listWorkbenches, releaseOfRun, type ObjectStore, saveWorkbench, stateOfWorkbench, type Store, type WorkbenchPart, type WorkbenchRow,
} from '../store/index.ts'
import { notForTests } from '../tries/not-for-tests.ts'
import { type Difference, hiddenIn } from './changes.ts'
import { BenchFolder, FolderGone, isFolderLost, type KeptEntry } from './folder.ts'
import { benchRules, commandWords, endWords, folderForModel, HOW_TO_LOAD, outputForModel, shownOutput, sizeWords, titleOfAsked, type WantedOfGit, type WantedOnBench, benchSignal, isOfGit } from './words.ts'
import { type DeskOfGit, type Fetched, GitOnBench, type GitOnBenchOptions, type WaysToGit } from './git-desk.ts'
import { beginRepositories, type BenchRepository, checksOf, hears, keepRepository, outputOf, repositoriesOf, stateAfter, unsentOf } from './repositories.ts'
import type { BenchPlace, WorkOnBench } from './work.ts'

export interface WorkbenchesOptions {
  store: Store
  /** Why nothing of this run may go to a system of that name: the class of its case (GRD-3). Without it, it may. */
  whyNotTo?: WhyNotTo
  objects: ObjectStore
  clock: { now(): Date }
  keys: RuntimeKeys
  record: RecordInTx
  content: ContentChecks
  stops: Stops
  approvals: Approvals & { notDone(asked: { areaId: string; approvalId: string; runId: string; requestKey: string; reason: string }): Promise<void> }
  /** The operators, after a restore from a backup. */
  operators: Pick<Recoveries, 'ask'>
  engine: Pick<DurableEngine, 'signal'>
  files: Pick<Files, 'lookAt'>
  filesToSend: FilesToSend
  observations: Pick<Observations, 'keep'>
  /** The service that makes the boxes. Null: the settings name none, or it has no workbenches. */
  benches: Benches | null
  /** Whether the settings turn this part on in an area. */
  isHere(areaId: string): boolean
  /** The password with which the service asks this mirror for packages, from the vault of the area. Null: nobody gave one for this address. Rejects with `SecretUnreadable` while its place is away. */
  passwordOf(areaId: string, connection: string, mirror: { kind: PackagesFrom; address: string }): Promise<string | null>
  /** The servers with the repositories of the area, and what agents have prepared for a push. */
  git: Pick<GitOnBenchOptions, 'repositories' | 'changes' | 'facts'>
}

/** How a workbench begins, for an agent that has one as a tool: with its first act. */
export interface BeginsBench { title: string; mostMs: number; mostUsd: string | null; work: WorkOnBench; forPerson: string | null }

/** One act that an agent wants. */
export interface BenchCallOf {
  scope: RunScope
  /** The key of the workbench, and of the call of the tool. */
  step: string
  key: string
  actor: Actor
  wanted: WantedOnBench
  begins: BeginsBench
  /** It waited at a stop. */
  isAgain?: boolean
  /** A person was asked, and the answer is there. */
  approvalId?: string
}

export type DidOnBench =
  /** `receipt`: under which what a command printed is kept, because an amount in it is the work of a program. */
  /** `ready`: the input of the action of the package that has to do the rest. */
  | { is: 'over'; text: string; isError: boolean; receipt: string | null; files: WroteFile[]; ms: number; ready?: JsonObject }
  /** A server still checks what was pushed. Somebody asks again after so long. */
  | { is: 'checked_there'; nextMs: number; ms: number }
  /** The command goes on. Whoever asks for the same again waits for its end. */
  | { is: 'runs'; ms: number }
  | { is: 'asks'; approvalId: string; ms: number }
  /** The database came back from a backup: an operator has to say first what was done already. */
  | { is: 'operators'; questionId: string; ms: number }
  | { is: 'stopped'; stopId: string; ms: number }
  | { is: 'taken'; ms: number }
  | { is: 'later'; why: 'busy' | 'away'; message: string; ms: number }
  | { is: 'failed'; code: 'no_workbench' | 'data_deleted'; message: string; ms: number }

export const WORKBENCH_REFUSALS = ['no_run', 'no_workbench', 'over', 'not_asked', 'taken', 'not_taken', 'busy', 'nothing_runs', 'refused', 'stopped', 'away', 'no_folder', 'no_file'] as const
export type WorkbenchRefusal = (typeof WORKBENCH_REFUSALS)[number]
type No = { kind: 'refused'; problem: Problem & { code: WorkbenchRefusal } }
const no = (code: WorkbenchRefusal, message: string): No => ({ kind: 'refused', problem: { code, message } })
const NO_WORKBENCH = no('no_workbench', 'This step of the run has no workbench.')
const OVER = no('over', 'Nobody works on this workbench any more.')

/** Who looks. An access key is no person. */
export interface BenchWatcher { person: string | null; /** Whether they see the values of this run: not when something of it was read with the access of somebody else. */ seesValues: boolean }
/** Whoever wants to work on one. */
export interface BenchTaker extends BenchWatcher { person: string }

/** A repository on the workbench, for people. */
export interface RepositoryNow {
  connection: string
  repository: string
  folder: string
  state: RepositoryState
  checks: ChecksNow
  branch: string | null
  into: string | null
  pullRequest: string | null
  /** Of the page of the pull request on the server. */
  address: string | null
  /** So often the agent has repaired what the checks have found, and so often it may. */
  tries: number
  mostTries: number
  /** Since then it waits for the checks, without a box. */
  waitsSince: Date | null
  why: string | null
  /** The commit on which its folder stands, when it is not on the server (`unsentOf`). */
  unsent: string | null
}

/** A command that is at work, as people see it. */
export interface RunningNow { number: number | null; command: string; folder: string | null; by: string | null; isInBackground: boolean; since: Date; output: string; outputBytes: number }
/** For people. */
export interface WorkbenchNow {
  step: string
  title: string
  image: string
  state: ComputerState
  sites: string[]
  packages: Array<{ from: PackagesFrom; names: string[] }>
  /** Packages that people have allowed for this run. */
  allowed: WorkbenchRow['allowed']
  /** So many addresses and packages were refused. */
  refused: number
  times: number
  acts: number
  commands: number
  mostCommands: number
  activeMs: number
  mostMs: number
  costUsd: string
  mostUsd: string | null
  processors: number
  memoryMb: number
  diskMb: number
  /** Null: nobody can say it, because no box is there. */
  memory: number | null
  bytes: number
  entries: number
  startedAt: Date
  endedAt: Date | null
  keepUntil: Date | null
  /** So long the folder stays after the step, in milliseconds. */
  keepMs: number
  isFolderGone: boolean
  takenBy: string | null
  /** Whoever looks may take it over. */
  mayTake: boolean
  /** Whoever looks may answer the question for which it waits. Not whoever has started the run, for example. */
  mayDecide: boolean
  approvalId: string | null
  /** For what it waits: a package beside the named ones, or an action of the agent, such as a pull request. */
  asksFor: 'package' | 'action' | null
  running: RunningNow[]
  /** The folder in which the next command begins. */
  place: string
  /** What the agent has handed out, by the numbers of the files. */
  files: Array<{ id: string; name: string; size: number }>
  /** Empty: the package names none. */
  repositories: RepositoryNow[]
}
/** An entry of the folder, for people. */
export interface FolderEntryNow { path: string; kind: KeptEntry['kind']; size: number | null; changedAt: Date | null; to: string | null }

/** For so long a person who has taken over may do nothing, before the agent goes on. */
export const QUIET_ON_BENCH_MS = 30 * 60_000

/** So long one durable step waits for the end of a command, before the next one goes on with waiting. */
const SLICE_MS = 90_000
/** So often somebody looks meanwhile whether the work was stopped. */
const LOOK_MS = 4_000
/** A command in the background that ends at once has not begun well. */
const BEGIN_MS = 1_500
/** A box without an act for so long ends by itself. The next act gets another one with the same folder. */
const IDLE_SECONDS = 30 * 60
const PROCESSES = 512
/** So many hosts and packages one event names. */
const MOST_NAMED = 50
const PACKAGES_IN_ONE = 100
/** The biggest file that somebody opens out of the folder. */
const MOST_OPENED = MOST_OF_A_MADE_FILE
/** So many bytes of a file come out of the box with one ask. */
const ONE_READ = 1024 * 1024
const GIVEN = 'given'

const ENDED = 'The workbench of this step is there no more: the step or its run is over.'
const BOX_ENDED = 'The box of the workbench ended in the middle of this command, so nobody knows how far it came. The folder is as it was after the last command that came to its end, and what ran in the background is gone. Look first, and run it again if it is still needed.'
const BEGUN_ANEW = 'The box of the workbench had ended, and you have a new one. Its folder is as it was after your last command. What ran in the background is gone.'
const BY_HAND = 'A person has worked on this workbench with their own hands while you waited, so files can be different from what you know. Look before you go on.'
const LEFT = 'The database came back from a backup, and an operator said that nothing of this step is to be sent now. Go on without commands, or say in your answer what is missing.'
const NOT_LET_IN = 'What it printed holds something that the rules of the area do not let in, so you do not get to read it.'
const NOT_LET_OUT = 'This holds something that the rules of the area do not let out, and commands of this workbench can reach addresses outside. So it was not done.'
const STOPPED = 'A person has stopped the work in the middle of this command, so it was ended. The folder is as the command has left it.'

interface Running { id: string; number: number | null; command: string; folder: string | null; by: string | null; since: string; seconds: number; /** Somebody writes down its end since then. */ settling?: string }
interface AtWork { front: Running | null; jobs: Running[] }
/** What the agent heard last: whoever asks for the same act again hears the same. `signs`: those whose true values were on the workbench. */
/** `restored`: the agent knows what an operator said after this restore. */
interface Told { answers: Array<{ key: string; did: DidOnBench }>; signs: string[]; news: string | null; restored?: string }

export class StoredWorkbenches {
  private readonly made: MadeFiles
  private readonly git: GitOnBench

  constructor(private readonly options: WorkbenchesOptions) {
    this.made = new MadeFiles(options)
    const desk: DeskOfGit = {
      finish: (doing, act) => this.finish(doing, act), fetched: (doing, all) => this.fetched(doing, all), rests: ({ at, row }) => this.restsAt(at, row),
      runs: (doing, command, folder) => this.runs(doing, { do: 'run', command, folder, seconds: null }, false),
      isStopped: async ({ work, call: { scope } }) => (await this.stopOf(scope, work)) !== null,
    }
    this.git = new GitOnBench({ ...options, ...options.git }, desk)
  }

  // --- The step -----------------------------------------------------------------------------------------------------------------------------

  /** Why no agent can work on such a workbench in this area now. Null: nothing is in the way. */
  async whyNot(scope: Pick<RunScope, 'areaId' | 'runId'>, bench: Workbench): Promise<string | null> {
    const { benches, isHere } = this.options
    if (!isHere(scope.areaId)) return 'This area has no workbenches for agents: its settings do not turn them on.'
    if (benches === null) return 'This Runtime has no service that makes sealed boxes with a workbench, and an agent gets none without one.'
    const rules = await this.rulesFor(scope, bench, [])
    return 'problem' in rules ? rules.problem : null
  }

  async begin(scope: RunScope, step: string, { title, mostMs, mostUsd, work, forPerson }: BeginsBench): Promise<void> {
    const { store, clock, keys } = this.options
    const { runId, caseId } = scope
    await store.inArea(scope.areaId, async (tx) => {
      await beginWorkbench(tx, {
        runId, step, caseId, title, image: work.bench.image, mostMs, mostUsd, mostCommands: work.bench.commands ?? USUAL_WORKBENCH.commands, work: work as unknown as JsonObject, forPerson, keepMs: lengthOf(work.bench.keep), startedAt: clock.now(),
      })
      const caseKey = work.repositories?.length ? await openCaseKey(keys, tx, scope) : null
      if (caseKey) await beginRepositories(tx, { ...scope, step }, work.repositories!, caseKey)
    }, 'workbenches.begin')
  }

  /** The step is over: the box goes, and its folder stays for the time that the package says. `isCanceled`: nobody waits for what is at work in it. */
  async end(scope: RunScope, step: string, { isCanceled = false }: { isCanceled?: boolean } = {}): Promise<void> {
    const { store, clock, benches } = this.options
    const at = { ...scope, step }
    const before = await store.inArea(scope.areaId, (tx) => getWorkbench(tx, scope.runId, step), 'workbenches.end')
    if (before === null || before.endedAt !== null) return
    if (before.times > 0 && benches !== null && !isCanceled) {
      await this.settles(at, before, { isForced: true })
      await this.looksOnceMore(at, before, scope)
    }
    // also one that is only on its way yet
    const box = this.boxOf(at, before)
    await benches?.close(box)
    await this.change(at, async (tx, row) => {
      if (row.endedAt !== null) return
      if (row.takenBy !== null) await this.gives(tx, scope, row, 'over')
      waits(row, clock.now())
      const keepUntil = row.entries === 0 ? null : new Date(clock.now().getTime() + row.keepMs)
      await this.write(tx, scope, `workbench.ended:${step}:${row.acts}:${row.times}`, SYSTEM, { type: 'workbench.ended', v: 1, step, acts: row.acts, times: row.times, entries: row.entries, bytes: row.bytes, keptUntil: keepUntil?.toISOString() ?? null })
      Object.assign(row, { endedAt: clock.now(), approvalId: null, box: null, begun: null, running: null, keepUntil, ...(row.entries === 0 && { folderGoneAt: clock.now() }) })
    })
    // somebody can have asked for it a moment ago, and from now on nobody does
    if (before.box === null) await benches?.close(box)
  }

  /** Before the box goes: what the agent has changed in a repository and nobody has pushed. */
  private async looksOnceMore(at: BenchPlace, { box }: WorkbenchRow, scope: RunScope): Promise<void> {
    const { store, keys } = this.options
    if (box === null) return
    const { caseKey, all } = await store.inArea(at.areaId, async (tx) => {
      const caseKey = await openCaseKey(keys, tx, scope)
      return { caseKey, all: await repositoriesOf(tx, at, caseKey) }
    }, 'workbenches.repositories')
    if (caseKey === null || all.every(({ base }) => base === null)) return
    const heads = await this.git.heads({ box, signal: AbortSignal.timeout(30_000) }, all, { withFiles: true }).catch(() => null)
    if (heads !== null) await store.inArea(at.areaId, (tx) => this.hearsOf(tx, at, caseKey, [], heads), 'workbenches.repositories')
  }

  /** The run was canceled. What was open is closed at once. */
  async endAll(areaId: string, runId: string): Promise<void> {
    const { run, open } = await this.options.store.inArea(areaId, async (tx) => ({ run: await holdRun(tx, runId), open: await listWorkbenches(tx, runId) }), 'workbenches.end_all')
    if (!run) return
    for (const { step, endedAt } of open) if (endedAt === null) await this.end({ areaId, runId, caseId: run.caseId, releaseDigest: run.releaseDigest }, step, { isCanceled: true })
  }

  /**
   * Somebody has stopped something in this area. A command that is at work sees that itself, and here the boxes go on which nothing is at work: a stop can
   * last for days. The next act of each gets another one with the same folder.
   */
  async rest(areaId: string): Promise<number> {
    const { store, benches } = this.options
    if (benches === null) return 0
    let rested = 0
    for (const { runId, step } of await store.inArea(areaId, listOpenWorkbenches, 'workbenches.open')) {
      const row = await store.inArea(areaId, (tx) => getWorkbench(tx, runId, step), 'workbenches.row')
      if (row === null || row.endedAt !== null || row.box === null || row.begun !== null || row.takenBy !== null) continue
      if (!(await this.stopOf({ areaId, runId }, workOf(row)))) continue
      await this.restsAt({ areaId, runId, step }, row)
      rested++
    }
    return rested
  }

  /** The box goes, and the next act gets another one with the same folder. The clock stands still until then. */
  private async restsAt(at: BenchPlace, row: WorkbenchRow): Promise<void> {
    const { benches, clock } = this.options
    if (row.box !== null) {
      await this.settles(at, row, { isForced: true })
      await benches?.close(this.boxOf(at, row))
    }
    await this.change(at, (_tx, now) => {
      // a command that began meanwhile has another box
      if (now.begun === null && now.box === row.box) now.box = null
      waits(now, clock.now())
    })
  }

  /** Whoever has stopped a connection over which the work reaches something has stopped the work. */
  private async stopOf({ areaId, runId }: Pick<RunScope, 'areaId' | 'runId'>, { workflowId, agentId, bench, repositories = [] }: WorkOnBench, place?: StopPlace): Promise<Stop | null> {
    const { stops } = this.options
    const about = { areaId, runId, workflowId, agentId }
    const accounts = repositories.length === 0 ? null : await this.git.accountsOf({ areaId, runId }, { agentId })
    const ofServers = repositories.flatMap(({ connection }) => [connection, accounts!.get(connection) ?? connection])
    const [first, ...others] = new Set([...(bench.network ? [bench.network.connection] : []), ...ofServers])
    for (const connection of others) if (await stops.covering({ ...about, connection })) return stops.covering({ ...about, connection }, place)
    return stops.covering({ ...about, ...(first !== undefined && { connection: first }) }, place)
  }

  /** Deletes the folders whose time is over. Returns how many. */
  async cleanUp(areaId: string): Promise<number> {
    const { store, objects, clock } = this.options
    let count = 0
    for (;;) {
      const now = clock.now()
      const due = await store.inArea(areaId, (tx) => listFoldersDue(tx, now), 'workbenches.due')
      if (due.length === 0) return count
      for (const { runId, step } of due) {
        const at = { areaId, runId, step }
        // the bytes first: when this ends in the middle, the next time finds the folder still due
        await BenchFolder.forget(objects, at)
        await store.inArea(areaId, async (tx) => {
          const run = await holdRun(tx, runId)
          if (!(await forgetFolder(tx, { runId, step }, now)) || !run) return
          await this.write(tx, { areaId, runId, caseId: run.caseId, releaseDigest: run.releaseDigest }, `workbench.folder_deleted:${step}:${now.toISOString()}`, SYSTEM, { type: 'workbench.folder_deleted', v: 1, step })
        }, 'workbenches.forget')
        count++
      }
    }
  }

  /** The files that the agent has handed out on it. */
  filesOf({ areaId, runId }: RunScope, step: string): Promise<string[]> {
    return this.options.store.inArea(areaId, (tx) => filesOfComputer(tx, { runId, field: benchSignal(step), keys: [step] }), 'workbenches.files')
  }

  // --- An act of the agent --------------------------------------------------------------------------------------------------------------------

  async act(call: BenchCallOf, signal: AbortSignal): Promise<DidOnBench> {
    const { store, clock } = this.options
    const { scope, step, key, wanted } = call
    const from = performance.now()
    const ms = () => Math.round(performance.now() - from)
    const at = { ...scope, step }
    let row = await store.inArea(scope.areaId, (tx) => getWorkbench(tx, scope.runId, step), 'workbenches.row')
    if (row === null) {
      await this.begin(scope, step, call.begins)
      row = (await store.inArea(scope.areaId, (tx) => getWorkbench(tx, scope.runId, step), 'workbenches.row'))!
    }
    if (row.endedAt !== null) return { is: 'failed', code: 'no_workbench', message: ENDED, ms: ms() }
    const isBegun = row.begun === key || row.begun === lost(key)
    const stop = await this.stopOf(scope, workOf(row), { scope, step: key, again: call.isAgain === true })
    if (stop && !isBegun) {
      await this.settles(at, row, { isForced: true })
      if (row.box !== null) await this.options.benches?.close(this.boxOf(at, row))
      await this.change(at, (_tx, now) => waits(now, clock.now()))
      return { is: 'stopped', stopId: stop.stopId, ms: ms() }
    }
    if (row.takenBy !== null && !isBegun) {
      if (clock.now().getTime() - (row.handAt ?? row.takenAt!).getTime() < QUIET_ON_BENCH_MS) return { is: 'taken', ms: ms() }
      await this.settles(at, row, { isForced: true })
      await this.change(at, async (tx, now) => void (now.takenBy !== null && (await this.gives(tx, scope, now, 'quiet'))))
    }
    try {
      if (wanted.do === 'ask_for_package' || wanted.do === 'read_checks' || wanted.do === 'prepare_answer') {
        const asking = await this.without(call, at, signal, ms)
        if ('is' in asking) return { ...asking, ms: ms() }
        return wanted.do === 'ask_for_package' ? await this.asked(asking, wanted) : ((asking.told.answers.find((one) => one.key === key)?.did) ?? this.git.does(asking, wanted))
      }
      const doing = await this.opens(call, at, signal, ms)
      if ('is' in doing) return { ...doing, ms: ms() }
      const before = doing.told.answers.find((one) => one.key === key)
      if (before) return { ...before.did, ms: ms() }
      const fetching = await this.git.fetches(doing)
      if (fetching !== null) return fetching
      const did = isOfGit(wanted) ? await this.git.does(doing, wanted) : await this.does(doing, wanted, stop !== null)
      if (did.is !== 'over' || !stop) return did
      // its end is in the record, and the agent hears it when the work goes on
      await this.options.benches!.close(doing.box)
      await this.change(at, (_tx, now) => waits(now, clock.now()))
      return { is: 'stopped', stopId: stop.stopId, ms: ms() }
    } catch (error) {
      // the place of a password does not answer now
      if (error instanceof SecretUnreadable) return { is: 'later', why: 'away', message: error.message, ms: ms() }
      if (error instanceof FolderGone) return { is: 'failed', code: 'no_workbench', message: 'The folder of this workbench is not there any more, so nobody can go on with it.', ms: ms() }
      // the box has ended meanwhile. The next try begins another one
      if (isFolderLost(error)) return { is: 'later', why: 'away', message: error.message, ms: ms() }
      throw error
    }
  }

  private async does(doing: Doing, wanted: Exclude<WantedOnBench, { do: 'ask_for_package' } | WantedOfGit>, isStopped: boolean): Promise<DidOnBench> {
    switch (wanted.do) {
      case 'run': return this.runs(doing, wanted, isStopped)
      case 'start': return this.starts(doing, wanted)
      case 'look_at': return this.looksAt(doing, wanted)
      case 'stop': return this.stopsOne(doing, wanted)
      case 'read': return this.reads(doing, 'read', wanted.path, { do: 'read', path: '', from: wanted.from, lines: wanted.lines, most: 60_000 }, null)
      case 'list': return this.reads(doing, 'list', wanted.path, { do: 'list', depth: wanted.depth, most: 500 }, null)
      case 'find': return this.reads(doing, 'find', wanted.path, { do: 'find', ...(wanted.isPattern && { pattern: true }), ...(wanted.anyCase && { any_case: true }) }, wanted)
      case 'write': return this.writes(doing, 'write', wanted.path, wanted.content, null, false)
      case 'change': return this.writes(doing, 'change', wanted.path, wanted.text, wanted.old, wanted.all)
      case 'bring_in': return this.bringsIn(doing, wanted.files)
      case 'hand_out': return this.handsOut(doing, wanted.paths)
    }
  }

  // --- Commands -----------------------------------------------------------------------------------------------------------------------------

  /** The command is at work in the box, or why it is not. `isAsked`: another program has told the box already, or was about to. */
  private async begins(doing: Doing, { command, folder, seconds, isInBackground }: { command: string; folder: string | null; seconds: number; isInBackground: boolean }): Promise<{ seconds: number; out: Out } | DidOnBench> {
    const { at, box, row, call: { key }, signal } = doing
    const benches = this.options.benches!
    const act = isInBackground ? 'start' : 'run'
    if (row.begun === lost(key)) return this.finish(doing, { act, on: command, folder, end: 'gone', says: BOX_ENDED, isKept: false })
    const isAsked = row.begun === key
    const left = Math.floor((row.mostMs - activeMsOf(row, this.options.clock.now())) / 1000)
    if (!isAsked) {
      if (row.commands >= row.mostCommands) return this.refuses(doing, act, command, `You have used all ${row.mostCommands} commands of this work. Hand out what is finished, and give your answer.`)
      if (left < 1) return this.refuses(doing, act, command, 'The time of this work is over. Hand out what is finished, and give your answer.')
    }
    const out = await this.out(doing, command)
    if ('refusal' in out) return this.refuses(doing, act, command, out.refusal, out.notes)
    if (!isAsked && doing.rules.sites.length > 0) {
      const word = await this.afterRestore(doing, act, out.shown)
      if (word !== null) return word
    }
    const most = Math.max(1, Math.min(seconds, left))
    if (!isAsked) {
      const running: Running = { id: key, number: row.commands + 1, command: out.shown, folder, by: null, since: this.options.clock.now().toISOString(), seconds: most }
      doing.row = await this.change(at, (_tx, now) => {
        const work = this.atWork(at, doing.caseKey, now)
        Object.assign(now, { begun: key, commands: now.commands + 1, running: closed(at, 'running', doing.caseKey, JSON.stringify(isInBackground ? { ...work, jobs: [...work.jobs, running] } : { ...work, front: running })) })
      })
    }
    const said = await benches.ask(box, key, { do: 'run', id: key, seconds: most, ...(folder !== null && { folder }), ...(isInBackground && { background: true }) }, new TextEncoder().encode(out.goes), signal)
    if (said.kind === 'away') return { is: 'later', why: 'away', message: said.why, ms: doing.ms() }
    if (said.kind === 'gone') return this.finish(doing, { act, on: out.shown, folder, end: 'gone', says: BOX_ENDED, isKept: false, notes: out.notes })
    // it did not begin, so it does not count
    if (said.is === 'no') return this.finish(doing, { act, on: out.shown, folder, end: 'failed', says: said.why, isKept: false, notes: out.notes, isUncounted: true })
    return { seconds: most, out }
  }

  /**
   * The database came back from a backup. What the commands of this step have sent since the copy, nobody here knows, and the agent would send it again.
   * So an operator looks once, before the first command that could. Null: there was no restore, or this command goes on.
   */
  private async afterRestore(doing: Doing, act: 'run' | 'start', command: string): Promise<DidOnBench | null> {
    const { call: { scope }, at, row, rules, told } = doing
    const { store, clock, operators } = this.options
    const restore = await store.inArea(scope.areaId, (tx) => getRecoveryOfRun(tx, scope.runId), 'workbenches.restore')
    if (restore === null || told.restored === restore.id) return null
    const word = await operators.ask({
      scope, requestKey: `workbench:${at.step}`, recoveryId: restore.id, action: `${row.title}: commands that can send something`, key: rules.sites, saw: 'unclear', why: 'Nobody can look at these sites for what a command has sent there.',
    })
    if (word.kind === 'waits') {
      await this.change(at, (_tx, now) => waits(now, clock.now()))
      return { is: 'operators', questionId: word.questionId, ms: doing.ms() }
    }
    if (word.kind === 'do_it') return null
    // whoever says that it is not to be done says so of every command that could send something
    if (word.kind === 'leave_it') return this.refuses(doing, act, command, LEFT)
    return this.finish(doing, { act, on: command, end: 'refused', says: 'This was not run. The database came back from a backup, so commands of yours may have run already that you do not know of. An operator has looked. Go on from what they wrote, and do not send again what is there.', quote: { before: 'They wrote:', source: 'the operator', text: word.where }, isKept: false, restored: restore.id })
  }

  private async runs(doing: Doing, { command, folder, seconds }: Extract<WantedOnBench, { do: 'run' }>, isStopped: boolean): Promise<DidOnBench> {
    const { at, box, call: { scope, key }, work, signal } = doing
    const { store } = this.options
    const most = work.bench.command_seconds ?? USUAL_WORKBENCH.command_seconds
    const begun = await this.begins(doing, { command, folder, seconds: Math.min(seconds ?? most, most), isInBackground: false })
    if ('is' in begun) return begun
    const { out } = begun
    const until = performance.now() + SLICE_MS
    let stopped = isStopped
    if (stopped) await this.ends(box, key)
    for (;;) {
      const look = await this.look1(box, key, { wait: LOOK_MS }, signal)
      if (look.kind === 'away') return { is: 'later', why: 'away', message: look.why, ms: doing.ms() }
      if (look.kind === 'gone') return this.finish(doing, { act: 'run', on: out.shown, folder, end: 'gone', says: BOX_ENDED, isKept: false, notes: out.notes })
      if (!look.running) return this.finish(doing, { act: 'run', on: out.shown, folder: folder === null ? doing.row.place : wholeName(folder), end: stopped ? 'stopped' : look.why === 'stopped' ? 'stopped' : look.why !== null || look.code !== 0 ? 'failed' : 'done', says: stopped ? STOPPED : null, look, seconds: begun.seconds, isKept: true, notes: out.notes, number: this.atWork(at, doing.caseKey, doing.row).front?.number ?? null })
      if (stopped) continue
      const now = await store.inArea(scope.areaId, (tx) => getWorkbench(tx, scope.runId, at.step), 'workbenches.row')
      if (now === null || now.endedAt !== null) return { is: 'failed', code: 'no_workbench', message: ENDED, ms: doing.ms() }
      if (await this.stopOf(scope, work)) {
        stopped = true
        await this.ends(box, key)
        continue
      }
      if (performance.now() >= until) return { is: 'runs', ms: doing.ms() }
    }
  }

  private async starts(doing: Doing, { command, folder }: Extract<WantedOnBench, { do: 'start' }>): Promise<DidOnBench> {
    const { at, box, call: { key }, signal } = doing
    const begun = await this.begins(doing, { command, folder, seconds: 86_400, isInBackground: true })
    if ('is' in begun) return begun
    const number = this.atWork(at, doing.caseKey, doing.row).jobs.find(({ id }) => id === key)?.number ?? null
    const look = await this.look1(box, key, { wait: BEGIN_MS }, signal)
    const about = { act: 'start' as const, on: begun.out.shown, folder: folder === null ? doing.row.place : wholeName(folder), notes: begun.out.notes, number, seconds: begun.seconds, isKept: true }
    if (look.kind === 'away') return { is: 'later', why: 'away', message: look.why, ms: doing.ms() }
    if (look.kind === 'gone') return this.finish(doing, { ...about, end: 'gone', says: BOX_ENDED, isKept: false })
    return this.finish(doing, { ...about, look, end: look.running ? 'runs' : look.code === 0 && look.why === null ? 'done' : 'failed', says: null })
  }

  /** The command with this number that was started in the background. */
  private job({ at, caseKey, row }: Doing, number: number): Running | null {
    return this.atWork(at, caseKey, row).jobs.find((one) => one.number === number) ?? null
  }
  private async looksAt(doing: Doing, { command, waitMs }: Extract<WantedOnBench, { do: 'look_at' }>): Promise<DidOnBench> {
    const job = this.job(doing, command)
    const on = String(command)
    if (job === null) return this.finish(doing, { act: 'look_at', on, end: 'failed', says: `No command with the number ${command} runs in the background.`, isKept: false })
    const look = await this.look1(doing.box, job.id, { ...(waitMs > 0 && { wait: waitMs }) }, doing.signal)
    if (look.kind === 'away') return { is: 'later', why: 'away', message: look.why, ms: doing.ms() }
    if (look.kind === 'gone') return this.finish(doing, { act: 'look_at', on, end: 'gone', says: BOX_ENDED, isKept: false })
    return this.finish(doing, { act: 'look_at', on, look, number: command, seconds: job.seconds, end: look.running ? 'runs' : look.why === 'stopped' ? 'stopped' : look.code === 0 && look.why === null ? 'done' : 'failed', says: null, isKept: true, over: look.running ? null : job.id })
  }
  private async stopsOne(doing: Doing, { command }: Extract<WantedOnBench, { do: 'stop' }>): Promise<DidOnBench> {
    const job = this.job(doing, command)
    const on = String(command)
    if (job === null) return this.finish(doing, { act: 'stop', on, end: 'failed', says: `No command with the number ${command} runs in the background.`, isKept: false })
    await this.ends(doing.box, job.id)
    const look = await this.look1(doing.box, job.id, { wait: 5_000 }, doing.signal)
    if (look.kind === 'away') return { is: 'later', why: 'away', message: look.why, ms: doing.ms() }
    if (look.kind === 'gone') return this.finish(doing, { act: 'stop', on, end: 'gone', says: BOX_ENDED, isKept: false })
    return this.finish(doing, { act: 'stop', on, look, number: command, seconds: job.seconds, end: 'done', says: null, isKept: true, over: job.id })
  }

  private async ends(box: string, id: string): Promise<void> {
    await this.options.benches!.ask(box, `${id}/stop`, { do: 'stop', id, why: 'stopped' })
  }

  private async look1(box: string, id: string, { wait, most }: { wait?: number; most?: number }, signal?: AbortSignal): Promise<Looked | Exclude<BenchAnswer, { kind: 'said' }>> {
    const said = await this.options.benches!.ask(box, `${id}/look`, { do: 'look', id, ...(wait !== undefined && { wait }), ...(most !== undefined && { most }) }, undefined, signal)
    if (said.kind !== 'said') return said
    // the box knows no such command: it is not the one that was told of it
    if (said.is === 'no') return { kind: 'gone', why: said.why ?? '' }
    return { kind: 'look', ...(said.head as unknown as BenchLook), body: said.body }
  }

  // --- Files --------------------------------------------------------------------------------------------------------------------------------

  private async reads(doing: Doing, act: 'read' | 'list' | 'find', path: string | null, ask: Extract<Parameters<Benches['ask']>[2], { do: 'read' | 'list' | 'find' }>, search: Extract<WantedOnBench, { do: 'find' }> | null): Promise<DidOnBench> {
    const { box, call: { key }, signal } = doing
    // what is looked for goes no farther than into the box, but a sign has to be the true value there
    const known = await this.known(doing, [path ?? '', search?.name ?? '', search?.text ?? ''])
    const [at, name, text] = known.value as [string, string, string]
    const on = [path, search?.name, search?.text].filter((one) => one).join('  ') || null
    const said = await this.options.benches!.ask(box, key, { ...ask, ...(at !== '' && { path: at }), ...(name !== '' && { name }) } as typeof ask, text === '' ? undefined : new TextEncoder().encode(text), signal)
    const other = this.notSaid(doing, said)
    if (other) return other
    const { is, why, head, body } = said as Extract<BenchAnswer, { kind: 'said' }>
    if (is === 'no') return this.finish(doing, { act, on, end: 'failed', says: why, isKept: false })
    const found = new TextDecoder().decode(body)
    const { from, to, lines, encoding, cut, count, path: named } = head as { from?: number; to?: number; lines?: number; encoding?: string; cut?: boolean; count?: number; path?: string }
    const says = act === 'read'
      ? `${named ?? path}, lines ${from} to ${to} of ${lines}.${to! < lines! ? ` Read on from line ${to! + 1}.` : ''}${encoding === 'utf-8' ? '' : ` It is written in ${encoding}.`}`
      : act === 'list' ? `${named ?? path ?? '/work'}: ${count === 0 ? 'nothing lies there.' : cut ? 'these are the first ones, and there are more. List a folder in it.' : `${count} ${count === 1 ? 'entry' : 'entries'}.`}`
      : count === 0 ? 'Nothing was found.' : `${count} ${count === 1 ? 'hit' : 'hits'}.${cut ? ' There can be more. Look in one folder, or for something more exact.' : ''}`
    return this.finish(doing, { act, on, end: 'done', says, output: found, isKept: false })
  }

  /** `old`: the text in whose place this one comes. Null: it is the whole file. */
  private async writes(doing: Doing, act: 'write' | 'change', path: string, text: string, old: string | null, all: boolean): Promise<DidOnBench> {
    const { box, call: { key }, signal } = doing
    const out = await this.out(doing, text)
    if ('refusal' in out) return this.refuses(doing, act, path, out.refusal, out.notes)
    const known = await this.known(doing, [path, old ?? ''])
    const [at, before] = (known.value as string[]).map((one) => new TextEncoder().encode(one)) as [Uint8Array, Uint8Array]
    const body = act === 'write' ? new TextEncoder().encode(out.goes) : Buffer.concat([before, new TextEncoder().encode(out.goes)])
    const to = new TextDecoder().decode(at)
    const said = await this.options.benches!.ask(box, key, act === 'write' ? { do: 'write', path: to } : { do: 'change', path: to, old: before.length, ...(all && { all }) }, body, signal)
    const other = this.notSaid(doing, said)
    if (other) return other
    const { is, why, head } = said as Extract<BenchAnswer, { kind: 'said' }>
    if (is === 'no') return this.finish(doing, { act, on: path, with: out.shown, end: 'failed', says: why, isKept: false, notes: out.notes })
    const { path: named, isNew, times, line } = head as { path?: string; isNew?: boolean; times?: number; line?: number }
    const says = act === 'write' ? `${named ?? path} is ${isNew ? 'written' : 'written anew'}: ${sizeWords(body.length)}.` : `${named ?? path} is changed${times! > 1 ? ` at ${times} places` : ` at line ${line}`}.`
    return this.finish(doing, { act, on: path, with: out.shown, end: 'done', says, isKept: true, notes: out.notes })
  }

  private async bringsIn(doing: Doing, numbers: readonly string[]): Promise<DidOnBench> {
    const given = await this.gives1(doing, numbers)
    if ('is' in given) return given
    const { paths, left, notes } = given
    const says = [...(paths.length > 0 ? [`In the folder now: ${paths.map(({ path }) => `/work/${path}`).join(', ')}.`] : []), ...left].join(' ')
    return this.finish(doing, { act: 'bring_in', on: numbers.join(', '), end: paths.length === numbers.length ? 'done' : paths.length > 0 ? 'failed' : 'refused', says, isKept: paths.length > 0, notes, files: paths.map(({ id }) => id) })
  }

  /** Files of the case in `/work/given`. Those that the rules do not let out stay away, when commands could send them. */
  private async gives1(doing: Doing, numbers: readonly string[]): Promise<{ paths: Array<{ id: string; path: string }>; left: string[]; notes: ContentNote[] } | DidOnBench> {
    const { box, call: { scope, key }, work, rules, signal } = doing
    const { content, filesToSend, benches } = this.options
    const found = await filesToSend.of(scope, numbers, 'to work here')
    const [paths, left, notes, taken]: [Array<{ id: string; path: string }>, string[], ContentNote[], Set<string>] = [[], [], [], new Set()]
    for (const [nth, id] of numbers.entries()) {
      const file = found.get(id)
      if (!file) {
        left.push(`There is no file with the number ${startOf(id, 100)} in this case.`)
        continue
      }
      if (isHiddenFromAgents(file)) {
        left.push(`"${file.name}" was opened with a key of the area, and the package lets no agent read it. So it is not here.`)
        continue
      }
      if (sends(rules)) {
        const checked = await checkedFile({ content, filesToSend }, scope, { field: 'file', file, isOpened: true, rules: await filesToSend.rulesFor(scope) }, { run: scope.runId, workflow: work.workflowId, agent: work.agentId }, signal)
        notes.push(checked)
        if (checked.verdict !== 'pass') {
          left.push(`"${file.name}" holds something that the rules of the area do not let out, and commands of this workbench can reach addresses outside. So it is not here.`)
          continue
        }
      }
      const path = `${GIVEN}/${ownName(fileName(file.name) ?? `file-${nth + 1}`, taken)}`
      let [first, held]: [boolean, Uint8Array] = [true, new Uint8Array(0)]
      const put = async (bytes: Uint8Array, last: boolean): Promise<BenchAnswer> => {
        const said = await benches!.ask(box, `${key}/given/${nth}`, { do: 'put', path, first, last }, bytes, signal)
        first = false
        return said
      }
      let said: BenchAnswer | null = null
      for await (const piece of file.read(signal)) {
        held = Buffer.concat([held, piece])
        while (held.length > ONE_READ && (said === null || (said.kind === 'said' && said.is === 'done'))) {
          said = await put(held.subarray(0, ONE_READ), false)
          held = held.subarray(ONE_READ)
        }
        if (said !== null && !(said.kind === 'said' && said.is === 'done')) break
      }
      if (said === null || (said.kind === 'said' && said.is === 'done')) said = await put(held, true)
      const other = this.notSaid(doing, said)
      if (other) return other
      if (said.kind === 'said' && said.is === 'no') left.push(`"${file.name}" could not be put into the folder. ${said.why ?? ''}`.trim())
      else paths.push({ id, path })
    }
    return { paths, left, notes }
  }

  /** Files of the folder become files of the case, after the same look as every file that comes from outside. */
  private async handsOut(doing: Doing, paths: readonly string[]): Promise<DidOnBench> {
    const { box, at, call: { scope, key }, work, signal } = doing
    const { benches, content, store } = this.options
    const [handed, left, notes, events]: [WroteFile[], string[], ContentNote[], Array<[string, RunEvent]>] = [[], [], [], []]
    for (const path of paths) {
      const known = await this.known(doing, [path])
      const [real] = known.value as [string]
      const pieces: Uint8Array[] = []
      let [size, read, why]: [number, number, string | null] = [Infinity, 0, null]
      while (read < size && why === null) {
        const said = await benches!.ask(box, `${key}/hand_out`, { do: 'bytes_of', path: real, at: read, most: ONE_READ }, undefined, signal)
        const other = this.notSaid(doing, said)
        if (other) return other
        const { is, why: whyNot, head, body } = said as Extract<BenchAnswer, { kind: 'said' }>
        if (is === 'no') why = whyNot ?? 'It cannot be read.'
        else {
          size = Number(head.size)
          if (size > MOST_OF_A_MADE_FILE) why = `It is larger than ${MOST_OF_A_MADE_FILE / 1024 / 1024} MB. Hand out a smaller part of it, or pack it.`
          else if (body.length === 0 && read < size) why = 'It became shorter while it was read. A command still writes it.'
          read += body.length
          pieces.push(body)
        }
      }
      if (why === null && size === 0) why = 'It is empty.'
      if (why !== null) {
        left.push(`"${path}" was not handed out. ${why}`)
        continue
      }
      const file = hidden(known, { output: '', errors: '', files: [{ name: path.replace(/^(?:\/work\/|\.\/)+/, ''), bytes: Buffer.concat(pieces) }] }).files[0]!
      const { shown, note } = await checkOut(content, scope, { output: '', errors: '', files: [file] }, signal)
      if (note) notes.push(note as unknown as ContentNote)
      if (shown === null) {
        left.push(`"${path}" was not handed out: it holds something that the rules of the area do not let in.`)
        continue
      }
      const opened = markOf(doing.told.signs.filter((sign) => sign.startsWith('[readable ')))
      const made: Made = await this.made.add({ scope, agentId: work.agentId, step: at.step, requestKey: key, ...(opened && { opened }) }, shown.files[0]!, { isAsked: true, most: 50 })
      if (made.kind !== 'made') {
        left.push(`"${path}" was not handed out: it ${made.kind === 'not_made' ? made.why : 'has a name that no file can have'}.`)
        continue
      }
      const row = (await store.inArea(scope.areaId, (tx) => getFile(tx, made.id), 'workbenches.file'))!
      handed.push({ id: made.id, name: made.name, size: made.size, digest: made.digest, version: row.version ?? 1, isNew: true, isTold: false })
      events.push([`file.made:${made.id}`, { type: 'file.made', v: 1, step: at.step, requestKey: key, file: made.id, name: made.name, mediaType: made.type, size: made.size, digest: made.digest, lookedBy: made.lookedBy, replaces: made.replaces }])
    }
    const says = [...handed.map(({ id, name }) => `"${name}" is a file of the case now, with the number ${id}.`), ...left].join('\n')
    return this.finish(doing, { act: 'hand_out', on: paths.join(', '), end: left.length === 0 ? 'done' : 'failed', says, isKept: false, notes, wrote: handed, files: handed.map(({ id }) => id), events })
  }

  // --- A package that is not on the list ---------------------------------------------------------------------------------------------------------

  private async asked(doing: Doing, { from, name, why }: Extract<WantedOnBench, { do: 'ask_for_package' }>): Promise<DidOnBench> {
    const { at, call: { scope, key, approvalId }, work, row } = doing
    const { store, clock, approvals } = this.options
    const { areaId, runId } = scope
    const before = doing.told.answers.find((one) => one.key === key)
    if (before) return { ...before.did, ms: doing.ms() }
    const act = 'ask_for_package' as const
    const on = `${name} (${from})`
    const input: JsonObject = { from, name, why }
    const actionId = `workbench:${work.stepId}`
    const digest = approvalDigest({ scope, actionId, input, amount: null, seen: [] })
    if (approvalId !== undefined) {
      const used = await approvals.use({ areaId, approvalId, runId, requestKey: key, digest })
      if (used.kind === 'open') return { is: 'asks', approvalId, ms: doing.ms() }
      if (used.kind !== 'ok') {
        const { says, wrote } = whyNotGiven(used.kind === 'again' ? { code: 'withdrawn', message: used.message } : used.problem)
        return this.finish(doing, { act, on, with: why, end: 'refused', says: `${says} So it cannot be loaded. Go on without it, or say in your answer that it is missing.`, ...(wrote && { quote: { before: 'They wrote:', source: 'the person who said no', text: wrote } }), isKept: false, approvalId })
      }
      return this.finish(doing, { act, on, with: why, end: 'done', says: `A person has allowed it for this run. Load it now with "${HOW_TO_LOAD[from]}".`, isKept: false, approvalId, allows: { from, name } })
    }
    const refuse = (says: string) => this.refuses(doing, act, on, says)
    const problem = name.includes('*') ? 'Name one package.' : packageNameProblem(from, name)
    if (problem !== null) return refuse(problem)
    const { network } = work.bench
    const allowed = await store.inArea(areaId, (tx) => allowedInRun(tx, runId), 'workbenches.allowed')
    const settings = network && (await this.settingsOf(scope, network.connection))
    if (!settings || 'problem' in settings) return refuse(settings?.problem ?? 'This workbench loads no packages.')
    const only = packagesOfArea(settings.row, from)
    if (only === undefined) return refuse(`The area names no place from which packages of ${from} come. So nobody can allow it.`)
    if (!isPackageOf(from, name, only)) return refuse('The area does not allow this package to anybody. So nobody is asked. Go on without it.')
    if (allowed.some((one) => one.from === from && samePackage(from, one.name) === samePackage(from, name)) || isPackageOf(from, name, network!.packages?.[from] ?? [])) return this.finish(doing, { act, on, with: why, end: 'done', says: `You may load it already. Use "${HOW_TO_LOAD[from]}".`, isKept: false })
    if (work.ask === null) return refuse('In this step nobody can be asked. Go on without it.')
    const excluded = await store.inArea(areaId, async (tx) => [...new Set([...(await startersOf(tx, runId)), ...(row.forPerson === null ? [] : [row.forPerson])])], 'workbenches.starters')
    const asked = await approvals.ask({
      scope, requestKey: key, digest, actionId, input, title: titleOfAsked(row.title, from, name), amount: null, effect: 'final', observationIds: [], askedBy: actionId, excluded, twoPeople: false, people: peopleOf(work.ask, approvals, areaId, clock.now()),
      workbench: { step: at.step, from, name, why },
    })
    await this.finish(doing, { act, on, with: why, end: 'asks', says: null, isKept: false, approvalId: asked.approvalId, waitsFor: asked.approvalId })
    return { is: 'asks', approvalId: asked.approvalId, ms: doing.ms() }
  }

  // --- What goes in and what comes out -------------------------------------------------------------------------------------------------------------

  /** A text with the true values, as the rules of the area and of the connection let it go. */
  private async out(doing: Doing, text: string): Promise<Out | { refusal: string; notes: ContentNote[] }> {
    const { content } = this.options
    const { call: { scope }, rules, hides, work, signal } = doing
    const where = { areaId: scope.areaId, caseId: scope.caseId }
    const notes: ContentNote[] = []
    let shown = text
    if (sends(rules)) {
      const { value, ...note } = await content.check({ ...where, place: 'to_system', value: text, about: { run: scope.runId, workflow: work.workflowId, agent: work.agentId } }, signal)
      notes.push(note)
      if (note.verdict !== 'pass') return { refusal: NOT_LET_OUT, notes }
      shown = value
    }
    const goes = (await this.known(doing, [shown])).value[0] as string
    if (sends(rules)) {
      const { found } = await content.check({ ...where, place: 'to_system', hides, onlyHere: true, value: goes }, signal)
      if (found.length > 0) return { refusal: 'It holds something that this connection never tells anybody outside, such as a card number, a bank account, an email address or a key. So it was not done.', notes }
    }
    return { goes, shown, notes }
  }

  /** With the true values in place of the signs. What comes out of the workbench gets the signs again, also those of earlier acts. */
  private async known(doing: Doing, texts: string[]): Promise<Known<Json[]>> {
    for (const { sign } of signsIn(JSON.stringify(texts))) if (!doing.told.signs.includes(sign)) doing.told.signs.push(sign)
    const known = await knownValues(this.options.content, doing.call.scope, [...texts, doing.told.signs] as Json[], KINDS_FOR_AGENTS)
    return known as Known<Json[]>
  }

  /** A text of the workbench, as the rules of the area let it in. Null: they do not. */
  private async in({ call: { scope }, work, told, signal }: Pick<Doing, 'work' | 'told' | 'signal'> & { call: Pick<BenchCallOf, 'scope'> }, texts: Readonly<Record<string, string>>): Promise<{ texts: Record<string, string> | null; note: ContentNote }> {
    const { content } = this.options
    const known = await knownValues(content, scope, told.signs as Json, KINDS_FOR_AGENTS)
    const { value, ...note } = await content.check({ areaId: scope.areaId, caseId: scope.caseId, place: 'from_outside', value: known.hide({ ...texts } as JsonObject), about: { run: scope.runId, workflow: work.workflowId, agent: work.agentId } }, signal)
    return { texts: note.verdict === 'pass' ? (value as Record<string, string>) : null, note }
  }

  private notSaid(doing: Doing, said: BenchAnswer): DidOnBench | null {
    // nothing is lost by that: the next try does it in another box, with the folder as it was before
    return said.kind === 'said' ? null : { is: 'later', why: 'away', message: said.why, ms: doing.ms() }
  }
  private refuses(doing: Doing, act: WorkbenchDoes, on: string, says: string, notes: ContentNote[] = []): Promise<DidOnBench> {
    return this.finish(doing, { act, on, end: 'refused', says, isKept: false, notes })
  }

  // --- The end of an act ------------------------------------------------------------------------------------------------------------------------

  /** Keeps what is new in the folder, writes down what came of the act, and says it to the agent. */
  private async finish(doing: Doing, act: Finished): Promise<DidOnBench> {
    const { call: { scope, key }, at, box, row, folder, caseKey, signal } = doing
    const { store, benches, clock } = this.options
    const { end, look = null, number = null, isKept, notes = [], events = [], wrote = [], waitsFor = null } = act
    const net = benches === null || box === '' ? [] : await benches.net(box, row.heard)
    const kept = isKept ? await folder.keep(benches!, box, key, doing.parts, signal) : null
    // where the agent stands in a repository can only be another place after a command with Git
    const heads = doing.repositories.length > 0 && box !== '' && act.act === 'run' && isKept && /\bgit\b/.test(act.on ?? '') ? await this.git.heads(doing, doing.repositories) : null
    const outside = netWords(net)
    const why = look && !look.running ? endWords(look, { seconds: act.seconds ?? 0, memoryMb: mbOf(doing.work.bench).memory, diskMb: mbOf(doing.work.bench).disk, processes: PROCESSES }) : null
    const printed = look ? shownOutput(look.body, look) : act.output ?? ''
    const isPerson = doing.call.actor.kind === 'person'
    const isCommand = act.act === 'run' || act.act === 'start'
    const place = look && !look.running && act.act === 'run' ? wholeName(look.folder) : row.place
    // the names of folders are data of the workbench, too
    const places = { begun: isCommand && act.folder === row.place ? row.place : '', place }
    const came = printed === '' && act.on === null ? null : await this.in(doing, { printed, on: act.on ?? '', with: act.with ?? '', says: act.says ?? '', quote: act.quote?.text ?? '', ...places })
    const shown = came === null ? { printed: '', on: '', with: '', says: act.says ?? '', quote: act.quote?.text ?? '' } : came.texts
    const says = [act.says === null || act.says === undefined ? null : shown === null ? null : shown.says, look && number !== null ? commandWords(number, look, act.says ? null : why) : null, came !== null && shown === null ? NOT_LET_IN : null].filter((one) => one).join(' ') || null
    const quote = act.quote && shown?.quote ? { ...act.quote, text: shown.quote } : null
    const text = [
      doing.told.news, doing.told.news?.includes(BY_HAND) && shown?.begun && shown.begun !== '/work' ? folderForModel(shown.begun, (path) => `This command began in ${path}, where the last one of the person ended.`, 'This command began where the last one of the person ended, in this folder:') : null, says, quote && `${quote.before}\n${markAsData(quote.source, quote.text)}`, look || act.output !== undefined ? (shown === null ? null : outputForModel(act.act === 'run' || act.act === 'start' || act.act === 'look_at' || act.act === 'stop' ? 'output' : act.act, shown.printed ?? '')) : null,
      ...outside.sentences, look && !look.running && act.act === 'run' && place !== '/work' && shown !== null ? folderForModel(shown.place!, (path) => `The next command begins in ${path}.`, 'The next command begins in this folder:') : null,
    ].filter((one) => one).join('\n')
    const hasPrinted = (look !== null || act.act === 'read' || act.act === 'find') && (shown?.printed ?? '') !== '' && doing.call.actor.kind === 'agent'
    const receipt = hasPrinted ? idFrom('obs', [scope.areaId, scope.runId, key]) : null
    if (receipt !== null) await this.options.observations.keep({ observationId: receipt, scope, tool: ON_WORKBENCH, input: { command: shown!.on ?? '' }, forPerson: null, at: clock.now().toISOString(), version: null, output: { output: shown!.printed!, exit: look && !look.running ? look.code : null } })
    const did: DidOnBench = { is: 'over', text, isError: end !== 'done' && end !== 'runs', receipt, files: wrote, ms: doing.ms(), ...(act.ready && { ready: act.ready }) }
    const eventKey = end === 'asks' ? `${key}:asks` : key
    let isNew = false
    const after = await this.change(at, async (tx, now) => {
      const told = this.toldIn(at, caseKey, now)
      const work = this.atWork(at, caseKey, now)
      isNew = !told.answers.some((one) => one.key === eventKey)
      // another program was faster, and has written it down
      if (!isNew) return
      for (const [nth, note] of [...notes, ...(came ? [came.note] : [])].entries()) {
        if (!saysSomething(note)) continue
        const { event } = noteEvent(null, came && nth === notes.length ? 'from_outside' : 'to_system', note)
        await this.write(tx, scope, `content.checked:${eventKey}:${nth}`, SYSTEM, { ...event, requestKey: key } as RunEvent)
      }
      for (const [name, event] of events) await this.write(tx, scope, name, doing.call.actor, event)
      if (kept) await addPart(tx, { runId: scope.runId, step: at.step }, kept.part)
      if (doing.repositories.length > 0) await this.hearsOf(tx, at, caseKey, net, heads)
      await act.inTx?.(tx)
      const size = { entries: kept?.entries ?? now.entries, bytes: kept?.bytes ?? now.bytes }
      await this.write(tx, scope, `workbench.did:${eventKey}`, doing.call.actor, {
        type: 'workbench.did', v: 1, step: at.step, number: now.acts + 1, act: act.act, on: shown === null ? null : (act.on === null ? null : shown.on!), with: act.with === undefined || shown === null ? null : shown.with!, folder: act.folder ?? null, end,
        code: look && !look.running ? look.code : null, says: [says, quote && `${quote.before} ${quote.text}`].filter((one) => one).join(' ') || null, output: look || act.output !== undefined ? shown?.printed ?? null : null, outputBytes: look?.total ?? act.output?.length ?? 0, receipt,
        reached: outside.reached, refused: outside.refused, loaded: outside.loaded.length, files: act.files ?? [], approvalId: act.approvalId ?? null, ...size, ms: look?.ms ?? doing.ms(),
      })
      for (let from = 0; from < outside.loaded.length; from += PACKAGES_IN_ONE) {
        await this.write(tx, scope, `workbench.loaded:${eventKey}:${from}`, SYSTEM, { type: 'workbench.loaded', v: 1, step: at.step, number: now.acts + 1, packages: outside.loaded.slice(from, from + PACKAGES_IN_ONE) })
      }
      const isOver = (one: Running | null) => one !== null && (one.id === key || one.id === act.over) && end !== 'runs'
      Object.assign(now, {
        acts: now.acts + 1, heard: Math.max(now.heard, net.at(-1)?.number ?? 0), refused: now.refused + outside.refused.length, place, ...size,
        // a command of a person answers no question
        approvalId: isPerson ? now.approvalId : waitsFor,
        ...((now.begun === key || now.begun === lost(key)) && { begun: null }), ...(act.isUncounted && { commands: Math.max(0, now.commands - 1) }), ...(act.allows && { allowed: [...now.allowed, act.allows] }),
        running: closed(at, 'running', caseKey, JSON.stringify({ front: isOver(work.front) ? null : work.front, jobs: work.jobs.filter((one) => !isOver(one)) })),
        told: closed(at, 'told', caseKey, JSON.stringify({ answers: end === 'asks' ? told.answers : [...told.answers, { key: eventKey, did }].slice(-3), signs: doing.told.signs, news: isPerson ? byHand(told.news) : null, ...((act.restored ?? told.restored) !== undefined && { restored: act.restored ?? told.restored! }) } satisfies Told)),
      })
      if (isPerson) now.handAt = clock.now()
      // people can take their time with it, and the clock of the work stands still
      if (act.ready) waits(now, clock.now())
      if (waitsFor !== null) waits(now, clock.now())
    })
    if (isNew && kept) {
      await benches!.ask(box, `${key}/kept`, { do: 'kept', number: kept.number })
      if (kept.part.isWhole) await folder.forgetParts(doing.parts, kept.part)
    }
    if (isNew) doing.row = after
    if (isNew) return did
    const earlier = await store.inArea(scope.areaId, (tx) => getWorkbench(tx, scope.runId, at.step), 'workbenches.row')
    return (earlier && this.toldIn(at, caseKey, earlier).answers.find((one) => one.key === eventKey)?.did) ?? did
  }

  // --- The box --------------------------------------------------------------------------------------------------------------------------------

  private async settingsOf({ areaId, runId }: Pick<RunScope, 'areaId' | 'runId'>, connection: string): Promise<{ row: JsonObject } | { problem: string }> {
    const { row, run } = await this.options.store.inArea(areaId, async (tx) => ({ row: await getConnection(tx, connection), run: await getRun(tx, runId) }), 'workbenches.connection')
    if (row?.kind !== 'web') return { problem: `This area has no connection "${connection}" of the kind "web".` }
    if (run?.isTry && !row.forTests) return { problem: notForTests(connection) }
    const ofClass = await this.options.whyNotTo?.(areaId, { runId }, connection)
    return ofClass ? { problem: ofClass } : { row: row.settings }
  }

  /** What the connection of the area allows of what the package wants. It is read for each act, so a change holds from the next one on. */
  private async rulesFor(scope: Pick<RunScope, 'areaId' | 'runId'>, { network, ask }: Workbench, allowed: WorkbenchRow['allowed']): Promise<(BenchRules & { hides: readonly ContentShape[] }) | { problem: string }> {
    if (!network) return { sites: [], never: [], packages: [], hides: [] }
    const settings = await this.settingsOf(scope, network.connection)
    if ('problem' in settings) return settings
    const rules = benchRulesOf(settings.row, network.connection, network, allowed, { knowsAll: ask !== undefined })
    return 'problem' in rules ? rules : { ...rules, hides: hiddenFromSites(settings.row) }
  }

  private boxOf(at: BenchPlace, row: Pick<WorkbenchRow, 'box'>): string {
    return row.box ?? idOf(at, null)
  }

  /** For an act that needs no box. */
  private async without(call: BenchCallOf, at: BenchPlace, signal: AbortSignal, ms: () => number): Promise<Doing | Later> {
    const { store, keys, objects } = this.options
    const { row, caseKey, repositories } = await store.inArea(at.areaId, async (tx) => {
      const caseKey = await openCaseKey(keys, tx, call.scope)
      return { row: (await getWorkbench(tx, at.runId, at.step))!, caseKey, repositories: await repositoriesOf(tx, at, caseKey) }
    }, 'workbenches.open')
    if (caseKey === null) return DELETED
    const work = workOf(row)
    await this.git.access(at, work, repositories)
    return { call, at, row, work, caseKey, box: '', repositories, ways: NO_WAYS, parts: [], folder: new BenchFolder(objects, at, caseKey), rules: { sites: [], never: [], packages: [] }, hides: [], told: this.toldIn(at, caseKey, row), signal, ms }
  }

  /** The same as `opened`. When it breaks off because the step is over, nobody else knows of the box that is on its way. */
  private async opens(call: BenchCallOf, at: BenchPlace, signal: AbortSignal, ms: () => number): Promise<Doing | Later> {
    try {
      return await this.opened(call, at, signal, ms)
    } catch (error) {
      const row = await this.options.store.inArea(at.areaId, (tx) => getWorkbench(tx, at.runId, at.step), 'workbenches.row').catch(() => null)
      if (row !== null && row.endedAt !== null) await this.options.benches?.close(this.boxOf(at, row))
      throw error
    }
  }

  /** The box, begun or found again, with the folder as it was after the last act. */
  private async opened(call: BenchCallOf, at: BenchPlace, signal: AbortSignal, ms: () => number): Promise<Doing | Later> {
    const { store, clock, keys, benches, objects } = this.options
    const { scope } = call
    const { row, caseKey, restore, parts, allowed, repositories } = await store.inArea(scope.areaId, async (tx) => {
      const caseKey = await openCaseKey(keys, tx, scope)
      return {
        caseKey, repositories: await repositoriesOf(tx, at, caseKey), row: (await getWorkbench(tx, at.runId, at.step))!, restore: await getRecoveryOfRun(tx, at.runId), parts: await listParts(tx, at), allowed: await allowedInRun(tx, at.runId),
      }
    }, 'workbenches.open')
    if (caseKey === null) return DELETED
    if (benches === null) return { is: 'failed', code: 'no_workbench', message: 'This Runtime has no service that makes sealed boxes with a workbench any more.' }
    const work = workOf(row)
    const rules = await this.rulesFor(scope, work.bench, allowed)
    if ('problem' in rules) return { is: 'failed', code: 'no_workbench', message: rules.problem }
    const ways = await this.git.waysTo(scope, repositories, work, signal)
    const { processors = USUAL_WORKBENCH.processors } = work.bench
    const { memory, disk } = mbOf(work.bench)
    // one that went on while the database went back has a folder that the record does not know
    const id = idOf(at, restore?.isOlder ? restore.id : null)
    if (row.box !== null && row.box !== id) await benches.close(row.box)
    const asked: BenchCall = {
      id, image: work.bench.image, sites: rules.sites, never: rules.never, packages: await this.withLogins(scope.areaId, work.bench.network?.connection ?? '', rules.packages),
      limits: { memory: memory * 1024 * 1024, disk: disk * 1024 * 1024, processes: PROCESSES, processors }, keepSeconds: IDLE_SECONDS,
      repositories: ways.sources, author: ways.author,
    }
    const opened = await benches.open(asked, signal)
    if (opened.kind === 'refused') {
      const why = opened.code === 'busy' ? 'busy' : opened.code === 'no_box' ? 'away' : null
      if (why === null) return { is: 'failed', code: 'no_workbench', message: opened.message }
      // nobody works on it meanwhile, and the clock stands still
      await this.change(at, (_tx, held) => waits(held, clock.now()))
      return { is: 'later', why, message: opened.message }
    }
    const doing: Doing = { call, at, row, work, caseKey, box: id, repositories, ways, parts, folder: new BenchFolder(objects, at, caseKey), rules, hides: rules.hides, told: this.toldIn(at, caseKey, row), signal, ms }
    if (opened.isNew || row.box !== id) {
      const isAnew = row.times > 0
      // until the folder is in it, nobody takes it for the one of before
      doing.row = await this.change(at, (_tx, held) => {
        const running = this.atWork(at, caseKey, held)
        const told = this.toldIn(at, caseKey, held)
        Object.assign(held, {
          box: null, heard: 0, running: null, ...(held.begun !== null && !held.begun.startsWith(LOST) && { begun: lost(held.begun) }),
          ...(running.jobs.length > 0 && { told: closed(at, 'told', caseKey, JSON.stringify({ ...told, news: BEGUN_ANEW })) }),
        })
        // the time until a box was there is no work
        waits(held, new Date(clock.now().getTime() - opened.startMs))
      })
      const from = performance.now()
      const entries = await doing.folder.restore(benches, id, `${call.key}/${row.times}`, parts, signal)
      let [news, notes]: [string | null, ContentNote[]] = [null, []]
      if (!isAnew && parts.length === 0 && work.given.length > 0) {
        const given = await this.gives1(doing, work.given)
        if ('is' in given) return given as Later
        news = given.left.length === 0 ? null : given.left.join(' ')
        notes = given.notes
      }
      if (row.place !== '/work') await benches.ask(id, `${call.key}/begin_in`, { do: 'begin_in', folder: row.place.replace(/^\/work\/?/, '') || '.' }, undefined, signal)
      const kept = await doing.folder.keep(benches, id, `${call.key}/${row.times}`, parts, signal)
      const startMs = opened.startMs + Math.round(performance.now() - from)
      doing.row = await this.change(at, async (tx, held) => {
        if (held.endedAt !== null) return
        const times = held.times + 1
        for (const [nth, note] of notes.entries()) {
          if (saysSomething(note)) await this.write(tx, scope, `content.checked:${at.step}:given:${times}:${nth}`, SYSTEM, { ...noteEvent(null, 'to_system', note).event, requestKey: call.key } as RunEvent)
        }
        if (kept) await addPart(tx, at, kept.part)
        const told = this.toldIn(at, caseKey, held)
        Object.assign(held, { times, box: id, ...(kept && { entries: kept.entries, bytes: kept.bytes }), told: closed(at, 'told', caseKey, JSON.stringify({ ...told, news: [told.news, news].filter((one) => one).join(' ') || null })) })
        await this.write(tx, scope, `workbench.opened:${at.step}:${times}`, SYSTEM, {
          type: 'workbench.opened', v: 1, step: at.step, times, image: work.bench.image, sites: rules.sites, never: rules.never, packages: rules.packages.filter(({ only }) => only === null || only.length > 0).map(({ kind, address, only }) => ({ from: kind, host: new URL(address).host, only: only === null ? null : [...only] })), entries, ms: startMs,
        })
      })
      if (kept) {
        await benches.ask(id, `${call.key}/kept`, { do: 'kept', number: kept.number })
        doing.parts = await store.inArea(scope.areaId, (tx) => listParts(tx, at), 'workbenches.parts')
      }
      doing.told = this.toldIn(at, caseKey, doing.row)
    }
    if (doing.row.endedAt === null && doing.row.takenBy === null && doing.row.workingSince === null) {
      // what a person does with their own hands is no work of the agent
      doing.row = await this.change(at, (_tx, held) => void (held.endedAt === null && held.takenBy === null && (held.workingSince ??= clock.now())))
    }
    if (doing.row.endedAt !== null) {
      // the run was canceled a moment ago
      await benches.close(id)
      return { is: 'failed', code: 'no_workbench', message: ENDED }
    }
    return doing
  }

  /** The password of a mirror goes to the service of the boxes, and never into one. */
  private withLogins(areaId: string, connection: string, packages: BenchRules['packages']): Promise<PackageSource[]> {
    return Promise.all(packages.map(async ({ login, ...source }) => {
      const password = login === null ? null : await this.options.passwordOf(areaId, connection, source)
      return { ...source, ...(login !== null && password !== null && { login: { name: login, password } }) }
    }))
  }

  // --- Repositories ---------------------------------------------------------------------------------------------------------------------------

  /** The folder with what was fetched lies in the store before the record says that it is there. */
  private async fetched(doing: Doing, all: readonly Fetched[]): Promise<void> {
    const { at, call: { scope }, box, caseKey, signal, row: { times } } = doing
    const { store, benches } = this.options
    const kept = await doing.folder.keep(benches!, box, `fetch/${times}`, doing.parts, signal)
    // what Git and the server have said comes from outside
    const { texts, note } = await this.in(doing, Object.fromEntries(all.map(({ one, says }) => [String(one.number), says])))
    const told: string[] = []
    doing.row = await this.change(at, async (tx, now) => {
      const still = new Set((await repositoriesOf(tx, at, caseKey)).filter(({ state }) => state === 'waiting').map((one) => one.number))
      if (kept) {
        await addPart(tx, at, kept.part)
        Object.assign(now, { entries: kept.entries, bytes: kept.bytes })
      }
      if (saysSomething(note)) await this.write(tx, scope, `content.checked:${at.step}:fetch:${times}`, SYSTEM, { ...noteEvent(null, 'from_outside', note).event, requestKey: doing.call.key } as RunEvent)
      for (const { one, why } of all) {
        // another program was faster
        if (!still.has(one.number)) continue
        const says = texts?.[String(one.number)] ?? (why === null ? `${one.repository} lies in /work/${one.folder}.` : `${one.repository} could not be fetched.`)
        // it holds the last words of Git, and those of the server in them
        told.push(why === null ? says : `${one.repository} could not be fetched. What was said about it:\n${markAsData('Git', says)}`)
        await keepRepository(tx, at, why === null ? one : { ...one, why: texts === null ? 'It could not be fetched.' : startOf(says, 1_000) }, caseKey)
        now.acts++
        await this.write(tx, scope, `workbench.did:${at.step}:fetch:${times}:${one.number}`, SYSTEM, {
          type: 'workbench.did', v: 1, step: at.step, number: now.acts, act: 'fetch_repository', on: one.repository, with: null, folder: `/work/${one.folder}`, end: why === null ? 'done' : 'failed', code: null, says, output: null, outputBytes: 0, receipt: null,
          reached: [], refused: [], loaded: 0, files: [], approvalId: null, entries: now.entries, bytes: now.bytes, ms: doing.ms(),
        })
      }
      const heard = this.toldIn(at, caseKey, now)
      now.told = closed(at, 'told', caseKey, JSON.stringify({ ...heard, news: [heard.news, ...told].filter((one) => one).join('\n') || null } satisfies Told))
    })
    doing.told = this.toldIn(at, caseKey, doing.row)
    const after = await store.inArea(scope.areaId, async (tx) => ({ repositories: await repositoriesOf(tx, at, caseKey), parts: await listParts(tx, at) }), 'workbenches.repositories')
    Object.assign(doing, after)
    if (kept) await benches!.ask(box, `fetch/${times}/kept`, { do: 'kept', number: kept.number })
  }

  /** What the servers have given since, and where the agent stands now. */
  private async hearsOf(tx: AreaTx, at: BenchPlace, caseKey: Uint8Array, net: readonly BenchNet[], heads: ReadonlyMap<number, { head: string; isTouched: boolean }> | null): Promise<void> {
    for (const one of await repositoriesOf(tx, at, caseKey)) {
      const isNew = hears(one, net)
      const { head = one.head, isTouched = false } = heads?.get(one.number) ?? {}
      if (!isNew && head === one.head && !(isTouched && one.state === 'unchanged')) continue
      const now = { ...one, head }
      await keepRepository(tx, at, { ...now, state: isTouched && one.state === 'unchanged' ? 'changed' : stateAfter(now) }, caseKey)
    }
  }

  /** What came of an action that an act of this workbench has prepared. */
  async sent(scope: RunScope, step: string, came: Parameters<GitOnBench['sent']>[1], signal: AbortSignal): Promise<{ text: string } | { later: string }> {
    const { store, keys } = this.options
    const caseKey = await store.inArea(scope.areaId, (tx) => openCaseKey(keys, tx, scope), 'workbenches.key')
    return caseKey === null ? { text: '' } : this.git.sent({ scope, step, caseKey, signal }, came)
  }

  /** What became of each repository, for the output of the step. */
  async repositoriesOf(scope: RunScope, step: string): Promise<Json> {
    const { store, keys } = this.options
    return outputOf(await store.inArea(scope.areaId, async (tx) => repositoriesOf(tx, { ...scope, step }, await openCaseKey(keys, tx, scope)), 'workbenches.repositories'))
  }

  // --- What people do -----------------------------------------------------------------------------------------------------------------------

  /** The workbenches of a run, for whoever sees the values of its cases, and whoever may take over. Null: there is no such run. */
  async look(areaId: string, runId: string, watcher: BenchWatcher, signal?: AbortSignal): Promise<WorkbenchNow[] | null> {
    const { store, keys, clock } = this.options
    const found = await this.rowsFor(areaId, runId, watcher)
    if (!found) return null
    const caseKey = await store.inArea(areaId, (tx) => readCaseKey(keys, tx, { areaId, caseId: found.caseId }), 'workbenches.key')
    return Promise.all(found.rows.map(async ({ mayTake, mayDecide, action, ...before }) => {
      const at = { areaId, runId, step: before.step }
      let row: typeof before = before
      const front = this.atWork(at, caseKey, row).front
      if (front?.by != null) {
        // what a person has begun has nobody who waits for it, so whoever looks writes down its end
        await this.settles(at, row, { isForced: false })
        row = { ...row, ...(await store.inArea(areaId, (tx) => getWorkbench(tx, runId, row.step), 'workbenches.row'))! }
      }
      const work = workOf(row)
      const now = clock.now()
      const live = row.endedAt === null && row.box !== null ? await this.live(at, row, { ...found, caseKey }, signal) : { running: [], memory: null }
      const repositories = work.repositories === undefined ? [] : (await store.inArea(areaId, (tx) => repositoriesOf(tx, at, caseKey), 'workbenches.repositories')).map((one): RepositoryNow => {
        const { connection, repository, folder, state, checks, own, branch, into, pullRequest, address, tries, waitsSince, why } = one
        return { connection, repository, folder, state, checks, branch: branch ?? own, into, pullRequest, address, tries, mostTries: checksOf(work.bench).tries, waitsSince: waitsSince === null ? null : new Date(waitsSince), why, unsent: unsentOf(one) }
      })
      const files = await store.inArea(areaId, async (tx) => Promise.all((await filesOfComputer(tx, { runId, field: benchSignal(row.step), keys: [row.step] })).map((id) => getFile(tx, id))), 'workbenches.files')
      const { step, title, image, times, acts, commands, mostCommands, mostMs, mostUsd, costUsd, allowed, refused, entries, bytes, startedAt, endedAt, keepUntil, keepMs, takenBy, approvalId, place } = row
      return {
        step, title, image, state: action !== null && stateOfWorkbench(row) !== 'taken' ? 'asks' : stateOfWorkbench(row), ...(await this.reachOf({ areaId, runId }, work.bench, row.endedAt !== null)), allowed, refused,
        times, acts, commands, mostCommands, activeMs: activeMsOf(row, now), mostMs, costUsd, mostUsd, processors: work.bench.processors ?? USUAL_WORKBENCH.processors, memoryMb: mbOf(work.bench).memory, diskMb: mbOf(work.bench).disk,
        ...live, place, bytes, entries, startedAt, endedAt, keepUntil, keepMs, isFolderGone: row.folderGoneAt !== null, takenBy, mayTake, mayDecide, approvalId: approvalId ?? action, asksFor: approvalId !== null ? 'package' : action !== null ? 'action' : null, files: files.flatMap((file) => (file ? [{ id: file.id, name: file.name, size: file.size }] : [])), repositories,
      }
    }))
  }

  /** What its commands may reach and load, for people: of what the package names, what the area allows now. When nobody can say it any more, what the package names. */
  private async reachOf(scope: Pick<RunScope, 'areaId' | 'runId'>, bench: Workbench, isOver: boolean): Promise<Pick<WorkbenchNow, 'sites' | 'packages'>> {
    const rules = await this.rulesFor(scope, bench, [])
    if (!('problem' in rules)) return { sites: [...rules.sites], packages: rules.packages.flatMap(({ kind, only }) => (only?.length === 0 ? [] : [{ from: kind, names: only === null ? ['*'] : [...only] }])) }
    if (!isOver) return { sites: [], packages: [] }
    return { sites: [...(bench.network?.sites ?? [])], packages: Object.entries(bench.network?.packages ?? {}).map(([from, names]) => ({ from: from as PackagesFrom, names: [...names] })) }
  }

  /**
   * What somebody is asked to let out into a repository, line by line, as it was when the question was made. `isTrue`: they decide about it, and read the true values.
   * Null: its time is over, or the data of the case is deleted.
   */
  async changeOf(asked: { areaId: string; runId: string; repository: string; commit: string }, { isTrue }: { isTrue: boolean }, signal: AbortSignal): Promise<Difference | null> {
    const [found, scope] = [await this.options.git.changes.differenceOf(asked), await this.scopeOf(asked)]
    return found === null || scope === null || isTrue ? found : await hiddenIn(this.options.content, scope, found, signal)
  }
  /** A picture that stands in it, by its name there. Nobody reads what is on it, so whoever does not decide sees it only where the rules of the area let such a file through. */
  async pictureOfChange(asked: { areaId: string; runId: string; repository: string; commit: string; picture: string }, { isTrue }: { isTrue: boolean }, signal: AbortSignal): Promise<{ type: string; bytes: Uint8Array } | null> {
    const [found, scope] = [await this.options.git.changes.pictureOf(asked), await this.scopeOf(asked)]
    if (found === null || scope === null || isTrue) return found
    const { shown } = await checkOut(this.options.content, scope, { output: '', errors: '', files: [{ name: `picture.${found.type.slice(6)}`, bytes: found.bytes }] }, signal)
    return shown === null ? null : found
  }
  private scopeOf({ areaId, runId }: { areaId: string; runId: string }): Promise<RunScope | null> {
    return this.options.store.inArea(areaId, async (tx) => {
      const run = await getRun(tx, runId)
      return run && { areaId, runId, caseId: run.caseId, releaseDigest: (await releaseOfRun(tx, runId))! }
    }, 'workbenches.scope')
  }

  /** Whether this person may look at this one. */
  async mayWatch(areaId: string, runId: string, step: string, watcher: BenchWatcher): Promise<boolean> {
    return (await this.rowsFor(areaId, runId, watcher))?.rows.some((row) => row.step === step) ?? false
  }

  /** Those that this person may see, or null when there is no such run. */
  private async rowsFor(areaId: string, runId: string, { person, seesValues }: BenchWatcher): Promise<{ caseId: string; releaseDigest: string; rows: Array<WorkbenchRow & { costUsd: string; mayTake: boolean; mayDecide: boolean; action: string | null }> } | null> {
    return this.options.store.inArea(areaId, async (tx) => {
      const run = await getRun(tx, runId)
      if (!run) return null
      const benches = await listWorkbenches(tx, runId)
      // the agent of a workbench waits in the same way for an action of its own, and the row does not know that
      const hasOne = benches.some((row) => (row.endedAt === null && row.approvalId === null) || workOf(row).repositories !== undefined)
      const asked = hasOne ? await listApprovalsOfRun(tx, runId) : []
      const open = asked.filter(({ state }) => state === 'open')
      const reader = person === null ? null : await personIn(tx, person)
      // whoever is asked whether something goes into a repository also sees the work from which it comes
      const seesWork = (row: WorkbenchRow): boolean => reader !== null && workOf(row).repositories !== undefined && asked.some((one) => one.requestKey.startsWith(`${row.step}/`) && sightOfApproval(mayDecideNow(one, reader), reader, false) === 'shown')
      const rows = await Promise.all(benches.map(async (row) => {
        const action = row.endedAt === null && row.approvalId === null ? (open.find(({ requestKey }) => requestKey.startsWith(`${row.step}/`))?.id ?? null) : null
        return { ...row, action, mayTake: person !== null && (await this.mayTake(tx, row, { person, seesValues })) === null, mayDecide: person !== null && (await this.mayAnswer(tx, { approvalId: row.approvalId ?? action }, person)) }
      }))
      return { caseId: run.caseId, releaseDigest: (await releaseOfRun(tx, runId))!, rows: rows.filter((row) => row.mayTake || seesValues || seesWork(row)) }
    }, 'workbenches.look')
  }

  /** What is at work in this moment, with the end of its output, as the rules of the area let people see it. */
  private async live(at: BenchPlace, row: WorkbenchRow, { caseId, releaseDigest, caseKey }: { caseId: string; releaseDigest: string; caseKey: Uint8Array | null }, signal: AbortSignal = AbortSignal.timeout(10_000)): Promise<Pick<WorkbenchNow, 'running' | 'memory'>> {
    const { benches } = this.options
    const { front, jobs } = this.atWork(at, caseKey, row)
    const state = await benches!.ask(row.box!, 'people/state', { do: 'state' }, undefined, signal).catch(() => null)
    const memory = state?.kind === 'said' && state.is === 'done' ? Number(state.head.memory) : null
    const told = this.toldIn(at, caseKey, row)
    const running = await Promise.all([...(front ? [front] : []), ...jobs].map(async ({ id, number, command, folder, by, since }): Promise<RunningNow> => {
      const look = await this.look1(row.box!, id, { most: 12_000 }, signal).catch(() => null)
      const about = { number, command, folder, by, isInBackground: id !== front?.id, since: new Date(since) }
      if (look?.kind !== 'look') return { ...about, output: '', outputBytes: 0 }
      const scope = { areaId: at.areaId, runId: at.runId, caseId, releaseDigest }
      const known = `${at.runId}/${id}/${look.total}`
      let output = this.shownLive.get(known)
      if (output === undefined) {
        const { texts } = await this.in({ call: { scope }, work: workOf(row), told, signal }, { printed: shownOutput(look.body, { head: 0, gap: 0 }) })
        output = texts === null ? NOT_LET_IN : texts.printed!
        this.shownLive.set(known, output)
        if (this.shownLive.size > 200) this.shownLive.delete(this.shownLive.keys().next().value!)
      }
      return { ...about, output, outputBytes: look.total }
    }))
    return { running, memory }
  }
  /** The end of an output that was looked at already: people who watch ask every second. */
  private readonly shownLive = new Map<string, string>()

  /** The person works on it with their own hands, and the agent waits after the command that is at work now. */
  async take({ areaId, runId, step, person, seesValues }: BenchPlace & BenchTaker): Promise<{ kind: 'done' } | No> {
    const { store, clock } = this.options
    return store.inArea(areaId, async (tx) => {
      const held = await this.held(tx, { areaId, runId, step }, { person, seesValues })
      if ('kind' in held) return held
      const { row, scope } = held
      if (row.takenBy === person) return { kind: 'done' }
      if (row.takenBy !== null) return no('taken', 'Somebody else works on this workbench already.')
      const now = clock.now()
      await this.write(tx, scope, `workbench.taken:${step}:${now.toISOString()}:${person}`, { kind: 'person', id: person }, { type: 'workbench.taken', v: 1, step, person })
      Object.assign(row, { takenBy: person, takenAt: now, handAt: null })
      waits(row, now)
      await saveWorkbench(tx, row)
      return { kind: 'done' }
    }, 'workbenches.take')
  }

  /** The agent goes on with the folder as the person has left it. */
  async giveBack({ areaId, runId, step, person, seesValues }: BenchPlace & BenchTaker): Promise<{ kind: 'done' } | No> {
    const { store, clock } = this.options
    const at = { areaId, runId, step }
    const before = await store.inArea(areaId, (tx) => getWorkbench(tx, runId, step), 'workbenches.row')
    if (before?.takenBy === person) await this.settles(at, before, { isForced: true })
    const given = await store.inArea(areaId, async (tx) => {
      const held = await this.held(tx, at, { person, seesValues }, true)
      if ('kind' in held) return held
      const { row, scope } = held
      // a second press is no error
      if (row.takenBy === null) return null
      if (row.takenBy !== person) return no('taken', 'Somebody else works on this workbench.')
      await this.gives(tx, scope, row, 'person')
      if (row.approvalId === null) row.workingSince = clock.now()
      await saveWorkbench(tx, row)
      return null
    }, 'workbenches.give_back')
    if (given !== null) return given
    await this.tells(runId, step)
    return { kind: 'done' }
  }

  /** A command with their own hands, or the end of the one that is at work. `key`: the same request twice is done once. */
  async hand({ areaId, runId, step, person, seesValues, act, key }: BenchPlace & BenchTaker & { act: { do: 'run'; command: string } | { do: 'stop' }; key: string }, signal: AbortSignal): Promise<{ kind: 'done' } | No> {
    const { store, clock } = this.options
    const from = performance.now()
    const at = { areaId, runId, step }
    const found = await store.inArea(areaId, async (tx) => {
      const held = await this.held(tx, at, { person, seesValues })
      if ('kind' in held) return held
      const { row, scope } = held
      if (row.takenBy !== person) return row.takenBy === null ? no('not_taken', 'The agent works on it. Take the workbench over first.') : no('taken', 'Somebody else works on this workbench.')
      row.handAt = clock.now()
      await saveWorkbench(tx, row)
      return { row, scope }
    }, 'workbenches.hand')
    if ('kind' in found) return found
    const { scope, row: before } = found
    const { bench } = workOf(before)
    if (await this.stopOf({ areaId, runId }, workOf(before))) return no('stopped', 'A person has stopped this, so nobody works on it now.')
    const id = `hand:${step}:${key}`
    const call: BenchCallOf = { scope, step, key: id, actor: { kind: 'person', id: person }, wanted: { do: 'run', command: act.do === 'run' ? act.command : '', folder: null, seconds: null }, begins: null as never }
    let doing: Doing | Later
    try {
      doing = await this.opens(call, at, signal, () => Math.round(performance.now() - from))
    } catch (error) {
      if (error instanceof SecretUnreadable || isFolderLost(error)) return no('away', error.message)
      if (error instanceof FolderGone) return no('no_folder', 'The folder of this workbench is not there any more.')
      throw error
    }
    if ('is' in doing) return no(doing.is === 'later' ? 'away' : 'over', doing.message)
    const { front, jobs } = this.atWork(at, doing.caseKey, doing.row)
    if (act.do === 'stop') {
      const running = [...(front ? [front] : []), ...jobs]
      if (running.length === 0) return no('nothing_runs', 'Nothing is at work here.')
      for (const one of running) await this.ends(doing.box, one.id)
      await this.settles(at, doing.row, { isForced: false })
      return { kind: 'done' }
    }
    if (front?.id === id || doing.told.answers.some((one) => one.key === id)) return { kind: 'done' }
    if (front !== null) return no('busy', 'Another command is still at work. Wait for its end, or stop it.')
    const out = await this.out(doing, act.command)
    if ('refusal' in out) {
      await this.refuses(doing, 'run', act.command, out.refusal, out.notes)
      return no('refused', out.refusal)
    }
    const seconds = bench.command_seconds ?? USUAL_WORKBENCH.command_seconds
    const running: Running = { id, number: null, command: out.shown, folder: null, by: person, since: clock.now().toISOString(), seconds }
    let isNext = false
    await this.change(at, (_tx, now) => {
      const work = this.atWork(at, doing.caseKey, now)
      // two commands of one person at the same moment
      isNext = now.takenBy === person && (work.front === null || work.front.id === id)
      if (isNext) now.running = closed(at, 'running', doing.caseKey, JSON.stringify({ ...work, front: running }))
    })
    if (!isNext) return no('busy', 'Another command is still at work. Wait for its end, or stop it.')
    const said = await this.options.benches!.ask(doing.box, id, { do: 'run', id, seconds }, new TextEncoder().encode(out.goes), signal)
    if (said.kind !== 'said' || said.is === 'no') {
      await this.change(at, (_tx, now) => {
        const work = this.atWork(at, doing.caseKey, now)
        if (work.front?.id === id) now.running = closed(at, 'running', doing.caseKey, JSON.stringify({ ...work, front: null }))
      })
      return no('away', said.why ?? 'The workbench does not answer.')
    }
    // most commands are over at once
    await this.look1(doing.box, id, { wait: 1_000 }, signal)
    const now = await store.inArea(areaId, (tx) => getWorkbench(tx, runId, step), 'workbenches.row')
    if (now) await this.settles(at, now, { isForced: false })
    return { kind: 'done' }
  }

  /**
   * Writes down the end of a command that a person has begun. `isForced`: it ends now, and what programs in the background have changed is kept too, because
   * the box goes or the agent goes on.
   */
  private async settles(at: BenchPlace, before: WorkbenchRow, { isForced }: { isForced: boolean }): Promise<void> {
    const { store, benches, clock, keys, objects } = this.options
    if (benches === null || before.box === null) return
    const { caseId, releaseDigest, caseKey, parts, repositories } = await store.inArea(at.areaId, async (tx) => {
      const run = (await getRun(tx, at.runId))!
      const caseKey = await readCaseKey(keys, tx, { areaId: at.areaId, caseId: run.caseId })
      return { caseId: run.caseId, releaseDigest: (await releaseOfRun(tx, at.runId))!, caseKey, parts: await listParts(tx, at), repositories: await repositoriesOf(tx, at, caseKey) }
    }, 'workbenches.settle')
    if (caseKey === null) return
    const { front, jobs } = this.atWork(at, caseKey, before)
    const own = front?.by != null ? front : null
    if (own === null && !(isForced && jobs.length > 0)) return
    const scope: RunScope = { areaId: at.areaId, runId: at.runId, caseId, releaseDigest }
    const from = performance.now()
    const signal = AbortSignal.timeout(120_000)
    const work = workOf(before)
    const base = { at, row: before, work, caseKey, box: before.box, repositories, ways: NO_WAYS, parts, folder: new BenchFolder(objects, at, caseKey), rules: { sites: [], never: [], packages: [] }, hides: [], told: this.toldIn(at, caseKey, before), signal, ms: () => Math.round(performance.now() - from) }
    try {
      if (own === null) {
        // what they have written until now is a part of the folder
        for (const job of jobs) await this.ends(before.box, job.id)
        const kept = await base.folder.keep(benches, before.box, `settle/${before.acts}`, parts, signal)
        if (kept) await this.change(at, async (tx, now) => {
          await addPart(tx, at, kept.part)
          Object.assign(now, { entries: kept.entries, bytes: kept.bytes })
        })
        if (kept) await benches.ask(before.box, `settle/${before.acts}/kept`, { do: 'kept', number: kept.number })
        return
      }
      if (isForced) await this.ends(before.box, own.id)
      const look = await this.look1(before.box, own.id, isForced ? { wait: 5_000 } : {}, signal)
      if (look.kind === 'away' || (look.kind === 'look' && look.running)) return
      // only one of those who look at the same time writes it down
      let isMine = false
      const row = await this.change(at, (_tx, now) => {
        const { front: there, ...others } = this.atWork(at, caseKey, now)
        const age = there?.settling === undefined ? Infinity : clock.now().getTime() - Date.parse(there.settling)
        isMine = there?.id === own.id && age > 60_000
        if (isMine) now.running = closed(at, 'running', caseKey, JSON.stringify({ ...others, front: { ...there!, settling: clock.now().toISOString() } }))
      })
      if (!isMine) return
      const doing: Doing = { ...base, row, call: { scope, step: at.step, key: own.id, actor: { kind: 'person', id: own.by! }, wanted: { do: 'run', command: own.command, folder: null, seconds: null }, begins: null as never } }
      await this.finish(doing, look.kind === 'gone' ? { act: 'run', on: own.command, end: 'gone', says: 'The box of the workbench ended in the middle of this command.', isKept: false } : {
        act: 'run', on: own.command, folder: row.place, end: look.why === 'stopped' ? 'stopped' : look.why !== null || look.code !== 0 ? 'failed' : 'done', says: endWords(look, { seconds: own.seconds, memoryMb: mbOf(work.bench).memory, diskMb: mbOf(work.bench).disk, processes: PROCESSES }), look, seconds: own.seconds, isKept: true,
      })
    } catch (error) {
      // the box has ended: its folder is the one after the last command that was written down
      if (!isFolderLost(error)) throw error
    }
  }

  // --- The folder, for people ----------------------------------------------------------------------------------------------------------------------

  /** What lies in the folder as it was kept last. */
  async folder({ areaId, runId, step }: BenchPlace, watcher: BenchWatcher): Promise<{ kind: 'found'; entries: FolderEntryNow[] } | No> {
    const open = await this.folderFor({ areaId, runId, step }, watcher)
    if ('kind' in open) return open
    try {
      const entries = [...(await open.folder.entries(open.parts)).values()].sort((a, b) => (a.path < b.path ? -1 : 1))
      return { kind: 'found', entries: entries.map((one) => ({ path: one.path, kind: one.kind, size: one.kind === 'file' ? one.size : null, changedAt: one.kind === 'file' ? new Date(one.time) : null, to: one.kind === 'link' ? one.to : null })) }
    } catch (error) {
      if (error instanceof FolderGone) return NO_FOLDER
      throw error
    }
  }

  /** One file of it, as the rules of the area let people see it. */
  async file(at: BenchPlace & { path: string }, watcher: BenchWatcher, signal: AbortSignal): Promise<{ kind: 'found'; name: string; bytes: Uint8Array } | No> {
    const open = await this.folderFor(at, watcher)
    if ('kind' in open) return open
    try {
      const entry = (await open.folder.entries(open.parts)).get(at.path)
      if (entry?.kind !== 'file') return no('no_file', 'There is no such file in the folder.')
      if (entry.size > MOST_OPENED) return no('no_file', `This file has ${sizeWords(entry.size)}, and only smaller ones can be opened here. The agent can hand out a part of it.`)
      const pieces: Uint8Array[] = []
      for await (const piece of open.folder.bytesOf(open.parts, entry)) pieces.push(piece)
      const known = await knownValues(this.options.content, open.scope, open.signs as Json, KINDS_FOR_AGENTS)
      const files = hidden(known, { output: '', errors: '', files: [{ name: at.path, bytes: Buffer.concat(pieces) }] }).files
      const { shown } = await checkOut(this.options.content, open.scope, { output: '', errors: '', files }, signal)
      if (shown === null) return no('refused', 'This file holds something that the rules of the area do not let anybody open.')
      return { kind: 'found', name: at.path.slice(at.path.lastIndexOf('/') + 1), bytes: shown.files[0]!.bytes }
    } catch (error) {
      if (error instanceof FolderGone) return NO_FOLDER
      throw error
    }
  }

  private async folderFor(at: BenchPlace, watcher: BenchWatcher): Promise<{ folder: BenchFolder; parts: WorkbenchPart[]; signs: string[]; scope: RunScope } | No> {
    const { store, keys, objects } = this.options
    const found = await this.rowsFor(at.areaId, at.runId, watcher)
    if (!found) return no('no_run', 'There is no such run in this area.')
    const row = found.rows.find(({ step }) => step === at.step)
    if (!row) return NO_WORKBENCH
    const { caseKey, parts } = await store.inArea(at.areaId, async (tx) => ({ caseKey: await readCaseKey(keys, tx, { areaId: at.areaId, caseId: found.caseId }), parts: await listParts(tx, at) }), 'workbenches.folder')
    if (row.folderGoneAt !== null || caseKey === null) return NO_FOLDER
    return { folder: new BenchFolder(objects, at, caseKey), parts, signs: this.toldIn(at, caseKey, row).signs, scope: { areaId: at.areaId, runId: at.runId, caseId: found.caseId, releaseDigest: found.releaseDigest } }
  }

  // --- Who may ------------------------------------------------------------------------------------------------------------------------------

  /** What the person may is asked before anything else is said about it. `isGivenBack`: whoever has it may give it back, also when they lost their role since, and once more is no error. */
  private async held(tx: AreaTx, { areaId, runId, step }: BenchPlace, taker: BenchTaker, isGivenBack = false): Promise<{ row: WorkbenchRow; scope: RunScope } | No> {
    const run = await holdRun(tx, runId)
    if (!run) return no('no_run', 'There is no such run in this area.')
    const row = await getWorkbench(tx, runId, step, { hold: true })
    if (!row) return NO_WORKBENCH
    const refused = isGivenBack && (row.takenBy ?? taker.person) === taker.person ? null : await this.mayTake(tx, row, taker)
    if (refused) return refused
    if (row.endedAt !== null || (FINAL_RUN_STATES as readonly string[]).includes(run.state)) return OVER
    return { row, scope: { areaId, runId, caseId: run.caseId, releaseDigest: run.releaseDigest } }
  }

  /**
   * Null: they may. The people whom the package asks, and the operators of the area. An administrator sees no values of the cases, and so no folder. An
   * operator does not see what was read with the access of somebody else (docs/agents/person-access.md), and it can lie in the folder: such a workbench
   * is only for the people of `ask`.
   */
  private async mayTake(tx: AreaTx, { work, approvalId }: Pick<WorkbenchRow, 'work' | 'approvalId'>, { person: personId, seesValues }: BenchTaker): Promise<No | null> {
    const { ask } = work as unknown as WorkOnBench
    const person = await personIn(tx, personId)
    const isOperator = person?.roles.includes('operator') === true
    if (isOperator && seesValues) return null
    if (ask !== null) {
      const asked = approvalId !== null ? await getApproval(tx, approvalId) : null
      const may = person && mayDecide({ role: whoOf(ask.to), standInRole: ask.stand_in === undefined ? null : whoOf(ask.stand_in), standInAsked: asked != null && asked.standInAskedAt !== null, excluded: [], ownAllowed: null, wantedBy: [], neverBy: asked?.neverBy ?? [] }, person)
      if (may?.may) return null
    }
    if (isOperator) return no('not_asked', 'This run has read something with the access of a person, so only the people whom this step asks can take over its workbench.')
    return no('not_asked', 'Only the people whom this step asks, and the operators of the area, can take over its workbench.')
  }
  private async mayAnswer(tx: AreaTx, { approvalId }: Pick<WorkbenchRow, 'approvalId'>, personId: string): Promise<boolean> {
    const [asked, person] = approvalId === null ? [] : [await getApproval(tx, approvalId), await personIn(tx, personId)]
    return asked != null && person != null && mayDecide(askedOf(asked), person).may
  }

  private async gives(tx: AreaTx, scope: RunScope, row: WorkbenchRow, because: 'person' | 'quiet' | 'over'): Promise<void> {
    const { step, takenBy, takenAt } = row
    await this.write(tx, scope, `workbench.given_back:${step}:${takenAt!.toISOString()}`, because === 'person' ? { kind: 'person', id: takenBy! } : SYSTEM, { type: 'workbench.given_back', v: 1, step, person: takenBy!, because })
    Object.assign(row, { takenBy: null, takenAt: null, handAt: null })
  }

  /** The agent waits for this, and looks by itself after a while when it does not come. */
  private async tells(runId: string, step: string): Promise<void> {
    try {
      await this.options.engine.signal({ runId, name: benchSignal(step), signalId: `${benchSignal(step)}:${Bun.randomUUIDv7()}`, value: null })
    } catch (error) {
      if (!(error instanceof Error) || error.name !== 'UnknownRun') throw error
    }
  }

  // --- The row ------------------------------------------------------------------------------------------------------------------------------

  /** The row of the run is held first, as the record does it: so two of these never wait for each other. */
  private change(at: BenchPlace, change: (tx: AreaTx, row: WorkbenchRow) => Promise<void> | void): Promise<WorkbenchRow> {
    return this.options.store.inArea(at.areaId, async (tx) => {
      await holdRun(tx, at.runId)
      const row = (await getWorkbench(tx, at.runId, at.step, { hold: true }))!
      await change(tx, row)
      await saveWorkbench(tx, row)
      return row
    }, 'workbenches.change')
  }
  private async write(tx: AreaTx, scope: RunScope, eventKey: string, actor: Actor, event: RunEvent): Promise<void> {
    await this.options.record.appendIn(tx, { scope, eventKey, actor, event })
  }
  private atWork(at: BenchPlace, caseKey: Uint8Array | null, { running }: Pick<WorkbenchRow, 'running'>): AtWork {
    const text = opened_(at, 'running', caseKey, running)
    return text === null ? { front: null, jobs: [] } : (JSON.parse(text) as AtWork)
  }
  private toldIn(at: BenchPlace, caseKey: Uint8Array | null, { told }: Pick<WorkbenchRow, 'told'>): Told {
    const text = opened_(at, 'told', caseKey, told)
    return text === null ? { answers: [], signs: [], news: null } : (JSON.parse(text) as Told)
  }
}

type Looked = { kind: 'look'; body: Uint8Array } & BenchLook
export type Later = Extract<DidOnBench, { is: 'later' | 'failed' }> extends infer One ? (One extends unknown ? Omit<One, 'ms'> : never) : never
/** What an agent wrote, with the true values for the box and with the signs for the record. */
interface Out { goes: string; shown: string; notes: ContentNote[] }
export interface Doing {
  call: BenchCallOf
  at: BenchPlace
  row: WorkbenchRow
  work: WorkOnBench
  caseKey: Uint8Array
  /** Empty: this act needs none. */
  box: string
  repositories: BenchRepository[]
  ways: WaysToGit
  parts: WorkbenchPart[]
  folder: BenchFolder
  rules: BenchRules
  /** What the connection never tells anybody outside. */
  hides: readonly ContentShape[]
  told: Told
  signal: AbortSignal
  ms(): number
}
/** What came of an act, before it is written down. */
export interface Finished {
  act: WorkbenchDoes
  on: string | null
  with?: string
  folder?: string | null
  end: WorkbenchEnd
  says: string | null
  /** Words of somebody else that belong to it. They stand behind it, and the agent reads them as data. */
  quote?: { before: string; source: string; text: string }
  /** Of a command. */
  look?: Looked
  number?: number | null
  seconds?: number
  /** Of a read. */
  output?: string
  /** It can have changed the folder. */
  isKept: boolean
  notes?: ContentNote[]
  files?: string[]
  wrote?: WroteFile[]
  events?: Array<[string, RunEvent]>
  approvalId?: string
  waitsFor?: string
  allows?: WorkbenchRow['allowed'][number]
  /** It never began, so it is not one of the commands. */
  isUncounted?: boolean
  /** The agent knows now what an operator said after this restore. */
  restored?: string
  /** The command in the background that is over with it. */
  over?: string | null
  /** The input of an action that has to do the rest. */
  ready?: JsonObject
  /** What is written down with it. */
  inTx?(tx: AreaTx): Promise<void>
}

const SYSTEM: Actor = { kind: 'system' }
const NO_WAYS: WaysToGit = { sources: [], refused: new Map(), author: null, away: null }
const DELETED: Later = { is: 'failed', code: 'data_deleted', message: 'The data of this case is deleted, so nobody works on it any more.' }
const NO_FOLDER = no('no_folder', 'The folder of this workbench is not there any more: its time is over, or the data of the case is deleted.')
/** What the agent hears with its next act, once however many commands the person gave. */
const byHand = (news: string | null): string => (news?.includes(BY_HAND) ? news : [news, BY_HAND].filter((one) => one).join(' '))
const LOST = 'lost '
/** The mark of a command whose box has ended. */
const lost = (key: string): string => `${LOST}${key}`
const workOf = ({ work }: Pick<WorkbenchRow, 'work'>): WorkOnBench => work as unknown as WorkOnBench
/** Whether a command could tell somebody outside what it knows. The names of packages alone say nothing when they stand on a list. */
const sends = ({ sites, packages }: BenchRules): boolean => sites.length > 0 || packages.some(({ only }) => only === null)
const mbOf = ({ memory_mb, disk_mb }: Workbench): { memory: number; disk: number } => ({ memory: memory_mb ?? USUAL_WORKBENCH.memory_mb, disk: disk_mb ?? USUAL_WORKBENCH.disk_mb })
const idOf = ({ areaId, runId, step }: BenchPlace, restore: string | null): string => digestOf(new TextEncoder().encode(canonicalJson(['workbench', areaId, runId, step, restore])))
const peopleOf = ({ to, stand_in, ...lengths }: NonNullable<WorkOnBench['ask']>, asks: RunsTime, areaId: string, now: Date): AskedPeople => ({
  role: to, standInRole: stand_in ?? null, ...answerUntil(asks, areaId, now, lengths),
})
/** Two files with the same name lie beside each other. */
function ownName(name: string, taken: Set<string>): string {
  const dot = name.lastIndexOf('.')
  const [stem, end] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, '']
  let own = name
  for (let nth = 2; taken.has(own); nth++) own = `${stem}-${nth}${end}`
  taken.add(own)
  return own
}

/** What the box wanted from outside, for the record and for the agent. */
function netWords(net: readonly BenchNet[]): { reached: string[]; refused: Array<{ what: string; why: string }>; loaded: Array<Extract<RunEvent, { type: 'workbench.loaded' }>['packages'][number]>; sentences: string[] } {
  const reached = [...new Set(net.flatMap((one) => (one.kind === 'reached' ? [one.host] : [])))].slice(0, MOST_NAMED)
  const refused = new Map<string, string>()
  for (const one of net) {
    if (one.kind === 'refused') refused.set(one.host, one.why ?? 'It is not on the list.')
    if (one.kind === 'package_refused') refused.set(`${one.name} (${one.of})`, one.why)
    if (one.kind === 'repository_refused') refused.set(one.repository, one.why)
  }
  const loaded = new Map(net.flatMap((one) => (one.kind === 'package' ? [[`${one.of} ${one.name} ${one.version}`, { from: one.of, name: one.name, version: one.version, digest: one.digest, bytes: one.bytes, because: one.because }] as const] : [])))
  const all = [...refused].slice(0, MOST_NAMED).map(([what, why]) => ({ what: startOf(what, 300), why: startOf(why, 300) }))
  return {
    reached, refused: all, loaded: [...loaded.values()],
    sentences: [
      ...(all.length > 0 ? [`Refused on the way out: ${all.slice(0, 10).map(({ what, why }) => `${what}: ${why}`).join(' ')}${all.length > 10 ? ` And ${all.length - 10} more.` : ''}`] : []),
      ...(loaded.size > 0 ? [`Loaded: ${[...loaded.values()].filter(({ because }) => because !== 'needed').slice(0, 20).map(({ name, version }) => `${name} ${version}`).join(', ') || 'what other packages need'}${loaded.size > 1 ? `, ${loaded.size} packages in all` : ''}.`] : []),
    ],
  }
}

/** The box names a folder from `/work` on. */
const wholeName = (folder: string): string => (folder.startsWith('/') ? folder : folder === '.' ? '/work' : `/work/${folder}`)

export const activeMsOf = ({ activeMs, workingSince }: Pick<WorkbenchRow, 'activeMs' | 'workingSince'>, now: Date): number => activeMs + (workingSince === null ? 0 : Math.max(0, now.getTime() - workingSince.getTime()))
/** The clock of its work stands still. */
function waits(row: WorkbenchRow, now: Date): void {
  row.activeMs = activeMsOf(row, now)
  row.workingSince = null
}

const placeOf = ({ areaId, runId, step }: BenchPlace, what: 'running' | 'told'): string => `workbench ${canonicalJson([areaId, runId, step, what])}`
const closed = (at: BenchPlace, what: 'running' | 'told', key: Uint8Array, text: string): Uint8Array => encrypt(key, placeOf(at, what), new TextEncoder().encode(text))
function opened_(at: BenchPlace, what: 'running' | 'told', key: Uint8Array | null, bytes: Uint8Array | null): string | null {
  if (key === null || bytes === null) return null
  try {
    return new TextDecoder().decode(decrypt(key, placeOf(at, what), bytes))
  } catch (error) {
    if (error instanceof CannotDecrypt) return null
    throw error
  }
}
