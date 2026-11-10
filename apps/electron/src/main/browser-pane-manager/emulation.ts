/**
 * Phone and tablet devices, media and offline emulation (BRW-10).
 *
 * A device is the page's whole screen: its CSS size, pixel density, a mobile browser (the page's
 * viewport tag applies), touch (`(pointer: coarse)` matches, the mouse sends touches) and the
 * device's Android user agent, in requests and in `navigator`. The panel draws the device's screen
 * centred and, when the panel is smaller, scaled down: the page's CSS keeps the device's size.
 * The page's webContents and session stay the same, so moving to another device keeps cookies,
 * storage and sign-ins. Media features and offline go through the same CDP overrides.
 *
 * Part of BrowserPaneManager. Functions that take `this: BrowserPaneManager` are the bodies of
 * BrowserPaneManager methods; the class delegates to them.
 */

import {
  BROWSER_DEVICE_INFO,
  BROWSER_MEDIA_CSS_NAMES,
  browserDeviceUserAgent,
  describeBrowserDevice,
  describeBrowserMediaState,
  isMobileBrowserDevice,
  mergeBrowserMediaState,
  type BrowserDevice,
  type BrowserEmulationAction,
  type BrowserEmulationResult,
  type BrowserMediaFeature,
} from '@nexgile/shared/protocol'
import { mainLog } from '../logger'
import type { CdpEmulation } from '../browser-cdp'
import { TOOLBAR_HEIGHT } from './constants'
import type { BrowserInstance } from './types'
import type { BrowserPaneManager } from '../browser-pane-manager'

/** Room left around a device's screen in the panel. */
const DEVICE_MARGIN = 12

/** The engine's Chrome version, for the device's user agent ("153.0.8010.12"). */
function chromeVersion(instance: BrowserInstance): string {
  const fromAgent = /Chrome\/([\d.]+)/.exec(instance.defaultUserAgent ?? '')?.[1]
  return fromAgent ?? process.versions.chrome ?? '120.0.0.0'
}

/** Where a device's screen sits in the panel, and how much smaller it is drawn there. */
export function deviceFrame(
  area: { x: number; y: number; width: number; height: number },
  viewport: { width: number; height: number },
): { bounds: { x: number; y: number; width: number; height: number }; scale: number } {
  const room = { width: Math.max(80, area.width - DEVICE_MARGIN * 2), height: Math.max(80, area.height - DEVICE_MARGIN * 2) }
  const scale = Math.min(1, room.width / viewport.width, room.height / viewport.height)
  const width = Math.max(1, Math.floor(viewport.width * scale))
  const height = Math.max(1, Math.floor(viewport.height * scale))
  return {
    bounds: { x: area.x + Math.floor((area.width - width) / 2), y: area.y + Math.min(DEVICE_MARGIN, Math.max(0, Math.floor((area.height - height) / 2))), width, height },
    scale: Math.round(scale * 1000) / 1000,
  }
}

