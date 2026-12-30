import { describe, expect, test } from 'bun:test'
import { hasRoute, isPattern, isTaken, pageAddress, withoutRoute } from '../addresses.ts'

const HOME = 'https://help.acme.test/guides/'
const at = (written: string, on: string = HOME) => pageAddress(written, on)?.href ?? null

describe('one way to write an address', () => {
  test('from the page on which it stands, without the place in the page', () => {
    expect(at('returns')).toBe('https://help.acme.test/guides/returns')
    expect(at('../prices#eu')).toBe('https://help.acme.test/prices')
    expect(at('//www.acme.test/a')).toBe('https://www.acme.test/a')
    expect(at('?')).toBe('https://help.acme.test/guides/')
    expect(at('  /a\n')).toBe('https://help.acme.test/a')
  })

  test('the host in small letters, the usual port, double lines and signs that need no writing', () => {
    expect(at('HTTPS://Help.Acme.test:443/a//b/%7eanna/%c3%bcber')).toBe('https://help.acme.test/a/b/~anna/%C3%BCber')
    expect(at('https://help.acme.test./a')).toBe('https://help.acme.test/a')
    expect(at('/über uns')).toBe('https://help.acme.test/%C3%BCber%20uns')
    // a slash at the end can be another page
    expect(at('/a/')).not.toBe(at('/a'))
  })

  test('no number of a visit and nothing of a campaign, and what is a number of something else stays', () => {
    expect(at('/a;jsessionid=8F3A9C2B1D4E5F60?x=1')).toBe('https://help.acme.test/a?x=1')
    expect(at('/a?PHPSESSID=4kq2v9d8s7f6g5h4j3k2&x=1')).toBe('https://help.acme.test/a?x=1')
    expect(at('/a?utm_source=mail&gclid=abc')).toBe('https://help.acme.test/a')
    expect(at('/a?sid=12')).toBe('https://help.acme.test/a?sid=12')
    expect(at('/a?q=a+b&c=%20')).toBe('https://help.acme.test/a?q=a+b&c=%20')
  })

  test('what leads to no page', () => {
    for (const written of ['mailto:owner@acme.test', 'javascript:void(0)', 'tel:+49', 'file:///etc/passwd', 'ftp://help.acme.test/a', 'data:text/html,a', '/cdn-cgi/l/email-protection#8dfe', 'https://', `/${'a'.repeat(2_000)}`]) expect(at(written)).toBeNull()
  })

  test('a page whose name only looks like a way of Cloudflare is a page', () => {
    expect(at('/guides/cdn-cgi/')).toBe('https://help.acme.test/guides/cdn-cgi/')
  })

  test('a name and a password in an address are not kept', () => {
    expect(at('https://anna:geheim@help.acme.test/a')).toBe('https://help.acme.test/a')
  })
})

describe('which pages a source takes', () => {
  const taken = (take: string[], leave: string[], path: string) => isTaken({ take, leave }, pageAddress(path, HOME)!)

  test('without a word all of them, and else what is named and not left out', () => {
    expect(taken([], [], '/anything')).toBe(true)
    expect(taken(['/guides/*'], ['/guides/old/*'], '/guides/returns')).toBe(true)
    expect(taken(['/guides/*'], ['/guides/old/*'], '/guides/old/returns')).toBe(false)
    expect(taken(['/guides/*'], ['/guides/old/*'], '/prices')).toBe(false)
    expect(taken(['/guides/*'], [], '/guidesandmore')).toBe(false)
  })

  test('the page from which the others go out belongs to them', () => {
    expect(taken(['/guides/*'], [], '/guides')).toBe(true)
    expect(taken(['/guides/*'], [], '/guides/')).toBe(true)
    expect(taken(['/a'], [], '/a/b')).toBe(false)
  })

  test('letters with a sign, what stands behind "?", a whole address and an ending', () => {
    expect(taken(['/über/*'], [], '/%C3%BCber/uns')).toBe(true)
    expect(taken(['/a?lang=de'], [], '/a?lang=de')).toBe(true)
    expect(taken(['https://help.acme.test/a/*'], [], '/a/b')).toBe(true)
    expect(taken(['https://www.acme.test/a/*'], [], '/a/b')).toBe(false)
    expect(taken([], ['*.pdf'], '/rates.pdf')).toBe(false)
    expect(taken([], ['*print=*'], '/rates?print=1')).toBe(false)
  })

  test('an entry without "#" says nothing about what stands behind it, and one with it does', () => {
    const route = (take: string[], leave: string[], path: string) => isTaken({ take, leave }, pageAddress(path, HOME, true)!)
    expect(route(['/shop'], [], '/shop#/lamp-7')).toBe(true)
    expect(route(['/shop/*'], [], '/shop#/lamp-7')).toBe(true)
    expect(route(['/shop#/lamp-*'], [], '/shop#/lamp-7')).toBe(true)
    expect(route(['/shop#/lamp-*'], [], '/shop')).toBe(false)
    expect(route([], ['*#/basket*'], '/shop#/basket/1')).toBe(false)
    expect(route([], ['*#/basket*'], '/shop#/lamp-7')).toBe(true)
  })

  test('what an entry looks like', () => {
    for (const one of ['/guides/*', '*.pdf', 'https://help.acme.test/a']) expect(isPattern(one)).toBe(true)
    for (const one of ['guides', '/a b', '', 'https://help.acme.test']) expect(isPattern(one)).toBe(false)
  })
})

describe('addresses behind "#/"', () => {
  test('are pages of their own only for a source that opens them', () => {
    const of = (written: string, withRoutes = true) => pageAddress(written, 'https://help.acme.test/shop', withRoutes)?.href
    expect([of('#/lamp-7'), of('#!/lamp-7'), of('/shop?a=1&utm_source=x#/l%61mp')]).toEqual(['https://help.acme.test/shop#/lamp-7', 'https://help.acme.test/shop#!/lamp-7', 'https://help.acme.test/shop?a=1#/lamp'])
    // a place in the page, and the page itself
    expect([of('#prices'), of('#/'), of('#!/'), of('#!'), of('#')]).toEqual(Array(5).fill('https://help.acme.test/shop'))
    expect(of('#/lamp-7', false)).toBe('https://help.acme.test/shop')
    expect([hasRoute('https://help.acme.test/shop#/lamp-7'), hasRoute('https://help.acme.test/shop#prices'), hasRoute('https://help.acme.test/shop#/')]).toEqual([true, false, false])
    expect(withoutRoute('https://help.acme.test/shop?a=1#/lamp-7')).toBe('https://help.acme.test/shop?a=1')
  })
})
