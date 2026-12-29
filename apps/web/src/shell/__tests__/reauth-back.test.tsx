/** After signing in again for an action, the page says that the action is still to do (WEB-03 step 4). */
import { afterEach, describe, expect, test } from 'bun:test'
import { createWebPlatformClient } from '../platform'
import { cameBackFromReauth, REAUTH_BACK_KEY, REAUTH_BACK_MAX_AGE_MS, rememberReauth } from '../reauth-back'
import { noteDone, onDoneAfterReauth } from '../refused-request'

const kept = new Map<string, string>()
const store = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key) }
const NOW = 1_800_000_000_000

afterEach(() => kept.clear())

describe('coming back after signing in again', () => {
  test('on the page the action was asked on, once', () => {
    rememberReauth('/o/acme/settings/general?tab=x', store, NOW)
    expect(cameBackFromReauth('/o/acme/settings/general', store, NOW + 20_000)).toBe(true)
    expect(cameBackFromReauth('/o/acme/settings/general', store, NOW + 21_000)).toBe(false)
  })

  test('not on the page of our own sign-in in between, which keeps it', () => {
    rememberReauth('/account/privacy', store, NOW)
    expect(cameBackFromReauth('/sign-in', store, NOW + 1_000)).toBe(false)
    expect(cameBackFromReauth('/account/privacy/', store, NOW + 60_000)).toBe(true)
  })

  test('not much later, not for what is broken, and nothing without storage', () => {
    rememberReauth('/account', store, NOW)
    expect(cameBackFromReauth('/account', store, NOW + REAUTH_BACK_MAX_AGE_MS + 1)).toBe(false)
    expect(kept.size).toBe(0)
    for (const raw of ['{', '"text"', '{"path":"/account"}']) {
      kept.set(REAUTH_BACK_KEY, raw)
      expect(cameBackFromReauth('/account', store, NOW)).toBe(false)
      expect(kept.size).toBe(0)
    }
    rememberReauth('/account', null, NOW)
    expect(cameBackFromReauth('/account', null, NOW)).toBe(false)
  })

  test('the word that it is still to do goes away with the same request that goes well, also after the page was loaded anew, and with no other one', async () => {
    let heard = 0
    const stop = onDoneAfterReauth(() => heard++)
    const answers: Response[] = [Response.json({ error: { code: 'reauth_required', message: 'x', details: { signInUrl: '/sign-in?again=1' } } }, { status: 401 })]
    const client = createWebPlatformClient({ onUnauthorized: () => rememberReauth('/o/acme/studio', store, NOW), fetch: async () => answers.shift()! })
    const ask = () => client.call('me.sessions.revokeOthers', {}).catch(() => null)
    await ask()
    expect(JSON.parse(kept.get(REAUTH_BACK_KEY)!)).toMatchObject({ path: '/o/acme/studio', refused: expect.stringMatching(/^POST \/api\/v1\//) })
    const [method, url] = (JSON.parse(kept.get(REAUTH_BACK_KEY)!) as { refused: string }).refused.split(' ') as [string, string]
    // the page was loaded anew, and knows nothing but what was kept
    noteDone(method, url)
    expect(heard).toBe(1)
    noteDone(method, url)
    kept.set(REAUTH_BACK_KEY, JSON.stringify({ path: '/o/acme/studio', at: NOW, refused: `${method} ${url}` }))
    expect(cameBackFromReauth('/o/acme/studio', store, NOW)).toBe(true)
    noteDone('GET', url)
    noteDone(method, `${url}/other`)
    expect(heard).toBe(1)
    noteDone(method.toLowerCase(), `${url}?again`)
    expect(heard).toBe(2)
    stop()
  })
})
