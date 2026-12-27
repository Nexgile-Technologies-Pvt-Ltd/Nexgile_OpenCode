/**
 * Signing in at a system that the agent asks for the person (`../use-system-sign-in.ts`), without a browser: the window is opened
 * within the click and sent to the address that platform-api answers, a blocked one becomes a link, and `/oauth/done`'s message
 * ends the wait. `e2e/specs/specs-system-sign-in.e2e.ts` signs in for real.
 */
import { describe, expect, test } from 'bun:test'
import { readSystemSignIn, SYSTEM_SIGN_IN_CHANNEL, SYSTEM_SIGN_IN_DONE } from '../message'
import { signInAt, type SignInDeps, type SignInSaid } from '../use-system-sign-in'

const SYSTEM = '019b0000-0000-7000-8000-000000000001'
const OTHER = '019b0000-0000-7000-8000-000000000002'
const PAGE = 'https://login.northwind.test/authorize?state=s'

function setup({ isBlocked = false } = {}) {
  const popup = { location: { href: '' }, isClosed: false, close() { this.isClosed = true } }
  const order: string[] = []
  let channel: { onmessage: ((event: MessageEvent) => void) | null; name: string; isClosed: boolean; close(): void } | null = null
  const deps: SignInDeps = {
    openPopup() {
      order.push('window')
      return isBlocked ? null : popup
    },
    channel: name => (channel = { name, onmessage: null, isClosed: false, close() { this.isClosed = true } }),
  }
  const said: SignInSaid[] = []
  const stop = new AbortController()
  const post = (data: unknown) => channel!.onmessage?.({ data } as MessageEvent)
  const start = (ask: () => Promise<{ url: string }> = async () => ({ url: PAGE })) => {
    const end = signInAt(deps, SYSTEM, () => {
      order.push('address')
      return ask()
    }, one => said.push(one), stop.signal)
    order.push('clicked')
    return end
  }
  return { popup, order, said, stop, post, start, channel: () => channel! }
}
const settled = () => new Promise(resolve => setTimeout(resolve, 0))

describe('signing in at a system', () => {
  test('the window opens within the click and goes to the address; the page\'s message ends the wait', async () => {
    const at = setup()
    const end = at.start()
    // before anything was waited for: a browser opens a window only then
    expect(at.order).toEqual(['window', 'address', 'clicked'])
    await settled()
    expect([at.popup.location.href, at.said]).toEqual([PAGE, [{ at: 'opening' }, { at: 'waiting' }]])
    // of another system, and nothing of ours
    for (const data of [{ type: SYSTEM_SIGN_IN_DONE, result: 'ok', system: OTHER }, { type: 'other', result: 'ok' }, 'ok']) at.post(data)
    let isOver = false
    void end.then(() => (isOver = true))
    await settled()
    expect(isOver).toBeFalse()
    at.post({ type: SYSTEM_SIGN_IN_DONE, result: 'ok', system: SYSTEM })
    expect(await end).toBe('ok')
    expect([at.channel().name, at.channel().isClosed]).toEqual([SYSTEM_SIGN_IN_CHANNEL, true])
  })

  test('a result without a system, such as one that took too long, is for the tab that waits', async () => {
    const at = setup()
    const end = at.start()
    await settled()
    at.post({ type: SYSTEM_SIGN_IN_DONE, result: 'expired' })
    expect(await end).toBe('expired')
  })

  test('a blocked window: the page gets the address for a link', async () => {
    const at = setup({ isBlocked: true })
    const end = at.start()
    await settled()
    expect(at.said).toEqual([{ at: 'opening' }, { at: 'blocked', url: PAGE }])
    at.post({ type: SYSTEM_SIGN_IN_DONE, result: 'denied', system: SYSTEM })
    expect(await end).toBe('denied')
  })

  test('without an address, or with one that is no page, the window closes again', async () => {
    for (const ask of [() => Promise.reject(new Error('turned off')), async () => ({ url: 'javascript:alert(1)' })]) {
      const at = setup()
      await expect(at.start(ask)).rejects.toThrow()
      expect([at.popup.isClosed, at.popup.location.href, at.channel().isClosed]).toEqual([true, '', true])
    }
  })

  test('started over or left: the wait ends without a result, and the window stays for the next one', async () => {
    const at = setup()
    const end = at.start()
    await settled()
    at.stop.abort()
    expect(await end).toBeNull()
    expect([at.popup.isClosed, at.channel().isClosed]).toEqual([false, true])
  })
})

test('only a message of ours is read, and a system only when it is an id', () => {
  expect(readSystemSignIn({ type: SYSTEM_SIGN_IN_DONE, result: 'ok', system: SYSTEM })).toEqual({ type: SYSTEM_SIGN_IN_DONE, result: 'ok', system: SYSTEM })
  expect(readSystemSignIn({ type: SYSTEM_SIGN_IN_DONE, result: 'ok', system: '../x' })).toEqual({ type: SYSTEM_SIGN_IN_DONE, result: 'ok' })
  for (const data of [null, 'ok', { type: SYSTEM_SIGN_IN_DONE, result: 'made-up' }, { type: 'nexgile:source-oauth-done', result: 'ok' }]) expect(readSystemSignIn(data)).toBeNull()
})
