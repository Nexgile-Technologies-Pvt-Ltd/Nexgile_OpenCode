/**
 * DFT-2: the code that a check or the agent names for a difference is read again before it is written down: the file, at the
 * commit, from the repository's Git host. What it says is then the file's own lines, never what a model wrote.
 *
 * - The extract is looked for in the whole file, spaces and line breaks aside, and the lines nearest to the one named are
 *   taken: a wrong line number is put right. An extract that is not in the file is refused, and the others go on.
 * - A host that does not answer is asked `TRIES` times in all, a little later each time. Then the place is kept without
 *   an extract (`unread`): the file, the line and the names it is known by, which are the finder's own words. The next push
 *   that is followed reads it (follow-code.ts).
 * - `withinMs`: a host that has not answered by then counts as one that does not answer.
 * - `byAgent`: a file that the repository's `.nexgileignore` keeps from the agent is refused, whatever is in it.
 * - Each file is read once in a call, `READS_AT_ONCE` at a time.
 *
 * No path and no code is logged.
 */
import { CODE_EVIDENCE_MIN_SIGNS, codeFinder, codeLinesOf, codeSigns, codeText, withoutLineNumbers, type CodeRange } from '@nexgile/spec-model/code-evidence'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import { REPOSITORY_MOUNT_ROOT } from '../../modules/runners/control.ts'
import type { GitFileAt, GitHostClient, RepoRef } from '../../specs/repo-sync/git-host.ts'
import { atMost } from '../../specs/at-most.ts'
import { CODE_FILE_MAX_BYTES, codeRepositories, hostFailure, READS_AT_ONCE, type CodeRepository } from '../../specs/rule-evidence/check.ts'
import { codeFileLines, codeFileText } from '../../specs/rule-evidence/file-text.ts'
import type { DifferencesEnv } from './env.ts'
import type { FoundCode } from './record.ts'

/** How often a host that does not answer is asked, and how long after each try the next one is (ms). */
const TRIES = 3
const WAITS = [400, 1_500]
/** Places of one extract that are compared by their lines. */
const PLACES_LOOKED_AT = 200

export interface NamedCode {
  /** The Git repository (`repositories.id`). */
  repositoryId: string
  commit: string
  path: string
  line: number
  extract: string
  value?: string | null
}

export type CodeProblem = 'repository_not_connected' | 'commit_not_found' | 'file_not_found' | 'file_hidden' | 'file_too_large' | 'no_text' | 'extract_too_short' | 'extract_not_found'
export type CheckedCode = { is: 'there' | 'unread'; code: FoundCode } | { is: 'refused'; problem: CodeProblem }

const refused = (problem: CodeProblem): CheckedCode => ({ is: 'refused', problem })

/** A path from the repository's root, however the finder wrote it: `./src/a.ts`, or as a workspace has it. */
export function pathInRepository(path: string, fullName: string): string {
  const own = `${REPOSITORY_MOUNT_ROOT}/${fullName}/`
  const plain = path.trim()
  return (plain.toLowerCase().startsWith(own.toLowerCase()) ? plain.slice(own.length) : plain).replace(/^(?:\.?\/)+/, '')
}

/** Where the extract stands nearest to `line`; null when it is not in the file. Credentials that were hidden from the finder are compared hidden. */
export function extractIn(lines: readonly string[], extract: string, line: number): CodeRange | null {
  const nearest = (all: readonly string[]) => codeFinder(all)(extract, PLACES_LOOKED_AT).sort((a, b) => Math.abs(a.from - line) - Math.abs(b.from - line))[0] ?? null
  const own = nearest(lines)
  if (own) return own
  const hidden = redactSecretsInText(lines.join('\n')).split('\n')
  return hidden.length === lines.length ? nearest(hidden) : null
}

class TooLate extends Error {
  override name = 'TooLate'
}

/** `work`, or an error at `until` (on `performance.now()`). */
export async function before<T>(until: number, work: Promise<T>): Promise<T> {
  if (until === Infinity) return work
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([work, new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new TooLate()), Math.max(0, until - performance.now()))))])
  } finally {
    clearTimeout(timer)
  }
}

/** `written`: the lines as the file has them, with the numbers of a mainframe's cards, which `lines` are without. */
type Read = { lines: string[]; written: string[] } | { problem: CodeProblem } | 'silent'

