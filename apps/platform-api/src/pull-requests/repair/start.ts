/**
 * An agent repairs what a comment of a pull request says, or a check that failed (PRQ-5). As the repair of a finding (review/fix.ts), it is a thread from outside
 * like any other: with the rights of the person who asked, in a workspace of theirs, under the limits of the organisation, behind `cloud.start_outside`. It starts
 * from the branch of the pull request and offers its repair as a pull request into that branch. It never writes to the branch itself, and only people merge.
 *
 * Whatever others wrote comes along as text that asks for nothing; only the words of the person who asks are the task. One thread at a time repairs one thing.
 */
import type { OrgTx } from '@nexgile/db'
import type { PullRequestRepair } from '@nexgile/platform-client'
import { requestName, requestNumber } from '@nexgile/shared/threads/pull-requests'
import { startThread, type DoorCaller } from '../../cowork/threads/service.ts'
import { hasEnded } from '../../cowork/threads/store.ts'
import { ApiError } from '../../http/errors.ts'
import { fixesOf, fixOnCard, reasonOf } from '../../review/fix.ts'
import { fenced } from '../../review/texts.ts'
import type { Shown } from '../read.ts'
import type { PeopleReviewsEnv } from '../review/env.ts'
import { noteRepair, repairsOf } from '../review/store.ts'
import type { RepositoryRow } from '../store.ts'
import { aboutOf, type RepairWhat } from './about.ts'

const PR_TEXT_MAX = 20_000
const SAID_MAX = 40_000
const LINES_MAX = 20_000

const no = (reason: string, sentence: string) => new ApiError('conflict', sentence, { details: { reason } })

export interface RepairOf {
  orgId: string
  repository: RepositoryRow
  shown: Shown
  about: RepairWhat
  /** The lines where the comment stands; null: at none, or they cannot be had. */
  lines: readonly string[] | null
  /** What the person adds. */
  note: string | null
}

export async function startRepair(env: PeopleReviewsEnv, { orgId, repository, shown, about, lines, note }: RepairOf, asker: { userId: string; request: DoorCaller['request'] }): Promise<PullRequestRepair> {
  const { request, row } = shown
  const key = aboutOf(about)
  const threadNow = () => env.db.withOrg(orgId, async (tx) => {
    const id = (await repairsOf(tx, row.id)).get(key)
    return id ? ((await fixesOf(tx, [id])).get(id) ?? null) : null
  }, { userId: asker.userId, name: 'pull_requests.repair_look' })

  const before = await threadNow()
  if (before && !hasEnded(before)) return fixOnCard(before, env.publicUrl, env.now())
  if (request.state !== 'open' && request.state !== 'draft') throw no('closed', 'The pull request is closed.')
  const branch = await env.branchOf(orgId, repository, request.number)
  if (branch === null) throw no('closed', 'The pull request is closed.')
  if (branch.isInFork) throw no('fork', 'The branch of this pull request is in a fork, and Nexgile changes nothing there.')

  const name = requestName(request.url, request.number)
  try {
    await startThread(
      { orgId, userId: asker.userId, door: 'comment', fromName: `${repository.fullName}${requestNumber(request.url, request.number)}`, fromUrl: request.url, ...(asker.request ? { request: asker.request } : {}) },
      {
        // who asks at the same moment names the same thread before, and gets one new thread
        key: `pull-request-repair:${row.id}:${key}:${before?.id ?? 'first'}`,
        title: `Repair: ${about.kind === 'check' ? about.check : (about.kind === 'draft' ? about.body : about.said[0]!.body)}`.replace(/\s+/g, ' ').slice(0, 120),
        task: taskOf(name, about, lines, note),
        context: [...contextOf(about, lines), { title: `${name[0]!.toUpperCase()}${name.slice(1)}`, text: `${request.title}\n\n${request.body}`.slice(0, PR_TEXT_MAX) }],
        repository: repository.id,
        baseBranch: request.headRef,
        openPullRequest: true,
      },
      async (tx: OrgTx, started) => {
        await noteRepair(tx, row.id, key, started.id, asker.userId, new Date(env.now()))
        await env.audit.record({
          action: 'review.repair_requested', orgId, actor: { type: 'user', id: asker.userId }, target: { type: 'repository', id: repository.id }, outcome: 'success',
          details: { pr_number: request.number, about: about.kind, thread_id: started.id }, ip: asker.request?.ip ?? null, userAgent: asker.request?.userAgent ?? null, requestId: asker.request?.requestId ?? null,
        }, tx)
      },
    )
  } catch (err) {
    // somebody else asked at the same moment: theirs works on it
    if (!(err instanceof ApiError) || reasonOf(err) !== 'key_in_use') throw err
  }
  const thread = await threadNow()
  if (!thread) throw new ApiError('not_found')
  return fixOnCard(thread, env.publicUrl, env.now())
}

