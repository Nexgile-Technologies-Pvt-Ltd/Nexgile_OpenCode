/** EVR-1: this browser as a device (`store.ts`): allowing, what a start puts right, ending, trying, and the settings, on a made-up browser and platform. */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError, type PushDevice, type PushState } from '@nexgile/platform-client'
import { giveUp, PushStore, type Kept, type PushBrowser } from '../store'
import { keyBytes, type SubscriptionLike } from '../subscription'

const ME = 'me'
const KEY_1 = `B${'A'.repeat(85)}Q`
const KEY_2 = `B${'B'.repeat(85)}Q`
const NOW = '2027-01-05T10:00:00.000Z'
const settings = { quiet: false, quietFrom: 1140, quietTo: 450, quietWeekend: false, timeZone: 'Europe/Berlin', shows: 'waits' as const }
const device = (over: Partial<PushDevice> = {}): PushDevice => ({ id: 'd1', kind: 'computer', system: 'linux', browser: 'chrome', isThis: true, allowedAt: NOW, lastSentAt: null, lastArrivedAt: null, pausedUntil: null, ended: null, ...over })
const refuse = (code: 'conflict' | 'validation_failed' | 'not_found' | 'internal') => new PlatformApiError({ status: 400, code, message: code })

interface Set {
  permission?: NotificationPermission | 'unsupported'
  asks?: NotificationPermission
  kept?: Kept | null
  hasWorker?: boolean
  hasPush?: boolean
  installed?: boolean
  subscribedWith?: string | null
  subscribe?: () => void
  system?: 'linux' | 'ios'
  pausedUntil?: number | null
}

function world(set: Set = {}) {
  const calls: string[] = []
  const sent: Array<{ route: string; body?: unknown; deviceId?: string }> = []
  const failed: string[] = []
  const platform = {
    state: { isOn: true, publicKey: KEY_1, devices: [], settings, orgs: [{ orgId: 'o1', shows: 'line' }] } as PushState,
    fail: {} as Record<string, Error[]>,
    onAdd: undefined as undefined | (() => void),
    onTry: undefined as undefined | (() => void),
  }
  const client = {
    call: async (route: string, args: { body?: { publicKey?: string }; params?: { deviceId: string } }) => {
      sent.push({ route, ...(args.body ? { body: args.body } : {}), ...(args.params ? { deviceId: args.params.deviceId } : {}) })
      const wrong = platform.fail[route]?.shift()
      if (wrong) throw wrong
      if (route === 'me.push.get') return structuredClone(platform.state)
      if (route === 'me.push.devices.add') {
        if (args.body!.publicKey !== platform.state.publicKey) throw refuse('conflict')
        platform.state.devices = [device({ pausedUntil: (args.body as { pausedUntil?: string | null }).pausedUntil ?? null }), ...platform.state.devices.filter((d) => !d.isThis)]
        platform.onAdd?.()
        return { device: device() }
      }
      if (route === 'me.push.devices.end') {
        platform.state.devices = platform.state.devices.filter((d) => d.id !== args.params!.deviceId)
        return { ended: true }
      }
      if (route === 'me.push.devices.try') {
        platform.onTry?.()
        return { result: 'sent', at: NOW }
      }
      if (route === 'me.notificationPreferences.get') return { items: [{ orgId: null, type: 'thread.failed', channel: 'push', enabled: false }] }
      return {}
    },
  }
  let subscription: SubscriptionLike | null = null
  let made = 0
  const subscribed = (key: string): SubscriptionLike => {
    const endpoint = `https://push.example.test/${++made}`
    return {
      endpoint,
      options: { applicationServerKey: keyBytes(key).buffer },
      toJSON: () => ({ endpoint, keys: { p256dh: KEY_1, auth: 'a'.repeat(22) } }),
      unsubscribe: async () => {
        calls.push('unsubscribe')
        subscription = null
        return true
      },
    }
  }
  if (set.subscribedWith) subscription = subscribed(set.subscribedWith)
  const closed: string[] = []
  const registration = {
    pushManager: {
      getSubscription: async () => subscription,
      subscribe: async ({ applicationServerKey }: { applicationServerKey: Uint8Array<ArrayBuffer> }) => {
        calls.push('subscribe')
        set.subscribe?.()
        subscription = subscribed([KEY_1, KEY_2].find((k) => keyBytes(k).every((b, i) => b === applicationServerKey[i]))!)
        return subscription
      },
    },
    unregister: async () => {
      calls.push('unregister')
      hasWorker = false
      return true
    },
    getNotifications: async () => [{ data: null, close: () => closed.push('note') }],
  }
  let hasWorker = set.hasWorker ?? set.subscribedWith != null
  let permission = set.permission ?? 'granted'
  let kept = set.kept ?? null
  const browser: PushBrowser = {
    workers: {
      current: async () => (hasWorker ? registration : undefined),
      register: async () => {
        calls.push('register')
        hasWorker = true
        return registration
      },
    },
    hasPush: set.hasPush ?? true,
    device: { kind: 'computer', system: set.system ?? 'linux', browser: 'chrome' },
    isInstalled: () => set.installed ?? false,
    permission: () => permission,
    askPermission: async () => {
      calls.push('ask')
      permission = set.asks ?? 'granted'
      return permission as NotificationPermission
    },
    timeZone: () => 'Europe/Berlin',
    readKept: () => kept,
    writeKept: (k) => void (kept = k),
    markOf: async (endpoint) => `mark of ${endpoint}`,
    pausedUntil: () => set.pausedUntil ?? null,
    sleep: async () => undefined,
  }
  const store = new PushStore({ client: client as never, browser, failed: (kind) => failed.push(kind) })
  return { store, platform, calls, sent, failed, set, closed, kept: () => kept, subscription: () => subscription, routes: () => sent.map((s) => s.route.replace('me.push.', '')) }
}

