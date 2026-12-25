/**
 * What a chat gets for a code graph question. An answer is always a normal tool result, also when there is no graph
 * yet or none can be made: an error would teach the model to stop using the tool, and none of these is a fault of its
 * question. It then says what to do instead.
 */
import { resolve } from 'node:path'
import type { CodeGraphTool, GraphManifest } from '@nexgile/code-graph'
import { isSecretsExempt, isSensitiveFile } from '@nexgile/shared/agent/sensitive-files'
import { isPathInside } from '@nexgile/shared/config/trusted-folders'
import { getAgentIgnoreChecker, type AgentIgnoreChecker, type AgentReadScope } from '@nexgile/shared/ignore'
import type { CodeGraphFailure, CodeGraphProgress, CodeGraphReply, CodeGraphRoot, CodeGraphs } from './code-graphs.ts'
import { withoutHiddenFiles } from './hidden-files.ts'

/** The code graphs of this process, as chats reach them. */
export interface CodeGraphAccess {
  graphs: CodeGraphs
  /**
   * The repository a chat's folder belongs to and the checkout its files are read from; null when it has no graph, and
   * `preparing` while the host is still getting the folder its graph is built from, and `fetch_failed` when it could not
   * get it. A folder above several repositories has the one `repository` names; without that, `choose` lists them.
   */
  locate(folder: string, repository?: string): { root: CodeGraphRoot; view: string } | { choose: string[] } | 'preparing' | 'fetch_failed' | null
}

export interface CodeGraphQuestion {
  tool: CodeGraphTool
  args: Record<string, unknown>
  /** The chat's folder. */
  folder: string | undefined
  /** The workspace's folder, for its ignore rules. */
  workspaceRootPath: string
  /** RPO-7.2: all that the chat may read; absent for every other chat. */
  only?: AgentReadScope
}

const INSTEAD = 'Use the search and read tools for this.'
const MAX_TEXT = 2000

const text = (value: unknown): string | undefined => {
  const trimmed = typeof value === 'string' ? value.trim().slice(0, MAX_TEXT) : ''
  return trimmed && trimmed !== 'null' ? trimmed : undefined
}
const whole = (value: unknown, min: number, max: number): number | undefined => {
  const number = typeof value === 'string' && value.trim() ? Number(value) : value
  return typeof number === 'number' && Number.isFinite(number) ? Math.min(max, Math.max(min, Math.round(number))) : undefined
}
const flag = (value: unknown): boolean | undefined => (value === true || value === 'true' ? true : value === false || value === 'false' ? false : undefined)

/**
 * The arguments the engine gets: only those the tools name, in their ranges. The engine takes more (another project's
 * path, a caller's own history), which a chat must not be able to pass. A string is what is missing.
 */
export function engineArguments(tool: CodeGraphTool, args: Record<string, unknown>): Record<string, unknown> | string {
  const given = (values: Record<string, unknown>) => Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined))
  if (tool === 'nxgraph_explore') {
    const query = text(args.query)
    return query ? given({ query, maxFiles: whole(args.maxFiles, 1, 20) }) : 'Give the names to look for in `query`.'
  }
  const symbol = text(args.symbol)
  if (!symbol) return 'Give the name of the function, method or class in `symbol`.'
  const file = text(args.file)
  if (tool === 'nxgraph_impact') return given({ symbol, file, depth: whole(args.depth, 1, 5), includeTests: flag(args.includeTests), summaryOnly: flag(args.summaryOnly) })
  return given({ symbol, file, limit: whole(args.limit, 1, 100), offset: whole(args.offset, 0, 100_000) })
}

const FAILURES: Record<CodeGraphFailure, string> = {
  memory: 'This repository needs more memory for a code graph than this machine can give, so it has none.',
  too_large: 'This repository is too large for a code graph on this machine, so it has none.',
  no_memory: 'This machine has too little free memory for a code graph.',
  interrupted: 'Building this repository\'s code graph was stopped because this machine ran short of memory.',
  timeout: 'Building this repository\'s code graph took too long, so it has none.',
  disk_full: 'This machine has too little free disk space for a code graph.',
  not_writable: 'This folder cannot be written to, which building a code graph needs.',
  unsafe_folder: 'This folder is not a project, so it has no code graph.',
  folder_in_use: 'This repository has a folder of its own named .nxgraph-nexgile, which building a code graph needs, so it has none.',
  bad_request: 'The code graph of this repository could not be built.',
  engine_error: 'The code graph of this repository could not be built.',
  not_started: 'The code graph is not available on this machine.',
}

function progressText(progress: CodeGraphProgress): string {
  if (progress.phase === 'waiting') return 'it waits for another repository\'s'
  if (progress.phase === 'parsing' && progress.total > 0) return `${progress.current} of ${progress.total} files read`
  return 'the first time takes from seconds to several minutes, by the size of the repository'
}

function ago(ms: number): string {
  const minutes = Math.round(ms / 60_000)
  if (minutes < 1) return 'just now'
  if (minutes < 90) return `${minutes} minute${minutes === 1 ? '' : 's'} ago`
  const hours = Math.round(minutes / 60)
  return hours < 48 ? `${hours} hours ago` : `${Math.round(hours / 24)} days ago`
}

