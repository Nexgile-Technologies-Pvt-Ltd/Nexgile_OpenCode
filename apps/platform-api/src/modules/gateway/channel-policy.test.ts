import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { COWORK_RIGHTS, type PersonPlace } from '@nexgile/platform-client'
import { CLOUD_CHANNELS, CLOUD_CLIENT_CAPABILITIES, roleAtLeast, type CloudChannelEntry } from '@nexgile/shared/protocol/cloud-availability'
import { CHANNELS_BY_ARGUMENTS, CLOUD_RIGHTS } from '@nexgile/shared/protocol/cloud-rights'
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

const AS = { owner: { role: 'owner', rights: COWORK_RIGHTS }, editor: { role: 'editor', rights: COWORK_RIGHTS }, viewer: { role: 'viewer', rights: [] } } as const satisfies Record<string, PersonPlace>

describe('decideRequest, with the cloud channel table (RUN-10)', () => {
  test('an unknown channel is CHANNEL_NOT_FOUND, also for names on the prototype', () => {
    for (const c of ['no:suchChannel', '__proto__', 'constructor', 'toString', '']) expect(decideRequest(c, AS.owner, [])).toMatchObject({ allow: false, code: 'CHANNEL_NOT_FOUND' })
  })

  test('a channel not served by the runner, planned, or a push is NOT_OFFERED_IN_CLOUD for every role', () => {
    const notRunner = first((e) => e.host === 'none' && e.kind === 'invoke')
    const web = first((e) => e.host === 'web')
    const push = first((e) => e.host === 'runner' && e.kind === 'push')
    for (const c of [notRunner, web, push, 'window:openWorkspace']) {
      for (const role of ['viewer', 'editor', 'owner'] as const) expect(decideRequest(c, AS[role], [])).toMatchObject({ allow: false, code: 'NOT_OFFERED_IN_CLOUD' })
    }
    // WEB-16 made the table's last planned runner channels available: a planned one is checked on a table of its own
    const table = { ...CLOUD_CHANNELS, 'test:planned': { host: 'runner', status: 'planned', issue: 'RUN-10', kind: 'invoke', minRole: 'viewer', note: 'A planned runner channel.' } } as ChannelTable
    for (const role of ['viewer', 'editor', 'owner'] as const) expect(decideRequest('test:planned', AS[role], [], table)).toMatchObject({ allow: false, code: 'NOT_OFFERED_IN_CLOUD' })
  })

  test("a viewer calling sessions:sendMessage gets FORBIDDEN_ROLE; an editor and the owner may", () => {
    expect(decideRequest('sessions:sendMessage', AS.viewer, [])).toMatchObject({ allow: false, code: 'FORBIDDEN_ROLE' })
    expect(decideRequest('sessions:sendMessage', AS.editor, [])).toEqual({ allow: true })
    expect(decideRequest('sessions:sendMessage', AS.owner, [])).toEqual({ allow: true })
  })

  test('every runner invoke the table offers is allowed exactly for the roles at or above its minRole', () => {
    const order = ['viewer', 'editor', 'owner'] as const
    let checked = 0
    for (const [channel, e] of entries) {
      if (e.host !== 'runner' || e.status !== 'available' || e.kind !== 'invoke' || e.callers === 'platform') continue
      for (const role of order) {
        const want = order.indexOf(role) >= order.indexOf(e.minRole!)
        expect(decideRequest(channel, AS[role], []).allow).toBe(want)
      }
      checked++
    }
    expect(checked).toBeGreaterThan(300)
  })
})

