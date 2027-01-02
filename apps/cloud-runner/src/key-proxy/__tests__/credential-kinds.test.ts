/**
 * RUN-23 (#584): what the key proxy puts in place of a token besides a key. A `sigv4` grant takes the token as the
 * access key id of the agent's AWS signature and signs the request again with the runner's access keys: an upstream
 * that checks signatures the way AWS does (its own verifier, `helpers/sigv4-verify.ts`) accepts it, with the real key
 * id, the session token when there is one, and nothing of the agent's signature or token. A `bearer` grant sends the
 * runner's current access token as `Authorization: Bearer` wherever the token came; a credential the provider refused
 * is answered `credential_refused` with the reason, and a minted token the provider answers 401 to is minted once more
 * (a key revoked mid-session is named in that answer; a token only revoked or run out early is replaced on the same
 * request). Refusals stay as for keys.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { randomBytes } from 'node:crypto'
import { KEY_PROXY_PLACEHOLDER_AWS_SECRET, keyProxyChatGptKey, keyProxyCopilotToken } from '@nexgile/shared/agent/key-broker'
import { receivedRequest, verifySigV4, type ReceivedRequest, type SigV4Verdict } from '../../__tests__/helpers/sigv4-verify.ts'
import { CredentialRefused } from '../token-sources.ts'
import { startKeyProxy, type AwsCredentials, type GrantCredential, type KeyGrant, type KeyProxy, type KeyProxyOutcome } from '../proxy.ts'
import { awsRegionOfHost, sigV4AccessKeyId, signAwsRequest } from '../sigv4.ts'

/** Made-up access keys, built from parts so the repository holds no key shape. */
const KEYS: AwsCredentials = { accessKeyId: ['AKIA', 'RUN23TEST', 'EXAMPLE'].join(''), secretAccessKey: ['run23', randomBytes(15).toString('base64url')].join('/') }
const TEMPORARY: AwsCredentials = { accessKeyId: ['ASIA', 'RUN23TEMP', 'EXAMPLE'].join(''), secretAccessKey: ['run23t', randomBytes(15).toString('base64url')].join('/'), sessionToken: `FwoGZXIvYXdz${randomBytes(30).toString('base64url')}` }
const MINTED = `ya29.${randomBytes(24).toString('base64url')}`

interface Seen { req: ReceivedRequest; text: string }

let upstream: ReturnType<typeof Bun.serve>
let upHost: string
const seen: Seen[] = []

beforeAll(() => {
  upstream = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(req) {
      const received = await receivedRequest(req)
      seen.push({ req: received, text: new TextDecoder().decode(received.body) })
      return Response.json({ ok: true })
    },
  })
  upHost = `127.0.0.1:${upstream.port}`
})

afterAll(() => {
  upstream.stop(true)
})

async function withProxy(credential: GrantCredential, run: (ctx: { proxy: KeyProxy; grant: KeyGrant; outcomes: KeyProxyOutcome[] }) => Promise<void>): Promise<void> {
  const outcomes: KeyProxyOutcome[] = []
  const proxy = await startKeyProxy({ onOutcome: o => outcomes.push(o), peerEnviron: false })
  try {
    const grant = proxy.grant({ sessionId: 's1', targets: new Map([[upHost, { origin: `http://${upHost}`, paths: ['/'] }]]), credential })
    await run({ proxy, grant, outcomes })
  } finally {
    await proxy.stop()
  }
}

/** What the agent's AWS SDK sends: signed with the token as access key id and the placeholder secret. */
async function agentSigned(grant: KeyGrant, path: string, body: string, extra: Record<string, string> = {}): Promise<Response> {
  const url = new URL(`${grant.baseUrl}/${upHost}${path}`)
  const headers = new Headers({ 'content-type': 'application/json', 'x-amz-user-agent': 'aws-sdk-js/3 test', ...extra })
  const signed = await signAwsRequest({ method: 'POST', url, headers, body: new TextEncoder().encode(body).buffer as ArrayBuffer }, {
    credentials: { accessKeyId: grant.token, secretAccessKey: KEY_PROXY_PLACEHOLDER_AWS_SECRET },
    region: 'us-east-1',
    service: 'bedrock',
  })
  return fetch(url, { method: 'POST', headers: signed, body })
}

