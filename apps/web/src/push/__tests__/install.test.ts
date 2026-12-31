/** EVR-1: "Install on this computer": the browser's event, which comes once and early, and its question, which can be asked once. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { holdInstallPrompt, install, installState, isInstalledHere, onInstallChange } from '../install'

const page = new EventTarget()
let isApp = false
const had = { window: Object.getOwnPropertyDescriptor(globalThis, 'window'), navigator: Object.getOwnPropertyDescriptor(globalThis, 'navigator') }

beforeAll(() => {
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { matchMedia: (query: string) => ({ matches: isApp && query.includes('standalone') }) } })
  holdInstallPrompt(page as never)
})
afterAll(() => {
  if (had.window) Object.defineProperty(globalThis, 'window', had.window)
  else delete (globalThis as { window?: unknown }).window
})

const say = (outcome: 'accepted' | 'dismissed', prompt = async () => undefined) => {
  let asked = 0
  page.dispatchEvent(Object.assign(new Event('beforeinstallprompt'), { prompt: async () => (asked++, prompt()), userChoice: Promise.resolve({ outcome }) }))
  return () => asked
}

describe('installing the app', () => {
  test('a browser that says nothing: the steps by hand, and a press does nothing', async () => {
    expect(installState()).toBe('by_hand')
    await install()
    expect(installState()).toBe('by_hand')
  })

  test('the browser can: the question comes from the press, once', async () => {
    let changes = 0
    const off = onInstallChange(() => changes++)
    const asked = say('dismissed')
    expect(installState()).toBe('can')
    await Promise.all([install(), install()])
    expect(asked()).toBe(1)
    // closed by the person: the browser says it again another time
    expect(installState()).toBe('by_hand')
    expect(changes).toBe(2)
    off()
    say('dismissed')
    expect(changes).toBe(2)
  })

  test('a browser that refuses its own question leaves the steps', async () => {
    say('accepted', async () => Promise.reject(new DOMException('no', 'InvalidStateError')))
    await install()
    expect(installState()).toBe('by_hand')
  })

  test('installed, and the window that is the app', async () => {
    say('accepted')
    await install()
    expect(installState()).toBe('installed')
    expect(isInstalledHere()).toBe(true)
    isApp = true
    expect(installState()).toBe('app')
    isApp = false
    page.dispatchEvent(new Event('appinstalled'))
    expect(installState()).toBe('installed')
  })
})
