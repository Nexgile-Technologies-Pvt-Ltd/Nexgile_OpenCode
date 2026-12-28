/** Whether Slack sent an event: https://docs.slack.dev/authentication/verifying-requests-from-slack, read on 28 December 2026. */
import { createHmac, timingSafeEqual } from 'node:crypto'
import type { Proof, RawEvent } from '../channel.ts'

/** "If the request timestamp is more than five minutes from local time, it could be a replay attack." */
const OLD_S = 5 * 60

export const signatureOf = (secret: string, time: string, body: Uint8Array): string => `v0=${createHmac('sha256', secret).update(`v0:${time}:`).update(body).digest('hex')}`

export function checkEvent({ headers, body }: RawEvent, secret: string, now: Date): Proof {
  const time = headers.get('x-slack-request-timestamp') ?? ''
  const [given, right] = [headers.get('x-slack-signature') ?? '', signatureOf(secret, time, body)].map((text) => Buffer.from(text)) as [Buffer, Buffer]
  if (!/^\d{1,12}$/.test(time) || given.length !== right.length || !timingSafeEqual(given, right)) return 'wrong'
  return Math.abs(now.getTime() / 1000 - Number(time)) > OLD_S ? 'old' : 'right'
}
