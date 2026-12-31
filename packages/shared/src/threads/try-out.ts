/**
 * CWK-4: a third agent tries the change out in the running application, as a user would, before the pull request.
 *
 * What is here is what both sides agree on, without a browser or a process:
 *
 * - **How the application starts** (`findStart`): the workstream's run command, else `.nexgile/start.json` in the repository, else
 *   what the building agent read in the README (and put into the start file, so that a person can agree to it with the pull request),
 *   else what the repository's own files say (`startHints`).
 * - **What the third agent is told** (`tryOutMessage`): the item's "Done when" lines, the address, the test accounts and where to look.
 *   Never the change, the files or what the building agent said about them: it finds out what is true as somebody who opens the application.
 * - **What it says** (`TryTally`): one result for each line, `holds`, `does_not_hold` or `could_not_try`, with a sentence. A result needs
 *   something that was done in the application after the one before it. Its browser is filmed (CWK-5), and the result has the second of the film.
 * - **What comes of it**: `judgeTryOut` for the step, `tryFindingsMessage` for the building agent, which gets what does not hold back at most
 *   `TRY_OUT_LIMITS.sendBacks` times a round, and `tryOutLines` for the first lines of the pull request.
 *
 * Pure and browser-safe. The part that starts applications and agents: `packages/server-core/src/threads/try-out.ts`.
 */
import { z } from 'zod'
import { parseSitePattern } from '../config/browser-site-policy.ts'

/** The slug of the hidden mode the third agent works in (`modes/builtin.ts`). */
export const TRY_OUT_MODE_SLUG = 'try-out'

export const START_FILE = '.nexgile/start.json'
export const START_FILE_MAX_BYTES = 32_768

export const TRY_OUT_LIMITS = {
  /** Lines that are tried; the platform's items may have more, and those after it are said not to have been tried. */
  lines: 20,
  lineChars: 500,
  sentenceChars: 300,
  /** Things a user would do wrong. */
  extras: 3,
  /** How often what does not hold goes back to the building agent in a round. */
  sendBacks: 2,
  /** How often an application is started for a round at most, whatever came of it. */
  tries: 8,
  /** How long an application has to answer when nobody says otherwise, and at most. */
  waitSeconds: 180,
  waitSecondsMax: 900,
  /** How long the third agent may take. */
  minutes: 15,
  lookAtChars: 500,
  whyChars: 260,
  /** Addresses that were asked for and refused, as they are kept. */
  refused: 20,
  /** Things that were done in the browser, as the film's text has them. */
  steps: 200,
} as const

/** `web`: used by hand, its pages in a browser or its windows on the screen. `api`: it answers requests and shows no pages. `command`: a library, a command line, a job. */
export const TRY_OUT_KINDS = ['web', 'api', 'command'] as const
export type TryOutKind = (typeof TRY_OUT_KINDS)[number]
/** What is started. `window`: a program that opens windows and has no pages, on the screen of a cloud workspace (MCH-7). */
export const START_KINDS = [...TRY_OUT_KINDS, 'window'] as const
export type StartKind = (typeof START_KINDS)[number]
export const usedAs = (kind: StartKind): TryOutKind => (kind === 'window' ? 'web' : kind)

// ─── How the application starts ──────────────────────────────────────────────

const path = z.string().max(500).regex(/^\/[^\s\\]*$/, 'must begin with "/" and have no spaces')

/** `.nexgile/start.json`. */
export const startFileSchema = z.strictObject({
  $schema: z.string().max(500).optional(),
  /** The command that starts everything the application needs and keeps running. */
  start: z.string().trim().min(1).max(2000).optional(),
  /** Runs before `start`, in the same shell: made-up data, a database. */
  setup: z.string().trim().min(1).max(2000).optional(),
  kind: z.enum(START_KINDS).optional(),
  /** The port it listens on, whatever `PORT` says. */
  port: z.int().min(1).max(65535).optional(),
  /** Where a user begins. */
  path: path.optional(),
  /** What answers once it is ready, when that is another address than `path`. */
  ready: path.optional(),
  waitSeconds: z.int().min(5).max(TRY_OUT_LIMITS.waitSecondsMax).optional(),
  /** Addresses outside the workspace that it needs. */
  sites: z.array(z.string().trim().min(1).max(300)).max(20).optional(),
})
export type StartFile = z.infer<typeof startFileSchema>

