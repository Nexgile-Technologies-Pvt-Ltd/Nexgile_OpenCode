/** DOR-2: the signature of a call to the address of a caller, and the hosts that may be named, without a database. */
import { describe, expect, test } from 'bun:test'
import { AGAIN_MS, GIVE_UP_MS, hostNamed, signedHeaders } from '../callbacks.ts'

describe('the signature', () => {
  test('is the one of the Standard Webhooks: their own example', () => {
    expect(signedHeaders(['whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw'], 'msg_p5jXN8AQM9LWM0D4loKWxJek', 1614265330_000, '{"test": 2432232314}')).toEqual({
      'content-type': 'application/json',
      'webhook-id': 'msg_p5jXN8AQM9LWM0D4loKWxJek',
      'webhook-timestamp': '1614265330',
      'webhook-signature': 'v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=',
    })
  })

  test('covers the id, the time and each letter of the body, and there is one for each secret', () => {
    const [a, b] = ['whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw', 'whsec_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA']
    const of = (...o: Parameters<typeof signedHeaders>) => signedHeaders(...o)['webhook-signature']!
    const one = of([a], 'x', 1_000, 'é {}')
    expect(new Set([one, of([b], 'x', 1_000, 'é {}'), of([a], 'y', 1_000, 'é {}'), of([a], 'x', 2_000, 'é {}'), of([a], 'x', 1_000, 'e {}')]).size).toBe(5)
    expect(of([a], 'x', 1_999, 'é {}')).toBe(one)
    expect(of([a, b], 'x', 1_000, 'é {}').split(' ')).toEqual([one, of([b], 'x', 1_000, 'é {}')])
  })
})

test('a change is tried again within the first minutes, then each hour, for a day', () => {
  expect([...AGAIN_MS]).toEqual([...AGAIN_MS].sort((a, b) => a - b))
  expect([AGAIN_MS[0], AGAIN_MS.at(-1), GIVE_UP_MS]).toEqual([10_000, 3_600_000, 86_400_000])
})

describe('a host', () => {
  const refused = (env: 'production' | 'test', typed: string): string => {
    try {
      return hostNamed(env, typed)
    } catch (err) {
      return (err as { code: string }).code
    }
  }

  test('is read from a name or an address', () => {
    for (const [typed, host] of [['ci.example.com', 'ci.example.com'], [' CI.Example.com ', 'ci.example.com'], ['https://ci.example.com/a?b=c#d', 'ci.example.com'], ['ci.example.com:8443', 'ci.example.com:8443'], ['ci.example.com:443', 'ci.example.com'], ['8.8.8.8', '8.8.8.8'], ['bücher.example', 'xn--bcher-kva.example']] as const) expect([typed, hostNamed('production', typed)]).toEqual([typed, host])
  })

  test('that is not on the internet is refused, on production also the ones of a developer', () => {
    const never = ['', ' ', 'intranet', 'printer.local', 'db.internal', 'db.internal.', 'localhost.', 'x.localhost', '10.0.0.1', '0x7f.1', '2130706433', '127.1', '169.254.169.254', '[fd00::1]', '[::ffff:127.0.0.1]', '*.example.org', 'http://ci.example.com', 'ftp://ci.example.com', 'https://a:b@ci.example.com', 'https://a@ci.example.com', 'ci example.com', 'https://']
    for (const typed of never) expect([typed, refused('production', typed)]).toEqual([typed, 'validation_failed'])
    for (const typed of ['localhost', 'localhost:9000', 'http://localhost:9000', '127.0.0.1', '[::1]:80', 'https://127.0.0.1']) expect([typed, refused('production', typed)]).toEqual([typed, 'validation_failed'])
    expect(refused('test', 'localhost:9000')).toBe('localhost:9000')
    expect(refused('test', '10.0.0.1')).toBe('validation_failed')
  })
})