describe('decideRequest, with a table of its own', () => {
  test("an entry marked callers: 'platform' with status available is NOT_OFFERED_IN_CLOUD, even for the owner", () => {
    expect(decideRequest('svc:export', AS.owner, [], TABLE)).toMatchObject({ allow: false, code: 'NOT_OFFERED_IN_CLOUD' })
  })

  test('the order of the rules: no entry, then not offered, then the role', () => {
    expect(decideRequest('svc:missing', AS.viewer, [], TABLE)).toMatchObject({ code: 'CHANNEL_NOT_FOUND' })
    for (const c of ['svc:later', 'svc:pushed', 'svc:platformApi', 'svc:web', 'svc:none']) expect(decideRequest(c, AS.viewer, [], TABLE)).toMatchObject({ code: 'NOT_OFFERED_IN_CLOUD' })
    expect(decideRequest('svc:admin', AS.editor, [], TABLE)).toMatchObject({ code: 'FORBIDDEN_ROLE' })
    expect(decideRequest('svc:write', AS.viewer, [], TABLE)).toMatchObject({ code: 'FORBIDDEN_ROLE' })
    expect(decideRequest('svc:read', AS.viewer, [], TABLE)).toEqual({ allow: true })
  })

  test('a runner invoke without a minRole is refused, never guessed', () => {
    expect(decideRequest('svc:noRole', AS.owner, [], TABLE)).toMatchObject({ allow: false, code: 'NOT_OFFERED_IN_CLOUD' })
  })

  test('an unknown role is below every role', () => {
    expect(decideRequest('svc:read', { role: 'admin' as never, rights: [] }, [], TABLE)).toMatchObject({ code: 'FORBIDDEN_ROLE' })
  })
})

