/**
 * PRQ-11 (#2325): reads a team's template for pull requests, and writes the descriptions by it. Where each host looks and how a
 * template is filled is in `@nexgile/shared/threads/pr-template`.
 *
 * A template is read with Git from what the checkout fetched, so it takes no right and no call: from the default branch, as GitHub, GitLab and
 * Azure DevOps do (Bitbucket Cloud: from the branch of the change), else from the branch that the change goes into. What a host keeps outside the
 * repository its own `prTemplate` adds: the owner's `.github` repository, the settings of a GitLab project, its group's templates.
 *
 * What stands in a template is a layout to fill in. It is given to no agent as an instruction, and nothing in it is run.
 */
import {
  DESCRIPTION_ROOM, TEMPLATE_MAX_CHARS, chosenLine, isEmptyTemplate, templateFolders, templatePath, threadPrDescription, threadPrFacts, underTemplate,
  shownPrText, type AskedTemplate, type GitFacts, type PrFacts, type PrTemplate, type ShownPrText, type TemplateHost,
} from '@nexgile/shared/threads/pr-template'
import { prRepoOf, requestHostOf } from '@nexgile/shared/threads/pull-requests'
import type { ThreadRecord } from '@nexgile/shared/threads/types'
import { parseRemoteUrl } from '../services/pr-watch/remote-url'
import type { ThreadGitHost } from './git-host'
import { runCommand, type CommandRunner, type PrAddress } from './github'

/** Which change the template is for. */
export interface TemplateFor {
  /** The branch it goes into, without `origin/`; the default branch when absent. */
  base?: string
  /** Its own branch. */
  head?: string
  title: string
}

/** A template that is there and cannot be used: the message is a sentence for the description. */
export class TemplateProblem extends Error {}

const GIT_MS = 20_000
/** For everything about a template together: a pull request does not wait longer for it. */
const TEMPLATE_MS = 45_000
const FILES_READ = 2_000
const COMMITS_READ = 50
const OUTPUT_MAX = 16 * 1024 * 1024

/** What `git` printed, or null when it failed or printed too much. */
async function git(run: CommandRunner, cwd: string, args: readonly string[]): Promise<Buffer | null> {
  const chunks: Uint8Array[] = []
  let bytes = 0
  const { code, stdout } = await run('git', args, { cwd, timeoutMs: GIT_MS, onStdout: (chunk) => { chunks.push(chunk); return (bytes += chunk.byteLength) <= OUTPUT_MAX } })
  return code === 0 && bytes <= OUTPUT_MAX ? (chunks.length ? Buffer.concat(chunks) : Buffer.from(stdout)) : null
}

/** Every use of a name has `origin/` or `refs/heads/` before it, so that none is an option of git. */
const isBranch = (name: string | undefined): name is string => !!name && !/[\s:~^?*[\\]|\.\./.test(name)

/** The default branch as the checkout knows it: `origin/main`. */
async function defaultRef(run: CommandRunner, cwd: string): Promise<string | undefined> {
  const name = (await git(run, cwd, ['rev-parse', '--abbrev-ref', 'refs/remotes/origin/HEAD']))?.toString().trim()
  return name?.startsWith('origin/') && isBranch(name) ? name : undefined
}

interface Entry { type: string; mode: string; path: string }

async function listed(run: CommandRunner, cwd: string, args: readonly string[]): Promise<Entry[]> {
  const out = await git(run, cwd, ['ls-tree', '-z', '--full-tree', ...args])
  return (out?.toString() ?? '').split('\0').flatMap((line) => {
    const found = /^(\d+) (\w+) \S+\t([\s\S]+)$/.exec(line)
    return found ? [{ mode: found[1]!, type: found[2]!, path: found[3]! }] : []
  })
}

/** The files in the folders where the host looks, and in their folders for several templates. A link is no template. */
async function templateFiles(run: CommandRunner, cwd: string, ref: string, host: TemplateHost): Promise<string[]> {
  const folders = templateFolders(host)
  const named = folders.filter(Boolean).map(f => `${f}/`)
  const entries = [
    ...(folders.includes('') ? await listed(run, cwd, [ref]) : []),
    ...(named.length > 0 ? await listed(run, cwd, [ref, '--', ...named]) : []),
  ]
  const several = entries.filter(e => e.type === 'tree' && /(?:^|\/)pull_request_template$/i.test(e.path)).map(e => `${e.path}/`)
  if (several.length > 0) entries.push(...await listed(run, cwd, ['-r', ref, '--', ...several]))
  return entries.filter(e => e.type === 'blob' && e.mode.startsWith('100')).map(e => e.path)
}

/** A file as text: UTF-8, else the letters of Western Europe; not text when it has a zero in it. */
function textOf(bytes: Buffer): string | null {
  if (bytes.includes(0)) return null
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return new TextDecoder('windows-1252').decode(bytes)
  }
}