const sigv4 = (keys: AwsCredentials | null, region = 'eu-west-1'): GrantCredential => ({ kind: 'sigv4', service: 'bedrock', region, load: async () => keys })

function verdict(s: Seen, keys: AwsCredentials, region = 'eu-west-1'): SigV4Verdict {
  return verifySigV4(s.req, { ...keys, region, service: 'bedrock' })
}

describe('a sigv4 grant (Amazon Bedrock access keys)', () => {
  it('signs the request again with the runner\'s access keys: AWS\'s check passes, nothing of the agent\'s signature or token goes on', async () => {
    await withProxy(sigv4(KEYS), async ({ grant, outcomes }) => {
      seen.length = 0
      const body = JSON.stringify({ messages: [{ role: 'user', content: [{ text: 'hi' }] }] })
      // A model id with a colon, and an inference profile ARN (encoded slash): the path is signed as it goes
      for (const model of ['anthropic.claude-sonnet-4-5-20250929-v1%3A0', 'arn%3Aaws%3Abedrock%3Aeu-west-1%3A123456789012%3Aapplication-inference-profile%2Fteam']) {
        const res = await agentSigned(grant, `/model/${model}/converse-stream`, body)
        expect(res.status).toBe(200)
      }
      expect(seen).toHaveLength(2)
      for (const s of seen) {
        expect(verdict(s, KEYS)).toMatchObject({ ok: true })
        expect(s.req.rawPath).toStartWith('/model/')
        expect(s.text).toBe(body)
        expect(s.req.headers.authorization).toContain(`Credential=${KEYS.accessKeyId}/`)
        expect(s.req.headers['x-amz-security-token']).toBeUndefined()
        // The agent's own headers still go (and are signed); its token goes nowhere
        expect(s.req.headers['x-amz-user-agent']).toBe('aws-sdk-js/3 test')
        expect(JSON.stringify(s.req.headers)).not.toContain(grant.token)
      }
      expect(seen[1]!.req.rawPath).toContain('%3Aapplication-inference-profile%2Fteam/')
      expect(outcomes.map(o => o.result)).toEqual(['forwarded', 'forwarded'])
    })
  })

  it('signs in the region the host names, else the grant\'s; temporary keys add their session token', async () => {
    expect(awsRegionOfHost('bedrock-runtime.eu-west-1.amazonaws.com')).toBe('eu-west-1')
    expect(awsRegionOfHost('bedrock-runtime-fips.us-gov-west-1.amazonaws.com')).toBe('us-gov-west-1')
    expect(awsRegionOfHost('vpce-0abc-1xyz.bedrock-runtime.ap-southeast-2.vpce.amazonaws.com')).toBe('ap-southeast-2')
    expect(awsRegionOfHost('bedrock-runtime.cn-north-1.amazonaws.com.cn')).toBe('cn-north-1')
    expect(awsRegionOfHost('127.0.0.1:8080')).toBeNull()
    expect(awsRegionOfHost('eu-west-1.example.com')).toBeNull()
    await withProxy(sigv4(TEMPORARY, 'ap-south-1'), async ({ grant }) => {
      seen.length = 0
      expect((await agentSigned(grant, '/model/m/converse-stream', '{}')).status).toBe(200)
      expect(verdict(seen[0]!, TEMPORARY, 'ap-south-1')).toMatchObject({ ok: true })
      expect(seen[0]!.req.headers['x-amz-security-token']).toBe(TEMPORARY.sessionToken!)
      // Not valid for another region or another secret
      expect(verdict(seen[0]!, TEMPORARY, 'us-east-1')).toMatchObject({ ok: false })
      expect(verdict(seen[0]!, { ...TEMPORARY, secretAccessKey: KEY_PROXY_PLACEHOLDER_AWS_SECRET }, 'ap-south-1')).toEqual({ ok: false, reason: 'signature does not match' })
    })
  })

  it('takes the token from the signature\'s credential scope only: a wrong one, another grant\'s, none, or a bearer header', async () => {
    expect(sigV4AccessKeyId('AWS4-HMAC-SHA256 Credential=nxkp_abc/20261210/us-east-1/bedrock/aws4_request, SignedHeaders=host, Signature=00')).toBe('nxkp_abc')
    expect(sigV4AccessKeyId('AWS4-HMAC-SHA256 SignedHeaders=host')).toBeNull()
    await withProxy(sigv4(KEYS), async ({ proxy, grant, outcomes }) => {
      seen.length = 0
      const other = proxy.grant({ sessionId: 's2', targets: new Map([[upHost, { origin: `http://${upHost}`, paths: ['/'] }]]), credential: sigv4(KEYS) })
      const stolen = await agentSigned({ ...grant, token: other.token }, '/model/m/converse-stream', '{}')
      expect(stolen.status).toBe(401)
      expect(await stolen.json()).toEqual({ error: { type: 'key_proxy', code: 'stolen_token' } })
      expect((await agentSigned({ ...grant, token: `nxkp_${'B'.repeat(43)}` }, '/model/m/converse-stream', '{}')).status).toBe(401)
      // A scope with no key id is no credential at all: passed on unsigned (AWS refuses it)
      const unsigned = await fetch(`${grant.baseUrl}/${upHost}/model/m/converse-stream`, { method: 'POST', headers: { authorization: 'AWS4-HMAC-SHA256 SignedHeaders=host' }, body: '{}' })
      expect(unsigned.status).toBe(200)
      // The token as a bearer token (Bedrock's API key carrier) is also taken, and the request still signed
      const bearer = await fetch(`${grant.baseUrl}/${upHost}/model/m/converse-stream`, { method: 'POST', headers: { authorization: `Bearer ${grant.token}`, 'content-type': 'application/json' }, body: '{}' })
      expect(bearer.status).toBe(200)
      expect(outcomes.map(o => o.result)).toEqual(['stolen_token', 'bad_token', 'forwarded_anonymous', 'forwarded'])
      expect(seen).toHaveLength(2)
      expect(seen[0]!.req.headers.authorization).toBe('AWS4-HMAC-SHA256 SignedHeaders=host')
      expect(verdict(seen[1]!, KEYS)).toMatchObject({ ok: true })
    })
  })

  it('a key grant refuses an AWS signature (a key has nowhere to go in one); no access keys is no_key', async () => {
    await withProxy({ kind: 'key', load: async () => 'sk-key' }, async ({ grant, outcomes }) => {
      seen.length = 0
      const res = await agentSigned(grant, '/model/m/converse-stream', '{}')
      expect(res.status).toBe(400)
      expect(outcomes.at(-1)).toEqual({ result: 'bad_request', sessionId: 's1' })
      expect(seen).toHaveLength(0)
    })
    await withProxy(sigv4(null), async ({ grant, outcomes }) => {
      const res = await agentSigned(grant, '/model/m/converse-stream', '{}')
      expect(res.status).toBe(502)
      expect(outcomes.at(-1)).toEqual({ result: 'no_key', sessionId: 's1' })
    })
  })

  it('reads the access keys for each request: rotated keys are used at once', async () => {
    let keys = KEYS
    await withProxy({ kind: 'sigv4', service: 'bedrock', region: 'eu-west-1', load: async () => keys }, async ({ grant }) => {
      seen.length = 0
      await agentSigned(grant, '/model/m/converse-stream', '{}')
      keys = TEMPORARY
      await agentSigned(grant, '/model/m/converse-stream', '{}')
      expect(verdict(seen[0]!, KEYS)).toMatchObject({ ok: true })
      expect(verdict(seen[1]!, TEMPORARY)).toMatchObject({ ok: true })
    })
  })
})

