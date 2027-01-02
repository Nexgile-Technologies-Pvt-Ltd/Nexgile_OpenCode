/** CTL-13: which address can be a checking service, and what counts as its answer. The signed call itself is tested in message-rules.integration.ts. */
import { describe, expect, test } from 'bun:test'
import { ApiError } from '../../../http/errors.ts'
import { askService, serviceAddress, SERVICE_TEXT_MAX } from '../service-call.ts'

const refusal = (env: 'production' | 'staging' | 'test', url: string): string | null => {
  try {
    return serviceAddress(env, url, 'body.url') && null
  } catch (error) {
    expect(error).toBeInstanceOf(ApiError)
    return ((error as ApiError).details as Array<{ path: string; message: string }>)[0]!.message
  }
}

describe('the address', () => {
  test('is one that everybody on the internet reaches with https', () => {
    expect(serviceAddress('production', 'https://Check.Example.com:8443/v1?a=1#part', 'x')).toBe('https://check.example.com:8443/v1?a=1')
    for (const url of ['https://localhost/', 'https://127.0.0.1/', 'http://127.0.0.1:80/', 'http://check.example.com/', 'https://[::1]/', 'https://10.1.2.3/', 'https://service.internal/', 'https://metadata/', 'https://0x7f.1/', 'file:///etc/passwd', 'javascript:1', ''])
      for (const env of ['production', 'staging'] as const) expect({ url, refused: refusal(env, url) !== null }).toEqual({ url, refused: true })
  })

  test('on a developer\'s machine it can be the machine itself, and nothing else of its network', () => {
    expect(refusal('test', 'http://127.0.0.1:4200/check')).toBeNull()
    expect(refusal('test', 'http://10.0.0.1/check')).not.toBeNull()
  })
})

describe('the call', () => {
  const rule = { id: 'r', name: 'Ours', what: { kind: 'service', url: 'https://check.example.com/', seconds: 5, away: 'stop', everywhere: false }, secrets: [`whsec_${btoa('secret')}`] } as const
  const about = { orgId: 'o', place: 'message', person: null, workspaceId: null } as const
  const call = (addresses: string[], answer: () => Response, text = 'Hello') => askService({ env: 'production', now: () => 0, resolve: async () => addresses, fetch: async () => answer() }, rule, text, about)

  test('goes to no address inside a network, also when the name leads there only later', async () => {
    expect(await call(['93.184.216.34'], () => Response.json({ answer: 'yes' }))).toMatchObject({ said: 'yes' })
    for (const inside of ['10.0.0.7', '169.254.169.254', '127.0.0.1', 'fd00::1']) expect(await call([inside], () => Response.json({ answer: 'yes' }))).toMatchObject({ said: 'away', problem: 'it is not on the internet' })
  })

  test('a text that is too long is not sent, and an answer that is too long does not count', async () => {
    let calls = 0
    expect(await call(['93.184.216.34'], () => (calls++, Response.json({ answer: 'yes' })), 'x'.repeat(SERVICE_TEXT_MAX + 1))).toMatchObject({ said: 'away', problem: expect.stringContaining('1,000,000') })
    expect(calls).toBe(0)
    expect(await call(['93.184.216.34'], () => Response.json({ answer: 'changed', text: 'x'.repeat(SERVICE_TEXT_MAX + 1) }))).toMatchObject({ said: 'away' })
  })

  test('whoever stops waiting gets no answer at all', async () => {
    const stopped = AbortSignal.abort(new Error('nobody waits'))
    await expect(askService({ env: 'production', now: () => 0, resolve: async () => ['93.184.216.34'], fetch: () => Promise.reject(new Error('stopped')) }, rule, 'Hello', about, stopped)).rejects.toThrow('nobody waits')
  })
})