/** The template among the files of the repository at `cwd`. Throws `TemplateProblem` for one that is there and cannot be used. */
export async function repositoryTemplate(run: CommandRunner, cwd: string, host: TemplateHost, { base, head, title }: TemplateFor): Promise<PrTemplate | undefined> {
  const into = isBranch(base) ? base : undefined
  const own = await defaultRef(run, cwd)
  const refs = [...(host === 'bitbucket' ? [isBranch(head) ? `origin/${head}` : 'HEAD', 'HEAD'] : []), own, into && `origin/${into}`].filter((r): r is string => !!r)
  for (const ref of new Set(refs)) {
    const found = templatePath(await templateFiles(run, cwd, ref, host), host, { target: into ?? own?.replace(/^origin\//, ''), title })
    if (!found) continue
    const { path, isChosen } = found
    const not = (why: string) => new TemplateProblem(`The template \`${path.replace(/`/g, "'")}\` was not used: ${why}.`)
    const size = Number((await git(run, cwd, ['cat-file', '-s', `${ref}:${path}`]))?.toString())
    if (size > TEMPLATE_MAX_CHARS * 4) throw not('it is too large')
    const bytes = await git(run, cwd, ['cat-file', 'blob', `${ref}:${path}`])
    if (!bytes) throw not('it could not be read')
    const text = textOf(bytes)
    if (text === null) throw not('it is not text')
    if (text.length > TEMPLATE_MAX_CHARS) throw not('it is too large')
    // an empty one says that the team wants none
    return { text, from: path, ...(isChosen ? { isChosen: true as const } : {}) }
  }
  return undefined
}

/** The files and commits of a change; what cannot be read is left out. */
export async function changeFacts(cwd: string, { base, head }: Pick<TemplateFor, 'base' | 'head'>, run: CommandRunner = runCommand): Promise<GitFacts> {
  const into = isBranch(base) ? `origin/${base}` : await defaultRef(run, cwd)
  if (!into) return {}
  const own = isBranch(head) && (await git(run, cwd, ['rev-parse', '--verify', '--quiet', `refs/heads/${head}`])) ? `refs/heads/${head}` : 'HEAD'
  const [files, commits] = await Promise.all([
    git(run, cwd, ['diff', '--name-only', '--no-renames', '-z', `${into}...${own}`]),
    git(run, cwd, ['log', `--max-count=${COMMITS_READ}`, '--no-merges', '--format=%B%x00', `${into}..${own}`]),
  ])
  const parts = (out: Buffer | null): string[] => (out?.toString() ?? '').split('\0').map(p => p.trim()).filter(Boolean)
  return { files: parts(files).slice(0, FILES_READ), commits: parts(commits).reverse(), ...(isBranch(head) ? { sourceBranch: head } : {}), targetBranch: into.replace(/^origin\//, '') }
}

type TemplateReader = Pick<ThreadGitHost, 'prTemplate' | 'requestsBy'>
type Log = (text: string) => void

/** The template of the repository at `cwd`. Whatever goes wrong, the pull request is opened: with the reason where a template is there. */
async function asked(host: TemplateReader, cwd: string, change: TemplateFor, log: Log, waitMs = TEMPLATE_MS): Promise<AskedTemplate> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const template = await Promise.race([
      host.prTemplate?.(cwd, change),
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('it took too long')), waitMs) }),
    ])
    return template && !isEmptyTemplate(template.text) ? { template } : {}
  } catch (error) {
    if (error instanceof TemplateProblem) return { why: error.message }
    log(`the template for pull requests could not be looked for: ${error instanceof Error ? error.message : String(error)}`)
    return {}
  } finally {
    clearTimeout(timer)
  }
}

