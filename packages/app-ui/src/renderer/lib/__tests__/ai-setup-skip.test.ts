/**
 * #1116: after "Skip for now" (or an editor's "Continue to the workspace") each reload of a cloud workspace without an
 * AI connection, and each link into it, opened the setup again.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ASK_AGAIN_MS, askSetupNeeds, rememberAiSetupSkipped, stateAtStart } from '../ai-setup-skip'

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
    expect(app).toContain('await askSetupNeeds(() => window.electronAPI.getSetupNeeds(), providerHost)')
  })
})

describe('the connection breaks while the app opens', () => {
  const NEEDS = { needsBillingConfig: false, needsCredentials: false, isFullyConfigured: true }
  /** A workspace that answers after so many questions, and the pauses between them. */
  const asked = (after: number) => {
    const waited: number[] = []
    let questions = 0
    const ask = async () => {
      if (questions++ < after) throw new Error('The connection to the workspace was interrupted. Try again in a moment.')
      return NEEDS
    }
    return { ask, waited, wait: async (ms: number) => { waited.push(ms) } }
  }

  test('a cloud workspace is asked again, and what it says counts', async () => {
    for (const after of [0, 1, ASK_AGAIN_MS.length]) {
      const { ask, wait, waited } = asked(after)
      expect(await askSetupNeeds(ask, 'cloud', wait)).toEqual(NEEDS)
      expect(waited).toEqual(ASK_AGAIN_MS.slice(0, after))
    }
  })

  test('one that never answers is not taken for one without a provider', async () => {
    const { ask, wait } = asked(100)
    expect(await askSetupNeeds(ask, 'cloud', wait)).toBeNull()
  })

  test('the desktop app asks itself once: a failure there opens the setup, as before', async () => {
    const { ask, wait, waited } = asked(1)
    await expect(askSetupNeeds(ask, 'desktop', wait)).rejects.toThrow('interrupted')
    expect(waited).toEqual([])
  })
})
