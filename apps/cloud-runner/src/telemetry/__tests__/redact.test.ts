/**
 * RUN-12 step 2: one test per rule (a match and a near miss), the registered values, the key names and errors.
 * Test values are built from parts at run time, so no secret scanner sees a whole one (.gitleaks.toml).
 */
import { afterEach, describe, expect, it } from 'bun:test'
import { ARTIFACT_SECRET_RULES } from '@nexgile/shared/artifacts/secret-check'
import {
  clearSecretValues,
  isSecretKeyName,
  MAX_REDACTED_SECRETS,
  redactText,
  redactValue,
  registerSecretValue,
  registeredSecretCount,
  secretValuesNow,
  serializeError,
  setRedactedWorkspace,
  withoutSecretValues,
} from '../redact.ts'

const j = (...parts: string[]) => parts.join('')
const ALNUM = 'aB3dE5fG7hJ9kL1mN2pQ4rS6tU8vW0xY'

afterEach(() => clearSecretValues())

describe('the runner rules', () => {
  const cases: Array<{ id: string; secret: string; near: string }> = [
    { id: 'jwt', secret: j('ey', 'JhbGciOiJIUzI1NiJ9', '.', 'eyJzdWIiOiIxIn0', '.', 'c2lnbmF0dXJl'), near: 'eyJ alone and keys like eyJ' },
    { id: 'platform-token', secret: j('nr', 's_', ALNUM), near: 'nrs_ and nrsx_abcd and a_nrs_' },
    { id: 'platform-token', secret: j('nr', 'b_', ALNUM), near: 'the nrb_ prefix' },
    { id: 'platform-token', secret: j('ng', 'p_', ALNUM), near: 'ngp_x' },
    { id: 'platform-token', secret: j('ng', 's_', ALNUM), near: 'ngs_' },
    { id: 'github-token', secret: j('gh', 's_', '12345_', 'eyJabc.def-ghi'), near: 'ghs_short' },
    { id: 'github-token', secret: j('gh', 'p_', ALNUM, ALNUM.slice(0, 4)), near: 'ghx_aaaaaaaaaaaa' },
    { id: 'gitlab-token', secret: j('gl', 'pat-', ALNUM.slice(0, 20)), near: 'glpat-short' },
    { id: 'atlassian-token', secret: j('ATC', 'TT3xFf', ALNUM, '=1A2B3C4D'), near: 'ATCTT3 and FATATT' },
    { id: 'atlassian-token', secret: j('ATA', 'TT3xFf', ALNUM), near: 'ATTATT3xFfabcdefgh' },
    { id: 'google-access-token', secret: j('ya', '29.', ALNUM), near: 'ya29.x and ya290' },
  ]
  for (const { id, secret, near } of cases) {
    it(`${id}: replaces ${secret.slice(0, 6)}… and leaves a near miss`, () => {
      const out = redactText(`before ${secret} after`)
      expect(out).toBe(`before [redacted:${id}] after`)
      expect(redactText(near)).toBe(near)
    })
  }

  it('bearer: any token after Bearer, the short `Bearer abc.def` too, any case', () => {
    expect(redactText('Bearer abc.def')).toBe('Bearer [redacted:bearer]')
    expect(redactText('sent bearer x+y/z== to it')).toBe('sent bearer [redacted:bearer] to it')
    expect(redactText('Authorization: Bearer abc.def')).not.toContain('abc.def')
    expect(redactText('a bearer.')).toBe('a bearer.')
  })

  it('url-credentials: the password of a URL, never the user or host', () => {
    expect(redactText(`fetch https://bob:${j('hunter', '2x')}@example.com/x`)).toBe('fetch https://bob:[redacted:url-credentials]@example.com/x')
    expect(redactText('https://example.com/a:b@c')).toBe('https://example.com/a:b@c')
  })

  it('path (OPS-07): the file of a repository, never the checkout itself or a file of the runner', () => {
    expect(redactText('Checkpoint msg-1: captured "/data/workspace/quarry/bench/src/load test.cpp"')).toBe('Checkpoint msg-1: captured "/data/workspace/quarry/bench/[redacted:path]"')
    expect(redactText('Prerequisite: tracked read of /data/workspace/quarry/bench/README.md (Read)')).toBe('Prerequisite: tracked read of /data/workspace/quarry/bench/[redacted:path] (Read)')
    expect(redactText('outside: /data/workspace/a/b/c.txt, /data/workspace/a/b/d/e.go')).toBe('outside: /data/workspace/a/b/[redacted:path], /data/workspace/a/b/[redacted:path]')
    for (const kept of ['cloned into /data/workspace/quarry/bench', 'Loaded 10 skills from /data/config/workspaces/cloud/.nexgile', '/app/apps/cloud-runner/README.md']) expect(redactText(kept)).toBe(kept)
    const once = redactText("read '/data/workspace/a/b/c d.txt' and /data/workspace/a/b/c")
    expect(once).toBe("read '/data/workspace/a/b/[redacted:path]' and /data/workspace/a/b/[redacted:path]")
    expect(redactText(once)).toBe(once)
  })
  it('takes them out too where the workspace lies elsewhere (MCH-11)', () => {
    try {
      setRedactedWorkspace('C:\\ProgramData\\Nexgile\\machine\\w\\a1b2\\workspace')
      const gone = '[redacted:path]'
      const shop = 'C:\\ProgramData\\Nexgile\\machine\\w\\a1b2\\workspace\\acme\\shop\\'
      expect(redactText(`read ${shop}src\\Basket.cs, "${shop}My App\\App.config"`)).toBe(`read ${shop}${gone}, "${shop}${gone}"`)
      expect(redactText(JSON.stringify({ file: `${shop}src\\Basket.cs` }))).toBe(JSON.stringify({ file: `${shop}${gone}` }))
      expect(redactText('c:/programdata/nexgile/machine/w/a1b2/workspace/acme/shop/src/Basket.cs')).toBe(`c:/programdata/nexgile/machine/w/a1b2/workspace/acme/shop/${gone}`)
      expect(redactText('/c/ProgramData/Nexgile/machine/w/a1b2/workspace/acme/shop/a.cs')).toEndWith(`/shop/${gone}`)
      // what the platform says keeps its name of the place
      expect(redactText('/data/workspace/a/b/c.txt')).toBe(`/data/workspace/a/b/${gone}`)
      for (const kept of [`cloned into ${shop.slice(0, -1)}`, 'C:\\ProgramData\\Nexgile\\machine\\packages\\1.8.0\\src\\index.ts']) expect(redactText(kept)).toBe(kept)
      setRedactedWorkspace('/opt/nexgile-machine/w/a1b2/workspace')
      expect(redactText('at /opt/nexgile-machine/w/a1b2/workspace/acme/shop/App.swift:3')).toBe(`at /opt/nexgile-machine/w/a1b2/workspace/acme/shop/${gone}`)
    } finally {
      setRedactedWorkspace(null)
    }
    expect(redactText('/opt/nexgile-machine/w/a1b2/workspace/acme/shop/App.swift')).toContain('App.swift')
  })

  it('email (OPS-04): any address, in words, quotes, URLs and errors; never an SSH remote, a version or a digest', () => {
    expect(redactText('invited jane.doe+cloud@example.org to the workspace')).toBe('invited [redacted:email] to the workspace')
    expect(redactText('"author":"Dev Person <dev@sub.example.co.uk>"')).toBe('"author":"Dev Person <[redacted:email]>"')
    expect(redactText('mailto:a_b%c@x-y.io, b@c.de')).toBe('mailto:[redacted:email], [redacted:email]')
    expect(redactText(`https://bob:${j('hunter', '2x')}@example.com/x`)).toBe('https://bob:[redacted:url-credentials]@example.com/x')
    for (const near of ['git@github.com:acme/app.git', 'react@18.3.1', 'nexgile/runner@sha256:abc', '@nexgile/shared', 'a @ b.com', 'x@localhost', 'user@host']) {
      expect(redactText(near)).toBe(near)
    }
  })
})

