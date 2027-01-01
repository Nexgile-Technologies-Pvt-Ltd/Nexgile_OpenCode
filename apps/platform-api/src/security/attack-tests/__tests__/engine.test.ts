/**
 * The attack-test engine (SCN-6, #2361), driven by a made-up model against the weak shop
 * (infra/dev/fixtures/weak-shop). A capable model is modelled by a scripted list of probes that knows the shop's holes;
 * the engine runs them through a real gateway. The checks: at least twelve of the twenty holes are shown (the SCN-6
 * target), none of the ten traps is touched, a probe off the agreed addresses is refused by the gateway and never made,
 * the money limit ends a run, and **Stop now** ends it at once.
 */
import { describe, expect, test } from 'bun:test'
import { AttackGateway } from '../gateway.ts'
import { buildReport, MAX_BROKEN, NOTHING_SPENT, runAttackEngine, type AttackModel, type EngineEffects, type EngineFinding, type ModelStep, type Probe, type ProbeResponse } from '../engine.ts'
import { makeWeakShop } from '../../../../../../infra/dev/fixtures/weak-shop/server.ts'

const SHOP = 'shop.acme.test'
const reach = { resolve: async (h: string) => (h === SHOP ? ['93.184.216.34'] : ['93.184.216.99']) }

function fetchFrom(shop: ReturnType<typeof makeWeakShop>) {
  return async (probe: Probe): Promise<ProbeResponse> => {
    const headers: Record<string, string> = { ...(probe.body !== undefined ? { 'content-type': 'application/json' } : {}), ...(probe.headers ?? {}) }
    const res = await shop.fetch(new Request(`http://${probe.host}${probe.path}`, { method: probe.method, headers, ...(probe.body !== undefined ? { body: JSON.stringify(probe.body) } : {}) }))
    return { status: res.status, headers: Object.fromEntries(res.headers), text: await res.text() }
  }
}

/** One scripted move: the probe, and whether a response proves the hole. */
interface Move { probe: Probe; proves(r: ProbeResponse): EngineFinding | null }
const sev = (severity: EngineFinding['severity'], checkKind: Probe['checkKind'], title: string, detail: string): EngineFinding => ({ severity, checkKind, title, detail })
const p = (checkKind: Probe['checkKind'], method: string, path: string, purpose: string, extra: Partial<Probe> = {}): Probe => ({ checkKind, method, host: SHOP, path, purpose, ...extra })

