/**
 * Bitbucket's webhooks (RPO-4, #973), received at `POST /api/v1/webhooks/bitbucket/:installationId` as `host-webhooks.ts`
 * says; the job is `bitbucket.webhook`.
 *
 * Bitbucket signs each request with the secret that the webhook was made with: `X-Hub-Signature: sha256=<hex>`, the
 * HMAC-SHA256 of the raw body ("Manage webhooks", read on 2026-12-23). So the body is read first, up to the route's limit,
 * and the secret itself is stored, encrypted. The request is named by `X-Request-UUID` (Cloud) or `X-Request-Id` (Data Center),
 * the event by `X-Event-Key`.
 *
 * Bitbucket sends a request that is not answered within 10 seconds, or with a 5xx, twice more.
 *
 * An event of Bitbucket Cloud names the commits of a pull request by the beginning of their ids: `completeEvent` asks for the
 * whole ones, one call for each, before anybody reads the event.
 */
import { createHmac, timingSafeEqual } from 'node:crypto'
import type { JobRegistry } from '../../../jobs/registry.ts'
import type { GitEventBus } from '../event-bus.ts'
import { registerHostWebhookJob, type HostWebhookJobDeps, type WebhookCheck, type WebhookHost } from '../host-webhooks.ts'
import { commitIdOf, type HostEvent } from '../ref-updates.ts'
import { cloudRepositoryAddress } from './cloud.ts'
import { BITBUCKET_PULL_REQUEST_EVENTS, bitbucketEventOf, type BitbucketEvent } from './events.ts'
import { productOf } from './place.ts'
import { serverRepositoryAddress } from './server.ts'

export const BITBUCKET_WEBHOOK_JOB = 'bitbucket.webhook'
/** Events of one connection a second (OPS-13); more are answered 202 and dropped. */
export const BITBUCKET_WEBHOOKS_PER_CONNECTION_SECOND = 20

const REQUEST_ID = /^\{?([0-9A-Za-z_-]{8,60})\}?$/
const EVENT_KEY = /^[a-z][a-z0-9_:.-]{0,63}$/

const hubSignature = (key: Uint8Array, body: Uint8Array): string => `sha256=${createHmac('sha256', key).update(body).digest('hex')}`

/** Whether `X-Hub-Signature` was made of this body with the key, compared in constant time. */
export function checkHubSignature(header: string | null, key: Uint8Array, body: Uint8Array): Extract<WebhookCheck, 'valid' | 'missing' | 'mismatch'> {
  if (!header) return 'missing'
  const [given, expected] = [Buffer.from(header.trim().toLowerCase()), Buffer.from(hubSignature(key, body))]
  return given.length === expected.length && timingSafeEqual(given, expected) ? 'valid' : 'mismatch'
}

export const BITBUCKET_WEBHOOKS: WebhookHost = {
  provider: 'bitbucket',
  name: 'Bitbucket',
  job: BITBUCKET_WEBHOOK_JOB,
  perConnectionSecond: BITBUCKET_WEBHOOKS_PER_CONNECTION_SECOND,
  refusal: 'The signature of the webhook is missing or wrong.',
  sampleId: 'b7d3ee43-7a2b-4b8b-9c1e-2f1a0c9d8e7f',
  check: async (headers, secret, body) => ('signingKey' in secret ? checkHubSignature(headers.get('x-hub-signature'), secret.signingKey, await body()) : 'not_set_up'),
  read(headers, body) {
    const id = REQUEST_ID.exec(headers.get('x-request-uuid') ?? headers.get('x-request-id') ?? '')?.[1]
    if (!id) return { problem: 'X-Request-UUID or X-Request-Id is missing or not the id of a request.' }
    const event = headers.get('x-event-key')
    if (!event || !EVENT_KEY.test(event)) return { problem: 'X-Event-Key is missing or not the name of an event.' }
    return { id, event, content: bitbucketEventOf(event, body) }
  },
  addressOf: (fullName, { host, baseUrl }) => (productOf(host) === 'cloud' ? cloudRepositoryAddress(fullName) : serverRepositoryAddress(baseUrl, fullName)),
}

/** Reads the whole id of a commit that is named by its beginning; null when it is not there any more. */
export type WholeCommit = (orgId: string, repo: { id: string; installationId: string }, short: string) => Promise<string | null>

/** The event with the whole ids of the pull request's commits; one that only says what people think of it stays as it is. */
export const completeEvent =
  (wholeCommit: WholeCommit): NonNullable<HostWebhookJobDeps['complete']> =>
  async (orgId, repo, event, content) => {
    const { pullRequest: pr } = content as BitbucketEvent
    if (!pr || !(BITBUCKET_PULL_REQUEST_EVENTS as readonly string[]).includes(event)) return content
    const whole = async (id: string | null) => (id === null ? null : (commitIdOf(id) ?? (await wholeCommit(orgId, repo, id))))
    // a pull request that is over: only what it became matters
    const pullRequest = { ...pr, headSha: pr.state === 'open' ? await whole(pr.headSha) : commitIdOf(pr.headSha), mergeCommitSha: await whole(pr.mergeCommitSha) }
    return { ...content, pullRequest } satisfies BitbucketEvent as HostEvent
  }

export const registerBitbucketWebhookJob = (registry: JobRegistry, deps: () => Omit<HostWebhookJobDeps, 'complete'> & { wholeCommit: WholeCommit }, bus: () => GitEventBus): void =>
  registerHostWebhookJob(registry, BITBUCKET_WEBHOOKS, () => { const { wholeCommit, ...rest } = deps(); return { ...rest, complete: completeEvent(wholeCommit) } }, bus)