describe('ARTIFACT_SECRET_RULES', () => {
  const samples: Record<string, string> = {
    'secret.aws-access-key': j('AK', 'IA', 'ABCDEFGHIJKLMNOP'),
    'secret.aws-secret-key': j('aws_secret', '_access_key=', ALNUM, ALNUM).slice(0, 62),
    'secret.private-key': j('-----BEGIN ', 'RSA PRIVATE KEY', '-----'),
    'secret.api-token': j('sk', '-ant-', ALNUM),
    'secret.sk-key': j('sk', '-ab-', 'Ab1', ALNUM.slice(0, 17)),
    'secret.stripe-key': j('rk', '_test_', ALNUM),
    'secret.slack-webhook': j('hooks.slack.com/services/', 'T0123456', '/B0123456', '/', ALNUM.slice(0, 20)),
    'secret.stripe-webhook': j('wh', 'sec_', ALNUM),
    // shapes that no rule of the runner itself knows
    'secret.nexgile-token': j('ng', 'at_', ALNUM, ALNUM).slice(0, 60),
    'secret.gitlab-token': j('gl', 'ft-', ALNUM),
    'secret.atlassian-token': j('AT', 'BB', ALNUM),
  }

  it('has a sample here for every rule that is not also a runner rule', () => {
    const covered = new Set([...Object.keys(samples), 'secret.jwt', 'secret.bearer-token', 'secret.github-fine-grained'])
    expect(ARTIFACT_SECRET_RULES.map(r => r.id).filter(id => !covered.has(id))).toEqual([])
  })

  for (const [id, secret] of Object.entries(samples)) {
    it(`${id}: the match becomes [redacted:${id}]`, () => {
      const out = redactText(`x ${secret} y`)
      expect(out).not.toContain(secret)
      expect(out).toContain(`[redacted:${id}]`)
    })
  }

  it('leaves look-alikes: CSS classes, task- and disk- words, UUIDs', () => {
    for (const text of ['sk-circle-bounce-delay', 'task-1234 disk-full', '6f0c2b8e-4c1d-4e8e-9a51-1f0a2b3c4d5e', 'AKIA is a prefix']) {
      expect(redactText(text)).toBe(text)
    }
  })
})

