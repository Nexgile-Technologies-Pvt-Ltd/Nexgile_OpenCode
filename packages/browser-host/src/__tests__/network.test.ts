/**
 * RUN-06: the browser's network check (step 6) without Chromium: the schemes a page may use, no gateway,
 * the test mode's loopback only, the proxied mode the runner builds on (its proxy credentials, the
 * gateway's refusals kept by host) and the gateway's refusals in the agent's words. The runner's own
 * modes, its browser proxy's `Proxy-Authorization` and the address check after DNS are tested in
 * apps/cloud-runner (browser.test.ts, browser-host.integration.test.ts) with the gateway.
 */

import { describe, expect, test } from 'bun:test'
import { hostForLog } from '../log'
import { LOOPBACK_ONLY_CHROMIUM_ARGS, NO_GATEWAY_MESSAGE, gatewayRefusal, loopbackOnlyNetwork, noNetwork, proxiedNetwork, schemeRefusal } from '../network'

describe('the network check (RUN-06)', () => {
  test('only web pages and the empty page may be opened', () => {
    for (const address of ['file:///etc/passwd', 'data:text/html,hi', 'chrome://version', 'javascript:alert(1)', 'about:config', 'ftp://x.test/', 'view-source:http://x.test/']) {
      const refusal = schemeRefusal(new URL(address))
      expect(refusal).toMatchObject({ allowed: false, reason: 'scheme' })
    }
    expect(schemeRefusal(new URL('about:blank'))).toBeNull()
    expect(schemeRefusal(new URL('https://x.test/'))).toBeNull()
  })

  test('no gateway: nothing leaves, and the agent is told why', () => {
    expect(noNetwork().check(new URL('https://example.com/'))).toEqual({ allowed: false, reason: 'no_gateway', message: NO_GATEWAY_MESSAGE })
    expect(noNetwork().describe()).toBe('none')
  })

  test('test mode reaches 127.0.0.1 only, and Chromium itself resolves nothing else', () => {
    const network = loopbackOnlyNetwork()
    expect(network.check(new URL('http://127.0.0.1:8080/x')).allowed).toBe(true)
    for (const address of ['http://localhost:8080/', 'http://[::1]/', 'http://127.0.0.2/', 'https://example.com/', 'http://10.0.0.1/', 'http://169.254.169.254/latest/meta-data']) {
      expect(network.check(new URL(address)).allowed).toBe(false)
    }
    expect(network.chromiumArgs).toEqual([...LOOPBACK_ONLY_CHROMIUM_ARGS])
    expect(network.proxy).toBeUndefined()
  })

  test('a log line names a host, never a path or query', () => {
    expect(hostForLog('https://shop.test/account?token=abc')).toBe('https://shop.test')
    expect(hostForLog(undefined)).toBe('none')
    expect(hostForLog('not a url')).toBe('invalid')
  })
})

describe('the proxied network (RUN-06, the runner\'s modes)', () => {
  const decisions: string[] = []
  const network = proxiedNetwork({
    server: 'http://127.0.0.1:4555',
    username: 'chromium',
    password: 'p'.repeat(48),
    check: (url) => {
      decisions.push(url.href)
      return url.hostname === 'example.com' ? { allowed: true } : { allowed: false, reason: 'not_allowed', message: `${url.hostname} is not on this workspace's allow-list` }
    },
    upstreamRefusal: host => (host === 'gone.test' ? gatewayRefusal(host, 'not_allowed', 403) : null),
    describe: () => 'the allow-list through the gateway',
  })

  test('Chromium goes through the browser proxy with its credentials, loopback included', () => {
    // `<-loopback>` takes loopback off Chromium's implicit bypass list, so 127.0.0.1 goes through the proxy too
    expect(network.proxy).toEqual({ server: 'http://127.0.0.1:4555', bypass: '<-loopback>', username: 'chromium', password: 'p'.repeat(48) })
    expect(network.describe()).toBe('the allow-list through the gateway')
    const bare = proxiedNetwork({ server: 'http://127.0.0.1:1', check: () => ({ allowed: true }), describe: () => 'x' })
    expect(bare.proxy).toEqual({ server: 'http://127.0.0.1:1', bypass: '<-loopback>' })
    expect(bare.upstreamRefusal).toBeUndefined()
  })

  test('a scheme is refused before the mode is asked; the empty page needs no asking', () => {
    decisions.length = 0
    expect(network.check(new URL('file:///etc/passwd'))).toMatchObject({ allowed: false, reason: 'scheme' })
    expect(network.check(new URL('about:blank'))).toEqual({ allowed: true })
    expect(decisions).toEqual([])
    expect(network.check(new URL('https://example.com/a?b=c'))).toEqual({ allowed: true })
    expect(network.check(new URL('https://example.org/'))).toMatchObject({ allowed: false, reason: 'not_allowed' })
    expect(decisions).toEqual(['https://example.com/a?b=c', 'https://example.org/'])
  })

  test('what the gateway refused is kept by host and given back', () => {
    expect(network.upstreamRefusal!('gone.test')).toMatchObject({ allowed: false, reason: 'not_allowed' })
    expect(network.upstreamRefusal!('example.com')).toBeNull()
  })
})

describe('the gateway\'s refusals in the agent\'s words (RUN-06)', () => {
  test('each reason names the host and what refused it, never a path', () => {
    expect(gatewayRefusal('example.org', 'not_allowed', 403)).toEqual({ allowed: false, reason: 'not_allowed', message: 'example.org is not on this workspace\'s allow-list, so the network gateway refused it (403 not_allowed). Ask an organisation admin to allow it in Settings > Network access, or open a site that is on the list.' })
    expect(gatewayRefusal('example.org', 'unauthorized', 407)).toMatchObject({ reason: 'not_allowed' })
    expect(gatewayRefusal('example.com', 'port', 403)).toMatchObject({ message: 'example.com is on the allow-list on other ports only: the network gateway refused this port (403 port).' })
    for (const reason of ['private_address', 'metadata']) {
      expect(gatewayRefusal('metadata.test', reason, 403)).toEqual({ allowed: false, reason: 'private_address', message: `metadata.test resolves to a private or internal address, which the cloud browser may not reach (the network gateway refused it: 403 ${reason}).` })
    }
    expect(gatewayRefusal('nowhere.test', 'unresolved', 502)).toMatchObject({ reason: 'unresolved', message: 'nowhere.test could not be found: the network gateway found no address for it.' })
    expect(gatewayRefusal('busy.test', 'limit', 429)).toMatchObject({ message: 'The network gateway has too many connections open for this workspace right now, so busy.test was not opened. Try again shortly.' })
  })

  test('a gateway that did not answer, an unknown reason, and the direct mode\'s own rules', () => {
    expect(gatewayRefusal('example.com', null, null)).toEqual({ allowed: false, reason: 'gateway', message: 'The browser could not reach example.com: the network gateway did not answer. Try again in a moment.' })
    expect(gatewayRefusal('example.com', 'odd', 500)).toMatchObject({ message: 'The network gateway refused example.com (500 odd).' })
    expect(gatewayRefusal('example.com', null, 502)).toMatchObject({ message: 'The network gateway refused example.com (502).' })
    expect(gatewayRefusal('ten.test', 'private_address', 403, 'the browser\'s network rules')).toMatchObject({ message: 'ten.test resolves to a private or internal address, which the cloud browser may not reach (the browser\'s network rules refused it: 403 private_address).' })
  })
})
