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
})