describe('the shared text rules, as runner rules', () => {
  it('key=value shapes, Authorization headers and short sk- keys', () => {
    expect(redactText(j('api_key', '=', 'abcdef', '123456'))).toBe('api_key=[redacted:key-value]')
    expect(redactText('password: hunter2x')).toBe('password: [redacted:key-value]')
    expect(redactText('{"token":"opaque"}')).toBe('{"token":"[redacted:key-value]"}')
    expect(redactText('Authorization: Basic dXNlcjpwYXNz')).toBe('Authorization: [redacted:authorization]')
    expect(redactText('proxy-authorization=token abc')).toBe('proxy-authorization=[redacted:authorization]')
    expect(redactText(j('key ', 'sk', '-', 'abc123def456ghi7'))).toBe('key [redacted:api-key]')
    // Usage counters and similar words stay
    for (const text of ['inputTokens: 5', '"outputTokens":7', 'tokens=3', 'the secrets: 2 names']) expect(redactText(text)).toBe(text)
  })

  it('never replaces an earlier marker again', () => {
    expect(redactText('Authorization: Bearer abc.def')).toBe('Authorization: [redacted:authorization]')
    expect(redactText('token: Bearer abc.def')).toBe('token: [redacted:key-value] [redacted:bearer]')
    registerSecretValue('reg-1234')
    expect(redactText('password=reg-1234')).toBe('password=[redacted:registered]')
  })
})

describe('registerSecretValue', () => {
  it('replaces a registered value anywhere, also mid-word, every time, with regex metacharacters', () => {
    registerSecretValue('Pr0v1der.K*y')
    expect(redactText('abcPr0v1der.K*ydef and Pr0v1der.K*y')).toBe('abc[redacted:registered]def and [redacted:registered]')
    expect(redactText('Pr0v1derXK*y')).toBe('Pr0v1derXK*y')
  })

  it('replaces the longer of two values that hold one another whole', () => {
    registerSecretValue('short-val')
    registerSecretValue('short-value-longer')
    expect(redactText('[short-value-longer]')).toBe('[[redacted:registered]]')
  })

  it('ignores values under 4 characters and non-strings', () => {
    registerSecretValue('abc')
    registerSecretValue(undefined)
    registerSecretValue(null)
    expect(registeredSecretCount()).toBe(0)
    expect(redactText('abc')).toBe('abc')
  })

  it('keeps unicode values, and at most 2,000 values (the oldest go first)', () => {
    registerSecretValue('ключ-секрет-€')
    expect(redactText('a ключ-секрет-€ b')).toBe('a [redacted:registered] b')
    for (let i = 0; i < MAX_REDACTED_SECRETS + 5; i++) registerSecretValue(`value-${i}-xyz`)
    expect(registeredSecretCount()).toBe(MAX_REDACTED_SECRETS)
    expect(redactText('ключ-секрет-€')).toBe('ключ-секрет-€')
    expect(redactText(`value-${MAX_REDACTED_SECRETS + 4}-xyz`)).toBe('[redacted:registered]')
  })

  it('a value registered after the first line is caught from then on', () => {
    expect(redactText('late-secret-1')).toBe('late-secret-1')
    registerSecretValue('late-secret-1')
    expect(redactText('late-secret-1')).toBe('[redacted:registered]')
  })
})

