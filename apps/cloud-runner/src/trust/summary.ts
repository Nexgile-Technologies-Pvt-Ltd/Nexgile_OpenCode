/**
 * What trusting one checkout would load (RUN-05 step 1): `trustSummary(checkoutPath)`.
 *
 * Read from the repository's files and never run: files are listed by name in the folders the engine loads them
 * from once the folder is trusted, and only hook files are parsed, as JSON (the engine's own readers, which run
 * nothing). Front matter is never parsed here: gray-matter evaluates `---js` front matter, so a skill or an agent
 * file could run code while it is read (the runner turns that engine off at start, `front-matter.ts`).
 *
 * - hooks: `.nexgile/hooks.json`, the older `.nexgile/hooks/*.json` (moved into hooks.json once trusted) and the
 *   Claude Code settings `.claude/settings.json` and `.claude/settings.local.json`, with each file's events and
 *   commands;
 * - agents: `.nexgile/agents/*.md|*.json` (custom agents and mode files);
 * - steering: `.nexgile/steering/*.md`;
 * - skills: `SKILL.md` of each skill in `.agents/skills`, `.nexgile/skills`, their `skills-<mode>` folders and the
 *   same folders of subfolders (a monorepo's apps, SKL-06);
 * - contextFiles: AGENTS.md and CLAUDE.md (any case) in the folder and below, as the system prompt finds them;
 * - other: `.nexgile/browser.json`, the modes files (`.nexgilemodes`, `.roomodes`, `.kilocodemodes`), the mode
 *   rules (`.nexgile/rules/`, `.nexgile/rules-<mode>/`) and command files (`.nexgile/commands`, `.claude/commands`,
 *   `.cursor/commands`, `.github/prompts`).
 *
 * `outsideLinks`: files in those lists whose real path is outside the checkout (a symbolic link, or a folder
 * linked from outside), and links that cannot be resolved: trusting would load an outside file into the agent's
 * instructions, so such a checkout cannot be trusted.
 *
 * Limits: at most 500 entries per list, each hook command cut at 2,000 characters and the whole summary at most
 * 256 KiB of JSON; `truncated` says that something was cut, `searchLimited` that a repository with thousands of folders
 * was not searched to the end. Values are plain strings, shown as text.
 *
 * `changedSinceTrust`: names that changed in the trust folders (`TRUST_PATHSPECS`) between the trusted commit and
 * HEAD, and between it and the fetched default branch (`git diff --name-only --no-renames`, commits only: the
 * engine's own writes, such as the hooks.json migration, do not count).
 */
import { spawn } from 'node:child_process'
import { existsSync, lstatSync, readdirSync, realpathSync, statSync, type Dirent } from 'node:fs'
import { isAbsolute, join, relative, sep } from 'node:path'
import type { CloudRepositoryTrust, TrustSummary, TrustSummaryHook } from '@nexgile/shared/protocol'
import {
  HOOK_TRIGGER_EVENTS,
  claudeSettingsFiles,
  getProjectHooksJsonPath,
  hookActionText,
  loadClaudeSettingsHooks,
  loadHooksFromDir,
  loadHooksJsonFile,
  type LoadedHooksJsonHook,
} from '@nexgile/shared/hooks'
import { getProjectAgentsDir, getProjectHooksDir, getProjectSteeringDir } from '@nexgile/shared/nexgile-project'
import { scanContextFiles } from '@nexgile/shared/prompts'
import { findNestedSkillFolders, modeSkillsDirs, projectSkillsDirs } from '@nexgile/shared/skills'
import { PROJECT_COMMAND_FOLDERS } from '@nexgile/shared/slash-commands/commands'
import { CUSTOM_AGENT_FILE_EXTENSIONS } from '@nexgile/shared/custom-agents'

export const SUMMARY_LIST_MAX = 500
export const SUMMARY_COMMAND_MAX_CHARS = 2_000
export const SUMMARY_MAX_BYTES = 256 * 1024
const GIT_TIMEOUT_MS = 15_000
/** How deep command and rules folders are listed (the rules reader goes 3 folders down). */
const NESTED_LIST_DEPTH = 3

