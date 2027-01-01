/**
 * A line for the rules of a team (PRQ-2): people closed findings of one kind again and again as no problem, and a person takes the line that says so into
 * `REVIEW.md`. It goes there as a pull request, which a person merges; lines that are taken while that one is open join it. Nothing is ever written over: the
 * commit stands on the newest one of the branch, and the file keeps every other line as it is.
 */
import type { OrgTx } from '@nexgile/db'
import { ApiError } from '../http/errors.ts'
import { GitHostBranchMovedError, type GitHostClient, type RepoRef } from '../specs/repo-sync/git-host.ts'
import type { ReviewEnv } from './env.ts'
import { HostTrouble } from './host.ts'
import { filesOf, refOf, troubleOf } from './rules-source.ts'
import { RULES_FILE, RULES_LIMITS } from './rules.ts'
import type { ReviewRepositoryRow } from './store.ts'

export const RULES_BRANCH = 'nexgile/review-rules'
const BRANCHES_MAX = 20
const HEADING = '## Not a problem here'
/** The database hears nothing while the code host is asked. */
const SILENCE_MS = 5 * 60_000

/** What is proposed for a kind. */
export const proposedLine = (kind: string): string => `No finding for “${kind}”.`

const refuse = (reason: string, message: string, details: Record<string, unknown> = {}) => new ApiError('conflict', message, { details: { reason, ...details } })
const sameLine = (a: string, b: string): boolean => plain(a) === plain(b)
const plain = (line: string): string => line.trim().replace(/^[-*+]\s+/, '').replace(/\s+/g, ' ').toLowerCase()