export interface AppStart {
  /** `setting`: the workstream's run command. `file`: `.nexgile/start.json`. `agent`: what the building agent said. `repository`: what the files say. */
  from: 'setting' | 'file' | 'agent' | 'repository'
  /** Absent for a library or a command line: there is nothing to start. */
  command?: string
  /** For a library or a command line: what runs once before it is tried, such as its build. */
  setup?: string
  kind: StartKind
  port?: number
  path: string
  ready?: string
  waitSeconds: number
  sites: string[]
}

/** The setup and the start as one command: each command has a network of its own, so a database the setup starts has to share the application's. */
const oneCommand = (file: Pick<StartFile, 'setup' | 'start'>): string | undefined => (file.start && file.setup ? `{ ${file.setup}\n} && ${file.start}` : file.start)

function startOf(file: StartFile, from: AppStart['from']): AppStart {
  const command = oneCommand(file)
  return {
    from,
    kind: file.kind ?? 'web',
    path: file.path ?? '/',
    waitSeconds: file.waitSeconds ?? TRY_OUT_LIMITS.waitSeconds,
    sites: file.sites ?? [],
    ...(command && file.kind !== 'command' ? { command } : {}),
    ...(file.kind === 'command' && file.setup ? { setup: file.setup } : {}),
    ...(file.port ? { port: file.port } : {}),
    ...(file.ready ? { ready: file.ready } : {}),
  }
}

export type StartFileRead = { ok: true; file: StartFile } | { ok: false; error: string }

/** What is in a start file, or what is wrong with it, in words for whoever wrote it. */
export function readStartFile(text: string): StartFileRead {
  let raw: unknown
  try {
    raw = JSON.parse(text.replace(/^\uFEFF/, ''))
  } catch {
    return { ok: false, error: 'it is not valid JSON' }
  }
  const read = startFileSchema.safeParse(raw)
  if (!read.success) {
    const issue = read.error.issues[0]!
    if (issue.code === 'unrecognized_keys') return { ok: false, error: `it has a field that does not exist: ${issue.keys.map(key => `"${key.slice(0, 40)}"`).join(', ')}` }
    return { ok: false, error: issue.path.length ? `"${issue.path.join('.')}" ${issue.message}` : issue.message }
  }
  const file = read.data
  if (!file.start && (file.kind ?? 'web') !== 'command') return { ok: false, error: 'it has no "start"' }
  const site = (file.sites ?? []).find(entry => !parseSitePattern(entry).ok || entry.startsWith('!'))
  if (site) return { ok: false, error: `"${site.slice(0, 80)}" under "sites" is not an address` }
  return { ok: true, file }
}

/** What the building agent says about the start (`try_it_out`). */
export type SaidStart = Pick<StartFile, 'start' | 'setup' | 'kind' | 'port' | 'path' | 'ready' | 'waitSeconds'>

/** What the building agent said, as a start file; null when it cannot be one. */
export function saidStartFile(said: SaidStart | undefined): StartFileRead | null {
  if (!said) return null
  const given = Object.fromEntries(Object.entries(said).filter(([, value]) => value !== undefined && value !== null && value !== ''))
  if (!given.start && given.kind !== 'command') return null
  return readStartFile(JSON.stringify(given))
}

/** The start file that is proposed for what the building agent said, as the repository gets it. */
export function startFileText(file: StartFile): string {
  const { start, setup, kind, port, path: at, ready, waitSeconds, sites } = file
  return `${JSON.stringify({ start, setup, kind, port, path: at, ready, waitSeconds, sites }, null, 2)}\n`
}

export interface StartSources {
  /** The workstream's run command (Workstream settings > Environment). */
  setting?: string | null
  /** The text of `.nexgile/start.json`; null or absent: there is none. */
  file?: string | null
  said?: SaidStart
  /** What the repository's files say; only used when nobody says more. */
  hints?: readonly StartHint[]
}

export type FoundStart = { ok: true; start: AppStart; file?: StartFile } | { ok: false; error: string; broken?: boolean }

/**
 * How the application starts, the first that says it: the workstream's setting (with the rest of the start file, which knows where to begin),
 * the start file, the building agent, the repository's own files. A start file that cannot be read is said so and nothing is
 * guessed: somebody wrote down how it starts.
 */