describe('a start', () => {
  test('without a reason nothing is asked of the platform, and no worker is made', async () => {
    const w = world({ permission: 'default' })
    await w.store.start(ME)
    expect(w.sent).toEqual([])
    expect(w.calls).toEqual([])
    expect(w.store.snapshot().status).toBe('idle')
  })

  test('the switch is off: the worker goes away', async () => {
    const w = world({ subscribedWith: KEY_1, kept: { user: ME, mark: 'x' } })
    w.platform.state = { isOn: false, publicKey: null, devices: [], settings: null, orgs: [] }
    await w.store.start(ME)
    expect(w.calls).toEqual(['unregister'])
  })

  test('everything is as the platform knows it: it is only read', async () => {
    const w = world({ subscribedWith: KEY_1, kept: { user: ME, mark: 'mark of https://push.example.test/1' } })
    w.platform.state.devices = [device()]
    await w.store.start(ME)
    expect(w.routes()).toEqual(['get', 'me.notificationPreferences.get'])
    expect(w.calls).toEqual([])
    expect(w.store.snapshot().here).toBe('on')
    expect(w.store.rowsNow()).toHaveLength(1)
  })

  test.each<[string, Set, Partial<PushDevice> | null, string[]]>([
    ['a new session, whose device it is not yet', { subscribedWith: KEY_1, kept: { user: ME, mark: 'mark of https://push.example.test/1' } }, null, ['register']],
    ['the same person signs in again after a sign-out', { hasWorker: true, kept: { user: ME, mark: 'x' } }, null, ['register', 'subscribe']],
    ['the browser gave it another address', { subscribedWith: KEY_1, kept: { user: ME, mark: 'mark of another' } }, {}, ['register']],
    ['the platform has another key', { subscribedWith: KEY_2, kept: { user: ME, mark: 'mark of https://push.example.test/1' } }, {}, ['register', 'unsubscribe', 'subscribe']],
    ['paused meanwhile', { subscribedWith: KEY_1, kept: { user: ME, mark: 'mark of https://push.example.test/1' }, pausedUntil: Date.parse('2099-01-01T00:00:00Z') }, {}, ['register']],
  ])('%s: the device is put right, without a question', async (_what, set, known, calls) => {
    const w = world(set)
    w.platform.state.devices = known ? [device(known)] : []
    await w.store.start(ME)
    expect(w.calls).toEqual(calls)
    expect(w.routes()).toEqual(['get', 'devices.add', 'get', 'me.notificationPreferences.get'])
    expect(w.store.snapshot().here).toBe('on')
    expect(w.kept()).toEqual({ user: ME, mark: `mark of ${w.subscription()!.endpoint}` })
  })

  test('back after a sign-out, the platform is told which device it was; a first time, or the same address, says nothing of it', async () => {
    const added = (w: ReturnType<typeof world>) => w.sent.find((s) => s.route === 'me.push.devices.add')?.body as { before?: string } | undefined
    const back = world({ hasWorker: true, kept: { user: ME, mark: 'x' } })
    await back.store.start(ME)
    expect(added(back)).toMatchObject({ before: 'x' })
    const same = world({ subscribedWith: KEY_1, kept: { user: ME, mark: 'mark of https://push.example.test/1' } })
    await same.store.start(ME)
    expect(added(same)).not.toHaveProperty('before')
    const first = world({ kept: { user: 'somebody-else', mark: 'theirs' } })
    first.store.signedInAs(ME)
    await first.store.load()
    await first.store.allow()
    expect(added(first)).toBeDefined()
    expect(added(first)).not.toHaveProperty('before')
  })

  test('a pause that the platform knows, or one that is over, is not told again', async () => {
    const until = '2099-01-01T00:00:00.000Z'
    const kept = { user: ME, mark: 'mark of https://push.example.test/1' }
    const paused = world({ subscribedWith: KEY_1, kept, pausedUntil: Date.parse(until) })
    paused.platform.state.devices = [device({ pausedUntil: until })]
    await paused.store.start(ME)
    const over = world({ subscribedWith: KEY_1, kept })
    over.platform.state.devices = [device({ pausedUntil: '2020-01-01T00:00:00.000Z' })]
    await over.store.start(ME)
    expect([paused.routes(), over.routes()].flat()).not.toContain('devices.add')
  })

  test('somebody else signed in here: what was left is given up, and nothing is allowed for them', async () => {
    const w = world({ subscribedWith: KEY_1, kept: { user: 'before', mark: 'x' } })
    await w.store.start(ME)
    expect(w.calls).toEqual(['unsubscribe'])
    expect(w.routes()).not.toContain('devices.add')
    expect(w.store.snapshot().here).toBe('off')
  })

  test('the permission was taken away in the browser: nothing is subscribed', async () => {
    const w = world({ permission: 'denied', hasWorker: true, kept: { user: ME, mark: 'x' } })
    await w.store.start(ME)
    expect(w.calls).toEqual([])
    expect(w.store.snapshot().here).toBe('blocked')
  })

  test('the installed app gets the worker for the page without a connection', async () => {
    const w = world({ permission: 'default', installed: true })
    await w.store.start(ME)
    expect(w.calls).toEqual(['register'])
  })

  test('the platform does not answer: nothing breaks', async () => {
    const w = world({ subscribedWith: KEY_1, kept: { user: ME, mark: 'x' } })
    w.platform.fail['me.push.get'] = [refuse('internal')]
    await w.store.start(ME)
    expect(w.calls).toEqual([])
    expect(w.store.snapshot().status).toBe('error')
  })

  test('signed out while the answer was on its way: nothing more happens', async () => {
    const w = world({ subscribedWith: KEY_1, kept: { user: ME, mark: 'other' } })
    const going = w.store.start(ME)
    w.store.stop()
    await going
    expect(w.calls).toEqual([])
    expect(w.store.snapshot()).toMatchObject({ status: 'idle', state: null })
  })
})

