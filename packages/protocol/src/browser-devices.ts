/**
 * Phone and tablet devices, media and offline emulation of a browser session (BRW-10). Renderer-safe.
 *
 * A session can be a `desktop` (the panel's own size, as every session was before devices), a
 * `phone` (a Pixel 7: 412×839, touch, 2.625 pixel density, Android user agent) or a `tablet` (a
 * Galaxy Tab S9: 640×1024, touch, 2.5). The numbers and user agents are Playwright's own device
 * descriptors, as in the Coding Agent's `browser_navigate` `device`. Moving a session to another
 * device keeps its cookies, storage and sign-ins: only the page's screen, input and user agent
 * change. The agent also emulates CSS media features (`emulate-media`, the Coding Agent's
 * `browser_emulate_media`) and takes the session offline (`network-state`, its
 * `browser_network_state_set`).
 */

export const BROWSER_DEVICES = ['desktop', 'phone', 'tablet'] as const

export type BrowserDevice = (typeof BROWSER_DEVICES)[number]

export interface BrowserDeviceInfo {
  /** The device's name: "Pixel 7". None for the desktop. */
  model?: string
  /** What the page's CSS sees (CSS pixels). The desktop has none: it keeps the panel's size. */
  viewport?: { width: number; height: number }
  /** The screen the page reads, where it is bigger than the viewport. */
  screen?: { width: number; height: number }
  deviceScaleFactor: number
  isMobile: boolean
  hasTouch: boolean
  /** The Android model in the user agent and its client hints ("SM-X710" for the Galaxy Tab S9). */
  androidModel?: string
}

export const BROWSER_DEVICE_INFO: Readonly<Record<BrowserDevice, BrowserDeviceInfo>> = {
  desktop: { deviceScaleFactor: 1, isMobile: false, hasTouch: false },
  phone: {
    model: 'Pixel 7',
    viewport: { width: 412, height: 839 },
    screen: { width: 412, height: 915 },
    deviceScaleFactor: 2.625,
    isMobile: true,
    hasTouch: true,
    androidModel: 'Pixel 7',
  },
  tablet: {
    model: 'Galaxy Tab S9',
    viewport: { width: 640, height: 1024 },
    deviceScaleFactor: 2.5,
    isMobile: true,
    hasTouch: true,
    androidModel: 'SM-X710',
  },
}

export function isBrowserDevice(value: unknown): value is BrowserDevice {
  return typeof value === 'string' && (BROWSER_DEVICES as readonly string[]).includes(value)
}

/** Whether the device is a mobile browser of a fixed size (not the desktop). */
export function isMobileBrowserDevice(device: BrowserDevice | null | undefined): device is 'phone' | 'tablet' {
  return !!device && BROWSER_DEVICE_INFO[device].isMobile
}

/**
 * The device's user agent, with the engine's own Chrome version (`153.0.8010.12`), as Playwright
 * writes it: phones say "Mobile Safari", tablets "Safari". Undefined for the desktop.
 */
export function browserDeviceUserAgent(device: BrowserDevice, chromeVersion: string): string | undefined {
  const info = BROWSER_DEVICE_INFO[device]
  if (!info.isMobile || !info.androidModel) return undefined
  const safari = device === 'phone' ? 'Mobile Safari/537.36' : 'Safari/537.36'
  return `Mozilla/5.0 (Linux; Android 14; ${info.androidModel}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chromeVersion} ${safari}`
}

/** The line a result says when a session becomes a device: "This session is a phone (Pixel 7, 412×839, touch)." */
export function describeBrowserDevice(device: BrowserDevice, panelSize?: { width: number; height: number }): string {
  const info = BROWSER_DEVICE_INFO[device]
  const size = info.viewport ?? panelSize
  const parts = [
    ...(info.model ? [info.model] : []),
    ...(size ? [`${size.width}×${size.height}`] : ['the panel’s size']),
    info.hasTouch ? 'touch' : 'no touch',
  ]
  return `This session is a ${device} (${parts.join(', ')}).`
}

/** CSS media features the agent emulates. A missing one is the page's own. */
export interface BrowserMediaState {
  colorScheme?: 'light' | 'dark'
  reducedMotion?: 'reduce' | 'no-preference'
  forcedColors?: 'active' | 'none'
  contrast?: 'more' | 'no-preference'
  /** The CSS media type: print shows the page's print styles. */
  media?: 'screen' | 'print'
}

export type BrowserMediaFeature = keyof BrowserMediaState

/** Each feature's values, as the agent names them (`--color-scheme dark`). */
export const BROWSER_MEDIA_VALUES: Readonly<{ [K in BrowserMediaFeature]-?: readonly NonNullable<BrowserMediaState[K]>[] }> = {
  colorScheme: ['light', 'dark'],
  reducedMotion: ['reduce', 'no-preference'],
  forcedColors: ['active', 'none'],
  contrast: ['more', 'no-preference'],
  media: ['screen', 'print'],
}

/** The CSS name of each feature (`prefers-color-scheme`), and of the media type. */
export const BROWSER_MEDIA_CSS_NAMES: Readonly<Record<BrowserMediaFeature, string>> = {
  colorScheme: 'prefers-color-scheme',
  reducedMotion: 'prefers-reduced-motion',
  forcedColors: 'forced-colors',
  contrast: 'prefers-contrast',
  media: 'media type',
}

/** Changes to the emulated media: a value sets a feature, null gives it back to the page. */
export type BrowserMediaChanges = { [K in BrowserMediaFeature]?: BrowserMediaState[K] | null }

/** The media state after changes; an empty change list clears every feature. */
export function mergeBrowserMediaState(state: BrowserMediaState, changes: BrowserMediaChanges | 'reset'): BrowserMediaState {
  if (changes === 'reset') return {}
  const next: Record<string, string> = { ...state }
  for (const [feature, value] of Object.entries(changes)) {
    if (value === null || value === undefined) delete next[feature]
    else next[feature] = value
  }
  return next as BrowserMediaState
}

/** "prefers-color-scheme: dark, media type: print"; empty when nothing is emulated. */
export function describeBrowserMediaState(state: BrowserMediaState | undefined): string {
  if (!state) return ''
  return (Object.keys(BROWSER_MEDIA_CSS_NAMES) as BrowserMediaFeature[])
    .filter(feature => state[feature])
    .map(feature => `${BROWSER_MEDIA_CSS_NAMES[feature]}: ${state[feature]}`)
    .join(', ')
}

export type BrowserNetworkState = 'online' | 'offline'

/** What the agent asks the browser: a device, media features, the network state, or how it is now. */
export type BrowserEmulationAction =
  | { op: 'device'; device: BrowserDevice; reload?: boolean }
  | { op: 'media'; changes: BrowserMediaChanges | 'reset' }
  | { op: 'network'; state: BrowserNetworkState }

export interface BrowserEmulationResult {
  text: string
}
