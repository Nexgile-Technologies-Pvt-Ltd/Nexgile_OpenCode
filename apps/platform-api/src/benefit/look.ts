/**
 * Reads the pull requests of one repository from its Git host once a day (CTL-11, docs/cloud/benefit.md, "Once a day"): which are open, which
 * were merged or closed since the last look, and each one that ended once by itself, with its commits. So a day on which nothing ran, or on which the host did not
 * answer, is made up for by the next look, with the same numbers. Nothing here writes at a host.
 */
import type { OrgTx } from '@nexgile/db'
import { problemOf } from '../pull-requests/read.ts'
import { repositoryById, type RepositoryRow } from '../pull-requests/store.ts'
import { parseDay, startOfDay } from '../modules/usage/local-days.ts'
import type { BenefitEnv } from './env.ts'
import { COMMITS_MAX, readFact, openFact, type RequestFact } from './facts.ts'
import * as store from './store.ts'

const SECOND = 1_000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE
/** A list of the host may be behind, and its clock may be another one. */
const OVERLAP_MS = HOUR
/** More than this in one repository since the last look is more than anybody merges; the ones that changed last are read. */
const ENDED_MAX = 20_000
const OPEN_MAX = 2_000
const REQUESTS_AT_ONCE = 4
const AGAIN_MS = { away: 10 * MINUTE, limited: 15 * MINUTE, refused: 6 * HOUR, scope: 6 * HOUR, gone: 6 * HOUR } as const
const LONGEST_WAIT_MS = 6 * HOUR

async function each<T>(items: readonly T[], atOnce: number, run: (item: T) => Promise<void>): Promise<void> {
  const left = [...items]
  await Promise.all(Array.from({ length: Math.min(atOnce, left.length) }, async () => {
    for (let item = left.shift(); item !== undefined; item = left.shift()) await run(item)
  }))
}

/** False: there was no time for all of it, and the next run goes on. */
async function read(env: BenefitEnv, orgId: string, repository: RepositoryRow, due: store.DueRepository, o: { from: string; timeZone: string }, isOver: () => boolean): Promise<boolean> {
  const inOrg = <T>(name: string, run: (tx: OrgTx) => Promise<T>) => env.db.withOrg(orgId, run, { name: `benefit.${name}` })
  const began = new Date(env.now())
  const goesOn = due.lookedAt !== null && due.lookedFrom !== null && due.lookedFrom <= o.from
  const since = goesOn ? new Date(due.lookedAt!.getTime() - OVERLAP_MS) : startOfDay(parseDay(o.from), o.timeZone)
  const host = env.requests(orgId, repository)
  const linked = repository.provider === 'github' ? await store.linkedAtGitHub(env.db, orgId) : new Map<string, string>()
  // The open ones first: one that is merged between two of these questions is in one of the lists at least
  const open = await host.openRequests(OPEN_MAX)
  const merged = await host.endedRequests('merged', since, ENDED_MAX)
  const closed = await host.endedRequests('closed', since, ENDED_MAX)
  if (merged.isMore || closed.isMore) env.log.warn('More pull requests ended in a repository than are read', { event: 'benefit.cut', org_id: orgId, repository_id: repository.id })
  const at = new Date(env.now())
  const ended = new Set([...merged.numbers, ...closed.numbers])
  const numbers = await inOrg('look_list', async (tx) => {
    const known = await store.knownStates(tx, repository.id)
    const isNew = open.items.filter((r) => known.get(r.number) !== 'open' && !ended.has(r.number))
    const threads = await store.knownThreads(tx, repository.id, isNew)
    const personOf = await store.peopleAt(tx, repository, isNew.flatMap((r) => r.author ?? []), linked)
    const facts = isNew.map((r) => withPerson(openFact(r, threads.get(r.number) ?? null, env.botLogin), personOf(r.author)))
    await store.saveFacts(tx, repository.id, facts.flatMap((f) => f ?? []), at)
    const isOpen = new Set(open.items.map((r) => r.number))
    return [
      ...merged.numbers.filter((n) => known.get(n) !== 'merged'),
      ...closed.numbers.filter((n) => known.get(n) !== 'closed' && !merged.numbers.includes(n)),
      // one that a list does not say enough of: when it was opened, or which thread made it
      ...isNew.filter((_, i) => facts[i] === null || (facts[i]!.madeBy === 'agent' && facts[i]!.threads.length === 0)).map((r) => r.number),
      // it was open, and is in no list: it was deleted, or went to its end before the time that was asked for
      ...(open.isMore ? [] : [...known].flatMap(([n, state]) => (state === 'open' && !isOpen.has(n) && !ended.has(n) ? [n] : []))),
    ]
  })
  let done = 0
  await each(numbers, REQUESTS_AT_ONCE, async (number) => {
    if (isOver()) return
    const request = await host.requestToRead(number)
    if (!request) await inOrg('forget', (tx) => store.forgetRequest(tx, repository.id, number))
    else {
      const known = await inOrg('look_thread', async (tx) => ({
        thread: (await store.knownThreads(tx, repository.id, [request])).get(number) ?? null,
        userId: (await store.peopleAt(tx, repository, request.author ? [request.author] : [], linked))(request.author),
      }))
      const made = openFact(request, known.thread, env.botLogin)
      const wantsCommits = request.state === 'merged' || made?.madeBy === 'agent'
      const commits = wantsCommits ? await host.commitsToRead(number, COMMITS_MAX, true) : null
      const fact = withPerson(readFact(request, commits, { fullName: repository.fullName, known: known.thread, botLogin: env.botLogin }), known.userId)
      if (fact) await inOrg('look_one', (tx) => store.saveFacts(tx, repository.id, [fact], new Date(env.now())))
    }
    done += 1
  })
  if (done < numbers.length) return false
  await inOrg('looked', (tx) => store.looked(tx, repository.id, { at: began, from: goesOn ? due.lookedFrom! : o.from }))
  return true
}

/** Who opened it counts only where no agent did: an agent works for somebody whom the platform knows better than the host. */
const withPerson = (fact: RequestFact | null, userId: string | null): RequestFact | null => (fact?.madeBy === 'person' ? { ...fact, userId } : fact)

export async function lookAt(env: BenefitEnv, orgId: string, due: store.DueRepository, o: { from: string; timeZone: string }, isOver: () => boolean): Promise<boolean> {
  const repository = await env.db.withOrg(orgId, (tx) => repositoryById(tx, due.id, env.gitHubUrl), { name: 'benefit.repository' })
  // its connection went in this moment
  if (!repository) return true
  try {
    return await read(env, orgId, repository, due, o, isOver)
  } catch (err) {
    const found = problemOf(err)
    // something of ours went wrong, not the host
    if (!found) throw err
    const now = env.now()
    const wait = found.retryAt ? Math.min(Math.max(found.retryAt - now, 5 * SECOND), LONGEST_WAIT_MS) : AGAIN_MS[found.problem]
    await env.db.withOrg(orgId, (tx) => store.notLooked(tx, repository.id, found.problem, new Date(now + wait)), { name: 'benefit.not_looked' })
    env.log.warn('The pull requests of a repository were not read for the numbers', { event: 'benefit.not_read', org_id: orgId, repository_id: repository.id, problem: found.problem, error: err instanceof Error ? err.name : 'unknown' })
    return true
  }
}