describe('allowing', () => {
  const ready = async (set: Set = {}) => {
    const w = world({ permission: 'default', ...set })
    await w.store.start(ME)
    await w.store.load()
    w.sent.length = 0
    return w
  }

  test('the browser is asked, and the device is there', async () => {
    const w = await ready()
    expect(w.store.snapshot().here).toBe('off')
    await w.store.allow()
    expect(w.calls).toEqual(['ask', 'register', 'subscribe'])
    expect(w.sent[0]).toEqual({ route: 'me.push.devices.add', body: { publicKey: KEY_1, subscription: { endpoint: 'https://push.example.test/1', keys: { p256dh: KEY_1, auth: 'a'.repeat(22) } }, kind: 'computer', system: 'linux', browser: 'chrome', timeZone: 'Europe/Berlin', pausedUntil: null } })
    expect(w.store.snapshot()).toMatchObject({ here: 'on', allowing: false, problem: null })
    expect(w.store.thisDevice()?.id).toBe('d1')
  })

  test('the person closes the question: it says so, and the button is there again', async () => {
    const w = await ready({ asks: 'default' })
    await w.store.allow()
    expect(w.store.snapshot()).toMatchObject({ here: 'off', problem: 'closed', allowing: false })
    expect(w.calls).toEqual(['ask'])
  })

  test('the person says no: how to allow it again', async () => {
    const w = await ready({ asks: 'denied' })
    await w.store.allow()
    expect(w.store.snapshot()).toMatchObject({ here: 'blocked', problem: null })
  })

  test('the browser has no push service', async () => {
    const w = await ready({ subscribe: () => { throw new DOMException('Registration failed - push service error', 'AbortError') } })
    await w.store.allow()
    expect(w.store.snapshot()).toMatchObject({ here: 'off', problem: 'no_service' })
    expect(w.kept()).toBeNull()
  })

  test('a push service that the platform does not know', async () => {
    const w = await ready()
    w.platform.fail['me.push.devices.add'] = [refuse('validation_failed')]
    await w.store.allow()
    expect(w.store.snapshot()).toMatchObject({ here: 'off', problem: 'unknown_service' })
  })

  test('the platform fails', async () => {
    const w = await ready()
    w.platform.fail['me.push.devices.add'] = [refuse('internal')]
    await w.store.allow()
    expect(w.store.snapshot()).toMatchObject({ here: 'off', problem: 'failed' })
  })

  test('the key changed since the page was opened: it subscribes again with the new one', async () => {
    const w = await ready()
    w.platform.state.publicKey = KEY_2
    await w.store.allow()
    expect(w.calls).toEqual(['ask', 'register', 'subscribe', 'unsubscribe', 'subscribe'])
    expect(w.store.snapshot()).toMatchObject({ here: 'on', problem: null })
  })

  test('two presses are one', async () => {
    const w = await ready()
    await Promise.all([w.store.allow(), w.store.allow()])
    expect(w.calls.filter((c) => c === 'ask')).toHaveLength(1)
  })

  test.each<[string, Set, string]>([
    ['a browser without messages', { hasPush: false }, 'unsupported'],
    ['Safari on an iPhone, not installed', { hasPush: false, system: 'ios' }, 'install_first'],
    ['the same, on the Home Screen of an old iPhone', { hasPush: false, system: 'ios', installed: true }, 'unsupported'],
    ['a browser that knows no notifications', { permission: 'unsupported' }, 'unsupported'],
  ])('%s', async (_what, set, here) => {
    const w = world({ permission: 'default', ...set })
    await w.store.load()
    expect(w.store.snapshot().here).toBe(here as never)
  })
})

