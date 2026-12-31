/** EVR-1: what a browser is, from what it says of itself. The texts are those of current versions (December 2026), shortened nowhere. */
import { describe, expect, test } from 'bun:test'
import { PushDeviceInput } from '@nexgile/platform-client'
import { deviceIs, mustShowEach, type NavigatorLike } from '../device'
import { isWithKey, keyBytes, subscriptionOf } from '../subscription'

const UA = {
  chromeAndroid: 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Mobile Safari/537.36',
  chromeAndroidTablet: 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Safari/537.36',
  samsung: 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/31.0 Chrome/143.0.0.0 Mobile Safari/537.36',
  edgeAndroid: 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Mobile Safari/537.36 EdgA/149.0.0.0',
  firefoxAndroid: 'Mozilla/5.0 (Android 16; Mobile; rv:152.0) Gecko/152.0 Firefox/152.0',
  iphoneSafari: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.2 Mobile/15E148 Safari/604.1',
  iphoneApp: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148',
  iphoneChrome: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/149.0.0.0 Mobile/15E148 Safari/604.1',
  mac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.2 Safari/605.1.15',
  chromeMac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Safari/537.36',
  edgeWindows: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Safari/537.36 Edg/149.0.0.0',
  opera: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36 OPR/133.0.0.0',
  firefoxLinux: 'Mozilla/5.0 (X11; Linux x86_64; rv:152.0) Gecko/20100101 Firefox/152.0',
  chromebook: 'Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Safari/537.36',
} as const

describe('what this browser is', () => {
  test.each<[string, NavigatorLike, string]>([
    ['Chrome on a phone', { userAgent: UA.chromeAndroid }, 'phone android chrome'],
    ['Chrome on a tablet', { userAgent: UA.chromeAndroidTablet }, 'tablet android chrome'],
    ['Samsung Internet', { userAgent: UA.samsung }, 'phone android samsung'],
    ['Edge on a phone', { userAgent: UA.edgeAndroid }, 'phone android edge'],
    ['Firefox on a phone', { userAgent: UA.firefoxAndroid }, 'phone android firefox'],
    ['Safari on an iPhone', { userAgent: UA.iphoneSafari }, 'phone ios safari'],
    ['an app on the Home Screen', { userAgent: UA.iphoneApp }, 'phone ios app'],
    ['Chrome on an iPhone', { userAgent: UA.iphoneChrome }, 'phone ios chrome'],
    ['an iPad, which says that it is a Mac', { userAgent: UA.mac, maxTouchPoints: 5 }, 'tablet ios safari'],
    ['Safari on a Mac', { userAgent: UA.mac, maxTouchPoints: 0 }, 'computer macos safari'],
    ['Chrome on a Mac', { userAgent: UA.chromeMac }, 'computer macos chrome'],
    ['Edge on Windows', { userAgent: UA.edgeWindows }, 'computer windows edge'],
    ['Opera', { userAgent: UA.opera }, 'computer windows opera'],
    ['Firefox on Linux', { userAgent: UA.firefoxLinux }, 'computer linux firefox'],
    ['a Chromebook', { userAgent: UA.chromebook }, 'computer chromeos chrome'],
    ['something nobody knows', { userAgent: 'curl/8' }, 'computer other other'],
    ['nothing', { userAgent: '' }, 'computer other other'],
  ])('%s', (_what, nav, is) => {
    const { kind, system, browser } = deviceIs(nav)
    expect(`${kind} ${system} ${browser}`).toBe(is)
    // the platform takes it
    expect(PushDeviceInput.shape.kind.safeParse(kind).success && PushDeviceInput.shape.system.safeParse(system).success && PushDeviceInput.shape.browser.safeParse(browser).success).toBe(true)
  })

  test('every message has to show something on Apple’s browsers, and on no other', () => {
    expect([UA.iphoneApp, UA.iphoneChrome, UA.mac].map((userAgent) => mustShowEach({ userAgent }))).toEqual([true, true, true])
    expect([UA.chromeMac, UA.firefoxLinux, UA.edgeWindows, UA.chromeAndroid].map((userAgent) => mustShowEach({ userAgent }))).toEqual([false, false, false, false])
  })
})

describe('a subscription', () => {
  const key = `B${'A'.repeat(85)}Q`
  const sub = (keys: Record<string, string> | undefined, applicationServerKey?: ArrayBuffer) => ({ endpoint: 'https://fcm.googleapis.com/x', options: { applicationServerKey }, toJSON: () => ({ endpoint: 'https://fcm.googleapis.com/x', keys }), unsubscribe: async () => true })

  test('its keys as the platform wants them, also from a browser that writes them in the older alphabet', () => {
    expect(subscriptionOf(sub({ p256dh: 'B+/a==', auth: 'x+/y=' }))).toEqual({ endpoint: 'https://fcm.googleapis.com/x', keys: { p256dh: 'B-_a', auth: 'x-_y' } })
    expect(subscriptionOf(sub(undefined))).toBeNull()
    expect(subscriptionOf(sub({ p256dh: 'B' }))).toBeNull()
  })

  test('whether it was made with this key', () => {
    expect(keyBytes(key)).toHaveLength(65)
    expect(isWithKey(sub({}, keyBytes(key).buffer), key)).toBe(true)
    expect(isWithKey(sub({}, keyBytes(`B${'A'.repeat(84)}BQ`).buffer), key)).toBe(false)
    expect(isWithKey(sub({}), key)).toBeNull()
  })
})
