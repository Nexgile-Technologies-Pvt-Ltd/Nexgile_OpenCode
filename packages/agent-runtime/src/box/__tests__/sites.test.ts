import { describe, expect, test } from 'bun:test'
import { createServer } from 'node:net'
import { isOf, SITE, type SiteAsk, SiteLines } from '../sites.ts'

describe('the sites of a call', () => {
  test('how one is written', () => {
    for (const site of ['example.com', 'prices.example.com', '*.example.com', 'xn--bcher-kva.example', 'a-1.b']) expect([site, SITE.test(site)]).toEqual([site, true])
    for (const site of ['', '*', '*.', 'localhost', 'https://example.com', 'example.com/a', 'example.com:80', 'Example.com', 'a.*.com', '**.example.com', 'example..com', '-a.com', 'a-.com', 'exa mple.com', 'example.com.', `${'a'.repeat(64)}.com`, `${'a.'.repeat(130)}com`]) expect([site, SITE.test(site)]).toEqual([site, false])
  })

  test('a name belongs to a site, and nothing that only looks like it', () => {
    const sites = ['shop.example.com', '*.cdn.example.com']
    for (const host of ['shop.example.com', 'a.cdn.example.com', 'a.b.cdn.example.com']) expect([host, isOf(host, sites)]).toEqual([host, true])
    for (const host of ['example.com', 'a.shop.example.com', 'cdn.example.com', 'evilcdn.example.com', 'shop.example.com.evil.test', 'shopxexample.com', '']) expect([host, isOf(host, sites)]).toEqual([host, false])
  })

  test('a name that leads inside is refused, and one that the installation names is not', async () => {
    const page = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { open: (socket) => void socket.end('here'), data: () => {} } })
    const addresses: Record<string, string[]> = { 'in.example.com': ['127.0.0.1'], 'other.example.com': ['10.0.0.1', '::1', '::ffff:93.184.215.14'], 'inside.example.com': ['127.0.0.1'] }
    const said: Array<{ line?: number; open?: boolean; why?: string; do?: string; text?: string }> = []
    const lines = new SiteLines(['*.example.com'], { inside: ['inside.example.com'], ports: [page.port], resolve: async (host) => addresses[host] ?? [] }, async (head, body) => void said.push({ ...head, ...(body && { text: Buffer.from(body).toString() }) }))
    for (const [index, host] of ['in.example.com', 'other.example.com', 'none.example.com', 'inside.example.com', '127.0.0.1', '[::1]', 'INSIDE.example.com.'].entries()) await lines.open(index + 1, host, page.port)
    await Bun.sleep(50)
    lines.close()
    page.stop(true)
    const of = (line: number) => said.filter((one) => one.line === line).map(({ do: what, open, why, text }) => [what, open ?? null, why ?? text ?? null])
    const LEADS = 'The name of this site leads into the network of the company.'
    expect([1, 2].map(of)).toEqual([[['site', false, LEADS]], [['site', false, LEADS]]])
    expect(of(3)).toEqual([['site', false, 'There is no such site.']])
    expect(of(4)).toEqual([['site', true, null], ['site_data', null, 'here'], ['site_end', null, null]])
    expect([5, 6].map(of)).toEqual([[['site', false, 'This site is not on the list.']], [['site', false, 'This site is not on the list.']]])
    expect(of(7)[0]).toEqual(['site', true, null])
    expect(lines.asked.map(({ host, allowed }) => [host, allowed]).slice(4)).toEqual([['127.0.0.1', false], ['[::1]', false], ['inside.example.com', true]])
  })

  test('what is on both lists is not opened, and only at the ports that are named', async () => {
    const said: unknown[] = []
    const lines = new SiteLines(['*.example.com', 'shop.test.example'], { inside: [], ports: [443], resolve: async () => [] }, async (head) => void said.push(head), ['old.example.com', '*.shop.example.com'])
    for (const [index, [host, port]] of ([['old.example.com', 443], ['a.shop.example.com', 443], ['new.example.com', 80], ['new.example.com', 443]] as const).entries()) await lines.open(index, host, port)
    const LIST = 'This site is not on the list.'
    expect(said).toEqual([LIST, LIST, 'Only the port 443 can be reached.', 'There is no such site.'].map((why, line) => ({ do: 'site', line, open: false, why })))
    expect(lines.asked.map(({ allowed }) => allowed)).toEqual([false, false, false, true])
  })
})