/** One line that says what the answer is an answer about. */
function footer(manifest: GraphManifest, updating: boolean, { folder, only }: Pick<CodeGraphQuestion, 'only'> & { folder: string }, view: string, left: number, now: number): string {
  const parts = [`Code graph of ${manifest.files.toLocaleString('en-US')} files, ${manifest.commit ? `commit ${manifest.commit.slice(0, 12)}` : `compared with the folder ${ago(now - manifest.checkedAt)}`}${updating ? '; a newer one is being built' : ''}. Code written since is not in it: find that with search.`]
  if (resolve(folder) !== resolve(view)) parts.push(`Paths are relative to ${view}.`)
  if (left > 0) parts.push(`${left} ${left === 1 ? 'file' : 'files'} left out: ${only ? 'outside the places this work may read, ' : ''}ignored for the agent, or may hold secrets.`)
  return parts.join(' ')
}

/**
 * Files the agent may not see, by rules (a checker is one object for one set of rules), graph and checkout. The rules
 * are those of the chat's folder and, for a chat that works above its repositories, those of the repository too.
 */
const hiddenLists = new WeakMap<AgentIgnoreChecker, Map<string, readonly string[]>>()

export function hiddenFiles(files: readonly string[], database: string, view: string, question: Pick<CodeGraphQuestion, 'folder' | 'workspaceRootPath' | 'only'>): readonly string[] {
  const checkerOf = (workingDirectory: string | undefined) => getAgentIgnoreChecker({ workspaceRootPath: question.workspaceRootPath, workingDirectory, only: question.only })
  const hidden = hiddenBy(checkerOf(question.folder), files, database, view)
  if (isPathInside(view, question.folder ?? view)) return hidden
  return [...new Set([...hidden, ...hiddenBy(checkerOf(view), files, database, view)])]
}

/** Those of `files` that the agent may not see, by the same rules; for files that are in no graph. */
export function mayNotSee(files: readonly string[], view: string, question: Pick<CodeGraphQuestion, 'folder' | 'workspaceRootPath'>): ReadonlySet<string> {
  const checkers = [question.folder, view].map(workingDirectory => getAgentIgnoreChecker({ workspaceRootPath: question.workspaceRootPath, workingDirectory }))
  return new Set(files.filter(file => checkers.some(checker => checker.isIgnored(file, { cwd: view })) || isSensitiveFile(file, view, { exempt: isSecretsExempt })))
}

function hiddenBy(checker: AgentIgnoreChecker, files: readonly string[], database: string, view: string): readonly string[] {
  const lists = hiddenLists.get(checker) ?? new Map<string, readonly string[]>()
  hiddenLists.set(checker, lists)
  const key = `${database}\0${view}`
  let hidden = lists.get(key)
  if (!hidden) {
    hidden = files.filter(file => checker.isIgnored(file, { cwd: view }) || isSensitiveFile(file, view, { exempt: isSecretsExempt }))
    lists.set(key, hidden)
    if (lists.size > 4) lists.delete(lists.keys().next().value!)
  }
  return hidden
}

export async function answerCodeGraph(access: CodeGraphAccess, question: CodeGraphQuestion, now = Date.now()): Promise<string> {
  const args = engineArguments(question.tool, question.args)
  if (typeof args === 'string') return args
  const place = question.folder ? access.locate(question.folder, text(question.args.repository)) : null
  if (!question.folder || !place) return `This chat's folder has no code graph. ${INSTEAD}`
  if (typeof place === 'object' && 'choose' in place) return `This chat's folder holds several repositories, each with its own code graph. Ask again with \`repository\` set to one of them: ${place.choose.join(', ')}.`
  if (place === 'fetch_failed') return "The code of this repository could not be fetched from its Git host, so it is not here and has no code graph. Say so in your answer, and that a person has to look at the repository's connection."
  if (place === 'preparing') return `The code graph of this repository is being prepared. ${INSTEAD} Ask again later in this chat.`

  // Twice: the graph may be replaced by a newer one between the answer and the list of its files
  for (let attempt = 0; attempt < 2; attempt++) {
    const reply: CodeGraphReply = await access.graphs.ask(place.root, place.view, question.tool, args)
    if (reply.state === 'building') return `The code graph of this repository is being built: ${progressText(reply.progress)}. ${INSTEAD} Ask again later in this chat.`
    if (reply.state === 'failed') return `${FAILURES[reply.code]} ${INSTEAD} ${reply.code === 'interrupted' || reply.code === 'no_memory' ? 'Ask again later' : 'Do not ask again'} in this chat.`
    if (reply.state === 'error') return `The code graph did not answer${reply.code === 'timeout' ? ' in time' : ''}. ${INSTEAD}`
    const files = await access.graphs.files(place.root, place.view, reply.manifest)
    if (!files) continue
    const { text: shown, left } = withoutHiddenFiles(reply.text, hiddenFiles(files, reply.manifest.file, place.view, question))
    return `${shown.trimEnd()}\n\n${footer(reply.manifest, reply.updating, { folder: question.folder, only: question.only }, place.view, left, now)}`
  }
  return `The code graph did not answer. ${INSTEAD}`
}

let access: CodeGraphAccess | null = null

/** The host's code graphs; null where it has none (the feature is off, or cannot run there). */
export function setCodeGraphAccess(next: CodeGraphAccess | null): void {
  access = next
}
export function getCodeGraphAccess(): CodeGraphAccess | null {
  return access
}