const placeText = (place: { path: string; side: 'old' | 'new'; from: number; to: number }): string =>
  `File: ${place.path}\nLine: ${place.from === place.to ? '' : `${place.from} to `}${place.to}${place.side === 'old' ? ' of the file before the change' : ''}`

/** Nothing that somebody else may have written stands here, not even the name of a file or of a check: that is all in the text that comes along. */
function taskOf(request: string, about: RepairWhat, lines: readonly string[] | null, note: string | null): string {
  const kind = request.replace(/ \S+$/, '')
  const what = about.kind === 'check' ? `Repair the check that failed for ${request}. Its name came along below.`
    : about.kind === 'draft' ? `Repair in ${request} what the comment at the end of this message says.${about.place ? ' The file and the lines that it is about came along below.' : ''}`
      : `Repair in ${request} what a conversation asks for. It came along below${about.path === null ? '' : ', with its file'}${lines ? ' and its lines' : ''}.`
  return [
    `${what} You start from the branch of that ${kind}.`,
    '',
    ...(about.kind === 'check'
      ? ['1. Find out what the check runs, from the files of the repository, and run it here. When it passes here, say so in your report, with what you ran, and change nothing.', '2. Repair the cause with the smallest change that does. Do not skip, weaken or delete a test to make it pass.', '3. Run it once more.']
      : ['1. Look into the code first, and check whether it holds.', '2. If it holds, repair it with the smallest change that does, and add a test that fails without the repair, where the repository has tests.', '3. If it does not hold, or a newer commit repaired it already, change nothing, and say so in your report.']),
    '',
    `Change nothing else. Your ${kind} goes into the branch that you started from, so that the people of that ${kind} can take the repair over.`,
    ...(about.kind === 'draft' ? ['', 'The comment, in the words of the person who asks:', about.body.trim()] : []),
    ...(note?.trim() ? ['', about.kind === 'draft' ? 'They add:' : 'The person who asked for it says:', note.trim()] : []),
  ].join('\n')
}

function contextOf(about: RepairWhat, lines: readonly string[] | null): Array<{ title: string; text: string }> {
  if (about.kind === 'check') return [{ title: 'The check that failed', text: `${about.check}${about.url ? `\n${about.url}` : ''}` }]
  const code = lines ? `\n\nThe lines:\n${fenced(lines.join('\n').slice(0, LINES_MAX))}` : ''
  if (about.kind === 'draft') return about.place ? [{ title: 'Where the comment stands', text: `${placeText(about.place)}${code}` }] : []
  const where = about.place ? `${placeText(about.place)}${code}\n\n` : about.path === null ? '' : `File: ${about.path}\n\n`
  // the first one says what it is about, the newest how it stands
  const said = about.said.map((s) => `${s.name}:\n${s.body}`)
  let text = said[0]!.slice(0, SAID_MAX / 2)
  const rest: string[] = []
  for (const one of said.slice(1).reverse()) {
    if (text.length + rest.join('\n\n').length + one.length > SAID_MAX) break
    rest.unshift(one)
  }
  text = [text, ...rest].join('\n\n')
  return [{ title: 'What people wrote in the conversation', text: `${where}${text}` }]
}
