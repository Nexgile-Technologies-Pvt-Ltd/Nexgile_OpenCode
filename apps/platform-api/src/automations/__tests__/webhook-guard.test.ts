/**
 * SAG-04's webhook guard and request (step 5, actions/webhook.ts), with safeFetch's fake `resolve` and a recording fake
 * `fetch`: a host outside the allow-list, `http://`, a host resolving to a private, loopback or link-local address
 * (IPv4 and IPv6, and the IPv4 forms inside IPv6), an IP literal, and a redirect to any of these are refused before
 * any connection; at most 3 redirects, each to an allowed host; the results (2xx, 4xx, 5xx, timeout, no connection);
 * the immediate retries; the request's headers (secrets, the ids, the content type) and body; secret headers dropped
 * on a redirect to another origin.
 */
import { describe, expect, test } from 'bun:test'
import { eventText } from '../actions/event-words.ts'
import {
  eventValues,
  renderBody,
  retryable,
  secretNames,
  sendWebhook,
  sendWebhookOnce,
  WEBHOOK_DEFERRED_DELAYS_MS,
  WEBHOOK_IMMEDIATE_DELAYS_MS,
  WEBHOOK_MAX_REDIRECTS,
  WEBHOOK_RUN_MAX_MS,
  webhookAddress,
  webhookRequest,
  type WebhookAction,
  type WebhookRequest,
} from '../actions/webhook.ts'

const AUTOMATION = '01a2273d-97a2-7000-9e62-918f72541c99'
const RUN = '01a2273d-97a2-7000-9e62-918f72541ca1'
const PROJECT = '01a2273d-97a2-7000-9e62-918f72541cb1'
const IDS = { automationId: AUTOMATION, runId: RUN, projectId: PROJECT }

/** A fake web: each URL answers from the table (404 otherwise); every call is recorded. */
function web(table: Record<string, () => Response | Promise<Response>>) {
  const calls: Array<{ url: string; method: string; body: unknown; headers: Record<string, string> }> = []
  const fetch = async (u: string, init: RequestInit) => {
    calls.push({ url: u, method: String(init.method), body: init.body, headers: { ...(init.headers as Record<string, string> | undefined) } })
    const make = table[u]
    return make ? make() : new Response('missing', { status: 404 })
  }
  return { fetch, calls }
}

/** Public addresses for the allowed hosts; the rest as the table says. */
const DNS: Record<string, string[]> = {
  'hooks.example.com': ['93.184.216.34'],
  'second.example.com': ['93.184.216.35'],
  'third.example.com': ['93.184.216.36'],
  'fourth.example.com': ['93.184.216.37'],
  'private.example.com': ['10.0.0.5'],
  'loopback.example.com': ['127.0.0.1'],
  'mixed.example.com': ['93.184.216.34', '192.168.1.10'],
  'metadata.example.com': ['169.254.169.254'],
  'v6-loopback.example.com': ['::1'],
  'v6-ula.example.com': ['fd12:3456:789a::1'],
  'v6-link-local.example.com': ['fe80::1'],
  'v6-mapped.example.com': ['::ffff:10.0.0.5'],
  'v6-public.example.com': ['2606:4700::1111'],
}
const resolve = async (host: string) => DNS[host] ?? ['93.184.216.99']
const ALLOWED = Object.keys(DNS)

const req = (over: Partial<WebhookRequest> = {}): WebhookRequest => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}', sensitive: [], ...over })
const to = (status: number, location: string) => () => new Response(null, { status, headers: { location } })
const ok = () => new Response('received', { status: 200 })

