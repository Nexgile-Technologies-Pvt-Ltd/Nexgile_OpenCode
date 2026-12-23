// The Cloudflare Worker that takes the emails of projects (SRC-13, ADR 0030). Email Routing gives it every email to the
// mail domain (a catch-all rule); it hands the email, byte for byte, to platform-api, which alone decides whether to take
// it (apps/platform-api/src/knowledge/mail/receive.ts). The Worker reads nothing of the email and keeps nothing.
//
// What the sender's mail server is told:
//   taken                  nothing: the email is delivered
//   not taken              REFUSED, for good (5xx). The same words for an address that does not exist, a person who may
//                          not write to it and a forged sender, so nobody learns which addresses there are
//   over 25 MiB            TOO_LARGE, for good. Cloudflare refuses these itself; this holds if its limit is ever raised
//   platform-api is away,  a temporary failure (4xx): the exception leaves the handler, and the server tries again later
//   or too many at once
//
// Settings (wrangler.jsonc):
//   API_ORIGIN    https://<app>.fly.dev
//   EDGE_SECRET   a Worker secret: the value of platform-api's PLATFORM_EDGE_SECRET (as on the app's host, site.ts)
//   MAIL_SECRET   a Worker secret: the value of platform-api's PLATFORM_INBOUND_MAIL_SECRET

/** The part of Cloudflare's incoming email the Worker uses. */
export interface IncomingEmail {
  readonly to: string
  readonly raw: ReadableStream<Uint8Array>
  readonly rawSize: number
  setReject(reason: string): void
}

/** What Cloudflare gives the Worker (wrangler.jsonc). */
export interface MailEnv {
  API_ORIGIN: string
  EDGE_SECRET?: string
  MAIL_SECRET: string
}

export const REFUSED = 'We could not take this email. Please ask the person who gave you this address.'
export const TOO_LARGE = 'This email is too large. Please send one of at most 25 MB.'

/** As KNOWLEDGE_MAIL_LIMITS.messageBytes, and the headers of schemas/knowledge-mail.ts: a Worker imports nothing of ours. */
export const MAX_MAIL_BYTES = 25 * 1024 * 1024
export const MAIL_PATH = '/api/v1/webhooks/mail'
export const MAIL_TO = 'x-nexgile-mail-to'
export const MAIL_SECRET = 'x-nexgile-mail-secret'
const EDGE_SECRET = 'x-nexgile-edge-secret'

/** How long platform-api has. A mail server waits longer than this for the answer to its email (RFC 5321: 10 minutes). */
export const ANSWER_WITHIN_MS = 60_000

export async function takeEmail(email: IncomingEmail, env: MailEnv, send: typeof fetch = fetch): Promise<void> {
  if (email.rawSize > MAX_MAIL_BYTES) return email.setReject(TOO_LARGE)
  const headers = new Headers({ 'content-type': 'message/rfc822', [MAIL_TO]: encodeURIComponent(email.to), [MAIL_SECRET]: env.MAIL_SECRET })
  if (env.EDGE_SECRET) headers.set(EDGE_SECRET, env.EDGE_SECRET)
  const answer = await send(new URL(MAIL_PATH, env.API_ORIGIN).href, {
    method: 'POST',
    headers,
    // whole, not as a stream: platform-api then knows its length before it reads it
    body: await new Response(email.raw).arrayBuffer(),
    redirect: 'manual',
    signal: AbortSignal.timeout(ANSWER_WITHIN_MS),
  })
  if (answer.status === 413) return email.setReject(TOO_LARGE)
  // an email is refused for good only when platform-api said so; anything else may be over in a minute
  const said = answer.status === 202 ? ((await answer.json()) as { taken?: unknown; later?: unknown }) : null
  if (typeof said?.taken !== 'boolean' || said.later === true) throw new Error(`platform-api answered an email with ${answer.status}`)
  if (!said.taken) email.setReject(REFUSED)
}