describe('the devices', () => {
  const on = async () => {
    const w = world({ subscribedWith: KEY_1, kept: { user: ME, mark: 'mark of https://push.example.test/1' } })
    w.platform.state.devices = [device(), device({ id: 'd2', isThis: false, kind: 'phone' })]
    await w.store.start(ME)
    w.sent.length = 0
    return w
  }

  test('ending this one gives its address up, and it is not taken back at the next start', async () => {
    const w = await on()
    await w.store.end('d1')
    expect(w.calls).toEqual(['unsubscribe'])
    expect(w.closed).toEqual(['note'])
    expect(w.kept()).toBeNull()
    expect(w.store.snapshot()).toMatchObject({ here: 'off', ending: [] })
    await w.store.start(ME)
    expect(w.routes()).not.toContain('devices.add')
  })

  test('ending another one leaves this one alone', async () => {
    const w = await on()
    await w.store.end('d2')
    expect(w.calls).toEqual([])
    expect(w.store.snapshot().here).toBe('on')
    expect(w.store.snapshot().state!.devices.map((d) => d.id)).toEqual(['d1'])
  })

  test('one that is off the list already is no mistake; a failure is said', async () => {
    const w = await on()
    w.platform.fail['me.push.devices.end'] = [refuse('not_found'), refuse('internal')]
    await w.store.end('d2')
    expect(w.failed).toEqual([])
    await w.store.end('d2')
    expect(w.failed).toEqual(['end'])
  })

  test('nobody answered, and it is off the list: it ended, and this browser gives its address up (#2305)', async () => {
    const w = await on()
    const lost = () => Object.assign(new Error('network'), { code: 'network' })
    w.platform.fail['me.push.devices.end'] = [lost(), lost()]
    await w.store.end('d1')
    expect(w.failed).toEqual(['end'])
    expect(w.kept()).not.toBeNull()
    w.platform.state.devices = w.platform.state.devices.filter((d) => d.id !== 'd1')
    await w.store.end('d1')
    expect(w.failed).toEqual(['end'])
    expect(w.kept()).toBeNull()
    expect(w.store.snapshot().here).toBe('off')
  })

  test('"Try" says when the message arrived', async () => {
    const w = await on()
    w.platform.onTry = () => (w.platform.state.devices[0]!.lastArrivedAt = '2027-01-05T10:00:01.000Z')
    await w.store.try('d1')
    expect(w.store.snapshot().tries).toEqual({ d1: 'arrived' })
  })

  test('one that does not arrive: sent, after some looks', async () => {
    const w = await on()
    await w.store.try('d2')
    expect(w.store.snapshot().tries).toEqual({ d2: 'sent' })
    expect(w.routes().filter((r) => r === 'get')).toHaveLength(20)
  })

  test('one that cannot be sent', async () => {
    const w = await on()
    w.platform.fail['me.push.devices.try'] = [refuse('internal')]
    await w.store.try('d1')
    expect(w.store.snapshot().tries).toEqual({ d1: 'failed' })
  })

  test('pausing here tells the platform, and going on does too', async () => {
    const w = await on()
    w.set.pausedUntil = Date.parse('2099-01-01T00:00:00Z')
    await w.store.pauseChanged()
    w.set.pausedUntil = null
    await w.store.pauseChanged()
    expect(w.sent.filter((s) => s.route === 'me.push.devices.add').map((s) => (s.body as { pausedUntil: string | null }).pausedUntil)).toEqual(['2099-01-01T00:00:00.000Z', null])
  })

  test('pausing where nothing is allowed asks nothing', async () => {
    const w = world({ permission: 'default' })
    await w.store.start(ME)
    await w.store.pauseChanged()
    expect(w.sent).toEqual([])
  })
})

