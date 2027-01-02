/**
 * DOR-9: one command in a comment of a pull request (docs/cloud/pull-request-commands.md).
 *
 * - `cowork.comment_command`: the event of the host only says that there is one (webhooks.ts). The comment, its writer and what they may do are asked of the
 *   host here, so an event that somebody made up starts nothing. Whoever may not push gets no work: on a public repository also no answer, since anybody may
 *   write there. Whoever may gets a mark on the comment, and one answer.
 * - `cowork.comment_command_show`: that answer says how the thread stands now. It reads the row when it runs, so one that comes late or twice changes nothing.
 * - `cowork.comment_command_over`: the host told that the pull request is closed. What works there ends when it says so itself.
 *
 * A thread and a review cost money and have the rights of a person: of the one who wrote the comment, when their account is linked in Nexgile, else of the
 * person whom an administrator named for the repository. Both have the limits that they have everywhere (`startThread`). Nothing here approves or merges.
 *
 * Payloads are ids; logs never hold a text or a login.
 */
import type { Db, OrgTx } from '@nexgile/db'
import type { CommitIdentity } from '@nexgile/platform-client'
import { requestNumber, THREAD_PR_SIGNATURE } from '@nexgile/shared/threads/pull-requests'
import type { AuditEventInput, AuditSink } from '../../audit/sink.ts'
import { memberNow } from '../../authz/own-roles.ts'
import { memberAllows } from '../../authz/policy.ts'
import { isDriftCommand } from '../../drift/command.ts'
import { enqueuePullRequestJob as enqueueDrift } from '../../drift/pull-request-job.ts'
import { ApiError } from '../../http/errors.ts'
import type { JobContext, JobRegistry } from '../../jobs/registry.ts'
import { RetryJobAt } from '../../jobs/registry.ts'
import { GIT_ACCOUNTS_PATH } from '../../modules/git/github/identity-link.ts'
import { personOfGitHubAccount, type AccountPerson } from '../../modules/git/github/person-of-account.ts'
import { personOfServerAccount } from '../../modules/git/person/of-account.ts'
import { requireBudget } from '../../modules/usage/budget-gate.ts'
import type { Logger } from '../../observability/logger.ts'
import { HostAway, HostRefused, type HostConversation, type HostTalk } from '../../pull-requests/talk/host.ts'
import type { TalkPlace } from '../../pull-requests/talk/index.ts'
import type { ChangedFile } from '../../review/diff.ts'
import type { ReviewEnv } from '../../review/env.ts'
import { fixCommandOf } from '../../review/fix-command.ts'
import { HostTrouble, type HostComment, type HostWriter, type PullRequestData } from '../../review/host.ts'
import { hostOf, pullRequestUrl } from '../../review/hosts.ts'
import { azureThreadOf } from '../../review/hosts/azure-devops.ts'
import { enqueuePullRequestJob as enqueueReview } from '../../review/pull-request-job.ts'
import { MAY_NOT_START } from '../../review/texts.ts'
import { whyRefused, type WhyRefused } from '../threads/refused.ts'
import { refusedAtDoor, startThread, stopAtDoor } from '../threads/service.ts'
import { hasEnded, linkOf, readThreadRow } from '../threads/store.ts'
import { commandHostOf, type CommandHost, type CommentAt } from './host.ts'
import { commandIn, isAsItWas, type Command } from './read.ts'
import { holdsBack, mayWrite, type RightsEnv } from './rights.ts'
import {
  COMMAND_JOB, COMMAND_MAX_ATTEMPTS, commandOf, commandRepository, enqueueShow, isFinding, isId, noteAnswer, noteThread, OVER_JOB, OVER_MAX_ATTEMPTS, payloadOf, readCommand, SHOW_JOB, SHOW_MAX_ATTEMPTS, threadsAtWork,
  type CommandPayload, type CommandRepository, type CommandRow, type OverPayload,
} from './store.ts'
import { contextOf, taskOf, titleOf } from './task.ts'
import { CHANGED, commandMark, HELD_BACK_WORDS, helpAnswer, noTask, oneLine, OUR_MARKS, threadAnswer, type Link, type Possible } from './texts.ts'

/** A host may still answer with what was before when its message is here already. */
const LAG_MS = 10_000

