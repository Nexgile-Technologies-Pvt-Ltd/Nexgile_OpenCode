/**
 * SOU-5: the job `specs.rule_reasons.gather` reads what was asked for over the years, without asking an agent:
 *
 * 1. **the tickets** that are copied into the project, with their comments;
 * 2. **the change requests** in the files of Knowledge that the person who started it may read;
 * 3. **the merged work** of the connected repositories with its pull requests, the newest first and at most 5,000 pieces, from the
 *    runner of the project's agent workspace and from the Git host (as past-work/collect.ts reads them);
 * 4. **the history of the lines** that each rule rests on: which commits wrote them, and which pull request brought these. It asks for
 *    at most `LINES_MS`; the rules that are left are compared by the files of their lines, and asked about the next time.
 *
 * Then the rules are put to what may be their reason (rank.ts), and work.ts goes on. Each part is written with the place where the next one
 * begins, in one transaction: a program that stops loses nothing that was read. Of what was read before only what is new is read again.
 *
 * It reads as the person who started it: a repository or a file that they may not open is not read (BRN-4). What is kept of texts has no
 * contact data, no secrets and no names of the people who wrote them. Without a history the comparison goes on: it knows no lines then.
 * Logs hold ids, codes and counts.
 */
import { createJobQueue, type Db, type OrgTx } from '@nexgile/db'
import { RULE_REASON_REVIEW_LIMITS } from '@nexgile/platform-client'
import type { CodeHistoryRequest, MergedWorkRequest } from '@nexgile/shared/protocol'
import { changeRequestsIn, isAboutChanges } from '@nexgile/spec-model/change-requests'
import { ticketRefs } from '@nexgile/spec-model/change-reason'
import { RetryJobAt, type JobContext, type JobRegistry } from '../../jobs/registry.ts'
import { knowledgeFilePassages } from '../../knowledge/text.ts'
import { RunnerCallError } from '../../modules/runners/call-runner.ts'
import { uuidArray } from '../../modules/storage/lifecycle.ts'
import { ticketAddress } from '../../trackers/client.ts'
import { droppedProposal, stateOf } from '../../trackers/mapping.ts'
import { mappingOf } from '../../trackers/mappings.ts'
import { trackersOf } from '../../trackers/store.ts'
import { notAnswered } from '../code-uses/machine.ts'
import type { ProjectRepository } from '../design-docs/code-rules.ts'
import { projectRepositories } from '../design-docs/project-repositories.ts'
import { askMerged, historyRunner, NoMachine, type HistoryRunner } from '../past-work/collect.ts'
import { everybody } from '../past-work/joining.ts'
import { requestsFound } from '../past-work/requests.ts'
import { cut, kept } from '../past-work/sources.ts'
import { errorOrWait } from '../recovery/jobs.ts'
import { filesOf } from '../recovery/sources.ts'
import { checkableRules } from '../rule-certainty.ts'
import { historyAnswer } from '../rule-why/history-answer.ts'
import { codeOfRule } from '../rule-why/store.ts'
import type { RuleReasonsEnv } from './env.ts'
import { rankRules } from './rank.ts'
import {
  asksForLines,
  hasLines,
  putChanges,
  putRequests,
  putTickets,
  readCheck,
  repositoriesOf,
  requestIds,
  requestsGone,
  ruleRows,
  ticketRows,
  ticketsGone,
  wishesToRead,
  writeCheck,
  writeRepository,
  writeRules,
  type CheckRow,
  type RepositoryRow,
  type RuleRow,
  type Turn,
} from './store.ts'
import { changeOf, requestName, requestOf, ticketName, withRequest } from './wishes.ts'
import { pauseWith, queueWork, whyUnavailable } from './work.ts'

