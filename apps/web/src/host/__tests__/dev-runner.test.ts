/** The development connection (WEB-01, host/connectors/dev-runner.ts). */
import { describe, expect, test } from 'bun:test'
import {
  clearDevRunnerToken,
  DEV_RUNNER_MARKER,
  DEV_RUNNER_TOKEN_KEY,
  devRunnerConnection,
  devRunnerUrl,
  readDevRunnerToken,
  saveDevRunnerToken,
} from '../connectors/dev-runner'
import { DEV_RUNNER_MARKER_TEXT } from '../../../build/guards'

function memoryStorage() {
  const items = new Map<string, string>()
  return {
    items,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => { items.set(key, value) },
    removeItem: (key: string) => { items.delete(key) },
  }
}

describe('dev-runner connector', () => {
  test('the marker is the text the build guard looks for', () => {
    expect(DEV_RUNNER_MARKER).toBe('nexgile-dev-runner')
    expect(DEV_RUNNER_MARKER).toBe(DEV_RUNNER_MARKER_TEXT)
  })

  test('the WebSocket is the page’s own host at /__dev/runner (wss on https)', () => {
    expect(devRunnerUrl({ protocol: 'http:', host: 'localhost:5180' })).toBe('ws://localhost:5180/__dev/runner')
    expect(devRunnerUrl({ protocol: 'https:', host: 'dev.example:8443' })).toBe('wss://dev.example:8443/__dev/runner')
  })

  test('the connection carries the trimmed token', () => {
    expect(devRunnerConnection('  abc  ', { protocol: 'http:', host: 'localhost:5180' })).toEqual({
      url: 'ws://localhost:5180/__dev/runner',
      token: 'abc',
      label: 'development server',
      kind: 'dev-runner',
    })
  })

  test('the token is kept in the given (session) storage, trimmed, and can be cleared', () => {
    const storage = memoryStorage()
    expect(readDevRunnerToken(storage)).toBeNull()
    saveDevRunnerToken(' t0k3n ', storage)
    expect(storage.items.get(DEV_RUNNER_TOKEN_KEY)).toBe('t0k3n')
    expect(readDevRunnerToken(storage)).toBe('t0k3n')
    clearDevRunnerToken(storage)
    expect(readDevRunnerToken(storage)).toBeNull()
  })

  test('a blank token reads as none, and storage that throws is ignored', () => {
    const storage = memoryStorage()
    storage.items.set(DEV_RUNNER_TOKEN_KEY, '   ')
    expect(readDevRunnerToken(storage)).toBeNull()
    const throwing = { getItem: () => { throw new Error('denied') }, setItem: () => { throw new Error('denied') }, removeItem: () => { throw new Error('denied') } }
    expect(readDevRunnerToken(throwing)).toBeNull()
    expect(() => saveDevRunnerToken('x', throwing)).not.toThrow()
    expect(() => clearDevRunnerToken(throwing)).not.toThrow()
    expect(readDevRunnerToken(null)).toBeNull()
  })
})
