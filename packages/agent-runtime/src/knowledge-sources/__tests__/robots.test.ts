import { describe, expect, test } from 'bun:test'
import { robotsOf } from '../robots.ts'

const may = (text: string, path: string) => robotsOf(text).mayRead(new URL(path, 'https://help.acme.test'))

describe('robots.txt (RFC 9309)', () => {
  test('the group with our name holds, else the one for everybody, and none allows everything', () => {
    const text = 'User-agent: *\nDisallow: /\n\nUser-Agent: Nexgile-Agent-Runtime/2.0 (bases)\nDisallow: /private\n'
    expect(may(text, '/guides')).toBe(true)
    expect(may(text, '/private/a')).toBe(false)
    expect(may('User-agent: OtherBot\nDisallow: /', '/guides')).toBe(true)
    expect(may('User-agent: *\nDisallow: /', '/guides')).toBe(false)
    expect(may('', '/guides')).toBe(true)
    // the file itself is never closed
    expect(may('User-agent: *\nDisallow: /', '/robots.txt')).toBe(true)
  })

  test('several groups with the same name are one, and several names have the rules behind them', () => {
    const text = 'user-agent: a\nuser-agent: nexgile-agent-runtime\ndisallow: /one\nSitemap: https://help.acme.test/map.xml\ndisallow: /two\n\nuser-agent: b\ndisallow: /b\nuser-agent: nexgile-agent-runtime\ndisallow: /three'
    for (const path of ['/one', '/two', '/three']) expect(may(text, path)).toBe(false)
    expect(may(text, '/b')).toBe(true)
  })

  test('the longest rule holds, and of two that are as long the one that allows', () => {
    const text = 'user-agent: *\ndisallow: /shop\nallow: /shop/help\ndisallow: /shop/help/old\nallow: /same\ndisallow: /same'
    expect(may(text, '/shop/cart')).toBe(false)
    expect(may(text, '/shop/help/returns')).toBe(true)
    expect(may(text, '/shop/help/old')).toBe(false)
    expect(may(text, '/same')).toBe(true)
  })

  test('stars, the end of the address, remarks and other ways to write the same sign', () => {
    const text = 'user-agent: * # everybody\ndisallow: /*.pdf$ # no files\ndisallow: /*?print=\ndisallow: /über\ndisallow: /%7Eanna\nallow: /exact$\ndisallow: /exact'
    expect(may(text, '/files/rates.pdf')).toBe(false)
    expect(may(text, '/files/rates.pdf?page=2')).toBe(true)
    expect(may(text, '/guides?print=1')).toBe(false)
    expect(may(text, '/%C3%BCber/uns')).toBe(false)
    expect(may(text, '/~anna')).toBe(false)
    expect(may(text, '/exact')).toBe(true)
    expect(may(text, '/exactly')).toBe(false)
  })

  test('a star and a dollar that are meant as signs of the address (figure 6 of the standard)', () => {
    const text = 'user-agent: *\ndisallow: /file-with-a-%2A.html\ndisallow: /foo-%24\ndisallow: /us$dollar'
    expect(may(text, '/file-with-a-*.html')).toBe(false)
    expect(may(text, '/file-with-a-b.html')).toBe(true)
    expect(may(text, '/foo-$')).toBe(false)
    expect(may(text, '/us$dollar')).toBe(false)
  })

  test('its pause, and one that nobody can wait for', () => {
    expect(robotsOf('user-agent: *\ncrawl-delay: 2.5').pauseMs).toBe(2_500)
    expect(robotsOf('user-agent: *\ncrawl-delay: 99999999').pauseMs).toBe(86_400_000)
    expect(robotsOf('user-agent: *\ncrawl-delay: soon\ndisallow: /a').pauseMs).toBeNull()
    expect(robotsOf('user-agent: *\ndisallow:').pauseMs).toBeNull()
  })

  test('what may become of its pages: a site that wants none of them in a model is not read, and what it does not say is not forbidden', () => {
    const isNot = (signal: string) => robotsOf(`User-agent: *\nContent-Signal: ${signal}\nAllow: /`).isNotForModels
    for (const one of ['ai-input=no', 'search=yes, ai-input=no, ai-train=no', 'search=yes,AI-Input = No', 'search=yes,ai-train=no,use=immediate']) expect([one, isNot(one)]).toEqual([one, true])
    // the second one is what a large provider writes for its customers by itself
    for (const one of ['search=yes,ai-train=no', 'search=yes,ai-train=no,use=reference', 'ai-input=yes, ai-train=no', 'ai-input=nothing', 'no-ai-input=no', '']) expect([one, isNot(one)]).toEqual([one, false])
    // a site can say something else to us than to all the others
    const forUs = 'User-agent: *\ncontent-signal: ai-input=no\n\nUser-agent: nexgile-agent-runtime\nAllow: /'
    expect([robotsOf(forUs).isNotForModels, robotsOf(forUs, 'other').isNotForModels]).toEqual([false, true])
    // the words above it that explain it are comments
    expect(robotsOf('# ai-input: Content-Signal: ai-input=no\nUser-agent: *\nAllow: /').isNotForModels).toBe(false)
  })

  test('what is no robots.txt closes nothing, and what comes before the first name counts for nothing', () => {
    expect(may('<!doctype html><html><title>Not found</title><p>User-agent: nobody</p></html>', '/guides')).toBe(true)
    expect(may('Disallow: /\nUser-agent: *\nDisallow: /a', '/guides')).toBe(true)
    expect(may('\uFEFFUser-agent: *\r\nDisallow: /a\r\n', '/a')).toBe(false)
  })

  test('a rule with a thousand stars takes no time', () => {
    const begun = performance.now()
    expect(may(`user-agent: *\ndisallow: /${'*a'.repeat(1_000)}b`, `/${'a'.repeat(1_900)}`)).toBe(true)
    expect(performance.now() - begun).toBeLessThan(100)
  })
})