export const RULE_REASONS_GATHER_JOB = 'specs.rule_reasons.gather'
/** Most of them are waits for a machine that starts, or for a host that limits its calls. */
const GATHER_ATTEMPTS = 60
/** Tries of a runner that does not answer. */
const TRIES = 6
/** Parts of merged work, and pages of pull requests, that one job reads before another goes on. */
export const PARTS_PER_RUN = 20
const WORKS_OF_PART = 300
/** Rules whose lines one job asks about before another goes on: about half a minute, after which the page tells how far it is. */
const RULES_PER_RUN = 30
/** How long the history of lines is asked in one comparison. */
export const LINES_MS = 8 * 60_000
/** Places of code of one rule that are looked up, and how long one may take. */
const PIECES = 2
const LINES_CALL_MS = 60_000
/** Commits whose pull requests a host is asked for in one job: only those that nothing else tells of. */
const COMMITS_ASKED = 40
const STARTING_WAIT_MS = 20_000
const AGAIN_WAIT_MS = 60_000
const PEOPLE = 5_000
/** Files of Knowledge that are read whole. */
const FILES = 300
/** A number that only change requests have; which entries they are says `changeRequestsIn`. */
const REQUEST_NUMBERS = '(^|[^A-Za-z0-9])(CR|RFC|ECR|ECO|CHG|CHR|PCR|SCR|DCR|ADR|CO|ÄA|DDC)[-_ #]{0,2}[0-9]'

const IN_TX = createJobQueue(
  new Proxy({} as Db, {
    get() {
      throw new Error('the reading for the reasons of rules is queued in the transaction of the change only')
    },
  }),
)

/** Has the comparison read. `why` names the reason once: a second call with the same one adds nothing. */
export async function queueGather(tx: OrgTx, check: Pick<CheckRow, 'id' | 'reading'>, why: string, at?: Date): Promise<void> {
  await IN_TX.enqueue({ kind: RULE_REASONS_GATHER_JOB, payload: { checkId: check.id, reading: check.reading }, dedupeKey: `rule-reasons-gather:${check.id}:${check.reading}:${why}`, maxAttempts: GATHER_ATTEMPTS, ...(at ? { runAt: at } : {}) }, tx)
}

type GatherJob = Pick<JobContext, 'jobId' | 'attempt' | 'maxAttempts' | 'signal'>
interface Reading {
  env: RuleReasonsEnv
  orgId: string
  check: CheckRow
  userId: string
  job: GatherJob
  /** BRN-4: the Git repositories that the person may have the agent read; null: all. */
  readable: ReadonlySet<string> | null
  inOrg: <T>(name: string, fn: (tx: OrgTx) => Promise<T>) => Promise<T>
  /** The check while this reading is the one at work, under its lock. */
  mine: (tx: OrgTx) => Promise<CheckRow | null>
  runner: () => Promise<HistoryRunner>
}
/** Whether the job goes on with the next turn, or another job does. */
type Went = 'on' | 'later'

const next = async (r: Reading, tx: OrgTx, turn: Turn, more: Partial<CheckRow> = {}): Promise<void> => {
  const now = await r.mine(tx)
  if (now) await writeCheck(tx, { ...now, turn, ...more }, new Date(r.env.now()))
}

// ---- 1. tickets ----

async function readTickets(r: Reading): Promise<Went> {
  await r.inOrg('tickets', async (tx) => {
    if (!(await r.mine(tx))) return
    const { projectId } = r.check
    const at = new Date(r.env.now())
    const states = new Map<string, ReturnType<typeof stateOf>>()
    for (const tracker of await trackersOf(tx, projectId)) states.set(tracker.id, stateOf((await mappingOf(tx, tracker)).mapping))
    const people = await everybody(tx, await repositoriesOf(tx, projectId), await peopleOfTickets(tx, projectId))
    const rows = await ticketRows(tx, projectId, RULE_REASON_REVIEW_LIMITS.tickets)
    await putTickets(
      tx,
      projectId,
      rows.map((t) => {
        const is = states.get(t.trackerId)?.({ statusId: t.statusId, status: t.status, category: t.category, resolution: t.resolution })
        const outcome = is === 'canceled' || (t.resolution !== null && droppedProposal(t.resolution)) ? ('dropped' as const) : is === 'done' ? ('done' as const) : ('open' as const)
        return {
          id: Bun.randomUUIDv7(),
          kind: 'ticket' as const,
          trackerItemId: t.id,
          fileId: null,
          repositoryId: null,
          key: t.key,
          name: t.key,
          title: cut(kept(t.title, people), RULE_REASON_REVIEW_LIMITS.titleChars),
          body: '',
          section: null,
          outcome,
          askedOn: t.createdOn,
          doneOn: outcome === 'done' ? t.resolvedOn : null,
          digest: t.digest,
          requestNumber: null,
          url: ticketAddress(t.address, t.key).slice(0, 8_000),
          named: [],
          files: [],
        }
      }),
      at,
    )
    await ticketsGone(tx, projectId, at)
    await next(r, tx, 'requests')
  })
  return 'on'
}

