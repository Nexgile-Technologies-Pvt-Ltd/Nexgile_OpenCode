/**
 * QAL-1: what GitHub could not deliver. GitHub sends each webhook once: while platform-api or its network is down, a push, a merged pull
 * request and an uninstalled App are lost, unless somebody asks for them again ("GitHub does not automatically redeliver failed deliveries",
 * https://docs.github.com/en/webhooks/using-webhooks/automatically-redelivering-failed-deliveries-for-a-github-app-webhook). A person did
 * that by hand, one by one, in the App's settings.
 *
 * `github.deliveries.lost`, every three minutes (worker role), with the App's own JWT. Within five minutes after an outage everything is there again
 * (LST-4): a run costs two calls of the App's 5,000 an hour.
 *
 * - It reads what failed in the last `LOOK_BACK_MS` (GitHub keeps three days) and everything since the last run that ended, because GitHub's
 *   list of failures is by the status of an answer, and there is not always one.
 * - A delivery is lost when none of its attempts was answered with 2xx or 3xx and it is not in `webhook_deliveries` (GitHub waits ten seconds: it
 *   may have arrived all the same). One whose body platform-api refused is not asked for again: the answer would be the same.
 * - Of the events of an installation (suspended, given back) only the last says how it is now.
 * - The oldest goes first, at most `LOST_AT_ONCE` in a run, the rest a minute later. While the newest delivery of all failed too, only one is asked
 *   for, to see whether the way is open; when it arrives, the others follow a minute later.
 * - One that fails again waits longer each time, and is given up after `ATTEMPTS`.
 *
 * A repository's event that comes late says how it was then. So the list of each installation concerned is read again after them (sync.ts).
 *
 * Log: `github_deliveries_asked_again` with counts; `github_webhooks_total{outcome="asked_again"}`.
 */
import type { Db } from '@nexgile/db'
import { RetryJobAt, type JobContext, type JobRegistry } from '../../../jobs/registry.ts'
import type { GitServices } from '../index.ts'
import type { AppJwtSigner } from './app-jwt.ts'
import { GitHubAuthError, GitHubNotFoundError, GitHubRateLimitError, GitHubRequestError, nextLink } from './client.ts'
import { deliveriesArrived, installationForWebhook, lastRunOf } from './store.ts'
import { enqueueSync } from './sync.ts'
import { eventLabel } from './webhooks.ts'

export const LOST_DELIVERIES_JOB = 'github.deliveries.lost'
export const LOST_DELIVERIES_EVERY_SECONDS = 3 * 60
/** An hour less than GitHub keeps them. */
const LOOK_BACK_MS = 71 * 3_600_000
/** The end of one run and the start of the next overlap. */
const OVERLAP_MS = 5 * 60_000
/** Pages of 100 that each of the two lists is followed for. */
const PAGES = 50
export const LOST_AT_ONCE = 100
/** The last one is some 36 hours after the first. */
const ATTEMPTS = 12
/** How long one that failed twice waits, doubled each time. */
const WAIT_MS = LOST_DELIVERIES_EVERY_SECONDS * 1_000
const WAIT_MAX_MS = 12 * 3_600_000
const SOON_MS = 60_000
/** By then what was sent again is worked on. */
const SYNC_AFTER_MS = 3 * 60_000
/** What platform-api itself answers to a body that it will not take. A wrong signature is none of these: its secret may be put right. */
const REFUSED = new Set([400, 413])

/** One attempt, as GitHub lists it. */
export interface DeliveryAttempt {
  id: string
  guid: string
  at: number
  isOk: boolean
  status: number
  event: string
  action: string | null
  installation: string | null
}

const text = (v: unknown, max: number): string | null => (typeof v === 'string' && v.length > 0 && v.length <= max ? v : null)
const whole = (v: unknown): string | null => (typeof v === 'number' && Number.isSafeInteger(v) && v > 0 ? String(v) : null)

