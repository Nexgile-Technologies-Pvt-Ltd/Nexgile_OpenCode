/**
 * Phones, tablets, media features and offline (BRW-10) on the cloud browser, as on desktop: a device
 * is the page's whole screen (its CSS size, pixel density, a mobile browser, touch and the device's
 * Android user agent), sent with the shared BrowserCDP's overrides. The page is drawn at its own size
 * (there is no panel to fit), so the scale is always 1. Cookies and storage stay.
 */

import {
  BROWSER_DEVICE_INFO,
  BROWSER_MEDIA_CSS_NAMES,
  browserDeviceUserAgent,
  describeBrowserDevice,
  describeBrowserMediaState,
  isMobileBrowserDevice,
  mergeBrowserMediaState,
  type BrowserEmulationAction,
  type BrowserEmulationResult,
  type BrowserMediaFeature,
} from '@nexgile/shared/protocol'
import type { CdpEmulation } from '@nexgile/server-core/browser'
import type { HeadlessInstance } from './instances'

/** The engine's Chrome version from its user agent ("158.0.8127.36"). */
export function chromeVersionOf(userAgent: string | undefined): string {
  return /(?:Headless)?Chrome\/([\d.]+)/.exec(userAgent ?? '')?.[1] ?? '120.0.0.0'
}

/** The CDP overrides for a browser's device, media and network state, or null for none. */
export function cdpEmulationOf(instance: Pick<HeadlessInstance, 'device' | 'media' | 'offline'>, userAgent: string | undefined): CdpEmulation | null {
  const emulation: CdpEmulation = {}
  const device = instance.device
  if (isMobileBrowserDevice(device)) {
    const info = BROWSER_DEVICE_INFO[device]
    const version = chromeVersionOf(userAgent)
    const major = version.split('.')[0] ?? version
    emulation.device = {
      width: info.viewport!.width,
      height: info.viewport!.height,
      deviceScaleFactor: info.deviceScaleFactor,
      mobile: true,
      ...(info.screen ? { screenWidth: info.screen.width, screenHeight: info.screen.height } : {}),
      scale: 1,
      touch: info.hasTouch,
      userAgent: browserDeviceUserAgent(device, version),
      userAgentMetadata: {
        brands: [{ brand: 'Chromium', version: major }, { brand: 'Google Chrome', version: major }, { brand: 'Not-A.Brand', version: '99' }],
        fullVersion: version,
        platform: 'Android',
        platformVersion: '14.0.0',
        architecture: '',
        model: info.androidModel ?? '',
        mobile: device === 'phone',
      },
    }
  }
  const features = (Object.keys(instance.media) as BrowserMediaFeature[]).filter(feature => feature !== 'media' && instance.media[feature])
  if (features.length > 0 || instance.media.media) {
    emulation.media = {
      ...(instance.media.media ? { type: instance.media.media } : {}),
      features: features.map(feature => ({ name: BROWSER_MEDIA_CSS_NAMES[feature], value: String(instance.media[feature]) })),
    }
  }
  if (instance.offline) emulation.offline = true
  return emulation.device || emulation.media || emulation.offline ? emulation : null
}

/** What changed, in the agent's words; `apply` sends the overrides, `reload` reloads the page as the device. */
export async function emulate(
  instance: HeadlessInstance,
  action: BrowserEmulationAction,
  deps: { apply: () => Promise<void>; reload: () => Promise<void>; onPage: boolean },
): Promise<BrowserEmulationResult> {
  const name = instance.browserSession
  switch (action.op) {
    case 'device': {
      const before = instance.device ?? 'desktop'
      instance.device = action.device === 'desktop' ? null : action.device
      await deps.apply()
      const line = describeBrowserDevice(action.device, instance.viewport)
      if (before === action.device) return { text: `${line} Nothing changed.` }
      const reloaded = action.reload && deps.onPage
      if (reloaded) await deps.reload()
      const model = BROWSER_DEVICE_INFO[action.device].model
      instance.steps.note(`The session is now a ${action.device}${model ? ` (${model})` : ''}`)
      return { text: `${line} Its cookies, storage and sign-ins are kept.${reloaded ? ' The page was reloaded as the device.' : ''}` }
    }
    case 'media': {
      instance.media = mergeBrowserMediaState(instance.media, action.changes)
      await deps.apply()
      const now = describeBrowserMediaState(instance.media)
      return { text: now ? `Session "${name}" now emulates ${now}.` : `Session "${name}" emulates no media features: the page's own apply.` }
    }
    case 'network': {
      const offline = action.state === 'offline'
      const changed = instance.offline !== offline
      instance.offline = offline
      await deps.apply()
      if (changed) instance.steps.note(offline ? 'The session is offline' : 'The session is online again')
      return {
        text: offline
          ? `Session "${name}" is offline: every request fails and navigator.onLine is false. Set it back with network-state online when the check is done.`
          : `Session "${name}" is online.`,
      }
    }
  }
}
