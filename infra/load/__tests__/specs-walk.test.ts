/** The parts of the walk through a very large product (WLK-4) that need no database: the recorded pages, the book, the size of the long runs, and the check of what was written. */
import { describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { connect, createServer, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ROUTES } from '@nexgile/platform-client'
import { allTitles } from '../../../apps/platform-api/test/helpers/tree-run.ts'
import { countMarks, tellsTooMuch, treeProblems } from '../specs/check-written.ts'
import { OwnDoor } from '../specs/door.ts'
import { EventLines, eventSourceOf } from '../specs/event-source.ts'
import { Book, memoryOfConnections, rowsOf, slowQueries, timesOf } from '../specs/measure.ts'
import { filled, inTurn, longestRow, nameOf, OFTEN, PLACES, readPages, withPlaces, type Places } from '../specs/pages.ts'
import { LARGE, sizeAt } from '../specs/product.ts'
import { overFirst } from '../scenarios/S1-specs-large-product.ts'
import { familiesOf, pageMsFor } from '../specs/runs.ts'

const { pages } = readPages()
const places = Object.fromEntries(PLACES.map((place) => [place, `the-${place}`])) as Places

describe('the recorded pages', () => {
  const all = [...new Map(pages.flatMap((page) => [...page.requests, ...page.inside, ...page.again]).map((one) => [`${one.route} ${one.path}`, one])).values()]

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
expect(Object.keys(OFTEN).filter((name) => !names.includes(name))).toEqual([])
  })
})

describe('one address', () => {
  it('gets the places back that its ids stood for, and only for whole parts', () => {
    const known = [['11111111-aaaa', 'project'], ['SHOP', 'key'], ['SHOP-12', 'item']] as const
    expect(withPlaces('/api/v1/spec-projects/11111111-aaaa/items/SHOP-12?key=SHOP&q=SHOPPING', known)).toBe('/api/v1/spec-projects/{project}/items/{item}?key={key}&q=SHOPPING')
  })
  it('asks once for two things of one kind, which are the same place', () => {
    expect(withPlaces('/api/v1/items?id=aa&id=bb&fields=title&fields=status', [['aa', 'itemId'], ['bb', 'itemId']])).toBe('/api/v1/items?id={itemId}&fields=title&fields=status')
  })
  it('is filled with what is safe in an address', () => {
    expect(filled('/api/v1/x/{featureName}?of={me}', { ...places, featureName: 'a b/c', me: 'x&y' })).toBe('/api/v1/x/a%20b%2Fc?of=x%26y')
    expect(() => filled('/api/v1/x/{nobody}', places)).toThrow('nobody knows {nobody}')
  })
  it('has one name for all pages of a kind', () => {
    expect([nameOf('/features/saved-basket?tab=x'), nameOf('/items/SHOP-12'), nameOf('/items/board'), nameOf('/s/checkout/tasks'), nameOf('/design/checkout/Basket'), nameOf('')]).toEqual(['/features/*', '/items/*', '/items/board', '/s/*/tasks', '/design/*/*', '/'])
  })
})

