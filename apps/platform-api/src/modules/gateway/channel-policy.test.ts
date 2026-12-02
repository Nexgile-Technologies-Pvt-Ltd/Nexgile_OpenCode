import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { CLOUD_CHANNELS, CLOUD_CLIENT_CAPABILITIES, type CloudChannelEntry } from '@nexgile/shared/protocol/cloud-availability'
import { decideRequest, filterClientCapabilities, filterRegisteredChannels, webCapabilities, type ChannelTable } from './channel-policy.ts'

const entries = Object.entries(CLOUD_CHANNELS)
const first = (f: (e: CloudChannelEntry) => boolean): string => {
  const hit = entries.find(([, e]) => f(e))
  if (!hit) throw new Error('the table has no such entry')
  return hit[0]
}

/** A table of its own, with an entry only platform services call (the real table has none yet). */
const TABLE: ChannelTable = {
  'svc:export': { host: 'runner', status: 'available', callers: 'platform', kind: 'invoke', note: 'platform only' },
  'svc:read': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'read' },
  'svc:write': { host: 'runner', status: 'available', minRole: 'editor', kind: 'invoke', note: 'write' },
  'svc:admin': { host: 'runner', status: 'available', minRole: 'owner', kind: 'invoke', note: 'owner' },
  'svc:later': { host: 'runner', status: 'planned', issue: 'RUN-12', minRole: 'viewer', kind: 'invoke', note: 'planned' },
  'svc:pushed': { host: 'runner', status: 'available', kind: 'push', note: 'push' },
  'svc:platformApi': { host: 'platform', status: 'available', kind: 'invoke', note: 'platform-api' },
  'svc:web': { host: 'web', status: 'available', kind: 'invoke', note: 'the tab' },
  'svc:none': { host: 'none', status: 'available', kind: 'invoke', note: 'not offered' },
  'svc:noRole': { host: 'runner', status: 'available', kind: 'invoke', note: 'broken entry' },
}

describe('decideRequest, with the cloud channel table (RUN-10)', () => {
  test('an unknown channel is CHANNEL_NOT_FOUND, also for names on the prototype', () => {
    for (const c of ['no:suchChannel', '__proto__', 'constructor', 'toString', '']) expect(decideRequest(c, 'owner')).toMatchObject({ allow: false, code: 'CHANNEL_NOT_FOUND' })
  })

  test('a channel not served by the runner, planned, or a push is NOT_OFFERED_IN_CLOUD for every role', () => {
    const notRunner = first((e) => e.host === 'none' && e.kind === 'invoke')
    const web = first((e) => e.host === 'web')
    const push = first((e) => e.host === 'runner' && e.kind === 'push')
    for (const c of [notRunner, web, push, 'window:openWorkspace']) {
      for (const role of ['viewer', 'editor', 'owner'] as const) expect(decideRequest(c, role)).toMatchObject({ allow: false, code: 'NOT_OFFERED_IN_CLOUD' })
    }
    // WEB-16 made the table's last planned runner channels available: a planned one is checked on a table of its own
    const table = { ...CLOUD_CHANNELS, 'test:planned': { host: 'runner', status: 'planned', issue: 'RUN-10', kind: 'invoke', minRole: 'viewer', note: 'A planned runner channel.' } } as ChannelTable
    for (const role of ['viewer', 'editor', 'owner'] as const) expect(decideRequest('test:planned', role, table)).toMatchObject({ allow: false, code: 'NOT_OFFERED_IN_CLOUD' })
  })

  test("a viewer calling sessions:sendMessage gets FORBIDDEN_ROLE; an editor and the owner may", () => {
    expect(decideRequest('sessions:sendMessage', 'viewer')).toMatchObject({ allow: false, code: 'FORBIDDEN_ROLE' })
    expect(decideRequest('sessions:sendMessage', 'editor')).toEqual({ allow: true })
    expect(decideRequest('sessions:sendMessage', 'owner')).toEqual({ allow: true })
  })

  test('every runner invoke the table offers is allowed exactly for the roles at or above its minRole', () => {
    const order = ['viewer', 'editor', 'owner'] as const
    let checked = 0
    for (const [channel, e] of entries) {
      if (e.host !== 'runner' || e.status !== 'available' || e.kind !== 'invoke' || e.callers === 'platform') continue
      for (const role of order) {
        const want = order.indexOf(role) >= order.indexOf(e.minRole!)
        expect(decideRequest(channel, role).allow).toBe(want)
      }
      checked++
    }
    expect(checked).toBeGreaterThan(300)
  })
})

