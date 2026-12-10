/**
 * RUN-23 (#584): the Bedrock stand-in the integration test runs against refuses what Bedrock refuses, so a turn that
 * passes there passed AWS's checks. Requests are signed with the key proxy's signer (`signAwsRequest`) and checked by
 * the stand-in's own verifier (`helpers/sigv4-verify.ts`): a request signed now passes; the same request with its body
 * changed after signing, one signed more than five minutes before or after now (AWS's window), one signed with another
 * secret or for another region, and a wrong API key are each a 403 with AWS's error type, and nothing streams.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { randomBytes } from 'node:crypto'
import { signAwsRequest, type AwsCredentials } from '../key-proxy/sigv4.ts'
import { startFakeBedrock, type FakeBedrock } from './helpers/fake-bedrock.ts'

/** Made-up access keys, built from parts so the repository holds no key shape. */
const KEYS: AwsCredentials = { accessKeyId: ['ASIA', 'RUN23STAND', 'INEXAMPLE'].join(''), secretAccessKey: ['run23s', randomBytes(15).toString('base64url')].join('/'), sessionToken: `FwoGZXIvYXdz${randomBytes(30).toString('base64url')}` }
const API_KEY = `ABSK${randomBytes(30).toString('base64url')}`
const REGION = 'eu-west-1'
const MODEL = 'anthropic.claude-sonnet-4-5-20250929-v1:0'
const body = (text: string) => new TextEncoder().encode(JSON.stringify({ messages: [{ role: 'user', content: [{ text }] }] })).buffer as ArrayBuffer

let bedrock: FakeBedrock
let url: URL

beforeAll(async () => {
  bedrock = await startFakeBedrock({ reply: 'stand-in reply', keys: { ...KEYS, region: REGION, service: 'bedrock' }, apiKey: API_KEY })
  url = new URL(`${bedrock.url}/model/${encodeURIComponent(MODEL)}/converse-stream`)
})

afterAll(async () => {
  await bedrock.close()
})

async function signed(opts: { text?: string; now?: Date; credentials?: AwsCredentials; region?: string } = {}): Promise<{ headers: Headers; body: ArrayBuffer }> {
  const payload = body(opts.text ?? 'hello')
  const headers = await signAwsRequest({ method: 'POST', url, headers: new Headers({ 'content-type': 'application/json' }), body: payload }, {
    credentials: opts.credentials ?? KEYS,
    region: opts.region ?? REGION,
    service: 'bedrock',
    ...(opts.now ? { now: opts.now } : {}),
  })
  return { headers, body: payload }
}

async function send(headers: Headers, payload: ArrayBuffer): Promise<{ status: number; errorType: string | null; text: string }> {
  const res = await fetch(url, { method: 'POST', headers, body: payload })
  return { status: res.status, errorType: res.headers.get('x-amzn-errortype'), text: await res.text() }
}

const lastVerdict = () => bedrock.requests.at(-1)?.verdict

describe('the Bedrock stand-in refuses what Bedrock refuses (RUN-23)', () => {
  it('a request signed now with the expected keys streams the reply', async () => {
    const { headers, body: payload } = await signed()
    const res = await send(headers, payload)
    expect(res.status).toBe(200)
    expect(lastVerdict()).toMatchObject({ ok: true })
    expect(res.text).toContain('"delta":{"text":"stand-in "}')
    expect(res.text).toContain('messageStop')
  })

  it('a body changed after signing is refused: the signature does not match', async () => {
    const { headers } = await signed({ text: 'hello' })
    const res = await send(headers, body('hello, changed after signing'))
    expect(res).toMatchObject({ status: 403, errorType: 'InvalidSignatureException' })
    expect(lastVerdict()).toEqual({ ok: false, reason: 'signature does not match' })
    expect(res.text).not.toContain('contentBlockDelta')
  })

  it('a signature more than five minutes old or ahead is refused; four minutes passes', async () => {
    for (const offset of [-6 * 60_000, 6 * 60_000]) {
      const { headers, body: payload } = await signed({ now: new Date(Date.now() + offset) })
      const res = await send(headers, payload)
      expect(res).toMatchObject({ status: 403, errorType: 'InvalidSignatureException' })
      expect(lastVerdict()).toEqual({ ok: false, reason: 'request time too far from now' })
    }
    const { headers, body: payload } = await signed({ now: new Date(Date.now() - 4 * 60_000) })
    expect((await send(headers, payload)).status).toBe(200)
  })

  it('another secret, another region or a missing session token is refused', async () => {
    const other = await signed({ credentials: { ...KEYS, secretAccessKey: `${KEYS.secretAccessKey}x` } })
    expect((await send(other.headers, other.body)).status).toBe(403)
    expect(lastVerdict()).toEqual({ ok: false, reason: 'signature does not match' })
    const region = await signed({ region: 'us-east-1' })
    expect((await send(region.headers, region.body)).status).toBe(403)
    expect(lastVerdict()).toEqual({ ok: false, reason: 'signed for region us-east-1' })
    const { sessionToken: _token, ...withoutToken } = KEYS
    const noToken = await signed({ credentials: withoutToken })
    expect((await send(noToken.headers, noToken.body)).status).toBe(403)
    expect(lastVerdict()).toEqual({ ok: false, reason: 'x-amz-security-token is not signed' })
  })

  it('a Bedrock API key passes only as the expected bearer token', async () => {
    const payload = body('hello')
    expect((await send(new Headers({ authorization: `Bearer ${API_KEY}` }), payload)).status).toBe(200)
    const wrong = await send(new Headers({ authorization: `Bearer ${API_KEY}x` }), payload)
    expect(wrong).toMatchObject({ status: 403, errorType: 'UnrecognizedClientException' })
    expect((await send(new Headers(), payload)).status).toBe(403)
  })
})
