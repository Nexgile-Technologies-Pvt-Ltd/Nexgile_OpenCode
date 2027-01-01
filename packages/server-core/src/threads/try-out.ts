/**
 * CWK-4: tries a thread's change out in the running application before its pull request (rules and texts: `@nexgile/shared/threads/try-out`).
 *
 * One try: the application is started from the thread's checkout, on a port of its own and in a sandbox of its own (`ThreadApps`), and
 * waited for; an agent that knows nothing of the change uses it in a browser that is filmed (`ISessionManager.tryOutInChild`), and says
 * of each "Done when" line whether it holds; the application is stopped. What came of it is kept with the thread's steps.
 *
 * - The thread's agent asks for it with `try_it_out` once its tests pass (`fromAgent`), and waits for the answer. When it never did, or
 *   changed files afterwards, the app does it when the thread reports finished (`atFinish`). What does not hold goes back to that agent,
 *   at most `TRY_OUT_LIMITS.sendBacks` times a round.
 * - The browser of the agent that tries reaches the application and nothing else (`browser/try-out-sessions.ts`): addresses that the
 *   application needs outside count only as the branch had them that the work started from, not as the work itself lists them.
 * - Passwords of test accounts (`seed`, `generate` in `.nexgile/browser.json`) are made for each try. The application gets them as variables of
 *   their fill names, the browser types them by name, and no text that is kept holds one.
 * - A program that opens windows (`kind: "window"`, MCH-7) is tried on the workspace's own screen, which is filmed in the browser's place: that
 *   agent has `computer_use` for the windows that opened since the start, and no browser.
 * - How the application starts may be known to the thread's agent only. What worked is then proposed once per project as
 *   `.nexgile/start.json`, a file of the change that a person agrees to with the pull request.
 * - A try takes the memory of an application, a browser and one more agent. On a small machine a second one beside it waits until there is room (`room`).
 */