/** The description of a pull request that the app opens for a thread. */
export async function descriptionFor(host: TemplateReader, cwd: string, thread: Pick<ThreadRecord, 'title' | 'lastReport' | 'workItem' | 'verification' | 'preview'>, change: TemplateFor, log: Log, waitMs?: number): Promise<string> {
  const template = await asked(host, cwd, change, log, waitMs)
  const by = (await host.requestsBy?.(cwd).catch(() => undefined)) ?? 'agent'
  const git = template.template ? await changeFacts(cwd, change).catch(() => ({})) : {}
  return threadPrDescription(thread, template, git, by === 'agent' || by === 'none' ? 'github' : by)
}

type Rewriter = Pick<ThreadGitHost, 'prTemplate' | 'prBody' | 'prEditBody'>

/**
 * Puts the description of a pull request that an agent opened under the team's template, when it does not follow it. What the agent wrote stays, at
 * the places where the template wants it. The template's name when it was changed. Done twice it changes nothing more.
 */
export async function putUnderTemplate(
  host: Rewriter,
  { cwd, pr, change, facts, isOurs }: {
    cwd: string
    pr: PrAddress
    change: TemplateFor
    /** The thread that opened it. */
    facts?: Pick<ThreadRecord, 'title' | 'lastReport' | 'workItem' | 'verification'>
    /** Whether an agent wrote it: a person's words stay as they are. */
    isOurs: (body: string) => boolean
  },
  log: Log = () => {},
): Promise<string | undefined> {
  const { template } = await asked(host, cwd, change, log)
  if (!template) return undefined
  const body = await host.prBody(cwd, pr)
  if (!isOurs(body)) return undefined
  const at = requestHostOf(pr.url) ?? 'github'
  const git = await changeFacts(cwd, change).catch(() => ({}))
  // the agent's own last line says already who wrote it
  const { opened: _opened, ...known }: PrFacts = facts ? threadPrFacts(facts, git) : git
  const text = underTemplate(body, template.text, { ...known, ...(template.isChosen ? { opened: chosenLine(template) } : {}) }, at, DESCRIPTION_ROOM[at])
  if (text === body) return undefined
  await host.prEditBody(cwd, pr, text)
  return template.from
}

/** The same for a pull request that the agent of a chat, or a worker of `/batch`, opened just now with `gh` from the repository at `cwd`. */
export async function putOpenedUnderTemplate(host: Rewriter, cwd: string, url: string, run: CommandRunner = runCommand): Promise<string | undefined> {
  const number = Number(/\/pull\/(\d+)/.exec(url)?.[1])
  const repo = prRepoOf(url)
  if (!repo || !Number.isSafeInteger(number)) return undefined
  // the template of another repository is not in this folder
  const origin = parseRemoteUrl((await git(run, cwd, ['remote', 'get-url', 'origin']))?.toString() ?? '')
  if (!origin || `${origin.owner}/${origin.repo}`.toLowerCase() !== repo.toLowerCase()) return undefined
  const head = (await git(run, cwd, ['branch', '--show-current']))?.toString().trim()
  const title = (await git(run, cwd, ['log', '-1', '--format=%s']))?.toString().trim() ?? ''
  return putUnderTemplate(host, { cwd, pr: { number, url, repo }, change: { title, ...(head ? { head } : {}) }, isOurs: () => true })
}

/**
 * What the pull request on a card says now, and whether it follows the team's template. Of several templates one was chosen by the title that the
 * thread or the pull request had then: `titles` has both.
 */
export async function cardPrText(host: Pick<Rewriter, 'prTemplate' | 'prBody'>, cwd: string, pr: PrAddress, change: Omit<TemplateFor, 'title'> & { titles: readonly string[] }, log: Log): Promise<ShownPrText> {
  const { titles, ...rest } = change
  const body = await host.prBody(cwd, pr)
  let shown = shownPrText(body)
  for (const title of new Set(titles)) {
    if (!shown.text || shown.template) break
    shown = shownPrText(body, (await asked(host, cwd, { ...rest, title }, log)).template)
  }
  return shown
}
