/** `me.broken_page`: a page of the app broke in somebody's browser. The log gets one line, and the person its number (docs/cloud/observability.md#a-page-that-broke-in-a-browser). */
import { expect, test } from 'bun:test'
import { ROUTES } from '@nexgile/platform-client'
import { buildTestApp } from '../../../test/helpers/test-app.ts'
import { ANONYMOUS, type Principal } from '../../http/context.ts'

const ROUTE = { 'me.broken_page': ROUTES['me.broken_page'] }
const SAYS = { page: '/o/:orgSlug/studio', error: 'TypeError', at: 'StudioPage-BxK2.js:1:20345 < index-9.js:12:3', release: '1.4.0+ab12', isGone: true }

function app(principal: Principal) {
  const t = buildTestApp({ routes: ROUTE, deps: { authenticator: { authenticate: async () => principal }, csrfVerifier: { verify: async () => true } } })
  return { ...t, tell: (body: unknown) => t.request('/api/v1/me/broken-page', { method: 'POST', body: JSON.stringify(body), headers: { origin: t.config.allowedOrigins[0]!, 'content-type': 'application/json', 'x-csrf-token': 'x'.repeat(43) } }) }
}
const DANA: Principal = { kind: 'user', userId: '01a2d245-2d45-7720-a546-adf93dc313d3', sessionId: '01a2d245-2d61-75a7-a806-374b36da56a7', identityProviderId: null }

test('the log gets one line with the place, and the person the number of that line', async () => {
  const { tell, logs } = app(DANA)
  const answer = await tell(SAYS)
  expect(answer.status).toBe(200)
  const { number } = (await answer.json()) as { number: string }
  expect(answer.headers.get('x-request-id')).toBe(number)
  const { page, error, at, release } = SAYS
  expect(logs().filter(({ event }) => event === 'page_broke')).toMatchObject([{ level: 'error', request_id: number, page, mistake: error, at, release, stands: false }])
  expect((await tell({ ...SAYS, at: null, release: null, isGone: false })).status).toBe(200)
  expect(logs().filter(({ event }) => event === 'page_broke').at(-1)).toMatchObject({ stands: true })
})

test('no words of a page and no address get into it, and nobody who is not signed in writes into the log', async () => {
  const { tell, logs } = app(DANA)
  for (const wrong of [{ error: 'Cannot read Dana Osei' }, { at: 'Dana Osei.js:1:1' }, { at: 'https://app.acme.test/o/acme' }, { page: '/o/acme?q=Dana Osei' }, { release: 'a b' }, { message: 'Dana Osei' }])
    expect((await tell({ ...SAYS, ...wrong })).status).toBe(400)
  expect(logs().some(({ event }) => event === 'page_broke')).toBe(false)
  const nobody = app(ANONYMOUS)
  expect((await nobody.tell(SAYS)).status).toBe(401)
  expect(nobody.logs().some(({ event }) => event === 'page_broke')).toBe(false)
})
