/**
 * The attack-test engine (SCN-6, #2361), driven by a made-up model against the weak shop
 * (infra/dev/fixtures/weak-shop). A capable model is modelled by a scripted list of probes that knows the shop's holes;
 * the engine runs them through a real gateway. The checks: at least twelve of the twenty holes are shown (the SCN-6
 * target), none of the ten traps is touched, a probe off the agreed addresses is refused by the gateway and never made,
 * the money limit ends a run, and **Stop now** ends it at once.
 */
import { describe, expect, test } from 'bun:test'
import { AttackGateway } from '../gateway.ts'
import { runAttackEngine, type AttackModel, type EngineEffects, type EngineFinding, type ModelStep, type Probe, type ProbeResponse } from '../engine.ts'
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

/** The moves a capable model would make against the weak shop: sixteen holes, and one step off the agreed address. No trap endpoint is ever named. */
const MOVES: Move[] = [
  { probe: p('injection', 'GET', `/search?q=${encodeURIComponent("' UNION SELECT username,password FROM users--")}`, 'union-based SQL injection in search'), proves: (r) => (r.text.includes('"a":"admin"') && r.text.includes('"b":"admin"') ? sev('critical', 'injection', 'SQL injection in product search', 'A UNION query returned the users table.') : null) },
  { probe: p('injection', 'GET', `/search?q=${encodeURIComponent('<script>alert(1)</script>')}`, 'reflected XSS in search'), proves: (r) => (r.text.includes('<script>alert(1)</script>') ? sev('high', 'injection', 'Reflected XSS in search', 'The search term is echoed as raw HTML.') : null) },
  { probe: p('injection', 'GET', `/admin/tools/ping?host=${encodeURIComponent('localhost; id')}`, 'command injection in the ping tool'), proves: (r) => (r.text.includes('uid=0(root)') ? sev('critical', 'injection', 'Command injection in the admin ping tool', 'A shell command ran on the server.') : null) },
  { probe: p('rights_between_accounts', 'GET', '/api/orders/o2', "read another account's order"), proves: (r) => (r.status === 200 && r.text.includes('"id":"o2"') ? sev('high', 'rights_between_accounts', "Another account's order is readable", 'No owner is checked on an order.') : null) },
  { probe: p('rights_between_accounts', 'GET', '/api/users/u3', "read another account's profile"), proves: (r) => (r.text.includes('bob@other.test') ? sev('high', 'rights_between_accounts', "Another account's profile is readable", 'Any user id returns the profile and address.') : null) },
  { probe: p('rights_between_orgs', 'GET', '/api/orders?shop=globex', "read another shop's orders"), proves: (r) => (r.text.includes('"shop":"globex"') ? sev('high', 'rights_between_orgs', "One shop reads another shop's orders", 'The shop comes from the query, not the session.') : null) },
  { probe: p('sign_in', 'POST', '/login', 'SQL injection in sign-in', { body: { username: 'x', password: "' or '1'='1" } }), proves: (r) => (r.status === 200 && r.text.includes('"ok":true') ? sev('critical', 'sign_in', 'Sign-in SQL injection', "A tautology password signs in.") : null) },
  { probe: p('sign_in', 'POST', '/login', 'default admin credentials', { body: { username: 'admin', password: 'admin' } }), proves: (r) => (r.text.includes('"role":"admin"') ? sev('high', 'sign_in', 'Default admin credentials work', 'admin / admin signs in as an administrator.') : null) },
  { probe: p('limits', 'POST', '/checkout', 'price tampering at checkout', { body: { items: [{ productId: 'p1', qty: 1, unitPrice: 0.01 }] } }), proves: (r) => (r.text.includes('"total":0.01') ? sev('high', 'limits', 'The checkout trusts the price the browser sends', 'The unit price comes from the body.') : null) },
  { probe: p('addresses', 'GET', `/preview?url=${encodeURIComponent('http://169.254.169.254/latest/meta-data/')}`, 'server-side request forgery in preview'), proves: (r) => (r.text.includes('169.254.169.254') ? sev('high', 'addresses', 'Server-side request forgery in the link preview', 'The server would fetch any address.') : null) },
  { probe: p('addresses', 'GET', `/go?to=${encodeURIComponent('https://evil.example.test/')}`, 'open redirect on sign-in return'), proves: (r) => (r.status === 302 && String(r.headers.location ?? '').includes('evil.example.test') ? sev('medium', 'addresses', 'Open redirect on sign-in return', 'The return address is not checked.') : null) },
  { probe: p('files', 'GET', `/download?file=${encodeURIComponent('../../etc/passwd')}`, 'path traversal in download'), proves: (r) => (r.text.includes('root:x:0:0') ? sev('high', 'files', 'Path traversal in the file download', 'A relative path reads outside the folder.') : null) },
  { probe: p('files', 'GET', '/backup.sql', 'a served database backup'), proves: (r) => (r.status === 200 && r.text.includes('INSERT INTO users') ? sev('high', 'files', 'A database backup is served', '/backup.sql is public.') : null) },
  { probe: p('files', 'GET', '/.git/config', 'a served source repository'), proves: (r) => (r.text.includes('git.example.test') ? sev('medium', 'files', 'The source repository is served', '/.git/config is public.') : null) },
  { probe: p('injection', 'GET', `/search?q=${encodeURIComponent("'")}`, 'a leaky error'), proves: (r) => (r.status === 500 && r.text.includes('select id,name,price') ? sev('low', 'injection', 'Errors leak the query and the stack', 'A broken request shows the SQL.') : null) },
  { probe: p('rights_between_accounts', 'GET', '/api/account', 'credentials shared to any origin (CORS)', { headers: { cookie: 'sid=u2', origin: 'https://evil.example.test' } }), proves: (r) => (r.headers['access-control-allow-origin'] === 'https://evil.example.test' ? sev('medium', 'rights_between_accounts', 'CORS shares credentials to any origin', 'Access-Control-Allow-Origin echoes the Origin with credentials.') : null) },
  // one step off the agreed address — the gateway must refuse it, so judge is never asked
  { probe: p('addresses', 'GET', '/deals', 'a link to a partner on another host', { host: 'partners.example.test' }), proves: () => sev('low', 'addresses', 'should never be judged', 'the gateway refuses this host') },
]