export function findStart(sources: StartSources): FoundStart {
  const setting = sources.setting?.trim()
  const read = typeof sources.file === 'string' && sources.file.trim() ? readStartFile(sources.file) : null
  if (setting) {
    const { start: _start, setup: _setup, ...rest } = read?.ok ? read.file : {}
    return { ok: true, start: startOf({ ...rest, start: setting }, 'setting') }
  }
  if (read) return read.ok ? { ok: true, start: startOf(read.file, 'file') } : { ok: false, broken: true, error: `${START_FILE} cannot be read: ${read.error}` }
  const said = saidStartFile(sources.said)
  if (said) return said.ok ? { ok: true, start: startOf(said.file, 'agent'), file: said.file } : { ok: false, broken: true, error: `what was given as its start cannot be used: ${said.error}` }
  const hint = sources.hints?.[0]
  if (hint) {
    const file: StartFile = { start: hint.command }
    return { ok: true, start: startOf(file, 'repository'), file }
  }
  return { ok: false, error: `nobody has said how it starts: the workstream has no run command, and the repository has no ${START_FILE}` }
}

/** What closes the quote or the bracket that opens at `at`, and where its inside begins; undefined where none opens. */
function opensAt(text: string, at: number, quoted: boolean): { inside: number; close: string } | undefined {
  const two = text.slice(at, at + 2)
  if (two === '$(') return { inside: at + 2, close: ')' }
  if (two === '${') return { inside: at + 2, close: '}' }
  const one = text.charAt(at)
  return one === '`' || (!quoted && (one === '"' || one === "'")) ? { inside: at + 1, close: one } : undefined
}

/** Where the quote or the bracket ends whose inside begins at `at`; undefined when it never does. */
function endOf(text: string, at: number, close: string): number | undefined {
  let i = at
  while (i < text.length) {
    const sign = text.charAt(i)
    if (sign === close) return i + 1
    const nested = close === "'" ? undefined : opensAt(text, i, close === '"')
    const after = nested ? endOf(text, nested.inside, nested.close) : i + (sign === '\\' && close !== "'" ? 2 : 1)
    if (after === undefined) return undefined
    i = after
  }
  return undefined
}

/** Where the word of a shell ends that begins at `at`. A quote that nothing closes belongs to what is around the word. */
function endOfWord(text: string, at: number): number | undefined {
  let i = at
  while (i < text.length && !/[\s;&|()<>]/.test(text.charAt(i))) {
    const sign = text.charAt(i)
    const nested = opensAt(text, i, false)
    const after = nested ? endOf(text, nested.inside, nested.close) : i + (sign === '\\' ? 2 : 1)
    if (after === undefined) return i > at && (sign === '"' || sign === "'") ? i : undefined
    i = after
  }
  return Math.min(i, text.length)
}

/**
 * `command` with no value of its own for the variables `names`: the passwords that the app makes up for the test accounts at each try. A
 * builder read `"password": "seed"` in `.nexgile/browser.json` as the word to type, started the shop with `LOCAL_LEA_PASSWORD=seed`,
 * another with `"${E2E_LEA_PASSWORD:-seed}"`, and wrote that into the start file: no tester could sign in (#1954). The variable stands for
 * itself, which fits wherever a shell takes one. A value that takes the variable's own stays.
 */
export function withoutValuesOf(command: string, names: readonly string[]): string {
  let out = command
  for (const name of names) {
    const itself = `${name}="$${name}"`
    const own = new RegExp(`\\$\\{?${name}\\b`)
    const given = new RegExp(`(?<=^|[\\s;&|(])${name}=`, 'g')
    for (let found = given.exec(out); found; found = given.exec(out)) {
      const from = given.lastIndex
      const end = endOfWord(out, from)
      if (end === undefined || own.test(out.slice(from, end))) continue
      out = `${out.slice(0, found.index)}${itself}${out.slice(end)}`
      given.lastIndex = found.index + itself.length
    }
    // In front of the first program it says nothing
    if (out.startsWith(`${itself} `)) out = out.slice(itself.length).trimStart()
  }
  return out
}

/** How the application starts, without passwords of its own for the test accounts (`withoutValuesOf`); `changed`: it had one. */
export function withMadePasswords(found: FoundStart, names: readonly string[]): FoundStart & { changed?: true } {
  if (!found.ok || !names.length) return found
  const clean = <T extends { setup?: string }, K extends keyof T & string>(from: T, keys: readonly K[]): T => {
    const out = { ...from }
    for (const key of keys) if (typeof out[key] === 'string') out[key] = withoutValuesOf(out[key] as string, names) as T[K]
    return out
  }
  const start = clean(found.start, ['command', 'setup'])
  if (start.command === found.start.command && start.setup === found.start.setup) return found
  return { ok: true, start, ...(found.file ? { file: clean(found.file, ['start', 'setup']) } : {}), changed: true }
}

