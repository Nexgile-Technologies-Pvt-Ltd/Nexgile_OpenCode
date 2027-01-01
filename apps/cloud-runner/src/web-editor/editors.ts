/**
 * The editor in the browser (SHW-6, docs/cloud/web-editor.md): an open build of VS Code that runs in this workspace, one for each person who opens it.
 *
 * - **Where it runs:** in the sandbox of a terminal, like every command of the workspace: the same user, the workspace's variables, its Git sign-in (in
 *   the person's own name, where the organisation chose that), its network list, its process limit. It sees nothing of the runner, and of the editor's
 *   folder (`<data>/.nexgile-editor`) only the program, read-only, and the one person's own part. No other command sees that folder.
 * - **What it is:** a layer that the workspace fetches when somebody asks for the editor (`../layers/layer.ts`, `version.ts`), and `front.mjs` before it,
 *   which says there what it does.
 * - **Who reaches it:** platform-api's previews door, with a token that names the person twice: as the one whose editor it is and as the one who asks
 *   (`previews.ts`). The runner then adds the key of this start. The port router does not know the editor's own port.
 * - **What is kept:** a person's settings and the list of their extensions, by the platform. This part takes them from the open call and gives every change
 *   back through `keep`, again and again until the platform has it.
 * - **When it ends:** when the person closes it, when no window was open for `IDLE_MS`, when the editor or the terminal is switched off, with the runner.
 *   What is not saved in a file stays in the person's part of the volume, and is there with the next start.
 *
 * Logs carry the person's id, results, times and sizes; never a path, a setting or the name of an extension.
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { lstatSync, mkdirSync, realpathSync, statSync } from 'node:fs'
import { totalmem, freemem } from 'node:os'
import { dirname, join, posix } from 'node:path'
import { createInterface } from 'node:readline'
import type { WebEditorExtension, WebEditorProblem, WebEditorStatus } from '@nexgile/platform-client'
import { WEB_EDITOR_KEPT_CHARS, WEB_EDITOR_PORT, WebEditorChange, webEditorOwner, type RunnerWebEditorKept, type WebEditorOpenArgs, type WebEditorOpenResult } from '@nexgile/platform-client/internal'
import type { InboundSocket } from '@nexgile/server-core/dev-servers/port-router'
import type { CommandLauncher } from '@nexgile/shared/sandbox/command-launcher'
import { cgroupFreeMb, cgroupLimitMb } from '@nexgile/shared/utils/cgroup-memory'
import { LayerError, type LayerDescription, type Layers } from '../layers/layer.ts'
import { logEvent } from '../log.ts'
import type { OwnSecrets } from '../own-secrets/index.ts'
import { terminalEnv } from '../terminal.ts'
import { editorFolder } from './folder.ts'
import { EDITOR_KEY_HEADER, type WayToEditor } from './way.ts'
import { EDITOR_DEFAULTS, EDITOR_THEMES, EXTENSION_STORE, WEB_EDITOR_LAYER } from './version.ts'

export const FRONT_SCRIPT = join(import.meta.dir, 'front.mjs')

/** The address that the visitor's browser has, as the door says it to every app. */
const ADDRESS_HEADER = 'x-nexgile-preview-address'

/** Without a window for so long, an editor gives its memory back. */
export const IDLE_MS = 30 * 60_000
/** Editors of one workspace at once. */
export const MOST_EDITORS = 8
/** A start needs so much free memory. */
const FREE_MB = 500
const START_LIMIT_MS = 45_000
const STOP_LIMIT_MS = 8_000
const OPEN_LIMIT_MS = 6_000
/** A window sends a sign of life of some bytes every few seconds; what a person does is more. */
const SIGN_OF_LIFE_BYTES = 200
/** How long a window that lost its connection finds everything as it was. */
const GRACE_SECONDS = 3 * 60 * 60
const KEEP_AGAIN_MS = [2_000, 10_000, 30_000, 60_000, 5 * 60_000]

