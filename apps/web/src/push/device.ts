/**
 * What this browser is, for the list of a person's devices (EVR-1): a phone, a tablet or a computer, its system and the browser's
 * name. A guess from what the browser says of itself; nothing depends on it but the words in the list and the steps to install the
 * app. Pure: the service worker uses it too.
 */
import type { PushDeviceInput } from '@nexgile/platform-client'

export type DeviceIs = Pick<PushDeviceInput, 'kind' | 'system' | 'browser'>

/** The part of `navigator` that is read. */
export interface NavigatorLike {
  userAgent: string
  maxTouchPoints?: number
  userAgentData?: { platform?: string; mobile?: boolean }
}

const SYSTEMS: ReadonlyArray<[RegExp, DeviceIs['system']]> = [
  [/iPhone|iPad|iPod/, 'ios'],
  [/Android/, 'android'],
  [/CrOS/, 'chromeos'],
  [/Windows/, 'windows'],
  [/Macintosh|Mac OS X/, 'macos'],
  [/Linux/, 'linux'],
]

/** The more special name first: nearly all of them also say "Chrome" and "Safari". */
const BROWSERS: ReadonlyArray<[RegExp, DeviceIs['browser']]> = [
  [/\bEdg(?:A|iOS)?\//, 'edge'],
  [/\b(?:OPR|OPT|OPX)\//, 'opera'],
  [/\bSamsungBrowser\//, 'samsung'],
  [/\b(?:Firefox|FxiOS)\//, 'firefox'],
  [/\b(?:Chrome|CriOS|HeadlessChrome)\//, 'chrome'],
  [/\bSafari\//, 'safari'],
]

export function deviceIs(nav: NavigatorLike): DeviceIs {
  const ua = nav.userAgent
  // an iPad says that it is a Mac; no Mac has a screen that takes several fingers
  const isPad = /iPad/.test(ua) || (/Macintosh/.test(ua) && (nav.maxTouchPoints ?? 0) > 1)
  const system = isPad ? 'ios' : (SYSTEMS.find(([pattern]) => pattern.test(ua))?.[1] ?? 'other')
  const kind = isPad ? 'tablet' : system === 'ios' ? 'phone' : system === 'android' ? (/\bMobile\b/.test(ua) || nav.userAgentData?.mobile === true ? 'phone' : 'tablet') : 'computer'
  // an app on the Home Screen of an iPhone says no name of a browser
  const browser = BROWSERS.find(([pattern]) => pattern.test(ua))?.[1] ?? (system === 'ios' ? 'app' : 'other')
  return { kind, system, browser }
}

/** Safari, and every browser of an iPhone or iPad: a message that shows nothing costs the permission there, and none may be skipped. */
export function mustShowEach(nav: NavigatorLike): boolean {
  const { system, browser } = deviceIs(nav)
  return system === 'ios' || browser === 'safari'
}
