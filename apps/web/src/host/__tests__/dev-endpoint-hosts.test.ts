/**
 * The local stack's model addresses the AI connection form accepts (WEB-06 step 4): `NEXGILE_WEB_PUBLIC_DEV_ENDPOINT_HOSTS`
 * read into RUN-11's `allowHosts`, never throwing in the page.
 */
import { describe, expect, test } from 'bun:test'
import { checkCloudEndpointUrl } from '@nexgile/shared/config/cloud-endpoint-url'
import { devEndpointHosts, parseDevEndpointHosts } from '../dev-endpoint-hosts'
import { sharedAppHost } from '../shared-app-host'
import type { WebHost } from '../create-web-host'

const STACK = '127.0.0.1:4120,host.docker.internal:4120'

describe('devEndpointHosts', () => {
  test('the variable unset or empty gives no host', () => {
    expect(devEndpointHosts(undefined)).toEqual([])
    expect(devEndpointHosts('')).toEqual([])
    expect(parseDevEndpointHosts(' , ,')).toEqual([])
  })

  test('cloud:dev\'s value gives both of the fake model\'s addresses', () => {
    expect(devEndpointHosts(STACK)).toEqual(['127.0.0.1:4120', 'host.docker.internal:4120'])
  })

  test('an entry RUN-11\'s check would refuse is dropped (no port, a wildcard, a range, a scheme), so the check never throws', () => {
    const hosts = parseDevEndpointHosts('127.0.0.1, *.example.com:443, host.docker.internal:4120-4121, http://127.0.0.1:4120, LOCALHOST:4120, 127.0.0.1:4120, 127.0.0.1:0, 127.0.0.1:70000')
    // Upper case is lowered (RUN-11 takes lower case), repeats are dropped, the rest is left out
    expect(hosts).toEqual(['localhost:4120', '127.0.0.1:4120'])
    expect(() => checkCloudEndpointUrl('http://127.0.0.1:4120/v1', { allowHosts: hosts })).not.toThrow()
  })

  test('with the stack\'s list, http://127.0.0.1:4120/v1 passes RUN-11\'s check and port 4121 is refused', () => {
    const allowHosts = devEndpointHosts(STACK)
    expect(checkCloudEndpointUrl('http://127.0.0.1:4120/v1', { allowHosts })).toEqual({ ok: true })
    expect(checkCloudEndpointUrl('http://host.docker.internal:4120/v1', { allowHosts })).toEqual({ ok: true })
    expect(checkCloudEndpointUrl('http://127.0.0.1:4121/v1', { allowHosts })).toEqual({ ok: false, reasonKey: 'cloud.ai.url.localAddress' })
    // Without the list (a production build) the stack's address is refused too
    expect(checkCloudEndpointUrl('http://127.0.0.1:4120/v1', { allowHosts: devEndpointHosts(undefined) })).toEqual({ ok: false, reasonKey: 'cloud.ai.url.localAddress' })
  })
})

describe('the shared app host gives the form the list (development builds only)', () => {
  const web = { api: {}, capabilities: {} } as unknown as Pick<WebHost, 'api' | 'capabilities'>

  test('a list is passed as devEndpointHosts; none leaves the field out', () => {
    expect(sharedAppHost(web, { devEndpointHosts: ['127.0.0.1:4120'] }).devEndpointHosts).toEqual(['127.0.0.1:4120'])
    expect('devEndpointHosts' in sharedAppHost(web, { devEndpointHosts: [] })).toBe(false)
  })
})