/** Who reported, has or wrote about the tickets: only to take their names out of what is shown. */
const peopleOfTickets = async (tx: OrgTx, projectId: string): Promise<string[]> =>
  (
    await tx.named('specs.rule_reasons.ticket_people')<{ name: string }>`
      select distinct name from (
        select i.facts->>'reporter' as name from tracker_items i join tracker_projects t on t.org_id = i.org_id and t.id = i.tracker_id where i.org_id = ${tx.orgId} and t.project_id = ${projectId}
        union all select i.facts->>'assignee' from tracker_items i join tracker_projects t on t.org_id = i.org_id and t.id = i.tracker_id where i.org_id = ${tx.orgId} and t.project_id = ${projectId}
        union all select c.author from tracker_comments c join tracker_projects t on t.org_id = c.org_id and t.id = c.tracker_id where c.org_id = ${tx.orgId} and t.project_id = ${projectId}
      ) p where name is not null and char_length(name) between 2 and 200 limit 20000`
  ).map((r) => r.name)

// ---- 2. change requests ----

const WRITTEN: ReadonlySet<string> = new Set(['document', 'table', 'slides', 'note'])

async function readRequests(r: Reading): Promise<Went> {
  const { projectId } = r.check
  const { files, people } = await r.inOrg('request_files', async (tx) => {
    const all = (await filesOf(tx, { userId: r.userId, projectId })).filter((f) => WRITTEN.has(f.kind) && !f.told.withdrawn && !f.told.replaced)
    const numbered = await tx.readFilesAs({ userId: r.userId }, async () =>
      tx.named('specs.rule_reasons.files_with_numbers')<{ id: string }>`
        select distinct c.file_id as id from knowledge_chunks c where c.org_id = ${tx.orgId} and c.file_id = any(${uuidArray(all.map((f) => f.id))}::uuid[]) and c.text ~ ${REQUEST_NUMBERS}`,
    )
    const has = new Set(numbered.map((n) => n.id))
    return { files: all.filter((f) => has.has(f.id) || isAboutChanges(f.name)).slice(0, FILES), people: await everybody(tx, await repositoriesOf(tx, projectId), await peopleOfTickets(tx, projectId)) }
  })
  let left = RULE_REASON_REVIEW_LIMITS.requests
  const here: string[] = []
  for (const file of files) {
    if (left <= 0) break
    const entries = await r.inOrg('request_text', (tx) =>
      tx.readFilesAs({ userId: r.userId }, async () => {
        const text = await knowledgeFilePassages(tx, file.id)
        return text ? changeRequestsIn(file.name, text.passages) : []
      }),
    )
    const rows = entries.slice(0, left).map((e) => requestOf(e, file, people))
    left -= rows.length
    await r.inOrg('requests', async (tx) => {
      if (rows.length === 0 || !(await r.mine(tx))) return
      // the file may have gone while it was read
      const [there] = await tx.named('specs.rule_reasons.file_there')<{ id: string }>`select id from knowledge_files where org_id = ${tx.orgId} and id = ${file.id} and status <> 'deleted' for key share`
      if (!there) return
      await putRequests(tx, projectId, [...new Map(rows.map((row) => [row.key, row])).values()], new Date(r.env.now()))
      const ids = await requestIds(tx, projectId)
      here.push(...rows.flatMap((row) => ids.get(`${row.fileId}\n${row.key}`) ?? []))
    })
  }
  await r.inOrg('requests_over', async (tx) => {
    if (!(await r.mine(tx))) return
    await requestsGone(tx, projectId, here, new Date(r.env.now()))
    await next(r, tx, 'changes')
  })
  return 'on'
}

// ---- 3. merged work ----

/** This repository is read, or it is not for this reason: the comparison goes on without its history. */
async function endRepository(r: Reading, row: RepositoryRow, error: string | null): Promise<void> {
  await r.inOrg('repository_over', async (tx) => {
    if (!(await r.mine(tx))) return
    const begin = { headSha: null, cursorSha: null, cursorSkip: 0, requestsCursor: null }
    await writeRepository(tx, error === null ? { ...row, ...begin, state: 'read', error: null, commitSha: row.headSha ?? row.commitSha } : { ...row, ...begin, state: 'failed', error }, new Date(r.env.now()))
  })
  if (error) r.env.logger.info('Reasons of rules: a repository has no history here', { event: 'specs.rule_reasons.without_history', repository_id: row.repositoryId, error })
}