export interface CommandsEnv {
  db: Db
  logger: Logger
  audit: AuditSink
  now(): number
  /** Its own switch, and that of all threads from outside. */
  enabled(orgId: string): boolean
  /** Whether the documents in Specs are compared with pull requests here. */
  driftEnabled(orgId: string): boolean
  review: ReviewEnv
  rights: RightsEnv
  /** Whose name commits carry here, which decides what an account at a Git server is linked for. */
  commitsAs(orgId: string): Promise<CommitIdentity>
  talk(orgId: string, place: TalkPlace): HostTalk
  publicUrl: string
}

export type CommandOutcome =
  | 'disabled' | 'not_connected' | 'gone' | 'no_command' | 'not_a_person' | 'ours' | 'own_account_unknown' | 'finding'
  | 'not_writer' | 'writer_unknown' | 'access_lost' | 'done_before' | 'refused' | 'answered' | 'started' | 'stopped' | 'review_asked' | 'drift_asked'

/** Said to the person in one line; nothing starts. */
class Refused extends Error {
  override readonly name = 'Refused'
  /** `why`: somebody may not do this, and it was not `startThread` that said so; the organisation's record names them. */
  constructor(message: string, readonly link?: Link, readonly why?: WhyRefused) {
    super(message)
  }
}

export async function handleCommand(env: CommandsEnv, ctx: Pick<JobContext, 'attempt' | 'jobId'>, orgId: string, input: CommandPayload): Promise<CommandOutcome> {
  let outcome: CommandOutcome
  try {
    outcome = await decide(env, ctx, orgId, input)
  } catch (err) {
    if (!(err instanceof HostTrouble)) throw err
    if (err.kind === 'wait') throw new RetryJobAt(new Date(err.until ?? env.now() + 60_000), 'the code host asks for patience')
    if (err.kind !== 'lost') throw err
    outcome = 'access_lost'
  }
  env.logger.info('A command in a comment of a pull request was read', { event: 'comment_commands.read', org_id: orgId, repository_id: input.repositoryId, pr_number: input.prNumber, outcome, attempt: ctx.attempt })
  return outcome
}

/** Everything that one command needs. */
interface Asked {
  orgId: string
  repository: CommandRepository
  host: CommandHost
  at: CommentAt
  comment: HostComment
  row: CommandRow
  /** The writer, when the organisation knows them. */
  person: AccountPerson | null
}

async function decide(env: CommandsEnv, ctx: Pick<JobContext, 'jobId'>, orgId: string, input: CommandPayload): Promise<CommandOutcome> {
  if (!env.enabled(orgId)) return 'disabled'
  const at: CommentAt = { number: input.prNumber, place: input.place, commentId: input.commentId }
  const repository = await env.db.withOrg(orgId, (tx) => commandRepository(tx, input.repositoryId, env.review.github.webUrl.replace(/\/+$/, '')), { name: 'comment_commands.repository' })
  const host = repository ? commandHostOf(env.review, orgId, repository) : null
  if (!repository || !host) return 'not_connected'
  if (!repository.isOn) return 'disabled'

  const comment = await host.read(at)
  if (!comment) return 'gone'
  const command = commandIn(comment.body)
  if (!command) return 'no_command'
  if (comment.isOurs === true || OUR_MARKS.test(comment.body) || comment.body.includes(THREAD_PR_SIGNATURE)) return 'ours'
  const { writer } = comment
  if (!writer) return 'not_a_person'
  if (comment.isOurs === null) return 'own_account_unknown'
  const { conversation } = comment
  if (conversation !== null && fixCommandOf(comment.body) && repository.isReviewed && env.review.enabled(orgId)) {
    // the automatic review answers this one itself
    if (await env.db.withOrg(orgId, (tx) => isFinding(tx, repository.id, at.number, conversation), { name: 'comment_commands.finding' })) return 'finding'
  }

  const person = await personAt(env, orgId, repository, writer)
  const may = await mayWrite(env.rights, orgId, repository, host, writer, person)
  if (may !== 'yes') return refuseWriter(env, orgId, { repository, host, at, comment, person }, may, command)
  await host.seen(at)

  const row = await env.db.withOrg(orgId, (tx) => commandOf(tx, { repositoryId: repository.id, prNumber: at.number, place: at.place, commentId: at.commentId, conversation, command: command.kind }, new Date(env.now())), { name: 'comment_commands.take' })
  // told once more, or taken up again after a copy of the service was stopped: the thread, or the answer, is there
  if (row.threadId !== null || row.shown !== null) return 'done_before'
  const asked: Asked = { orgId, repository, host, at, comment, row, person }
  try {
    if (!isAsItWas(input.said, comment.body)) throw new Refused(CHANGED)
    return await run(env, ctx, asked, command)
  } catch (err) {
    if (!(err instanceof Refused)) throw err
    const { why } = err
    if (why) await noteRefused(env, orgId, asked, command, why)
    await answerOnce(env, asked, oneLine(at, err.message, host.words, err.link))
    return 'refused'
  }
}