import { execFile } from 'node:child_process'
import { lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from '@nexgile/shared/utils/guarded-fs'
import { randomBytes } from 'node:crypto'
import { dirname, join, relative, sep } from 'node:path'
import { programOnPath } from '@nexgile/session-tools-core/program-on-path'
import type { TryItOutToolInput } from '@nexgile/session-tools-core'
import { parseMcpToolName } from '@nexgile/shared/agent/tool-categories'
import { browserProjectApprovalState, readBrowserProjectFile } from '@nexgile/shared/config/browser-project-approval'
import { BROWSER_PROJECT_FILE_NAME, fillName, parseBrowserProjectFile, parseSecretRef, type BrowserEnvironment, type ParsedBrowserProjectFile } from '@nexgile/shared/config/browser-project-file'
import { listFillNames, redactFilledValues } from '@nexgile/shared/config/browser-test-accounts'
import { runStepOf, type ThreadRunSteps } from '@nexgile/shared/threads/run-steps'
import { threadAppOwner, type ThreadAppStatus } from '@nexgile/shared/threads/apps'
import {
  countTry, findStart, lastLine, notStartedWhy, readStartFile, saidStartFile, startFileText, startHints, tryFindingsMessage, trySummary, TryTally, usedAs, withMadePasswords,
  START_FILE, START_FILE_MAX_BYTES, TRY_OUT_LIMITS,
  type AppStart, type FoundStart, type SaidStart, type StartFile, type StartHint, type TryFilm, type TryOut, type TryOutKind,
} from '@nexgile/shared/threads/try-out'
import { filmSteps, screenFilmSteps } from '@nexgile/shared/threads/try-film'
import { tryOutMessage, tryOutReminder } from '@nexgile/shared/threads/try-out-prompt'
import type { ThreadRecord, ThreadSetup } from '@nexgile/shared/threads/types'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import { isNonSecretRef } from '../browser/typed-secrets'
import { setTryOutBrowsing } from '../browser/try-out-sessions'
import type { IBrowserPaneManager } from '../handlers/browser-pane-manager-interface'
import type { SessionActivityEvent, TryOutChildInput, TryOutChildResult, TryOutScreen } from '../handlers/session-manager-interface'
import type { ThreadApps } from './apps'
import { branchChanges, changedBetween, mattersToRun, type RunStepsKeeper } from './run-steps'
import { runTryCommand, triedCommandText, tryCommandsHere } from './try-command'

export type TryOutBrowser = Pick<IBrowserPaneManager, 'createForSessionAsync' | 'navigate' | 'startFilm' | 'finishFilm' | 'destroyForSession' | 'redactBrowserSecretsAsync'>

/** Where a thread's change is: the checkout, the folder in it that the thread works in, and the branch it started from. */
export interface TryOutPlace {
  folder: string
  workDir: string
  base: string
}

export interface TryOutsHost {
  /** The thread as it is now, or undefined when it (or its project) is gone. */
  thread(threadId: string): ThreadRecord | undefined
  /** Changes the thread's steps in its record; `change` says whether it did. */
  change(threadId: string, change: (record: ThreadRunSteps) => boolean): void
  place(thread: ThreadRecord): TryOutPlace | undefined
  /** The workstream's run command and base port, its variables and secrets, and its threads. */
  environment(threadId: string): Promise<{ runCommand?: string | null; basePort?: number | null; env: Record<string, string>; threads: readonly ThreadRecord[] }>
  /** Ends what the thread's own agent runs of the application: many of them refuse to start twice in one folder. */
  clear(thread: ThreadRecord): Promise<void>
  /** Runs a command once in the checkout, which it may change (the setup of what has no server). */
  setup(command: string, cwd: string, env: Record<string, string>, timeoutMs: number): Promise<Pick<ThreadSetup, 'state' | 'output'>>
  apps: ThreadApps
  steps: Pick<RunStepsKeeper, 'tryBegins' | 'tried'>
  browser(): TryOutBrowser | null | undefined
  /** The workspace's own screen, for what opens windows; undefined where there is none. */
  screen?(): TryOutScreen | undefined
  /** Runs the agent that tries (`ISessionManager.tryOutInChild`); absent where there is none. */
  tester?(parentId: string, input: TryOutChildInput): Promise<TryOutChildResult>
  /** Whether one more try finds its memory beside what works now, which it then has (`ISessionManager.bookTurn`); absent: nobody can say. */
  hasRoom?(): boolean
  /** The events of a chat (`ISessionManager.onSessionActivity`). */
  listen(sessionId: string, listener: (event?: SessionActivityEvent) => void): () => void
  /** Whether the thread has spent its budget, with what the agent that tries costs. */
  overBudget(threadId: string): boolean
  /** The folder that keeps the thread's films. */
  films(threadId: string): string
  stateTree(folder: string, key: string): Promise<string>
  now(): Date
  log?: { info(message: string): void; warn(message: string): void }
}

/** The thread was stopped, or reported, while its change was tried out: nothing is kept of the try. */
class Stopped extends Error {
  constructor() {
    super('Stopped.')
  }
}

/** One try, with what the building agent is told besides its results. */
interface Ran {
  tryOut: TryOut
  /** How often it can still be tried in this round. */
  left: number
  notes: string[]
}

/** What is tried: pages or requests at `origin`, or a program with a window; neither for what is used with commands. */
interface Running {
  origin?: string
  program?: { screen: TryOutScreen; app: string; title: string; before: ReadonlySet<string> }
}

/** A film as it is made, with what was done in it. */
type MadeFilm = Pick<TryFilm, 'width' | 'height' | 'video' | 'steps'> & { marks: ReadonlyArray<{ second?: number; picture: string }> }

/** How often it is looked at whether the run may still spend. */
const BUDGET_LOOK_MS = 5_000
const BUDGET_USED = 'the budget of the run was used up'
/** How often it is looked at whether there is room for a try, and how long it waits for the others at most. */
const ROOM_LOOK_MS = 2_000
const ROOM_WAIT_MS = TRY_OUT_LIMITS.minutes * 60_000
const BROWSER_STEP_MS = 30_000
/** The first page of an application is often built when it is asked for. */
const FIRST_PAGE_MS = 90_000
const PHONE_WIDTH = 480
/** Putting the film together takes a few seconds; the browser host itself ends it after three minutes. */
const FILM_MS = 200_000
const WINDOW_LOOK_MS = 500
const NO_SCREEN = 'it is a program with a window, and there is no screen for it here'
/** Actions of `computer_use` that neither do anything in the program nor look at it. */
const NOT_USE_ON_SCREEN = new Set(['list_apps', 'cursor_position', 'start_film', 'stop_film'])
/** Commands of the browser that neither do anything in the application nor look at it. */
const NOT_USE = new Set(['help', '--help', 'window-resize', 'device', 'windows', 'focus', 'release', 'hide', 'close', 'start-video', 'stop-video', 'video-chapter', 'start-tracing', 'stop-tracing', 'emulate-media'])

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim()
const cut = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text)
/** The id under which the application of a try runs, apart from the one the thread's own agent starts. */
export const tryAppId = (threadId: string): string => `${threadId}-try`

/** `git` in `folder`: its output, or null when it failed. */
function git(folder: string, args: readonly string[]): Promise<string | null> {
  return new Promise(done => {
    execFile(programOnPath('git'), args as string[], { cwd: folder, maxBuffer: 1024 * 1024, timeout: 30_000 }, (error, stdout) => done(error ? null : stdout))
  })
}

