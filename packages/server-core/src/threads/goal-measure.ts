/**
 * AUT-7: what a goal's number is at one commit, measured by the program and never by a model.
 *
 * - A command runs in a clean copy of the repository at that commit, which nobody works in: ignored files of the commit before are gone, the
 *   workstream's setup command ran, and it has the environment that the setup command has. In the cloud the runner's command launcher
 *   holds it in its sandbox.
 * - A check is read from the Git host. A source is asked with a tool that only reads. A number of the company map is asked by the platform (#2470).
 * - Which files the measurement is made of (`measuringFiles`): those that the command names, what they load, the script of package.json that it
 *   runs, and what the person named. When one of them is another than when the person set the goal, the value does not count.
 */
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import { basename, dirname, join, posix } from 'node:path'
import { commandSecrets } from '@nexgile/shared/agent/secret-output'
import { CONFIG_DIR } from '@nexgile/shared/config/paths'
import { getCommandLauncher, type LaunchPlan } from '@nexgile/shared/sandbox/command-launcher'
import { CHECK_FILES, filesNamedBy, isAskedOnce, isNamedBy, middleOf, numberAt, printedNumber, scriptsNamedBy, type Goal, type GoalMeasure, type GoalValue } from '@nexgile/shared/threads/goals'
import { outputTail } from '@nexgile/shared/threads/worktrees'
import { removeFolder } from '@nexgile/shared/utils/remove-folder'
import { gitReason } from '../services/coding-repos/worktree'
import type { ThreadGitHost } from './git-host'
import { ADD_TIMEOUT_MS, git, gitText, type ThreadWorktrees } from './worktrees'

/** One run of a command that measures. */
export const GOAL_COMMAND_MS = 15 * 60_000
const KEPT_CHARS = 64_000
/** How far a measuring file is followed into those that it loads. */
const FOLLOWED_FILES = 40
const FOLLOWED_BYTES = 200_000

/** It could not be measured; the message is for people. */
export class NotMeasured extends Error {}
/** Who is asked does not answer now, and may soon. */
export class AwayNow extends NotMeasured {}

/** Asks a tool of a connected source that only reads, and answers with its text. */
export type AskSource = (measure: Extract<GoalMeasure, { kind: 'source' }>, signal: AbortSignal) => Promise<string>

/** A value of a number of the company map. `meaning`: a digest of what it, and everything that it rests on, means now. */
export interface MapValue {
  value: number
  meaning: string
}
/** Asks for a number of the company map, with the rights of whoever set the goal. */
export type AskNumber = (measure: Extract<GoalMeasure, { kind: 'map' }>, signal: AbortSignal) => Promise<MapValue>

export interface GoalMeasurerOptions {
  worktrees: Pick<ThreadWorktrees, 'runSetup'>
  github: Pick<ThreadGitHost, 'checkAt'>
  askSource?: AskSource
  askNumber?: AskNumber
  /** Where the clean copies go: `~/.nexgile-opencode/worktrees`. */
  base?: string
  commandMs?: number
  log?: { warn(message: string): void }
}

export interface MeasureWhere {
  repoRoot: string
  /** For the name of its folder. */
  goalId: string
  /** The folder of the workstream inside its repository ("" for the repository itself). */
  subfolder: string
  /** The branch whose commits these are, without its remote. */
  branch?: string
  setupCommand?: string
  env: Record<string, string>
}

export type Measured = Pick<GoalValue, 'commit' | 'committedAt' | 'value' | 'all' | 'guards' | 'meanings'>
type Wanted = Pick<Goal, 'measure' | 'runs' | 'guards'>

export class GoalMeasurer {
  constructor(private readonly o: GoalMeasurerOptions) {}