/** Checks each piece, an answer for each in their order. */
export async function checkNamedCode(env: DifferencesEnv, orgId: string, projectId: string, named: readonly NamedCode[], opts: { byAgent?: boolean; withinMs?: number } = {}): Promise<CheckedCode[]> {
  if (named.length === 0) return []
  const until = performance.now() + (opts.withinMs ?? Infinity)
  const repositories = new Map((await env.db.withOrg(orgId, (tx) => codeRepositories(tx, projectId), { name: 'drift.differences.check_repositories' })).map((r) => [r.gitRepositoryId, r]))
  const slot = atMost(READS_AT_ONCE)
  const hosts = new Map<string, { host: GitHostClient; ref: RepoRef }>()
  /** Repositories whose host did not answer: they are not asked again in this call. */
  const silent = new Set<string>()

  const ask = async <T>(repo: CodeRepository, call: (host: GitHostClient, ref: RepoRef) => Promise<T>): Promise<{ value: T } | 'silent'> => {
    for (let n = 1; !repo.silent && !silent.has(repo.id); n++) {
      try {
        let at = hosts.get(repo.id)
        if (!at) hosts.set(repo.id, (at = { host: env.host(orgId, repo), ref: { orgId, repositoryId: repo.id, owner: repo.owner, name: repo.name } }))
        return { value: await before(until, call(at.host, at.ref)) }
      } catch (err) {
        const wait = WAITS[n - 1] ?? 0
        if (!(err instanceof TooLate) && hostFailure(err, env.now()) === 'backoff' && n < TRIES && performance.now() + wait < until) {
          await (env.wait ?? Bun.sleep)(wait)
          continue
        }
        if (!silent.has(repo.id)) env.logger.warn('A repository could not be read to check a difference', { event: 'drift.differences.host_silent', org_id: orgId, repository_id: repo.gitRepositoryId, tries: n, error: err instanceof Error ? err.name : 'unknown' })
        silent.add(repo.id)
      }
    }
    return 'silent'
  }

  const files = new Map<string, Promise<Read>>()
  const read = (repo: CodeRepository, commit: string, path: string): Promise<Read> => {
    const key = JSON.stringify([repo.id, commit, path])
    let file = files.get(key)
    if (!file) files.set(key, (file = slot(() => readNow(repo, commit, path))))
    return file
  }
  const readNow = async (repo: CodeRepository, commit: string, path: string): Promise<Read> => {
    if (opts.byAgent && env.hidden) {
      const { hidden } = env
      const rules = await ask(repo, (host, ref) => hidden(host, ref, repo))
      if (rules === 'silent') return 'silent'
      if (rules.value(path)) return { problem: 'file_hidden' }
    }
    const got: { value: GitFileAt | null } | 'silent' = await ask(repo, (host, ref) => host.readFileAt(ref, commit, path, CODE_FILE_MAX_BYTES))
    if (got === 'silent') return 'silent'
    if (!got.value) {
      const there = await ask(repo, (host, ref) => host.getCommit(ref, commit))
      return { problem: there !== 'silent' && there.value === null ? 'commit_not_found' : 'file_not_found' }
    }
    if (!got.value.bytes) return { problem: 'file_too_large' }
    const text = codeFileText(path, got.value.bytes, repo.codePage)
    return text === null ? { problem: 'no_text' } : { lines: codeFileLines(path, text), written: codeLinesOf(text) }
  }

  const one = async (n: NamedCode): Promise<CheckedCode> => {
    const repo = repositories.get(n.repositoryId)
    if (!repo) return refused('repository_not_connected')
    const extract = withoutLineNumbers(n.extract)
    const path = pathInRepository(n.path, repo.fullName)
    if (path === '') return refused('file_not_found')
    const code = { repositoryId: n.repositoryId, commit: n.commit, path, value: n.value ?? null }
    const short = codeSigns(extract).length < CODE_EVIDENCE_MIN_SIGNS
    if (codeSigns(extract) === '') return refused('extract_too_short')
    const file = await read(repo, n.commit, path)
    if (file === 'silent') return short ? refused('extract_too_short') : { is: 'unread', code: { ...code, lineFrom: Math.max(1, n.line), code: extract, unread: true } }
    if ('problem' in file) return refused(file.problem)
    const at = extractIn(file.lines, extract, n.line) ?? extractIn(file.written, extract, n.line)
    if (!at) return refused('extract_not_found')
    // a sign that stands everywhere proves nothing
    if (short) return refused('extract_too_short')
    return { is: 'there', code: { ...code, lineFrom: at.from, code: codeText(file.lines, at), file: file.lines } }
  }
  return Promise.all(named.map(one))
}