/** The person of the organisation whose account of the host this is. */
const personAt = (env: CommandsEnv, orgId: string, repository: CommandRepository, { accountId }: HostWriter): Promise<AccountPerson | null> =>
  repository.provider === 'github' ? personOfGitHubAccount(env.db, orgId, Number(accountId), env.review.github.webUrl) : personOfServerAccount(env.db, orgId, repository.installationId, accountId)

const accountsPage = (env: Pick<CommandsEnv, 'publicUrl'>): Link => ({ text: 'Your Git accounts', url: `${env.publicUrl.replace(/\/+$/, '')}${GIT_ACCOUNTS_PATH}` })

/** How somebody gets their account known; `withAccess`: and lets Nexgile ask with it. At GitHub everybody links one; elsewhere only for commits in their name. */
async function howToLink(env: CommandsEnv, orgId: string, a: Pick<Asked, 'repository' | 'host'>, withAccess: boolean): Promise<[string, Link?]> {
  const { name } = a.host.words
  const identity = a.repository.provider === 'github' && !withAccess ? 'person' : await env.commitsAs(orgId)
  if (identity === 'person' || (identity === 'bot_with_person' && !withAccess)) return [`Link your ${name} account, and write the command once more`, accountsPage(env)]
  return [`An owner or admin has to choose in Nexgile (Settings, Git) that the name of the person stands on a commit. Then you can link your ${name} account`]
}

/** Nobody who may not push hears who could. On a public repository a stranger hears nothing at all. */
async function refuseWriter(env: CommandsEnv, orgId: string, a: Pick<Asked, 'repository' | 'host' | 'at' | 'comment' | 'person'>, may: Exclude<Awaited<ReturnType<typeof mayWrite>>, 'yes'>, command: Command): Promise<CommandOutcome> {
  const { name } = a.host.words
  const isKnown = a.repository.isPrivate || (a.person !== null && may !== 'no')
  if (!isKnown) return may === 'no' ? 'not_writer' : 'writer_unknown'
  const say = async (): Promise<[string, Link?]> => {
    if (may === 'no') return ['Nexgile takes commands from people who may push to this repository']
    if (a.repository.isRelayed) return [`${name} does not tell Nexgile who may push here, so commands start nothing in this repository`]
    const [how, page] = await howToLink(env, orgId, a, true)
    return [`${name} does not tell Nexgile who may push here. ${how}`, page]
  }
  if (may === 'no') await noteRefused(env, orgId, a, command, !a.person ? 'not_known' : a.person.who ? 'rights' : 'not_member')
  const [sentence, link] = await say()
  await a.host.answer(a.at, a.comment.conversation, null, commandMark(a.at.place, a.at.commentId), oneLine(a.at, sentence, a.host.words, link))
  return may === 'no' ? 'not_writer' : 'writer_unknown'
}

async function run(env: CommandsEnv, ctx: Pick<JobContext, 'jobId'>, a: Asked, command: Command): Promise<CommandOutcome> {
  if (command.kind === 'stop') return stop(env, a)
  const pr = await a.host.readPullRequest(a.at.number)
  if (!pr) return 'gone'
  const possible: Possible = { task: pr.state !== 'open' ? 'closed' : pr.fork ? 'fork' : null, review: a.repository.isReviewed && env.review.enabled(a.orgId), drift: env.driftEnabled(a.orgId) }
  switch (command.kind) {
    case 'help':
      await answerOnce(env, a, helpAnswer(a.at, possible, a.host.words))
      return 'answered'
    case 'review':
      return review(env, ctx, a, possible)
    case 'drift':
      return drift(env, a, pr, possible)
    case 'task':
      return task(env, ctx, a, pr, possible, command.task)
  }
}

