/** The made-up test environment of SHW-9: it lets in who has the right words, and nobody else. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { totpCode } from '../../../packages/shared/src/config/browser-test-accounts.ts'
import { type FakeOAuthMcp, startFakeOAuthMcp } from '../fake-oauth-mcp.ts'
import { TEST_SHOP_AUTHENTICATOR, TEST_SHOP_PASSWORD, TEST_SHOP_USER } from '../fake-test-shop.ts'

let fake: FakeOAuthMcp
let now = Date.parse('2027-01-04T09:00:00.000Z')
beforeAll(async () => { fake = await startFakeOAuthMcp({ port: 0, now: () => now }) })
afterAll(() => fake.close())

const at = (run: string, path: string) => `${fake.url}/test-shop/${run}${path}`
const get = (run: string, path: string, cookie = '', more: Record<string, string> = {}) => fetch(at(run, path), { redirect: 'manual', headers: { cookie, ...more } })
const post = (run: string, path: string, fields: Record<string, string>, cookie = '') => fetch(at(run, path), { method: 'POST', redirect: 'manual', headers: { cookie }, body: new URLSearchParams(fields) })
const dev = async (run: string, change?: object) => (await fetch(at('_dev', `/${run}`), change ? { method: 'POST', body: JSON.stringify(change) } : {})).json() as Promise<{ sessions: number; tries: boolean[]; notes: string[] }>
const cookieOf = (res: Response) => /shop_session=[\w-]*/.exec(res.headers.get('set-cookie') ?? '')?.[0] ?? ''
const signIn = async (run: string, password = TEST_SHOP_PASSWORD) => cookieOf(await post(run, '/sign-in?next=%2Forder', { email: TEST_SHOP_USER, password }))

test('a page asks for a sign-in, a wrong password lets nobody in, and the right one goes on to the page', async () => {
  expect((await get('one', '')).headers.get('location')).toBe('/test-shop/one/')
  const res = await get('one', '/order')
  expect([res.status, res.headers.get('location')]).toEqual([303, '/test-shop/one/sign-in?next=%2Forder'])
  expect(await signIn('one', 'another')).toBe('')
  const inside = await post('one', '/sign-in?next=%2Forder', { email: TEST_SHOP_USER, password: TEST_SHOP_PASSWORD })
  expect([inside.status, inside.headers.get('location'), inside.headers.get('set-cookie')]).toEqual([303, '/test-shop/one/order', expect.stringContaining('Path=/test-shop/one/; HttpOnly')])
  expect((await get('one', '/order', cookieOf(inside))).status).toBe(200)
  expect(await dev('one')).toEqual({ sessions: 1, tries: [false, true], notes: [] })
  // another shop knows neither
  expect((await get('two', '/order', cookieOf(inside))).status).toBe(303)
})

test('a session ends by itself, by its owner, for everybody, and in another browser when it is tied to one', async () => {
  const cookie = await signIn('ends')
  now += 24 * 3_600_000
  expect((await get('ends', '/', cookie)).status).toBe(303)
  const second = await signIn('ends')
  await get('ends', '/sign-out', second)
  expect((await get('ends', '/', second)).status).toBe(303)
  const third = await signIn('ends')
  expect((await get('ends', '/', third)).status).toBe(200)
  await dev('ends', { end: true })
  expect((await get('ends', '/', third)).status).toBe(303)
  await dev('ends', { tied: true })
  const fourth = await signIn('ends')
  expect((await get('ends', '/', fourth)).status).toBe(200)
  expect((await get('ends', '/', fourth, { 'user-agent': 'another' })).status).toBe(303)
})

test('it can ask for the code of an authenticator, each code once, and for a picture', async () => {
  await dev('code', { code: true })
  expect(await signIn('code')).toBe('')
  const code = totpCode(TEST_SHOP_AUTHENTICATOR)
  expect(cookieOf(await post('code', '/code', { code: '000000' }))).toBe('')
  expect(cookieOf(await post('code', '/code', { code }))).not.toBe('')
  expect(cookieOf(await post('code', '/code', { code }))).toBe('')
  await dev('riddle', { riddle: true })
  expect(await (await post('riddle', '/sign-in', { email: TEST_SHOP_USER, password: TEST_SHOP_PASSWORD })).text()).toContain('Are you a person?')
})

test('no address leads out of the shop, and what is not there is not there', async () => {
  const res = await post('out', '/sign-in?next=%2F%2Fexample.com', { email: TEST_SHOP_USER, password: TEST_SHOP_PASSWORD })
  expect(res.headers.get('location')).toBe('/test-shop/out/')
  for (const path of ['/test-shop/', '/test-shop/UP/', '/test-shop/_dev/', '/test-shop/_dev/UP']) expect([path, (await fetch(`${fake.url}${path}`)).status]).toEqual([path, 404])
})