/** The paths whose changes count as changes of what trust loads (git pathspecs, relative to the checkout). */
export const TRUST_PATHSPECS: readonly string[] = [
  '.nexgile',
  ':(exclude).nexgile/specs',
  '.claude',
  '.agents',
  '.cursor/commands',
  '.github/prompts',
  '.nexgilemodes',
  '.roomodes',
  '.kilocodemodes',
  ':(glob,icase)**/agents.md',
  ':(glob,icase)**/claude.md',
  ':(glob)**/.nexgile/skills/**',
  ':(glob)**/.nexgile/skills-*/**',
  ':(glob)**/.agents/skills/**',
  ':(glob)**/.agents/skills-*/**',
]

/** Files at the checkout's root that trust turns on (`other`). */
const OTHER_FILES = ['.nexgile/browser.json', '.nexgilemodes', '.roomodes', '.kilocodemodes']

export interface TrustSummaryOptions {
  nameWithOwner: string
  trusted: CloudRepositoryTrust | null
  /** The repository's default branch: `changedSinceTrust` also compares with `origin/<branch>`. */
  defaultBranch?: string
  /** The home folder whose `Library` the context file scan never enters (the runner's). */
  homeDir?: string
}

const toSlash = (path: string) => (sep === '/' ? path : path.split(sep).join('/'))

/** For Git in a checkout, with nothing that could run the repository's code or reach the network. */
export const READING_GIT = ['-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', '-c', 'diff.external=', '-c', 'protocol.allow=never'] as const
export const readingGitEnv = (): NodeJS.ProcessEnv => ({
  ...process.env,
  GIT_TERMINAL_PROMPT: '0',
  // A partial clone (`--filter=blob:none`) never fetches a missing object for these commands
  GIT_NO_LAZY_FETCH: '1',
  GIT_OPTIONAL_LOCKS: '0',
})

/** A Git command run in a checkout, with nothing that could run the repository's code or reach the network. */
export function gitIn(cwd: string, args: string[]): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise(done => {
    let stdout = ''
    let stderr = ''
    const child = spawn('git', [...READING_GIT, '-C', cwd, ...args], { env: readingGitEnv(), stdio: ['ignore', 'pipe', 'pipe'] })
    const timer = setTimeout(() => child.kill('SIGKILL'), GIT_TIMEOUT_MS)
    child.stdout.on('data', (c: Buffer) => { stdout += c.toString('utf8') })
    child.stderr.on('data', (c: Buffer) => { stderr = (stderr + c.toString('utf8')).slice(-4_096) })
    child.on('error', error => { clearTimeout(timer); done({ code: null, stdout, stderr: error.message }) })
    child.on('close', code => { clearTimeout(timer); done({ code, stdout, stderr }) })
  })
}

/**
 * `readingGitEnv` for a command that reads the files as they lie there (`git diff <commit>`). Git passes each through the
 * `filter` that `.gitattributes` names for it, and what that runs is a setting of the checkout. It has no switch for all
 * of them, so each one that is set is set to nothing. In the environment and not with `-c`, where a name ends at its first `=`.
 */
export async function readingFilesEnv(checkoutPath: string): Promise<NodeJS.ProcessEnv> {
  const { stdout } = await gitIn(checkoutPath, ['config', '--null', '--name-only', '--get-regexp', '^filter\\..*\\.'])
  const names = new Set(stdout.split('\0').filter(Boolean).map(key => key.slice('filter.'.length, key.lastIndexOf('.'))))
  const env = readingGitEnv()
  let count = Number(env.GIT_CONFIG_COUNT) || 0
  for (const name of names) {
    for (const [setting, value] of [['clean', ''], ['process', ''], ['required', 'false']] as const) {
      env[`GIT_CONFIG_KEY_${count}`] = `filter.${name}.${setting}`
      env[`GIT_CONFIG_VALUE_${count}`] = value
      count += 1
    }
  }
  if (names.size > 0) env.GIT_CONFIG_COUNT = String(count)
  return env
}

