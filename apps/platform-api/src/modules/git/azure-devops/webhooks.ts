/**
 * Azure DevOps' service hooks (RPO-3.3, #972), received at `POST /api/v1/webhooks/azure-devops/:installationId` as
 * `host-webhooks.ts` says; the job is `azure_devops.webhook`.
 *
 * The secret is the password of Basic authentication, and not a header of our own: "custom HTTP headers are viewable by
 * anyone who has access to the service hook subscription" (Microsoft, "Webhooks with Azure DevOps", read on 2026-12-22), the
 * password is not. Only its SHA-256 is stored, and the two hashes are compared in constant time, before the body is read.
 *
 * Every other answer than 2xx has a price: 408, 502, 503 and 504 are sent again for about 3 minutes, any other error puts the
 * subscription on probation, where new events are lost, and turns it off after 7 tries. What the web page's "Test" sends is
 * about a made-up repository, so it is not read.
 */
import type { JobRegistry } from '../../../jobs/registry.ts'
import type { GitEventBus } from '../event-bus.ts'
import { checkSecretToken } from '../gitlab-webhook-signature.ts'
import { registerHostWebhookJob, type HostWebhookJobDeps, type WebhookHost } from '../host-webhooks.ts'
import { azureEventOf } from './events.ts'

export const AZURE_WEBHOOK_JOB = 'azure_devops.webhook'
/** Events of one connection a second (OPS-13); more are answered 202 and dropped. */
export const AZURE_WEBHOOKS_PER_CONNECTION_SECOND = 20
/** What the settings page tells people to enter; any name is taken. */
export const AZURE_WEBHOOK_USER = 'nexgile'

const EVENT_ID = /^[0-9A-Za-z_-]{8,60}$/
const EVENT_TYPE = /^[A-Za-z][A-Za-z0-9._-]{0,63}$/

/** Whether the password of an `Authorization: Basic` header is the secret whose SHA-256 is `hash`. */
export function checkBasicPassword(header: string | null, hash: Uint8Array): 'valid' | 'missing' | 'mismatch' {
  const encoded = /^Basic +([A-Za-z0-9+/]+={0,2}) *$/i.exec(header ?? '')?.[1]
  if (!encoded || encoded.length > 1024) return header ? 'mismatch' : 'missing'
  const text = Buffer.from(encoded, 'base64').toString('utf8')
  const colon = text.indexOf(':')
  return colon < 0 ? 'mismatch' : checkSecretToken(text.slice(colon + 1), hash)
}

export const AZURE_WEBHOOKS: WebhookHost = {
  provider: 'azure_devops',
  name: 'Azure DevOps',
  job: AZURE_WEBHOOK_JOB,
  perConnectionSecond: AZURE_WEBHOOKS_PER_CONNECTION_SECOND,
  refusal: 'The password of the service hook is missing or wrong.',
  sampleId: '27646e0e-b520-4d2b-9411-bba7524947cd',
  check: async (headers, secret) => ('secretHash' in secret ? checkBasicPassword(headers.get('authorization'), secret.secretHash) : 'not_set_up'),
  read(_headers, body) {
    const { id, eventType } = body
    if (typeof id !== 'string' || !EVENT_ID.test(id)) return { problem: '`id` is missing or not the id of an event.' }
    if (typeof eventType !== 'string' || !EVENT_TYPE.test(eventType)) return { problem: '`eventType` is missing or not the name of an event.' }
    return { id, event: eventType, content: azureEventOf(eventType, body) }
  },
}

export const registerAzureWebhookJob = (registry: JobRegistry, deps: () => HostWebhookJobDeps, bus: () => GitEventBus): void => registerHostWebhookJob(registry, AZURE_WEBHOOKS, deps, bus)
