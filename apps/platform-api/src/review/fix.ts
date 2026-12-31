/**
 * An agent repairs a finding of the automatic review (PRQ-1): the button "Let an agent fix it" in Cowork (handlers.ts), and `/nexgile fix` under a finding
 * on the code host (fix-command.ts).
 *
 * It is a thread from outside like any other (DOR-1, cowork/threads): with the rights of the person who asked, in a workspace of theirs, under the limits
 * of the organisation, behind `cloud.start_outside`. It starts from the branch of the reviewed pull request and offers its repair as a pull request into
 * that branch. It never writes to the branch itself, and nobody but a person merges.
 *
 * What was found, and the title and text of the pull request, come along as text that asks for nothing: strangers may have written them.
 * One thread at a time repairs a finding. Who asks while one works gets that one; once it ended, somebody may ask again.
 */
import type { OrgTx } from '@nexgile/db'
import type { CoworkThread, CoworkThreadPullRequest, CoworkThreadState } from '@nexgile/platform-client'
import { requestName, requestNumber } from '@nexgile/shared/threads/pull-requests'
import { onThreadChange, startThread, type DoorCaller } from '../cowork/threads/service.ts'
import { hasEnded, linkOf } from '../cowork/threads/store.ts'
import { ApiError } from '../http/errors.ts'
import type { ReviewEnv } from './env.ts'
import { HostTrouble, type PullRequestData } from './host.ts'
import { hostOf, pullRequestUrl } from './hosts.ts'
import { productOf, wordsOfHost } from './hosts/words.ts'
import { enqueueFixShow, readFinding, type FindingRow, type ReviewRepositoryRow } from './store.ts'
import { fenced, SEVERITY_WORDS } from './texts.ts'

/** What the person who asks adds in their own words. */
export const FIX_NOTE_MAX = 4_000
const PR_TEXT_MAX = 20_000

const no = (reason: string, sentence: string) => new ApiError('conflict', sentence, { details: { reason } })

export interface FixAsker {
  userId: string
  request?: DoorCaller['request']
  /** Their own words beside the command. */
  note?: string
}

/** Starts the thread, or finds the one that works on it already. What is refused is an `ApiError` whose sentence a person can read. */
export async function startFix(env: ReviewEnv, orgId: string, repository: ReviewRepositoryRow, findingId: string, asker: FixAsker): Promise<FindingRow> {
  const read = () =>
    env.db.withOrg(
      orgId,
      async (tx) => {
        const finding = await readFinding(tx, findingId)
        if (!finding) throw new ApiError('not_found')
        return { finding, thread: finding.fixThreadId ? ((await fixesOf(tx, [finding.fixThreadId])).get(finding.fixThreadId) ?? null) : null }
      },
      { userId: asker.userId, name: 'review.fix_look' },
    )
  const { finding, thread } = await read()
  if (finding.status === 'solved') throw no('solved', 'A commit solved this finding already.')
  if (finding.status === 'closed') throw no('closed', 'Somebody closed this finding because it is no problem. Open it again first.')
  if (thread && !hasEnded(thread)) return finding
  const pr = await pullRequestOf(env, orgId, repository, finding.prNumber)
  // in the words of the host, which on GitLab is a merge request
  const page = pullRequestUrl(repository, finding.prNumber) ?? ''
  const name = requestName(page, finding.prNumber)
  const url = pullRequestUrl(repository, finding.prNumber, finding.commentId !== null && finding.written !== 'summary' ? { finding: finding.commentId } : null)
  try {
    await startThread(
      { orgId, userId: asker.userId, door: 'comment', fromName: `${repository.fullName}${requestNumber(page, finding.prNumber)}`, ...(url ? { fromUrl: url } : {}), ...(asker.request ? { request: asker.request } : {}) },
      {
        // who asks at the same moment names the same thread before, and gets one new thread
        key: `review-finding:${finding.id}:${finding.fixThreadId ?? 'first'}`,
        title: `Fix: ${finding.title}`,
        task: taskOf(name, asker.note),
        context: [{ title: 'What the automatic review found', text: findingText(finding) }, { title: `${name[0]!.toUpperCase()}${name.slice(1)}`, text: `${pr.title}\n\n${pr.body}`.slice(0, PR_TEXT_MAX) }],
        repository: repository.id,
        baseBranch: pr.headRef,
        openPullRequest: true,
      },
      async (tx, started) => {
        await tx.named('review.fix_thread')`update pull_request_review_findings set fix_thread_id = ${started.id}, fix_asked_in = null, fix_reply_id = null where org_id = ${tx.orgId} and id = ${finding.id}`
      },
    )
  } catch (err) {
    // somebody else asked at the same moment: theirs works on it
    if (!(err instanceof ApiError) || reasonOf(err) !== 'key_in_use') throw err
  }
  return (await read()).finding
}

export const reasonOf = (err: ApiError): string | null => {
  const details = err.details as { reason?: unknown } | null | undefined
  return typeof details?.reason === 'string' ? details.reason : null
}