describe('key names', () => {
  it('drops credential names, any case and spelling, never usage counters', () => {
    for (const k of ['token', 'Token', 'apiKey', 'api_key', 'API-KEY', 'password', 'Authorization', 'credential', 'credentials', 'secret', 'clientSecret', 'githubToken', 'access_token', 'cookie', 'set-cookie', 'privateKey', 'key']) {
      expect(isSecretKeyName(k)).toBe(true)
    }
    for (const k of ['inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheCreationTokens', 'maxTokens', 'tokenUsage', 'token_count', 'secrets', 'keyId', 'keys', 'author', 'monkey', 'name']) {
      expect(isSecretKeyName(k)).toBe(false)
    }
  })

  it('replaces values under those names at any depth, keeps yes/no and empty values, and redacts other strings', () => {
    const out = redactValue({
      token: 'opaque',
      nested: [{ apiKey: { any: 'thing' } }, { password: 1234 }],
      hasToken: true,
      secret: '',
      usage: { inputTokens: 5, outputTokens: 7, costUsd: 0.25 },
      note: j('nr', 's_', ALNUM),
    })
    expect(out).toEqual({
      token: '[redacted:key]',
      nested: [{ apiKey: '[redacted:key]' }, { password: '[redacted:key]' }],
      hasToken: true,
      secret: '',
      usage: { inputTokens: 5, outputTokens: 7, costUsd: 0.25 },
      note: '[redacted:platform-token]',
    })
  })

  it('makes any value writable: cycles, bigints, symbols, functions, dates, maps, sets, bytes, deep values', () => {
    const cyclic: Record<string, unknown> = { a: 1 }
    cyclic.self = cyclic
    let deep: Record<string, unknown> = { end: true }
    for (let i = 0; i < 12; i++) deep = { deep }
    const out = redactValue({ cyclic, big: 10n ** 20n, sym: Symbol('s'), fn: () => 1, at: new Date(0), bad: new Date(Number.NaN), map: new Map([['k', 'v']]), set: new Set([1]), bytes: new Uint8Array(3), nan: Number.NaN, deep }) as Record<string, unknown>
    expect(out.cyclic).toEqual({ a: 1, self: '[circular]' })
    expect(out.big).toBe('100000000000000000000')
    expect(out.sym).toBe('[symbol]')
    expect(out.fn).toBe('[function]')
    expect(out.at).toBe('1970-01-01T00:00:00.000Z')
    expect(out.bad).toBe('Invalid Date')
    expect(out.map).toEqual({ k: 'v' })
    expect(out.set).toEqual([1])
    expect(out.bytes).toBe('[3 bytes]')
    expect(out.nan).toBe('NaN')
    expect(JSON.stringify(out.deep)).toContain('[depth]')
    // A getter that throws
    const hostile = Object.defineProperty({}, 'x', { enumerable: true, get() { throw new Error('no') } })
    expect(redactValue(hostile)).toEqual({ x: '[unreadable]' })
  })
})

