/**
 * SRC-13 (#916): whether a message is from Slack: `X-Slack-Signature` is `v0=` and the HMAC-SHA256 of `v0:<time>:<body>` with the
 * app's signing secret, and `X-Slack-Request-Timestamp` is no older than five minutes, so that a message somebody kept cannot be
 * sent again (https://docs.slack.dev/authentication/verifying-requests-from-slack).
 */
import { createHmac, timingSafeEqual } from 'node:crypto'

export const SIGNATURE_HEADER = 'X-Slack-Signature'
export const TIME_HEADER = 'X-Slack-Request-Timestamp'
const TOO_OLD_SECONDS = 5 * 60

export type SignatureProblem = 'missing' | 'malformed' | 'too_old' | 'invalid'

export const slackSignature = (secret: string, time: string, body: Uint8Array): string => `v0=${createHmac('sha256', secret).update(`v0:${time}:`).update(body).digest('hex')}`

/** What can be said of the two headers without a secret; null: nothing is wrong with them. */
export function headerProblem(time: string | null, signature: string | null, now: number): Exclude<SignatureProblem, 'invalid'> | null {
  if (!time || !signature) return 'missing'
  if (!/^\d{1,12}$/.test(time) || !/^v0=[0-9a-f]{64}$/i.test(signature)) return 'malformed'
  return Math.abs(now / 1000 - Number(time)) > TOO_OLD_SECONDS ? 'too_old' : null
}

/** Both have been looked at by `headerProblem`. */
export function isSignedWith(secret: string, time: string, signature: string, body: Uint8Array): boolean {
  const [expected, given] = [Buffer.from(slackSignature(secret, time, body)), Buffer.from(signature.toLowerCase())]
  return expected.length === given.length && timingSafeEqual(expected, given)
}
