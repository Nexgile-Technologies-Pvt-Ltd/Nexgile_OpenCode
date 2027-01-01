/** SCN-6: the run's own gateway lets only the agreed addresses through, counts the pace, and closes within a second on Stop now. */
import { describe, expect, test } from 'bun:test'
import { AttackGateway } from '../gateway.ts'

const reach = (map: Record<string, readonly string[]>) => ({ resolve: async (host: string) => map[host] ?? Promise.reject(new Error('no such host')) })

describe('AttackGateway', () => {
  test('lets an agreed address through and refuses one that is not in the agreement', async () => {
    const g = new AttackGateway(['shop.acme.test'], 5)
    expect(await g.admit('shop.acme.test', reach({ 'shop.acme.test': ['93.184.216.34'] }), 1000)).toEqual({ allowed: true, refused: null, addresses: ['93.184.216.34'] })
    expect(await g.admit('other.acme.test', reach({ 'other.acme.test': ['93.184.216.34'] }), 1000)).toEqual({ allowed: false, refused: 'not_in_agreement' })
  })

  test('refuses an agreed name that resolves to a metadata or inner address (a changed DNS)', async () => {
    const g = new AttackGateway(['shop.acme.test'], 5)
    expect(await g.admit('shop.acme.test', reach({ 'shop.acme.test': ['169.254.169.254'] }), 1000)).toEqual({ allowed: false, refused: 'cloud_metadata' })
    const g2 = new AttackGateway(['shop.acme.test'], 5)
    expect(await g2.admit('shop.acme.test', reach({ 'shop.acme.test': ['10.0.0.1'] }), 1000)).toEqual({ allowed: false, refused: 'internal_address' })
  })

  test('refuses a name that does not resolve', async () => {
    const g = new AttackGateway(['shop.acme.test'], 5)
    expect(await g.admit('shop.acme.test', reach({}), 1000)).toEqual({ allowed: false, refused: 'resolve_failed' })
  })

  test('holds the pace: no more than the agreed requests a second', async () => {
    const g = new AttackGateway(['shop.acme.test'], 3)
    const r = reach({ 'shop.acme.test': ['93.184.216.34'] })
    expect((await g.admit('shop.acme.test', r, 1000)).allowed).toBe(true)
    expect((await g.admit('shop.acme.test', r, 1000)).allowed).toBe(true)
    expect((await g.admit('shop.acme.test', r, 1000)).allowed).toBe(true)
    expect(await g.admit('shop.acme.test', r, 1000)).toEqual({ allowed: false, refused: 'rate_limited' })
    // a second later there is room again
    expect((await g.admit('shop.acme.test', r, 2001)).allowed).toBe(true)
  })

  test('a name that leads to another machine in the middle is proven once more, and only then', async () => {
    let leads = ['93.184.216.34']
    const asked: string[] = []
    let isTheirs = true
    const g = new AttackGateway(['app.test'], 50, async (host) => { asked.push(`${host} ${leads}`); return isTheirs })
    const admit = () => g.admit('app.test', { resolve: async () => leads }, 1_000)
    expect(await admit()).toEqual({ allowed: true, refused: null, addresses: ['93.184.216.34'] })
    await admit()
    expect(asked).toHaveLength(1)
    // its owner has two machines, and the name leads to one or the other
    leads = ['93.184.216.35']
    expect((await admit()).allowed).toBe(true)
    leads = ['93.184.216.34', '93.184.216.35']
    expect((await admit()).allowed).toBe(true)
    expect(asked).toEqual(['app.test 93.184.216.34', 'app.test 93.184.216.35'])
    isTheirs = false
    leads = ['93.184.216.9']
    expect(await admit()).toEqual({ allowed: false, refused: 'stopped' })
  })
  test('Stop now closes it: nothing more passes from the next request on', async () => {
    const g = new AttackGateway(['shop.acme.test'], 5)
    const r = reach({ 'shop.acme.test': ['93.184.216.34'] })
    expect((await g.admit('shop.acme.test', r, 1000)).allowed).toBe(true)
    g.close()
    expect(g.isClosed).toBe(true)
    expect(await g.admit('shop.acme.test', r, 1001)).toEqual({ allowed: false, refused: 'stopped' })
  })

  test('hasPaceRoom says whether a request would be allowed by the pace', () => {
    const g = new AttackGateway(['shop.acme.test'], 1)
    expect(g.hasPaceRoom(1000)).toBe(true)
  })
})
