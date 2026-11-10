import { describe, expect, it } from 'bun:test'
import {
  canSwitchProfileMidConversation,
  decideModeProfile,
  getAllModes,
  listedModes,
  matchModesForSlash,
  modeProfileFor,
  normalizeModeProfiles,
  withModeProfile,
  type ModeProfileSettings,
} from '../index.ts'

// MSH-04: profile per mode and `/slug` matching
const A = { slug: 'opus', providerType: 'anthropic' }
const B = { slug: 'opus-fast', providerType: 'anthropic' }
const PI = { slug: 'gpt', providerType: 'pi', piAuthProvider: 'openai' }
const connections = [A, B, PI]

describe('mode profile bindings', () => {
  it('maps renamed built-in slugs and drops invalid entries', () => {
    expect(normalizeModeProfiles({ ask: 'opus', architect: 'gpt', code: '', bad: 3 })).toEqual({ chat: 'opus', plan: 'gpt' })
    // The current slug wins over the legacy one
    expect(normalizeModeProfiles({ chat: 'opus', ask: 'gpt' })).toEqual({ chat: 'opus' })
    expect(normalizeModeProfiles(null)).toEqual({})
    expect(normalizeModeProfiles(['x'])).toEqual({})
  })

  it('reads and writes a mode binding (unset mode = Code)', () => {
    const settings: ModeProfileSettings = { modeProfiles: { ask: 'opus' } }
    expect(modeProfileFor(settings, 'chat')).toBe('opus')
    expect(modeProfileFor(settings, undefined)).toBeUndefined()
    const next = withModeProfile(settings, undefined, 'gpt')
    expect(next?.modeProfiles).toEqual({ chat: 'opus', code: 'gpt' })
    // Nothing to change
    expect(withModeProfile({ modeProfiles: { code: 'gpt' } }, 'code', 'gpt')).toBeNull()
  })
})

describe('decideModeProfile', () => {
  const settings = { modeProfiles: { code: 'opus', plan: 'opus-fast', debug: 'gpt', chat: 'deleted' } }
  const decide = (modeSlug: string, current: typeof A | undefined, conversationStarted = false, extra: object = {}) =>
    decideModeProfile({ settings: { ...settings, ...extra }, modeSlug, current, connections, conversationStarted })

  it('switches to the profile the mode last ran on', () => {
    expect(decide('plan', A)).toEqual({ kind: 'switch', connection: 'opus-fast', from: 'opus' })
    expect(decide('code', B)).toEqual({ kind: 'switch', connection: 'opus', from: 'opus-fast' })
  })

  it('binds the current profile to a mode that has none', () => {
    expect(decide('tester', A)).toEqual({ kind: 'bind', connection: 'opus' })
    expect(decide('tester', undefined)).toEqual({ kind: 'none' })
  })

  it('does nothing when locked across modes', () => {
    expect(decide('plan', A, false, { lockProfileAcrossModes: true })).toEqual({ kind: 'locked' })
    expect(decide('tester', A, false, { lockProfileAcrossModes: true })).toEqual({ kind: 'locked' })
  })

  it('keeps the profile when the mode is already on it, or its profile was deleted', () => {
    expect(decide('code', A)).toEqual({ kind: 'unchanged', connection: 'opus' })
    expect(decide('chat', A)).toEqual({ kind: 'missing', connection: 'deleted' })
  })

  it('moves a started conversation only within its provider', () => {
    expect(decide('plan', A, true)).toEqual({ kind: 'switch', connection: 'opus-fast', from: 'opus' })
    expect(decide('debug', A, true)).toEqual({ kind: 'incompatible', connection: 'gpt', current: 'opus' })
    // Before the first message any profile can be chosen
    expect(decide('debug', A, false)).toEqual({ kind: 'switch', connection: 'gpt', from: 'opus' })
    expect(canSwitchProfileMidConversation(PI, { slug: 'x', providerType: 'pi', piAuthProvider: 'anthropic' })).toBe(false)
    expect(canSwitchProfileMidConversation(undefined, A)).toBe(false)
  })
})

describe('matchModesForSlash', () => {
  const modes = listedModes(getAllModes())

  it('puts Debug first for /deb', () => {
    expect(matchModesForSlash(modes, 'deb')[0]?.slug).toBe('debug')
  })

  it('puts an exact slug first, then prefixes, and matches names', () => {
    const code = matchModesForSlash(modes, 'code').map(mode => mode.slug)
    expect(code[0]).toBe('code')
    expect(code).toEqual(expect.arrayContaining(['code-architect', 'code-reviewer']))
    // By name: "Documentation Writer"-style names that the slug does not resemble
    const byName = matchModesForSlash([{ slug: 'docs-writer', name: 'Documentation Writer' }, { slug: 'dev', name: 'Dev' }], 'writer')
    expect(byName.map(mode => mode.slug)).toEqual(['docs-writer'])
    // Fuzzy: letters in order
    expect(matchModesForSlash(modes, 'tstr').map(mode => mode.slug)).toContain('tester')
  })

  it('keeps every mode in order for a bare /', () => {
    expect(matchModesForSlash(modes, '').map(mode => mode.slug)).toEqual(modes.map(mode => mode.slug))
    expect(matchModesForSlash(modes, 'zzzz')).toEqual([])
  })
})
