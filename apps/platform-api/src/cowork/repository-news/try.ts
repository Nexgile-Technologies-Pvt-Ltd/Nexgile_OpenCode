/**
 * AUT-3, "Try with the last one" for an event of a repository: the host is asked now for its newest one of that kind, whoever did it and whenever, and
 * the page says which filters it would have matched. Nothing is started and nothing is kept. New commits and a draft have no time of their own at a
 * host, so the newest pull request that is open stands in for them.
 */
import { partsOf, TRIGGER_CATALOGUE, type RepositoryEventType, type TaskTriggerOf, type TaskTriggerTried } from '@nexgile/platform-client'
import type { RepositoryRow } from '../../modules/git/github/store.ts'
import { hostUnavailable } from '../../specs/repo-sync/host-refusals.ts'
import type { EventFields } from '../task-triggers/event.ts'
import { checkOf } from '../task-triggers/match.ts'
import { answerOf, exampleOf } from '../task-triggers/try.ts'
import type { NewsEnv } from './env.ts'
import { eventOfRepository, readNews } from './look.ts'
import { matchRepository } from './match.ts'
import { isOfWriter, type PullsSeen, type RepositoryEvent } from './news.ts'
import { calledAt, NO_HINTS, PART_OF, type NewsHost, type NewsPart, type PullNow } from './shape.ts'

export type RepositoryTriggerOf = TaskTriggerOf<RepositoryEventType>

const DAY_MS = 86_400_000
/** So far back an event is looked for. */
const TRIED_DAYS = 90
/** What is asked for one by one. */
const NEWEST = 5
/** A person waits for the answer. */
const WAIT_MS = 20_000

/** Azure DevOps does not say when a pull request was changed. */
const lastMoved = (p: PullNow): number => Math.max(p.changedAt?.getTime() ?? 0, p.openedAt?.getTime() ?? 0)

/** The newest event of the kind at the host. `isMade`: it is what the newest pull request would say, not something that has a time. */
export async function newestOf(host: NewsHost, type: RepositoryEventType, mainBranch: string | null, now: number): Promise<{ event: RepositoryEvent; isMade: boolean } | null> {
  const part: NewsPart = PART_OF[type]
  const since = new Date(now - TRIED_DAYS * DAY_MS)
  const read = async (before: { at: Date; seen: PullsSeen } | null, from = host) =>
    (await readNews(from, part, { since, before, hints: { ...NO_HINTS, newest: NEWEST }, mainBranch, types: new Set([type]), wants: (e) => e.type === type })).events.filter((e) => e.type === type)
  const events = (await read(null)).sort((a, b) => b.at.getTime() - a.at.getTime())
  if (events[0]) return { event: events[0], isMade: false }
  if (part !== 'pulls' || type === 'pr_opened' || type === 'pr_merged') return null
  // as if the last look had seen another commit, one that no commit begins with, and nobody's word
  const pulls = (await host.pulls(since, { reviews: type === 'review_given', newest: NEWEST })).filter((p) => p.state === 'open').sort((a, b) => lastMoved(b) - lastMoved(a) || b.number - a.number)
  const before = { at: since, seen: Object.fromEntries(pulls.map((p) => [String(p.number), { s: '-', d: false, r: {} }])) }
  const [event] = await read(before, { ...host, pulls: async () => pulls })
  return event ? { event, isMade: true } : null
}

export async function tryRepository(env: NewsEnv, orgId: string, repository: RepositoryRow, trigger: RepositoryTriggerOf): Promise<TaskTriggerTried> {
  const example = (): TaskTriggerTried => {
    const fields: EventFields = { ...exampleOf(trigger), repository: repository.fullName, host: repository.provider }
    // with what the person asks for
    for (const { field, op, value } of trigger.filters) if (typeof fields[field] === 'string' && op !== 'not_one_of' && op !== 'pattern') fields[field] = op === 'one_of' ? (partsOf(value)[0] ?? value) : value
    return answerOf('example', null, String(fields.title ?? TRIGGER_CATALOGUE[trigger.type].words), { matched: [], missed: [] }, { type: trigger.type, fields })
  }
  try {
    const host = await env.newsHost(orgId, repository)
    if (!host) return example()
    let timer: Timer | undefined
    const late = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(Object.assign(new Error('the host did not answer in time'), { name: 'TimeoutError' })), WAIT_MS)
    })
    try {
      const found = await Promise.race([newestOf(host, trigger.type, repository.defaultBranch, env.now()), late])
      if (!found) return example()
      const { event, isMade } = found
      const checks = matchRepository(trigger.filters, event.values)
      // what only people who may write can do names nobody
      if (trigger.requireWriteAccess && event.isByWriter === true) checks.matched.push(checkOf('requireWriteAccess', []))
      else if (trigger.requireWriteAccess) {
        const may = event.by && !event.by.isProgram ? await Promise.race([env.mayWrite(orgId, repository, event.by), late]) : false
        checks[isOfWriter(event, may) ? 'matched' : 'missed'].push(checkOf('requireWriteAccess', [calledAt(event.by)]))
      }
      const happened = eventOfRepository(event, repository)
      return answerOf('event', isMade ? null : event.at, happened.title, checks, happened)
    } finally {
      clearTimeout(timer)
    }
  } catch (err) {
    return hostUnavailable(err, env.now())
  }
}