async function readChanges(r: Reading): Promise<Went> {
  const { env, orgId, check } = r
  let parts = 0
  const connected = await r.inOrg('connected', (tx) => projectRepositories(tx, check.projectId))
  for (;;) {
    const row = (await r.inOrg('repositories', (tx) => repositoriesOf(tx, check.projectId))).find((x) => x.state !== 'read' && x.state !== 'failed')
    if (!row) break
    if (r.job.signal.aborted || parts >= PARTS_PER_RUN) return 'later'
    parts++
    const repo = connected.find((c) => c.id === row.repositoryId)
    if (!repo || repo.removed) await endRepository(r, row, 'repository_removed')
    else if (r.readable && !r.readable.has(repo.gitRepositoryId.toLowerCase())) await endRepository(r, row, 'not_yours')
    else if (row.state === 'requests') await readPullRequests(r, row, repo)
    else await readWorks(r, row, repo)
  }
  await r.inOrg('changes_over', (tx) => next(r, tx, 'lines', { readAt: new Date(env.now()) }))
  env.logger.info('Reasons of rules: what was asked for is read', { event: 'specs.rule_reasons.gathered', check_id: check.id, org_id: orgId })
  return 'on'
}

async function readWorks(r: Reading, row: RepositoryRow, repo: ProjectRepository): Promise<void> {
  const cursor = row.cursorSha === null ? null : { commit: row.cursorSha, skip: row.cursorSkip }
  const request: MergedWorkRequest = { repository: repo.fullName, repositoryId: repo.gitRepositoryId, session: `job:${row.id}`, cursor, until: row.commitSha, since: null, most: WORKS_OF_PART }
  let answer: Awaited<ReturnType<ReturnType<typeof askMerged>>>
  try {
    answer = await askMerged(await r.runner())(request)
  } catch (err) {
    // no machine says it now, or this one does not: a comparison without lines of code is better than none
    if (err instanceof NoMachine) return endRepository(r, row, err.reason.slice(0, 80))
    if (err instanceof RunnerCallError) {
      if (r.job.attempt < TRIES || (notAnswered(err).state === 'starting' && r.job.attempt < r.job.maxAttempts)) throw err
      return endRepository(r, row, 'no_answer')
    }
    throw err
  }
  if (answer.state === 'none') {
    // somebody rewrote the branch meanwhile: it is read from its head again, and what is there already is not taken twice
    if (answer.code === 'commit_not_found' && (cursor || row.commitSha)) {
      await r.inOrg('from_head', async (tx) => {
        if (await r.mine(tx)) await writeRepository(tx, { ...row, commitSha: null, cursorSha: null, cursorSkip: 0, headSha: null }, new Date(r.env.now()))
      })
      return
    }
    return endRepository(r, row, answer.code === 'empty' ? null : answer.code === 'off' ? 'feature_disabled' : answer.code)
  }
  await r.inOrg('works', async (tx) => {
    if (!(await r.mine(tx))) return
    const names = [...new Set([...row.people, ...answer.people])].slice(0, PEOPLE)
    const people = await everybody(tx, [{ people: names }])
    const at = new Date(r.env.now())
    await putChanges(tx, r.check.projectId, answer.works.flatMap((w) => changeOf(w, row.repositoryId, people) ?? []), at)
    const [{ n } = { n: 0 }] = await tx.named('specs.rule_reasons.changes_count')<{ n: number }>`select count(*)::int as n from rule_wishes where org_id = ${tx.orgId} and project_id = ${r.check.projectId} and kind = 'change'`
    const isOver = answer.next === null || n >= RULE_REASON_REVIEW_LIMITS.changes
    await writeRepository(tx, { ...row, state: isOver ? 'requests' : 'reading', people: names, headSha: cursor === null ? answer.head : row.headSha, cursorSha: isOver ? null : answer.next!.commit, cursorSkip: isOver ? 0 : answer.next!.skip }, at)
  })
}