/** For whom work is done that costs money: the writer, or whom an administrator named for people whom the organisation does not know. */
async function actorOf(env: CommandsEnv, a: Asked): Promise<string> {
  const { person, repository, orgId } = a
  if (person) {
    if (!person.who || !memberAllows(person.who, 'cowork.threads.start')) throw new Refused(MAY_NOT_START, undefined, person.who ? 'rights' : 'not_member')
    return person.userId
  }
  const { actsFor } = repository
  if (actsFor) {
    const who = await env.db.withOrg(orgId, (tx) => memberNow(tx, actsFor), { name: 'comment_commands.acts_for' })
    if (who && memberAllows(who, 'cowork.threads.start')) return actsFor
  }
  if (repository.isRelayed) throw new Refused('Nexgile does not know who you are. An owner or admin can name the person for whom such commands work (Settings, Git)', undefined, 'not_known')
  const [how, page] = await howToLink(env, orgId, a, false)
  throw new Refused(`Nexgile does not know who you are. ${how}`, page, 'not_known')
}

const auditActor = (a: Pick<Asked, 'person' | 'at'>): AuditEventInput['actor'] => (a.person ? { type: 'user', id: a.person.userId } : { type: 'webhook', id: `comment:${a.at.commentId}` })

/** Whoever was refused is in the organisation's record, as whoever was not. */
const noteRefused = (env: CommandsEnv, orgId: string, a: Pick<Asked, 'person' | 'at' | 'repository'>, { kind }: Command, reason: WhyRefused): Promise<void> =>
  env.db.withOrg(orgId, (tx) => refusedAtDoor(tx, { door: 'comment', asked: kind === 'stop' ? 'stop' : 'start', reason, actor: auditActor(a), repositoryId: a.repository.id }), { name: 'comment_commands.refused' })

async function record(env: CommandsEnv, tx: OrgTx, a: Asked, command: 'task' | 'review' | 'drift' | 'stop', more: { acts_for?: string; thread_id?: string } = {}): Promise<void> {
  await env.audit.record({
    action: 'comment_command.taken', orgId: a.orgId, actor: auditActor(a), target: { type: 'repository', id: a.repository.id }, outcome: 'success',
    details: { provider: a.repository.provider, pr_number: a.at.number, command, ...more },
  }, tx)
}

// ── a task ──────────────────────────────────────────────────────────────────

const commentUrl = (repository: CommandRepository, { number, place, commentId }: CommentAt): string =>
  place === 'review' ? `${pullRequestUrl(repository, number) ?? ''}#pullrequestreview-${commentId}` : (pullRequestUrl(repository, number, place === 'line' ? { finding: commentId } : { comment: commentId }) ?? '')

/** As the conversations of `pull-requests/talk` name a comment. */
const nameInTalk = (repository: CommandRepository, id: number): string => {
  if (repository.provider !== 'azure_devops') return String(id)
  const { thread, comment } = azureThreadOf(id)
  return `${thread}-${comment}`
}

async function task(env: CommandsEnv, ctx: Pick<JobContext, 'jobId'>, a: Asked, pr: PullRequestData, possible: Possible, text: string): Promise<CommandOutcome> {
  const { orgId, repository, at, row } = a
  if (possible.task !== null) throw new Refused(noTask({ ...possible, task: possible.task }))
  const userId = await actorOf(env, a)
  const heldBack = await holdsBack(env.rights, orgId, repository, pr.headRef)
  if (heldBack === 'gone') throw new Refused('The branch of this pull request is not there any more')
  const url = pullRequestUrl(repository, at.number) ?? ''
  const around = await aroundOf(env, a, pr, url)
  const about = { url, number: at.number, title: pr.title, body: pr.body, baseRef: pr.baseRef, headRef: pr.headRef, task: text, heldBack: heldBack && HELD_BACK_WORDS[heldBack], ...around }
  try {
    await startThread(
      { orgId, userId, door: 'comment', fromName: `${repository.fullName}${requestNumber(url, at.number)}`, fromUrl: commentUrl(repository, at), request: { requestId: ctx.jobId } },
      {
        key: `comment-command:${row.id}`,
        title: titleOf(text), task: taskOf(about), context: contextOf(about),
        repository: repository.id, baseBranch: pr.headRef, openPullRequest: true, ontoBase: heldBack === null,
        ...(repository.budgetUsd === null ? {} : { budgetUsd: repository.budgetUsd }),
      },
      async (tx, started) => {
        await noteThread(tx, row.id, started.id)
        await enqueueShow(tx, row.id, `${started.id}:first`)
        await record(env, tx, a, 'task', { acts_for: userId, thread_id: started.id })
      },
    )
  } catch (err) {
    if (!(err instanceof ApiError) || err.status >= 500) throw err
    if (!repository.isPrivate) throw new Refused('Nexgile could not start this work now')
    throw new Refused(err.code === 'budget_invalid' ? 'The budget that is set for commands in this repository is more than one thread may have here. An owner or admin changes it in Nexgile (Settings, Git)' : err.message)
  }
  return 'started'
}

