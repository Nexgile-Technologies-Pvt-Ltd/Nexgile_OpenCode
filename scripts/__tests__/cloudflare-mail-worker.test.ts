/**
 * The mail Worker of infra/cloudflare/worker/mail.ts (SRC-13, ADR 0030): what it hands to platform-api, and what a sender's
 * mail server is told for each answer. What platform-api takes is tested in apps/platform-api/src/knowledge/mail.
 *
 *   bun test scripts/__tests__/cloudflare-mail-worker.test.ts
 */
import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'fs'
import { resolve } from 'path'
import { KNOWLEDGE_MAIL_LIMITS, KNOWLEDGE_MAIL_ROUTES, MAIL_SECRET_HEADER, MAIL_TO_HEADER } from '../../packages/platform-client/src/index.ts'
import worker from '../../infra/cloudflare/worker/mail-index.ts'
import { ANSWER_WITHIN_MS, type IncomingEmail, MAIL_PATH, MAIL_SECRET, MAIL_TO, MAX_MAIL_BYTES, type MailEnv, REFUSED, takeEmail, TOO_LARGE } from '../../infra/cloudflare/worker/mail.ts'

const ENV: MailEnv = { API_ORIGIN: 'https://api.example.test', EDGE_SECRET: 'edge-1', MAIL_SECRET: 'mail-1' }
const RAW = 'Authentication-Results: mx.cloudflare.net; spf=pass\r\nFrom: a@acme.test\r\n\r\nGr\xfc\xdfe\r\n'

function email(over: Partial<IncomingEmail> = {}): IncomingEmail & { rejected: string[] } {
  const bytes = Uint8Array.from(RAW, (c) => c.charCodeAt(0))
  const rejected: string[] = []
  return { to: 'plan-abcdefghijkl@mail.example.test', raw: new Response(bytes).body as ReadableStream<Uint8Array>, rawSize: bytes.length, rejected, setReject: (reason) => void rejected.push(reason), ...over }
}

interface Sent { url: string; init: RequestInit }
function api(answer: () => Response | Promise<Response>): typeof fetch & { sent: Sent[] } {
  const sent: Sent[] = []
  const send = (async (url: string, init: RequestInit) => {
    sent.push({ url, init })
    return answer()
  }) as unknown as typeof fetch
  return Object.assign(send, { sent })
}
const taken = (value: unknown, status = 202) => api(() => Response.json({ taken: value }, { status }))

describe('what platform-api gets', () => {
  it('the bytes as they came, the address, and both secrets', async () => {
    const send = taken(true)
    const mail = email({ to: 'plän+1-abc@mail.example.test' })
    await takeEmail(mail, ENV, send)
    expect(mail.rejected).toEqual([])
    expect(send.sent).toHaveLength(1)
    const { url, init } = send.sent[0] as Sent
    expect(url).toBe('https://api.example.test/api/v1/webhooks/mail')
    expect(init.method).toBe('POST')
    expect(init.redirect).toBe('manual')
    const headers = new Headers(init.headers)
    expect(Object.fromEntries(headers)).toEqual({ 'content-type': 'message/rfc822', 'x-nexgile-edge-secret': 'edge-1', 'x-nexgile-mail-secret': 'mail-1', 'x-nexgile-mail-to': 'pl%C3%A4n%2B1-abc%40mail.example.test' })
    expect(Buffer.from(init.body as ArrayBuffer).toString('latin1')).toBe(RAW)
  })

  it('no edge secret where none is set', async () => {
    const send = taken(true)
    await takeEmail(email(), { API_ORIGIN: ENV.API_ORIGIN, MAIL_SECRET: 'mail-1' }, send)
    expect(new Headers((send.sent[0] as Sent).init.headers).has('x-nexgile-edge-secret')).toBe(false)
  })

  it('the path, headers and size are those of the API', () => {
    const route = KNOWLEDGE_MAIL_ROUTES['webhooks.mail']
    expect([route.method, route.path]).toEqual(['POST', MAIL_PATH])
    expect([MAIL_TO, MAIL_SECRET, MAX_MAIL_BYTES]).toEqual([MAIL_TO_HEADER, MAIL_SECRET_HEADER, KNOWLEDGE_MAIL_LIMITS.messageBytes])
  })
})

describe('what the sender is told', () => {
  it('a refusal for good, in the same words whatever the reason, when platform-api does not take it', async () => {
    const mail = email()
    await takeEmail(mail, ENV, taken(false))
    expect(mail.rejected).toEqual([REFUSED])
    expect(REFUSED).not.toMatch(/exist|unknown|permission|project|SPF|DKIM/i)
  })

  it('that it is too large, and platform-api is not asked', async () => {
    const send = taken(true)
    const mail = email({ rawSize: MAX_MAIL_BYTES + 1 })
    await takeEmail(mail, ENV, send)
    expect([mail.rejected, send.sent.length]).toEqual([[TOO_LARGE], 0])
    const at = email({ rawSize: MAX_MAIL_BYTES })
    await takeEmail(at, ENV, send)
    expect([at.rejected, send.sent.length]).toEqual([[], 1])
    const byTheApi = email()
    await takeEmail(byTheApi, ENV, api(() => new Response('', { status: 413 })))
    expect(byTheApi.rejected).toEqual([TOO_LARGE])
  })

  it.each([401, 403, 404, 429, 500, 502, 503, 302])('to try again later, when platform-api answers %i', async (status) => {
    const mail = email()
    await expect(takeEmail(mail, ENV, api(() => new Response('{}', { status })))).rejects.toThrow(String(status))
    expect(mail.rejected).toEqual([])
  })

  it('to try again later, when there is no answer or one that says nothing', async () => {
    const mail = email()
    await expect(takeEmail(mail, ENV, api(() => Promise.reject(new TypeError('fetch failed'))))).rejects.toThrow('fetch failed')
    await expect(takeEmail(email(), ENV, taken(undefined))).rejects.toThrow('202')
    await expect(takeEmail(email(), ENV, api(() => new Response('<html>', { status: 202 })))).rejects.toThrow()
    await expect(takeEmail(email(), ENV, taken(false, 200))).rejects.toThrow('200')
    const busy = email()
    await expect(takeEmail(busy, ENV, api(() => Response.json({ taken: false, later: true }, { status: 202 })))).rejects.toThrow('202')
    expect(busy.rejected).toEqual([])
    expect(mail.rejected).toEqual([])
    expect(ANSWER_WITHIN_MS).toBeLessThan(10 * 60_000)
  })

  it('no secret and no address in an error', async () => {
    const error = await takeEmail(email(), ENV, api(() => new Response('', { status: 500 }))).catch((e: unknown) => String(e))
    expect(error).not.toMatch(/edge-1|mail-1|abcdefghijkl/)
  })
})

it('the entry module exports the email handler and nothing else; the Worker has no web address and keeps no log', () => {
  expect(Object.keys(worker)).toEqual(['email'])
  const config = readFileSync(resolve(import.meta.dir, '../../infra/cloudflare/staging/mail/wrangler.jsonc'), 'utf8')
  expect(config).toContain('"workers_dev": false')
  expect(config).toContain('"observability": { "enabled": false }')
  expect(config).not.toContain('"routes"')
})
