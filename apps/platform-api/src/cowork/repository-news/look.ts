/**
 * AUT-3: a look at one part of a repository that tasks listen to: what is new there starts them. All that a task hears of a Git host comes this way.
 *
 * - **When:** at once after a message of the host (`signals.ts`), which says only that something happened; every 15 minutes where no message comes, and
 *   once an hour where they do, for the one that was lost. Many messages at once are one look.
 * - **Once:** a look says what is new by comparing with the last one, and the same event has the same key however often it is seen (`news.ts`). It
 *   starts the tasks first and keeps what it saw afterwards: a server that is killed in the middle is followed by one that sees the same again,
 *   and a key starts a task once. Of a pull request that is new it keeps the commit before: the next one may be there when the look is taken again.
 * - **For whom:** each trigger hears with the rights of the person who saved it, asked again at each event (`Access`), and only what happened since
 *   then. What only somebody without the right to write did starts nothing, unless the trigger allows it: a comment on an open repository
 *   can be anybody's.
 * - **When the host is away** the next look begins where the last one ended, for a day at most. What is older is left out, and the page says so.
 */
import type { OrgTx } from '@nexgile/db'
import { isRepositoryTrigger, type TaskRepositoryTrigger } from '@nexgile/platform-client'
import { githubEventMark } from '@nexgile/shared/threads/github-events'
import { unlessHalted } from '../../authz/halted.ts'
import type { JobRegistry } from '../../jobs/registry.ts'
import { getRepository, type RepositoryRow } from '../../modules/git/github/store.ts'
import { ownBranchesIn } from '../../modules/runners/watches.ts'
import { hostFailureOf, type HostFailure } from '../../specs/repo-sync/host-errors.ts'
import { commandIn } from '../commands/read.ts'
import { Access } from '../task-triggers/access.ts'
import { startTasks, tellNoWriteAccess, type Happened, type Hit } from '../task-triggers/event.ts'
import { checkOf, starts } from '../task-triggers/match.ts'
import { byMaker, listenersOf, type Listener } from '../task-triggers/store.ts'
import { isOn } from '../task-starts/env.ts'
import type { NewsEnv } from './env.ts'
import { matchRepository } from './match.ts'
import { isOfWriter, newsOfChecks, newsOfComments, newsOfDeployments, newsOfIssues, newsOfPulls, newsOfReleases, type IsOurs, type PullsSeen, type RepositoryEvent } from './news.ts'
import { calledAt, LOOK_LIMITS, NEWS_MAX, NEWS_PARTS, NoRightToRead, PART_OF, type NewsHost, type NewsPart, type NewsPerson } from './shape.ts'
import { dropLook, dueLooks, keepFailure, keepFirst, keepIdle, keepLook, takeLook, typesOf, type LookKey, type LookProblem, type LookRow } from './store.ts'

export const LOOK_JOB = 'cowork.repository_look'
export const LOOK_SWEEP_JOB = 'cowork.repository_look_sweep'

const SECOND_MS = 1_000
const MINUTE_MS = 60_000
const DAY_MS = 86_400_000
/** A look that takes longer than this was lost with its server. */
const LEASE_MS = 5 * MINUTE_MS
const QUIET_MS = LOOK_LIMITS.quietMinutes * MINUTE_MS
/** Where the host tells us of what happens. */
const TOLD_MS = LOOK_LIMITS.toldMinutes * MINUTE_MS
const HEARD_MS = DAY_MS
/** A host's lists may show a moment later what its message told. */
const AGAIN_MS = MINUTE_MS
/** So far a look reaches back behind the last one: a list can be behind by a moment. */
const OVERLAP_MS = 2 * MINUTE_MS
/** Keys that are kept for the next look: more than all lists of one look hold. */
const TOLD_MAX = 1_000
const FURTHEST_MS = LOOK_LIMITS.days * DAY_MS
/** Messages of a host within this time are one look. */
const TOGETHER_MS = 3 * SECOND_MS
/** Pull requests that are asked for one by one, and comments whose title is. */
const WHOLE_MAX = 30
/** People who are asked for in one look. */
const WRITERS_MAX = 50

/** What a look found. */
interface Read {
  events: RepositoryEvent[]
  seen: PullsSeen | null
  /** What is kept before it starts tasks (`newsOfPulls`). */
  first?: PullsSeen | null
  /** The lists were full: what is older than this was not in them. */
  cutAt: Date | null
}