function within<T>(work: Promise<T>, ms: number, what: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${what} took longer than ${Math.round(ms / 1000)} seconds`)), ms)
    work.then(value => { clearTimeout(timer); resolve(value) }, error => { clearTimeout(timer); reject(error) })
  })
}

/** The text of a file of the repository, never through a link: the branch could lead it anywhere. Null when there is none. */
function plainFile(root: string, dir: string, name: string, maxBytes: number): string | null {
  try {
    const path = join(dir, ...name.split('/'))
    const stat = lstatSync(path)
    if (!stat.isFile() || stat.size > maxBytes) return null
    const real = realpathSync(path)
    if (!real.startsWith(realpathSync(root) + sep)) return null
    return readFileSync(real, 'utf-8')
  } catch {
    return null
  }
}

/** The commands of one call of `browser_tool`: a text may hold several, a list is one. */
export function browserCommands(command: unknown): string[] {
  if (Array.isArray(command)) return [command.map(String).join(' ')]
  return typeof command === 'string' ? command.split(';').map(part => part.trim()).filter(Boolean) : []
}

/** What the project says about its start, its addresses and its test accounts. */
interface ProjectFacts {
  start: FoundStart
  /** Where the start command runs. */
  cwd: string
  /** Addresses outside that it may reach, as the branch that the work started from has them. */
  sites: string[]
  /** Those that the work itself added, which count once somebody merged them. */
  newSites: string[]
  production: string[]
  made: Map<string, string>
  /** The start command set a password for a test account itself, which was left out. */
  ownPassword: boolean
  accounts: string[]
}

const localOf = (parsed: ParsedBrowserProjectFile | undefined): BrowserEnvironment | undefined => parsed?.environments.find(environment => environment.kind === 'local')

/** The addresses of what `.nexgile/browser.json` calls production. */
const productionOf = (parsed: ParsedBrowserProjectFile | undefined): string[] => (parsed?.environments ?? []).flatMap(environment => {
  if (environment.kind !== 'production' || !environment.url) return []
  try {
    return [new URL(environment.url).host]
  } catch {
    return []
  }
})

/** A password for each account of the local environment that gets a made-up one, by the name that types it. */
function madePasswords(local: BrowserEnvironment | undefined): Map<string, string> {
  const made = new Map<string, string>()
  for (const [account, config] of Object.entries(local?.accounts ?? {})) {
    const ref = parseSecretRef(config.password, 'password')
    if (ref.ok && (ref.ref.kind === 'seed' || ref.ref.kind === 'generate')) made.set(fillName(local!.name, account, 'password'), `Nx-${randomBytes(12).toString('base64url')}9!`)
  }
  return made
}

export class TryOuts {
  /** The tries that run now, by thread. */
  private readonly running = new Map<string, AbortController>()
  /** Those of them that do not wait for room. */
  private readonly atWork = new Set<AbortController>()

  constructor(private readonly host: TryOutsHost, private readonly roomLookMs = ROOM_LOOK_MS) {}

  /** Whether something can be tried out here at all: there is a browser, a place to run the application, and an agent. */
  available(): boolean {
    return !!this.host.tester && !!this.host.browser() && this.host.apps.available()
  }

  /** The thread was stopped or reported: a try that runs ends, and nothing is kept of it. */
  cancel(threadId: string): void {
    this.running.get(threadId)?.abort()
  }

  // ─── Who asks for it ──────────────────────────────────────────────────────

  /** `try_it_out`: the agent that built the change waits for this answer. */
  async fromAgent(threadId: string, input: TryItOutToolInput): Promise<{ message: string }> {
    const thread = this.host.thread(threadId)
    const record = thread?.runSteps
    if (!thread || !record || !runStepOf(record, 'try')) return { message: 'Nothing is tried out in this run. Go on with the next step.' }
    if (this.running.has(threadId)) return { message: 'It is being tried out already: wait for the answer of that call.' }
    const said = saidOf(input)
    const read = saidStartFile(said)
    if (read && !read.ok) return { message: `Not started: what you gave as its start cannot be used: ${read.error}. Call try_it_out again with it put right.` }
    const lookAt = typeof input.look_at === 'string' ? input.look_at.trim() : ''
    if (read || lookAt) {
      this.host.change(threadId, steps => {
        if (read) steps.said = said
        if (lookAt) steps.lookAt = lookAt.slice(0, 2 * TRY_OUT_LIMITS.lookAtChars)
        return true
      })
    }
    const over = overLimit(record)
    if (over) return { message: over }
    const refused = await this.host.steps.tryBegins(threadId, 'agent')
    if (refused) return { message: refused }
    try {
      return { message: answerOf(await this.run(threadId, 'agent')) }
    } catch (error) {
      if (error instanceof Stopped) return { message: 'It was stopped before it was tried out.' }
      throw error
    }
  }

  /**
   * The thread reported finished. Tries the change out when nobody did since it last changed. Answers what the thread's agent is sent back
   * with, or undefined when the thread can end.
   */
  async atFinish(threadId: string): Promise<string | undefined> {
    const thread = this.host.thread(threadId)
    const record = thread?.runSteps
    if (!thread || !record || this.running.has(threadId) || !runStepOf(record, 'try') || !this.available() || overLimit(record)) return undefined
    const place = this.host.place(thread)
    if (!place || !(await branchChanges(place.folder, place.base))?.files) return undefined
    if (record.tryOut) {
      const now = await this.host.stateTree(place.folder, `try-${threadId}`).catch(() => undefined)
      if (!record.tryOut.tree || !now || !(await changedBetween(place.folder, record.tryOut.tree, now))?.some(mattersToRun)) return undefined
    } else if (!record.askedHow) {
      const { start } = await this.facts(threadId, thread, place)
      if (!start.ok || start.start.from === 'repository') {
        this.host.change(threadId, steps => { steps.askedHow = true; return true })
        return askHow(this.host.screen?.() !== undefined)
      }
    }
    if (await this.host.steps.tryBegins(threadId, 'app')) return undefined
    try {
      const ran = await this.run(threadId, 'app')
      return countTry(ran.tryOut.lines).notHeld > 0 && ran.tryOut.state === 'tried' && ran.left > 0 ? answerOf(ran) : undefined
    } catch (error) {
      if (error instanceof Stopped) return undefined
      throw error
    }
  }

  // ─── One try ──────────────────────────────────────────────────────────────

  /**
   * The first try goes on always: waiting would free nothing. A further one waits until there is room or the others are through. Three runs that were
   * tried out beside each other took the last memory of a workspace of 2 GiB, and the kernel ended agents in the middle of a command (#2288).
   */
  private async room(threadId: string, abort: AbortController): Promise<void> {
    const until = Date.now() + ROOM_WAIT_MS
    let isSaid = false
    while (!abort.signal.aborted && this.atWork.size > 0 && Date.now() < until && this.host.hasRoom?.() === false) {
      if (!isSaid) this.host.log?.info(`[threads] thread ${threadId} waits before it is tried out: the memory is taken by ${this.atWork.size} ${this.atWork.size === 1 ? 'other' : 'others'}`)
      isSaid = true
      await new Promise(done => setTimeout(done, this.roomLookMs))
    }
    if (abort.signal.aborted) throw new Stopped()
    this.atWork.add(abort)
  }

  private async run(threadId: string, by: 'agent' | 'app'): Promise<Ran> {
    const abort = new AbortController()
    this.running.set(threadId, abort)
    const notes: string[] = []
    const overBudget = () => by === 'app' && this.host.overBudget(threadId)
    const used = new AbortController()
    const looks = setInterval(() => { if (overBudget()) used.abort() }, BUDGET_LOOK_MS)
    looks.unref()
    try {
      await this.room(threadId, abort)
      const thread = this.host.thread(threadId)
      const place = thread && this.host.place(thread)
      let tryOut: TryOut
      let words = ''
      let before: string | undefined
      if (!thread?.runSteps || !place) tryOut = this.notTried('web', 'the checkout is not there any more')
      else {
        before = await this.host.stateTree(place.folder, `try-${threadId}`).catch(() => undefined)
        const facts = await this.facts(threadId, thread, place)
        // in a turn of the building agent the turn itself ends at the budget, and the person is asked
        if (facts.ownPassword) notes.push(`The start command set the password of a test account itself. The app makes one up for each try and gives it to the application as ${[...facts.made.keys()].join(', ')}, so it was left out. Do not set it, also not in ${START_FILE}.`)
        if (overBudget()) tryOut = this.notTried(facts.start.ok ? usedAs(facts.start.start.kind) : 'web', BUDGET_USED)
        else if (facts.start.ok) ({ tryOut, words } = await this.start(threadId, thread, place, facts, facts.start.start, abort.signal, notes, used.signal))
        else tryOut = this.notStarted(facts.start.error)
        if (abort.signal.aborted) throw new Stopped()
        const after = await this.host.stateTree(place.folder, `try-${threadId}`).catch(() => undefined)
        const wrote = before && after ? ((await changedBetween(place.folder, before, after)) ?? []) : []
        if (wrote.length) notes.push(`While it ran, the application wrote into the repository: ${wrote.slice(0, 10).join(', ')}${wrote.length > 10 ? ' and more' : ''}. Do not commit what does not belong to your change.`)
        if (facts.start.ok && facts.start.file && by === 'agent' && tryOut.state === 'tried' && await this.propose(threadId, place, facts.start.file)) {
          notes.push(`The app wrote how it starts into ${START_FILE}, because the repository did not say it. Commit it with your change: whoever merges the pull request agrees to it.`)
        }
        if (tryOut.refused?.length && facts.newSites.length) notes.push(`Your change adds addresses under "sites" in ${START_FILE}. They count once it is merged.`)
        if (after) tryOut.tree = after
      }
      const left = await this.host.steps.tried(threadId, { tryOut, summary: words, ...(before ? { before } : {}) })
      this.host.log?.info(`[threads] thread ${threadId} tried out: ${tryOut.state}${tryOut.why ? ` (${tryOut.why})` : ''}, ${countTry(tryOut.lines).held} of ${tryOut.lines.length} lines hold${tryOut.refused?.length ? `; refused: ${tryOut.refused.join(', ')}` : ''}`)
      return { tryOut, left, notes }
    } finally {
      clearInterval(looks)
      this.atWork.delete(abort)
      if (this.running.get(threadId) === abort) this.running.delete(threadId)
    }
  }

  private result(state: TryOut['state'], kind: TryOutKind, more: Partial<TryOut> = {}): TryOut {
    return { at: this.host.now().toISOString(), state, kind, lines: [], extras: [], ...more }
  }

  private notStarted(why: string, kind: TryOutKind = 'web'): TryOut {
    return this.result('not_started', kind, { why: cut(redactSecretsInText(oneLine(why)), TRY_OUT_LIMITS.whyChars) })
  }

  private notTried(kind: TryOutKind, why: string, more: Partial<TryOut> = {}): TryOut {
    return this.result('not_tried', kind, { why: cut(redactSecretsInText(oneLine(why)), TRY_OUT_LIMITS.whyChars), ...more })
  }

  /** Starts what was found and has it tried. */
  private async start(threadId: string, thread: ThreadRecord, place: TryOutPlace, facts: ProjectFacts, start: AppStart, signal: AbortSignal, notes: string[], used: AbortSignal): Promise<{ tryOut: TryOut; words: string }> {
    const lost = (tryOut: TryOut) => ({ tryOut, words: '' })
    const { runCommand: _setting, basePort, env, threads } = await this.host.environment(threadId)
    const variables = { ...env, ...Object.fromEntries(facts.made) }
    await this.host.clear(thread).catch(() => undefined)
    if (start.kind === 'command') {
      if (!tryCommandsHere()) return lost(this.notTried('command', 'commands cannot be tried apart here'))
      if (start.setup) {
        const setup = await this.host.setup(start.setup, facts.cwd, variables, start.waitSeconds * 1000)
        if (signal.aborted) throw new Stopped()
        if (setup.state !== 'done') {
          notes.push(`The end of what it wrote:\n${setup.output || '(nothing)'}`)
          return lost(this.notStarted(notStartedWhy({ command: start.setup, running: setup.state === 'timed_out', output: setup.output ?? '', waitSeconds: start.waitSeconds }), 'command'))
        }
      }
      return this.test(threadId, thread, place, facts, start, {}, signal, used)
    }
    const kind = usedAs(start.kind)
    const screen = start.kind === 'window' ? this.host.screen?.() : undefined
    if (start.kind === 'window') {
      const why = screen ? await screen.unavailable() : NO_SCREEN
      if (why) return lost(this.notTried(kind, why.replace(/\.$/, '')))
    }
    const before = new Set((await screen?.windows())?.map(window => window.id))
    const { apps } = this.host
    const appId = tryAppId(threadId)
    try {
      try {
        await apps.start({
          thread: { id: appId },
          // Last of all: the ports of the threads stay their own
          threads: [...threads, { id: appId, createdAt: '9999' }],
          config: { environment: { runCommand: start.command, basePort } },
          cwd: facts.cwd, env: variables, by: 'thread', restart: true,
        })
      } catch (error) {
        return lost(this.notStarted(error instanceof Error ? error.message : String(error), kind))
      }
      if (screen) {
        const { window, status } = await this.openedWindow(appId, screen, before, start.waitSeconds * 1000, signal)
        if (signal.aborted) throw new Stopped()
        if (!window) {
          notes.push(`The end of what it wrote:\n${status?.output || '(nothing)'}`)
          return lost(this.notStarted(notStartedWhy({ command: start.command ?? '', kind: 'window', running: status?.running === true, exitCode: status?.exitCode ?? null, output: status?.output ?? '', waitSeconds: start.waitSeconds }), kind))
        }
        this.host.log?.info(`[threads] thread ${threadId}: its program opened a window`)
        const tested = await this.test(threadId, thread, place, facts, start, { program: { screen, app: window.app, title: window.title, before } }, signal, used)
        await this.noteEnd(appId, notes)
        return tested
      }
      const { page, error, status } = await apps.waitForPage(appId, {
        path: start.ready ?? start.path, strict: start.ready !== undefined, ms: start.waitSeconds * 1000, stopped: () => signal.aborted,
        ...(start.port ? { port: start.port } : {}),
      })
      if (signal.aborted) throw new Stopped()
      if (!page) {
        notes.push(`The end of what it wrote:\n${status?.output || '(nothing)'}`)
        const why = notStartedWhy({ command: start.command ?? '', running: status?.running === true, exitCode: status?.exitCode ?? null, output: status?.output ?? '', waitSeconds: start.waitSeconds })
        return lost(this.notStarted(error !== undefined && status?.running ? `\`${cut(start.command ?? '', 80)}\` answers ${start.ready ?? start.path} with an error (${error})${status.output ? ` (${lastLine(status.output)})` : ''}` : why, kind))
      }
      this.host.log?.info(`[threads] thread ${threadId}: its application answers at ${page.origin}`)
      const tested = await this.test(threadId, thread, place, facts, start, { origin: page.origin }, signal, used)
      await this.noteEnd(appId, notes)
      return tested
    } finally {
      await apps.stop(appId).catch((error: unknown) => this.host.log?.warn(`[threads] the application of ${threadId} was not stopped: ${error instanceof Error ? error.message : String(error)}`))
    }
  }

  /** Waits until the program shows a window that was not there before; without one, how the program stands. */
  private async openedWindow(appId: string, screen: TryOutScreen, before: ReadonlySet<string>, ms: number, signal: AbortSignal): Promise<{ window?: { app: string; title: string }; status?: ThreadAppStatus }> {
    const until = Date.now() + ms
    for (;;) {
      const window = (await screen.windows()).find(({ id }) => !before.has(id))
      if (window) return { window }
      const status = await this.host.apps.status(appId)
      if (!status?.running || signal.aborted || Date.now() >= until) return { ...(status ? { status } : {}) }
      await new Promise(resolve => setTimeout(resolve, WINDOW_LOOK_MS))
    }
  }

  private async noteEnd(appId: string, notes: string[]): Promise<void> {
    const now = await this.host.apps.status(appId)
    if (!now || now.running) return
    const said = lastLine(now.output)
    notes.push(`The application ended${now.exitCode !== null ? ` with exit code ${now.exitCode}` : ''} while it was tried out${said ? `: ${said}` : '.'}`)
  }

  /** Lets the agent that knows nothing of the change use it. */
  private async test(threadId: string, thread: ThreadRecord, place: TryOutPlace, facts: ProjectFacts, start: AppStart, { origin, program }: Running, signal: AbortSignal, used: AbortSignal): Promise<{ tryOut: TryOut; words: string }> {
    const browser = this.host.browser()
    const kind = usedAs(start.kind)
    const record = thread.runSteps!
    const lines = record.lines?.length ? record.lines : [thread.title]
    const tally = new TryTally(lines, start.kind)
    const refused = new Set<string>()
    const address = origin && `${origin}${start.path}`
    const byValue = new Map([...facts.made].map(([name, value]) => [value, name]))
    let film: TryFilm | undefined
    let sessionId = ''
    let isFilmed = false
    let stopListening = () => {}
    let reminded = false
    const clean = async (text: string) => redactSecretsInText(redactFilledValues(sessionId && origin ? await browser!.redactBrowserSecretsAsync(sessionId, text).catch(() => '') : text, byValue))
    if (origin && !browser) return { tryOut: this.notTried(kind, 'there is no browser here'), words: '' }
    const filmed = async (work: Promise<void>) => within(work, BROWSER_STEP_MS, 'The film')
      .then(() => { isFilmed = true })
      .catch((error: unknown) => this.host.log?.warn(`[threads] thread ${threadId}: trying it out is not filmed: ${error instanceof Error ? error.message : String(error)}`))

    let result: TryOutChildResult
    try {
      result = await this.host.tester!(thread.sessionId!, {
        name: `Try out: ${thread.title}`,
        timeoutMs: TRY_OUT_LIMITS.minutes * 60_000,
        signal: AbortSignal.any([signal, used]),
        tools: {
          result: async input => tally.record({ ...input, line: input.line ?? undefined, also: input.also ? await clean(input.also) : undefined, sentence: await clean(input.sentence) }, Date.now()),
          ...(start.kind === 'command' ? {
            command: async ({ command }) => {
              const ran = await runTryCommand({ sessionId, command, cwd: facts.cwd, readable: [place.folder], signal })
              tally.acted(Date.now())
              return { ok: true, message: redactFilledValues(triedCommandText(ran), byValue) }
            },
          } : {}),
          ...(program ? { onScreen: true as const } : {}),
          unfinished: () => {
            const missing = reminded ? undefined : tally.missing()
            reminded = true
            return missing && tryOutReminder(missing)
          },
        },
        opened: async id => {
          sessionId = id
          if (origin) {
            setTryOutBrowsing(id, {
              appOwner: threadAppOwner(tryAppId(threadId)), folder: place.workDir, address: origin, sites: facts.sites, production: facts.production, made: facts.made,
              refused: host => { if (refused.size < TRY_OUT_LIMITS.refused) refused.add(host.slice(0, 200)) },
            })
            const page = await within(browser!.createForSessionAsync(id), BROWSER_STEP_MS, 'Opening the browser')
            await within(browser!.navigate(page, address!), FIRST_PAGE_MS, 'Its first page')
            if (start.kind === 'web' && browser!.startFilm) await filmed(browser!.startFilm(id))
            stopListening = this.follow(id, tally)
          } else if (program) {
            program.screen.lend(id, thread.sessionId!, program.before)
            await filmed(program.screen.startFilm(id))
            stopListening = this.follow(id, tally)
          }
          return tryOutMessage({ title: thread.title, lines, kind: start.kind, accounts: program ? [] : facts.accounts, sites: facts.sites, ...(program ? { window: program } : {}), ...(record.askedFor ? { askedFor: record.askedFor } : {}), ...(address ? { address } : {}), ...(record.lookAt ? { lookAt: record.lookAt } : {}) })
        },
        closed: async id => {
          stopListening()
          try {
            if (isFilmed && !signal.aborted) film = await this.keepFilm(threadId, record, tally, clean, to => (program ? filmOfScreen(program.screen, id, to) : filmOfBrowser(browser!, id, to)))
          } finally {
            program?.screen.takeBack(id)
            if (origin) {
              browser!.destroyForSession(id)
              setTryOutBrowsing(id, undefined)
            }
          }
        },
      })
    } catch (error) {
      if (signal.aborted) throw new Stopped()
      return { tryOut: this.notTried(kind, `it could not be opened (${error instanceof Error ? error.message : String(error)})`, { ...(refused.size ? { refused: [...refused] } : {}) }), words: '' }
    }
    if (signal.aborted || (result.ended === 'stopped' && !used.aborted)) throw new Stopped()

    const app = origin ? await this.host.apps.settled(tryAppId(threadId), origin) : program ? await this.host.apps.status(tryAppId(threadId)) : undefined
    const open = result.ended === 'stopped' ? 'The budget of the run was used up before this was tried.' : result.ended === 'timeout'
      ? `The ${TRY_OUT_LIMITS.minutes} minutes for it were over before this was tried.`
      : app && !app.running ? 'The application ended before this was tried.'
        : result.ended === 'failed' ? 'The agent that tries it out broke off before this was tried.' : 'It was not said whether this holds.'
    const found = tally.outcome(open)
    const { held, notHeld } = countTry(found.lines)
    const more = { sessionId: result.sessionId, ...(refused.size ? { refused: [...refused] } : {}) }
    if (held + notHeld === 0 && found.lines.every(line => line.sentence === open)) {
      const why = result.ended === 'stopped' ? BUDGET_USED : result.ended === 'timeout' ? `it took longer than ${TRY_OUT_LIMITS.minutes} minutes`
        : app && !app.running ? 'the application ended before anything was tried'
          : result.ended === 'failed' ? `the agent that tries it out could not work (${cut(oneLine(await clean(result.text)) || 'no reason was given', 160)})`
            : 'the agent that tries it out said nothing about any line'
      return { tryOut: this.notTried(kind, why, { ...more, lines: found.lines }), words: '' }
    }
    return {
      tryOut: this.result('tried', kind, { ...found, ...more, ...(film ? { film } : {}) }),
      words: result.ended === 'completed' ? await clean(result.text) : '',
    }
  }

  /** What the agent does in its browser or on the screen: each thing done there is one that a result can rest on. */
  private follow(sessionId: string, tally: TryTally): () => void {
    const calls = new Map<string, { at: number; input: Record<string, unknown> }>()
    let phone = false
    return this.host.listen(sessionId, event => {
      if (!event?.toolUseId || event.parentToolUseId) return
      if (event.type === 'tool_start') {
        const call = calls.get(event.toolUseId)
        calls.set(event.toolUseId, { at: call?.at ?? Date.now(), input: { ...call?.input, ...event.input } })
        return
      }
      if (event.type !== 'tool_result') return
      const call = calls.get(event.toolUseId)
      calls.delete(event.toolUseId)
      const name = event.toolName ? (parseMcpToolName(event.toolName)?.tool ?? event.toolName) : ''
      if (event.isError) return
      if (name === 'computer_use') {
        if (!NOT_USE_ON_SCREEN.has(String({ ...call?.input, ...event.input }.action))) tally.acted(call?.at ?? Date.now())
        return
      }
      if (!/^(?:browser_tool|browser_handle_dialog)$/.test(name)) return
      let used = name !== 'browser_tool'
      for (const command of browserCommands({ ...call?.input, ...event.input }.command)) {
        const word = command.split(/\s/, 1)[0]!.toLowerCase()
        const width = /^window-resize\s+(\d+)/i.exec(command)?.[1]
        const device = /(?:^device|\s--device)[\s=]+(\w+)/i.exec(command)?.[1]?.toLowerCase()
        if (width) phone = Number(width) <= PHONE_WIDTH
        if (device) phone = device === 'phone'
        if (!NOT_USE.has(word)) used = true
      }
      if (used) tally.acted(call?.at ?? Date.now(), { phone })
    })
  }

  /** Ends the film and puts it where it stays, in place of those of the thread's earlier tries; each result gets its second of it. */
  private async keepFilm(threadId: string, record: ThreadRunSteps, tally: TryTally, clean: (text: string) => Promise<string>, make: (to: FilmTo) => Promise<MadeFilm | null>): Promise<TryFilm | undefined> {
    try {
      const folder = this.host.films(threadId)
      rmSync(folder, { recursive: true, force: true })
      const about = tally.about()
      const film = await within(make({ folder, name: `${record.round}-${(record.tries ?? 0) + 1}`, marks: about.map(({ from, until }) => ({ from, until })) }), FILM_MS, 'The film')
      if (!film) return undefined
      const pictures = about.flatMap(({ found }, i) => {
        const mark = film.marks[i]
        if (!mark) return []
        if (mark.second !== undefined) found.second = mark.second
        return [{ ...('line' in found ? { line: found.line } : { extra: tally.extras.indexOf(found) }), file: mark.picture }]
      })
      // a page may show a password or a key as the name of one of its buttons
      const words = new Map<string, string>()
      for (const { what } of film.steps) if (what && !words.has(what)) words.set(what, oneLine(await clean(what)))
      const steps = film.steps.map(({ what, ...step }) => ({ ...step, ...(what && words.get(what) ? { what: words.get(what)! } : {}) }))
      return { width: film.width, height: film.height, ...(film.video ? { video: film.video } : {}), pictures, steps }
    } catch (error) {
      this.host.log?.warn(`[threads] thread ${threadId}: the film of the try was not kept: ${error instanceof Error ? error.message : String(error)}`)
      return undefined
    }
  }

  // ─── What the project says ────────────────────────────────────────────────

  private async facts(threadId: string, thread: ThreadRecord, place: TryOutPlace): Promise<ProjectFacts> {
    const { folder, workDir, base } = place
    const dirs = [...new Set([workDir, folder])]
    let file: string | null = null
    let cwd = workDir
    for (const dir of dirs) {
      file = plainFile(folder, dir, START_FILE, START_FILE_MAX_BYTES)
      if (file === null) continue
      cwd = dir
      break
    }
    const setting = (await this.host.environment(threadId)).runCommand
    const now = readBrowserProjectFile(workDir)
    const local = localOf(now.exists ? now.parsed : undefined)
    const made = madePasswords(local)
    const start = withMadePasswords(findStart({ setting, file, ...(thread.runSteps?.said ? { said: thread.runSteps.said } : {}), hints: hintsOf(workDir, folder, local) }), [...made.keys()])

    // As the branch had it that the work started from: what the work itself wrote gives it no rights
    const from = (await git(folder, ['merge-base', 'HEAD', base]))?.trim()
    const before = async (dir: string, name: string) => {
      const path = relative(folder, join(dir, ...name.split('/'))).split(sep).join('/')
      return from ? git(folder, ['show', `${from}:${path}`]) : null
    }
    const oldStart = await before(cwd, START_FILE)
    const agreed = oldStart ? readStartFile(oldStart) : null
    const sites = agreed?.ok ? agreed.file.sites ?? [] : []
    const oldBrowser = await before(now.folder && now.folder.startsWith(folder) ? now.folder : workDir, `.nexgile/${BROWSER_PROJECT_FILE_NAME}`)
    const trusted = now.exists && browserProjectApprovalState(now) === 'trusted'
    const accounts = local ? listFillNames({ ...now.parsed, environments: [local] }).flatMap(entry => entry.names).filter(({ name }) => {
      if (trusted) return true
      return Object.entries(local.accounts).some(([account, config]) => (['email', 'username', 'password', 'authenticator'] as const).some(field => {
        if (config[field] === undefined || fillName(local.name, account, field) !== name) return false
        const ref = parseSecretRef(config[field], field)
        return ref.ok && isNonSecretRef(ref.ref)
      }))
    }).map(({ name, shown }) => (shown ? `${name} (${shown})` : name)) : []
    return {
      start,
      cwd: start.ok && start.start.from === 'setting' ? workDir : cwd,
      sites,
      newSites: start.ok ? start.start.sites.filter(site => !sites.includes(site)) : [],
      production: [...new Set([...productionOf(now.exists ? now.parsed : undefined), ...productionOf(oldBrowser ? parseBrowserProjectFile(oldBrowser) : undefined)])],
      made,
      ownPassword: !!start.changed,
      accounts,
    }
  }

  /** Writes how the application starts into the checkout, once for a project. True when it did. */
  private async propose(threadId: string, place: TryOutPlace, file: StartFile): Promise<boolean> {
    const { threads } = await this.host.environment(threadId)
    if (threads.some(thread => thread.runSteps?.proposedStart)) return false
    try {
      const path = join(place.workDir, ...START_FILE.split('/'))
      const dir = dirname(path)
      mkdirSync(dir, { recursive: true })
      // Not through a link that the repository has in its place, and never over a file
      if (!lstatSync(dir).isDirectory()) return false
      writeFileSync(path, startFileText(file), { flag: 'wx' })
      this.host.change(threadId, steps => { steps.proposedStart = true; return true })
      return true
    } catch {
      return false
    }
  }
}