describe('the settings', () => {
  test('a change is there at once, and changes go one after the other', async () => {
    const w = world()
    await w.store.load()
    w.sent.length = 0
    const first = w.store.saveSettings({ quiet: true })
    expect(w.store.snapshot().state!.settings!.quiet).toBe(true)
    await Promise.all([first, w.store.saveSettings({ shows: 'line' })])
    expect(w.sent.map((s) => s.body)).toEqual([{ ...settings, quiet: true }, { ...settings, quiet: true, shows: 'line' }])
    expect(w.store.snapshot().savedRound).toBe(2)
  })

  test('one that is refused is taken back', async () => {
    const w = world()
    await w.store.load()
    w.platform.fail['me.push.settings.set'] = [refuse('internal')]
    await w.store.saveSettings({ quiet: true })
    expect(w.failed).toEqual(['save'])
    expect(w.store.snapshot().state!.settings!.quiet).toBe(false)
  })

  test('nobody answered: what the platform has says whether it is saved (#2305)', async () => {
    const w = world()
    await w.store.load()
    const lost = () => Object.assign(new Error('network'), { code: 'network' })
    w.platform.state.settings = { ...settings, quiet: true }
    w.platform.fail['me.push.settings.set'] = [lost(), lost(), lost()]
    await w.store.saveSettings({ quiet: true })
    expect(w.failed).toEqual([])
    expect(w.store.snapshot()).toMatchObject({ savedRound: 1, state: { settings: { quiet: true } } })
    await w.store.saveSettings({ shows: 'line' })
    expect(w.failed).toEqual(['save'])
    expect(w.store.snapshot().state!.settings!.shows).toBe(settings.shows)
    w.platform.fail['me.push.get'] = [lost()]
    await w.store.saveSettings({ shows: 'line' })
    expect(w.failed).toEqual(['save', 'save'])
    expect(w.store.snapshot()).toMatchObject({ savedRound: 1, state: { settings: { quiet: true, shows: settings.shows } } })
  })
})

test('giving up what is not there is nothing', async () => {
  await giveUp(undefined)
  await giveUp({ unregister: async () => true })
})