/** The CDP overrides for a browser's device, media and network state. */
function cdpEmulationOf(instance: BrowserInstance): CdpEmulation | null {
  const emulation: CdpEmulation = {}
  const device = instance.device
  if (isMobileBrowserDevice(device)) {
    const info = BROWSER_DEVICE_INFO[device]
    const version = chromeVersion(instance)
    const major = version.split('.')[0] ?? version
    emulation.device = {
      width: info.viewport!.width,
      height: info.viewport!.height,
      deviceScaleFactor: info.deviceScaleFactor,
      mobile: true,
      ...(info.screen ? { screenWidth: info.screen.width, screenHeight: info.screen.height } : {}),
      scale: instance.deviceScale,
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

/** Send the browser's emulation to its page. */
export async function applyEmulation(this: BrowserPaneManager, instance: BrowserInstance): Promise<void> {
  await instance.cdp.setEmulation(cdpEmulationOf(instance))
}

/**
 * Lay out the page of a browser that is a phone or a tablet: the device's screen, centred and fitted
 * to the panel. False when the browser is a desktop (the page then fills the panel as before).
 */
export function layoutDevicePage(this: BrowserPaneManager, instance: BrowserInstance, area: { x: number; y: number; width: number; height: number }): boolean {
  const device = instance.device
  if (!isMobileBrowserDevice(device)) return false
  const frame = deviceFrame(area, BROWSER_DEVICE_INFO[device].viewport!)
  instance.pageView.setBounds(frame.bounds)
  instance.pageView.setAutoResize({ width: false, height: false })
  if (frame.scale !== instance.deviceScale) {
    instance.deviceScale = frame.scale
    void this.applyEmulation(instance).catch((error) => {
      mainLog.warn(`[browser-pane] device scale not applied id=${instance.id}: ${error instanceof Error ? error.message : String(error)}`)
    })
  }
  return true
}

/** Make a browser a device. Its cookies, storage and sign-ins stay; `reload` shows the page as the device. */
export async function setBrowserDevice(this: BrowserPaneManager, instance: BrowserInstance, device: BrowserDevice, options: { reload?: boolean } = {}): Promise<void> {
  const before = instance.device ?? 'desktop'
  instance.device = device
  // The user agent of every request, not only while the debugger is attached
  const agent = isMobileBrowserDevice(device) ? browserDeviceUserAgent(device, chromeVersion(instance)) : instance.defaultUserAgent
  if (agent && !instance.pageView.webContents.isDestroyed()) instance.pageView.webContents.setUserAgent(agent)
  this.layoutAllViews(instance)
  await this.applyEmulation(instance)
  this.emitStateChange(instance)
  mainLog.info(`[browser-pane] device id=${instance.id} ${before} -> ${device}`)
  if (options.reload && before !== device && !instance.onInternalPage && !instance.pageView.webContents.isDestroyed()) {
    await reloadAndWait(instance)
  }
}

/** Reload the page and wait (at most 15 s) until it has loaded. */
async function reloadAndWait(instance: BrowserInstance): Promise<void> {
  const wc = instance.pageView.webContents
  await new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer)
      wc.removeListener('did-stop-loading', done)
      resolve()
    }
    const timer = setTimeout(done, 15_000)
    wc.on('did-stop-loading', done)
    wc.reload()
  })
}

/** The panel's size of a desktop session's page, for the agent's words. */
function panelPageSize(this: BrowserPaneManager, instance: BrowserInstance): { width: number; height: number } {
  const host = this.getViewHost(instance)
  return { width: Math.round(host.width), height: Math.round(Math.max(0, host.height - TOOLBAR_HEIGHT)) }
}

/**
 * The agent's emulation commands on one of the session's browser sessions: `device`,
 * `navigate --device`, `emulate-media` and `network-state`.
 */
export async function browserEmulation(
  this: BrowserPaneManager,
  sessionId: string,
  browserSession: string | undefined,
  action: BrowserEmulationAction,
): Promise<BrowserEmulationResult> {
  const name = browserSession || 'main'
  const instance = this.findBrowserSessionInstance(sessionId, browserSession)
    ?? this.instances.get(this.createForSession(sessionId, { show: false, browserSession }))
  if (!instance) throw new Error('No browser is open for this session.')

  switch (action.op) {
    case 'device': {
      const before = instance.device ?? 'desktop'
      await this.setBrowserDevice(instance, action.device, { reload: action.reload })
      const line = describeBrowserDevice(action.device, panelPageSize.call(this, instance))
      if (before === action.device) return { text: `${line} Nothing changed.` }
      const kept = 'Its cookies, storage and sign-ins are kept.'
      const reloaded = action.reload && !instance.onInternalPage ? ' The page was reloaded as the device.' : ''
      this.noteStep(instance, `The session is now a ${action.device}${BROWSER_DEVICE_INFO[action.device].model ? ` (${BROWSER_DEVICE_INFO[action.device].model})` : ''}`)
      return { text: `${line} ${kept}${reloaded}` }
    }
    case 'media': {
      instance.media = mergeBrowserMediaState(instance.media, action.changes)
      await this.applyEmulation(instance)
      this.emitStateChange(instance)
      const now = describeBrowserMediaState(instance.media)
      return { text: now ? `Session "${name}" now emulates ${now}.` : `Session "${name}" emulates no media features: the page's own apply.` }
    }
    case 'network': {
      const offline = action.state === 'offline'
      const changed = instance.offline !== offline
      instance.offline = offline
      await this.applyEmulation(instance)
      this.emitStateChange(instance)
      if (changed) this.noteStep(instance, offline ? 'The session is offline' : 'The session is online again')
      return {
        text: offline
          ? `Session "${name}" is offline: every request fails and navigator.onLine is false. Set it back with network-state online when the check is done.`
          : `Session "${name}" is online.`,
      }
    }
  }
}
