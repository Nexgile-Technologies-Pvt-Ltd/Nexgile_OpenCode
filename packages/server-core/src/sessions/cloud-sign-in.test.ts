/** MCH-13 in a chat: the cloud accounts are asked for before each turn, reach the agent's commands, and the agent hears of them once. */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { CloudSignInHost, SignedInAt } from '@nexgile/shared/sandbox'
import { SessionManager, createManagedSession } from './SessionManager.ts'
import { agentCloudEnv, beginTurnCloud, turnCloudNote } from './session-manager/cloud-sign-in'
import type { ManagedSession } from './session-manager/managed-session'

const AMAZON: SignedInAt = { name: 'amazon', cloud: 'aws', audience: 'sts.amazonaws.com', isUsedByItself: true }

describe('the sign-in of a chat to cloud accounts', () => {
  let root: string
  let sm: SessionManager
  let managed: ManagedSession
  let calls: string[]
  let there: SignedInAt[]
  let env: Record<string, string>
  const host: CloudSignInHost = {
    turnBegins: async id => { calls.push(`begins ${id}`); return there },
    turnChanged: id => { calls.push(`changed ${id}`) },
    turnEnded: id => { calls.push(`ended ${id}`) },
    forget: id => { calls.push(`forget ${id}`) },
    commandEnv: () => env,
  }
  const make = (id: string) => createManagedSession({ id, name: id }, { id: 'ws', name: 'WS', rootPath: root, createdAt: 1 } as never, { messagesLoaded: true })

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'cloud-sign-in-'))
    sm = new SessionManager()
    calls = []
    there = [AMAZON]
    env = { AWS_ROLE_ARN: 'arn:aws:iam::123456789012:role/reader' }
    sm.setEventSink((() => {}) as never)
    sm.setCloudSignInHost(host)
    managed = make('chat')
    managed.turnPersons = new Set(['olivia'])
    sm.sessions.set('chat', managed)
  })
  afterEach(() => {
    sm.setCloudSignInHost(null)
    sm.cleanup()
    rmSync(root, { recursive: true, force: true })
  })

  it('without a host (the desktop, or an older platform) nothing changes', async () => {
    sm.setCloudSignInHost(null)
    await beginTurnCloud.call(sm, managed)
    expect([agentCloudEnv.call(sm, managed), managed.turnClouds, turnCloudNote(managed)]).toEqual([{}, undefined, null])
  })

  it('the agent is made with the variables, and hears of the accounts once, and again when they change or it is made again', async () => {
    await beginTurnCloud.call(sm, managed)
    expect(agentCloudEnv.call(sm, managed)).toEqual(env)
    expect(turnCloudNote(managed)).toContain('"amazon" (aws, audience sts.amazonaws.com): `aws` and the SDKs use it by themselves.')
    await beginTurnCloud.call(sm, managed)
    expect(turnCloudNote(managed)).toBeNull()
    there = [{ ...AMAZON, isUsedByItself: false }, { ...AMAZON, name: 'reports', isUsedByItself: false }]
    await beginTurnCloud.call(sm, managed)
    expect(turnCloudNote(managed)).toContain('eval "$(nexgile identity env reports)"')
    agentCloudEnv.call(sm, managed)
    expect(turnCloudNote(managed)).not.toBeNull()
    there = []
    await beginTurnCloud.call(sm, managed)
    expect(turnCloudNote(managed)).toBeNull()
  })

  it('an agent that runs is made again when the variables change, and only then', async () => {
    const reasons: string[] = []
    sm.disposeManagedAgentRuntime = async (_managed, reason) => { reasons.push(reason); managed.agent = null }
    agentCloudEnv.call(sm, managed)
    managed.agent = {} as never
    await beginTurnCloud.call(sm, managed)
    expect(reasons).toEqual([])
    env = {}
    await beginTurnCloud.call(sm, managed)
    expect(reasons).toEqual(['another sign-in to a cloud'])
    managed.agent = null
  })

  it('says whose work it is: of a helper, the chat that it helps, and everything that the work comes from', () => {
    managed.workingDirectory = '/work/shop'
    managed.work = { kind: 'task', goesOnBy: 'sender', from: ['task:nightly', 'door:slack'] } as never
    expect(sm.signInWork('chat')).toEqual({ chat: 'chat', folder: '/work/shop', from: ['person:olivia', 'task:nightly', 'door:slack'] })
    const helper = make('helper')
    Object.assign(helper, { parentSessionId: 'chat', workingDirectory: '/work/shop' })
    sm.sessions.set('helper', helper)
    expect(sm.signInWork('helper')).toMatchObject({ chat: 'chat', from: [] })
    expect(sm.signInWork('nobody')).toBeNull()
  })

  it('hears when a chat is deleted', async () => {
    await sm.deleteSession('chat')
    expect(calls).toContain('forget chat')
  })
})