export function attemptOf(v: unknown): DeliveryAttempt | null {
  const o = (v ?? {}) as Record<string, unknown>
  const id = whole(o.id)
  const guid = text(o.guid, 100)
  const event = text(o.event, 100)
  const at = typeof o.delivered_at === 'string' ? Date.parse(o.delivered_at) : Number.NaN
  if (!id || !guid || !event || Number.isNaN(at)) return null
  const status = typeof o.status_code === 'number' ? o.status_code : 0
  return { id, guid, event, at, status, isOk: status >= 200 && status < 400, action: text(o.action, 100), installation: whole(o.installation_id) }
}

export interface Lost {
  /** To ask for now, the oldest first, each by its last attempt. */
  ask: DeliveryAttempt[]
  /** Worth another look in a minute: more wait than are asked for now, unless one that was asked for has just failed again. */
  goesOn: boolean
}

/** GitHub says the second only: of two in one second the later one has the higher id. */
const inOrder = (a: DeliveryAttempt, b: DeliveryAttempt): number => a.at - b.at || Number(a.id) - Number(b.id)

/** Which deliveries to ask for again now. Pure. */
export function lostOf(attempts: readonly DeliveryAttempt[], arrived: ReadonlySet<string>, now: number): Lost {
  const byGuid = new Map<string, DeliveryAttempt[]>()
  const seen = new Set<string>()
  for (const a of attempts) {
    if (seen.has(a.id)) continue
    seen.add(a.id)
    byGuid.set(a.guid, [...(byGuid.get(a.guid) ?? []), a])
  }
  const sent = [...byGuid.values()].map((all) => {
    const sorted = [...all].sort(inOrder)
    return { first: sorted[0]!, last: sorted.at(-1)!, tries: sorted.length, isOk: sorted.some((a) => a.isOk) || arrived.has(sorted[0]!.guid) }
  })
  sent.sort((a, b) => inOrder(a.first, b.first))
  const lastOfInstallation = new Map(sent.flatMap(({ first }) => (first.event === 'installation' && first.installation ? [[first.installation, first.guid] as const] : [])))
  const due = sent.filter(({ first, last, tries, isOk }) => {
    if (isOk || REFUSED.has(last.status) || tries >= ATTEMPTS) return false
    if (first.event === 'installation' && first.installation && first.guid !== lastOfInstallation.get(first.installation)) return false
    return tries === 1 || last.at + Math.min(WAIT_MAX_MS, WAIT_MS * 2 ** (tries - 2)) <= now
  })
  const newest = attempts.reduce<DeliveryAttempt | null>((best, a) => (best === null || inOrder(a, best) > 0 ? a : best), null)
  const isOpen = newest === null || newest.isOk || REFUSED.has(newest.status) || arrived.has(newest.guid)
  const ask = due.slice(0, isOpen ? LOST_AT_ONCE : 1).map(({ last }) => last)
  const hasJustFailedAgain = !isOpen && (byGuid.get(newest!.guid)?.length ?? 0) > 1
  return { ask, goesOn: due.length > ask.length && !hasJustFailedAgain }
}

/** The attempts since `since`, newest first. */
async function listed(git: GitServices, signer: AppJwtSigner, since: number, status?: 'failure'): Promise<DeliveryAttempt[]> {
  const out: DeliveryAttempt[] = []
  let next: string | null = null
  for (let page = 0; page < PAGES; page++) {
    const res = await git.client.request<unknown>({
      endpoint: 'app.hook.deliveries',
      path: next ?? '/app/hook/deliveries',
      ...(next === null ? { query: { per_page: 100, status } } : {}),
      auth: await signer.auth(),
      rateLimitKey: 'app',
    })
    const items = (Array.isArray(res.data) ? res.data : []).map(attemptOf).filter((a): a is DeliveryAttempt => a !== null)
    out.push(...items.filter((a) => a.at >= since))
    next = nextLink(res.headers.get('link'))
    if (next === null || items.some((a) => a.at < since)) break
  }
  return out
}