export type KeepSettings = (person: string, change: WebEditorChange) => Promise<RunnerWebEditorKept['result']>

export interface WebEditorsOptions {
  launch: CommandLauncher
  layers: Layers
  layer?: LayerDescription
  dataDir: string
  configDir: string
  homeDir: string
  workspaceRoot: string
  /** The environment of the workspace's commands before the launcher's own. */
  env: () => Readonly<Record<string, string | undefined>>
  isOn: () => boolean
  /** The editor settings of the workspace, under VS Code's own names. */
  workspaceSettings?: () => Record<string, unknown>
  /** Whether what lies in a folder may start by itself (RUN-05). */
  isTrusted?: (folder: string) => boolean
  personGit?: { shellOpened(sessionId: string, personId: string | null): Promise<void> }
  /** The editor's person has secrets of their own (CTL-8): its terminals and tasks find them. */
  ownSecrets?: Pick<OwnSecrets, 'isOn' | 'shellOpens' | 'shellClosed'>
  keep: KeepSettings
  /** The person at an editor did something: the workspace is in use. */
  used?: () => void
  store?: string
  front?: string
  timeScale?: number
  now?: () => number
  memory?: () => { totalMb: number | null; freeMb: number | null }
}

type News = { event: string } & Record<string, unknown>

/** One start of one person's editor. */
interface Run {
  child: ChildProcess | null
  key: string
  socket: string | null
  startedAt: number
  /** Resolves once it is ready or over. */
  settled: Promise<void>
}

class Editor {
  phase: WebEditorStatus['phase'] = 'off'
  percent: number | null = null
  problem: WebEditorProblem | null = null
  detail: string | null = null
  readyMs: number | null = null
  memoryMb: number | null = null
  windows = 0
  folder: string | null = null
  store: WebEditorStatus['store'] = null
  extensions: WebEditorExtension[] = []
  settings: WebEditorStatus['settings'] = 'kept'
  run: Run | null = null
  typedAt = 0
  /** When it had a window last. */
  seenAt = 0
  /** The end of the start before: two editors on one folder would write into each other's files. */
  ending: Promise<void> = Promise.resolve()
  readonly opening = new Map<number, (isOpen: boolean) => void>()
  constructor(readonly person: string, readonly home: string) {}
}

const TERMINAL = 'terminal' as const

/** The name of a person's sandbox: the same for every start, and none that a chat can have. */
export const sandboxOf = (person: string): string => `ed-${createHash('sha256').update(person).digest('hex').slice(0, 20)}`