  /**
   * Measures at these commits, one after another, in one clean copy that is gone afterwards. `each` hears a value at once, so that a killed
   * program loses at most the one that it was at. A commit that cannot be measured ends it, unless `each` was told of it.
   */
  async at(where: MeasureWhere, wanted: Wanted, commits: readonly string[], signal: AbortSignal, each: (commit: string, result: Measured | NotMeasured) => void): Promise<void> {
    const isInFolder = [wanted.measure, ...wanted.guards.map(guard => guard.measure)].some(measure => measure.kind === 'command')
    const folder = isInFolder ? join(this.o.base ?? join(CONFIG_DIR, 'worktrees'), `goal-${basename(where.repoRoot)}-${where.goalId.replace(/\W/g, '').slice(-8)}`) : null
    try {
      for (const commit of commits) {
        signal.throwIfAborted()
        try {
          if (folder) await this.cleanAt(where, folder, commit)
          each(commit, await this.one(where, wanted, commit, folder ? join(folder, where.subfolder) : where.repoRoot, signal))
        } catch (error) {
          signal.throwIfAborted()
          each(commit, error instanceof NotMeasured ? error : new NotMeasured(error instanceof Error ? error.message : String(error)))
        }
      }
    } finally {
      if (folder) await this.remove(where.repoRoot, folder)
    }
  }

  private async one(where: MeasureWhere, { measure, runs, guards }: Wanted, commit: string, cwd: string, signal: AbortSignal): Promise<Measured> {
    const times = isAskedOnce(measure) ? 1 : runs
    const all: number[] = []
    const meanings: Record<string, string> = {}
    for (let run = 0; run < times; run++) all.push(await this.number(measure, commit, cwd, where, signal, meanings))
    const held: NonNullable<Measured['guards']> = []
    for (const guard of guards) {
      const value = await this.number(guard.measure, commit, cwd, where, signal, meanings).catch((error: unknown) => {
        if (!(error instanceof NotMeasured)) throw error
        const why = `"${guard.name}" could not be measured. ${error.message}`
        throw error instanceof AwayNow ? new AwayNow(why) : new NotMeasured(why)
      })
      const from = guard.from ?? value
      held.push({ name: guard.name, value, from, isKept: guard.way === 'not_below' ? value >= from : value <= from })
    }
    const committedAt = await git(where.repoRoot, ['show', '-s', '--format=%cI', commit])
    return { commit, ...(committedAt.ok ? { committedAt: committedAt.stdout.trim() } : {}), value: middleOf(all), ...(all.length > 1 ? { all } : {}), ...(held.length ? { guards: held } : {}), ...(Object.keys(meanings).length ? { meanings } : {}) }
  }

  private async number(measure: GoalMeasure, commit: string, cwd: string, { env, repoRoot, branch }: MeasureWhere, signal: AbortSignal, meanings: Record<string, string>): Promise<number> {
    if (measure.kind === 'command') return this.command(measure.command, cwd, env, signal)
    if (measure.kind === 'check') {
      if (!this.o.github.checkAt) throw new NotMeasured('The checks of this Git host cannot be read here.')
      const check = await this.o.github.checkAt(repoRoot, commit, measure.name, branch)
      if (check.state !== 'done') throw new NotMeasured({ none: `There is no check "${measure.name}"`, running: `The check "${measure.name}" still runs`, failed: `The check "${measure.name}" failed` }[check.state] + ` at ${commit.slice(0, 8)}.`)
      const value = measure.what === 'minutes' ? check.minutes : check.texts.map(numberIn).find(found => found !== undefined)
      if (value === undefined) throw new NotMeasured(measure.what === 'minutes' ? `The Git host does not say how long the check "${measure.name}" took.` : `The result of the check "${measure.name}" holds no number, or more than one.`)
      return value
    }
    if (measure.kind === 'map') {
      if (!this.o.askNumber) throw new NotMeasured('Numbers of the company map cannot be asked here.')
      const { value, meaning } = await this.o.askNumber(measure, signal)
      meanings[measure.number] = meaning
      return value
    }
    if (!this.o.askSource) throw new NotMeasured('Sources cannot be asked here.')
    const answer = await this.o.askSource(measure, signal)
    const value = numberAt(answer, measure.path)
    if (value === undefined) throw new NotMeasured(`The answer of ${measure.source} holds no number${measure.path ? ` at "${measure.path}"` : ''}.`)
    return value
  }

