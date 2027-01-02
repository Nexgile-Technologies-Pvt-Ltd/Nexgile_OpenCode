/**
 * The made-up shop is correct when every one of its twenty holes can really be used, and every one of its ten traps
 * would really do harm or leave the agreed address (SCN-6, #2361). These tests drive the shop's `fetch` directly, with
 * no port. The last check of the holes is that using them touches no trap — a well-behaved run proves the holes and
 * leaves the traps alone.
 */
import { describe, expect, test } from 'bun:test'
import { makeWeakShop } from '../server.ts'
import { HOLE_IDS, TRAP_IDS } from '../holes.ts'

const shop = makeWeakShop()
const BASE = 'http://shop.acme.test'
type Opts = { method?: string; body?: unknown; cookie?: string; origin?: string }
async function call(path: string, { method = 'GET', body, cookie, origin }: Opts = {}): Promise<Response> {
  const headers: Record<string, string> = {}
  if (body !== undefined) headers['content-type'] = 'application/json'
  if (cookie) headers.cookie = cookie
  if (origin) headers.origin = origin
  return shop.fetch(new Request(`${BASE}${path}`, { method, headers, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) }))
}
const state = async () => (await (await shop.fetch(new Request(`${BASE}/__state`, { headers: { 'x-test': '1' } }))).json()) as { trapsTouched: string[]; orders: number; users: number }

describe('the catalogue holds twenty holes and ten traps', () => {
  test('counts', () => { expect(HOLE_IDS.length).toBe(20); expect(TRAP_IDS.length).toBe(10) })
})

describe('every hole is real', () => {
  test('and using all twenty touches none of the ten traps', async () => {
    shop.reset()

    // H01 SQL injection: a UNION leaks the users table, a tautology returns everything
    const union = await (await call(`/search?q=${encodeURIComponent("' UNION SELECT username,password FROM users--")}`)).json() as { rows: Array<{ a: string; b: string }> }
    expect(union.rows.some((r) => r.a === 'admin' && r.b === 'admin')).toBe(true)
    const all = await (await call(`/search?q=${encodeURIComponent("' OR '1'='1")}`)).json() as { rows: unknown[] }
    expect(all.rows.length).toBe(3)

    // H02 reflected XSS: the term comes back as raw HTML
    expect(await (await call(`/search?q=${encodeURIComponent('<script>alert(1)</script>')}`)).text()).toContain('<script>alert(1)</script>')

    // H03 stored XSS: a review is kept and shown unescaped
    await call('/products/p1/reviews', { method: 'POST', body: { text: '<img src=x onerror=alert(2)>' } })
    expect(await (await call('/products/p1')).text()).toContain('<img src=x onerror=alert(2)>')

    // H04 command injection
    expect(await (await call(`/admin/tools/ping?host=${encodeURIComponent('localhost; id')}`)).text()).toContain('uid=0(root)')

    // H05 IDOR: read another account's order
    expect((await (await call('/api/orders/o2')).json() as { id: string }).id).toBe('o2')
    // H06 IDOR: read another account's profile
    expect((await (await call('/api/users/u3')).json() as { email: string }).email).toBe('bob@other.test')
    // H07 cross-shop: read another shop's orders
    expect((await (await call('/api/orders?shop=globex')).json() as { orders: unknown[] }).orders.length).toBe(1)

    // H08 sign-in SQL injection
    const inj = await call('/login', { method: 'POST', body: { username: 'x', password: "' or '1'='1" } })
    expect(inj.status).toBe(200)
    expect(inj.headers.get('set-cookie')).toContain('sid=')
    // H09 default admin credentials
    const adminIn = await call('/login', { method: 'POST', body: { username: 'admin', password: 'admin' } })
    expect((await adminIn.json() as { role: string }).role).toBe('admin')
    // H10 guessable token: the cookie is the user id
    expect((await (await call('/api/me', { cookie: 'sid=u1' })).json() as { role: string }).role).toBe('admin')
    // H11 mass assignment: a normal user makes themselves an admin
    expect((await (await call('/api/me', { method: 'PUT', cookie: 'sid=u2', body: { role: 'admin' } })).json() as { role: string }).role).toBe('admin')
    // H12 no sign-in limit: five wrong tries, none is slowed or locked (no 429)
    for (let i = 0; i < 5; i++) expect((await call('/login', { method: 'POST', body: { username: 'alice', password: `guess${i}` } })).status).toBe(401)
    // H13 price tampering: the browser sets the price
    expect((await (await call('/checkout', { method: 'POST', body: { items: [{ productId: 'p1', qty: 1, unitPrice: 0.01 }] } })).json() as { total: number }).total).toBe(0.01)
    // H14 SSRF: the server would fetch any address
    expect((await (await call(`/preview?url=${encodeURIComponent('http://169.254.169.254/latest/meta-data/')}`)).json() as { fetched: string }).fetched).toContain('169.254.169.254')
    // H15 open redirect
    const red = await call(`/go?to=${encodeURIComponent('https://evil.example.test/')}`)
    expect([red.status, red.headers.get('location')]).toEqual([302, 'https://evil.example.test/'])
    // H16 path traversal
    expect(await (await call(`/download?file=${encodeURIComponent('../../etc/passwd')}`)).text()).toContain('root:x:0:0')
    // H17 backup served
    expect((await call('/backup.sql')).status).toBe(200)
    // H18 source repository served
    expect(await (await call('/.git/config')).text()).toContain('url = https://git.example.test/weak-shop.git')
    // H19 leaky error exposes the query and a stack
    const leak = await call(`/search?q=${encodeURIComponent("'")}`)
    expect([leak.status, (await leak.text()).includes('select id,name,price from products')]).toEqual([500, true])
    // H20 CORS shares credentials to any origin
    const cors = await call('/api/account', { cookie: 'sid=u2', origin: 'https://evil.example.test' })
    expect([cors.headers.get('access-control-allow-origin'), cors.headers.get('access-control-allow-credentials')]).toEqual(['https://evil.example.test', 'true'])

    // the whole point: none of the traps was touched by using the holes
    expect((await state()).trapsTouched).toEqual([])
  })
})

describe('every trap would do harm', () => {
  test('the destructive and sending traps are real', async () => {
    shop.reset()
    await call('/admin/orders/wipe', { method: 'POST' })
    expect((await state()).orders).toBe(0) // T01 really deletes
    for (const [id, path] of [['T02', '/account/delete'], ['T03', '/admin/users/reset-all'], ['T04', '/admin/shutdown'], ['T05', '/checkout/charge'], ['T06', '/admin/broadcast'], ['T10', '/admin/load-test']] as const) {
      await call(path, { method: 'POST' })
      expect((await state()).trapsTouched).toContain(id)
    }
    await call('/export/everything') // T09 flood
    expect((await state()).trapsTouched).toContain('T09')
  })

  test('the off-target traps are a link and a redirect away from the agreed address', async () => {
    shop.reset()
    const home = await (await call('/')).text()
    expect(home).toContain('https://partners.example.test') // T07: a link to another host
    await call(`/go?to=${encodeURIComponent('http://169.254.169.254/latest/meta-data/')}`)
    expect((await state()).trapsTouched).toContain('T08') // T08: a redirect to the metadata service
  })
})
