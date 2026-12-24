/**
 * What uses a piece of code or data, for people (DBR-4, `@nexgile/protocol`'s code-uses.ts): the same graph the agent's
 * `nxgraph_*` tools answer from, as names, files and lines instead of Markdown with source.
 *
 * The files the agent may not see (`.nexgileignore`, files that may hold secrets) are left out here by the same rules, and
 * nothing is followed through them. Columns are looked for in the folder the graph was built from.
 */
import type { UsesArguments, UsesOfThing } from '@nexgile/code-graph'
import { CODE_USE_KINDS, CODE_USES_LIMITS, type CodeUse, type CodeUseKind, type CodeUsesAnswer, type CodeUsesFailure, type CodeUsesRequest } from '@nexgile/shared/protocol'
import { hiddenFiles, type CodeGraphAccess } from './answers.ts'
import type { CodeGraphFailure } from './code-graphs.ts'

export interface CodeUsesQuestion {
  request: CodeUsesRequest & Required<Pick<CodeUsesRequest, 'steps' | 'tests' | 'offset' | 'limit'>>
  /** The folder above the repositories, where questions of Specs work. */
  folder: string
  /** The workspace's folder, for its ignore rules. */
  workspaceRootPath: string
}

/** A person waits for this answer: it says that a first graph is being built instead of waiting for it. */
const WAIT_MS = 1_000

/** A repository's failure in the words of the protocol, which has none for a fault in the request of a build. */
function failureOf(code: CodeGraphFailure): CodeUsesFailure {
  if (code === 'bad_request') return 'engine_error'
  return code === 'not_started' ? 'not_available' : code
}

type AskedAnswer<T> = { state: 'answered'; found: T; graph: { commit: string | null; builtAt: number; files: number; newer: boolean } } | Exclude<CodeUsesAnswer, { state: 'answered' }>

/** Asks the graph of a repository for data (`uses`, `reach`, `settings`, `flags`, `unused`, `jobs`), with the files left out that the agent may not see. */
export async function askForData<T>(access: CodeGraphAccess, tool: 'uses' | 'reach' | 'settings' | 'flags' | 'unused' | 'jobs', args: object, { repository, folder, workspaceRootPath }: { repository: string; folder: string; workspaceRootPath: string }): Promise<AskedAnswer<T>> {
  const place = access.locate(folder, repository)
  if (place === 'fetch_failed') return { state: 'failed', code: 'fetch_failed' }
  if (place === 'preparing') return { state: 'building', phase: 'waiting', current: 0, total: 0 }
  if (!place || 'choose' in place) return { state: 'failed', code: 'not_available' }
  const { root, view } = place

  // Twice: a newer graph may take the place of the one whose files were listed
  for (let attempt = 0; attempt < 2; attempt++) {
    const manifest = access.graphs.status(root).manifest
    const files = manifest ? await access.graphs.files(root, root.path, manifest) : null
    const hidden = manifest && files ? hiddenFiles(files, manifest.file, view, { folder, workspaceRootPath }) : []
    const at = new Map(hidden.length > 0 ? files!.map((file, index) => [file, index]) : [])
    const reply = await access.graphs.ask(root, root.path, tool, { ...args, hidden: hidden.map(file => at.get(file)!) }, { waitMs: WAIT_MS })
    if (reply.state === 'building') return { state: 'building', phase: reply.progress.phase, current: reply.progress.current, total: reply.progress.total }
    if (reply.state === 'failed') return { state: 'failed', code: failureOf(reply.code) }
    if (reply.state === 'error') return { state: 'error', code: reply.code }
    // Answered from another graph than the one the hidden files were looked up in: they could be in it
    if (!files || reply.manifest.file !== manifest!.file) continue
    try {
      return {
        state: 'answered',
        found: JSON.parse(reply.text) as T,
        graph: {
          commit: reply.manifest.commit,
          builtAt: reply.manifest.builtAt,
          files: reply.manifest.files,
          newer: root.commit !== undefined && root.commit !== reply.manifest.commit,
        },
      }
    } catch {
      return { state: 'error', code: 'engine_error' }
    }
  }
  return { state: 'error', code: 'engine_error' }
}

export async function answerCodeUses(access: CodeGraphAccess, { request, folder, workspaceRootPath }: CodeUsesQuestion): Promise<CodeUsesAnswer> {
  const args: UsesArguments = {
    symbol: request.symbol,
    steps: request.steps,
    ...(request.match !== undefined ? { match: request.match } : {}),
    ...(request.column !== undefined ? { column: request.column } : {}),
  }
  const answer = await askForData<UsesOfThing>(access, 'uses', args, { repository: request.repository, folder, workspaceRootPath })
  if (answer.state !== 'answered') return answer
  const { rows, maybe, ...thing } = answer.found
  return { state: 'answered', graph: answer.graph, ...thing, ...pageOf(rows, request), maybe: maybeOf(maybe, request) }
}

/** The first of the calls that may be of the thing, in the host's order. They are calls, so another kind has none. */
function maybeOf(rows: readonly CodeUse[], { tests, kind }: Pick<CodeUsesQuestion['request'], 'tests' | 'kind'>): { uses: CodeUse[]; total: number } {
  const wanted = kind !== undefined && kind !== 'calls' ? [] : tests ? rows : rows.filter(row => !row.test)
  return { uses: wanted.slice(0, CODE_USES_LIMITS.maxMaybe), total: wanted.length }
}

const folderOf = (file: string) => file.slice(0, file.lastIndexOf('/') + 1)
export const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

/**
 * The uses a request asks for. The nearest come first, so what names the thing itself is on the first page however many
 * uses there are; at one distance they go by kind, then folder, file and line.
 */
export function pageOf(rows: readonly CodeUse[], request: Pick<CodeUsesQuestion['request'], 'tests' | 'kind' | 'offset' | 'limit'>): { uses: CodeUse[]; total: number; counts: Record<CodeUseKind, number>; inTests: number } {
  const counted = request.tests ? rows : rows.filter(row => !row.test)
  const counts = Object.fromEntries(CODE_USE_KINDS.map(kind => [kind, 0])) as Record<CodeUseKind, number>
  for (const row of counted) counts[row.how]++
  const wanted = request.kind ? counted.filter(row => row.how === request.kind) : [...counted]
  wanted.sort((a, b) => a.steps - b.steps || CODE_USE_KINDS.indexOf(a.how) - CODE_USE_KINDS.indexOf(b.how) || compare(folderOf(a.file), folderOf(b.file)) || compare(a.file, b.file) || a.line - b.line || compare(a.name, b.name))
  return { uses: wanted.slice(request.offset, request.offset + request.limit), total: wanted.length, counts, inTests: rows.reduce((sum, row) => sum + Number(row.test), 0) }
}