interface FilmTo { folder: string; name: string; marks: Array<{ from: number; until: number }> }

async function filmOfBrowser(browser: TryOutBrowser, sessionId: string, to: FilmTo): Promise<MadeFilm | null> {
  const film = await browser.finishFilm!(sessionId, to)
  return film && { ...film, steps: filmSteps(film.steps) }
}

async function filmOfScreen(screen: TryOutScreen, sessionId: string, { folder, ...about }: FilmTo): Promise<MadeFilm | null> {
  const film = await screen.finishFilm(sessionId, folder, about)
  return film && { width: film.width, height: film.height, ...(film.video ? { video: film.video } : {}), marks: film.marks ?? [], steps: screenFilmSteps(film.steps) }
}

/** What the repository's files say about its start: its local environment first, then what programs' own files say. */
function hintsOf(workDir: string, root: string, local: BrowserEnvironment | undefined): StartHint[] {
  const own: StartHint[] = local?.start ? [{ command: local.seed ? `{ ${local.seed}\n} && ${local.start}` : local.start, file: `.nexgile/${BROWSER_PROJECT_FILE_NAME}` }] : []
  let files: string[] = []
  try {
    files = readdirSync(workDir)
  } catch {
    // Nothing is known of it then
  }
  return [...own, ...startHints({ files, packageJson: plainFile(root, workDir, 'package.json', 1024 * 1024), makefile: plainFile(root, workDir, 'Makefile', 1024 * 1024) })]
}