/** The pull request as it is now, when a repair can go into its branch. */
async function pullRequestOf(env: ReviewEnv, orgId: string, repository: ReviewRepositoryRow, prNumber: number): Promise<PullRequestData> {
  const host = repository.isRemoved ? null : hostOf(env, orgId, repository)
  const { request } = wordsOfHost(productOf(repository))
  if (!host) throw no('access_lost', 'Nexgile cannot open this repository any more.')
  let pr: PullRequestData | null
  try {
    pr = await host.readPullRequest(prNumber)
  } catch (err) {
    if (!(err instanceof HostTrouble)) throw err
    if (err.kind === 'lost') throw no('access_lost', 'Nexgile cannot open this repository any more.')
    throw new ApiError('unavailable', 'The code host does not answer now. Try it again in a minute.')
  }
  if (!pr || pr.state !== 'open') throw no('pull_request_closed', `This ${request} is closed.`)
  if (pr.fork) throw no('fork', `The branch of this ${request} is in a fork, and Nexgile changes nothing there.`)
  return pr
}

/** Nothing that a stranger may have written stands here, not even the name of a file: that is all in the text that comes along. */
function taskOf(request: string, note: string | undefined): string {
  const kind = request.replace(/ \S+$/, '')
  return [
    `Repair what the automatic review found in ${request}. You start from the branch of that ${kind}. The finding came along below, with its file and line.`,
    '',
    '1. Look into the code first, and check whether the finding holds.',
    '2. If it holds, repair it with the smallest change that does, and add a test that fails without the repair, where the repository has tests. The proposed change is only a proposal: take it when it is right.',
    '3. If it does not hold, or a newer commit repaired it already, change nothing, and say so in your report.',
    '',
    `Change nothing else. Your ${kind} goes into the branch that you started from, so that the people of that ${kind} can take the repair over.`,
    ...(note?.trim() ? ['', 'The person who asked for it says:', note.trim().slice(0, FIX_NOTE_MAX)] : []),
  ].join('\n')
}

function findingText(f: FindingRow): string {
  return [
    `File: ${f.path}`,
    `Line: ${f.startLine !== null ? `${f.startLine} to ` : ''}${f.line ?? f.saidLine}${f.side === 'old' ? ' of the file before the change' : ''}`,
    `${SEVERITY_WORDS[f.severity]}: ${f.title}`,
    f.reason,
    ...(f.failure ? [`How it goes wrong: ${f.failure}`] : []),
    ...(f.code ? [`The lines:\n${fenced(f.code)}`] : []),
    ...(f.suggestion !== null ? [`Proposed instead:\n${fenced(f.suggestion)}`] : []),
  ].join('\n\n')
}

// ── how the threads stand ───────────────────────────────────────────────────

export interface FixThread {
  id: string
  state: CoworkThreadState
  pullRequest: CoworkThreadPullRequest | null
  error: CoworkThread['error']
  orgSlug: string
  workspaceId: string
  runnerProjectSlug: string | null
  runnerThreadId: string | null
  endedAt: Date | null
}

export async function fixesOf(tx: OrgTx, threadIds: readonly string[]): Promise<Map<string, FixThread>> {
  if (threadIds.length === 0) return new Map()
  const rows = await tx.named('review.fixes')<Omit<FixThread, 'error'> & { errorCode: NonNullable<CoworkThread['error']>['code'] | null; errorMessage: string | null }>`
    select t.id, t.state, t.workspace_id as "workspaceId", o.slug as "orgSlug", t.runner_project_slug as "runnerProjectSlug", t.runner_thread_id as "runnerThreadId", t.ended_at as "endedAt", t.error_code as "errorCode", t.error_message as "errorMessage",
      case when t.pr_url is null then null else json_build_object('url', t.pr_url, 'number', t.pr_number, 'state', coalesce(t.pr_state, 'open'), 'checks', coalesce(t.pr_checks, 'none')) end as "pullRequest"
    from cowork_threads t join organizations o on o.id = t.org_id where t.org_id = ${tx.orgId} and t.id = any(${[...new Set(threadIds)]}::uuid[])`
  return new Map(rows.map(({ errorCode, errorMessage, ...t }) => [t.id, { ...t, error: errorCode && hasEnded(t) ? { code: errorCode, message: errorMessage ?? '' } : null }]))
}

export const fixJson = (t: FixThread, publicUrl: string) => ({ threadId: t.id, state: t.state, link: linkOf(t, publicUrl), pullRequest: t.pullRequest })

/** The report of a thread is there before its pull request is found: for so long the card waits for it, before it says that nothing was changed. */
const PULL_REQUEST_FOLLOWS_MS = 60_000

/** For the card, which asks again while an agent works. */
export function fixOnCard(t: FixThread, publicUrl: string, now = Date.now()): ReturnType<typeof fixJson> {
  const isWaitedFor = t.state === 'finished' && !t.pullRequest && t.endedAt !== null && now - t.endedAt.getTime() < PULL_REQUEST_FOLLOWS_MS
  return { ...fixJson(t, publicUrl), ...(isWaitedFor ? { state: 'working' as const } : {}) }
}

/** Once in each process that changes threads: our answer on the host follows the thread. */
export function watchFixes(): () => void {
  return onThreadChange('review.fixes', async (tx, { before, after }) => {
    if (!before || after.door !== 'comment') return
    if (before.state === after.state && before.runnerThreadId === after.runnerThreadId && before.pullRequest?.url === after.pullRequest?.url) return
    const rows = await tx.named('review.fix_answered')<{ id: string }>`select id from pull_request_review_findings where org_id = ${tx.orgId} and fix_thread_id = ${after.id} and fix_reply_id is not null`
    for (const { id } of rows) await enqueueFixShow(tx, id, `${after.id}:${after.version}`)
  })
}
