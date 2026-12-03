/**
 * Hidden methods fail closed (WEB-02 step 8), and come back with their channel
 * (`../hidden-methods.ts`, `../availability.ts`):
 *
 * - every hidden entry of `METHOD_DISPOSITIONS`, called as the page's console would, rejects
 *   within 100 ms with `HostFeatureUnavailableError` (`code: 'host_unavailable'`, its name) and
 *   logs one `[web-host]` line however often it is called; listeners give a no-op unsubscribe;
 * - a `runner-channel` method is offered once RUN-10's table marks its channel runner and available
 *   and the runner registered it, and is then sent to the runner unchanged.
 */
import { describe, expect, test } from 'bun:test'
import en from '@nexgile/shared/i18n/locales/en.json' with { type: 'json' }
import { setupI18n } from '@nexgile/shared/i18n'
import type { CloudChannelEntry } from '@nexgile/shared/protocol/cloud-availability'
import { CLOUD_CHANNELS } from '@nexgile/shared/protocol/cloud-availability'
import { createAvailability } from '../availability'
import { hiddenMethod, HOST_UNAVAILABLE, HostFeatureUnavailableError, isHostFeatureUnavailable, SYNC_HIDDEN_METHODS, WEB_HOST_LOG_PREFIX } from '../hidden-methods'
import { isListenerMethod, METHOD_DISPOSITIONS, type Disposition } from '../method-dispositions'
import { setupHost } from './fakes'

setupI18n()

const hiddenEntries = (Object.entries(METHOD_DISPOSITIONS) as Array<[string, Disposition]>).filter(([, d]) => d.kind === 'hidden')

function lookup(api: Record<string, unknown>, method: string): (...args: unknown[]) => unknown {
  const dot = method.indexOf('.')
  const fn = dot === -1 ? api[method] : (api[method.slice(0, dot)] as Record<string, unknown>)[method.slice(dot + 1)]
  if (typeof fn !== 'function') throw new Error(`${method} is not a function on the web host`)
  return fn as (...args: unknown[]) => unknown
}

describe('every hidden method on a cloud runner', () => {
  test('there are hidden methods of every reason', () => {
    const reasons = new Set(hiddenEntries.map(([, d]) => (d as Extract<Disposition, { kind: 'hidden' }>).reason))
    // `runner-channel` methods exist while RUN-10's table still plans a runner channel (WEB-16 made the last ones
    // available); the reason itself is checked with a channel of its own below
    const plannedRunner = Object.values(CLOUD_CHANNELS).some(e => e.host === 'runner' && e.status === 'planned')
    expect([...reasons].sort()).toEqual(['desktop-only', 'later-issue', 'replaced-by-cloud', ...(plannedRunner ? ['runner-channel' as const] : [])])
  })

  test('rejects within 100 ms with host_unavailable and its name, asks the runner nothing, and logs one line', async () => {
    // The runner registered every channel (a cloud runner does, behind its guard)
    const { api, client, logged } = setupHost({ kind: 'cloud-runner' })
    const problems: string[] = []
    for (const [method] of hiddenEntries) {
      const fn = lookup(api as unknown as Record<string, unknown>, method)
      if (isListenerMethod(method)) {
        const off = fn(() => {})
        if (typeof off !== 'function') problems.push(`${method}: a listener must return an unsubscribe`)
        else (off as () => void)()
        continue
      }
      if (SYNC_HIDDEN_METHODS.has(method)) {
        if (fn('x') !== undefined || fn('x') !== undefined) problems.push(`${method}: the synchronous method returns nothing`)
        continue
      }
      for (let i = 0; i < 3; i++) {
        const started = performance.now()
        const result = fn('a', 'b', 'c')
        if (!(result instanceof Promise)) {
          problems.push(`${method}: returned ${typeof result}, not a promise`)
          break
        }
        const outcome = await Promise.race([
          result.then(() => 'resolved', (error: unknown) => error),
          new Promise(resolve => setTimeout(() => resolve('timeout'), 100)),
        ])
        const took = performance.now() - started
        if (!(outcome instanceof HostFeatureUnavailableError)) problems.push(`${method}: ${String(outcome)}`)
        else if (outcome.code !== HOST_UNAVAILABLE || outcome.method !== method) problems.push(`${method}: wrong error ${outcome.code} ${outcome.method}`)
        if (took >= 100) problems.push(`${method}: took ${took.toFixed(1)} ms`)
      }
    }
    expect(problems).toEqual([])
    expect(client.invoked).toEqual([])
    // No listener for a hidden method: only the host's own (the workspace again after a stale reconnect)
    expect([...client.pushListeners.keys()]).toEqual(['__transport:reconnected'])
    const nonListeners = hiddenEntries.filter(([method]) => !isListenerMethod(method)).map(([method]) => method)
    const lines = logged.map(([message]) => message)
    expect(lines).toHaveLength(nonListeners.length)
    for (const method of nonListeners) expect(lines.filter(line => line.startsWith(`${WEB_HOST_LOG_PREFIX} ${method} is not available in the browser (`))).toHaveLength(1)
    // The error goes with the line (the console shows its stack)
    expect(logged.every(([, detail]) => isHostFeatureUnavailable(detail))).toBe(true)
  })

  test('the error is the translated message, and isHostFeatureUnavailable knows a plain copy of it', () => {
    const error = new HostFeatureUnavailableError('checkForUpdates')
    expect(error.name).toBe('HostFeatureUnavailableError')
    expect(error.message).toBe(en['web.host.unavailable'])
    expect(new HostFeatureUnavailableError('updateKeybinding').message).toBe(en['web.host.shortcutsReadOnly'])
    expect(isHostFeatureUnavailable({ code: 'host_unavailable', message: 'x' })).toBe(true)
    expect(isHostFeatureUnavailable(new Error('No handler'))).toBe(false)
    expect(isHostFeatureUnavailable(null)).toBe(false)
  })
})