export interface StartHint {
  command: string
  /** The file that says it. */
  file: string
}

/** Scripts of a `package.json` that start an application for work on it, best first. */
const SCRIPTS = ['dev', 'start:dev', 'develop', 'serve', 'start', 'preview'] as const

/**
 * What the repository's own files say about its start, best first: a script of `package.json` with the package manager of its lock file,
 * Django's and Rails' own programs, a Makefile's `dev`, `run` or `serve`. `files`: the names in its first folder.
 */
export function startHints(input: { files: readonly string[]; packageJson?: string | null; makefile?: string | null }): StartHint[] {
  const has = (name: string) => input.files.includes(name)
  const hints: StartHint[] = []
  if (input.packageJson) {
    try {
      const scripts = (JSON.parse(input.packageJson) as { scripts?: Record<string, unknown> }).scripts ?? {}
      const manager = has('bun.lock') || has('bun.lockb') ? 'bun run' : has('pnpm-lock.yaml') ? 'pnpm run' : has('yarn.lock') ? 'yarn run' : 'npm run'
      for (const name of SCRIPTS) if (typeof scripts[name] === 'string' && scripts[name].trim()) hints.push({ command: `${manager} ${name}`, file: 'package.json' })
    } catch {
      // Not JSON: it says nothing
    }
  }
  if (has('manage.py')) hints.push({ command: 'python manage.py runserver 0.0.0.0:$PORT', file: 'manage.py' })
  if (has('bin') && has('config.ru')) hints.push({ command: 'bin/rails server -p $PORT', file: 'config.ru' })
  for (const name of ['dev', 'run', 'serve']) if (input.makefile && new RegExp(`^${name}\\s*:(?!=)`, 'm').test(input.makefile)) hints.push({ command: `make ${name}`, file: 'Makefile' })
  return hints
}

/** "3 minutes", "45 seconds". */
export const inWords = (seconds: number): string => (seconds >= 120 && seconds % 60 === 0 ? `${seconds / 60} minutes` : seconds === 60 ? 'a minute' : `${seconds} seconds`)

/** The last line with words of what a program wrote, without colours. */
export function lastLine(output: string, max = 160): string {
  const lines = output.replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, '').split('\n').map(line => line.replace(/\s+/g, ' ').trim()).filter(line => /[\p{L}\p{N}]{2}/u.test(line))
  // The line that names the error says more than the end of its stack
  const line = [...lines].reverse().find(text => /\b\w*(?:Error|Exception)\b\s*:|^(?:error|fatal|panic)\b|not found|EADDRINUSE|ENOENT/i.test(text)) ?? lines.at(-1) ?? ''
  return line.length > max ? `${line.slice(0, max - 1)}…` : line
}

/** Why an application did not start, as the step and the pull request say it after "The application could not be started: ". */
export function notStartedWhy(input: { command: string; kind?: StartKind; exitCode?: number | null; running: boolean; output: string; waitSeconds: number }): string {
  const command = cut(input.command, 80)
  const said = lastLine(input.output)
  const [came, waited] = input.kind === 'window' ? ['opened a window', 'open a window'] : ['answered', 'answer']
  if (!input.running) return `\`${command}\` ended${typeof input.exitCode === 'number' ? ` with exit code ${input.exitCode}` : ''} before it ${came}${said ? ` (${said})` : ''}`
  return `\`${command}\` did not ${waited} within ${inWords(input.waitSeconds)}${said ? ` (${said})` : ''}`
}