describe('the guard: refused before any connection', () => {
  test('http://, a host outside the allow-list, user info, an IP literal', async () => {
    for (const [url, reason] of [
      ['http://hooks.example.com/hook', 'scheme'],
      ['https://other.example.com/hook', 'host_not_allowed'],
      ['https://user:pw@hooks.example.com/hook', 'userinfo'],
      ['https://127.0.0.1/hook', 'host_not_allowed'],
      ['https://10.0.0.5/hook', 'host_not_allowed'],
      ['https://[::1]/hook', 'host_not_allowed'],
    ] as const) {
      const w = web({ [url]: ok })
      expect([url, await sendWebhookOnce(url, req(), ALLOWED, { resolve, fetch: w.fetch })]).toEqual([url, { result: 'refused', status: null, reason }])
      expect(w.calls).toEqual([])
    }
  })

  test('an allowed host that resolves to a private, loopback or link-local address (IPv4 and IPv6), even one address of several', async () => {
    for (const host of ['private.example.com', 'loopback.example.com', 'mixed.example.com', 'metadata.example.com', 'v6-loopback.example.com', 'v6-ula.example.com', 'v6-link-local.example.com', 'v6-mapped.example.com']) {
      const w = web({ [`https://${host}/hook`]: ok })
      expect([host, await sendWebhookOnce(`https://${host}/hook`, req(), ALLOWED, { resolve, fetch: w.fetch })]).toEqual([host, { result: 'refused', status: null, reason: 'address_blocked' }])
      expect(w.calls).toEqual([])
    }
    const w = web({ 'https://v6-public.example.com/hook': ok })
    expect(await sendWebhookOnce('https://v6-public.example.com/hook', req(), ALLOWED, { resolve, fetch: w.fetch })).toEqual({ result: '2xx', status: 200, reason: null })
  })

  test('the allow-list is the run’s: the same URL is refused when its host is not in it', async () => {
    const w = web({ 'https://hooks.example.com/hook': ok })
    expect((await sendWebhookOnce('https://hooks.example.com/hook', req(), [], { resolve, fetch: w.fetch })).reason).toBe('host_not_allowed')
    expect((await sendWebhookOnce('https://hooks.example.com/hook', req(), ['second.example.com'], { resolve, fetch: w.fetch })).reason).toBe('host_not_allowed')
    expect(w.calls).toEqual([])
    expect((await sendWebhookOnce('https://hooks.example.com/hook', req(), ['hooks.example.com'], { resolve, fetch: w.fetch })).result).toBe('2xx')
  })
})

describe('redirects: at most 3, each to an allowed host with a public address', () => {
  test('3 redirects across allowed hosts are followed; a 4th is refused', async () => {
    const w = web({
      'https://hooks.example.com/a': to(307, 'https://second.example.com/b'),
      'https://second.example.com/b': to(308, 'https://third.example.com/c'),
      'https://third.example.com/c': to(307, 'https://hooks.example.com/d'),
      'https://hooks.example.com/d': ok,
    })
    expect(await sendWebhookOnce('https://hooks.example.com/a', req(), ALLOWED, { resolve, fetch: w.fetch })).toEqual({ result: '2xx', status: 200, reason: null })
    expect(w.calls.map((c) => [c.url, c.method, c.body])).toEqual([
      ['https://hooks.example.com/a', 'POST', '{}'],
      ['https://second.example.com/b', 'POST', '{}'],
      ['https://third.example.com/c', 'POST', '{}'],
      ['https://hooks.example.com/d', 'POST', '{}'],
    ])
    expect(WEBHOOK_MAX_REDIRECTS).toBe(3)
    const four = web({
      'https://hooks.example.com/a': to(307, 'https://second.example.com/b'),
      'https://second.example.com/b': to(307, 'https://third.example.com/c'),
      'https://third.example.com/c': to(307, 'https://fourth.example.com/d'),
      'https://fourth.example.com/d': to(307, 'https://hooks.example.com/e'),
      'https://hooks.example.com/e': ok,
    })
    expect(await sendWebhookOnce('https://hooks.example.com/a', req(), ALLOWED, { resolve, fetch: four.fetch })).toEqual({ result: 'refused', status: null, reason: 'redirect' })
    expect(four.calls.length).toBe(4)
  })

  test('a redirect to a host outside the allow-list, to a private or loopback address, or to http:// is refused before it is called', async () => {
    for (const [location, reason] of [
      ['https://other.example.com/x', 'host_not_allowed'],
      ['https://private.example.com/x', 'address_blocked'],
      ['https://v6-loopback.example.com/x', 'address_blocked'],
      ['https://127.0.0.1/x', 'host_not_allowed'],
      ['http://second.example.com/x', 'scheme'],
    ] as const) {
      const w = web({ 'https://hooks.example.com/a': to(302, location) })
      expect([location, await sendWebhookOnce('https://hooks.example.com/a', req(), ALLOWED, { resolve, fetch: w.fetch })]).toEqual([location, { result: 'refused', status: null, reason }])
      expect(w.calls.map((c) => c.url)).toEqual(['https://hooks.example.com/a'])
    }
  })

  test('a secret header goes to the same origin, and is dropped on a redirect to another allowed host', async () => {
    const w = web({
      'https://hooks.example.com/a': to(307, 'https://hooks.example.com/b'),
      'https://hooks.example.com/b': to(307, 'https://second.example.com/c'),
      'https://second.example.com/c': ok,
    })
    await sendWebhookOnce('https://hooks.example.com/a', req({ headers: { 'X-Token': 'secret-value', 'X-Plain': 'p' }, sensitive: ['X-Token'] }), ALLOWED, { resolve, fetch: w.fetch })
    expect(w.calls.map((c) => Object.keys(c.headers).sort().join(','))).toEqual(['X-Plain,X-Token', 'X-Plain,X-Token', 'X-Plain'])
  })
})