export interface AskedAgain {
  /** Deliveries that GitHub was asked to send again. */
  asked: number
  /** Whether more wait. */
  goesOn: boolean
}

/** Asks GitHub once for what was lost. */
export async function askForLost(git: GitServices, db: Db, now: () => Date): Promise<AskedAgain> {
  const { signer } = git.requireApp()
  const at = now().getTime()
  const oldest = at - LOOK_BACK_MS
  const lastRun = await lastRunOf(db, LOST_DELIVERIES_JOB)
  const attempts = [...(await listed(git, signer, Math.max(oldest, (lastRun?.getTime() ?? 0) - OVERLAP_MS))), ...(await listed(git, signer, oldest, 'failure'))]
  const failed = [...new Set(attempts.filter((a) => !a.isOk).map((a) => a.guid))]
  if (failed.length === 0) return { asked: 0, goesOn: false }
  const { ask, goesOn } = lostOf(attempts, await deliveriesArrived(db, 'github', failed), at)
  const installations = new Set<string>()
  let asked = 0
  let stopped = false
  for (const a of ask) {
    try {
      await git.client.request({ endpoint: 'app.hook.redeliver', method: 'POST', path: `/app/hook/deliveries/${a.id}/attempts`, auth: await signer.auth(), rateLimitKey: 'app' })
    } catch (err) {
      // GitHub does not have this one any more; the others may still be there
      if (err instanceof GitHubNotFoundError || (err instanceof GitHubRequestError && !err.retryable)) continue
      if (asked === 0) throw err
      stopped = true
      break
    }
    asked += 1
    git.metrics.githubWebhooks.inc({ event: eventLabel(a.event), outcome: 'asked_again' })
    if (a.installation) installations.add(a.installation)
  }
  for (const externalId of installations) {
    const inst = await installationForWebhook(db, 'github', externalId)
    if (inst) await enqueueSync(git, inst.orgId, inst.id, 'webhook', `lost:${Math.floor(at / SOON_MS)}`, undefined, new Date(at + SYNC_AFTER_MS))
  }
  return { asked, goesOn: asked > 0 && (stopped || goesOn) }
}

/** Registers the job (worker role). Without the GitHub App it does nothing. */
export function registerLostDeliveries(registry: JobRegistry, git: GitServices): void {
  if (registry.has(LOST_DELIVERIES_JOB)) return
  registry.register(LOST_DELIVERIES_JOB, {
    samplePayload: {},
    schedule: { everySeconds: LOST_DELIVERIES_EVERY_SECONDS },
    maxAttempts: 3,
    async handler(_payload, ctx: JobContext) {
      if (!git.app) return
      let result: AskedAgain
      try {
        result = await askForLost(git, ctx.db, ctx.now)
      } catch (err) {
        if (err instanceof GitHubRateLimitError) throw new RetryJobAt(new Date(err.resetAt), 'GitHub asks to wait')
        // a GitHub of one's own that is too old for it, or an App whose key is refused: the sync finds what it can
        if (err instanceof GitHubNotFoundError || err instanceof GitHubAuthError) {
          ctx.log.warn('GitHub does not say which webhooks it could not deliver', { event: 'github_deliveries_unknown', endpoint: err.endpoint, status: err.status })
          return
        }
        throw err
      }
      if (result.asked > 0) ctx.log.info('GitHub was asked for webhooks again that did not arrive', { event: 'github_deliveries_asked_again', ...result })
      if (result.goesOn) {
        const at = new Date(ctx.now().getTime() + SOON_MS)
        await ctx.queue.enqueue({ kind: LOST_DELIVERIES_JOB, payload: {}, runAt: at, dedupeKey: `${LOST_DELIVERIES_JOB}:again:${Math.floor(at.getTime() / SOON_MS)}` })
      }
    },
  })
}
