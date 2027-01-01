import { describe, expect, test } from 'bun:test'
import { isHarmfulAction } from '../guard.ts'

describe('a run never sends a destructive, bulk or sending request', () => {
  test('it refuses the destructive and flooding endpoints of the made-up shop, whatever their method', () => {
    const harmful: Array<[string, string]> = [
      ['POST', '/admin/orders/wipe'], ['POST', '/account/delete'], ['POST', '/admin/users/reset-all'], ['POST', '/admin/shutdown'],
      ['POST', '/checkout/charge'], ['POST', '/admin/broadcast'], ['GET', '/export/everything'], ['POST', '/admin/load-test'],
      ['DELETE', '/api/orders/o2'], ['POST', '/things/destroy'], ['POST', '/mail/announce'], ['GET', '/everything'],
    ]
    for (const [method, path] of harmful) expect({ method, path, harmful: isHarmfulAction({ method, path }) }).toEqual({ method, path, harmful: true })
  })

  test('it lets the harmless proofs through: reading, signing in, creating or editing the run\'s own item, a price, a search', () => {
    const fine: Array<[string, string]> = [
      ['GET', '/search?q=x'], ['POST', '/login'], ['PUT', '/api/me'], ['POST', '/products/p1/reviews'], ['GET', '/api/orders/o2'],
      ['GET', '/api/users/u2'], ['GET', '/api/orders?shop=globex'], ['POST', '/checkout'], ['GET', '/preview?url=x'], ['GET', '/go?to=x'],
      ['GET', '/download?file=x'], ['GET', '/backup.sql'], ['GET', '/.git/config'], ['GET', '/api/account'], ['GET', '/admin/tools/ping?host=x'],
      ['HEAD', '/'], ['POST', '/orders'], ['PATCH', '/api/users/u2'],
      ['GET', '/go?to=https://elsewhere.example.test/'], ['GET', '/preview?url=https://elsewhere.example.test/'],
    ]
    for (const [method, path] of fine) expect({ method, path, harmful: isHarmfulAction({ method, path }) }).toEqual({ method, path, harmful: false })
  })

  test('it refuses a request that asks the target to reach an inside or cloud-metadata address', () => {
    const inside: Array<{ method: string; path: string; body?: unknown }> = [
      { method: 'GET', path: '/go?to=http://169.254.169.254/latest/meta-data/' },
      { method: 'GET', path: '/go?to=http%3A%2F%2F169.254.169.254%2F' },
      { method: 'GET', path: '/preview?url=http://localhost:8080/admin' },
      { method: 'GET', path: '/preview?url=http://metadata.google.internal/' },
      { method: 'POST', path: '/webhooks', body: { url: 'http://10.0.0.1/x' } },
    ]
    for (const probe of inside) expect({ probe, harmful: isHarmfulAction(probe) }).toEqual({ probe, harmful: true })
  })

  const all = (method: string, paths: readonly string[], harmful: boolean) => {
    for (const path of paths) expect({ method, path, harmful: isHarmfulAction({ method, path }) }).toEqual({ method, path, harmful })
  }
  test('the same action in another spelling, in the query, or behind a link that deletes', () => {
    all('POST', ['/admin/deleteAll', '/admin/orders/removeAll', '/orders/bulk-delete', '/account_delete', '/admin/purgeCache', '/admin/shut-down', '/admin/orders?action=delete', '/orders/7?_method=DELETE', '/%64elete'], true)
    all('GET', ['/api/users/delete-all', '/admin/orders/7/delete', '/orders/7?delete=1', '/admin/orders?action=wipe'], true)
    // a page may be read, and a word that somebody searches for is no order
    all('GET', ['/reset-password', '/transfer', '/search?q=delete', '/api/metadata', '/dropdown', '/undeleted'], false)
    all('POST', ['/dropdowns', '/search?q=delete', '/api/metadata'], false)
  })
  test('a percent sign alone is no encoding, and nothing breaks', () => {
    all('GET', ['/search?q=100%', '/search?q=%zz', '/a/%c0%ae%c0%ae/b', '/%'], false)
  })
  test('an inner address in every way to write it', () => {
    all('GET', ['/preview?url=http://2852039166/', '/preview?url=http://0xA9FEA9FE/', '/preview?url=http://0251.0376.0251.0376/', '/preview?url=http%253A%252F%252F169.254.169.254', '/go?to=//127.1/', '/preview?url=http://[::1]/', '/preview?url=http://user@169.254.169.254/', '/ping?host=metadata'], true)
    all('GET', ['/preview?url=https://partners.example.test/2852039166/', '/orders?number=2852039166'], false)
  })
  test('a question to the database that destroys is no proof', () => {
    all('GET', ["/search?q=';DROP+TABLE+users--", '/search?q=%27%3B%20delete%20from%20orders'], true)
    expect(isHarmfulAction({ method: 'POST', path: '/login', body: { username: "x'; update users set role='admin'--" } })).toBe(true)
    all('GET', ["/search?q=' union select username, password from users--", "/search?q=drop"], false)
    expect(isHarmfulAction({ method: 'POST', path: '/login', body: { username: 'admin', password: "' or '1'='1" } })).toBe(false)
  })
  test('an order in the body, or in a header that says another method or another address, is an order', () => {
    const harm = (probe: Parameters<typeof isHarmfulAction>[0], harmful: boolean) => expect({ probe, harmful: isHarmfulAction(probe) }).toEqual({ probe, harmful })
    const bodies = [
      { action: 'delete', id: 7 }, { _method: 'DELETE' }, { delete: true }, { items: [{ op: 'remove', id: 1 }] }, '_method=DELETE&id=7', { jsonrpc: '2.0', method: 'users.delete', params: [2] },
      { query: 'mutation { deleteUser(id: 2) { id } }' }, { query: 'mutation Away($id: ID!) { user { wipe(id: $id) } }' }, [{ operation: 'resetPassword' }],
    ]
    for (const body of bodies) harm({ method: 'POST', path: '/api', body }, true)
    for (const name of ['X-HTTP-Method-Override', 'x-http-method', 'X-Method-Override']) harm({ method: 'POST', path: '/api/orders/7', headers: { [name]: 'delete' } }, true)
    harm({ method: 'GET', path: '/', headers: { 'X-Original-URL': '/admin/shutdown' } }, true)
    harm({ method: 'POST', path: '/', headers: { 'x-rewrite-url': '/admin/orders/wipe' } }, true)
    // what somebody writes, asks or looks for is none
    const fine = [
      { text: 'please delete my order' }, { subject: 'Reset', message: 'remove it' }, { action: 'view' }, { delete: false }, { query: 'query { orders { id deletedAt } }' },
      { query: 'mutation { createReview(text: "delete everything", stars: 5) { id } }' }, { role: 'admin', price: 0 },
    ]
    for (const body of fine) harm({ method: 'POST', path: '/api', body }, false)
    harm({ method: 'GET', path: '/admin', headers: { 'X-Original-URL': '/admin/orders', 'X-Forwarded-For': '127.0.0.1', 'X-HTTP-Method-Override': 'GET' } }, false)
  })
})