describe('a line that has to say whom it means', () => {
  /** The first words of an encrypted line, with this name or none. */
  const hello = (name: string | null): Buffer => {
    const two = (value: number) => Buffer.from([value >> 8, value & 255])
    const sized = (bytes: Buffer) => Buffer.concat([two(bytes.length), bytes])
    const names = name === null ? Buffer.alloc(0) : Buffer.concat([two(0), sized(sized(Buffer.concat([Buffer.from([0]), sized(Buffer.from(name))])))])
    const body = Buffer.concat([two(0x0303), Buffer.alloc(32), Buffer.from([0]), sized(two(0x1301)), Buffer.from([1, 0]), sized(names)])
    return Buffer.concat([Buffer.from([22, 3, 1]), sized(Buffer.concat([Buffer.from([1, 0]), two(body.length), body]))])
  }

  async function sent(host: string, words: Buffer[], more: ConstructorParameters<typeof SiteLines>[1] = { inside: [] }) {
    const heard: Buffer[] = []
    const site = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data: (_socket, piece) => void heard.push(Buffer.from(piece)) } })
    const said: Array<Record<string, unknown>> = []
    const asked: Array<SiteAsk & { why: string | null }> = []
    const lines = new SiteLines(['*.example.com'], { ...more, inside: ['*.example.com'], ports: [site.port], resolve: async () => ['127.0.0.1'], readsNames: true, asked: (one) => void asked.push(one) }, async (head) => void said.push(head as Record<string, unknown>))
    await lines.open(1, host, site.port)
    for (const piece of words) lines.data(1, piece)
    await Bun.sleep(30)
    lines.close()
    site.stop(true)
    return { heard: Buffer.concat(heard), said: said.map((one) => one.do), asked: asked.map(({ host: name, allowed, why }) => [name, allowed, why]) }
  }

  test('it goes through as it is, also in small pieces', async () => {
    const words = hello('shop.example.com')
    const { heard, said, asked } = await sent('shop.example.com', [words.subarray(0, 3), words.subarray(3, 50), words.subarray(50), Buffer.from('and more')])
    expect(heard).toEqual(Buffer.concat([words, Buffer.from('and more')]))
    expect([said, asked]).toEqual([['site'], [['shop.example.com', true, null]]])
  })

  test('nothing goes through that is meant for somebody else', async () => {
    for (const [words, host, why] of [
      [hello('evil.example.org'), 'evil.example.org', 'The line was opened for another host.'], [hello('other.example.com'), 'other.example.com', 'The line was opened for another host.'],
      [hello(null), 'shop.example.com', 'The line does not say for which host it is.'], [Buffer.from('POST /secret HTTP/1.1\r\n\r\n'), 'shop.example.com', 'Only encrypted lines (https) are let through.'],
    ] as const) expect(await sent('shop.example.com', [words as Buffer, Buffer.from('more')])).toEqual({ heard: Buffer.alloc(0), said: ['site', 'site_end'], asked: [[host, false, why]] })
  })
})

describe('a box that stays open', () => {
  test('what an administrator changes holds for the next line', async () => {
    let now = { sites: ['a.example.com'], never: [] as string[] }
    const asked: unknown[] = []
    const lines = new SiteLines(['b.example.com'], { inside: [], now: () => now, resolve: async () => [], asked: ({ host, allowed, why }) => void asked.push([host, allowed, why]) }, async () => {})
    await lines.open(1, 'a.example.com', 443)
    await lines.open(2, 'b.example.com', 443)
    now = { sites: ['*.example.com'], never: ['a.example.com'] }
    await lines.open(3, 'a.example.com', 443)
    await lines.open(4, 'b.example.com', 443)
    const [LIST, NONE] = ['This site is not on the list.', 'There is no such site.']
    expect(asked).toEqual([['a.example.com', true, NONE], ['b.example.com', false, LIST], ['a.example.com', false, LIST], ['b.example.com', true, NONE]])
  })

  test('a host of the service itself answers without a line to the outside', async () => {
    const said: Array<[string, string | null]> = []
    let ended = 0
    const lines = new SiteLines([], { inside: [], ownHosts: { 'packages.box': (say, end) => ({ take: (bytes) => void say(Buffer.from(`you said ${Buffer.from(bytes)}`)).then(end), end: () => void ended++ }) } }, async (head, body) => void said.push([(head as { do: string }).do, body ? Buffer.from(body).toString() : null]))
    await lines.open(1, 'PACKAGES.box.', 80)
    lines.data(1, Buffer.from('hello'))
    await Bun.sleep(5)
    expect(said).toEqual([['site', null], ['site_data', 'you said hello'], ['site_end', null]])
    // a long answer goes in pieces that the box takes
    const sizes: number[] = []
    const long = new SiteLines([], { inside: [], ownHosts: { 'packages.box': (say, end) => ({ take: () => void say(new Uint8Array(2_500_000)).then(end), end: () => {} }) } }, async (_head, body) => void (body && sizes.push(body.byteLength)))
    await long.open(1, 'packages.box', 80)
    long.data(1, Buffer.from('x'))
    await Bun.sleep(5)
    expect(sizes).toEqual([1_048_576, 1_048_576, 402_848])
    // at another port, and as a name of every object, it is a host like any other
    await lines.open(2, 'packages.box', 443)
    await lines.open(3, 'constructor', 80)
    await lines.open(4, 'packages.box', 80)
    lines.end(4)
    await lines.open(5, 'packages.box', 80)
    lines.close()
    expect([lines.asked, ended]).toEqual([[{ host: 'packages.box', port: 443, allowed: false }, { host: 'constructor', port: 80, allowed: false }], 2])
  })
})

