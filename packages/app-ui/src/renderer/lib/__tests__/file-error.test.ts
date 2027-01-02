import { describe, expect, test } from 'bun:test'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { fileErrorText, isConnectionLoss, isNeverSent, wordConnectionLoss, wordFullDisk } from '../file-error'

setupI18n()
const say = (message: string) => fileErrorText(i18n.t, new Error(message), '/data/workspace/magma/a.proto')

describe('fileErrorText: why a file could not be read or written, for people (#1123)', () => {
  test('a lost connection, however the client says it', () => {
    for (const message of ['Connection lost', 'Not connected (channel: workbench:readTextFile)', 'WebSocket error during connection setup', 'Connection timeout after 10000ms']) {
      expect(isConnectionLoss(new Error(message))).toBe(true)
      expect(say(message)).toBe('The connection to the workspace was interrupted. Try again in a moment.')
    }
  })

  test('a call made while the browser is offline: the client fails it with the close\'s reason, "offline" (#1116)', () => {
    const closed = (code: string, message: string) => Object.assign(new Error(message), { code })
    for (const error of [closed('WS_CLOSE_1006', 'offline'), closed('WS_CLOSE_1001', 'Connection closed (1001)'), closed('WS_CLOSE_4001', 'handshake')]) {
      expect(isConnectionLoss(error)).toBe(true)
      expect(fileErrorText(i18n.t, error, 'x')).toBe('The connection to the workspace was interrupted. Try again in a moment.')
    }
    // A sign-in that ended, or an app that is too old, is not solved by another try
    for (const code of ['WS_CLOSE_4005', 'WS_CLOSE_4004', 'AUTH_FAILED']) expect(isConnectionLoss(closed(code, 'offline'))).toBe(false)
  })

  test('what never left is told from what was under way, also after the error got its words', () => {
    for (const [message, never] of [
      ['Not connected (channel: sessions:sendMessage)', true], ['WebSocket error during connection setup', true],
      ['WebSocket error during connection setup: Could not reach Nexgile Cloud at https://cloud.test.', true],
      ['Connection timeout after 10000ms', true], ['Connection lost before handshake', true],
      ['Connection lost', false], ['Request timeout: sessions:sendMessage (30000ms)', false],
    ] as const) {
      const error = new Error(message)
      expect([message, isNeverSent(error)]).toEqual([message, never])
      wordConnectionLoss(error, 'The connection was interrupted.')
      expect([message, isNeverSent(error)]).toEqual([message, never])
    }
    expect(isNeverSent(Object.assign(new Error('offline'), { code: 'WS_CLOSE_1006' }))).toBe(true)
  })

  test('Node\'s errors, also as Electron wraps them', () => {
    expect(say("ENOENT: no such file or directory, stat '/data/workspace/magma/a.proto'")).toBe('There is no file at /data/workspace/magma/a.proto. It may have been moved, renamed or deleted.')
    expect(say("Error invoking remote method 'file:read': Error: ENOENT: no such file or directory, open 'x'")).toStartWith('There is no file at')
    expect(say("EACCES: permission denied, open 'x'")).toBe("The app isn't allowed to read or change /data/workspace/magma/a.proto.")
    expect(say('ENOSPC: no space left on device, write')).toBe('The disk is full.')
  })

  test('a disk without room gets the words of the place, not a folder that nobody knows', () => {
    const said = (message: string) => { const error = new Error(message); wordFullDisk(error, 'This cloud workspace is out of disk space.'); return error.message }
    expect(said("ENOSPC: no space left on device, mkdir '/data/config/workspaces/cloud/made'")).toBe('This cloud workspace is out of disk space.')
    expect(said('EDQUOT: disk quota exceeded, write')).toBe('This cloud workspace is out of disk space.')
    expect(said('The file says "no space left on device"')).toBe('The file says "no space left on device"')
  })

  test('anything else stays as it came', () => {
    expect(say('Path is outside the workspace')).toBe('Path is outside the workspace')
    expect(isConnectionLoss(new Error('Not connected to this project'))).toBe(false)
  })
})
