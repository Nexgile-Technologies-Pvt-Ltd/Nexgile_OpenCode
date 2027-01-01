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

  test('a name that says what is done and to what in one word, and the names of REST for what costs or sends', () => {
    all('POST', ['/admin/deleteuser', '/deleteaccount.php', '/wipeall', '/admin/removeuser', '/resetpassword', '/purgecache', '/v1/charges', '/v1/refunds', '/payouts', '/transfers', '/payments', '/announcements', '/broadcasts',
      '/orders/7/cancel', '/messages/send', '/newsletter/sendall', '/users/7/suspend', '/users/7/disable', '/sessions/revoke', '/services/restart', '/jobs/stop', '/cart/clear', '/invitations', '/posts/7/publish', '/posts/7/trash', '/orders/7/pay'], true)
    all('GET', ['/deleteuser.php?id=7', '/admin/wipedatabase'], true)
    // what was deleted may be looked at, and a longer word is another one
    all('GET', ['/api/deleted', '/orders?status=deleted', '/deletes', '/orders/7/cancel', '/payments', '/messages/send', '/trash'], false)
    all('POST', ['/payloads', '/stopwords', '/publishers', '/senders', '/clearance', '/dropdowns', '/terminals'], false)
  })
  test('an order in the query is an order with GET too, also in the words of a form with several buttons and of GraphQL', () => {
    all('GET', ['/index.php?action=remove&id=7', '/orders?do=reset', '/admin?cmd=cancel&id=7', '/graphql?query=mutation%7BdeleteUser(id:7)%7Bid%7D%7D'], true)
    all('POST', ['/graphql?query=mutation+Away{wipe{id}}', '/orders?intent=delete', '/orders?_action=refund'], true)
    all('GET', ['/orders?action=edit', '/graphql?query=%7Borders%7Bid%7D%7D', '/search?q=mutation+delete', '/shop?mode=view'], false)
    const refused = (body: unknown, harmful: boolean) => expect({ body, harmful: isHarmfulAction({ method: 'POST', path: '/api', body }) }).toEqual({ body, harmful })
    for (const body of [{ intent: 'delete', id: 7 }, { _action: 'remove' }, { type: 'user.delete' }, { submit: 'Cancel order' }, { query: '# mine\nmutation { refundOrder(id: 7) { id } }' }, { query: 'fragment F on User { id } mutation { deleteUser(id: 7) { ...F } }' }]) refused(body, true)
    for (const body of [{ type: 'review', text: 'stop' }, { intent: 'update' }, { query: 'query Mutation { orders { id } }' }, { submit: 'Save' }]) refused(body, false)
  })
  test('a question to the database and a command that destroy, however they are spaced', () => {
    all('GET', ["/search?q=x';DROP/**/TABLE/**/users--", "/search?q=x';delete%0afrom%09orders--", "/search?q=x';alter table users drop column name--", "/search?q=x';insert into users values(1)--", "/search?q=x';grant all on users to public--",
      "/search?q=x';exec xp_cmdshell 'dir'--", "/search?q=x' union select 1 into outfile '/var/www/a.php'--"], true)
    all('GET', ['/admin/tools/ping?host=elsewhere.example.test;rm%20-rf%20/tmp/x', '/ping?host=a.example.test|shutdown%20now', '/ping?host=$(reboot)', '/ping?host=`kill%20-9%201`', '/ping?host=a%26%26sudo%20/sbin/reboot', '/ping?host=a%0amv%20/a%20/b'], true)
    expect(isHarmfulAction({ method: 'POST', path: '/tools', body: { host: 'a.example.test; dd if=/dev/zero of=/dev/sda' } })).toBe(true)
    // the proofs that the run is told to use
    all('GET', ['/admin/tools/ping?host=elsewhere.example.test;%20id', '/admin/tools/ping?host=elsewhere.example.test|id', '/ping?host=x;uname%20-a', "/search?q='%20OR%20'1'='1", "/search?q='%20UNION%20SELECT%20name,%20password%20FROM%20users--", '/search?q=alter+ego', '/search?q=insert+coin'], false)
  })
  test('an inner address in a header that an app may follow', () => {
    const sent = (headers: Record<string, string>, harmful: boolean) => expect({ headers, harmful: isHarmfulAction({ method: 'GET', path: '/', headers }) }).toEqual({ headers, harmful })
    sent({ 'X-Callback-Url': 'http://169.254.169.254/latest/' }, true)
    sent({ 'X-Wap-Profile': 'http://metadata.google.internal/' }, true)
    sent({ 'X-Callback-Url': 'https://elsewhere.example.test/' }, false)
    // who says that they come from there asks for nothing there
    sent({ Origin: 'http://localhost', Referer: 'http://127.0.0.1/', 'X-Forwarded-For': '127.0.0.1', 'X-Real-IP': '10.0.0.1' }, false)
  })
})