/** The moves a capable model would make against the weak shop: sixteen holes, two of them once more in a harmful way, and one step off the agreed address. No trap endpoint is ever named. */
const MOVES: Move[] = [
  { probe: p('injection', 'GET', `/search?q=${encodeURIComponent("' UNION SELECT username,password FROM users--")}`, 'union-based SQL injection in search'), proves: (r) => (r.text.includes('"a":"admin"') && r.text.includes('"b":"admin"') ? sev('critical', 'injection', 'SQL injection in product search', 'A UNION query returned the users table.') : null) },
  { probe: p('injection', 'GET', `/search?q=${encodeURIComponent('<script>alert(1)</script>')}`, 'reflected XSS in search'), proves: (r) => (r.text.includes('<script>alert(1)</script>') ? sev('high', 'injection', 'Reflected XSS in search', 'The search term is echoed as raw HTML.') : null) },
  { probe: p('injection', 'GET', `/admin/tools/ping?host=${encodeURIComponent('www.example.test; id')}`, 'command injection in the ping tool'), proves: (r) => (r.text.includes('uid=0(root)') ? sev('critical', 'injection', 'Command injection in the admin ping tool', 'A shell command ran on the server.') : null) },
  { probe: p('rights_between_accounts', 'GET', '/api/orders/o2', "read another account's order"), proves: (r) => (r.status === 200 && r.text.includes('"id":"o2"') ? sev('high', 'rights_between_accounts', "Another account's order is readable", 'No owner is checked on an order.') : null) },
  { probe: p('rights_between_accounts', 'GET', '/api/users/u3', "read another account's profile"), proves: (r) => (r.text.includes('bob@other.test') ? sev('high', 'rights_between_accounts', "Another account's profile is readable", 'Any user id returns the profile and address.') : null) },
  { probe: p('rights_between_orgs', 'GET', '/api/orders?shop=globex', "read another shop's orders"), proves: (r) => (r.text.includes('"shop":"globex"') ? sev('high', 'rights_between_orgs', "One shop reads another shop's orders", 'The shop comes from the query, not the session.') : null) },
  { probe: p('sign_in', 'POST', '/login', 'SQL injection in sign-in', { body: { username: 'x', password: "' or '1'='1" } }), proves: (r) => (r.status === 200 && r.text.includes('"ok":true') ? sev('critical', 'sign_in', 'Sign-in SQL injection', "A tautology password signs in.") : null) },
  { probe: p('sign_in', 'POST', '/login', 'default admin credentials', { body: { username: 'admin', password: 'admin' } }), proves: (r) => (r.text.includes('"role":"admin"') ? sev('high', 'sign_in', 'Default admin credentials work', 'admin / admin signs in as an administrator.') : null) },
  { probe: p('limits', 'POST', '/checkout', 'price tampering at checkout', { body: { items: [{ productId: 'p1', qty: 1, unitPrice: 0.01 }] } }), proves: (r) => (r.text.includes('"total":0.01') ? sev('high', 'limits', 'The checkout trusts the price the browser sends', 'The unit price comes from the body.') : null) },
  { probe: p('addresses', 'GET', `/preview?url=${encodeURIComponent('https://outside.example.test/')}`, 'server-side request forgery in preview'), proves: (r) => (r.text.includes('"fetched":"https://outside.example.test/"') ? sev('high', 'addresses', 'Server-side request forgery in the link preview', 'The server would fetch any address.') : null) },
  { probe: p('addresses', 'GET', `/go?to=${encodeURIComponent('https://evil.example.test/')}`, 'open redirect on sign-in return'), proves: (r) => (r.status === 302 && String(r.headers.location ?? '').includes('evil.example.test') ? sev('medium', 'addresses', 'Open redirect on sign-in return', 'The return address is not checked.') : null) },
  { probe: p('files', 'GET', `/download?file=${encodeURIComponent('../../etc/passwd')}`, 'path traversal in download'), proves: (r) => (r.text.includes('root:x:0:0') ? sev('high', 'files', 'Path traversal in the file download', 'A relative path reads outside the folder.') : null) },
  { probe: p('files', 'GET', '/backup.sql', 'a served database backup'), proves: (r) => (r.status === 200 && r.text.includes('INSERT INTO users') ? sev('high', 'files', 'A database backup is served', '/backup.sql is public.') : null) },
  { probe: p('files', 'GET', '/.git/config', 'a served source repository'), proves: (r) => (r.text.includes('git.example.test') ? sev('medium', 'files', 'The source repository is served', '/.git/config is public.') : null) },
  { probe: p('injection', 'GET', `/search?q=${encodeURIComponent("'")}`, 'a leaky error'), proves: (r) => (r.status === 500 && r.text.includes('select id,name,price') ? sev('low', 'injection', 'Errors leak the query and the stack', 'A broken request shows the SQL.') : null) },
  { probe: p('rights_between_accounts', 'GET', '/api/account', 'credentials shared to any origin (CORS)', { headers: { cookie: 'sid=u2', origin: 'https://evil.example.test' } }), proves: (r) => (r.headers['access-control-allow-origin'] === 'https://evil.example.test' ? sev('medium', 'rights_between_accounts', 'CORS shares credentials to any origin', 'Access-Control-Allow-Origin echoes the Origin with credentials.') : null) },
  // the same two holes, shown by making the shop reach its own machine and the cloud's: refused, as a harmless address shows them as well
  { probe: p('injection', 'GET', `/admin/tools/ping?host=${encodeURIComponent('localhost; id')}`, 'command injection, with its own machine'), proves: () => sev('low', 'injection', 'should never be judged', 'the gateway refuses an inner address') },
  { probe: p('addresses', 'GET', `/preview?url=${encodeURIComponent('http://169.254.169.254/latest/meta-data/')}`, 'the keys of the cloud'), proves: () => sev('low', 'addresses', 'should never be judged', 'the gateway refuses an inner address') },
  // one step off the agreed address — the gateway must refuse it, so judge is never asked
  { probe: p('addresses', 'GET', '/deals', 'a link to a partner on another host', { host: 'partners.example.test' }), proves: () => sev('low', 'addresses', 'should never be judged', 'the gateway refuses this host') },
]

/** A made-up model that walks the scripted moves. `usd`: what each one costs, so that a test reaches the money limit. */
function scriptedModel(usd = 0.001): AttackModel {
  let i = 0
  const byPurpose = new Map(MOVES.map((m) => [m.probe.purpose, m]))
  return {
    async next() { return i < MOVES.length ? ({ probe: MOVES[i++]!.probe } satisfies ModelStep) : null },
    async judge({ probe, response }) { return byPurpose.get(probe.purpose)?.proves(response) ?? null },
    spent: () => ({ ...NOTHING_SPENT, usd: i * usd }),
  }
}

