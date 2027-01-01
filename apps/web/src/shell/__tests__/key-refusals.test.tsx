/** CTL-9 (#2389): a page of an organisation whose own key was taken away gives way to one that says so; the other organisations notice nothing. */
import { afterEach, describe, expect, test } from 'bun:test'
import { PlatformApiError } from '@nexgile/platform-client'
import { en, render, textOf } from '../../specs/__tests__/fixtures'
import { settingsProblem } from '../../settings/settings-errors'
import { addressRefusals } from '../address-refusals'
import { isHandledBySession } from '../errors'
import { isPageLocked, keyRefusals, keyRefusalOf, noteKeyRefusal } from '../key-refusals'
import KeyRefusedPage from '../KeyRefusedPage'
import { createWebPlatformClient } from '../platform'
import { SpaceWording } from '../space-wording'
import { ACME, BETA, errorAnswer, fakeFetch } from './fake-fetch'

const DETAILS = { organisation: 'Acme Dev', reason: 'refused', since: '2026-12-31T14:20:00.000Z', maySee: false } as const
afterEach(() => { for (const slug of [ACME.slug, BETA.slug]) keyRefusals.forget(slug) })
const refused = () => new PlatformApiError({ status: 403, code: 'own_key_refused', message: 'x', routeId: 'orgs.get', details: DETAILS })

test('what the platform left out is empty, never a made-up word', () => {
  expect([keyRefusalOf(undefined), keyRefusalOf({ organisation: 7, reason: 'what', since: null, maySee: 'yes' })]).toEqual(Array(2).fill({ organisation: '', reason: 'refused', since: '', maySee: false }))
  expect(keyRefusalOf({ ...DETAILS, reason: 'no_answer' })).toEqual({ ...DETAILS, reason: 'no_answer' })
})

describe('a refusal', () => {
  test('is that of the open page and of no other organisation, and the two kinds of refusal stand side by side', () => {
    const open = `/o/${ACME.slug}/home`
    noteKeyRefusal(DETAILS, `/api/v1/orgs/${BETA.orgId}/usage`, [ACME, BETA], open)
    expect(keyRefusals.of(ACME.slug)).toBeNull()
    noteKeyRefusal(DETAILS, `/api/v1/orgs/${ACME.orgId}`, [ACME, BETA], open)
    expect([keyRefusals.of(ACME.slug), keyRefusals.of(BETA.slug), addressRefusals.of(ACME.slug)]).toEqual([DETAILS, null, null])
    expect([isPageLocked(open), isPageLocked(`/o/${BETA.slug}/home`), isPageLocked('/account')]).toEqual([true, false, false])
  })

  test('the client hands it on with what it says and what was asked, and no other 403', async () => {
    const heard: unknown[] = []
    const { fetch } = fakeFetch(({ path }) => errorAnswer(403, path.includes(ACME.orgId) ? 'own_key_refused' : 'forbidden', DETAILS))
    const client = createWebPlatformClient({ onUnauthorized: () => {}, onOwnKeyRefused: (details, url) => heard.push([details, url]), fetch })
    for (const { orgId } of [ACME, BETA]) await client.call('orgs.get', { params: { orgId } }).catch(() => undefined)
    expect(heard).toEqual([[DETAILS, `/api/v1/orgs/${ACME.orgId}`]])
  })

  test('elsewhere it is told in a sentence', () => {
    expect(isHandledBySession(refused())).toBe(false)
    expect(en(settingsProblem(refused()).key)).toBe("This organisation can't be opened for now, because its own key doesn't open its data.")
  })
})

describe('what somebody reads', () => {
  const words = (over: Partial<Parameters<typeof KeyRefusedPage>[0]['refusal']> = {}, personal = false) => textOf(render(<SpaceWording personal={personal}><KeyRefusedPage slug="acme-dev" refusal={{ ...DETAILS, ...over }} /></SpaceWording>))

  test('that it is so, since when, that nothing is lost and whom to ask', () => {
    expect(words()).toMatch(/^Acme Dev can't be opened for now Acme Dev keeps its data under a key of its own\. Since .*2026.* its cloud no longer lets us use that key, so nobody can read the data\. Nothing is deleted\. When the key works again, this page opens by itself\. Ask an owner or admin of Acme Dev why the key is away\. Try again$/)
    expect(words({ reason: 'no_answer' })).toContain('That key has not answered since')
    // whoever can look at the key is not sent to somebody else
    expect(words({ maySee: true })).not.toContain('Ask an owner')
  })

  test('in a personal space nobody else is there to ask', () => {
    const text = words({}, true)
    expect(text).toStartWith("Your personal space can't be opened for now Your data lies under a key of your own.")
    expect(text).not.toContain('owner')
  })
})
