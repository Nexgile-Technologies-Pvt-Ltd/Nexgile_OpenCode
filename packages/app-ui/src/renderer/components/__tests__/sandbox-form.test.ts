import { describe, expect, test } from 'bun:test'
import { sandboxFormState } from '../sandbox-form'
import type { SandboxSettingsView } from '../../../shared/types'

const base: SandboxSettingsView = { enabled: true, network: 'limited', allowedDomains: ['github.com', 'pypi.org'], mcpServers: true, requireSandbox: true }
const cloud: SandboxSettingsView = { ...base, locked: true, lockedFields: ['enabled', 'requireSandbox', 'mcpServers'] }

describe('Settings > App > Sandbox in the cloud (#1255)', () => {
  test('a list of the person\'s own names what the workspace does not allow, and offers the workspace\'s list again', () => {
    const state = sandboxFormState({ ...cloud, allowedDomains: ['github.com'], ownList: true, notInEffect: ['example.org', '*.example.org'] })
    expect(state.notInEffect).toEqual(['example.org', '*.example.org'])
    expect(state.noNetwork).toBe(false)
    expect(state.canUseWorkspaceList).toBe(true)
  })

  test('when nothing of the person\'s list is in effect the form says that commands have no network', () => {
    const state = sandboxFormState({ ...cloud, allowedDomains: [], ownList: true, notInEffect: ['example.org'] })
    expect(state.noNetwork).toBe(true)
    expect(state.canUseWorkspaceList).toBe(true)
    // Blocked says so itself
    expect(sandboxFormState({ ...cloud, network: 'blocked', allowedDomains: [], ownList: true, notInEffect: [] }).noNetwork).toBe(false)
  })

  test('with the workspace\'s whole list there is nothing to say or to go back to', () => {
    expect(sandboxFormState(cloud)).toMatchObject({ notInEffect: [], noNetwork: false, canUseWorkspaceList: false })
  })

  test('on the desktop nothing is said: an empty list is the person\'s business', () => {
    expect(sandboxFormState(base)).toEqual({ notInEffect: [], noNetwork: false, canUseWorkspaceList: false })
    expect(sandboxFormState({ ...base, allowedDomains: [], locked: false, lockedFields: [] }).noNetwork).toBe(false)
    // A field of the cloud's in an answer that is not locked changes nothing
    expect(sandboxFormState({ ...base, allowedDomains: [], ownList: true, notInEffect: ['example.org'] })).toEqual({ notInEffect: [], noNetwork: false, canUseWorkspaceList: false })
  })
})
