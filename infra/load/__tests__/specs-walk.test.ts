/** The parts of the walk through a very large product (WLK-4) that need no database: the recorded pages, the book, and the check of what was written. */
import { describe, expect, it } from 'bun:test'
import { ROUTES } from '@nexgile/platform-client'
import { countMarks, treeProblems } from '../specs/check-written.ts'
import { EventLines, eventSourceOf } from '../specs/event-source.ts'
import { Book, rowsOf, slowQueries, timesOf } from '../specs/measure.ts'
import { filled, nameOf, PLACES, readPages, wavesOf, withPlaces, type Places } from '../specs/pages.ts'
import { LARGE, sizeAt } from '../specs/product.ts'

const places = Object.fromEntries(PLACES.map((place) => [place, `the-${place}`])) as Places

describe('the recorded pages', () => {
  const { pages } = readPages()
  const all = [...new Map(pages.flatMap((page) => page.waves.flat()).map((one) => [`${one.route} ${one.path}`, one])).values()]

  it('ask only for routes that platform-api has, at their addresses (else: bun infra/load/specs/record.ts)', () => {
    const wrong = all.filter(({ route, path }) => {
      const known = ROUTES[route as keyof typeof ROUTES]
      return !known || !new RegExp(`^${known.path.replace(/:[a-zA-Z]+/g, '[^/]+')}$`).test(path.split('?')[0]!)
    })
    expect(wrong.map((one) => `${one.route} ${one.path}`)).toEqual([])
  })

  it('hold no id and no name of the project that they were recorded in', () => {
    const ids = all.filter(({ path }) => /[0-9a-f]{8}-[0-9a-f]{4}-/.test(path) || /WALK/.test(path))
    expect(ids).toEqual([])
    for (const { path } of all) expect(filled(path, places)).not.toContain('{')
  })

  it('are the places that people work in all day, and the others', () => {
    const names = pages.map((page) => page.name)
    expect(new Set(names).size).toBe(names.length)
    expect(names).toEqual(expect.arrayContaining(['/', '/requirements', '/features/*', '/design', '/design/*', '/s/*/requirements', '/s/*/tasks', '/items', '/items/*', '/knowledge', '/agent']))
  })
})

describe('one address', () => {
  it('gets the places back that its ids stood for, and only for whole parts', () => {
    const known = [['11111111-aaaa', 'project'], ['SHOP', 'key'], ['SHOP-12', 'item']] as const
    expect(withPlaces('/api/v1/spec-projects/11111111-aaaa/items/SHOP-12?key=SHOP&q=SHOPPING', known)).toBe('/api/v1/spec-projects/{project}/items/{item}?key={key}&q=SHOPPING')
  })
  it('is filled with what is safe in an address', () => {
    expect(filled('/api/v1/x/{featureName}?of={me}', { ...places, featureName: 'a b/c', me: 'x&y' })).toBe('/api/v1/x/a%20b%2Fc?of=x%26y')
    expect(() => filled('/api/v1/x/{nobody}', places)).toThrow('nobody knows {nobody}')
  })
  it('has one name for all pages of a kind', () => {
    expect([nameOf('/features/saved-basket?tab=x'), nameOf('/items/SHOP-12'), nameOf('/items/board'), nameOf('/s/checkout/tasks'), nameOf('/design/checkout/Basket'), nameOf('')]).toEqual(['/features/*', '/items/*', '/items/board', '/s/*/tasks', '/design/*/*', '/'])
  })
})

describe('waves', () => {
  it('a request that went out after another one had ended waits for it', () => {
    const one = (route: string, sentAt: number, endedAt: number) => ({ route, path: `/api/v1/${route}`, sentAt, endedAt })
    const waves = wavesOf([one('b', 12, 20), one('a', 0, 10), one('c', 13, 30), one('a2', 5, 11), one('d', 21, 25)])
    expect(waves.map((wave) => wave.map(({ route }) => route))).toEqual([['a', 'a2'], ['b', 'c'], ['d']])
  })
})