describe('a bearer grant (an access token the runner mints)', () => {
  it('sends the minted token as Authorization: Bearer, whichever header or query parameter held the token', async () => {
    let calls = 0
    await withProxy({ kind: 'bearer', load: async () => { calls++; return MINTED } }, async ({ grant }) => {
      seen.length = 0
      const url = `${grant.baseUrl}/${upHost}/v1/projects/p/locations/l/models/m:streamGenerateContent`
      expect((await fetch(url, { method: 'POST', headers: { authorization: `Bearer ${grant.token}` }, body: '{}' })).status).toBe(200)
      expect((await fetch(url, { method: 'POST', headers: { 'x-goog-api-key': grant.token }, body: '{}' })).status).toBe(200)
      expect((await fetch(`${url}?alt=sse&key=${grant.token}`, { method: 'POST', body: '{}' })).status).toBe(200)
      expect(seen).toHaveLength(3)
      for (const s of seen) {
        expect(s.req.headers.authorization).toBe(`Bearer ${MINTED}`)
        expect(s.req.headers['x-goog-api-key']).toBeUndefined()
        expect(s.req.query.get('key')).toBeNull()
        expect(JSON.stringify(s.req)).not.toContain(grant.token)
      }
      expect(seen[2]!.req.query.get('alt')).toBe('sse')
      expect(calls).toBe(3)
    })
  })

  it('reads the token from the last part of a stand-in JWT bearer (Pi\'s ChatGPT client), and nothing of the JWT goes on', async () => {
    await withProxy({ kind: 'bearer', load: async () => MINTED }, async ({ grant, outcomes }) => {
      seen.length = 0
      const url = `${grant.baseUrl}/${upHost}/backend-api/codex/responses`
      const standIn = keyProxyChatGptKey(['eyJhbGciOiJSUzI1NiJ9', Buffer.from(JSON.stringify({ 'https://api.openai.com/auth': { chatgpt_account_id: 'acct-run23' } })).toString('base64url'), 'sig'].join('.'), grant.token)
      const res = await fetch(url, { method: 'POST', headers: { authorization: `Bearer ${standIn}`, 'chatgpt-account-id': 'acct-run23' }, body: '{}' })
      expect(res.status).toBe(200)
      expect(seen[0]!.req.headers.authorization).toBe(`Bearer ${MINTED}`)
      expect(seen[0]!.req.headers['chatgpt-account-id']).toBe('acct-run23')
      expect(JSON.stringify(seen[0]!.req)).not.toContain(standIn.split('.')[0]!)
      // Another token in the last part, a made-up one, or the token anywhere else in a JWT is refused as any wrong token
      const other = `nxkp_${randomBytes(32).toString('base64url')}`
      const refused = [`a.b.${other}`, `${grant.token}.b.c`, `a.${grant.token}.c`, `a.b.c.${grant.token}`, `a.b.${grant.token}x`]
      for (const bearer of refused) {
        expect((await fetch(url, { method: 'POST', headers: { authorization: `Bearer ${bearer}` }, body: '{}' })).status, bearer).toBe(401)
      }
      expect(outcomes.slice(-refused.length).map(o => o.result)).toEqual(refused.map(() => 'bad_token'))
      expect(seen).toHaveLength(1)
    })
  })

  it('reads the token after a stand-in Copilot token\'s host (Pi\'s Copilot client), and nothing of it goes on', async () => {
    await withProxy({ kind: 'bearer', load: async () => MINTED }, async ({ grant, outcomes }) => {
      seen.length = 0
      const url = `${grant.baseUrl}/${upHost}/v1/messages`
      const standIn = keyProxyCopilotToken('api.individual.githubcopilot.com', grant.token)
      const res = await fetch(url, { method: 'POST', headers: { authorization: `Bearer ${standIn}`, 'copilot-integration-id': 'vscode-chat' }, body: '{}' })
      expect(res.status).toBe(200)
      expect(seen[0]!.req.headers.authorization).toBe(`Bearer ${MINTED}`)
      expect(seen[0]!.req.headers['copilot-integration-id']).toBe('vscode-chat')
      expect(JSON.stringify(seen[0]!.req)).not.toContain('proxy-ep')
      // Another token after the host, a host Pi would not read, or more of a Copilot token around it is refused as any wrong token
      const other = `nxkp_${randomBytes(32).toString('base64url')}`
      const refused = [
        `proxy-ep=proxy.individual.githubcopilot.com;${other}`,
        `tid=x;proxy-ep=proxy.individual.githubcopilot.com;${grant.token}`,
        `proxy-ep=proxy.individual.githubcopilot.com;${grant.token};8kp=1:sig`,
        `proxy-ep=PROXY.individual.githubcopilot.com;${grant.token}`,
        `proxy-ep=;${grant.token}`,
        `proxy-ep=proxy.individual.githubcopilot.com;${grant.token}x`,
      ]
      for (const bearer of refused) {
        expect((await fetch(url, { method: 'POST', headers: { authorization: `Bearer ${bearer}` }, body: '{}' })).status, bearer).toBe(401)
      }
      expect(outcomes.slice(-refused.length).map(o => o.result)).toEqual(refused.map(() => 'bad_token'))
      expect(seen).toHaveLength(1)
    })
  })

  it('refuses an AWS signature and answers no_key when the runner has no token', async () => {
    await withProxy({ kind: 'bearer', load: async () => MINTED }, async ({ grant }) => {
      expect((await agentSigned(grant, '/model/m/converse-stream', '{}')).status).toBe(400)
    })
    await withProxy({ kind: 'bearer', load: async () => { throw new Error('token endpoint down') } }, async ({ grant, outcomes }) => {
      const res = await fetch(`${grant.baseUrl}/${upHost}/v1/x`, { method: 'POST', headers: { authorization: `Bearer ${grant.token}` }, body: '{}' })
      expect(res.status).toBe(502)
      expect(outcomes.at(-1)).toEqual({ result: 'no_key', sessionId: 's1' })
    })
  })
})