describe('decideRequest, with a table of its own', () => {
  test("an entry marked callers: 'platform' with status available is NOT_OFFERED_IN_CLOUD, even for the owner", () => {
    expect(decideRequest('svc:export', 'owner', TABLE)).toMatchObject({ allow: false, code: 'NOT_OFFERED_IN_CLOUD' })
  })

  test('the order of the rules: no entry, then not offered, then the role', () => {
    expect(decideRequest('svc:missing', 'viewer', TABLE)).toMatchObject({ code: 'CHANNEL_NOT_FOUND' })
    for (const c of ['svc:later', 'svc:pushed', 'svc:platformApi', 'svc:web', 'svc:none']) expect(decideRequest(c, 'viewer', TABLE)).toMatchObject({ code: 'NOT_OFFERED_IN_CLOUD' })
    expect(decideRequest('svc:admin', 'editor', TABLE)).toMatchObject({ code: 'FORBIDDEN_ROLE' })
    expect(decideRequest('svc:write', 'viewer', TABLE)).toMatchObject({ code: 'FORBIDDEN_ROLE' })
    expect(decideRequest('svc:read', 'viewer', TABLE)).toEqual({ allow: true })
  })

  test('a runner invoke without a minRole is refused, never guessed', () => {
    expect(decideRequest('svc:noRole', 'owner', TABLE)).toMatchObject({ allow: false, code: 'NOT_OFFERED_IN_CLOUD' })
  })

  test('an unknown role is below every role', () => {
    expect(decideRequest('svc:read', 'admin' as never, TABLE)).toMatchObject({ code: 'FORBIDDEN_ROLE' })
  })
})

describe('filterRegisteredChannels', () => {
  test("keeps what the connection's role may call; the platform-only entry is left out for the owner", () => {
    const all = Object.keys(TABLE)
    expect(filterRegisteredChannels(all, 'owner', TABLE)).toEqual(['svc:read', 'svc:write', 'svc:admin'])
    expect(filterRegisteredChannels(all, 'editor', TABLE)).toEqual(['svc:read', 'svc:write'])
    expect(filterRegisteredChannels(all, 'viewer', TABLE)).toEqual(['svc:read'])
  })

  test('drops non-strings and unknown names, and answers [] for anything but an array', () => {
    expect(filterRegisteredChannels(['svc:read', 7, null, { a: 1 }, 'nope'], 'owner', TABLE)).toEqual(['svc:read'])
    expect(filterRegisteredChannels('svc:read', 'owner', TABLE)).toEqual([])
    expect(filterRegisteredChannels(undefined, 'owner', TABLE)).toEqual([])
  })

  test('with the real table a viewer never gets sessions:sendMessage and nobody gets a window channel the runner does not serve', () => {
    const all = Object.keys(CLOUD_CHANNELS)
    const viewer = filterRegisteredChannels(all, 'viewer')
    expect(viewer).not.toContain('sessions:sendMessage')
    expect(filterRegisteredChannels(all, 'editor')).toContain('sessions:sendMessage')
    expect(filterRegisteredChannels(all, 'owner')).not.toContain('window:openWorkspace')
  })
})

describe('client capabilities', () => {
  test("RUN-10's web capabilities: everything but client:browser:invoke", () => {
    const web = webCapabilities()
    expect([...web].sort()).toEqual(['client:confirmDialog', 'client:openExternal', 'client:openFileDialog', 'client:openPath', 'client:showItemInFolder'])
    expect(web.has('client:browser:invoke')).toBe(false)
    expect(Object.keys(CLOUD_CLIENT_CAPABILITIES)).toContain('client:browser:invoke')
  })

  test('a tab advertising everything keeps only the web capabilities, once each, in its own order', () => {
    expect(filterClientCapabilities(['client:browser:invoke', 'client:openPath', 'client:openExternal', 'client:openPath', 42, 'made:up'])).toEqual(['client:openPath', 'client:openExternal'])
    expect(filterClientCapabilities('client:openPath')).toEqual([])
    expect(filterClientCapabilities(undefined)).toEqual([])
  })
})

/** String literals of a TypeScript source, comments removed (good enough for this module's plain code). */
function stringLiterals(source: string): string[] {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')
  const out: string[] = []
  const re = /'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"|`((?:[^`\\]|\\.)*)`/g
  for (let m = re.exec(code); m; m = re.exec(code)) out.push(m[1] ?? m[2] ?? m[3] ?? '')
  return out
}

function channelLiterals(source: string): string[] {
  const names = new Set([...Object.keys(CLOUD_CHANNELS), ...Object.keys(CLOUD_CLIENT_CAPABILITIES)])
  // a channel name is `namespace:name` (and more segments); the module may only name the table's fields and values
  return stringLiterals(source).filter((s) => names.has(s) || /^[A-Za-z]+:[A-Za-z][A-Za-z0-9:]*$/.test(s))
}

describe('channel-policy.ts holds no channel names (PLT-08 step 1)', () => {
  const source = readFileSync(new URL('./channel-policy.ts', import.meta.url), 'utf8')

  test('no string literal of the module is a channel or capability name', () => {
    expect(channelLiterals(source)).toEqual([])
    // it does read the table's own fields
    expect(stringLiterals(source)).toEqual(expect.arrayContaining(['runner', 'available', 'invoke', 'platform', 'web']))
  })

  test('the check finds a channel name planted in the module (any quote style), and ignores one in a comment', () => {
    expect(channelLiterals(`${source}\nconst x = 'sessions:sendMessage'`)).toEqual(['sessions:sendMessage'])
    expect(channelLiterals(`${source}\nconst y = "window:openWorkspace"`)).toEqual(['window:openWorkspace'])
    expect(channelLiterals(`${source}\nconst z = \`made:upChannel\``)).toEqual(['made:upChannel'])
    expect(channelLiterals(`${source}\n// 'sessions:sendMessage' in a comment\n/* "window:getMode" */`)).toEqual([])
  })
})
