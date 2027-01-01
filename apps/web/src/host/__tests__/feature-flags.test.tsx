/**
 * WEB-08: OPS-16's switches reach the shared app. The terminal and the Browser panel read `cloud.terminal` and
 * `cloud.browser_tool` with `useFeatureOn`, from the tab's flags for the workspace's organisation (`flags.org`, read
 * again every 60 s while the workspace shows), so a flag turned off or on again shows without a reload. A flag not read
 * yet, or one the answer lacks, counts as on; the desktop (no host flags) has both always on.
 *
 * `featureOnNow` reads them again at once (the Browser panel, when the runner ended its pages before the next read).
 *
 * Rendered on the server (no effects run), as host-consumers.test.tsx does; the panels themselves are in the e2e test
 * (apps/web/e2e/browser-panel.e2e.ts, "kill switches").
 */
import { afterEach, describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { featureOnNow, installAppHost, resetAppHostForTests, useFeatureOn } from '@/host'
import type { HostCapabilities, HostFeatureKey } from '@/host/types'
import type { ElectronAPI } from '@nexgile/app-ui/shared/types'
import type { PlatformClient } from '@nexgile/platform-client'
import { FLAGS_REFRESH_MS, FlagsStore } from '../../shell/flags'
import { hostFeatureFlags } from '../feature-flags'
import { sharedAppHost } from '../shared-app-host'

const ORG = '01a2f0c0-0000-7000-8000-000000000001'
const web = { api: {} as unknown as ElectronAPI, capabilities: { kind: 'web' } as unknown as HostCapabilities }

function Probe({ flag }: { flag: HostFeatureKey }) {
  return createElement('span', null, useFeatureOn(flag) ? 'on' : 'off')
}
const read = (flag: HostFeatureKey) => renderToStaticMarkup(createElement(Probe, { flag })).replace(/<\/?span>/g, '')

function setup() {
  let flags: Record<string, boolean> = {}
  const asked: unknown[] = []
  const timers: Array<{ fn: () => void; ms: number }> = []
  const client = {
    call: async (route: string, input: unknown) => {
      asked.push([route, input])
      return { flags }
    },
  } as unknown as Pick<PlatformClient, 'call'>
  const store = new FlagsStore({ client, setInterval: (fn, ms) => timers.push({ fn, ms }), clearInterval: () => {} })
  return { store, asked, timers, answer: (next: Record<string, boolean>) => { flags = next } }
}

afterEach(() => resetAppHostForTests())

describe('OPS-16\'s switches in the shared app', () => {
  test('the desktop and a host without flags: the terminal and the browser are always on', () => {
    expect([read('cloud.terminal'), read('cloud.browser_tool')]).toEqual(['on', 'on'])
    installAppHost(sharedAppHost(web, { workspaceAccess: 'editor' }))
    expect([read('cloud.terminal'), read('cloud.browser_tool')]).toEqual(['on', 'on'])
  })

  test('the workspace\'s organisation\'s answer: off when it says so, on again after the next read, never before an answer', async () => {
    const t = setup()
    const featureFlags = hostFeatureFlags(ORG, t.store)
    const host = sharedAppHost(web, { workspaceAccess: 'editor', featureFlags })
    expect(host.featureFlags).toBe(featureFlags)
    installAppHost(host)
    // No answer yet: on
    expect(read('cloud.terminal')).toBe('on')

    t.answer({ 'cloud.terminal': false, 'cloud.browser_tool': true })
    await t.store.load(ORG)
    expect(t.asked).toEqual([['flags.org', { params: { orgId: ORG } }]])
    expect([read('cloud.terminal'), read('cloud.browser_tool')]).toEqual(['off', 'on'])

    t.answer({ 'cloud.terminal': true, 'cloud.browser_tool': false })
    await t.store.load(ORG)
    expect([read('cloud.terminal'), read('cloud.browser_tool')]).toEqual(['on', 'off'])

    // A key the answer lacks counts as on
    t.answer({})
    await t.store.load(ORG)
    expect([read('cloud.terminal'), read('cloud.browser_tool')]).toEqual(['on', 'on'])
  })

  test('the hints for a first message (EVR-6) wait for the platform to say that they are on; the desktop asks its own setting', async () => {
    expect(read('cloud.prompt_hints')).toBe('on')
    installAppHost(sharedAppHost(web, { workspaceAccess: 'editor' }))
    // A page of the web app that reads no switches
    expect(read('cloud.prompt_hints')).toBe('off')
    resetAppHostForTests()

    const t = setup()
    installAppHost(sharedAppHost(web, { workspaceAccess: 'editor', featureFlags: hostFeatureFlags(ORG, t.store) }))
    expect(read('cloud.prompt_hints')).toBe('off')
    await t.store.load(ORG)
    expect(read('cloud.prompt_hints')).toBe('off')
    t.answer({ 'cloud.prompt_hints': true })
    expect(await featureOnNow('cloud.prompt_hints')).toBe(true)
    expect(read('cloud.prompt_hints')).toBe('on')
    t.answer({ 'cloud.prompt_hints': false })
    await t.store.load(ORG)
    expect(read('cloud.prompt_hints')).toBe('off')
  })

  test('read again now: the answer of a fresh read, which the screens then show; on for the desktop', async () => {
    expect(await featureOnNow('cloud.browser_tool')).toBe(true)
    const t = setup()
    installAppHost(sharedAppHost(web, { workspaceAccess: 'editor', featureFlags: hostFeatureFlags(ORG, t.store) }))
    t.answer({ 'cloud.browser_tool': false })
    expect(await featureOnNow('cloud.browser_tool')).toBe(false)
    expect(t.asked).toHaveLength(1)
    expect(read('cloud.browser_tool')).toBe('off')
    t.answer({ 'cloud.browser_tool': true })
    expect(await featureOnNow('cloud.browser_tool')).toBe(true)
    expect(t.asked).toHaveLength(2)
    expect(read('cloud.browser_tool')).toBe('on')
  })

  test('a screen that shows keeps its organisation read every 60 s', async () => {
    const t = setup()
    const stop = t.store.watch(ORG)
    await Promise.resolve()
    expect(t.timers.map(timer => timer.ms)).toEqual([FLAGS_REFRESH_MS])
    expect(FLAGS_REFRESH_MS).toBe(60_000)
    t.answer({ 'cloud.terminal': false })
    t.timers[0]!.fn()
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(t.store.isOn(ORG, 'cloud.terminal')).toBe(false)
    stop()
  })
})