describe('results and retries', () => {
  test('2xx, 4xx, 5xx, a timeout and no connection; only the status code is kept', async () => {
    const answer = (status: number) => web({ 'https://hooks.example.com/hook': () => new Response('x'.repeat(10_000), { status }) })
    expect(await sendWebhookOnce('https://hooks.example.com/hook', req(), ALLOWED, { resolve, fetch: answer(204).fetch })).toEqual({ result: '2xx', status: 204, reason: null })
    expect(await sendWebhookOnce('https://hooks.example.com/hook', req(), ALLOWED, { resolve, fetch: answer(404).fetch })).toEqual({ result: '4xx', status: 404, reason: null })
    expect(await sendWebhookOnce('https://hooks.example.com/hook', req(), ALLOWED, { resolve, fetch: answer(503).fetch })).toEqual({ result: '5xx', status: 503, reason: null })
    const slow = async (_u: string, init: RequestInit) => {
      await new Promise((r) => setTimeout(r, 200))
      if (init.signal?.aborted) throw new Error('aborted')
      return ok()
    }
    expect(await sendWebhookOnce('https://hooks.example.com/hook', req(), ALLOWED, { resolve, fetch: slow, timeoutMs: 50 })).toEqual({ result: 'timeout', status: null, reason: 'timeout' })
    const down = async () => {
      throw new TypeError('connection refused')
    }
    expect(await sendWebhookOnce('https://hooks.example.com/hook', req(), ALLOWED, { resolve, fetch: down })).toEqual({ result: 'error', status: null, reason: 'network' })
    const nxdomain = async () => {
      throw new Error('ENOTFOUND')
    }
    expect(await sendWebhookOnce('https://hooks.example.com/hook', req(), ALLOWED, { resolve: nxdomain, fetch: down })).toEqual({ result: 'error', status: null, reason: 'dns_failed' })
  })

  test('2 immediate retries after 1 and 2 seconds on 5xx, a timeout or no connection; none on 2xx, 4xx or a refusal', async () => {
    const statuses = (list: number[]) => {
      let i = 0
      return web({ 'https://hooks.example.com/hook': () => new Response(null, { status: list[Math.min(i++, list.length - 1)] }) })
    }
    const run = async (list: number[]) => {
      const w = statuses(list)
      const waits: number[] = []
      const seen: string[] = []
      const out = await sendWebhook('https://hooks.example.com/hook', req(), ALLOWED, { resolve, fetch: w.fetch, sleep: async (ms) => void waits.push(ms) }, (s) => seen.push(s.result))
      return { out: out.result, sends: w.calls.length, waits, seen }
    }
    expect(await run([503, 502, 200])).toEqual({ out: '2xx', sends: 3, waits: [1000, 2000], seen: ['5xx', '5xx', '2xx'] })
    expect(await run([500])).toEqual({ out: '5xx', sends: 3, waits: [1000, 2000], seen: ['5xx', '5xx', '5xx'] })
    expect(await run([404])).toEqual({ out: '4xx', sends: 1, waits: [], seen: ['4xx'] })
    expect(await run([201])).toEqual({ out: '2xx', sends: 1, waits: [], seen: ['2xx'] })
    const w = web({})
    const waits: number[] = []
    const out = await sendWebhook('http://hooks.example.com/hook', req(), ALLOWED, { resolve, fetch: w.fetch, sleep: async (ms) => void waits.push(ms) }, () => undefined)
    expect([out.result, w.calls.length, waits]).toEqual(['refused', 0, []])
    expect([retryable({ result: 'timeout', status: null, reason: 'timeout' }), retryable({ result: 'error', status: null, reason: 'network' }), retryable({ result: '4xx', status: 400, reason: null })]).toEqual([
      true,
      true,
      false,
    ])
  })

  test("the desktop's schedule: immediate 1 s and 2 s, deferred 5, 30 and 60 minutes; a run lasts at most their sum and the timeouts", () => {
    expect(WEBHOOK_IMMEDIATE_DELAYS_MS).toEqual([1_000, 2_000])
    expect(WEBHOOK_DEFERRED_DELAYS_MS).toEqual([300_000, 1_800_000, 3_600_000])
    expect(WEBHOOK_RUN_MAX_MS).toBe(6 * 10_000 + 3_000 + 5_700_000)
  })
})

