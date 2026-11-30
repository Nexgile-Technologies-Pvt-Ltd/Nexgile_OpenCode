/**
 * RUN-04 step 3: the data keys (`data-key.ts`): the fetch from PLT-15's `protector-key` with its
 * retries and its 60 s limit, the key checks, the zeroing, and dev mode's key file.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DataKeyError, DataKeySet, decodeDataKey, fetchDataKeys, readDevDataKey } from '../data-key.ts'
import { setLogWriters } from '../log.ts'
import { createPlatformApi } from '../platform-api.ts'

let lines: string[] = []
let restore = () => {}
beforeAll(() => { restore = setLogWriters({ info: l => lines.push(l), warn: l => lines.push(l), error: l => lines.push(l) }) })
afterAll(() => restore())
const events = (name: string) => lines.filter(l => l.includes(` ${name} `)).map(l => JSON.parse(l.slice(l.indexOf('{'))))

const KEY = randomBytes(32).toString('base64')
const OLD = randomBytes(32).toString('base64')

/** A platform-api helper over a scripted fetch (no network, no backoff waits). */
function api(answers: Array<() => Response>) {
  let calls = 0
  const apiCalls: string[] = []
  const platform = createPlatformApi({
    baseUrl: 'http://platform.test',
    retries: 0,
    sleep: async () => {},
    fetch: async (url, init) => {
      apiCalls.push(`${init.method} ${new URL(url).pathname} ${(init.headers as Record<string, string>).authorization}`)
      const answer = answers[Math.min(calls++, answers.length - 1)]!
      return answer()
    },
  })
  return { platform, calls: () => calls, apiCalls }
}

/** A clock the sleeps move. */
function clock() {
  let t = 0
  return { now: () => t, sleep: async (ms: number) => { t += ms } }
}

describe('fetchDataKeys', () => {
  it('fetches the current and previous keys with the session token', async () => {
    lines = []
    const a = api([() => Response.json({ keyId: 'wk_v2_bbbbbbbb', key: KEY, previous: [{ keyId: 'wk_v1_aaaaaaaa', key: OLD }] })])
    const set = await fetchDataKeys(a.platform, () => 'nrs_session')
    expect(set.current.keyId).toBe('wk_v2_bbbbbbbb')
    expect(set.current.key.toString('base64')).toBe(KEY)
    expect(set.previous.map(k => k.keyId)).toEqual(['wk_v1_aaaaaaaa'])
    expect(set.find('wk_v1_aaaaaaaa')?.key.toString('base64')).toBe(OLD)
    expect(set.find('wk_v9_99999999')).toBeNull()
    expect(a.apiCalls).toEqual(['GET /internal/v1/runner/protector-key Bearer nrs_session'])
    expect(events('data_key.fetch')).toEqual([expect.objectContaining({ result: 'ok', keyId: 'wk_v2_bbbbbbbb', previous: 1, attempt: 1 })])
    // Never a key in a log line
    expect(lines.join('\n')).not.toContain(KEY)
    expect(lines.join('\n')).not.toContain(OLD)
  })

  it('retries a 500 and a network failure, then answers', async () => {
    lines = []
    const c = clock()
    const a = api([
      () => new Response('down', { status: 500 }),
      () => { throw new TypeError('connection refused') },
      () => Response.json({ keyId: 'wk_v1_aaaaaaaa', key: KEY, previous: [] }),
    ])
    const set = await fetchDataKeys(a.platform, () => 'nrs_x', { now: c.now, sleep: c.sleep })
    expect(set.current.keyId).toBe('wk_v1_aaaaaaaa')
    expect(a.calls()).toBe(3)
    expect(events('data_key.fetch').map(e => e.result)).toEqual(['retry', 'retry', 'ok'])
  })

  it('gives up after 60 s of 500s with exit 75', async () => {
    lines = []
    const c = clock()
    const a = api([() => new Response('down', { status: 500 })])
    const error = await fetchDataKeys(a.platform, () => 'nrs_x', { now: c.now, sleep: c.sleep }).catch(e => e)
    expect(error).toBeInstanceOf(DataKeyError)
    expect(error.exitCode).toBe(75)
    expect(error.message).toContain('could not be fetched in 60 s')
    expect(c.now()).toBe(60_000)
    expect(a.calls()).toBe(31) // a call every 2 s, the last at 60 s
    expect(events('data_key.fetch').at(-1)).toMatchObject({ result: 'failed', status: 500, seconds: 60 })
  })

  it('does not retry the platform\'s refusal (401, 403, 404) or a bad answer: exit 75 at once', async () => {
    for (const answer of [
      () => Response.json({ error: 'token_invalid' }, { status: 401 }),
      () => Response.json({ error: 'forbidden' }, { status: 403 }),
      () => Response.json({ error: 'not_faked' }, { status: 404 }),
      () => Response.json({ keyId: 'wk_v1_aaaaaaaa', key: 'short', previous: [] }),
      () => Response.json({ keyId: 'bad id with spaces', key: KEY, previous: [] }),
      () => Response.json({ keyId: 'wk_v1_aaaaaaaa', key: KEY, previous: [{ keyId: 'wk_v1_aaaaaaaa', key: OLD }] }),
    ]) {
      const c = clock()
      const a = api([answer])
      const error = await fetchDataKeys(a.platform, () => 'nrs_x', { now: c.now, sleep: c.sleep }).catch(e => e)
      expect(error).toBeInstanceOf(DataKeyError)
      expect(error.exitCode).toBe(75)
      expect(a.calls()).toBe(1)
    }
  })

  it('a deadline of 0 tries once (the heartbeat\'s refetch)', async () => {
    const a = api([() => new Response('down', { status: 503 })])
    await expect(fetchDataKeys(a.platform, () => 'nrs_x', { deadlineMs: 0 })).rejects.toBeInstanceOf(DataKeyError)
    expect(a.calls()).toBe(1)
  })
})