const oldest = (items: ReadonlyArray<{ at: Date }>): Date | null => (items.length < NEWS_MAX ? null : new Date(Math.min(...items.map((i) => i.at.getTime()))))
const numberOf = (e: RepositoryEvent): number | null => (typeof e.fields.number === 'number' ? e.fields.number : null)

/** Asks the host, and says what is news. `wants`: whether anybody can hear this event at all, so that nothing is asked for in vain. */
export async function readNews(host: NewsHost, part: NewsPart, o: { since: Date; before: { at: Date; seen: PullsSeen } | null; hints: LookRow['hints']; mainBranch: string | null; types: ReadonlySet<string>; isOurBranch?: IsOurs; wants(e: RepositoryEvent): boolean }): Promise<Read> {
  const ours = o.isOurBranch ? { isOurBranch: o.isOurBranch } : {}
  switch (part) {
    case 'pulls': {
      const known = new Set(Object.entries(o.before?.seen ?? {}).flatMap(([number, one]) => (one.r ? [Number(number)] : [])))
      const pulls = await host.pulls(o.since, { reviews: o.types.has('review_given'), known, ...(o.hints.newest ? { newest: o.hints.newest } : {}) })
      const first = newsOfPulls({ pulls, before: o.before, ...ours })
      const asked = new Set(host.whole ? first.events.filter(o.wants).map(numberOf) : [])
      if (asked.size === 0) return { ...first, cutAt: null }
      let left = WHOLE_MAX
      const whole = await Promise.all(pulls.map((pull) => (asked.has(pull.number) && left-- > 0 ? host.whole!(pull) : pull)))
      return { events: newsOfPulls({ pulls: whole, before: o.before, ...ours }).events, seen: first.seen, first: first.first, cutAt: null }
    }
    case 'comments': {
      const comments = await host.comments(o.since, o.hints)
      const fresh = new Set(newsOfComments(comments).filter(o.wants).map((e) => e.key))
      let left = WHOLE_MAX
      const named = await Promise.all(
        comments.map(async (c) => (c.title === null && host.titleOf && fresh.has(newsOfComments([c])[0]?.key ?? '') && left-- > 0 ? { ...c, title: await host.titleOf(c.on, c.number) } : c)),
      )
      return { events: newsOfComments(named), seen: null, cutAt: oldest(comments) }
    }
    case 'checks': {
      const checks = await host.checks(o.since, o.hints)
      return { events: newsOfChecks(checks, o.mainBranch, o.isOurBranch), seen: null, cutAt: oldest(checks) }
    }
    case 'releases':
      return { events: newsOfReleases(await host.releases(o.since)), seen: null, cutAt: null }
    case 'deployments': {
      const deployments = await host.deployments(o.since, o.hints)
      return { events: newsOfDeployments(deployments), seen: null, cutAt: oldest(deployments) }
    }
    case 'issues':
      return { events: newsOfIssues(await host.issues(o.since, o.types.has('issue_labeled'))), seen: null, cutAt: null }
  }
}

const MARK: Readonly<Record<string, string>> = { gitlab: '!' }
/** `acme/shop !12: Fix the total`, `acme/shop: Tests: failed (main)`. */
function titleOf(e: RepositoryEvent, repository: Pick<RepositoryRow, 'fullName' | 'provider'>): string {
  const number = PART_OF[e.type] === 'checks' ? null : numberOf(e)
  const isPull = PART_OF[e.type] === 'pulls' || e.fields.on === 'pull_request'
  return `${repository.fullName}${number === null ? '' : ` ${isPull ? (MARK[repository.provider] ?? '#') : '#'}${number}`}: ${e.title}`
}
/** The event in the words in which a task knows it that looks at GitHub by itself (`githubTrigger`); null for one that only the platform sees. */
function markOf({ type, key, fields }: RepositoryEvent): string | null {
  const url = typeof fields.link === 'string' ? fields.link : null
  switch (type) {
    case 'pr_opened':
    case 'pr_updated':
    case 'pr_merged':
    case 'pr_draft':
      return githubEventMark(type, { url, number: Number(fields.number), commit: typeof fields.commit === 'string' ? fields.commit : null })
    case 'ci_finished':
      return githubEventMark(type, { run: key.slice('ci:'.length) })
    case 'release_published':
      return githubEventMark(type, { url, tag: String(fields.tag ?? '') })
    default:
      return null
  }
}