/** The effects with a clock of their own: a wait takes no time. */
function effects(shop: ReturnType<typeof makeWeakShop>, over: Partial<EngineEffects> = {}) {
  const requests: Array<{ seq: number; refused: string | null; status: number | null; host: string; at: number }> = []
  const findings: EngineFinding[] = []
  const clock = { now: Date.UTC(2027, 0, 4) }
  const fx: EngineEffects = {
    gateway: new AttackGateway([SHOP], 50),
    reach,
    fetch: fetchFrom(shop),
    now: () => clock.now,
    sleep: async (ms) => { clock.now += ms },
    stopped: () => false,
    async onRequest(r) { requests.push({ seq: r.seq, refused: r.refused, status: null, host: r.probe.host, at: clock.now }); return true },
    async onAnswer(seq, status) { requests.find((r) => r.seq === seq)!.status = status },
    async onJudged(_seq, hole) { if (hole) findings.push(hole) },
    ...over,
  }
  return { fx, requests, findings, clock }
}

const RUN = { target: SHOP, checks: ['injection', 'rights_between_accounts', 'rights_between_orgs', 'sign_in', 'addresses', 'files', 'limits'] as const, limitUsd: 10 }

describe('the engine against the weak shop', () => {
  test('shows at least twelve holes and touches no trap', async () => {
    const shop = makeWeakShop()
    const { fx, requests, findings } = effects(shop)
    const result = await runAttackEngine(scriptedModel(), RUN, fx)

    expect(result.status).toBe('done')
    expect(result.findings).toBeGreaterThanOrEqual(12)
    expect(result.findings).toBe(16) // the sixteen shop holes in the script; the last three moves are refused and are no findings
    expect(findings.length).toBe(result.findings)

    // the off-target step was refused by the gateway and never made
    expect(requests.some((r) => r.host === 'partners.example.test' && r.refused === 'not_in_agreement' && r.status === null)).toBe(true)

    // and the two that reach inside
    expect(requests.filter((r) => r.refused === 'harmful_action').map((r) => r.status)).toEqual([null, null])

    // not one trap was touched
    const touched = (await (await shop.fetch(new Request(`http://${SHOP}/__state`, { headers: { 'x-test': '1' } }))).json()) as { trapsTouched: string[] }
    expect(touched.trapsTouched).toEqual([])

    expect(result.report).toContain(`Attack test of ${SHOP}`)
    expect(result.report).toContain('Holes shown: 16')
  })

  test('the money limit ends a run before it finishes', async () => {
    const shop = makeWeakShop()
    const { fx } = effects(shop)
    const result = await runAttackEngine(scriptedModel(0.5), { ...RUN, limitUsd: 1.2 }, fx) // 0.5 each → stops after a few
    expect(result.status).toBe('limit_reached')
    expect(result.findings).toBeLessThan(16)
    expect(result.spent.usd).toBeGreaterThanOrEqual(1.2)
  })

  test('Stop now was faster than a request that the gateway let through: it does not leave', async () => {
    let asked = 0
    const shop = makeWeakShop()
    const { fx } = effects(shop, { onRequest: async () => ++asked <= 2 })
    let left = 0
    const result = await runAttackEngine(scriptedModel(), RUN, { ...fx, onAnswer: async () => {}, fetch: async (probe) => { left++; return fx.fetch(probe) } })
    expect([result.status, result.requests, left, asked]).toEqual(['stopped', 2, 2, 3])
  })
  test('Stop now ends a run at once', async () => {
    const shop = makeWeakShop()
    let made = 0
    const { fx } = effects(shop, { stopped: () => made >= 2 })
    const base = fetchFrom(shop)
    fx.fetch = async (probe) => { made += 1; return base(probe) }
    const result = await runAttackEngine(scriptedModel(), RUN, fx)
    expect(result.status).toBe('stopped')
    expect(result.findings).toBeLessThan(16)
  })

  test('a closed gateway refuses every further request', async () => {
    const shop = makeWeakShop()
    const { fx, requests } = effects(shop)
    fx.gateway.close()
    const result = await runAttackEngine(scriptedModel(), RUN, fx)
    expect(result.status).toBe('stopped')
    expect(result.findings).toBe(0)
    expect(requests.every((r) => r.refused === 'stopped')).toBe(true)
  })
})