describe('DataKeySet', () => {
  it('keeps each key in a buffer of its own and zeroes every one', () => {
    const current = decodeDataKey(KEY)
    const previous = decodeDataKey(OLD)
    expect(current.buffer.byteLength).toBe(32) // not a slice of the shared pool
    const set = new DataKeySet({ keyId: 'a', key: current }, [{ keyId: 'b', key: previous }])
    expect(set.ids()).toEqual(['a', 'b'])
    set.zero()
    expect(current.equals(Buffer.alloc(32))).toBe(true)
    expect(previous.equals(Buffer.alloc(32))).toBe(true)
    expect(set.isZeroed).toBe(true)
    expect(set.find('a')).toBeNull()
  })

  it('refuses a key that is not 32 bytes, non-canonical base64 and a key id given twice', () => {
    expect(() => decodeDataKey(randomBytes(16).toString('base64'))).toThrow(DataKeyError)
    expect(() => decodeDataKey('not base64 at all!')).toThrow(DataKeyError)
    expect(() => new DataKeySet({ keyId: 'a', key: Buffer.alloc(32) }, [{ keyId: 'a', key: Buffer.alloc(32) }])).toThrow('appears twice')
    expect(() => new DataKeySet({ keyId: 'a', key: Buffer.alloc(31) }, [])).toThrow('32 bytes')
  })
})

describe('readDevDataKey', () => {
  const dir = mkdtempSync(join(tmpdir(), 'runner-dev-key-'))
  it('reads openssl rand -base64 32 output, with a key id from its digest', () => {
    writeFileSync(join(dir, 'k1'), `${KEY}\n`)
    writeFileSync(join(dir, 'k2'), `${OLD}\n`)
    const a = readDevDataKey(join(dir, 'k1'))
    const again = readDevDataKey(join(dir, 'k1'))
    const b = readDevDataKey(join(dir, 'k2'))
    expect(a.current.keyId).toMatch(/^dev_[0-9a-f]{8}$/)
    expect(again.current.keyId).toBe(a.current.keyId)
    expect(b.current.keyId).not.toBe(a.current.keyId)
    expect(a.current.key.toString('base64')).toBe(KEY)
  })

  it('refuses a file that is not 32 bytes of base64 (exit 78), without printing it', () => {
    writeFileSync(join(dir, 'bad'), 'my-secret-text-1234\n')
    const error = (() => { try { readDevDataKey(join(dir, 'bad')) } catch (e) { return e as DataKeyError } })()!
    expect(error.exitCode).toBe(78)
    expect(error.message).toBe('NEXGILE_RUNNER_DEV_DATA_KEY_FILE must hold 32 bytes in base64 (openssl rand -base64 32)')
    expect(() => readDevDataKey(join(dir, 'missing'))).toThrow('NEXGILE_RUNNER_DEV_DATA_KEY_FILE names a file the runner cannot read')
  })
})