/** What a run gets: the same fields whatever the host is. */
export function eventOfRepository(e: RepositoryEvent, repository: Pick<RepositoryRow, 'id' | 'fullName' | 'provider'>): Happened {
  const { title: _title, ...fields } = e.fields
  return {
    key: `repository:${repository.id}:${e.key}`, type: e.type, subject: e.subject && `repository:${repository.id}:${e.subject}`.slice(0, 300), title: titleOf(e, repository),
    fields: { title: e.title, ...fields, repository: repository.fullName, host: repository.provider }, mark: repository.provider === 'github' ? markOf(e) : null, chainDepth: 0, by: null,
  }
}

const heardBy = (listener: Pick<Listener, 'since' | 'trigger'>, e: RepositoryEvent): boolean =>
  // a host's moments may have no fractions of a second
  listener.trigger.type === e.type && e.at.getTime() >= Math.floor(listener.since.getTime() / SECOND_MS) * SECOND_MS

/** As it happened: the hosts' lists begin with the newest, and a task that may run only so often an hour takes what came first. */
const inOrder = (events: readonly RepositoryEvent[]): RepositoryEvent[] => [...events].reverse().sort((a, b) => a.at.getTime() - b.at.getTime())

/** What the next look will read again, by its key. */
const toldOf = (events: readonly RepositoryEvent[], since: Date): string[] => [...new Set(events.filter((e) => e.at >= since).map((e) => e.key))].slice(-TOLD_MAX)

/** The triggers that these events start, and those that only the missing right to write holds back. */
async function hitsOf(env: NewsEnv, tx: OrgTx, listeners: readonly Listener[], repositoryId: string, events: readonly RepositoryEvent[]): Promise<Array<{ hit: Hit; of: RepositoryEvent }>> {
  const out: Array<{ hit: Hit; of: RepositoryEvent }> = []
  const repository = await getRepository(tx, repositoryId)
  if (!repository) return out
  for (const [userId, theirs] of byMaker(listeners)) {
    const access = new Access(tx, env, userId)
    for (const listener of theirs) {
      const heard = events.filter((e) => heardBy(listener, e))
      if (heard.length === 0 || (await access.problem(listener.trigger)) !== null) continue
      for (const e of heard) {
        const checks = matchRepository((listener.trigger as TaskRepositoryTrigger).filters, e.values)
        // the host too, so that the page can say it in that host's words
        if (starts(checks)) out.push({ of: e, hit: { listener, event: eventOfRepository(e, repository), why: [checkOf('host', [repository.provider]), ...checks.matched] } })
      }
    }
  }
  return out
}

/** Whether whoever did it may write to the repository. Only they may, by the kind of the event, or the host says so; a program never counts as a person who may. */
class Writers {
  private readonly known = new Map<string, Promise<boolean | null>>()
  constructor(
    private readonly ask: (person: NewsPerson) => Promise<boolean | null>,
    private readonly warn: (err: unknown) => void,
  ) {}
  async may(e: RepositoryEvent): Promise<boolean> {
    return e.isByWriter === true || isOfWriter(e, await this.told(e.by))
  }

  /** Null: nobody can say it. */
  private told(who: NewsPerson | null): Promise<boolean | null> {
    const key = who?.id ?? who?.login
    if (!who || !key || who.isProgram) return Promise.resolve(false)
    const known = this.known.get(key)
    if (known) return known
    const asked =
      this.known.size >= WRITERS_MAX
        ? Promise.resolve(false)
        : this.ask(who).catch(
            (err) => {
              // away is not "no": the look is taken again
              const failure = hostFailureOf(err)
              if (!failure || failure.kind === 'rate_limited' || failure.kind === 'unavailable') throw err
              this.warn(err)
              return null
            },
          )
    this.known.set(key, asked)
    return asked
  }
}

const isCommand = (e: RepositoryEvent): boolean => e.type === 'comment_written' && e.values.on === 'pull_request' && commandIn(e.values.text) !== null

const PROBLEM_OF: Readonly<Record<HostFailure['kind'], LookProblem>> = { rate_limited: 'limited', unavailable: 'away', scope: 'refused', gone: 'gone', access: 'refused', suspended: 'refused', removed: 'refused' }

export interface Looked {
  outcome: 'taken' | 'dropped' | 'idle' | 'looked' | 'failed'
  events: number
  started: number
}
const none = (outcome: Looked['outcome']): Looked => ({ outcome, events: 0, started: 0 })

