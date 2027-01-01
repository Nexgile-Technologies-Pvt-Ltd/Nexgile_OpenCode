/**
 * RUN-14 (A7, C33): the live view's channels are the cloud's alone. On the desktop the Browser panel
 * is a real window, so its main process never answers `browser-pane:watch` and the rest, and the
 * routing keeps them local, so no remote server is asked either. The web app's Browser panel (WEB-08)
 * gives them renderer methods (`browserPane.watch` …, which `LiveBrowserView` calls); the desktop
 * host says each is unavailable (`CLOUD_LIVE_VIEW_METHODS`) and shows its panel as a native view
 * (`browserPageView: 'native'`), so nothing on the desktop calls them.
 */

import { describe, expect, it, mock } from 'bun:test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import type { RpcServer } from '@nexgile/server-core/transport'
import { LOCAL_ONLY_CHANNELS, RPC_CHANNELS } from '@nexgile/shared/protocol'
import { CHANNEL_MAP } from '@nexgile/app-ui/transport/channel-map'
import { CLOUD_LIVE_VIEW_METHODS, DESKTOP_CAPABILITIES } from '@nexgile/app-ui/renderer/host/desktop/capabilities.ts'
import type { HandlerDeps } from '../handler-deps'
import { electronStub } from '../../__tests__/support/electron-stub'

mock.module('electron', () => ({
  ...electronStub,
  ipcMain: { handle: () => {}, on: () => {} },
}))

const LIVE_VIEW = {
  WATCH: RPC_CHANNELS.browserPane.WATCH,
  UNWATCH: RPC_CHANNELS.browserPane.UNWATCH,
  FRAME_ACK: RPC_CHANNELS.browserPane.FRAME_ACK,
  INPUT: RPC_CHANNELS.browserPane.INPUT,
  SET_VIEW_SIZE: RPC_CHANNELS.browserPane.SET_VIEW_SIZE,
  FRAME: RPC_CHANNELS.browserPane.FRAME,
} as const
/** MCH-7: a cloud workspace's screen, which the web app's Screen panel draws the same way */
const SCREEN = RPC_CHANNELS.screen
/** MCH-8: its phones, in the Phone panel */
const PHONE = RPC_CHANNELS.phone
/** MCH-5: its Docker and system packages, in the Environment of a project's settings */
const CONTAINERS = RPC_CHANNELS.containers
const LIVE_VIEW_CHANNELS: string[] = [...Object.values(LIVE_VIEW), ...Object.values(SCREEN), ...Object.values(PHONE), ...Object.values(CONTAINERS)]

function sourceFiles(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === '__tests__' || name === 'dist') continue
    const path = join(dir, name)
    if (statSync(path).isDirectory()) out.push(...sourceFiles(path))
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(path)
  }
  return out
}

describe('the desktop and the live view channels (RUN-14)', () => {
  it('names six channels, the screen\'s thirteen, the phones\' eleven and the containers\' seven, all local-only', () => {
    expect(new Set(LIVE_VIEW_CHANNELS).size).toBe(37)
    for (const channel of LIVE_VIEW_CHANNELS) expect(LOCAL_ONLY_CHANNELS.has(channel)).toBe(true)
  })

  it('the renderer\'s methods for them (WEB-08) are unavailable on the desktop, whose panel is a native view', () => {
    const mapped = Object.entries(CHANNEL_MAP as Record<string, { channel: string }>)
      .filter(([, entry]) => LIVE_VIEW_CHANNELS.includes(entry.channel))
      .map(([method]) => method)
      .sort()
    expect(mapped).toEqual(['browserPane.frameAck', 'browserPane.input', 'browserPane.onFrame', 'browserPane.setViewSize', 'browserPane.unwatch', 'browserPane.watch', 'containers.addPackages', 'containers.onStateChanged', 'containers.removePackages', 'containers.reset', 'containers.resetPackages', 'containers.setOn', 'containers.state', 'phone.do', 'phone.frameAck', 'phone.input', 'phone.onFrame', 'phone.onStateChanged', 'phone.start', 'phone.state', 'phone.stop', 'phone.takeover', 'phone.unwatch', 'phone.watch', 'screen.copy', 'screen.frameAck', 'screen.input', 'screen.onFrame', 'screen.onStateChanged', 'screen.onThreadStateChanged', 'screen.setSize', 'screen.start', 'screen.state', 'screen.stop', 'screen.takeover', 'screen.unwatch', 'screen.watch'])
    expect([...CLOUD_LIVE_VIEW_METHODS].sort() as string[]).toEqual(mapped)
    for (const method of mapped) expect(DESKTOP_CAPABILITIES.isMethodAvailable(method as never)).toBe(false)
    expect(DESKTOP_CAPABILITIES.browserPageView).toBe('native')
  })

  it('the Browser panel\'s handlers on the desktop register none of them', async () => {
    const { registerBrowserHandlers, HANDLED_CHANNELS } = await import('../browser')
    const handled = new Set<string>()
    const server = {
      handle(channel: string) { handled.add(channel) },
      push() {},
      async invokeClient() {},
      hasClientCapability() { return false },
      findClientsWithCapability() { return [] },
    } as unknown as RpcServer
    const deps = {
      platform: { logger: console },
      windowManager: { getWindowByWebContentsId: () => null },
      browserPaneManager: { onStateChange() {}, onRemoved() {}, onInteracted() {} },
    } as unknown as HandlerDeps
    registerBrowserHandlers(server, deps)
    expect(handled.size).toBeGreaterThan(0)
    expect([...handled].filter(channel => LIVE_VIEW_CHANNELS.includes(channel))).toEqual([])
    expect((HANDLED_CHANNELS as readonly string[]).filter(channel => LIVE_VIEW_CHANNELS.includes(channel))).toEqual([])
  })

  it('no desktop source names them', () => {
    const root = join(import.meta.dir, '..', '..', '..', '..')
    const constants = Object.keys(LIVE_VIEW).map(name => new RegExp(`browserPane\\.${name}\\b`)).concat(/RPC_CHANNELS\.(?:screen|phone|containers)\b/)
    const found: string[] = []
    for (const file of sourceFiles(join(root, 'src'))) {
      const text = readFileSync(file, 'utf8')
      if (LIVE_VIEW_CHANNELS.some(channel => text.includes(`'${channel}'`)) || constants.some(pattern => pattern.test(text)) || text.includes('registerBrowserLiveViewHandlers')) {
        found.push(relative(root, file))
      }
    }
    expect(found).toEqual([])
  })
})
