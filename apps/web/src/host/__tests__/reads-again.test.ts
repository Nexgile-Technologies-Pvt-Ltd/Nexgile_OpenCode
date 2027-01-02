import { describe, expect, test } from 'bun:test'
import { setupI18n } from '@nexgile/shared/i18n'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { CLOUD_CHANNELS } from '@nexgile/shared/protocol/cloud-availability'
import { callNeeds } from '@nexgile/shared/protocol/cloud-rights'
import { ALSO_READS, askOverBreaks, mayAskAgain } from '../reads-again'
import type { FakeClient } from './fakes'
import { setupHost } from './fakes'

setupI18n()

const LOST = 'The connection to the workspace was interrupted. Try again in a moment.'
const lost = () => Promise.reject(new Error('Connection lost'))
const notThere = () => Promise.reject(new Error('Not connected (channel: workspaces:get)'))
const later = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
const tell = (client: FakeClient, status: 'connected' | 'reconnecting') => {
  client.state = { ...client.state, status }
  for (const listener of client.stateListeners) listener(client.state)
}

describe('what a page reads while the connection breaks', () => {
  test('a read is asked again once the connection is back, and the screen hears of one answer only', async () => {
    const { api, client } = setupHost({ deps: { readPatienceMs: 5_000 } })
    let tries = 0
    client.answers.set(RPC_CHANNELS.workspaces.GET, () => {
      tries += 1
      if (tries > 2) return [{ id: 'w1' }]
      if (tries === 1) tell(client, 'reconnecting')
      return tries === 1 ? lost() : notThere()
    })
    const answer = api.getWorkspaces()
    await later(400)
    // Nothing is asked while there is no connection
    expect(tries).toBe(1)
    tell(client, 'connected')
    await later(100)
    expect(tries).toBe(2)
    tell(client, 'connected')
    expect(await answer).toEqual([{ id: 'w1' }] as never)
    expect(client.stateListeners.size).toBe(0)
  })

  test('the workspace that the page looks at is named again too: without it the runner sends the page nothing', async () => {
    const { api, client } = setupHost({ deps: { readPatienceMs: 5_000 } })
    let tries = 0
    client.answers.set(RPC_CHANNELS.window.SWITCH_WORKSPACE, () => {
      tries += 1
      if (tries > 1) return undefined
      tell(client, 'reconnecting')
      return lost()
    })
    const named = api.switchWorkspace('w1')
    await later(300)
    expect(tries).toBe(1)
    expect(await api.getWindowWorkspace()).toBeNull()
    tell(client, 'connected')
    await named
    expect(tries).toBe(2)
    expect(await api.getWindowWorkspace()).toBe('w1')
  })

  test('a connection that does not come back fails the read as it did before, and leaves nothing behind', async () => {
    const { api, client } = setupHost({ deps: { readPatienceMs: 300 } })
    client.answers.set(RPC_CHANNELS.workspaces.GET, () => { tell(client, 'reconnecting'); return lost() })
    await expect(api.getWorkspaces()).rejects.toThrow(LOST)
    expect(client.invoked).toHaveLength(1)
    expect(client.stateListeners.size).toBe(0)
  })

  test('an answer that breaks the connection each time is asked for once more, and not again', async () => {
    const { api, client } = setupHost({ deps: { readPatienceMs: 5_000 } })
    client.answers.set(RPC_CHANNELS.workspaces.GET, lost)
    await expect(api.getWorkspaces()).rejects.toThrow(LOST)
    expect(client.invoked).toHaveLength(2)
  })

  test('a connection that is there and takes nothing is tried with a pause, and not for ever', async () => {
    const { api, client } = setupHost({ deps: { readPatienceMs: 900 } })
    client.answers.set(RPC_CHANNELS.workspaces.GET, notThere)
    await expect(api.getWorkspaces()).rejects.toThrow(LOST)
    expect(client.invoked.length).toBeGreaterThan(1)
    expect(client.invoked.length).toBeLessThan(6)
  })

  test('what does something is never asked twice, and a refusal is not asked again', async () => {
    const { api, client } = setupHost({ deps: { readPatienceMs: 5_000 } })
    client.answers.set(RPC_CHANNELS.sessions.CREATE, lost)
    await expect(api.createSession('w1', {})).rejects.toThrow(LOST)
    client.answers.set(RPC_CHANNELS.workspaces.GET, () => Promise.reject(new Error('NOT_ALLOWED')))
    await expect(api.getWorkspaces()).rejects.toThrow('NOT_ALLOWED')
    expect(client.invoked.map(([channel]) => channel)).toEqual([RPC_CHANNELS.sessions.CREATE, RPC_CHANNELS.workspaces.GET])
  })

  test('an answer that took no break is given at once', async () => {
    const client = { getConnectionState: () => { throw new Error('not asked') }, onConnectionStateChanged: () => { throw new Error('not asked') } }
    expect(await askOverBreaks(async () => 7, client)).toBe(7)
  })
})

describe('which calls read', () => {
  test('only calls of somebody who may just look, which need no right', () => {
    const again = Object.keys(CLOUD_CHANNELS).filter(mayAskAgain)
    expect(again.length).toBeGreaterThan(200)
    for (const channel of again) {
      expect([channel, CLOUD_CHANNELS[channel as keyof typeof CLOUD_CHANNELS].kind, callNeeds(channel, [])]).toEqual([channel, 'invoke', []])
    }
  })

  test('none that does something, holds something or takes a page along', () => {
    for (const channel of [
      'sessions:create', 'sessions:command', 'sessions:sendMessage', 'drafts:set', 'file:write', 'preferences:write', 'terminal:create', 'terminal:input',
      'sessions:watchFiles', 'browser-pane:frame-ack', 'pages:createLease', 'pages:releaseLease', 'artifacts:capabilityCall', 'artifacts:copy', 'managedSettings:refresh',
      'automations:checkStarts', 'shell:openUrl', 'no:such', 'getter', '',
    ]) expect([channel, mayAskAgain(channel)]).toEqual([channel, false])
  })

  test('each of those that are named is a call that there is', () => {
    for (const channel of ALSO_READS) expect([channel, mayAskAgain(channel)]).toEqual([channel, true])
  })
})