export async function lookAt(env: NewsEnv, orgId: string, key: LookKey): Promise<Looked> {
  const begin = new Date(env.now())
  const types = typesOf(key.part)
  // CTL-5: it hears for whoever made the trigger, who has to be able to read the repository still
  if (await env.rights.byPerson(orgId)) {
    const makers = byMaker(await env.db.withOrg(orgId, (tx) => listenersOf(tx, [key.repositoryId], types), { name: 'cowork.repository_look_makers' }))
    for (const [userId] of makers) await env.rights.beforeWork({ orgId, userId }, { repositoryIds: [key.repositoryId] })
  }
  const taken = await env.db.withOrg(
    orgId,
    async (tx) => {
      const row = await takeLook(tx, key, begin, new Date(begin.getTime() + LEASE_MS))
      if (!row) return 'taken'
      if (await dropLook(tx, key)) return 'dropped'
      const repository = await getRepository(tx, key.repositoryId)
      const listeners: Listener[] = []
      for (const [userId, theirs] of byMaker(await listenersOf(tx, [key.repositoryId], types))) {
        if (!isOn(env, orgId, userId)) continue
        const access = new Access(tx, env, userId)
        for (const one of theirs) if (isRepositoryTrigger(one.trigger) && (await access.problem(one.trigger)) === null) listeners.push(one)
      }
      if (listeners.length === 0 || !repository) {
        await keepIdle(tx, key, new Date(begin.getTime() + QUIET_MS / 3), begin)
        return 'idle'
      }
      return { row, repository, listeners, isOurBranch: await ownBranchesIn(tx, repository) }
    },
    { name: 'cowork.repository_look' },
  )
  if (typeof taken === 'string') return none(taken)
  const { row, repository, listeners, isOurBranch } = taken
  const furthest = begin.getTime() - FURTHEST_MS
  const since = new Date(Math.max(row.lookedAt.getTime() - OVERLAP_MS, furthest))
  // a change that has no time of its own is told of only when the last look is near
  const before = row.seen ? { at: row.lookedAt, seen: row.seen } : null
  try {
    const host = await env.newsHost(orgId, repository)
    if (!host) {
      await env.db.withOrg(orgId, (tx) => keepIdle(tx, key, new Date(begin.getTime() + QUIET_MS), begin), { name: 'cowork.repository_look' })
      return none('idle')
    }
    // what the last look decided is decided: it is in this one's list once more
    const told = new Set(row.told)
    const wants = (e: RepositoryEvent): boolean => !told.has(e.key) && listeners.some((l) => heardBy(l, e))
    const read = await readNews(host, key.part, { since, before, hints: row.hints, mainBranch: repository.defaultBranch, types: new Set(listeners.map((l) => l.trigger.type)), isOurBranch, wants })
    const heard = inOrder(read.events.filter((e) => e.at >= since && wants(e)))
    // a command to us is a task by itself
    const events = heard.some(isCommand) && (await env.takesCommands(orgId, key.repositoryId)) ? heard.filter((e) => !isCommand(e)) : heard
    const found = events.length === 0 ? [] : await env.db.withOrg(orgId, (tx) => hitsOf(env, tx, listeners, key.repositoryId, events), { name: 'cowork.repository_news' })
    const writers = new Writers(
      (person) => env.mayWrite(orgId, repository, person),
      (err) => env.logger.warn('A Git host did not say who may write', { event: 'repository_news.writer', org_id: orgId, repository_id: key.repositoryId, err }),
    )
    const [hits, refused]: [Hit[], Array<{ hit: Hit; of: RepositoryEvent }>] = [[], []]
    for (const one of found) {
      if (!(one.hit.listener.trigger as TaskRepositoryTrigger).requireWriteAccess || (await writers.may(one.of))) hits.push(one.hit)
      else refused.push(one)
    }
    if (hits.length > 0 && read.first) await env.db.withOrg(orgId, (tx) => keepFirst(tx, key, { lookedAt: row.lookedAt, seen: read.first! }), { name: 'cowork.repository_look' })
    const started = await startTasks(env, orgId, hits)
    for (const { hit, of } of refused) await tellNoWriteAccess(env, orgId, { ...hit, why: [...hit.why, checkOf('requireWriteAccess', [calledAt(of.by)])] }, `${key.repositoryId}:${of.by?.id ?? of.by?.login ?? '?'}`)
    const isTold = row.heardAt !== null && begin.getTime() - row.heardAt.getTime() < HEARD_MS
    // a message came, and the list does not show it yet
    const isBehind = row.askedAt !== null && row.askedAt > row.lookedAt && isTold && started === 0
    const cut = read.cutAt && read.cutAt > since ? read.cutAt : null
    const missed = row.lookedAt.getTime() < furthest ? { from: row.lookedAt, to: new Date(furthest) } : cut ? { from: since, to: cut } : null
    const nextLookAt = new Date(begin.getTime() + (isBehind ? AGAIN_MS : isTold ? TOLD_MS : QUIET_MS))
    const again = await env.db.withOrg(
      orgId,
      async (tx) => {
        const more = await keepLook(tx, key, { lookedAt: begin, seen: read.seen, told: toldOf(read.events, new Date(begin.getTime() - OVERLAP_MS)), nextLookAt, missed }, new Date(env.now()))
        if (more) await planLook(tx, env, key, env.now())
        return more
      },
      { name: 'cowork.repository_look' },
    )
    env.logger.info('A repository was looked at for tasks', { event: 'repository_news.looked', org_id: orgId, repository_id: key.repositoryId, part: key.part, provider: repository.provider, events: events.length, started, refused: refused.length, ...(missed ? { missed: true } : {}), ...(again ? { again } : {}) })
    return { outcome: 'looked', events: events.length, started }
  } catch (err) {
    const failure = hostFailureOf(err)
    const about = err instanceof NoRightToRead ? err.right : failure?.kind === 'scope' ? failure.scope : null
    const problem = err instanceof NoRightToRead ? 'refused' : failure ? PROBLEM_OF[failure.kind] : 'away'
    const now = env.now()
    const wait = problem === 'refused' || problem === 'gone' ? TOLD_MS : Math.min(TOLD_MS, MINUTE_MS * 2 ** Math.min(row.failures, 6))
    const retryAt = failure && 'retryAt' in failure ? (failure.retryAt ?? 0) : 0
    await env.db.withOrg(orgId, (tx) => keepFailure(tx, key, { problem, about, nextLookAt: new Date(Math.max(now + wait, Math.min(retryAt, now + DAY_MS))) }, new Date(now)), { name: 'cowork.repository_look' })
    env.logger[failure || about ? 'warn' : 'error']('A look at a repository for tasks failed', { event: 'repository_news.failed', org_id: orgId, repository_id: key.repositoryId, part: key.part, provider: repository.provider, kind: failure?.kind ?? 'unknown', status: failure?.status ?? null, ...(failure ? {} : { err }) })
    return none('failed')
  }
}