/** What the building agent gave as the start, in the words of the start file. */
function saidOf(input: TryItOutToolInput): SaidStart {
  const { start, setup, kind, port, path, ready, wait_seconds: waitSeconds } = input
  return Object.fromEntries(Object.entries({ start, setup, kind, port, path, ready, waitSeconds }).filter(([, value]) => value !== undefined && value !== null && value !== '')) as SaidStart
}

/** Why it is not tried again in this round, or undefined when it can be. */
function overLimit(record: ThreadRunSteps): string | undefined {
  if ((record.sentBack ?? 0) > TRY_OUT_LIMITS.sendBacks || (record.tries ?? 0) >= TRY_OUT_LIMITS.tries) return 'It was tried out as often as it can be in this run. Go on, and say in your report what does not hold.'
  return undefined
}

const askHow = (hasScreen: boolean): string => [
  'Before your run ends, your change is tried out in the running application by an agent that does not know it, and you have not called try_it_out yet.',
  `Call it now, with how the README says the application starts (start, and setup when it needs data or a database). For something without pages say kind "api" or "command"${hasScreen ? ', for a program that opens windows "window"' : ''}. When it cannot be started here, call it all the same with what comes closest: its answer says why it did not start, and people read that.`,
  'Then end with your report again.',
].join('\n')

