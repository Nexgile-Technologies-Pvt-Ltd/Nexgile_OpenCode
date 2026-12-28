import { describe, expect, test } from 'bun:test'
import { isInside, isOf, SITE, SiteLines } from '../sites.ts'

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

  test('addresses that are no place of the internet', () => {
    const inside = ['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '255.255.255.255', '198.18.0.1', '::1', '::', 'fe80::1', 'fc00::1', 'fd00:ec2::254', '::ffff:10.0.0.1', '::ffff:8.8.8.8', '64:ff9b::a00:1', '2002:a00:1::', '2001:db8::1', '2001::1', 'ff02::1', 'no address']
    for (const address of inside) expect([address, isInside(address)]).toEqual([address, true])
    for (const address of ['8.8.8.8', '93.184.215.14', '172.32.0.1', '172.15.0.1', '100.128.0.1', '2606:4700:4700::1111', '2a00:1450:4001::200e']) expect([address, isInside(address)]).toEqual([address, false])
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
})
