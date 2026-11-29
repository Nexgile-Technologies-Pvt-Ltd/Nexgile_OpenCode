/**
 * RUN-01 step 5 ("Platform callers"): a platform service calls only its own channels and receives
 * only its own pushes; a person never calls a platform-only channel.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import type { Principal, RequestContext } from '@nexgile/server-core/transport'
import { CodedError } from '@nexgile/shared/protocol'
import { PLATFORM_SERVICES } from '@nexgile/platform-client/internal'
import { setLogWriters } from '../log.ts'
import { createPlatformCallerGuard, platformOnlyChannels } from '../platform-callers.ts'

let lines: string[] = []
let restoreLog: () => void
beforeAll(() => { restoreLog = setLogWriters({ info: l => lines.push(l), warn: l => lines.push(l), error: l => lines.push(l) }) })
afterAll(() => restoreLog())
beforeEach(() => { lines = [] })

const person = (role: Principal['role'] = 'editor'): Principal => ({ sub: crypto.randomUUID(), orgId: 'o', workspaceId: 'w', role, name: 'P', kind: 'person', tokenId: 't' })
const service = (name: string, actSub = 'user-1'): Principal => ({ sub: `platform:${name}`, orgId: 'o', workspaceId: 'w', role: 'platform', name, kind: 'platform', tokenId: 't', actingFor: { sub: actSub } })
const ctx = (principal?: Principal): RequestContext => ({ clientId: 'c', workspaceId: null, webContentsId: null, ...(principal ? { principal } : {}) })

function codeOf(fn: () => void): string | null {
  try {
    fn()
    return null
  } catch (error) {
    return error instanceof CodedError ? error.code : 'not-coded'
  }
}

describe('platform caller guard (PLATFORM_SERVICES)', () => {
  const guard = createPlatformCallerGuard()

  it('lets the test service call test:echo and logs the service, channel and act.sub, never the arguments', () => {
    expect(codeOf(() => guard.authorizeRequest(ctx(service('test', 'user-42')), 'test:echo'))).toBeNull()
    const line = lines.find(l => l.includes('runner.platform_request'))!
    expect(JSON.parse(line.split(' runner.platform_request ')[1]!)).toEqual({ service: 'test', channel: 'test:echo', actingFor: 'user-42', result: 'allowed' })
  })

  it('answers NOT_OFFERED_IN_CLOUD for a channel outside the service', () => {
    expect(codeOf(() => guard.authorizeRequest(ctx(service('test')), 'sessions:sendMessage'))).toBe('NOT_OFFERED_IN_CLOUD')
    expect(lines.some(l => l.includes('"result":"refused"'))).toBe(true)
  })

  it('refuses an unknown service and names that look like object properties', () => {
    for (const name of ['unknown', 'constructor', '__proto__', 'toString', 'hasOwnProperty', '']) {
      expect(codeOf(() => guard.authorizeRequest(ctx(service(name)), 'test:echo'))).toBe('NOT_OFFERED_IN_CLOUD')
    }
  })

  it('refuses a person on a platform-only channel, and lets a person call everything else', () => {
    expect(codeOf(() => guard.authorizeRequest(ctx(person('owner')), 'test:echo'))).toBe('NOT_OFFERED_IN_CLOUD')
    expect(codeOf(() => guard.authorizeRequest(ctx(person('viewer')), 'sessions:sendMessage'))).toBeNull()
    expect(codeOf(() => guard.authorizeRequest(ctx(person()), 'test:whoami'))).toBeNull()
  })

  it('leaves a request without a principal (desktop) alone', () => {
    expect(codeOf(() => guard.authorizeRequest(ctx(), 'test:echo'))).toBeNull()
    expect(lines).toEqual([])
  })

  it('sends a platform caller only its pushes', () => {
    expect(guard.canReceivePush(service('test'), 'test:tick')).toBe(true)
    expect(guard.canReceivePush(service('test'), 'test:other')).toBe(false)
    expect(guard.canReceivePush(service('test'), 'session:event')).toBe(false)
    expect(guard.canReceivePush(service('unknown'), 'test:tick')).toBe(false)
    expect(guard.canReceivePush(service('__proto__'), 'test:tick')).toBe(false)
    expect(guard.canReceivePush(person(), 'test:other')).toBe(true)
    expect(guard.canReceivePush(undefined, 'test:other')).toBe(true)
  })

  it('treats every channel listed in PLATFORM_SERVICES as platform-only (until RUN-10)', () => {
    const all = Object.values(PLATFORM_SERVICES).flatMap(s => [...s.channels])
    expect([...platformOnlyChannels()].sort()).toEqual([...new Set(all)].sort())
    expect(platformOnlyChannels().has('test:echo')).toBe(true)
  })
})

describe('platform caller guard (another services map)', () => {
  const guard = createPlatformCallerGuard({
    chat: { channels: ['sessions:sendMessage'], pushes: ['session:event'] },
    git: { channels: ['git:status'], pushes: [] },
  })

  it('applies each service its own channels and pushes', () => {
    expect(codeOf(() => guard.authorizeRequest(ctx(service('chat')), 'sessions:sendMessage'))).toBeNull()
    expect(codeOf(() => guard.authorizeRequest(ctx(service('chat')), 'git:status'))).toBe('NOT_OFFERED_IN_CLOUD')
    expect(codeOf(() => guard.authorizeRequest(ctx(service('git')), 'git:status'))).toBeNull()
    expect(codeOf(() => guard.authorizeRequest(ctx(person()), 'git:status'))).toBe('NOT_OFFERED_IN_CLOUD')
    expect(guard.canReceivePush(service('chat'), 'session:event')).toBe(true)
    expect(guard.canReceivePush(service('git'), 'session:event')).toBe(false)
    expect(codeOf(() => guard.authorizeRequest(ctx(service('constructor')), 'sessions:sendMessage'))).toBe('NOT_OFFERED_IN_CLOUD')
  })
})