describe('filterRegisteredChannels', () => {
  test("keeps what the connection's role may call; the platform-only entry is left out for the owner", () => {
    const all = Object.keys(TABLE)
    expect(filterRegisteredChannels(all, AS.owner, TABLE)).toEqual(['svc:read', 'svc:write', 'svc:admin'])
    expect(filterRegisteredChannels(all, AS.editor, TABLE)).toEqual(['svc:read', 'svc:write'])
    expect(filterRegisteredChannels(all, AS.viewer, TABLE)).toEqual(['svc:read'])
  })

  test('drops non-strings and unknown names, and answers [] for anything but an array', () => {
    expect(filterRegisteredChannels(['svc:read', 7, null, { a: 1 }, 'nope'], AS.owner, TABLE)).toEqual(['svc:read'])
    expect(filterRegisteredChannels('svc:read', AS.owner, TABLE)).toEqual([])
    expect(filterRegisteredChannels(undefined, AS.owner, TABLE)).toEqual([])
  })

  test('with the real table a viewer never gets sessions:sendMessage and nobody gets a window channel the runner does not serve', () => {
    const all = Object.keys(CLOUD_CHANNELS)
    const viewer = filterRegisteredChannels(all, AS.viewer)
    expect(viewer).not.toContain('sessions:sendMessage')
    expect(filterRegisteredChannels(all, AS.editor)).toContain('sessions:sendMessage')
    expect(filterRegisteredChannels(all, AS.owner)).not.toContain('window:openWorkspace')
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

describe('the rights of an own role in the organisation (CTL-3)', () => {
  const with_ = (...rights: PersonPlace['rights']): PersonPlace => ({ role: 'editor', rights })
  test('the runner and the platform know the same rights', () => expect([...CLOUD_RIGHTS].sort()).toEqual([...COWORK_RIGHTS].sort()))
  const calls = Object.entries(CLOUD_CHANNELS).filter(([, e]) => e.host === 'runner' && e.status === 'available' && e.kind === 'invoke' && e.callers !== 'platform' && e.minRole)

  test('a call goes to the runner with its rights, and does not without one of them, although the place would do', () => {
    expect(decideRequest('threads:stopThread', with_('cowork.threads.start'), [])).toEqual({ allow: true })
    expect(decideRequest('threads:stopThread', with_('cowork.approve', 'cowork.merge'), [])).toEqual({ allow: false, code: 'FORBIDDEN_ROLE', message: 'Your roles in the organisation do not have a right that this needs (cowork.threads.start).', lacks: { action: 'cowork.threads.start', reason: 'role' } })
    expect(decideRequest('sessions:respondToPermission', with_('cowork.approve'), [])).toEqual({ allow: true })
    expect(decideRequest('sessions:respondToPermission', with_('cowork.threads.start'), [])).toMatchObject({ code: 'FORBIDDEN_ROLE' })
  })

  test('the arguments decide where one channel does several things', () => {
    const start = with_('cowork.threads.start', 'cowork.approve')
    expect(decideRequest('threads:prAction', start, ['w', 'p', 't', 'fix_checks'])).toEqual({ allow: true })
    expect(decideRequest('threads:prAction', start, ['w', 'p', 't', 'merge_it'])).toMatchObject({ code: 'FORBIDDEN_ROLE', message: expect.stringContaining('cowork.merge') as never })
    expect(decideRequest('threads:prAction', with_('cowork.merge'), ['w', 'p', 't', 'merge_it'])).toEqual({ allow: true })
    // PRQ-10: a whole stack is merged with the right to merge, and anybody of the two may stop that; the rest of a stack is work
    const stack = (place: PersonPlace, action: string) => decideRequest('threads:stackAction', place, ['w', 'p', 't', action]).allow
    expect(['merge', 'stop_merging', 'take_along', 'go_without'].map((action) => [stack(start, action), stack(with_('cowork.merge'), action), stack(with_('cowork.approve'), action), stack(AS.viewer, action)])).toEqual([
      [false, true, false, false],
      [true, true, false, false],
      [true, false, false, false],
      [true, false, false, false],
    ])
    // what this version does not know needs at least the right to start work
    expect([stack(start, 'other'), stack(with_('cowork.merge'), 'other')]).toEqual([true, false])
  })

  test('a refusal says for the audit log what is missing: one right, the first where one of several would do, or that they only look on', () => {
    const lacks = (channel: string, place: PersonPlace, args: unknown[] = []) => (decideRequest(channel, place, args) as { lacks?: unknown }).lacks
    expect(lacks('threads:prAction', with_('cowork.threads.start'), ['w', 'p', 't', 'merge_it'])).toEqual({ action: 'cowork.merge', reason: 'role' })
    expect(lacks('sessions:sendMessage', AS.viewer)).toEqual({ action: 'workspace.connect', reason: 'workspace_viewer' })
    for (const [channel, { minRole, rights = [] }] of calls) {
      const either = rights.find((need) => typeof need !== 'string')
      if (either && minRole !== 'owner' && rights.length === 1) expect([channel, lacks(channel, with_())]).toEqual([channel, { action: either[0], reason: 'role' }])
    }
    // A call that nobody may send says nothing about the person
    expect(lacks('made:up', AS.viewer)).toBeUndefined()
    expect(lacks('update:check', AS.owner)).toBeUndefined()
  })

  test('the place still counts: a right opens nothing to somebody below the role that a channel needs', () => {
    for (const [channel, e] of calls) if (e.minRole === 'owner') expect(decideRequest(channel, { role: 'editor', rights: COWORK_RIGHTS }, []).allow).toBe(false)
  })

  test('every call that is more than looking is refused to somebody without any right, and left out of what the page is told', () => {
    const none = { role: 'owner', rights: [] } as const
    const open = calls.filter(([channel]) => decideRequest(channel, none, []).allow).map(([channel]) => channel)
    for (const [channel, e] of calls) if (open.includes(channel)) expect([channel, e.minRole === 'viewer' || e.rights?.length === 0]).toEqual([channel, true])
    const told = filterRegisteredChannels(calls.map(([channel]) => channel), none)
    // the page hears of a call whose arguments decide, and asks again for the one it means
    expect(told.filter((channel) => !open.includes(channel)).every((channel) => CHANNELS_BY_ARGUMENTS.includes(channel))).toBe(true)
  })

  test('with all rights the answer is that of the place alone, for every channel', () => {
    for (const [channel, e] of calls)
      for (const role of ['viewer', 'editor', 'owner'] as const) expect(decideRequest(channel, AS[role], []).allow).toBe(roleAtLeast(role, e.minRole!))
  })
})