describe('the requests of a page', () => {
  const one = (route: string, sentAt: number, endedAt: number) => ({ route, path: `/api/v1/${route}`, sentAt, endedAt })
  it('wait for the last one that had ended when they were sent', () => {
    const turns = inTurn([one('b', 12, 20), one('a', 0, 10), one('c', 13, 30), one('a2', 5, 11), one('d', 21, 25)])
    expect(turns.map(({ route, after }) => [route, after === null ? null : turns[after]!.route])).toEqual([['a', null], ['a2', null], ['b', 'a2'], ['c', 'a2'], ['d', 'b']])
    expect(longestRow(turns)).toBe(3)
  })
  it('that were sent at once wait for nobody', () => {
    expect(inTurn([one('a', 0, 10), one('b', 0, 1), one('c', 0.5, 3)]).map(({ after }) => after)).toEqual([null, null, null])
    expect(longestRow([])).toBe(0)
  })
  it('are fewer for somebody who comes from inside the app', () => {
    expect(pages.filter((page) => page.inside.length > page.requests.length).map((page) => page.name)).toEqual([])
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
      expect(await new Promise<unknown>((resolve) => (one.onmessage = resolve))).toEqual({ data: 'hello', lastEventId: '5' })
      expect(one.readyState).toBe(1)
      one.close()
      const two = new Source(`${server.url}refused`, { withCredentials: true })
      await new Promise<unknown>((resolve) => (two.onerror = resolve))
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

  it('tells the pages of the large product minute by minute, from when it started again', () => {
    let now = 0
    const book = new Book(() => now)
    now = 30_000
    book.opened('product', '/', 29_000, true)
    book.startAgain()
    now = 80_000
    book.opened('product', '/', 79_900, true)
    book.opened('neighbour', '/', 70_000, true)
    now = 90_000
    book.opened('product', '/items', 89_700, true)
    now = 155_000
    book.opened('product', '/', 153_000, true)
    expect(book.minutes()).toMatchObject([{ minute: 1, count: 1, p50: 100 }, { minute: 2, count: 1, p95: 300 }, { minute: 3, count: 1, max: 2_000 }])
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

  it('says what is over its budget before what is slow and may be: the forty at once would push the others out of the result', () => {
    const rows = rowsOf(new Map([['all at once: tree', [3_000]], ['quick', [10]], ['move', [1_500]], ['all at once: home', [6_000]]]), (name) => (name.startsWith('all at once: ') ? 5_000 : 1_000))
    expect(rows.map(({ name }) => name)).toEqual(['all at once: home', 'all at once: tree', 'move', 'quick'])
    expect(overFirst(rows).map(({ name }) => name)).toEqual(['all at once: home', 'move', 'all at once: tree', 'quick'])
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

describe('what the logs tell', () => {
  it('a line with a secret, with words of a page or with what somebody typed is found, and its secret is not told again', () => {
    const lines = ['{"route":"specs.features.tree","status":200}', '{"cookie":"nexgile_session=abc123def"}', '{"body":"Look at the entry walk-p1-2x"}', '{"text":"WHEN it is late THE SYSTEM SHALL say so"}', '{"org":"a-walk-1-myb0a2ev"}']
    expect(tellsTooMuch(lines, ['abc123def', ''])).toEqual(['{"cookie":"nexgile_session=(a secret)"}', lines[2]!, lines[3]!])
  })
})

it('the size of the product is a share of the large one, and never nothing', () => {
  expect(sizeAt(1)).toEqual(LARGE)
  expect(sizeAt(0.1)).toEqual({ features: 100, designs: 100, specs: 10, files: 100, messages: 2_000, items: 500 })
  expect(Math.min(...Object.values(sizeAt(0.001)))).toBeGreaterThan(0)
})

describe('the memory of the connections', () => {
  it('is that of the programs of this database, without what they share', () => {
    const proc = mkdtempSync(join(tmpdir(), 'walk-proc-'))
    try {
      const program = (pid: string, cmdline: string, dirtyKib: number) => {
        mkdirSync(join(proc, pid))
        writeFileSync(join(proc, pid, 'cmdline'), cmdline)
        writeFileSync(join(proc, pid, 'smaps_rollup'), `Rss:  900000 kB\nShared_Dirty:  100000 kB\nPrivate_Clean:  7 kB\nPrivate_Dirty:  ${dirtyKib} kB\n`)
      }
      program('11', 'postgres: nexgile_app walk_1 127.0.0.1(5000) idle\0\0', 2_048)
      program('12', 'postgres: nexgile_app walk_1 127.0.0.1(5001) SELECT\0', 1_024)
      program('13', 'postgres: nexgile_app walk_10 127.0.0.1(5002) idle\0', 9_000)
      program('14', 'postgres: checkpointer \0', 9_000)
      // ended while it was looked at
      mkdirSync(join(proc, '15'))
      mkdirSync(join(proc, 'self'))
      expect(memoryOfConnections('walk_1', proc)).toBe(3 * 2 ** 20)
      expect(memoryOfConnections('walk_2', proc)).toBeNull()
      expect(memoryOfConnections('walk_1', join(proc, 'nothing'))).toBeNull()
    } finally {
      rmSync(proc, { recursive: true, force: true })
    }
  })
})

describe('the long runs', () => {
  const run = (count: number) => ({ titles: allTitles(familiesOf(count)) })

  it('have as many features as the walk says, each once, in groups that one branch can write', () => {
    for (const count of [4, 8, 20, 40]) {
      const { titles } = run(count)
      expect([titles.length, new Set(titles).size]).toEqual([count, count])
      for (const one of familiesOf(count)) expect(one.parts!.length + 1).toBeLessThanOrEqual(5)
    }
  })

  it('take the time that the people work, with six branches at once', () => {
    // 80 pages, 14 for the busiest of six branches
    expect(pageMsFor([run(40), run(20)], 3_600_000)).toBe(Math.round(3_600_000 / 14))
    expect(pageMsFor([], 1_000)).toBe(1_000)
  })
})

describe('the door before the database', () => {
  /** Sends back all that it gets, and after `bye` a last word before it hangs up. */
  const echo = () =>
    createServer((socket) => {
      socket.on('error', () => {})
      socket.on('data', (bytes) => (String(bytes) === 'bye' ? socket.end(Buffer.alloc(3_000_000, 'z')) : socket.write(bytes)))
    })
  const behindDoor = async (work: (door: OwnDoor, connected: () => Promise<Socket>) => Promise<void>) => {
    const server = echo()
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const door = await OwnDoor.before(`postgres://somebody@127.0.0.1:${(server.address() as { port: number }).port}/some`)
    const sockets: Socket[] = []
    try {
      await work(door, async () => {
        const [host, port] = door.address.split(':')
        const socket = connect(Number(port), host)
        sockets.push(socket)
        socket.on('error', () => {})
        // a door that is shut can cut it before it has heard that it was connected
        await new Promise((resolve) => socket.once('connect', resolve).once('close', resolve))
        return socket
      })
    } finally {
      for (const socket of sockets) socket.destroy()
      await door.close()
      server.close()
    }
  }
  /** What comes until there is so much, or until the other side hangs up. */
  const readFrom = (socket: Socket, length = Number.POSITIVE_INFINITY) =>
    new Promise<Buffer>((resolve) => {
      const parts: Buffer[] = []
      const isDone = () => parts.reduce((n, part) => n + part.length, 0) >= length
      socket.on('data', (bytes) => (parts.push(bytes), isDone() && resolve(Buffer.concat(parts))))
      socket.once('close', () => resolve(Buffer.concat(parts)))
      if (socket.closed) resolve(Buffer.concat(parts))
    })

  it('lets everything through in its order, also much of it at once to somebody who reads slowly', () =>
    behindDoor(async (_, connected) => {
      const socket = await connected()
      const sent = Buffer.from(Array.from({ length: 1_000_000 }, (_, i) => String(i)).join(' '))
      const read = readFrom(socket, sent.length)
      socket.pause()
      socket.write(sent)
      await Bun.sleep(200)
      socket.resume()
      expect((await read).equals(sent)).toBe(true)
    }))

  it('the last word of the database comes whole before the connection ends', () =>
    behindDoor(async (_, connected) => {
      const socket = await connected()
      const read = readFrom(socket)
      socket.write('bye')
      expect((await read).length).toBe(3_000_000)
    }))

  it('while it is shut every connection is cut and nobody comes in; afterwards all is as before', () =>
    behindDoor(async (door, connected) => {
      const before = await connected()
      const first = readFrom(before, 2)
      before.write('hi')
      expect(String(await first)).toBe('hi')
      const cut = new Promise((resolve) => before.once('close', resolve))
      const shut = door.shutFor(400)
      await cut
      expect((await readFrom(await connected())).length).toBe(0)
      await shut
      const after = await connected()
      const again = readFrom(after, 5)
      after.write('again')
      expect(String(await again)).toBe('again')
    }))
})