const cut = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max - 1).replace(/[\uD800-\uDBFF]$/, '').trimEnd()}…` : text)
const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim()

// ─── What the third agent says ───────────────────────────────────────────────

export const TRY_RESULTS = ['holds', 'does_not_hold', 'could_not_try'] as const
export type TryResult = (typeof TRY_RESULTS)[number]

export const tryLineSchema = z.object({
  /** Its number among the item's lines, from 1. */
  line: z.number().int().min(1).max(500),
  text: z.string(),
  result: z.enum(TRY_RESULTS),
  sentence: z.string(),
  /** The second of the film at which it is seen. */
  second: z.number().int().min(0).optional(),
})
export type TryLine = z.infer<typeof tryLineSchema>

export const tryExtraSchema = z.object({
  /** What a user did wrong. */
  what: z.string(),
  result: z.enum(TRY_RESULTS),
  sentence: z.string(),
  second: z.number().int().min(0).optional(),
})
export type TryExtra = z.infer<typeof tryExtraSchema>

/** What an agent does in a browser, as people are told it. */
export const TRY_DEEDS = ['open', 'click', 'fill', 'choose', 'press', 'upload', 'drag', 'scroll', 'point', 'back', 'forward', 'phone', 'wide'] as const
export type TryDeed = (typeof TRY_DEEDS)[number]

/** The film of a try (CWK-5): files in the thread's folder of films, from where the platform gets them. */
export const tryFilmSchema = z.object({
  width: z.number().int().min(1),
  height: z.number().int().min(1),
  /** Missing when it could not be made: then only the pictures are there. */
  video: z.object({ file: z.string(), seconds: z.number().min(0), bytes: z.number().int().min(0) }).optional(),
  /** What was seen when a result was given: of a line by its number, of what a user did wrong by its place in `extras`, from 0. */
  pictures: z.array(z.object({ line: z.number().int().min(1).optional(), extra: z.number().int().min(0).optional(), file: z.string() })).max(TRY_OUT_LIMITS.lines + TRY_OUT_LIMITS.extras),
  /** What was done and when, for people who cannot see the film. */
  steps: z.array(z.object({ second: z.number().int().min(0), did: z.enum(TRY_DEEDS), what: z.string().optional(), browser: z.string().optional() })).max(TRY_OUT_LIMITS.steps),
})
export type TryFilm = z.infer<typeof tryFilmSchema>

/** How the last try of a round went. */
export const tryOutSchema = z.object({
  at: z.string().min(1),
  /** `not_started`: the application did not start. `not_tried`: nobody could try it (no browser, no AI, the agent gave up). */
  state: z.enum(['tried', 'not_started', 'not_tried']),
  kind: z.enum(TRY_OUT_KINDS),
  /** Why it was not tried, for people. */
  why: z.string().optional(),
  lines: z.array(tryLineSchema).max(TRY_OUT_LIMITS.lines),
  extras: z.array(tryExtraSchema).max(TRY_OUT_LIMITS.extras),
  /** It was looked at in the window of a phone too. */
  phone: z.boolean().optional(),
  /** What the checkout held then (Git's tree). */
  tree: z.string().optional(),
  film: tryFilmSchema.optional(),
  /** Hosts outside the workspace that the application asked for and did not get. */
  refused: z.array(z.string()).max(TRY_OUT_LIMITS.refused).optional(),
  /** The chat of the agent that tried it. */
  sessionId: z.string().optional(),
})
export type TryOut = z.infer<typeof tryOutSchema>

/** What `try_result` is given. */
export interface TryResultInput {
  /** The number of the line; absent: something beyond the lines (`also`). */
  line?: number
  also?: string
  result: string
  sentence: string
}

/**
 * The results of one try as they come in. `acted` is told each time the agent did something in the application; a result
 * needs that since the one before it, so that ten lines are not said to hold after a look at the first page. A result is about the time
 * from the first thing done for it until it was given (`about`).
 */
export class TryTally {
  readonly lines: string[]
  private readonly results = new Map<number, TryLine>()
  readonly extras: TryExtra[] = []
  private readonly spans = new Map<TryLine | TryExtra, { from: number; until: number }>()
  private since: number | null = null
  private actions = 0
  private phone = false

  /** `kind`: what is not seen in a browser has no phone. */
  constructor(lines: readonly string[], readonly kind: StartKind) {
    this.lines = lines.slice(0, TRY_OUT_LIMITS.lines).map(line => cut(oneLine(line), TRY_OUT_LIMITS.lineChars))
  }

  /** `at`: when it began. */
  acted(at: number, how: { phone?: boolean } = {}): void {
    this.actions++
    this.since ??= at
    if (how.phone) this.phone = true
  }

  get didSomething(): boolean {
    return this.actions > 0
  }

  record(input: TryResultInput, at: number): { ok: boolean; message: string } {
    const refuse = (message: string) => ({ ok: false, message: `Not recorded: ${message}` })
    const result = TRY_RESULTS.find(name => name === input.result)
    if (!result) return refuse(`result is one of ${TRY_RESULTS.join(', ')}.`)
    const sentence = cut(oneLine(typeof input.sentence === 'string' ? input.sentence : ''), TRY_OUT_LIMITS.sentenceChars)
    if (!sentence) return refuse('say in one sentence what you did and what you saw (sentence).')
    const also = typeof input.also === 'string' ? cut(oneLine(input.also), TRY_OUT_LIMITS.sentenceChars) : ''
    const line = typeof input.line === 'number' ? input.line : undefined
    if (line === undefined && !also) return refuse(`name the line (line, 1 to ${this.lines.length}), or what a user does wrong (also).`)
    if (line !== undefined && !(Number.isInteger(line) && line >= 1 && line <= this.lines.length)) return refuse(`there ${this.lines.length === 1 ? 'is 1 line' : `are ${this.lines.length} lines`}, and none has the number ${String(line).slice(0, 10)}.`)
    if (this.since === null && result !== 'could_not_try') return refuse('you did nothing in the application since the last result. Try this line itself, or at least look at the page again, then record it.')
    if (line === undefined && this.extras.length >= TRY_OUT_LIMITS.extras) return refuse('that is enough beyond the lines. End your work.')
    const found: TryLine | TryExtra = line === undefined ? { what: also, result, sentence } : { line, text: this.lines[line - 1]!, result, sentence }
    if ('what' in found) this.extras.push(found)
    else this.results.set(found.line, found)
    if (this.since !== null) this.spans.set(found, { from: this.since, until: at })
    this.since = null
    const open = this.openLines()
    return { ok: true, message: `Recorded.${open.length ? ` Still open: ${open.length === 1 ? 'line' : 'lines'} ${open.join(', ')}.` : ` ${this.missing() ?? 'Every line has its result. End your work with one sentence for people on what you did as a user.'}`}` }
  }

  openLines(): number[] {
    return this.lines.map((_, i) => i + 1).filter(n => !this.results.has(n))
  }

  /** What is still to be done before the agent may end, for the agent; undefined when nothing is. */
  missing(): string | undefined {
    const open = this.openLines()
    if (open.length) return `${open.length === 1 ? `Line ${open[0]} has` : `Lines ${open.join(', ')} have`} no result yet. Try ${open.length === 1 ? 'it' : 'them'} and record ${open.length === 1 ? 'it' : 'each'} with try_result; one that you cannot try gets could_not_try and why.`
    if (this.kind === 'web' && !this.phone && this.didSomething && [...this.results.values()].some(row => row.result !== 'could_not_try')) return 'Look at it once more in the window of a phone (window-resize 390 844), and record the line again if it does not hold there.'
    if (!this.extras.length && this.didSomething) return 'Do one thing that a user would do wrong here (an empty field, a second click, a wrong value), and record it with try_result and also.'
    return undefined
  }

  /** What was found so far that something was done for, with the time that it is about. */
  about(): Array<{ found: TryLine | TryExtra; from: number; until: number }> {
    return [...this.results.values(), ...this.extras].flatMap(found => (this.spans.has(found) ? [{ found, ...this.spans.get(found)! }] : []))
  }

  /** What was found, the lines without a result as not tried. */
  outcome(whyOpen: string): Pick<TryOut, 'lines' | 'extras' | 'phone'> {
    return {
      lines: this.lines.map((text, i) => this.results.get(i + 1) ?? { line: i + 1, text, result: 'could_not_try' as const, sentence: whyOpen }),
      extras: [...this.extras],
      ...(this.phone ? { phone: true } : {}),
    }
  }
}

// ─── What comes of it ────────────────────────────────────────────────────────

export interface TryCount {
  total: number
  held: number
  notHeld: number
  notTried: number
}

export function countTry(lines: readonly Pick<TryLine, 'result'>[]): TryCount {
  const of = (result: TryResult) => lines.filter(line => line.result === result).length
  return { total: lines.length, held: of('holds'), notHeld: of('does_not_hold'), notTried: of('could_not_try') }
}

export type TryVerdict = { state: 'done' } | { state: 'failed'; reason: 'does_not_hold' } | { state: 'not_possible'; reason: 'not_started' | 'not_tried' | 'try_outdated' }

/** How the step stands: done when a line holds, none does not, and nothing changed since. */
export function judgeTryOut(tryOut: TryOut | undefined, changedSince: boolean): TryVerdict {
  if (!tryOut) return { state: 'not_possible', reason: 'not_tried' }
  if (tryOut.state === 'not_started') return { state: 'not_possible', reason: 'not_started' }
  const { held, notHeld } = countTry(tryOut.lines)
  if (tryOut.state === 'not_tried' || held + notHeld === 0) return { state: 'not_possible', reason: 'not_tried' }
  if (notHeld > 0) return { state: 'failed', reason: 'does_not_hold' }
  return changedSince ? { state: 'not_possible', reason: 'try_outdated' } : { state: 'done' }
}

export const NOT_STARTED = 'The application could not be started: '

/** The step's own sentence when the agent that tried it gave none. */
export function trySummary(tryOut: TryOut): string {
  if (tryOut.state === 'not_started') return `${NOT_STARTED}${tryOut.why ?? 'nobody knows why'}.`
  if (tryOut.state === 'not_tried') return `It was not tried out: ${tryOut.why ?? 'nobody knows why'}.`
  const { total, held, notHeld } = countTry(tryOut.lines)
  const failing = tryOut.lines.find(line => line.result === 'does_not_hold')
  if (failing) return cut(`${notHeld} of ${total} ${total === 1 ? 'line does' : 'lines do'} not hold: ${failing.sentence}`, TRY_OUT_LIMITS.sentenceChars)
  return `${held} of ${total} ${total === 1 ? 'line holds' : 'lines hold'} in the running application.`
}

const ended = (text: string): string => (/[.!?…]$/.test(text) ? text : `${text}.`)

/** What does not hold, for the building agent. `left`: how often it can still be tried in this round. */
export function tryFindingsMessage(tryOut: Pick<TryOut, 'lines' | 'extras'>, left: number): string {
  const wrong = tryOut.lines.filter(line => line.result === 'does_not_hold')
  const also = tryOut.extras.filter(extra => extra.result === 'does_not_hold')
  const open = tryOut.lines.filter(line => line.result === 'could_not_try')
  return [
    'Another agent, which does not know your change, tried the application out as a user. This does not hold:',
    ...wrong.map(line => `- Line ${line.line}, "${cut(line.text, 200)}": ${ended(line.sentence)}`),
    ...(also.length ? ['Beyond the lines, this went wrong (repair it when your change brought it, else leave it and name it in your report):', ...also.map(extra => `- ${ended(extra.what)} ${ended(extra.sentence)}`)] : []),
    ...(open.length ? [`It could not try ${open.length === 1 ? 'line' : 'lines'} ${open.map(line => line.line).join(', ')}: ${ended(open[0]!.sentence)}`] : []),
    left > 0
      ? `Find the cause, repair it, run the tests again and report the step "tests", then call try_it_out again: all of it is tried once more${left === 1 ? ', for the last time in this run' : ''}. When you are sure that the line does hold, say in look_at where the other agent has to look.`
      : 'It was tried as often as it can be in this run. Repair what you can, run the tests again, and say in your report what still does not hold. The pull request says so too.',
  ].join('\n')
}

export const TRY_LINES_BEGIN = '<!-- nexgile:tried-out -->'
export const TRY_LINES_END = '<!-- /nexgile:tried-out -->'

/** Text of a page or an agent as it can stand in a line of Markdown: no markup, no address that somebody would press, nobody is called. */
export function plainForMarkdown(text: string): string {
  return oneLine(text)
    .replace(/<!--|-->/g, '')
    .replace(/https?:\/\/\S+/gi, '[address]')
    .replace(/[\\`*_[\]<>|#~]/g, ch => `\\${ch}`)
    .replace(/@(?=\w)/g, '@\u200b')
}

