/**
 * The request that Bitbucket Cloud makes for a webhook with a secret (RPO-4, #973), with a body of the made-up Bitbucket's
 * `repository.event(…)`: https://support.atlassian.com/bitbucket-cloud/docs/manage-webhooks/, read on 2026-12-23.
 */
import { createHmac, randomUUID } from 'node:crypto'

export interface BitbucketDelivery {
  headers: Record<string, string>
  body: string
}

/** `secret`: the webhook's; null for one without, whose requests have no signature. */
export function bitbucketDelivery(secret: string | null, event: string, body: object | string, o: { id?: string; attempt?: number } = {}): BitbucketDelivery {
  const text = typeof body === 'string' ? body : JSON.stringify(body)
  return {
    headers: {
      'content-type': 'application/json; charset=UTF-8', 'user-agent': 'Bitbucket-Webhooks/2.0', 'x-event-key': event, 'x-hook-uuid': '5c2a9f60-8b1e-4f0f-9d0b-2f6f7a1f3f10', 'x-request-uuid': o.id ?? randomUUID(), 'x-attempt-number': String(o.attempt ?? 1),
      ...(secret === null ? {} : { 'x-hub-signature': `sha256=${createHmac('sha256', secret).update(text).digest('hex')}` }),
    },
    body: text,
  }
}