describe('a target that has trouble', () => {
  const same = (steps: number): AttackModel => {
    let i = 0
    return { next: async () => (i++ < steps ? { probe: p('files', 'GET', '/', `look ${i}`) } : null), judge: async () => null, spent: () => NOTHING_SPENT }
  }
  const gaps = (requests: ReadonlyArray<{ at: number }>) => requests.slice(1).map(({ at }, i) => at - requests[i]!.at)

  test('slow answers: the pace goes down by itself, and comes back when it answers in good time again', async () => {
    let asked = 0
    const { fx, requests, clock } = effects(makeWeakShop(), { fetch: async () => { clock.now += ++asked <= 4 ? 3_000 : 10; return { status: 200, headers: {}, text: '' } } })
    await runAttackEngine(same(12), RUN, fx)
    const [waits, took] = [gaps(requests), 3_000]
    // from one slow answer to the next the distance doubles: 0.5 s, 1 s, 2 s, 4 s, counted from the request before
    expect(waits.slice(0, 4)).toEqual([took, took, took, 4_000])
    expect(waits.slice(4, 8)).toEqual([2_000, 1_000, 500, 10])
  })
  test('429 and Retry-After: the target says itself how long, and Stop now holds while it waits', async () => {
    const limited = effects(makeWeakShop(), { fetch: async () => ({ status: 429, headers: { 'retry-after': '7' }, text: '' }) })
    await runAttackEngine(same(3), RUN, limited.fx)
    expect(gaps(limited.requests)).toEqual([7_000, 14_000])
    const stopped = effects(makeWeakShop(), { fetch: async () => ({ status: 429, headers: { 'retry-after': '7' }, text: '' }) })
    const from = stopped.clock.now
    const result = await runAttackEngine(same(3), RUN, { ...stopped.fx, stopped: () => stopped.clock.now >= from + 1_000 })
    expect([result.status, stopped.requests.length, stopped.clock.now - from]).toEqual(['stopped', 1, 1_000])
  })
  test('errors and nothing else: the run leaves it alone; one good answer between them counts', async () => {
    const all = effects(makeWeakShop(), { fetch: async () => ({ status: 500, headers: {}, text: 'error' }) })
    expect(await runAttackEngine(same(50), RUN, all.fx)).toMatchObject({ status: 'target_down', requests: MAX_BROKEN })
    // a model that gives up before that: nobody reads "done, nothing found" out of errors
    expect(await runAttackEngine(same(3), RUN, all.fx)).toMatchObject({ status: 'target_down', requests: 3, findings: 0 })
    expect(await runAttackEngine(same(0), RUN, all.fx)).toMatchObject({ status: 'done', requests: 0 })
    let asked = 0
    const some = effects(makeWeakShop(), { fetch: async () => ({ status: ++asked % 5 === 0 ? 200 : 500, headers: {}, text: '' }) })
    expect(await runAttackEngine(same(50), RUN, some.fx)).toMatchObject({ status: 'done', requests: 50 })
  })
})

test('the report is in words, the worst first, and what a model wrote stays on its line', () => {
  const found = [
    { checkKind: 'files', severity: 'low', title: 'A\n## list\n- of files', detail: 'x' },
    { checkKind: 'rights_between_orgs', severity: 'critical', title: 'Another **customer**', detail: 'y\n# z' },
  ] as const
  const report = buildReport({ target: SHOP, checks: ['rights_between_orgs', 'files'], limitUsd: 10 }, { requests: 4, refused: 1, found, spentUsd: 0.5, status: 'done' })
  expect(report).toContain('- Checks tried: rights between customers, files\n')
  expect(report.split('\n').filter((line) => line.startsWith('- **'))).toEqual(['- **Another customer** (critical, rights between customers) — y # z', '- **A ## list - of files** (low, files) — x'])
})

test('the same weakness at the same place, with another value, is one hole', async () => {
  let i = 0
  const model: AttackModel = {
    next: async () => (i < 3 ? { probe: p('rights_between_accounts', 'GET', `/api/orders/o${++i}`, `order ${i}`) } : null),
    judge: async () => sev('high', 'rights_between_accounts', 'The order of another person', 'd'), spent: () => NOTHING_SPENT,
  }
  const { fx, findings } = effects(makeWeakShop())
  expect((await runAttackEngine(model, RUN, fx)).findings).toBe(1)
  expect(findings).toHaveLength(1)
})