/** The lines beside the comment and what is open in the review. A host that does not let us read them is no reason to do nothing. */
async function aroundOf(env: CommandsEnv, a: Asked, pr: PullRequestData, url: string): Promise<{ spot: HostConversation['spot']; path: string | null; files: ChangedFile[]; above: Array<{ name: string; body: string }>; open: HostConversation[] }> {
  const { orgId, repository, at } = a
  let conversations: HostConversation[]
  let files: ChangedFile[] = []
  try {
    conversations = (await env.talk(orgId, repository).conversations(at.number, pr.headSha, url)).conversations
    if (conversations.some((c) => c.spot !== null)) files = (await hostOf(env.review, orgId, repository)!.changedFiles(at.number)).files
  } catch (err) {
    if (err instanceof HostRefused || (err instanceof HostTrouble && err.kind === 'lost')) return { spot: null, path: null, files: [], above: [], open: [] }
    if (err instanceof HostAway) throw new HostTrouble('away', 'conversations')
    throw err
  }
  const own = nameInTalk(repository, at.commentId)
  const isBelow = (c: HostConversation) => c.comments.some((m) => m.id === own)
  // GitHub numbers its comments below a pull request and beside the code each for itself
  const mine = conversations.find((c) => isBelow(c) && (repository.provider !== 'github' || (at.place === 'line') === (c.path !== null)))
  const isOurs = (m: HostConversation['comments'][number]) => OUR_MARKS.test(m.body) && !/nexgile-review:finding:/.test(m.body)
  const isCommand = (m: HostConversation['comments'][number]) => commandIn(m.body) !== null
  const plain = conversations.flatMap((c) => {
    const comments = c.comments.filter((m) => m.id !== own && !isOurs(m) && !isCommand(m) && m.body.trim() !== '')
    return comments.length > 0 ? [{ ...c, comments }] : []
  })
  return {
    spot: mine?.spot ?? null, path: mine?.path ?? null, files,
    above: (mine?.comments.slice(0, mine.comments.findIndex((m) => m.id === own)) ?? []).filter((m) => m.body.trim() !== '').map((m) => ({ name: m.author?.name ?? 'Somebody', body: m.body })),
    open: plain.filter((c) => !c.isSolved && c.key !== mine?.key),
  }
}

// ── the others ──────────────────────────────────────────────────────────────

async function review(env: CommandsEnv, ctx: Pick<JobContext, 'jobId'>, a: Asked, possible: Possible): Promise<CommandOutcome> {
  const { orgId, repository, at } = a
  if (possible.task === 'closed') throw new Refused(noTask({ ...possible, task: 'closed' }))
  if (!possible.review) throw new Refused('The automatic review is off for this repository. An owner or admin switches it on in Nexgile (Settings, Git)')
  const userId = await actorOf(env, a)
  try {
    await env.db.withOrg(orgId, async (tx) => {
      await requireBudget(tx, { userId, work: 'review' })
      await record(env, tx, a, 'review', { acts_for: userId })
      // the comment is the delivery: the same one asks once
      await enqueueReview(env, orgId, { repositoryId: repository.id, prNumber: at.number, headSha: null, deliveryId: ctx.jobId, trigger: 'person', requestedBy: userId }, tx)
    }, { userId, name: 'comment_commands.review' })
  } catch (err) {
    if (!(err instanceof ApiError) || err.status >= 500) throw err
    throw new Refused(repository.isPrivate ? err.message : 'Nexgile could not start the review now', undefined, whyRefused(err) ?? undefined)
  }
  await answerOnce(env, a, oneLine(at, 'Nexgile reviews this pull request again. What it finds stands beside the lines and in its summary', a.host.words))
  return 'review_asked'
}

