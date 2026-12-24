/**
 * #1116: after "Skip for now" (or an editor's "Continue to the workspace") each reload of a cloud workspace without an
 * AI connection, and each link into it, opened the setup again.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { rememberAiSetupSkipped, stateAtStart } from '../ai-setup-skip'

const original = globalThis.localStorage
beforeEach(() => {
  const kept = new Map<string, string>()
  globalThis.localStorage = {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => { kept.set(key, value) },
    removeItem: (key: string) => { kept.delete(key) },
  } as Storage
})
afterEach(() => { globalThis.localStorage = original })

const start = (over: Partial<Parameters<typeof stateAtStart>[0]> = {}) =>
  stateAtStart({ isFullyConfigured: false, providerHost: 'cloud', workspaceId: 'w1', ...over })

describe('what the app opens on without an AI connection', () => {
  test('the setup the first time, the workspace after Skip for now', () => {
    expect(start()).toBe('onboarding')
    rememberAiSetupSkipped('w1')
    expect(start()).toBe('ready')
  })

  test('another workspace has its own setup', () => {
    rememberAiSetupSkipped('w1')
    expect(start({ workspaceId: 'w2' })).toBe('onboarding')
    expect(start({ workspaceId: null })).toBe('onboarding')
  })

  test('the desktop app needs a provider: nothing is skipped there', () => {
    rememberAiSetupSkipped('w1')
    expect(start({ providerHost: 'desktop' })).toBe('onboarding')
    expect(start({ providerHost: 'desktop', isFullyConfigured: true })).toBe('ready')
  })

  test('the app remembers the skip and asks for it at its start', () => {
    const app = readFileSync(join(import.meta.dir, '../../App.tsx'), 'utf8')
    expect(app).toContain("onSkip={providerHost === 'cloud' ? handleOnboardingSkip : undefined}")
    expect(app).toContain('setAppState(stateAtStart(')
  })
})