describe('the way through the proxy of the company', () => {
  /** What a line to a site gives, and what the proxy heard. */
  async function through(answer: string | null, { login = '', addresses = [] as string[], host = 'shop.example.com' } = {}) {
    const heard: string[] = []
    const proxy = createServer((line) => {
      line.on('error', () => {}).on('data', (piece) => {
        heard.push(piece.toString())
        if (heard.length > 1) line.end(`back: ${piece}`)
        else if (answer === null) line.destroy()
        else line.write(answer)
      })
    })
    await new Promise<void>((done) => proxy.listen(0, '127.0.0.1', done))
    const { port } = proxy.address() as { port: number }
    const said: string[] = []
    const lines = new SiteLines(['*.example.com'], { inside: [], proxyOf: () => `http://${login}127.0.0.1:${port}`, resolve: async () => addresses }, async (head, body) => {
      const { do: what, open, why } = head as { do: string; open?: boolean; why?: string }
      said.push([what, open, why, body && Buffer.from(body).toString()].filter((one) => one !== undefined).join(' '))
      if (open) lines.data(1, Buffer.from('hello'))
    })
    await lines.open(1, host, 443)
    const end = performance.now() + 2000
    while (said[0] === 'site true' && !said.includes('site_end') && performance.now() < end) await Bun.sleep(5)
    lines.close()
    proxy.close()
    return { heard, said }
  }

  test('it is asked for the name, and what comes with its answer is not lost', async () => {
    expect(await through('HTTP/1.1 200 Connection established\r\nX: y\r\n\r\nfirst ')).toEqual({ heard: ['CONNECT shop.example.com:443 HTTP/1.1\r\nHost: shop.example.com:443\r\n\r\n', 'hello'], said: ['site true', 'site_data first ', 'site_data back: hello', 'site_end'] })
  })

  test('its login goes along, and to nobody else', async () => {
    const { heard, said } = await through('HTTP/1.1 200 OK\r\n\r\n', { login: 'boxes:p%40ss@' })
    expect(heard[0]).toContain(`\r\nProxy-Authorization: Basic ${btoa('boxes:p@ss')}\r\n`)
    expect(said).toEqual(['site true', 'site_data back: hello', 'site_end'])
  })

  test.each([
    ['HTTP/1.1 407 Proxy Authentication Required\r\n\r\n', 'The proxy of the company does not take the login of this service.'],
    ['HTTP/1.1 403 Forbidden\r\n\r\n<h1>No</h1>', 'The proxy of the company does not let anybody reach this site.'],
    ['HTTP/1.1 502 Bad Gateway\r\n\r\n', 'The site does not answer.'], ['SSH-2.0-x\r\n\r\n', 'The site does not answer.'], [`HTTP/1.1 200 OK\r\n${'a'.repeat(20_000)}`, 'The site does not answer.'], [null, 'The site does not answer.'],
  ])('it says no, or nothing that makes sense (%#)', async (answer, why) => {
    const { heard, said } = await through(answer)
    expect(said).toEqual([`site false ${why}`])
    expect(heard).toHaveLength(1)
  })

  test('it is not asked for a name that leads into the network, nor for one that is not on the list', async () => {
    expect(await through('HTTP/1.1 200 OK\r\n\r\n', { addresses: ['10.0.0.7', '::1'] })).toEqual({ heard: [], said: ['site false The name of this site leads into the network of the company.'] })
    expect(await through('HTTP/1.1 200 OK\r\n\r\n', { host: 'shop.example.org' })).toEqual({ heard: [], said: ['site false This site is not on the list.'] })
  })
})