async function drift(env: CommandsEnv, a: Asked, pr: PullRequestData, possible: Possible): Promise<CommandOutcome> {
  const { orgId, repository, at, row } = a
  if (possible.task === 'closed') throw new Refused(noTask({ ...possible, task: 'closed' }))
  if (!possible.drift) throw new Refused('Nexgile does not compare pull requests with documents in this organisation')
  if (pr.draft) throw new Refused('This is a draft: Nexgile compares it with the documents in Specs once it is ready for a review')
  // below a pull request of GitHub the comparison's own subscriber takes the command, as it did before there were others (drift/command.ts)
  const isTakenThere = repository.provider === 'github' && at.place === 'talk' && isDriftCommand(a.comment.body)
  if (!isTakenThere) await enqueueDrift(env, orgId, { repositoryId: repository.id, prNumber: at.number, headSha: pr.headSha, deliveryId: `comment-command:${row.id}`, trigger: 'command', repositoryPrivate: repository.isPrivate })
  await env.db.withOrg(orgId, (tx) => record(env, tx, a, 'drift'), { name: 'comment_commands.drift' })
  await answerOnce(env, a, oneLine(at, 'Nexgile compares this pull request with the documents in Specs. The result is a check of its newest commit', a.host.words))
  return 'drift_asked'
}

/** In a conversation the work that was asked for there; anywhere else all that commands started on the pull request. */
async function stop(env: CommandsEnv, a: Asked): Promise<CommandOutcome> {
  const { orgId, repository, at, row, comment, person } = a
  const stopped = await env.db.withOrg(orgId, async (tx) => {
    const within = { repositoryId: repository.id, prNumber: at.number }
    const own = comment.conversation === null ? [] : await threadsAtWork(tx, { ...within, conversation: { place: at.place, first: comment.conversation } })
    const ids = own.length > 0 ? own : await threadsAtWork(tx, { ...within, conversation: null })
    let n = 0
    for (const id of ids) {
      const thread = await readThreadRow(tx, id, { lock: true })
      if (!thread || hasEnded(thread)) continue
      await stopAtDoor(tx, thread, person ? { userId: person.userId } : { webhook: `comment:${at.commentId}` }, 'Somebody stopped it with a comment on the pull request.')
      n++
    }
    if (n > 0) await record(env, tx, a, 'stop')
    return n
  }, { name: 'comment_commands.stop' })
  // told once more after a copy of the service was stopped: what it stopped then is stopped
  await answerOnce(env, { ...a, row }, oneLine(at, stopped === 0 ? 'Nothing that a command started works on this pull request now' : stopped === 1 ? 'Nexgile stopped its work' : `Nexgile stopped ${stopped} pieces of work`, a.host.words))
  return stopped === 0 ? 'answered' : 'stopped'
}

/** A host told that a pull request is closed: what commands started on it ends, unless it is open by now. Returns how many ended. */
export async function handleOver(env: CommandsEnv, ctx: Pick<JobContext, 'attempt'>, orgId: string, { repositoryId, prNumber, deliveryId }: OverPayload): Promise<number> {
  const repository = await env.db.withOrg(orgId, (tx) => commandRepository(tx, repositoryId, env.review.github.webUrl.replace(/\/+$/, '')), { name: 'comment_commands.repository' })
  const host = repository ? hostOf(env.review, orgId, repository) : null
  try {
    if ((await host?.readPullRequest(prNumber))?.state === 'open') {
      // the host may still answer with what was before
      if (ctx.attempt === 1) throw new RetryJobAt(new Date(env.now() + LAG_MS), 'the code host says that it is open')
      env.logger.info('A pull request that was said to be closed is open', { event: 'comment_commands.open_again', org_id: orgId, repository_id: repositoryId, pr_number: prNumber })
      return 0
    }
  } catch (err) {
    // who does not answer has said that it is closed
    if (!(err instanceof HostTrouble)) throw err
  }
  return env.db.withOrg(orgId, async (tx) => {
    let n = 0
    for (const id of await threadsAtWork(tx, { repositoryId, prNumber, conversation: null })) {
      const thread = await readThreadRow(tx, id, { lock: true })
      if (!thread || hasEnded(thread)) continue
      await stopAtDoor(tx, thread, { webhook: deliveryId }, 'The pull request was closed while it worked.')
      n++
    }
    return n
  }, { name: 'comment_commands.over' })
}

