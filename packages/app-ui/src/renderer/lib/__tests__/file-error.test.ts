import { describe, expect, test } from 'bun:test'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { fileErrorText, isConnectionLoss } from '../file-error'

setupI18n()
const say = (message: string) => fileErrorText(i18n.t, new Error(message), '/data/workspace/magma/a.proto')

describe('fileErrorText: why a file could not be read or written, for people (#1123)', () => {
  test('a lost connection, however the client says it', () => {
    for (const message of ['Connection lost', 'Not connected (channel: workbench:readTextFile)', 'WebSocket error during connection setup', 'Connection timeout after 10000ms']) {
      expect(isConnectionLoss(new Error(message))).toBe(true)
      expect(say(message)).toBe('The connection to the workspace was interrupted. Try again in a moment.')
    }
  })

  test('Node\'s errors, also as Electron wraps them', () => {
    expect(say("ENOENT: no such file or directory, stat '/data/workspace/magma/a.proto'")).toBe('There is no file at /data/workspace/magma/a.proto. It may have been moved, renamed or deleted.')
    expect(say("Error invoking remote method 'file:read': Error: ENOENT: no such file or directory, open 'x'")).toStartWith('There is no file at')
    expect(say("EACCES: permission denied, open 'x'")).toBe("The app isn't allowed to read or change /data/workspace/magma/a.proto.")
    expect(say('ENOSPC: no space left on device, write')).toBe('The disk is full.')
  })

  test('anything else stays as it came', () => {
    expect(say('Path is outside the workspace')).toBe('Path is outside the workspace')
    expect(isConnectionLoss(new Error('Not connected to this project'))).toBe(false)
  })
})