/** What the building agent reads of a try. */
function answerOf({ tryOut, left, notes }: Ran): string {
  const { total, held, notHeld } = countTry(tryOut.lines)
  const say = (): string => {
    if (tryOut.state === 'not_started') {
      return `${trySummary(tryOut)}\n${left > 0 ? `When your change is the cause, repair it. When it starts in another way, call try_it_out again with it (or put ${START_FILE} right). When it cannot be started here at all, go on: the pull request will say so in its first lines.` : 'Go on: the pull request will say so in its first lines.'}`
    }
    if (tryOut.state === 'not_tried') return `${trySummary(tryOut)} Go on with the next step: the pull request will say so.`
    if (notHeld > 0) return tryFindingsMessage(tryOut, left)
    const open = tryOut.lines.filter(line => line.result === 'could_not_try')
    const extras = tryOut.extras.filter(extra => extra.result === 'does_not_hold')
    return [
      held === total ? `Another agent tried the application out as a user: ${total === 1 ? 'the line holds' : `all ${total} lines hold`}.` : `Another agent tried the application out as a user: ${held} of ${total} lines hold, and none was found that does not.`,
      ...open.map(line => `- Line ${line.line} could not be tried: ${line.sentence}`),
      ...(extras.length ? ['Beyond the lines, this went wrong. Repair it when your change brought it; else leave it and name it in your report:', ...extras.map(extra => `- ${extra.what}: ${extra.sentence}`)] : []),
      'Go on with the next step. When you change files that matter now, call try_it_out again.',
    ].join('\n')
  }
  return [say(), ...notes].join('\n\n')
}