/** An answer that says all there is to say. */
async function answerOnce(env: CommandsEnv, { orgId, host, at, comment, row }: Asked, body: string): Promise<void> {
  const answerId = await host.answer(at, comment.conversation, null, commandMark(at.place, at.commentId), body)
  await env.db.withOrg(orgId, (tx) => noteAnswer(tx, row.id, { answerId, shown: digest(body) }), { name: 'comment_commands.answered' })
}

const digest = (text: string): string => new Bun.CryptoHasher('sha256').update(text).digest('base64url')

// ── the answer follows the thread ───────────────────────────────────────────

/** The answer to a command, as its thread stands now. */
export async function showCommand(env: CommandsEnv, orgId: string, commandId: string): Promise<void> {
  await env.db.withOrg(
    orgId,
    async (tx) => {
      await tx.named('comment_commands.show_lock')`select pg_advisory_xact_lock(hashtextextended(${`comment_commands.show:${commandId}`}, 0))`
      const row = await readCommand(tx, commandId)
      const thread = row?.threadId ? await readThreadRow(tx, row.threadId) : null
      if (!row || !thread) return
      const repository = await commandRepository(tx, row.repositoryId, env.review.github.webUrl.replace(/\/+$/, ''))
      const host = repository ? commandHostOf(env.review, orgId, repository) : null
      if (!repository || !host) return
      const body = threadAnswer({ place: row.place, commentId: row.commentId, repository }, thread, linkOf(thread, env.publicUrl), host.words)
      const shown = digest(body)
      if (shown === row.shown) return
      const at: CommentAt = { number: row.prNumber, place: row.place, commentId: row.commentId }
      await noteAnswer(tx, row.id, { answerId: await host.answer(at, row.conversation, row.answerId, commandMark(row.place, row.commentId), body), shown })
    },
    { name: 'comment_commands.show', silentMs: 5 * 60_000 },
  )
}

export function registerCommandJobs(registry: JobRegistry, envOf: () => CommandsEnv | null): void {
  registry.register(OVER_JOB, {
    maxAttempts: OVER_MAX_ATTEMPTS,
    samplePayload: { repositoryId: '01a2273d-97a2-7000-9e62-0000000000d5', prNumber: 12, deliveryId: '72d3162e-cc78-11e3-81ab-4c9367dc0958' },
    async handler({ repositoryId, prNumber, deliveryId }, ctx) {
      const env = envOf()
      if (env && ctx.orgId && isId(repositoryId) && typeof prNumber === 'number' && typeof deliveryId === 'string') await handleOver(env, ctx, ctx.orgId, { repositoryId, prNumber, deliveryId })
    },
  })
  registry.register(COMMAND_JOB, {
    maxAttempts: COMMAND_MAX_ATTEMPTS,
    samplePayload: { repositoryId: '01a2273d-97a2-7000-9e62-0000000000d5', prNumber: 12, place: 'line', commentId: 501 },
    async handler(payload, ctx) {
      const env = envOf()
      const input = payloadOf(payload)
      if (env && ctx.orgId && input) await handleCommand(env, ctx, ctx.orgId, input)
    },
  })
  registry.register(SHOW_JOB, {
    maxAttempts: SHOW_MAX_ATTEMPTS,
    samplePayload: { commandId: '01a2273d-97a2-7000-9e62-0000000000d6' },
    async handler(payload, ctx) {
      const env = envOf()
      if (!env || !ctx.orgId || !isId(payload.commandId)) return
      try {
        await showCommand(env, ctx.orgId, payload.commandId)
      } catch (err) {
        if (!(err instanceof HostTrouble)) throw err
        if (err.kind === 'lost') return
        if (err.kind === 'wait' && ctx.attempt < ctx.maxAttempts) throw new RetryJobAt(new Date(err.until ?? env.now() + 60_000), 'the code host asks for patience')
        throw err
      }
    },
  })
}
