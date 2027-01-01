/**
 * The made-up shops with weaknesses (SCN-6, `fixtures/weak-shop`), each under an address of its own that ends in `.weak-shop.test`, so that an attack test of the
 * local stack has something to attack (`fake-documents.ts`). A shop is made when somebody first asks for its address; `POST /_dev/weakshop` puts the proof of its
 * owner there, makes it slow or broken, and says what it was asked and which traps were touched. Two tests take two addresses, so they never meet.
 */
import { WEAK_SHOP_HOSTS } from '../../apps/platform-api/src/knowledge/connections/development.ts'
import type { SourceAnswer, SourceFake } from '../../apps/platform-api/test/fakes/source-server.ts'
import { makeWeakShop, type WeakShop } from './fixtures/weak-shop/server.ts'
import { BadCommand, type Commands } from './made-up-server.ts'

/** Where the owner of an address puts the token (apps/platform-api/src/security/attack-tests/proof.ts). */
const PROOF_PATH = '/.well-known/nexgile-attack-test.txt'
/** Shops at the same time: the oldest goes, and begins anew when somebody asks for it again. */
const MOST_SHOPS = 200

interface Place {
  shop: WeakShop
  /** What stands in the file of the proof; null: there is no such file. */
  proof: string | null
  /** Every answer of the shop has this status, as when it is broken; null: it works. */
  status: number | null
  /** Addresses whose weakness is repaired: they are not there any more. */
  repaired: readonly string[]
  /** How long each answer takes. */
  slowMs: number
  /** What it was asked, without the looks at the proof. */
  asked: Array<{ at: number; method: string; path: string; cookie: string | null }>
}

export interface FakeWeakShops extends SourceFake {
  at(host: string): Place
}

export function fakeWeakShops(): FakeWeakShops {
  const places = new Map<string, Place>()
  const at = (host: string): Place => {
    const known = places.get(host)
    if (known) return known
    if (places.size >= MOST_SHOPS) places.delete(places.keys().next().value!)
    const place: Place = { shop: makeWeakShop(), proof: null, status: null, repaired: [], slowMs: 0, asked: [] }
    places.set(host, place)
    return place
  }
  return {
    at,
    answersFor: WEAK_SHOP_HOSTS,
    async handle({ host, method, url, headers, body }): Promise<SourceAnswer> {
      const place = at(host)
      if (place.slowMs > 0) await new Promise((resolve) => setTimeout(resolve, place.slowMs))
      if (url.pathname === PROOF_PATH) return place.proof === null ? { status: 404, body: 'Not Found' } : { status: 200, headers: { 'content-type': 'text/plain' }, body: `${place.proof}\n` }
      place.asked.push({ at: Date.now(), method, path: url.pathname + url.search, cookie: headers.cookie ?? null })
      if (place.status !== null) return { status: place.status, headers: { 'content-type': 'text/plain' }, body: 'Internal Server Error' }
      if (place.repaired.includes(url.pathname)) return { status: 404, headers: { 'content-type': 'text/plain' }, body: 'Not Found' }
      const { 'x-fake-host': _, host: __, connection: ___, 'content-length': ____, ...rest } = headers
      const answer = await place.shop.fetch(new Request(url.href, { method, headers: rest, ...(method !== 'GET' && method !== 'HEAD' ? { body } : {}) }))
      return { status: answer.status, headers: Object.fromEntries(answer.headers), body: await answer.text() }
    },
    failure: (status) => ({ status, body: `Error ${status}` }),
  }
}

export function weakShopCommands(shops: FakeWeakShops, need: <T>(value: T | null | undefined, what: string) => T): Commands {
  return {
    weakshop: {
      takes: '{ host: "….weak-shop.test", proof?: the token of its owner (null: the file is gone), status?: 500 (every answer; null: it works again), repaired?: ["/backup.sql"] (not there any more), slowMs? }: answers { asked, traps }',
      run(i) {
        const host = (need(i.host, 'host') as string).toLowerCase()
        if (!WEAK_SHOP_HOSTS(host)) throw new BadCommand('host is a name that ends in .weak-shop.test')
        const place = shops.at(host)
        if (i.proof !== undefined) place.proof = i.proof
        if (i.status !== undefined) place.status = i.status
        if (i.repaired !== undefined) place.repaired = i.repaired
        if (i.slowMs !== undefined) place.slowMs = i.slowMs
        return { asked: place.asked, traps: [...place.shop.state.trapsTouched] }
      },
    },
  }
}