/** The commit checked out in `checkoutPath`, or '' when it has none (an empty repository). */
export async function headCommit(checkoutPath: string): Promise<string> {
  const run = await gitIn(checkoutPath, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'])
  const sha = run.stdout.trim()
  return run.code === 0 && /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/.test(sha) ? sha : ''
}

/** A branch name as a ref Git can read safely (no option, no `..`), else null. */
export function safeBranch(branch: string | undefined): string | null {
  if (!branch || branch.length > 255 || branch.startsWith('-') || branch.includes('..') || !/^[A-Za-z0-9._/-]+$/.test(branch)) return null
  if (branch.startsWith('/') || branch.endsWith('/') || branch.endsWith('.lock') || branch.includes('//')) return null
  return branch
}

/**
 * The trust folders' files that differ between `commitSha` (the trusted commit, '' for an empty repository) and
 * HEAD or `origin/<defaultBranch>`. Null when Git cannot compare them (the trusted commit is gone).
 */
export async function changedSince(checkoutPath: string, commitSha: string, defaultBranch?: string): Promise<string[] | null> {
  let base = commitSha
  if (!base) {
    const empty = await gitIn(checkoutPath, ['hash-object', '-t', 'tree', '/dev/null'])
    if (empty.code !== 0) return null
    base = empty.stdout.trim()
  } else {
    const known = await gitIn(checkoutPath, ['cat-file', '-e', `${base}^{commit}`])
    if (known.code !== 0) return null
  }
  const targets = ['HEAD']
  const branch = safeBranch(defaultBranch)
  if (branch) {
    const ref = `refs/remotes/origin/${branch}`
    const exists = await gitIn(checkoutPath, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`])
    if (exists.code === 0) targets.push(ref)
  }
  const files = new Set<string>()
  for (const target of targets) {
    const head = await gitIn(checkoutPath, ['rev-parse', '--verify', '--quiet', `${target}^{commit}`])
    if (head.code !== 0) continue // no commit yet on that side: nothing to compare
    const run = await gitIn(checkoutPath, ['diff', '--name-only', '--no-renames', '--no-ext-diff', '--no-textconv', '-z', base, head.stdout.trim(), '--', ...TRUST_PATHSPECS])
    if (run.code !== 0) return null
    for (const name of run.stdout.split('\0')) if (name) files.add(name)
  }
  return [...files].sort()
}

/** Collects entries up to the list limit and remembers whether anything was left out. */
class Lists {
  truncated = false
  searchLimited = false
  readonly checkoutReal: string
  readonly outside = new Set<string>()

  constructor(readonly root: string) {
    this.checkoutReal = realpathSync(root)
  }

  rel(path: string): string {
    return toSlash(relative(this.root, path))
  }

  add(list: string[], path: string): void {
    if (list.length >= SUMMARY_LIST_MAX) {
      this.truncated = true
      return
    }
    const rel = this.rel(path)
    if (!list.includes(rel)) list.push(rel)
  }

  /** Records `path` in `outsideLinks` when its real path leaves the checkout or cannot be found. */
  checkLink(path: string): void {
    let real: string | null = null
    try {
      real = realpathSync(path)
    } catch {
      real = null
    }
    const inside = real !== null && (real === this.checkoutReal || (!relative(this.checkoutReal, real).startsWith('..') && !isAbsolute(relative(this.checkoutReal, real))))
    if (!inside) {
      const rel = this.rel(path)
      if (this.outside.size < SUMMARY_LIST_MAX) this.outside.add(rel)
      else this.truncated = true
    }
  }
}

function entriesOf(dir: string): Dirent[] {
  try {
    return readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  } catch {
    return []
  }
}

/** A name that is a regular file once links are followed, or a link that leads nowhere (recorded as outside). */
function fileEntry(lists: Lists, path: string, entry: Dirent): boolean {
  if (entry.isFile()) {
    lists.checkLink(path)
    return true
  }
  if (!entry.isSymbolicLink()) return false
  try {
    if (!statSync(path).isFile()) return false
  } catch {
    lists.checkLink(path) // a dangling link: it may lead outside once its target exists
    return false
  }
  lists.checkLink(path)
  return true
}

function isDirectoryEntry(path: string, entry: Dirent): boolean {
  if (entry.isDirectory()) return true
  if (!entry.isSymbolicLink()) return false
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

/** Every file in a folder and its subfolders (hidden names skipped, as the readers skip them). */
function listFilesDeep(lists: Lists, dir: string, out: string[], depth = 0): void {
  if (depth > NESTED_LIST_DEPTH) return
  for (const entry of entriesOf(dir)) {
    if (entry.name.startsWith('.')) continue
    const path = join(dir, entry.name)
    if (isDirectoryEntry(path, entry)) {
      lists.checkLink(path)
      listFilesDeep(lists, path, out, depth + 1)
    } else if (fileEntry(lists, path, entry)) lists.add(out, path)
  }
}

function cutCommand(text: string, lists: Lists): string {
  if (text.length <= SUMMARY_COMMAND_MAX_CHARS) return text
  lists.truncated = true
  return `${text.slice(0, SUMMARY_COMMAND_MAX_CHARS)}…`
}

function hookFile(lists: Lists, hooks: TrustSummaryHook[], file: string, entries: Array<{ event: string; command: string | undefined }>): void {
  if (hooks.length >= SUMMARY_LIST_MAX) {
    lists.truncated = true
    return
  }
  lists.checkLink(file)
  const events: string[] = []
  const commands: string[] = []
  for (const { event, command } of entries) {
    if (event && !events.includes(event)) {
      if (events.length < SUMMARY_LIST_MAX) events.push(event)
      else lists.truncated = true
    }
    if (command) {
      if (commands.length < SUMMARY_LIST_MAX) commands.push(cutCommand(command, lists))
      else lists.truncated = true
    }
  }
  hooks.push({ file: lists.rel(file), events, commands })
}

/** A Claude Code command written without `args` runs as `sh -c <command>`: the summary shows it as written. */
function hookCommand(l: LoadedHooksJsonHook): string | undefined {
  const { hook } = l
  if (l.origin.shellForm && hook.type === 'command' && hook.args[0] === '-c' && typeof hook.args[1] === 'string') return hook.args[1]
  return hookActionText(hook)
}

function jsonHookEntries(loaded: LoadedHooksJsonHook[]): Array<{ event: string; command: string | undefined }> {
  return loaded.map(l => ({ event: l.origin.claudeEvent ?? l.hook.event, command: hookCommand(l) }))
}

function listHooks(lists: Lists, root: string): TrustSummaryHook[] {
  const hooks: TrustSummaryHook[] = []
  const hooksJson = getProjectHooksJsonPath(root)
  const json = loadHooksJsonFile(hooksJson, 'project')
  if (json.exists) hookFile(lists, hooks, hooksJson, jsonHookEntries(json.hooks))
  // The older one-file-per-hook folder: each file, also one that does not validate (it is still in the repository)
  const legacyDir = getProjectHooksDir(root)
  const legacy = loadHooksFromDir(legacyDir, 'project')
  const legacyFiles = new Map<string, Array<{ event: string; command: string | undefined }>>()
  for (const h of legacy.hooks) {
    const action = h.hook.action
    legacyFiles.set(h.filePath, [{ event: HOOK_TRIGGER_EVENTS[h.hook.trigger] ?? h.hook.trigger, command: action.type === 'shell' ? action.command : action.prompt }])
  }
  for (const issue of legacy.issues) if (!legacyFiles.has(issue.filePath)) legacyFiles.set(issue.filePath, [])
  for (const entry of entriesOf(legacyDir)) {
    const path = join(legacyDir, entry.name)
    if (entry.isSymbolicLink() && /\.json$/i.test(entry.name) && !legacyFiles.has(path)) lists.checkLink(path)
  }
  for (const file of [...legacyFiles.keys()].sort()) hookFile(lists, hooks, file, legacyFiles.get(file)!)
  for (const settings of claudeSettingsFiles(root)) {
    if (settings.scope !== 'project') continue
    if (!existsSync(settings.filePath) && !isLink(settings.filePath)) continue
    const loaded = loadClaudeSettingsHooks(settings.filePath, { scope: 'project', idPrefix: settings.idPrefix })
    if (loaded.hooks.length > 0) hookFile(lists, hooks, settings.filePath, jsonHookEntries(loaded.hooks))
    else lists.checkLink(settings.filePath)
  }
  return hooks
}

function isLink(path: string): boolean {
  try {
    return lstatSync(path).isSymbolicLink()
  } catch {
    return false
  }
}

function listAgents(lists: Lists, root: string): string[] {
  const out: string[] = []
  const dir = getProjectAgentsDir(root)
  for (const entry of entriesOf(dir)) {
    if (entry.name.startsWith('.')) continue
    if (!(CUSTOM_AGENT_FILE_EXTENSIONS as readonly string[]).some(ext => entry.name.toLowerCase().endsWith(ext))) continue
    const path = join(dir, entry.name)
    if (fileEntry(lists, path, entry)) lists.add(out, path)
  }
  return out
}

function listSteering(lists: Lists, root: string): string[] {
  const out: string[] = []
  const dir = getProjectSteeringDir(root)
  for (const entry of entriesOf(dir)) {
    if (entry.name.startsWith('.') || !/\.md$/i.test(entry.name)) continue
    const path = join(dir, entry.name)
    if (fileEntry(lists, path, entry)) lists.add(out, path)
  }
  return out
}

/** `SKILL.md` of each skill folder in a skills folder (a link to a skill folder is followed, and checked). */
function skillsIn(lists: Lists, skillsDir: string, out: string[]): void {
  for (const entry of entriesOf(skillsDir)) {
    const skillDir = join(skillsDir, entry.name)
    if (!isDirectoryEntry(skillDir, entry)) {
      if (entry.isSymbolicLink()) lists.checkLink(skillDir)
      continue
    }
    const skillFile = join(skillDir, 'SKILL.md')
    let present = false
    try {
      present = statSync(skillFile).isFile()
    } catch {
      present = isLink(skillFile)
    }
    if (!present) continue
    lists.checkLink(skillDir)
    lists.checkLink(skillFile)
    lists.add(out, skillFile)
  }
}

function listSkills(lists: Lists, root: string): string[] {
  const out: string[] = []
  const dirs = projectSkillsDirs(root).flatMap(dir => [dir, ...modeSkillsDirs(dir).map(e => e.dir)])
  for (const dir of dirs) {
    if (isLink(dir)) lists.checkLink(dir)
    skillsIn(lists, dir, out)
  }
  // Nested skills (SKL-06): the search never enters a linked folder and reports a skills folder that leaves the root
  const nested = findNestedSkillFolders(root)
  for (const folder of nested.folders) {
    skillsIn(lists, folder.dir, out)
    for (const mode of modeSkillsDirs(folder.dir)) skillsIn(lists, mode.dir, out)
  }
  if (nested.problems.some(p => p.code === 'nested-search-limit')) lists.searchLimited = true
  return out
}

function listContextFiles(lists: Lists, root: string, homeDir: string | undefined): string[] {
  const out: string[] = []
  const scan = scanContextFiles(root, homeDir ? { homeDir } : {})
  for (const file of scan.files) {
    const path = join(root, ...file.split('/'))
    lists.checkLink(path)
    lists.add(out, path)
  }
  if (scan.truncated) lists.searchLimited = true
  return out
}

function listOther(lists: Lists, root: string): string[] {
  const out: string[] = []
  for (const file of OTHER_FILES) {
    const path = join(root, ...file.split('/'))
    let present = false
    try {
      present = statSync(path).isFile()
    } catch {
      present = isLink(path)
    }
    if (!present) continue
    lists.checkLink(path)
    lists.add(out, path)
  }
  const nexgile = join(root, '.nexgile')
  const rulesDirs = entriesOf(nexgile).filter(e => e.name === 'rules' || /^rules-[A-Za-z0-9][\w-]*$/.test(e.name)).map(e => join(nexgile, e.name))
  for (const dir of [...rulesDirs, ...PROJECT_COMMAND_FOLDERS.map(f => join(root, f.dir))]) {
    if (!existsSync(dir) && !isLink(dir)) continue
    lists.checkLink(dir)
    listFilesDeep(lists, dir, out)
  }
  return out
}

const jsonBytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value), 'utf8')

/** Cuts the longest lists from their end until the summary fits in `SUMMARY_MAX_BYTES`. */
function fitSummary(summary: TrustSummary): TrustSummary {
  if (jsonBytes(summary) <= SUMMARY_MAX_BYTES) return summary
  const lists: Array<unknown[]> = [
    summary.wouldLoad.hooks,
    summary.wouldLoad.agents,
    summary.wouldLoad.steering,
    summary.wouldLoad.skills,
    summary.wouldLoad.contextFiles,
    summary.wouldLoad.other,
    summary.changedSinceTrust,
    // outsideLinks is never cut below one entry: a non-empty list is what refuses trust
    summary.outsideLinks,
  ]
  summary.truncated = true
  for (let guard = 0; jsonBytes(summary) > SUMMARY_MAX_BYTES && guard < 10_000; guard++) {
    const sized = lists.map(list => ({ list, bytes: jsonBytes(list) })).filter(s => s.list.length > (s.list === summary.outsideLinks ? 1 : 0))
    const largest = sized.sort((a, b) => b.bytes - a.bytes)[0]
    if (!largest) break
    largest.list.length = Math.max(largest.list === summary.outsideLinks ? 1 : 0, largest.list.length - Math.max(1, Math.ceil(largest.list.length / 4)))
  }
  return summary
}

/**
 * The trust summary of one checkout. `checkoutPath` must be the checkout's root (the caller checks that); nothing
 * in it is run, written or followed outside it.
 */
export async function trustSummary(checkoutPath: string, opts: TrustSummaryOptions): Promise<TrustSummary> {
  const lists = new Lists(checkoutPath)
  const hooks = listHooks(lists, checkoutPath)
  const agents = listAgents(lists, checkoutPath)
  const steering = listSteering(lists, checkoutPath)
  const skills = listSkills(lists, checkoutPath)
  const contextFiles = listContextFiles(lists, checkoutPath, opts.homeDir)
  const other = listOther(lists, checkoutPath)
  const headSha = await headCommit(checkoutPath)
  let changedSinceTrust: string[] = []
  if (opts.trusted) {
    const changed = await changedSince(checkoutPath, opts.trusted.commitSha, opts.defaultBranch)
    // A trusted commit Git no longer has: everything trust loads counts as changed
    changedSinceTrust = changed ?? [...hooks.map(h => h.file), ...agents, ...steering, ...skills, ...contextFiles, ...other].sort()
    if (changedSinceTrust.length > SUMMARY_LIST_MAX) {
      changedSinceTrust = changedSinceTrust.slice(0, SUMMARY_LIST_MAX)
      lists.truncated = true
    }
  }
  return fitSummary({
    path: checkoutPath,
    nameWithOwner: opts.nameWithOwner,
    headSha,
    trusted: opts.trusted ? { ...opts.trusted } : null,
    wouldLoad: { hooks, agents, steering, skills, contextFiles, other },
    changedSinceTrust,
    outsideLinks: [...lists.outside].sort(),
    truncated: lists.truncated,
    ...(lists.searchLimited ? { searchLimited: true } : {}),
  })
}