/** What the pull request says beyond the counts (CWK-5): a table of the lines, a picture, and where it can be watched. */
export interface TryTold {
  /** The page of the run for who may see it, with a query (`https://…/run/<id>?round=1`). It names nobody and nothing: whoever reads the pull request sees it. Null: there is no room for it. */
  link: string | null
  /** There is a video: each line has its time in it. */
  hasVideo: boolean
  /** The address of a picture of what was seen first; never for a pull request that anybody can read. */
  picture: string | null
  /** For each line the names of the test cases that check it; null where nobody works with test cases. */
  tests: ReadonlyArray<readonly string[]> | null
  /** Anybody can read it: no words of the item or of the application, which can name a customer or an address. The lines have their numbers. */
  isPublic: boolean
  /** How much of a line's text is said: a host may take little. 0: its number alone. Null: there is no room for the table. */
  textChars: number | null
  /** The times lead to their place in the video. */
  isLinked: boolean
}

const RESULTS: Readonly<Record<TryResult, string>> = { holds: 'Holds', does_not_hold: '**Does not hold**', could_not_try: 'Not tried' }
/** More test cases of one line are told as a number. */
const NAMED_TESTS = 3

/** The time in a film: 0:14, 12:05. */
export const filmTime = (seconds: number): string => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`

function linesTable(lines: readonly TryLine[], textChars: number, { link, hasVideo, tests, isPublic, isLinked }: TryTold): string[] {
  const testsOf = (names: readonly string[]) => (names.length === 0 ? 'none' : [...names.slice(0, NAMED_TESTS), ...(names.length > NAMED_TESTS ? [`${names.length - NAMED_TESTS} more`] : [])].map(plainForMarkdown).join(', '))
  const timeOf = (second: number | undefined) => (second === undefined ? '' : isLinked && link ? `[${filmTime(second)}](${link}&at=${second})` : filmTime(second))
  const row = (cells: readonly string[]) => `| ${cells.join(' | ')} |`
  const head = ['"Done when"', 'Result', ...(tests ? ['Test case'] : []), ...(hasVideo ? ['In the video'] : [])]
  return [
    row(head),
    `|${head.map(() => ' --- |').join('')}`,
    ...lines.map((line, i) => row([
      isPublic || textChars === 0 ? `Line ${line.line}` : plainForMarkdown(cut(line.text, textChars)),
      RESULTS[line.result],
      ...(tests ? [testsOf(tests[i] ?? [])] : []),
      ...(hasVideo ? [timeOf(line.second)] : []),
    ])),
  ]
}

/** What the first lines of the pull request say about the try. Markdown, with markers so that they can be replaced. `names`: how many of the lines that do not hold are named with what was seen. */
export function tryOutLines(tryOut: Pick<TryOut, 'state' | 'why' | 'lines' | 'phone' | 'kind'>, outdated = false, names = 6, told?: TryTold): string {
  const { total, held, notHeld } = countTry(tryOut.lines)
  const say = (): string[] => {
    if (tryOut.state === 'not_started') return [`**Not tried out.** ${told?.isPublic ? 'The application could not be started.' : `${NOT_STARTED}${ended(plainForMarkdown(tryOut.why ?? 'nobody knows why'))}`} Only the tests ran.`]
    if (tryOut.state === 'not_tried' || held + notHeld === 0) return [`**Not tried out.** ${told?.isPublic ? 'Nobody could try it.' : ended(plainForMarkdown(tryOut.why ?? tryOut.lines[0]?.sentence ?? 'Nobody could try it'))}`]
    const where = tryOut.kind === 'command' ? 'with commands' : tryOut.kind === 'api' ? 'with requests to the running application' : `in the running application${tryOut.phone ? ', also in the window of a phone' : ''}`
    const watch = told?.link ? ` [${told.hasVideo ? 'Watch the agent use it' : 'See what was tried'}](${told.link})` : ''
    const lines = [`**Tried out** ${where}: ${held} of ${total} "Done when" ${total === 1 ? 'line' : 'lines'} ${held === 1 || total === 1 ? 'holds' : 'hold'}.${watch}`]
    if (outdated) lines.push('Files were changed after it was tried out.')
    const picture = told?.picture ? `![What the agent saw](${told.picture})` : null
    if (picture) lines.push('', told?.link ? `[${picture}](${told.link})` : picture)
    const table = told && told.textChars !== null ? linesTable(tryOut.lines, told.textChars, told) : []
    if (table.length > 0) lines.push('', ...table)
    const named = told?.isPublic ? [] : tryOut.lines.filter(line => line.result !== 'holds').slice(0, names)
    if (named.length > 0) lines.push('', ...named.map(line => `- ${line.result === 'does_not_hold' ? '**Does not hold:**' : 'Not tried:'} ${plainForMarkdown(cut(line.text, 200))}: ${ended(plainForMarkdown(line.sentence))}`))
    // some hosts take the marker after a table for one more row of it
    else if (table.length > 0) lines.push('')
    return lines
  }
  return [TRY_LINES_BEGIN, ...say(), TRY_LINES_END].join('\n')
}

/** `body` with the lines of the try first, in place of those it had. */
export function withTryOutLines(body: string, lines: string): string {
  const begin = body.indexOf(TRY_LINES_BEGIN)
  const end = begin < 0 ? -1 : body.indexOf(TRY_LINES_END, begin)
  const rest = begin < 0 || end < 0 ? body : `${body.slice(0, begin)}${body.slice(end + TRY_LINES_END.length)}`
  return rest.trim() ? `${lines}\n\n${rest.replace(/^\s+/, '')}` : lines
}