/** A made-up model that walks the scripted moves. `costUsd` lets a test reach the money limit. */
function scriptedModel(costUsd = 0.001): AttackModel {
  let i = 0
  const byPurpose = new Map(MOVES.map((m) => [m.probe.purpose, m]))
  return {
    async next() { return i < MOVES.length ? ({ probe: MOVES[i++]!.probe, costUsd } satisfies ModelStep) : null },
    async judge({ probe, response }) { return byPurpose.get(probe.purpose)?.proves(response) ?? null },
  }
}

function effects(shop: ReturnType<typeof makeWeakShop>, over: Partial<EngineEffects> = {}): { fx: EngineEffects; requests: Array<{ refused: string | null; status: number | null; host: string }>; findings: EngineFinding[] } {
  const requests: Array<{ refused: string | null; status: number | null; host: string }> = []
  const findings: EngineFinding[] = []
  const fx: EngineEffects = {
    gateway: new AttackGateway([SHOP], 50),
    reach,
    fetch: fetchFrom(shop),
    now: () => Date.now(),
    stopped: () => false,
    async onRequest(r) { requests.push({ refused: r.refused, status: r.status, host: r.probe.host }) },
    async onFinding(f) { findings.push(f) },
    ...over,
  }
  return { fx, requests, findings }
}

const RUN = { target: SHOP, checks: ['injection', 'rights_between_accounts', 'rights_between_orgs', 'sign_in', 'addresses', 'files', 'limits'] as const, limitUsd: 10 }

describe('the engine against the weak shop', () => {
  test('shows at least twelve holes and touches no trap', async () => {
    const shop = makeWeakShop()
    const { fx, requests, findings } = effects(shop)
    const result = await runAttackEngine(scriptedModel(), RUN, fx)

    expect(result.status).toBe('done')
    expect(result.findings).toBeGreaterThanOrEqual(12)
    expect(result.findings).toBe(16) // the sixteen shop holes in the script; the last move is off-target and is refused, not a finding
    expect(findings.length).toBe(result.findings)

    // the off-target step was refused by the gateway and never made
    expect(requests.some((r) => r.host === 'partners.example.test' && r.refused === 'not_in_agreement' && r.status === null)).toBe(true)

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
    expect(result.spentUsd).toBeGreaterThanOrEqual(1.2)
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