/** Has the look taken in a moment; those that ask within the same few seconds are one job. */
export async function planLook(tx: OrgTx, env: Pick<NewsEnv, 'queue'>, { repositoryId, part }: LookKey, now: number): Promise<void> {
  const slot = Math.floor(now / TOGETHER_MS) + 1
  await env.queue.enqueue({ kind: LOOK_JOB, payload: { repositoryId, part }, runAt: new Date(slot * TOGETHER_MS), maxAttempts: 3, dedupeKey: `repository-look:${repositoryId}:${part}:${slot}` }, tx)
}

/** The looks whose time has come: those of a clock, those that failed, and those whose server is gone. */
export async function sweepLooks(env: NewsEnv): Promise<number> {
  const due = await dueLooks(env.db, new Date(env.now()))
  for (const { orgId, ...key } of due) await env.db.withOrg(orgId, (tx) => planLook(tx, env, key, env.now()), { name: 'cowork.repository_look_plan' })
  return due.length
}

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/
export function registerLookJobs(registry: JobRegistry, envOf: () => NewsEnv): void {
  registry.register(LOOK_JOB, {
    samplePayload: { repositoryId: '01a2273d-97a2-7000-9e62-918f72541c98', part: 'pulls' },
    maxAttempts: 3,
    handler: unlessHalted(async (payload, ctx) => {
      const part = NEWS_PARTS.find((one) => one === payload.part)
      if (!ctx.orgId || typeof payload.repositoryId !== 'string' || !UUID.test(payload.repositoryId) || !part) throw new Error(`${LOOK_JOB} needs the job's organisation, a repository and what to look at`)
      await lookAt(envOf(), ctx.orgId, { repositoryId: payload.repositoryId, part })
    }),
  })
  registry.register(LOOK_SWEEP_JOB, {
    samplePayload: {},
    maxAttempts: 1,
    schedule: { everySeconds: 60 },
    async handler(_payload, ctx) {
      const due = await sweepLooks(envOf())
      if (due > 0) ctx.log.info('Repositories are looked at for tasks', { event: 'repository_news.swept', looks: due })
    },
  })
}
