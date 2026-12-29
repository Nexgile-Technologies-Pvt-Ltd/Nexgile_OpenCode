/**
 * `codeHistory:lines` (DBR-3.2, protocol/code-history.ts): the history that the agent's tool answers with, in parts, for
 * platform-api. It masks and leaves out what the tool does.
 */
import { getAgentIgnoreChecker } from '@nexgile/shared/ignore'
import { isSecretsExempt, isSensitiveFile } from '@nexgile/shared/agent/sensitive-files'
import type { CodeHistoryAnswer, CodeHistoryNone, CodeHistoryRequest } from '@nexgile/shared/protocol'
import { difference, nearestComments, oneByOne, sameContent, written, type CodeComment } from './answers.ts'
import { git } from './git.ts'
import { codeHistory, type CodeHistoryProblem } from './history.ts'

/** Where the question's repository is in this process. */
export interface CodeHistoryRepository {
  root: string
  workspaceRootPath: string
  /** Arguments for `git` where it talks to the remote. */
  fetchSettings: readonly string[]
  comments?(file: string): Promise<{ comments: CodeComment[]; commit: string | null } | null>
  log?(fields: { result: string; seconds: number; changes: number; fetched_kb: number }): void
}

const PROBLEMS: Record<CodeHistoryProblem['problem'], CodeHistoryNone> = {
  no_history: 'commit_not_found',
  not_found: 'not_found',
  not_a_file: 'not_text',
  too_large: 'too_large',
  binary: 'not_text',
  hidden: 'hidden',
  not_committed: 'not_found',
  time: 'time',
  unreachable: 'unreachable',
  lines_outside: 'lines_outside',
}

/** How long a commit that the clone does not have may take to come. */
const FETCH_MS = 60_000

async function hasCommit(root: string, commit: string): Promise<boolean> {
  return (await git(root, ['cat-file', '-e', `${commit}^{commit}`], { signal: AbortSignal.timeout(5_000) })).ok
}

/** One question at a time in this process, as the tool's: each may read many old versions. */
export function answerCodeHistoryRequest(at: CodeHistoryRepository, request: CodeHistoryRequest): Promise<CodeHistoryAnswer> {
  return oneByOne(() => answer(at, request))
}

async function answer({ root, workspaceRootPath, fetchSettings, comments, log }: CodeHistoryRepository, { commit, file, from, to }: CodeHistoryRequest): Promise<CodeHistoryAnswer> {
  const started = Date.now()
  const ended = (result: string, changes = 0, fetchedKb = 0) => log?.({ result, seconds: (Date.now() - started) / 1000, changes, fetched_kb: fetchedKb })
  const none = (code: CodeHistoryNone): CodeHistoryAnswer => {
    ended(code)
    return { state: 'none', code }
  }
  // The evidence may rest on a commit that came after the clone's last fetch, or on one of a branch that is gone
  if (!(await hasCommit(root, commit))) {
    await git(root, [...fetchSettings, 'fetch', '--quiet', '--no-tags', '--no-write-fetch-head', 'origin', commit], { signal: AbortSignal.timeout(FETCH_MS) })
    if (!(await hasCommit(root, commit))) return none('commit_not_found')
  }
  const checker = getAgentIgnoreChecker({ workspaceRootPath, workingDirectory: root })
  const mayRead = (name: string) => !checker.isIgnored(name, { cwd: root }) && !isSensitiveFile(name, root, { exempt: isSecretsExempt })
  const history = await codeHistory({ root, commit, file, range: { from, to }, now: null, mayRead, fetchSettings })
  if ('problem' in history) return none(PROBLEMS[history.problem])
  // Git did not say in time when they were made
  if (history.changes.some(change => !change.date)) return none('time')
  ended(history.end, history.total, history.fetchedKb)
  const noted = await comments?.(file).catch(() => null)
  return {
    state: 'answered',
    changes: history.changes.map(({ commit, date, how, before, after, message }) => ({
      commit, date, how, file: after.file, from: after.from, to: after.to, message: written(message), difference: difference(before, after).join('\n'),
    })),
    total: history.total,
    passedOver: history.passedOver.length,
    end: history.end,
    comments: noted
      ? nearestComments(noted.comments, history.range, await sameContent(root, noted.commit, history)).map(({ line, text }) => ({ line, text: written(text) }))
      : [],
    commentsCommit: noted?.commit ?? null,
    people: await peopleOf(root, history.changes.map(change => change.commit)),
  }
}

/** Accounts of the hosts that commits made on their pages are written by. */
const HOSTS = /^(?:github|gitlab)$/i
const TRAILER = /^[ \t]*[A-Za-z][A-Za-z-]*-by:[ \t]*(.+)$/gim

/** The names and addresses in what commits say of who wrote them: only for taking them out of other texts. */
async function peopleOf(root: string, commits: readonly string[]): Promise<string[]> {
  if (commits.length === 0) return []
  const run = await git(root, ['log', '--no-walk=unsorted', '-z', '--format=%an%n%ae%n%cn%n%ce%n%B', '--stdin'], { signal: AbortSignal.timeout(5_000), input: `${[...new Set(commits)].join('\n')}\n`, maxBytes: 16 * 1024 * 1024 })
  const people = new Set<string>()
  for (const one of run.out.toString('utf8').split('\0')) {
    const [author, authorMail, committer, committerMail, ...message] = one.split('\n')
    const trailers = [...message.join('\n').matchAll(TRAILER)].flatMap(([, who]) => /^([^<]*)(?:<([^>]*)>)?$/.exec(who!.trim())?.slice(1) ?? [who])
    for (const who of [author, authorMail, committer, committerMail, ...trailers]) if (who?.trim() && !HOSTS.test(who.trim()) && !/^noreply@/i.test(who.trim())) people.add(who.trim().slice(0, 200))
  }
  return [...people].slice(0, 100)
}