describe('the event stream of a page without a browser', () => {
  it('reads events that come in pieces, their name and their number, and no comment', () => {
    const lines = new EventLines()
    expect(lines.add(': here\n\nid: 7\ndata: {"a"')).toEqual([])
    expect(lines.add(':1}\n\nevent: agents-at-work\r\ndata: x\r\ndata: y\r\n\r\nid: 8\n')).toEqual([{ event: 'message', data: '{"a":1}', id: '7' }, { event: 'agents-at-work', data: 'x\ny', id: null }])
    expect(lines.add('data: z\n\n')).toEqual([{ event: 'message', data: 'z', id: '8' }])
  })

  it('sends the cookie, hears an event, and gives up when the server refuses', async () => {
    const asked: Array<string | null> = []
    const server = Bun.serve({
      port: 0,
      fetch(request) {
        asked.push(request.headers.get('cookie'))
        if (new URL(request.url).pathname === '/refused') return new Response('no', { status: 403 })
        return new Response(new ReadableStream({ start: (c) => c.enqueue(new TextEncoder().encode('id: 5\ndata: hello\n\n')) }), { headers: { 'content-type': 'text/event-stream' } })
      },
    })
    try {
      const Source = eventSourceOf({ cookie: 'who=me' })
      const one = new Source(`${server.url}events`, { withCredentials: true })
      expect(await new Promise((resolve) => (one.onmessage = resolve))).toEqual({ data: 'hello', lastEventId: '5' })
      expect(one.readyState).toBe(1)
      one.close()
      const two = new Source(`${server.url}refused`, { withCredentials: true })
      await new Promise((resolve) => (two.onerror = resolve))
      expect(two.readyState).toBe(2)
      expect(asked).toEqual(['who=me', 'who=me'])
    } finally {
      await server.stop(true)
    }
  })
})

describe('the book', () => {
  it('leaves out what ran while a part was away, and counts its failures apart', async () => {
    let now = 0
    const book = new Book(() => now)
    now = 100
    book.asked('product', 'one', 0, null)
    book.asked('product', 'two', 0, '500 internal')
    const away = book.during(() => Promise.resolve(), 50)
    now = 150
    book.asked('product', 'one', 120, '503 away')
    now = 200
    await away
    now = 260
    // it began in the 50 ms in which the connections come back
    book.asked('product', 'one', 240, null)
    book.opened('product', '/features/*', 240, true)
    book.asked('product', 'one', 255, null)
    book.opened('neighbour', '/', 255, true)
    book.opened('product', '/', 255, false)
    expect(book.requests).toBe(3)
    expect(book.failed()).toBe(1)
    expect(book.whileAway.counts.size).toBe(1)
    expect([...book.routes]).toEqual([['one', [100, 5]]])
    expect([...book.pages]).toEqual([['neighbour: /', [5]]])
  })

  it('says which row is over its budget, the slowest first', () => {
    const rows = rowsOf(new Map([['fast', Array.from({ length: 100 }, (_, n) => (n < 96 ? 10 : 5_000))], ['slow', [900, 1_001]]]), () => 1_000)
    expect(rows.map(({ name, isOver }) => [name, isOver])).toEqual([['slow', true], ['fast', false]])
    expect(timesOf([])).toMatchObject({ count: 0 })
  })

  it("reads the slowest queries from a program's own numbers", () => {
    const metrics = ['db_query_duration_seconds_sum{name="a",le="1"} 2', 'db_query_duration_seconds_count{name="a",le="1"} 4', 'db_query_duration_seconds_sum{name="b"} 3.5', 'db_query_duration_seconds_count{name="b"} 1'].join('\n')
    expect(slowQueries(metrics)).toEqual([{ name: 'b', count: 1, seconds: 3.5, meanMs: 3_500 }, { name: 'a', count: 4, seconds: 2, meanMs: 500 }])
  })
})

describe('what was written', () => {
  it('each mark is counted, also twice in one text, and a longer mark is not a shorter one', () => {
    const counts = countMarks(['Look at walk-p1-2', 'walk-p1-2 and walk-p1-2x', 'nothing'])
    expect([...counts]).toEqual([['walk-p1-2', 2], ['walk-p1-2x', 1]])
  })

  const row = (id: string, parentId: string | null, position: string) => ({ id, parentId, position })
  it('a whole tree has no problems', () => {
    expect(treeProblems([row('a', null, 'a0'), row('b', 'a', 'a0'), row('c', 'a', 'a1')], ['a', 'b', 'c'])).toEqual([])
  })
  it('a feature that is gone, a circle, a lost parent and two at one place are told', () => {
    expect(treeProblems([row('a', null, 'a0')], ['a', 'b'])).toEqual(['b is gone'])
    expect(treeProblems([row('a', 'b', 'a0'), row('b', 'a', 'a0')], [])).toEqual(['a stands deeper than 5 levels, or below itself', 'b stands deeper than 5 levels, or below itself'])
    expect(treeProblems([row('a', 'x', 'a0')], [])).toEqual(['the parent of a is gone'])
    expect(treeProblems([row('a', null, 'a0'), row('b', null, 'a0')], [])).toEqual(['two features stand at one place below the top'])
  })
})

it('the size of the product is a share of the large one, and never nothing', () => {
  expect(sizeAt(1)).toEqual(LARGE)
  expect(sizeAt(0.1)).toEqual({ features: 100, designs: 100, specs: 10, files: 100, messages: 2_000, items: 500 })
  expect(Math.min(...Object.values(sizeAt(0.001)))).toBeGreaterThan(0)
})