describe('errors', () => {
  it('name, message, stack and code, redacted, with the cause chain', () => {
    const jwt = j('ey', 'JhbGciOiJIUzI1NiJ9', '.', 'eyJzdWIiOiIxIn0', '.', 'c2ln')
    const err = Object.assign(new Error(`login failed for ${jwt}`, { cause: new TypeError(`Bearer ${'abc.def'}`) }), { code: 'E_AUTH' })
    const out = serializeError(err)
    expect(out.name).toBe('Error')
    expect(out.message).toBe('login failed for [redacted:jwt]')
    expect(out.stack).toContain('[redacted:jwt]')
    expect(out.stack).not.toContain(jwt)
    expect(out.code).toBe('E_AUTH')
    expect(out.cause).toMatchObject({ name: 'TypeError', message: 'Bearer [redacted:bearer]' })
  })

  it('non-Error throwables and errors whose message getter throws', () => {
    expect(serializeError('plain')).toEqual({ name: 'NonError', message: 'plain' })
    expect(serializeError(42)).toEqual({ name: 'NonError', message: '42' })
    expect(serializeError(null)).toEqual({ name: 'NonError', message: 'null' })
    expect(serializeError(undefined)).toEqual({ name: 'NonError', message: 'undefined' })
    expect(serializeError({ message: 'obj', token: 'x' })).toEqual({ name: 'NonError', message: 'obj' })
    expect(serializeError({ token: 'x' }).message).toBe('{"token":"[redacted:key]"}')
    const nasty = new Error('x')
    Object.defineProperty(nasty, 'message', { get() { throw new Error('getter') } })
    expect(serializeError(nasty).message).toBe('[unreadable message]')
    const loop = new Error('a') as Error & { cause?: unknown }
    loop.cause = loop
    expect(serializeError(loop).cause).toBeUndefined()
  })
})

describe('idempotence and cost', () => {
  it('redacting twice gives the same text, and a marker matches no rule', () => {
    registerSecretValue('reg-value-9')
    const text = `Bearer abc.def ${j('nr', 's_', ALNUM)} ${j('gl', 'pat-', ALNUM.slice(0, 20))} reg-value-9 password: x1y2z3 ${j('sk', '-ant-', ALNUM)} jane@example.org`
    const once = redactText(text)
    expect(redactText(once)).toBe(once)
    for (const m of once.match(/\[redacted:[a-z.-]+\]/g) ?? []) expect(redactText(m)).toBe(m)
  })

  // The p95 of 300 calls, in 5 rounds, keeping the best round: a slower redactor is slower in every round, while a
  // shared runner's pauses land in some rounds only (one round's p95 of a 16 KiB line was 3.8 ms on the macOS runner,
  // DSK-12)
  const p95 = (text: string) => {
    let best = Infinity
    for (let round = 0; round < 5; round++) {
      const times: number[] = []
      for (let i = 0; i < 300; i++) {
        const t = performance.now()
        redactText(text)
        times.push(performance.now() - t)
      }
      times.sort((a, b) => a - b)
      best = Math.min(best, times[Math.floor(times.length * 0.95)]!)
    }
    return best
  }

  it('costs little: a typical line under 0.05 ms and a 16 KiB line under 1 ms at p95, with 20 registered values', () => {
    for (let i = 0; i < 20; i++) registerSecretValue(`registered-value-${i}`)
    expect(p95('{"result":"ok","repository":"acme/app","seconds":1.25,"action":"fetch"} github.checkout')).toBeLessThan(0.05)
    expect(p95('The agent ran a tool call in the project and wrote a summary; nothing secret here. '.repeat(200).slice(0, 16 * 1024))).toBeLessThan(1)
  })
})

describe('a text for a person (SHW-4)', () => {
  it('has the mark in the place of each known value and is whole otherwise, and says when there is another value', () => {
    expect(withoutSecretValues('all of tulip-forty-two', '[secret]')).toBe('all of tulip-forty-two')
    const before = secretValuesNow()
    registerSecretValue('tulip-forty-two')
    registerSecretValue('$&-with-signs-in-it')
    expect(secretValuesNow()).toBeGreaterThan(before)
    const token = j('gh', 'p_', ALNUM)
    expect(withoutSecretValues(`tulip-forty-two and $&-with-signs-in-it and ${token} in /data/workspace/a/b/c.txt`, '[$&]')).toBe(`[$&] and [$&] and ${token} in /data/workspace/a/b/c.txt`)
    const now = secretValuesNow()
    registerSecretValue('tulip-forty-two')
    expect(secretValuesNow()).toBe(now)
  })
})