/** The pull requests of the work of which nothing is known yet but its commits: their texts say more than a merge does. */
async function readPullRequests(r: Reading, row: RepositoryRow, repo: ProjectRepository): Promise<void> {
  const host = r.env.host(r.orgId, repo)
  const oldest = host?.mergedRequests
    ? await r.inOrg('requests_since', async (tx) => {
        const [found] = await tx.named('specs.rule_reasons.without_request')<{ at: Date | null }>`
          select min(done_on)::timestamptz as at from rule_wishes where org_id = ${tx.orgId} and repository_id = ${row.repositoryId} and url is null and request_number is not null`
        return found?.at ?? null
      })
    : null
  if (!host?.mergedRequests || !oldest) return endRepository(r, row, null)
  let page: Awaited<ReturnType<NonNullable<typeof host.mergedRequests>>>
  try {
    page = await host.mergedRequests({ orgId: r.orgId, repositoryId: repo.id, owner: repo.owner, name: repo.name }, new Date(oldest.getTime() - 86_400_000), row.requestsCursor)
  } catch (err) {
    // the list of pull requests: what was merged is known without it
    const error = errorOrWait(r.env, repo, err, r.job, 'specs.rule_reasons.requests_failed')
    r.env.logger.info('Reasons of rules: the pull requests of a repository are not read', { event: 'specs.rule_reasons.without_requests', repository_id: repo.id, error })
    return endRepository(r, row, null)
  }
  await r.inOrg('requests_page', async (tx) => {
    if (!(await r.mine(tx))) return
    const at = new Date(r.env.now())
    const loose = await tx.named('specs.rule_reasons.changes_of_requests')<{ id: string; sha: string; requestNumber: number | null; title: string; body: string; named: string[] }>`
      select id, key as sha, request_number::int as "requestNumber", title, body, named from rule_wishes
      where org_id = ${tx.orgId} and repository_id = ${row.repositoryId} and url is null
        and (request_number = any(${`{${page.requests.map((q) => q.number).join(',')}}`}::bigint[]) or left(key, 12) = any(${`{${page.requests.flatMap((q) => (q.commit ? [q.commit.slice(0, 12).toLowerCase()] : [])).join(',')}}`}::text[]))`
    const names = [...new Set([...row.people, ...page.requests.flatMap((q) => q.people)])].slice(0, PEOPLE)
    const people = await everybody(tx, [{ people: names }])
    const found = requestsFound(
      loose.map((c) => ({ id: c.id, sha: c.sha, requestNumber: c.requestNumber, name: null, raw: { message: c.body || c.title, subjects: [], isMerge: false, joins: 0, commits: 0, fileCount: null, request: null } })),
      page.requests,
    )
    const rows = found.map((f) => ({ id: f.id, ...withRequest(loose.find((c) => c.id === f.id)!, page.requests.find((q) => q.number === f.requestNumber)!, people) }))
    if (rows.length > 0) {
      await tx.named('specs.rule_reasons.changes_with_requests')`
        update rule_wishes w set title = n.title, body = n.body, named = n.named, name = n.name, url = n.url, request_number = n."requestNumber", digest = n.digest, updated_at = ${at}
        from jsonb_to_recordset(${rows}::jsonb) as n(id uuid, title text, body text, named text[], name text, url text, "requestNumber" bigint, digest text) where w.org_id = ${tx.orgId} and w.id = n.id`
    }
    await writeRepository(tx, { ...row, people: names, requestsCursor: page.next }, at)
  })
  if (page.next === null) await endRepository(r, row, null)
}

// ---- 4. the lines of the rules ----