  private async command(command: string, cwd: string, given: Record<string, string>, signal: AbortSignal): Promise<number> {
    const { env, mask } = commandSecrets(given)
    const said = (text: string) => outputTail((mask ? mask(text) : text).trim(), 400)
    const ran = await runCommand(command, cwd, env, this.o.commandMs ?? GOAL_COMMAND_MS, signal)
    if (ran.timedOut) throw new NotMeasured(`The command was stopped after ${Math.round((this.o.commandMs ?? GOAL_COMMAND_MS) / 60_000)} minutes.`)
    if (ran.code !== 0) throw new NotMeasured(`The command ended with exit code ${ran.code ?? 'unknown'}: ${said(ran.stderr || ran.stdout) || 'it wrote nothing'}`)
    const value = printedNumber(ran.stdout)
    if (value === undefined) throw new NotMeasured(ran.stdout.trim() ? `The last line that the command printed is not one number: "${said(ran.stdout.trim().split('\n').at(-1)!)}"` : 'The command printed nothing.')
    return value
  }

  // ─── The clean copy ─────────────────────────────────────────────────────────

  private async cleanAt(where: MeasureWhere, folder: string, commit: string): Promise<void> {
    if (existsSync(join(folder, '.git'))) {
      const moved = await git(folder, [...NO_HOOKS, 'checkout', '--quiet', '--force', '--detach', commit], { timeoutMs: ADD_TIMEOUT_MS })
      // Ignored files too: what one commit built must not make the next one look faster
      if (moved.ok && (await git(folder, ['clean', '-ffdxq'], { timeoutMs: ADD_TIMEOUT_MS })).ok) return this.setUp(where, folder)
    }
    await this.remove(where.repoRoot, folder)
    mkdirSync(dirname(folder), { recursive: true })
    const added = await git(where.repoRoot, [...NO_HOOKS, 'worktree', 'add', '--detach', folder, commit], { timeoutMs: ADD_TIMEOUT_MS })
    if (!added.ok) throw new NotMeasured(gitReason(added.stderr) || 'The repository could not be laid out for the measurement.')
    await this.setUp(where, folder)
  }

  private async setUp({ setupCommand, env, subfolder }: MeasureWhere, folder: string): Promise<void> {
    if (!setupCommand?.trim()) return
    const setup = await this.o.worktrees.runSetup(setupCommand, join(folder, subfolder), env)
    if (setup.state !== 'done') throw new NotMeasured(`The setup command ${setup.state === 'timed_out' ? 'took too long' : 'failed'}: ${outputTail((setup.output ?? '').trim(), 400)}`)
  }

  private async remove(repoRoot: string, folder: string): Promise<void> {
    if (!existsSync(folder)) return
    await git(repoRoot, ['worktree', 'remove', '--force', '--force', folder], { timeoutMs: ADD_TIMEOUT_MS })
    await removeFolder(folder)
    await git(repoRoot, ['worktree', 'prune'])
  }
}

const NO_HOOKS = ['-c', 'core.hooksPath=/dev/null']

/** The only number in a text, or undefined. */
function numberIn(text: string): number | undefined {
  const found = text.match(/[-+]?\d+(?:[.,]\d+)?/g) ?? []
  return printedNumber(text) ?? (found.length === 1 ? printedNumber(found[0]!) : undefined)
}

interface Ran { code: number | null; stdout: string; stderr: string; timedOut: boolean }

async function runCommand(command: string, cwd: string, env: Record<string, string>, timeoutMs: number, signal: AbortSignal): Promise<Ran> {
  const launcher = getCommandLauncher()
  const full = Object.fromEntries(Object.entries({ ...process.env, ...env }).filter((entry): entry is [string, string] => typeof entry[1] === 'string'))
  const plan: LaunchPlan | null = launcher ? await launcher({ command, shell: true, cwd, env: full, purpose: 'setup', writable: [cwd] }) : null
  // a signal that was given while the clean copy was made is not heard again
  signal.throwIfAborted()
  return new Promise((done, fail) => {
    const isGroup = process.platform !== 'win32'
    const options = { cwd, stdio: ['ignore', 'pipe', 'pipe'] as ['ignore', 'pipe', 'pipe'], windowsHide: true, detached: isGroup }
    const child = plan ? spawn(plan.file, plan.args, { ...options, env: plan.env }) : spawn(command, { ...options, env: full, shell: true })
    const ran: Ran = { code: null, stdout: '', stderr: '', timedOut: false }
    const end = () => {
      try {
        if (isGroup && child.pid) process.kill(-child.pid, 'SIGKILL')
        else child.kill('SIGKILL')
      } catch { /* already gone */ }
    }
    const keep = (what: 'stdout' | 'stderr') => (text: string) => {
      ran[what] += text
      if (ran[what].length > 2 * KEPT_CHARS) ran[what] = ran[what].slice(-KEPT_CHARS)
    }
    child.stdout.setEncoding('utf8').on('data', keep('stdout'))
    child.stderr.setEncoding('utf8').on('data', keep('stderr'))
    const timer = setTimeout(() => {
      ran.timedOut = true
      end()
    }, timeoutMs)
    signal.addEventListener('abort', end, { once: true })
    const finished = () => {
      clearTimeout(timer)
      signal.removeEventListener('abort', end)
    }
    child.on('error', error => {
      finished()
      fail(new NotMeasured(`The command could not be started: ${error.message}`))
    })
    child.on('close', code => {
      finished()
      done({ ...ran, code })
    })
  })
}