describe('a refused credential (RUN-23)', () => {
  const REASON = 'Google refused the connection\'s service account key (invalid_grant: Invalid JWT Signature.). Paste a current key.'

  it('is answered 403 credential_refused with the reason, kept on the grant, and the provider is not asked', async () => {
    await withProxy({ kind: 'bearer', load: async () => { throw new CredentialRefused(REASON) } }, async ({ grant, outcomes }) => {
      seen.length = 0
      const res = await fetch(`${grant.baseUrl}/${upHost}/v1/x`, { method: 'POST', headers: { 'x-goog-api-key': grant.token }, body: '{}' })
      expect(res.status).toBe(403)
      expect(await res.json()).toEqual({ type: 'error', error: { type: 'key_proxy', code: 'credential_refused', message: REASON } })
      expect(grant.refusal()).toBe(REASON)
      expect(outcomes).toEqual([{ result: 'credential_refused', sessionId: 's1' }])
      expect(seen).toHaveLength(0)
    })
  })

  it('a minted token the provider answers 401 to is replaced on the same request; a second 401 goes back as it came; a refusal names the reason', async () => {
    // The provider accepts only `live` tokens, and records which one each request carried
    const live = new Set<string>()
    const presented: string[] = []
    const provider = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch: async req => {
        const token = (req.headers.get('authorization') ?? '').slice(7)
        presented.push(token)
        // The body arrives each time: the proxy sends the same request again
        if (await req.text() !== '{"n":1}') return Response.json({ error: 'body lost' }, { status: 400 })
        return live.has(token) ? Response.json({ ok: true }) : Response.json({ error: { code: 401, status: 'UNAUTHENTICATED' } }, { status: 401 })
      },
    })
    const host = `127.0.0.1:${provider.port}`
    // Like the runner's token source: the token is kept until dropped, then minted again (refused once revoked)
    let current: string | null = null
    let minted = 0
    let revoked = false
    const rejected: string[] = []
    const credential: GrantCredential = {
      kind: 'bearer',
      load: async () => {
        if (current) return current
        if (revoked) throw new CredentialRefused(REASON)
        current = `token-${++minted}`
        return current
      },
      rejected: token => {
        rejected.push(token)
        if (token === current) current = null
      },
    }
    const outcomes: KeyProxyOutcome[] = []
    const proxy = await startKeyProxy({ onOutcome: o => outcomes.push(o), peerEnviron: false })
    try {
      const grant = proxy.grant({ sessionId: 's1', targets: new Map([[host, { origin: `http://${host}`, paths: ['/'] }]]), credential })
      const call = () => fetch(`${grant.baseUrl}/${host}/v1/x`, { method: 'POST', headers: { authorization: `Bearer ${grant.token}` }, body: '{"n":1}' })
      live.add('token-1')
      expect((await call()).status).toBe(200)
      expect(grant.refusal()).toBeNull()
      // Revoked or run out early at the provider: the same request goes again with a new token, and the agent sees 200
      live.delete('token-1')
      live.add('token-2')
      presented.length = 0
      const replaced = await call()
      expect(replaced.status).toBe(200)
      expect(presented).toEqual(['token-1', 'token-2'])
      expect(rejected).toEqual(['token-1'])
      // A new token the provider refuses too: that 401 goes back as it came, with no third try
      live.clear()
      presented.length = 0
      const twice = await call()
      expect(twice.status).toBe(401)
      expect(await twice.json()).toEqual({ error: { code: 401, status: 'UNAUTHENTICATED' } })
      expect(presented).toEqual(['token-2', 'token-3'])
      expect(rejected).toEqual(['token-1', 'token-2'])
      // Revoked mid-session: the provider's 401 becomes the refusal with its reason, on that same request
      revoked = true
      const refused = await call()
      expect(refused.status).toBe(403)
      expect(await refused.json()).toEqual({ type: 'error', error: { type: 'key_proxy', code: 'credential_refused', message: REASON } })
      expect(rejected).toEqual(['token-1', 'token-2', 'token-3'])
      expect(grant.refusal()).toBe(REASON)
      // A current secret is pasted: the next token loads and the grant no longer names the refusal
      revoked = false
      live.add('token-4')
      expect((await call()).status).toBe(200)
      expect(grant.refusal()).toBeNull()
      expect(outcomes.map(o => `${o.result}${o.status ? ` ${o.status}` : ''}`)).toEqual(['forwarded 200', 'forwarded 200', 'forwarded 401', 'credential_refused', 'forwarded 200'])
    } finally {
      await proxy.stop()
      await provider.stop(true)
    }
  })
})

