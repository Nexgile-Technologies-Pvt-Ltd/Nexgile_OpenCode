/**
 * OPS-10: the launch gate only reads. During full runs against recorded answers every request `check.ts` makes is a
 * GET, logged with no credential in its URL, and each credential goes only to its own host; a write is refused before
 * anything is sent.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { send, WriteRefused, type RequestRecord } from '../sources'
import { GITHUB_TOKEN, METRICS_KEY, METRICS_URL, OPERATOR_TOKEN, passingWorld, removeRepos, runWorld, STATUS_PAGE, STATUS_URL, WEB_URL } from './world'

afterAll(removeRepos)

describe('a full run with recorded answers', () => {
  for (const [product, stage, env] of [['cloud', 'paid', 'production'], ['specs', 'paid', 'staging'], ['cloud', 'closed-beta', 'production']] as const) {
    test(`${product} at ${stage} in ${env}: every request is a GET, and every request is in the run's log`, async () => {
      const { report, calls } = await runWorld(passingWorld(), { product, stage, env })
      expect(calls.length).toBeGreaterThan(40)
      expect([...new Set(calls.map((c) => c.method))]).toEqual(['GET'])
      expect([...new Set(report.requests.map((r) => r.method))]).toEqual(['GET'])
      expect(report.requests.length).toBe(calls.length)
      for (const r of report.requests) expect(r.status).toBe(200)
    })
  }

  test('each credential goes only to its own host; the public pages get none', async () => {
    const { calls } = await runWorld(passingWorld(), { product: 'cloud', stage: 'paid' })
    for (const call of calls) {
      const url = new URL(call.url)
      if (url.origin === 'https://api.github.com') expect(call.authorization).toBe(`Bearer ${GITHUB_TOKEN}`)
      else if (url.origin === METRICS_URL) expect(call.authorization).toBe(`Bearer ${METRICS_KEY}`)
      else if (url.href === STATUS_URL) expect(call.authorization).toBe(`Bearer ${OPERATOR_TOKEN}`)
      else {
        expect([WEB_URL, STATUS_PAGE]).toContain(url.origin)
        expect(call.authorization).toBeNull()
      }
    }
    expect(new Set(calls.map((c) => new URL(c.url).origin))).toEqual(new Set(['https://api.github.com', METRICS_URL, 'https://ops.example.test', WEB_URL, STATUS_PAGE]))
  })

  test('the log keeps no credential: query values named like one are redacted', async () => {
    const log: RequestRecord[] = []
    await send('metrics', async () => new Response('{}'), log, 'https://user:pw@metrics.example.test/api/v1/query?query=up&api_key=abc&token=def')
    expect(log).toEqual([{ source: 'metrics', method: 'GET', url: 'https://metrics.example.test/api/v1/query?query=up&api_key=redacted&token=redacted', status: 200 }])
  })
})

describe('a write is refused before it is sent', () => {
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'post']) {
    test(method, async () => {
      const log: RequestRecord[] = []
      let sent = 0
      const fetchFn = async () => {
        sent++
        return new Response('{}')
      }
      await expect(send('github', fetchFn, log, 'https://api.github.com/repos/acme/nexgile/issues', { method })).rejects.toBeInstanceOf(WriteRefused)
      expect(sent).toBe(0)
      expect(log).toEqual([])
    })
  }

  test('no file of the command names a write method', () => {
    const dir = join(import.meta.dir, '..')
    const files = [...readdirSync(dir).filter((f) => f.endsWith('.ts')), ...readdirSync(join(dir, 'checks')).map((f) => `checks/${f}`)]
    expect(files.length).toBeGreaterThan(8)
    for (const file of files) {
      const text = readFileSync(join(dir, file), 'utf8')
      expect({ file, writes: text.match(/method:\s*['"`](POST|PUT|PATCH|DELETE)/gi) ?? [] }).toEqual({ file, writes: [] })
    }
  })
})