async function readLines(r: Reading): Promise<Went> {
  const { env, check } = r
  const until = (check.readAt?.getTime() ?? env.now()) + LINES_MS
  const { rules, known, readyFor } = await r.inOrg('rules', async (tx) => {
    const repositories = await repositoriesOf(tx, check.projectId)
    return { rules: await checkableRules(tx, check.projectId), known: await ruleRows(tx, check.projectId), readyFor: new Set(repositories.filter((x) => x.state === 'read').map((x) => x.repositoryId)) }
  })
  const over = async (): Promise<Went> => {
    await r.inOrg('lines_over', (tx) => next(r, tx, 'over'))
    return 'on'
  }
  const wanted = rules.filter((rule) => hasLines(rule) && asksForLines(rule, known.get(rule.id)))
  if (wanted.length === 0 || readyFor.size === 0 || env.now() >= until) return over()
  let runner: HistoryRunner
  try {
    runner = await r.runner()
  } catch (err) {
    if (err instanceof NoMachine) return over()
    if (err instanceof RunnerCallError && (r.job.attempt < TRIES || (notAnswered(err).state === 'starting' && r.job.attempt < r.job.maxAttempts))) throw err
    if (err instanceof RunnerCallError) return over()
    throw err
  }
  const asked = wanted.slice(0, RULES_PER_RUN)
  const out: RuleRow[] = []
  const loose = new Map<string, { repo: string; sha: string; rules: RuleRow[] }>()
  let silent = 0
  for (const rule of asked) {
    if (r.job.signal.aborted || env.now() >= until || silent >= 3) break
    const pieces = (await r.inOrg('code_of_rule', (tx) => codeOfRule(tx, rule))).filter((p) => readyFor.has(p.repository.id)).slice(0, PIECES)
    const names = new Set<string>()
    let since: string | null = null
    let isAnswered = pieces.length === 0
    const row: RuleRow = { ruleId: rule.id, documentId: rule.documentId, textKey: known.get(rule.id)?.textKey ?? '', evidenceKey: rule.evidenceKey, commits: [], since: null, tries: known.get(rule.id)?.tries ?? 0, rankedAt: known.get(rule.id)?.rankedAt ?? null, lookedAt: known.get(rule.id)?.lookedAt ?? null }
    for (const code of pieces) {
      const request: CodeHistoryRequest = { repository: code.repository.fullName, repositoryId: code.repository.gitRepositoryId, session: `job:${check.id}`, commit: code.commit, file: code.path, from: code.lineFrom, to: Math.min(code.lineTo, code.lineFrom + 199) }
      let answer: ReturnType<typeof historyAnswer> = null
      try {
        answer = historyAnswer(await runner('codeHistory:lines', request, LINES_CALL_MS))
        silent = 0
      } catch (err) {
        if (!(err instanceof RunnerCallError || err instanceof NoMachine)) throw err
        silent = err instanceof NoMachine ? 3 : silent + 1
      }
      if (!answer) continue
      isAnswered = true
      if (answer.state === 'none') continue
      // the newest change of the lines is when the rule was there as it is
      const newest = answer.changes[0]?.date.slice(0, 10)
      if (newest && (since === null || since < newest)) since = newest
      for (const change of answer.changes) {
        names.add(change.commit)
        const refs = ticketRefs(change.message)
        for (const ref of refs) names.add(ref.kind === 'issue' ? requestName(code.repository.id, ref.number) : ref.kind === 'key' ? ticketName(ref.key) : requestName(code.repository.id, ref.number))
        if (refs.length > 0) continue
        const at = loose.get(`${code.repository.id} ${change.commit}`) ?? { repo: code.repository.id, sha: change.commit, rules: [] }
        at.rules.push(row)
        loose.set(`${code.repository.id} ${change.commit}`, at)
      }
    }
    if (!isAnswered) continue
    row.commits = [...names].slice(0, 90)
    row.since = since
    out.push(row)
  }
  await commitsOfRequests(r, [...loose.values()])
  await r.inOrg('lines', async (tx) => {
    if (await r.mine(tx)) await writeRules(tx, check.projectId, out)
  })
  if (silent >= 3 || out.length === 0 || wanted.length <= asked.length) return over()
  return 'later'
}