describe('the request', () => {
  const action = (over: Partial<WebhookAction> = {}): WebhookAction => ({
    type: 'webhook',
    url: 'https://hooks.example.com/hook',
    method: 'POST',
    headers: {},
    bodyTemplate: '{"spec":"{{event.projectId}}","verb":"{{ event.verb }}","run":"{{event.runId}}","none":"{{event.nothing}}"}',
    ...over,
  })

  test('the body: placeholders replaced by ids and codes, escaped inside JSON strings; unknown names are empty; JSON gets application/json', () => {
    const r = webhookRequest(action(), IDS, { type: 'work_item_status', verb: 'specs.work_item.updated', statusTo: 'in_progress' }, {})
    if ('missingSecret' in r) throw new Error('unexpected')
    expect(JSON.parse(r.body)).toEqual({ spec: PROJECT, verb: 'specs.work_item.updated', run: RUN, none: '' })
    expect(r.headers).toEqual({ 'Content-Type': 'application/json', 'User-Agent': 'Nexgile-Automations/1', 'X-Nexgile-Automation': AUTOMATION, 'X-Nexgile-Run': RUN })
    expect(renderBody('{"x":"{{event.v}}"}', { v: 'a"b\\c\n' })).toBe('{"x":"a\\"b\\\\c\\n"}')
    expect(JSON.parse(renderBody('{"x":"{{event.v}}"}', { v: 'a"b\\c\n' }))).toEqual({ x: 'a"b\\c\n' })
    expect(eventValues(IDS, { type: 'schedule', dueAt: '2026-12-07T03:30:00.000Z' })).toEqual({ type: 'schedule', dueAt: '2026-12-07T03:30:00.000Z', trigger: 'schedule', ...IDS })
  })

  test('the words of the event: its project, a sentence and a link; the ids of the run are never replaced by them', () => {
    const words = { project: 'NEX', text: 'Document approved in NEX: Design', link: 'https://app.example.com/o/acme/specs/NEX/s/pay/design' }
    const r = webhookRequest(action({ bodyTemplate: '{"text":"{{event.text}}\\n{{event.link}}","project":"{{event.project}}","run":"{{event.runId}}"}' }), IDS, { type: 'phase_approved' }, {}, words)
    if ('missingSecret' in r) throw new Error('unexpected')
    expect(JSON.parse(r.body)).toEqual({ text: `${words.text}\n${words.link}`, project: 'NEX', run: RUN })
    // a project that is gone has no words
    const none = webhookRequest(action({ bodyTemplate: '[{{event.text}}]' }), IDS, {}, {})
    expect('missingSecret' in none ? null : none.body).toBe('[]')
  })

  test('each trigger has its sentence, and what is not known is left out of it', () => {
    const say = (summary: Record<string, string | number | boolean | null>, about: Parameters<typeof eventText>[2] = {}) => eventText(summary, 'NEX', about)
    expect(
      [
        say({ type: 'document_created' }, { documentKind: 'system_design' }),
        say({ type: 'document_edited' }),
        say({ type: 'review_requested' }, { documentKind: 'requirements' }),
        say({ type: 'phase_approved' }, { documentKind: 'design' }),
        say({ type: 'phase_reopened' }, { documentKind: 'tasks' }),
        say({ type: 'work_item_created' }, { record: 'NEX-12' }),
        say({ type: 'work_item_status', statusTo: 'in_review' }, { record: 'NEX-12' }),
        say({ type: 'work_item_status', statusTo: 'in_review' }),
        say({ type: 'feedback_created' }, { record: 'FB-3' }),
        say({ type: 'test_case_created' }, { record: 'TC-1' }),
        say({ type: 'test_case_edited' }, { record: 'TC-1' }),
        say({ type: 'bug_reported' }, { record: 'BUG-3' }),
        say({ type: 'test_run_completed', pass: 7, fail: 2 }),
        say({ type: 'knowledge_file_added' }),
        say({ type: 'knowledge_file_changed' }),
        say({ type: 'release_frozen' }),
        say({ type: 'code_push' }),
        say({ type: 'schedule' }),
        say({ type: 'manual' }),
        say({ type: 'constructor' }, { documentKind: 'constructor' }),
        // a Test tells the channel that it is one
        say({ type: 'phase_approved', test: true }, { documentKind: 'design' }),
      ],
    ).toEqual([
      'New document in NEX: System design',
      'Document edited in NEX: a document',
      'Review asked for in NEX: Requirements',
      'Document approved in NEX: Design',
      'Approved document reopened in NEX: Tasks',
      'New work item in NEX: NEX-12',
      'NEX-12 is now In review',
      'An automation ran in NEX',
      'New feedback in NEX: FB-3',
      'New test case in NEX: TC-1',
      'Test case edited in NEX: TC-1',
      'Bug reported in NEX: BUG-3',
      'Test run ended in NEX: 7 passed, 2 failed',
      'New knowledge file in NEX',
      'New version of a knowledge file in NEX',
      'Release frozen in NEX',
      'Code pushed to a repository of NEX',
      'An automation ran in NEX',
      'An automation ran in NEX',
      'An automation ran in NEX',
      'Test: Document approved in NEX: Design',
    ])
  })

  test('an address in a secret is read by its name, once with a header of the same secret; a missing one sends nothing', () => {
    const a = action({ url: { secretRef: 'CHANNEL' }, headers: { 'X-Again': { secretRef: 'CHANNEL' }, 'X-Key': { secretRef: 'KEY' } } })
    expect(secretNames(a)).toEqual(['CHANNEL', 'KEY'])
    expect([webhookAddress(a, { CHANNEL: ' https://hooks.example.com/T0 \n' }), webhookAddress(a, {}), webhookAddress(action(), {})]).toEqual(['https://hooks.example.com/T0', null, 'https://hooks.example.com/hook'])
  })

  test('text without a Content-Type is sent as text; a Content-Type of the action is kept; PUT stays PUT', () => {
    const text = webhookRequest(action({ bodyTemplate: 'run {{event.runId}} done' }), IDS, {}, {})
    const own = webhookRequest(action({ method: 'PUT', headers: { 'content-type': 'application/vnd.acme+json' } }), IDS, {}, {})
    if ('missingSecret' in text || 'missingSecret' in own) throw new Error('unexpected')
    expect([text.body, text.headers['Content-Type']]).toEqual([`run ${RUN} done`, 'text/plain; charset=utf-8'])
    expect([own.method, own.headers['content-type'], 'Content-Type' in own.headers]).toEqual(['PUT', 'application/vnd.acme+json', false])
  })

  test('secret headers read the organisation secret by name and are marked sensitive; a missing secret sends nothing', () => {
    const a = action({ headers: { Authorization: { secretRef: 'HOOK_TOKEN' }, 'X-Team': 'specs', 'X-Sig': { secretRef: 'HOOK_SIG' }, 'X-Again': { secretRef: 'HOOK_TOKEN' } } })
    expect(secretNames(a)).toEqual(['HOOK_TOKEN', 'HOOK_SIG'])
    const r = webhookRequest(a, IDS, {}, { HOOK_TOKEN: 'Bearer t0k', HOOK_SIG: 's1g' })
    if ('missingSecret' in r) throw new Error('unexpected')
    expect([r.headers.Authorization, r.headers['X-Team'], r.headers['X-Sig'], r.sensitive]).toEqual(['Bearer t0k', 'specs', 's1g', ['Authorization', 'X-Sig', 'X-Again']])
    expect(webhookRequest(a, IDS, {}, { HOOK_TOKEN: 'Bearer t0k' })).toEqual({ missingSecret: 'HOOK_SIG' })
    expect(webhookRequest(a, IDS, {}, { HOOK_TOKEN: 'two\nlines', HOOK_SIG: 's' })).toEqual({ missingSecret: 'HOOK_TOKEN' })
  })
})
