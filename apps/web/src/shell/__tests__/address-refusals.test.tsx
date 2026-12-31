/** CTL-4 (#2384): a page of an organisation that the platform refuses from this address gives way to one that says so; nothing else does. */
import { afterEach, describe, expect, test } from 'bun:test'
import { PlatformApiError } from '@nexgile/platform-client'
import { render, textOf } from '../../specs/__tests__/fixtures'
import { addressRefusals, AddressRefusals, isPageRefused, noteRefusal, refusalOf, slugOfPage } from '../address-refusals'
import { isHandledBySession } from '../errors'
import { createWebPlatformClient } from '../platform'
import { RefusedWords } from '../RefusedWords'
import { SpaceWording } from '../space-wording'
import { ACME, BETA, errorAnswer, fakeFetch } from './fake-fetch'

const DETAILS = { organisation: 'Acme Dev', address: '203.0.113.80', ask: 'The IT desk, phone 4711', wayBack: true }
afterEach(() => { for (const slug of ['acme-dev', 'beta']) addressRefusals.forget(slug) })

test('whose page it is: of an organisation, of its guest and of a colleague who was asked', () => {
  expect(['/o/acme-dev/home', '/o/acme-dev', '/shared/acme-dev/x', '/answer/acme-dev/y?z', '/account', '/previews/acme-dev', '/o/', '/o/%E0%A4%A'].map(slugOfPage)).toEqual(['acme-dev', 'acme-dev', 'acme-dev', 'acme-dev', null, null, null, null])
})

test('what the platform left out is empty, never a made-up word', () => {
  expect([refusalOf(undefined), refusalOf({ organisation: 7, address: '', ask: null, wayBack: 'yes' })]).toEqual(Array(2).fill({ organisation: '', address: null, ask: '', wayBack: false }))
  expect(refusalOf(DETAILS)).toEqual(DETAILS)
})

describe('a refusal', () => {
  test('is that of the open page, also when the request names no organisation, but not when it names another one', () => {
    const refusals = new AddressRefusals()
    noteRefusal(DETAILS, `/api/v1/orgs/${BETA.orgId}/usage`, [ACME, BETA], '/o/acme-dev/home', refusals)
    expect([refusals.of('acme-dev'), refusals.of('beta')]).toEqual([null, null])
    noteRefusal(DETAILS, '/api/v1/orgs/x', [ACME, BETA], '/account', refusals)
    expect(refusals.of('acme-dev')).toBeNull()
    noteRefusal(DETAILS, `/api/v1/orgs/${ACME.orgId}`, [ACME, BETA], '/o/acme-dev/home', refusals)
    expect(refusals.of('acme-dev')).toEqual(DETAILS)
    // a guest is no member: the page alone says whose it is
    noteRefusal(DETAILS, `/api/v1/orgs/${BETA.orgId}/shared`, [ACME], '/shared/beta', refusals)
    expect(refusals.of('beta')).toEqual(DETAILS)
  })

  test('many requests of one page draw it once, and it is forgotten when they go on', () => {
    const refusals = new AddressRefusals()
    let drawn = 0
    const stop = refusals.subscribe(() => { drawn += 1 })
    for (let i = 0; i < 5; i++) refusals.note('acme-dev', { ...DETAILS })
    expect(drawn).toBe(1)
    refusals.note('acme-dev', { ...DETAILS, address: '203.0.113.81' })
    refusals.forget('acme-dev')
    refusals.forget('acme-dev')
    expect([drawn, refusals.of('acme-dev')]).toEqual([3, null])
    stop()
  })

  test('the page says nothing of its own only where the other page took its place', () => {
    const error = new PlatformApiError({ status: 403, code: 'address_refused', message: 'x', routeId: 'orgs.get', details: DETAILS })
    expect(isPageRefused('/o/acme-dev/home')).toBe(false)
    expect(isHandledBySession(error)).toBe(false)
    addressRefusals.note('acme-dev', DETAILS)
    expect([isPageRefused('/o/acme-dev/home'), isPageRefused('/o/beta/home'), isPageRefused('/account')]).toEqual([true, false, false])
  })

  test('the client hands it on with what it says and what was asked, and no other 403', async () => {
    const heard: unknown[] = []
    const { fetch } = fakeFetch(({ path }) => errorAnswer(403, path.includes(ACME.orgId) ? 'address_refused' : 'forbidden', DETAILS))
    const client = createWebPlatformClient({ onUnauthorized: () => {}, onAddressRefused: (details, url) => heard.push([details, url]), fetch })
    for (const { orgId } of [ACME, BETA]) await client.call('orgs.get', { params: { orgId } }).catch(() => undefined)
    expect(heard).toEqual([[DETAILS, `/api/v1/orgs/${ACME.orgId}`]])
  })
})

describe('what somebody reads who is refused', () => {
  const words = (over: Partial<Omit<typeof DETAILS, 'address'>> & { address?: string | null }, personal = false) =>
    textOf(render(<SpaceWording personal={personal}><RefusedWords {...DETAILS} {...over} heading={(text) => <h1>{text}</h1>} /></SpaceWording>)).replaceAll(/\s+/g, ' ').trim()

  test('from where they come and whom to ask', () => {
    expect(words({})).toBe('Acme Dev is not reached from here Acme Dev lets people in only from its own addresses, such as its offices or its VPN. You come from 203.0.113.80 Ask: The IT desk, phone 4711')
    expect(words({ address: null, ask: '' })).toEndWith('Nobody can see from which address you come. Ask an owner or admin of Acme Dev whether this address belongs in the list.')
  })

  test('in a personal space nobody else is there to ask', () => {
    expect(words({ ask: '' }, true)).toBe('Your personal space is not reached from here You let yourself in only from the addresses in your own list. You come from 203.0.113.80 Come from an address of your list, or repair the list.')
  })
})