const isFolder = (path: string): boolean => {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

const PROBLEM_OF: Record<LayerError['problem'], WebEditorProblem> = { processor: 'processor', disk_full: 'disk', not_reached: 'not_reached', wrong_sum: 'damaged', not_unpacked: 'not_started' }

/** The editor's page for a folder and a place in a file, as VS Code for the browser reads it. */
export function pageOf(folder: string, file?: { path: string; line?: number; column?: number }): string {
  const query = new URLSearchParams({ folder })
  if (file) {
    const at = `vscode-remote://remote${file.path.split('/').map(encodeURIComponent).join('/')}${file.line ? `:${file.line}${file.column ? `:${file.column}` : ''}` : ''}`
    query.set('payload', JSON.stringify([...(file.line ? [['gotoLineMode', 'true']] : []), ['openFile', at]]))
  }
  return `/?${query}`
}

export class WebEditors {
  private readonly editors = new Map<string, Editor>()
  private readonly folder: string
  private readonly layer: LayerDescription
  private readonly now: () => number
  private readonly timer: ReturnType<typeof setInterval>
  private readonly keeping = new Map<string, Promise<void>>()
  private openings = 0
  private isOver = false

  constructor(private readonly o: WebEditorsOptions) {
    this.folder = editorFolder(o.dataDir)
    this.layer = o.layer ?? WEB_EDITOR_LAYER
    this.now = o.now ?? Date.now
    // There from the start on: a command that began before the first editor would see a folder that comes later
    mkdirSync(join(this.folder, 'people'), { recursive: true, mode: 0o700 })
    this.timer = setInterval(() => this.lookAround(), Math.max(200, 60_000 * (o.timeScale ?? 1)))
    this.timer.unref?.()
  }

  /** Starts the person's editor when it does not run, or opens what they ask for in the one that does. It does not wait for the start. */
  async open(args: WebEditorOpenArgs): Promise<WebEditorOpenResult> {
    const editor = this.editorOf(args.person)
    if (this.isOver || !this.o.isOn()) {
      this.failed(editor, 'switched_off', null)
      return { status: this.statusOf(editor), page: null, isShown: false }
    }
    const what = this.placeOf(args, editor)
    editor.folder = what.folder
    if (editor.phase === 'ready' && editor.run?.child) {
      const isShown = what.file !== undefined && !args.anew && await this.showFile(editor, what.file)
      return { status: this.statusOf(editor), page: pageOf(what.folder, what.file), isShown }
    }
    if (editor.phase === 'off' || editor.phase === 'failed') this.start(editor, args.profile)
    return { status: this.statusOf(editor), page: null, isShown: false }
  }

  state(person: string): WebEditorStatus {
    return this.statusOf(this.editors.get(person) ?? new Editor(person, this.homeOf(person)))
  }

  async close(person: string, why = 'closed'): Promise<WebEditorStatus> {
    const editor = this.editors.get(person)
    if (editor?.run) await this.stop(editor, why)
    else if (editor?.phase === 'failed') this.off(editor)
    return this.state(person)
  }

  /** Where the page of this person's editor is, and its key; null: it does not run. */
  wayTo(person: string): WayToEditor | null {
    const run = this.editors.get(person)?.run
    return run?.socket && this.editors.get(person)?.phase === 'ready' ? { socket: run.socket, port: WEB_EDITOR_PORT, key: run.key } : null
  }

  /** For the port router: what a person starts in a terminal of their editor opens in the workspace's browser like what they start in its own terminal. */
  inboundSockets(): InboundSocket[] {
    return [...this.editors.values()].flatMap(({ person, run }) => (run?.socket ? [{ owner: webEditorOwner(person), terminalId: sandboxOf(person), socket: run.socket, startedAt: run.startedAt, except: [WEB_EDITOR_PORT] }] : []))
  }

  /** Whose commands run in this sandbox (MCH-12, `personOfCommands`); null: it is no editor's. */
  personOf(sandbox: string): string | null {
    for (const person of this.editors.keys()) if (sandboxOf(person) === sandbox) return person
    return null
  }

  /** The editor or the terminal was switched off. */
  async applySwitch(): Promise<number> {
    if (this.o.isOn()) return 0
    const running = [...this.editors.values()].filter(({ run }) => run !== null)
    await Promise.all(running.map((editor) => this.stop(editor, 'switched_off')))
    return running.length
  }

  /** Editors that run now. */
  count(): number {
    return [...this.editors.values()].filter(({ run }) => run !== null).length
  }

  async shutdown(): Promise<void> {
    this.isOver = true
    clearInterval(this.timer)
    await Promise.all([...this.editors.values()].filter(({ run }) => run !== null).map((editor) => this.stop(editor, 'runner_stopping')))
    // What the last look found goes out, when the platform answers at once
    await Promise.race([Promise.all(this.keeping.values()), new Promise((resolve) => setTimeout(resolve, 3_000))])
  }

  // ── a person's editor ──────────────────────────────────────────────────────

  private homeOf = (person: string): string => join(this.folder, 'people', person)

  private editorOf(person: string): Editor {
    let editor = this.editors.get(person)
    if (!editor) this.editors.set(person, editor = new Editor(person, this.homeOf(person)))
    return editor
  }

  private statusOf(editor: Editor): WebEditorStatus {
    const { phase, percent, problem, detail, readyMs, memoryMb, windows, folder, store, extensions, settings } = editor
    const { totalMb } = this.memory()
    const bytes = this.o.layers.placeOf(this.layer) ? null : this.o.layers.bytesOf(this.layer)
    return {
      phase, percent, problem, detail, startedAt: editor.run === null ? null : new Date(editor.run.startedAt).toISOString(), readyMs, memoryMb, workspaceMemoryMb: totalMb === null ? null : Math.round(totalMb), fetchMb: bytes === null ? null : Math.ceil(bytes / 1e6), windows, folder, store,
      storeHost: new URL(this.o.store ?? EXTENSION_STORE).host, extensions, settings,
    }
  }

  private memory(): { totalMb: number | null; freeMb: number | null } {
    if (this.o.memory) return this.o.memory()
    const limit = cgroupLimitMb()
    return limit === null ? { totalMb: totalmem() / 1024 / 1024, freeMb: freemem() / 1024 / 1024 } : { totalMb: limit, freeMb: cgroupFreeMb() }
  }

  /** Folders in which an editor may write: the workspace's files and the worktrees of its threads. */
  private roots = (): string[] => [this.o.workspaceRoot, join(this.o.configDir, 'worktrees')]

  /** What the person asked for, inside of the workspace; else the folder that they had last, or the workspace's. */
  private placeOf({ folder, file, line, column }: WebEditorOpenArgs, editor: Editor): { folder: string; file?: { path: string; line?: number; column?: number } } {
    const inside = (path: string | undefined): string | null => {
      if (path === undefined) return null
      const clean = posix.normalize(path).replace(/(.)\/+$/, '$1')
      const root = this.roots().find((one) => clean === one || clean.startsWith(`${one}/`))
      if (!root) return null
      try {
        // A link in the project may lead anywhere
        const real = realpathSync(clean)
        return this.roots().some((one) => { const top = realpathSync(one); return real === top || real.startsWith(`${top}/`) }) ? clean : null
      } catch {
        return null
      }
    }
    const [at, of] = [inside(file), inside(folder)]
    const known = editor.folder !== null && isFolder(editor.folder) ? editor.folder : this.o.workspaceRoot
    const base = of !== null && isFolder(of) ? of : at !== null ? this.projectAround(isFolder(at) ? at : dirname(at)) : known
    return { folder: base, ...(at !== null && !isFolder(at) && { file: { path: at, ...(line !== undefined && { line }), ...(line !== undefined && column !== undefined && { column }) } }) }
  }

  /** The checkout that a folder is in, or the top one below the workspace. */
  private projectAround(folder: string): string {
    const roots = this.roots()
    for (let at = folder; roots.every((root) => at !== root) && at !== dirname(at); at = dirname(at)) {
      try {
        lstatSync(join(at, '.git'))
        return at
      } catch {
        // go on upwards
      }
    }
    return roots.find((root) => folder === root || folder.startsWith(`${root}/`)) === roots[0] ? roots[0]! : folder
  }

  private failed(editor: Editor, problem: WebEditorProblem, detail: string | null): void {
    Object.assign(editor, { phase: 'failed', percent: null, problem, detail: detail?.replace(/[\p{Cc}\p{Cf}]+/gu, ' ').trim().slice(0, 400) || null, memoryMb: null, windows: 0 })
  }

  private off(editor: Editor): void {
    Object.assign(editor, { phase: 'off', percent: null, problem: null, detail: null, memoryMb: null, windows: 0 })
  }

  private start(editor: Editor, profile: WebEditorOpenArgs['profile']): void {
    const others = [...this.editors.values()].filter((one) => one !== editor && one.run !== null).length
    if (others >= MOST_EDITORS) return this.failed(editor, 'busy', null)
    const { freeMb } = this.memory()
    if (freeMb !== null && freeMb < FREE_MB) return this.failed(editor, 'memory', `${Math.round(freeMb)} MB are free`)
    const run: Run = { child: null, key: randomBytes(24).toString('base64url'), socket: null, startedAt: this.now(), settled: Promise.resolve() }
    editor.run = run
    Object.assign(editor, { phase: 'starting', percent: null, problem: null, detail: null, readyMs: null })
    run.settled = this.startRun(editor, run, profile).catch((error: unknown) => {
      if (editor.run !== run) return
      this.end(editor, run)
      const problem = error instanceof LayerError ? PROBLEM_OF[error.problem] : 'not_started'
      this.failed(editor, problem, error instanceof Error ? error.message : String(error))
      logEvent('web_editor.start', { person: editor.person, result: problem, ms: this.now() - run.startedAt, reason: editor.detail }, 'warn')
    })
  }

  private async startRun(editor: Editor, run: Run, profile: WebEditorOpenArgs['profile']): Promise<void> {
    const { homeDir, layers } = this.o
    const began = performance.now()
    const program = await layers.get(this.layer, ({ step, percent }) => {
      if (editor.run === run) Object.assign(editor, { phase: 'fetching', percent: step === 'fetching' ? percent : 100 })
    })
    Object.assign(editor, editor.run === run && { phase: 'starting', percent: null })
    const fetched = performance.now()
    await editor.ending
    if (editor.run !== run) return
    const own = { data: join(editor.home, 'data'), extensions: join(editor.home, 'extensions'), shell: join(editor.home, 'shell') }
    for (const path of [editor.home, ...Object.values(own)]) mkdirSync(path, { recursive: true, mode: 0o700 })
    // Folders of the home folder that the editor writes in, in place of which this person's own stand (`mounts`). They lie beside `editor.home`, not in it: a command
    // of the editor's terminal could put a link in the place of a folder that it may write to, and the next start would mount what the link leads to.
    const beside = `${editor.home}.mounts`
    const mounts = [
      { source: join(beside, 'share'), target: join(homeDir, '.local', 'share', 'code-server') },
      { source: join(beside, 'config'), target: join(homeDir, '.config', 'code-server') },
      { source: join(beside, 'shared'), target: join(homeDir, '.vscode-oss-shared') },
    ]
    for (const { source, target } of mounts) for (const path of [source, target]) mkdirSync(path, { recursive: true, mode: 0o700 })
    const sandbox = sandboxOf(editor.person)
    await this.o.personGit?.shellOpened(sandbox, editor.person)
    await this.o.ownSecrets?.shellOpens(sandbox, sandbox, editor.person)
    const [cwd, ...more] = this.roots()
    const folder = editor.folder ?? cwd!
    const plan = await this.o.launch({
      command: join(program, 'lib', 'node'), args: [this.o.front ?? FRONT_SCRIPT, 'run'], cwd: cwd!, purpose: TERMINAL, interactive: true, sessionId: sandbox,
      env: terminalEnv(this.o.env(), { homeDir, sessionId: sandbox, history: own.shell, hasOwnSecrets: this.o.ownSecrets?.isOn === true }),
      writable: [...more, editor.home], readable: [program], mounts, inbound: { id: `ed-${randomBytes(6).toString('hex')}` },
    })
    if (editor.run !== run) return
    if (!plan.inboundSocket) throw new Error('This workspace gives its commands no network of their own, so the editor has no address.')
    run.socket = plan.inboundSocket
    // Not of the runner's own terminal, when it has one
    const child = spawn(plan.file, plan.args, { env: plan.env, stdio: ['pipe', 'pipe', 'pipe'], detached: true })
    run.child = child
    child.stdin!.on('error', () => undefined)
    let said = ''
    child.stderr!.on('data', (chunk: Buffer) => { said = (said + chunk.toString()).slice(-2_000) })
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('It did not start in time.')), START_LIMIT_MS)
      child.once('error', (error) => { clearTimeout(timer); reject(error) })
      createInterface({ input: child.stdout! }).on('line', (line) => {
        let news: News
        try {
          news = JSON.parse(line) as News
        } catch {
          return
        }
        if (news.event === 'ready' && editor.run === run) {
          clearTimeout(timer)
          Object.assign(editor, { phase: 'ready', readyMs: Math.round(performance.now() - fetched), seenAt: this.now() })
          logEvent('web_editor.start', { person: editor.person, result: 'ready', ms: Math.round(performance.now() - began), readyMs: editor.readyMs })
          resolve()
        } else if (news.event === 'failed') said = String(news.why ?? '')
        else this.hear(editor, run, news)
      })
      child.once('close', (code, signal) => {
        clearTimeout(timer)
        const why = said.trim().split('\n').at(-1)?.slice(0, 300) || (signal ? `it was ended by ${signal}` : `exit ${code}`)
        reject(new Error(why))
        if (editor.run !== run || editor.phase !== 'ready') return
        this.end(editor, run)
        this.failed(editor, 'ended', why)
        logEvent('web_editor.end', { person: editor.person, why: 'ended', reason: why, ms: this.now() - run.startedAt }, 'warn')
      })
      child.stdin!.write(`${JSON.stringify({ start: {
        key: run.key, keyHeader: EDITOR_KEY_HEADER, addressHeader: ADDRESS_HEADER, port: WEB_EDITOR_PORT, program, folder, home: editor.home, data: own.data, extensions: own.extensions, temp: '/tmp/editor',
        store: this.o.store ?? EXTENSION_STORE, defaults: { ...EDITOR_DEFAULTS, ...this.workspaceDefaults() }, themes: EDITOR_THEMES, appName: 'VS Code in the browser', graceSeconds: GRACE_SECONDS,
        signOfLife: SIGN_OF_LIFE_BYTES, isTrusted: this.o.isTrusted?.(folder) ?? false, profile,
      } })}\n`)
    })
  }

  /** The workspace's own editor settings go by the same names (editor-settings.json). */
  private workspaceDefaults(): Record<string, unknown> {
    try {
      return Object.fromEntries(Object.entries(this.o.workspaceSettings?.() ?? {}).filter(([name]) => /^(?:editor|files|terminal\.integrated)\.|^\[/.test(name)))
    } catch {
      return {}
    }
  }

  private hear(editor: Editor, run: Run, news: News): void {
    if (editor.run !== run) {
      // Its last words: what changed a moment before the end
      if (news.event === 'changed') this.keepChange(editor, null, news)
      return
    }
    if (news.event === 'usage') {
      editor.memoryMb = Math.max(0, Math.round(Number(news.memoryMb) || 0))
      editor.windows = Math.ceil((Number(news.windows) || 0) / 2)
      if (editor.windows > 0) editor.seenAt = this.now()
      const typedAt = Math.min(Number(news.typedAt) || 0, this.now())
      if (typedAt > editor.typedAt) {
        editor.typedAt = typedAt
        this.o.used?.()
      }
    } else if (news.event === 'store') editor.store = news.state === 'ok' || news.state === 'not_allowed' ? news.state : 'away'
    else if (news.event === 'extensions' && Array.isArray(news.extensions)) {
      editor.extensions = (news.extensions as Array<Record<string, unknown>>).slice(0, 400).map((one) => ({ id: String(one.id).slice(0, 201), name: String(one.name).slice(0, 120), version: String(one.version).slice(0, 80), isMissing: one.isMissing === true }))
    } else if (news.event === 'changed') this.keepChange(editor, run, news)
    else if (news.event === 'opened') this.opened(editor, Number(news.id), news.isOpen === true)
    else if (news.event === 'brought' && Array.isArray(news.missing) && news.missing.length > 0) logEvent('web_editor.extensions', { person: editor.person, missing: news.missing.length, store: editor.store }, 'warn')
  }

  /** Gives a change to the platform until it has it. The editor sends the next one after that, with everything that changed meanwhile. */
  private keepChange(editor: Editor, run: Run | null, news: News): void {
    const parsed = WebEditorChange.safeParse({ files: news.files, extensions: news.extensions })
    const chars = parsed.success ? Object.values(parsed.data.files).reduce((sum, text) => sum + (text?.length ?? 0), 0) : 0
    const say = (isKept: boolean) => { if (run?.child?.stdin?.writable) run.child.stdin.write(`${JSON.stringify({ kept: isKept })}\n`) }
    if (!parsed.success || chars > WEB_EDITOR_KEPT_CHARS) {
      editor.settings = 'too_large'
      setTimeout(() => say(false), KEEP_AGAIN_MS.at(-1)!).unref?.()
      return
    }
    editor.settings = 'waiting'
    const work = async (): Promise<void> => {
      for (let round = 0; ; round++) {
        let result: RunnerWebEditorKept['result'] | null
        try {
          result = await this.o.keep(editor.person, parsed.data)
        } catch (error) {
          result = null
          if (round === 0) logEvent('web_editor.settings', { person: editor.person, result: 'not_now', reason: error instanceof Error ? error.message.slice(0, 200) : String(error) }, 'warn')
        }
        if (result === 'kept' || result === 'not_theirs') {
          editor.settings = 'kept'
          return say(true)
        }
        if (result === 'too_large') editor.settings = 'too_large'
        // Its run is over: the change waits on the volume, and goes out with the next start
        if (run === null ? round > 0 : editor.run !== run) return
        await new Promise((resolve) => setTimeout(resolve, KEEP_AGAIN_MS[Math.min(round, KEEP_AGAIN_MS.length - 1)]! * (this.o.timeScale ?? 1)))
        // A person who made it smaller meanwhile is asked for what holds now
        if (result === 'too_large') return say(false)
      }
    }
    const mine = work().finally(() => { if (this.keeping.get(editor.person) === mine) this.keeping.delete(editor.person) })
    this.keeping.set(editor.person, mine)
  }

  private async showFile(editor: Editor, file: { path: string; line?: number; column?: number }): Promise<boolean> {
    if (editor.windows === 0 || !editor.run?.child?.stdin?.writable) return false
    const id = ++this.openings
    const answer = new Promise<boolean>((resolve) => {
      editor.opening.set(id, resolve)
      setTimeout(() => this.opened(editor, id, false), OPEN_LIMIT_MS).unref?.()
    })
    editor.run.child.stdin.write(`${JSON.stringify({ open: { id, ...file } })}\n`)
    return answer
  }

  private opened(editor: Editor, id: number, isOpen: boolean): void {
    editor.opening.get(id)?.(isOpen)
    editor.opening.delete(id)
  }

  private async stop(editor: Editor, why: string): Promise<void> {
    const { run } = editor
    if (!run) return editor.ending
    this.end(editor, run)
    this.off(editor)
    if (why === 'switched_off') this.failed(editor, 'switched_off', null)
    logEvent('web_editor.end', { person: editor.person, why, ms: this.now() - run.startedAt })
    await editor.ending
  }

  /** This run is not the person's editor any more. Its programs end, and its sandbox goes with its /tmp. */
  private end(editor: Editor, run: Run): void {
    if (editor.run !== run) return
    editor.run = null
    for (const id of [...editor.opening.keys()]) this.opened(editor, id, false)
    editor.ending = this.endOf(run).then(() => {
      run.socket = null
      if (editor.run !== null) return
      this.o.ownSecrets?.shellClosed(sandboxOf(editor.person))
      this.o.launch.release?.({ purpose: TERMINAL, sessionId: sandboxOf(editor.person), interactive: true })
    })
  }

  private async endOf({ child }: Run): Promise<void> {
    if (!child || child.exitCode !== null || child.signalCode !== null || child.pid === undefined) return
    if (child.stdin?.writable) child.stdin.write(`${JSON.stringify({ stop: true })}\n`)
    const timer = setTimeout(() => child.kill('SIGKILL'), STOP_LIMIT_MS)
    await new Promise((resolve) => child.once('close', resolve))
    clearTimeout(timer)
  }

  private lookAround(): void {
    const idle = IDLE_MS * (this.o.timeScale ?? 1)
    for (const editor of this.editors.values()) if (editor.phase === 'ready' && editor.windows === 0 && this.now() - editor.seenAt > idle) void this.stop(editor, 'idle')
  }
}