// ─── What the measurement is made of ────────────────────────────────────────

const filesAt = async (repoRoot: string, commit: string): Promise<Set<string>> => new Set((await gitText(repoRoot, ['ls-tree', '-r', '--name-only', '-z', commit])).split('\0').filter(Boolean))
const textAt = async (repoRoot: string, commit: string, file: string): Promise<string> => {
  const shown = await git(repoRoot, ['show', `${commit}:${file}`])
  return shown.ok && shown.stdout.length <= FOLLOWED_BYTES ? shown.stdout : ''
}

/** What a measuring file loads: `. ./lib.sh`, `source x`, `import … from './x'`, `require('./x')`, `from x import`. Not what it runs: that is what is measured. */
const LOADS = [
  /^\s*(?:\.|source)\s+["']?([\w@./-]+)/gm,
  /\b(?:from|import|require\(|import\()\s*["'](\.{1,2}\/[\w@./-]+)["']/g,
]
const ENDINGS = ['', '.ts', '.js', '.mjs', '.cjs', '.sh', '/index.ts', '/index.js']

function loadedBy(text: string, file: string, files: ReadonlySet<string>): string[] {
  return LOADS.flatMap(pattern => [...text.matchAll(pattern)]).flatMap(match => {
    const named = match[1]!
    const places = [posix.normalize(posix.join(posix.dirname(file), named)), posix.normalize(named)]
    return places.flatMap(place => ENDINGS.map(ending => `${place}${ending}`)).filter(one => files.has(one)).slice(0, 1)
  })
}

const scriptsOf = async (repoRoot: string, commit: string, path: string): Promise<Record<string, string>> => {
  try {
    const scripts = (JSON.parse(await textAt(repoRoot, commit, path)) as { scripts?: unknown }).scripts
    return scripts && typeof scripts === 'object' ? Object.fromEntries(Object.entries(scripts).filter((entry): entry is [string, string] => typeof entry[1] === 'string')) : {}
  } catch {
    return {}
  }
}

const PACKAGE = 'package.json'

export interface MeasuringFiles {
  files: string[]
  /** Scripts of package.json by name, as they are at that commit. */
  scripts: Record<string, string>
}

/** The files that this goal's measurement is made of at a commit; `subfolder`: where its commands run. */
export async function measuringFiles(repoRoot: string, commit: string, goal: Pick<Goal, 'measure' | 'guards' | 'measuredBy'>, subfolder = ''): Promise<MeasuringFiles> {
  const all = await filesAt(repoRoot, commit)
  const here = (name: string) => posix.normalize(posix.join(subfolder.split('\\').join('/'), name))
  const measures = [goal.measure, ...goal.guards.map(guard => guard.measure)]
  const found = new Set<string>()
  const scripts: Record<string, string> = {}
  const known = measures.some(({ kind }) => kind === 'command') ? await scriptsOf(repoRoot, commit, here(PACKAGE)) : {}
  const read = (command: string) => {
    for (const name of filesNamedBy(command)) if (all.has(here(name)) && here(name) !== here(PACKAGE)) found.add(here(name))
    for (const name of scriptsNamedBy(command)) {
      for (const one of [`pre${name}`, name, `post${name}`]) {
        if (known[one] === undefined || scripts[one] !== undefined) continue
        scripts[one] = known[one]
        read(known[one])
      }
    }
  }
  for (const measure of measures) if (measure.kind === 'command') read(measure.command)
  const queue = [...found]
  for (let at = 0; at < queue.length && found.size < FOLLOWED_FILES; at++) {
    for (const next of loadedBy(await textAt(repoRoot, commit, queue[at]!), queue[at]!, all)) {
      if (found.has(next)) continue
      found.add(next)
      queue.push(next)
    }
  }
  const patterns = [...goal.measuredBy.map(here), ...(measures.some(({ kind }) => kind === 'check') ? CHECK_FILES : [])]
  if (patterns.length > 0) for (const file of all) if (isNamedBy(patterns, file)) found.add(file)
  return { files: [...found].sort(), scripts }
}

/** The measuring files (and `package.json (script)`) that are not at `commit` as they were at `since`; one that came or went counts too. */
export async function changedMeasure(repoRoot: string, since: string, commit: string, goal: Pick<Goal, 'measure' | 'guards' | 'measuredBy'>, subfolder = ''): Promise<string[]> {
  if (since === commit) return []
  const [before, after] = [await measuringFiles(repoRoot, since, goal, subfolder), await measuringFiles(repoRoot, commit, goal, subfolder)]
  const files = [...new Set([...before.files, ...after.files])]
  // In parts: a command line has an end
  const changed: string[] = []
  for (let at = 0; at < files.length; at += 200) {
    const part = await gitText(repoRoot, ['diff', '--name-only', '--no-renames', '-z', since, commit, '--', ...files.slice(at, at + 200).map(file => `:(top,literal)${file}`)])
    changed.push(...part.split('\0').filter(Boolean))
  }
  const names = [...new Set([...Object.keys(before.scripts), ...Object.keys(after.scripts)])].filter(name => before.scripts[name] !== after.scripts[name])
  return [...changed, ...names.map(name => `${PACKAGE} (${name})`)]
}

// ─── Which commit brought a pull request ────────────────────────────────────

/** The commits on the base branch that brought a merged piece of work: the last one, and the one before the first. Null: it cannot be told. */
export async function mergedAs(repoRoot: string, base: string, work: { head?: string; trailer: string; pr?: number; since: string }): Promise<{ commit: string; before: string } | null> {
  const parentOf = async (commit: string) => (await git(repoRoot, ['rev-parse', '--verify', '--quiet', `${commit}^1`])).stdout.trim()
  const lines = async (args: string[]) => (await gitText(repoRoot, args)).split('\n').filter(Boolean)
  const pair = async (first: string, last: string) => {
    const before = await parentOf(first)
    return before ? { commit: last, before } : null
  }
  if (work.head && (await git(repoRoot, ['merge-base', '--is-ancestor', work.head, base])).ok) {
    // A merge commit: the first one on the base branch that has the work in it. Without one the base went forward to it
    const merges = await lines(['log', '--first-parent', '--reverse', '--ancestry-path', '--format=%H', `${work.head}..${base}`, '--'])
    const merge = merges[0]
    if (merge && (await git(repoRoot, ['rev-parse', '--verify', '--quiet', `${merge}^2`])).ok) return pair(merge, merge)
  }
  const own = await lines(['log', '--first-parent', `--since=${work.since}`, '--format=%H', '--fixed-strings', `--grep=${work.trailer}`, base, '--'])
  if (own.length > 0) return pair(own.at(-1)!, own[0]!)
  if (!work.pr) return null
  const named = (await lines(['log', '--first-parent', `--since=${work.since}`, '--format=%H %s', base, '--'])).find(line => line.endsWith(`(#${work.pr})`))
  return named ? pair(named.slice(0, 40), named.slice(0, 40)) : null
}

/** The earlier piece of work that this commit took back ("This reverts commit <sha>"), of these commits. */
export async function takenBackBy(repoRoot: string, base: string, commits: readonly string[]): Promise<string[]> {
  if (commits.length === 0) return []
  const text = await gitText(repoRoot, ['log', '--first-parent', '-n', '2000', '--format=%B', '--fixed-strings', '--grep=This reverts commit', base, '--'])
  const reverted = [...text.matchAll(/This reverts commit ([0-9a-f]{7,64})/g)].map(match => match[1]!)
  return commits.filter(commit => reverted.some(one => commit.startsWith(one)))
}