describe('a grant', () => {
  it('needs a credential', async () => {
    const proxy = await startKeyProxy({ peerEnviron: false })
    try {
      expect(() => proxy.grant({ sessionId: 's', targets: new Map() })).toThrow('needs a credential')
    } finally {
      await proxy.stop()
    }
  })

  it('a key that somebody replaced a moment ago: the refused request goes out again with the new one, and once only (LST, #2305)', async () => {
    const presented: string[] = []
    let works = 'sk-new-key-222'
    const provider = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      async fetch(req) {
        const key = req.headers.get('x-api-key') ?? req.headers.get('authorization')?.slice(7) ?? new URL(req.url).searchParams.get('key') ?? ''
        presented.push(key)
        return key === works ? Response.json({ ok: await req.text() }) : Response.json({ error: { message: 'invalid x-api-key' } }, { status: 401 })
      },
    })
    const host = `127.0.0.1:${provider.port}`
    let stored = 'sk-old-key-111'
    let onPlatform = 'sk-old-key-111'
    let asked = 0
    const credential: GrantCredential = {
      kind: 'key',
      load: async () => stored,
      refused: async () => {
        asked += 1
        if (onPlatform === 'away') throw new Error('the platform is away')
        stored = onPlatform
      },
    }
    const proxy = await startKeyProxy({ peerEnviron: false })
    try {
      const grant = proxy.grant({ sessionId: 's1', targets: new Map([[host, { origin: `http://${host}`, paths: ['/'] }]]), credential })
      const call = async (headers: Record<string, string>, query = '') => {
        presented.length = 0
        const answer = await fetch(`${grant.baseUrl}/${host}/v1/x${query}`, { method: 'POST', headers, body: 'the question' })
        return [answer.status, await answer.json()] as const
      }
      const REFUSED = [401, { error: { message: 'invalid x-api-key' } }] as const
      // nobody replaced it: the provider's answer goes back as it came, and the request is sent once
      expect(await call({ 'x-api-key': grant.token })).toEqual(REFUSED)
      expect([presented, asked]).toEqual([['sk-old-key-111'], 1])
      // replaced, wherever the key is carried
      onPlatform = works
      for (const [headers, query] of [[{ 'x-api-key': grant.token }, ''], [{ authorization: `Bearer ${grant.token}` }, ''], [{}, `?key=${grant.token}`]] as const) {
        stored = 'sk-old-key-111'
        expect(await call(headers, query)).toEqual([200, { ok: 'the question' }])
        expect(presented).toEqual(['sk-old-key-111', 'sk-new-key-222'])
      }
      expect(await call({ 'x-api-key': grant.token })).toEqual([200, { ok: 'the question' }])
      expect([presented, asked]).toEqual([['sk-new-key-222'], 4])
      // the new one is refused too: no third try
      works = 'another'
      onPlatform = 'sk-third-key-333'
      expect(await call({ 'x-api-key': grant.token })).toEqual(REFUSED)
      expect(presented).toEqual(['sk-new-key-222', 'sk-third-key-333'])
      // the platform cannot say
      onPlatform = 'away'
      expect(await call({ 'x-api-key': grant.token })).toEqual(REFUSED)
      expect(presented).toEqual(['sk-third-key-333'])
    } finally {
      await proxy.stop()
      await provider.stop(true)
    }
  })
})