/** The file with the line under our heading, which is made when it is not there; the same text when the line stands in it already. Pure. */
export function withLine(text: string | null, said: string): string {
  const line = said.trim().replace(/^(?:[-*+]\s+)+/, '')
  if (text === null || text.trim() === '') return `# Rules for reviews\n\n${HEADING}\n\n- ${line}\n`
  const end = text.includes('\r\n') ? '\r\n' : '\n'
  const lines = text.split(/\r\n|\n/)
  if (lines.some((l) => sameLine(l, line))) return text
  const at = lines.findIndex((l) => l.trim().toLowerCase() === HEADING.toLowerCase())
  if (at < 0) {
    while (lines.at(-1)?.trim() === '') lines.pop()
    return [...lines, '', HEADING, '', `- ${line}`, ''].join(end)
  }
  const next = lines.findIndex((l, i) => i > at && /^#{1,2}\s/.test(l))
  let last = (next < 0 ? lines.length : next) - 1
  while (last > at && lines[last]!.trim() === '') last--
  const isList = last > at && /^\s*[-*+]\s/.test(lines[last]!)
  const sign = isList ? /^\s*([-*+])\s/.exec(lines[last]!)![1]! : '-'
  return [...lines.slice(0, last + 1), ...(last === at || !isList ? [''] : []), `${sign} ${line}`, ...(last + 1 >= lines.length ? [''] : lines.slice(last + 1))].join(end)
}

async function rulesText(host: GitHostClient, ref: RepoRef, commit: string): Promise<string | null> {
  const file = await host.readFileAt(ref, commit, RULES_FILE, RULES_LIMITS.fileBytes)
  if (!file) {
    // a link or a folder with this name is not written over
    const other = await host.pathAt?.(ref, commit, RULES_FILE)
    if (other) throw refuse('no_file', `${RULES_FILE} in the repository is a link or a folder, and no file.`)
    return null
  }
  if (file.bytes === null) throw refuse('too_large', `${RULES_FILE} in the repository is too large to be changed here.`)
  try {
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(file.bytes)
    if (text.includes('\0')) throw new Error('not text')
    return text
  } catch {
    throw refuse('not_text', `${RULES_FILE} in the repository is not a text file.`)
  }
}

export interface AddedLine {
  line: string
  pullRequest: { number: number; url: string } | null
}

/** Puts the line into a pull request. `pullRequest` null: it stands in the file already. The caller holds the lock of the repository's rules. */
async function bring(host: GitHostClient, ref: RepoRef, base: string, line: string): Promise<AddedLine> {
  await host.assertCanWrite?.(ref)
  const head = await host.getBranchHead(ref, base)
  if (!head) {
    await host.assertReadable?.(ref)
    throw refuse('no_branch', 'The repository has no commit on its default branch yet.')
  }
  if (sameText(await rulesText(host, ref, head.commitSha), line)) return { line, pullRequest: null }
  for (let n = 1; n <= BRANCHES_MAX; n++) {
    const branch = n === 1 ? RULES_BRANCH : `${RULES_BRANCH}-${n}`
    const there = await host.getBranchHead(ref, branch)
    const open = there && (await host.findOpenPullRequest(ref, branch, base))
    // one whose pull request is merged or closed: its commits are history
    if (there && !open && there.commitSha !== head.commitSha && !(await isOurs(host, ref, there.commitSha, line))) continue
    const parent = there ?? head
    const before = await rulesText(host, ref, parent.commitSha)
    const text = withLine(before, line)
    if (text !== before) {
      const { commitSha } = await host.createCommit(ref, { parentSha: parent.commitSha, baseTreeSha: parent.treeSha, files: [{ path: RULES_FILE, content: text }], message: `${RULES_FILE}: ${line}`.slice(0, 200), branch })
      if (there) {
        if ((await host.updateBranch(ref, branch, commitSha)) === 'not_fast_forward') throw new GitHostBranchMovedError(branch)
      } else if ((await host.getBranchHead(ref, branch))?.commitSha !== commitSha) await host.createBranch(ref, branch, commitSha)
    }
    const pullRequest = open ?? (await host.openPullRequest(ref, {
      head: branch, base, title: `Rules for reviews: what is no problem here`,
      body: [`People closed findings of the automatic review as no problem, again and again. This adds to \`${RULES_FILE}\` what they said, so that the file and the reviews say the same.`, `Somebody asked for this in Nexgile, under Settings, Git, Automatic review. A person reads and merges it.`].join('\n\n'),
    }))
    return { line, pullRequest: { number: pullRequest.number, url: pullRequest.url } }
  }
  throw refuse('branch_taken', `There are ${BRANCHES_MAX} branches with the name ${RULES_BRANCH}. Delete the old ones first.`)
}

const sameText = (text: string | null, line: string): boolean => text !== null && withLine(text, line) === text
/** A branch without a pull request that has the line: ours, and the service stopped before the pull request was opened. */
const isOurs = async (host: GitHostClient, ref: RepoRef, commit: string, line: string): Promise<boolean> => sameText(await rulesText(host, ref, commit), line)

/** Takes a proposed line into the rules. 409 when somebody did already, or when nothing is proposed. */
export async function addLine(env: ReviewEnv, orgId: string, repository: ReviewRepositoryRow, defaultBranch: string | null, asked: { kind: string; line: string; userId: string }, done: (tx: OrgTx, added: AddedLine) => Promise<void>): Promise<void> {
  const host = filesOf(env, orgId, repository, 'write')
  if (!host || !defaultBranch) throw refuse('no_branch', 'The repository has no branch that can be read.')
  await env.db.withOrg(
    orgId,
    async (tx) => {
      // one at a time for a repository: two of them would make two branches
      await tx.named('review.line_lock')`select pg_advisory_xact_lock(hashtextextended(${`review.line:${repository.id}`}, 0))`
      const [row] = await tx.named('review.kind')<{ state: string; prNumber: number | null; prUrl: string | null }>`
        select state, pr_number as "prNumber", pr_url as "prUrl" from review_kinds where org_id = ${tx.orgId} and repository_id = ${repository.id} and kind = ${asked.kind}`
      if (!row || row.state === 'again') throw new ApiError('not_found')
      if (row.state === 'asked') throw refuse('asked', 'Somebody took this line into the file already.', row.prUrl ? { url: row.prUrl, number: row.prNumber } : {})
      let added: AddedLine
      try {
        added = await bring(host, refOf(orgId, repository), defaultBranch, asked.line)
      } catch (err) {
        if (err instanceof GitHostBranchMovedError) throw refuse('branch_moved', `Somebody pushed to the branch ${err.branch} at this moment. Try again.`)
        const trouble = err instanceof ApiError ? err : troubleOf(err, 'rules.write')
        if (!(trouble instanceof HostTrouble)) throw trouble
        env.logger.warn('A line for the rules of a team was not written', { event: 'review.line_not_written', org_id: orgId, repository_id: repository.id, op: trouble.op, status: trouble.status, trouble: trouble.kind })
        throw trouble.kind === 'lost' ? refuse('access_lost', 'The code host refused. Nexgile may not write to this repository, or its access is gone.') : refuse('unavailable', 'The code host gives no answer now. Try again in a minute.')
      }
      const at = new Date(env.now())
      await tx.named('review.line_added')`
        update review_kinds set state = 'asked', line = ${added.line}, pr_number = ${added.pullRequest?.number ?? null}, pr_url = ${added.pullRequest?.url ?? null}, decided_by = ${asked.userId}, decided_at = ${at}
        where org_id = ${tx.orgId} and repository_id = ${repository.id} and kind = ${asked.kind}`
      await done(tx, added)
    },
    { userId: asked.userId, name: 'review.line_add', silentMs: SILENCE_MS },
  )
}