/** The pull requests of commits that are no merged work themselves and name nothing: a merge brought them. */
async function commitsOfRequests(r: Reading, commits: ReadonlyArray<{ repo: string; sha: string; rules: RuleRow[] }>): Promise<void> {
  if (commits.length === 0) return
  const { connected, there } = await r.inOrg('commits', async (tx) => ({
    connected: await projectRepositories(tx, r.check.projectId),
    there: new Set(
      (
        await tx.named('specs.rule_reasons.commits_known')<{ key: string }>`
          select repository_id || ' ' || key as key from rule_wishes where org_id = ${tx.orgId} and project_id = ${r.check.projectId} and kind = 'change' and key = any(${`{${commits.map((c) => c.sha).join(',')}}`}::text[])`
      ).map((x) => x.key),
    ),
  }))
  const failed = new Set<string>()
  for (const commit of commits.filter((c) => !there.has(`${c.repo} ${c.sha}`)).slice(0, COMMITS_ASKED)) {
    const repo = connected.find((c) => c.id === commit.repo)
    const host = repo && !failed.has(repo.id) ? r.env.host(r.orgId, repo) : null
    if (!repo || !host?.pullRequestsOf) continue
    try {
      for (const request of await host.pullRequestsOf({ orgId: r.orgId, repositoryId: repo.id, owner: repo.owner, name: repo.name }, commit.sha, 2)) {
        const names = [requestName(repo.id, request.name.replace(/^[#!]/, '')), ...ticketRefs(`${request.title}\n${request.body}`).flatMap((ref) => (ref.kind === 'key' ? [ticketName(ref.key)] : []))]
        for (const rule of commit.rules) rule.commits = [...new Set([...(rule.commits ?? []), ...names])].slice(0, 100)
      }
    } catch (err) {
      failed.add(repo.id)
      r.env.logger.info('Reasons of rules: a host does not say which pull request brought a commit', { event: 'specs.rule_reasons.host_silent', repository_id: repo.id, error: err instanceof Error ? err.name : 'unknown' })
    }
  }
}

// ---- the job ----

export async function gather(env: RuleReasonsEnv, orgId: string, id: string, reading: number, job: GatherJob): Promise<void> {
  const seen = (check: CheckRow | null): check is CheckRow => check?.state === 'reading' && check.reading === reading
  const found = await env.db.withOrg(orgId, (tx) => readCheck(tx, { id }), { name: 'specs.rule_reasons.gather_read' })
  if (!seen(found)) return
  const userId = found.startedBy
  const unavailable = whyUnavailable(env, orgId, userId)
  if (unavailable || !userId) return pauseWith(env, orgId, id, 'agent_unavailable', unavailable ?? 'no_person')
  const scope = await env.personScope({ orgId, projectId: found.projectId, userId })
  let runner: Promise<HistoryRunner> | null = null
  const r: Reading = {
    env,
    orgId,
    check: found,
    userId,
    job,
    readable: scope?.readable ?? null,
    inOrg: (name, fn) => env.db.withOrg(orgId, fn, { userId, name: `specs.rule_reasons.${name}` }),
    mine: async (tx) => {
      const now = await readCheck(tx, { id }, { lock: true })
      return seen(now) ? now : null
    },
    runner: () => (runner ??= historyRunner(env, { orgId, projectId: found.projectId, userId, scope }, 'specs.rule_reasons')),
  }
  const TURNS: Record<Exclude<Turn, 'over'>, (r: Reading) => Promise<Went>> = { tickets: readTickets, requests: readRequests, changes: readChanges, lines: readLines }
  const later = (why: string, at?: Date) => r.inOrg('gather_on', (tx) => queueGather(tx, found, `${why}:${job.jobId}`, at))
  try {
    for (;;) {
      const check = await r.inOrg('gather_turn', (tx) => readCheck(tx, { id }))
      if (!seen(check)) return
      r.check = check
      if (check.turn === 'over') break
      if ((await TURNS[check.turn](r)) === 'later') return void (await later('more'))
    }
    await rankRules(env, orgId, r.check, { userId })
    await r.inOrg('gathered', (tx) => queueWork(tx, id))
  } catch (err) {
    if (!(err instanceof RunnerCallError)) throw err
    const waits = notAnswered(err).state === 'starting'
    env.logger.info('Reasons of rules: the runner does not answer yet', { event: 'specs.rule_reasons.runner_waits', check_id: id, reason: err.reason, detail: err.detail, attempt: job.attempt })
    throw new RetryJobAt(new Date(env.now() + (waits ? STARTING_WAIT_MS : AGAIN_WAIT_MS)), 'The agent workspace does not answer yet')
  }
}

export function registerGather(registry: JobRegistry, envOf: () => RuleReasonsEnv): void {
  if (registry.has(RULE_REASONS_GATHER_JOB)) return
  registry.register(RULE_REASONS_GATHER_JOB, {
    samplePayload: { checkId: '00000000-0000-4000-8000-000000000001', reading: 1 },
    maxAttempts: GATHER_ATTEMPTS,
    async handler(payload, ctx) {
      if (ctx.orgId && typeof payload.checkId === 'string' && typeof payload.reading === 'number') await gather(envOf(), ctx.orgId, payload.checkId, payload.reading, ctx)
    },
  })
}