describe('a hidden method that comes back', () => {
  const runnerAvailable: CloudChannelEntry = { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'test' }

  test('runner-channel: offered once the table marks the channel available and the runner registered it', () => {
    // As browserSettings.get was until RUN-18 served it (now `runner`): a table where its channel is still planned
    const disposition: Disposition = { kind: 'hidden', reason: 'runner-channel', until: 'RUN-18', showWhenChannel: 'browser-settings:get' }
    const runnerPlanned: CloudChannelEntry = { host: 'runner', status: 'planned', issue: 'RUN-18', minRole: 'viewer', kind: 'invoke', note: 'test' }
    const registered = new Set<string>()
    const runner = { isChannelAvailable: (channel: string) => registered.has(channel) }

    const today = createAvailability(runner, 'cloud-runner', { ...CLOUD_CHANNELS, 'browser-settings:get': runnerPlanned })
    registered.add('browser-settings:get')
    expect(today.isHiddenShown('browserSettings.get', disposition)).toBe(false)

    const later = createAvailability(runner, 'cloud-runner', { ...CLOUD_CHANNELS, 'browser-settings:get': runnerAvailable })
    expect(later.isHiddenShown('browserSettings.get', disposition)).toBe(true)
    registered.delete('browser-settings:get')
    expect(later.isHiddenShown('browserSettings.get', disposition)).toBe(false)
  })

  test('RUN-18: Settings > Browser goes to the runner, as its channels are offered and registered', () => {
    expect(METHOD_DISPOSITIONS['browserSettings.get']).toEqual({ kind: 'runner' })
    expect(METHOD_DISPOSITIONS['browserSettings.openProjectFile']).toEqual({ kind: 'runner' })
    const registered = new Set<string>(['browser-settings:get'])
    const availability = createAvailability({ isChannelAvailable: (channel: string) => registered.has(channel) }, 'cloud-runner')
    expect(availability.isMethodAvailable('browserSettings.get')).toBe(true)
    expect(availability.isChannelAvailable('browser-settings:get')).toBe(true)
    // Not registered (an older runner): not offered
    expect(availability.isMethodAvailable('browserSettings.setSecret')).toBe(false)
  })

  test('the method then goes to the runner as the channel map builds it', async () => {
    let forwarded: unknown[] = []
    const logged: string[] = []
    let shown = false
    const fn = hiddenMethod({
      method: 'browserSettings.get',
      disposition: { kind: 'hidden', reason: 'runner-channel', until: 'RUN-18', showWhenChannel: 'browser-settings:get' },
      listener: false,
      forward: (...args: unknown[]) => {
        forwarded = args
        return Promise.resolve(['tab'])
      },
      isShown: () => shown,
      log: message => logged.push(message),
      logged: new Set(),
    })
    await expect(fn('w1') as Promise<unknown>).rejects.toBeInstanceOf(HostFeatureUnavailableError)
    shown = true
    await expect(fn('w1') as Promise<unknown>).resolves.toEqual(['tab'])
    expect(forwarded).toEqual(['w1'])
    expect(logged).toHaveLength(1)
  })

  test('a listener subscribes to the runner once shown', () => {
    const subscribed: string[] = []
    const fn = hiddenMethod({
      method: 'terminal.onData',
      disposition: { kind: 'hidden', reason: 'runner-channel', until: 'RUN-07', showWhenChannel: 'terminal:data' },
      listener: true,
      forward: () => {
        subscribed.push('terminal:data')
        return () => {}
      },
      isShown: () => true,
      log: () => {},
      logged: new Set(),
    })
    expect(typeof fn(() => {})).toBe('function')
    expect(subscribed).toEqual(['terminal:data'])
  })

  test('the development runner: a devRunner method follows what the server registered', () => {
    const registered = new Set(['workspaces:create'])
    const availability = createAvailability({ isChannelAvailable: channel => registered.has(channel) }, 'dev-runner')
    expect(availability.isMethodAvailable('createWorkspace')).toBe(true)
    expect(availability.isMethodAvailable('checkWorkspaceSlug')).toBe(false)
    // Desktop-only methods stay hidden there, whatever it registered
    registered.add('auth:logout')
    expect(availability.isMethodAvailable('logout')).toBe(false)
  })
})

describe('availability of channels no method calls', () => {
  test('a table entry not offered on the runner is off even when registered; no entry asks the runner', () => {
    const availability = createAvailability({ isChannelAvailable: () => true }, 'cloud-runner', {
      'test:offered': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'push', note: 'x' },
      'test:desktop': { host: 'none', status: 'available', kind: 'push', note: 'x' },
      'test:tab': { host: 'web', status: 'available', kind: 'push', note: 'x' },
    })
    expect(availability.isChannelAvailable('test:offered')).toBe(true)
    expect(availability.isChannelAvailable('test:desktop')).toBe(false)
    expect(availability.isChannelAvailable('test:tab')).toBe(true)
    expect(availability.isChannelAvailable('test:unknown')).toBe(true)
    const none = createAvailability({ isChannelAvailable: () => false }, 'cloud-runner')
    expect(none.isChannelAvailable('test:unknown')).toBe(false)
    // A browser method's channel is offered without the runner
    expect(none.isChannelAvailable('notification:show')).toBe(true)
    expect(none.isMethodAvailable('showNotification')).toBe(true)
    expect(none.isMethodAvailable('notAMethod')).toBe(false)
  })
})
