/**
 * FND-05 (#440): where the headless server reads the agent files from. The option wins, then
 * NEXGILE_BUNDLED_ASSETS_ROOT, then the agent-resources package; an empty value counts as unset.
 */
import { afterEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AGENT_RESOURCES_ROOT } from '@nexgile/agent-resources'
import { setBundledAssetsRoot } from '@nexgile/shared/utils'
import { missingAgentResourcesWarning, resolveBundledAssetsRoot } from '../headless-start.ts'

describe('resolveBundledAssetsRoot', () => {
  it('takes the option first', async () => {
    expect(await resolveBundledAssetsRoot('/opt/app/dist', { NEXGILE_BUNDLED_ASSETS_ROOT: '/elsewhere' })).toBe('/opt/app/dist')
  })

  it('takes NEXGILE_BUNDLED_ASSETS_ROOT without an option', async () => {
    expect(await resolveBundledAssetsRoot(undefined, { NEXGILE_BUNDLED_ASSETS_ROOT: '/srv/agent-resources' })).toBe('/srv/agent-resources')
  })

  it('falls back to the agent-resources package when neither is set', async () => {
    const root = await resolveBundledAssetsRoot(undefined, {})
    expect(root).toBe(AGENT_RESOURCES_ROOT)
    expect(existsSync(join(root, 'resources', 'docs'))).toBe(true)
    expect(existsSync(join(root, 'resources', 'config-defaults.json'))).toBe(true)
  })

  it('treats an empty option or variable as unset', async () => {
    expect(await resolveBundledAssetsRoot('', { NEXGILE_BUNDLED_ASSETS_ROOT: '' })).toBe(AGENT_RESOURCES_ROOT)
    expect(await resolveBundledAssetsRoot('', { NEXGILE_BUNDLED_ASSETS_ROOT: '/srv/x' })).toBe('/srv/x')
  })
})

describe('missingAgentResourcesWarning', () => {
  const cwd = process.cwd()
  afterEach(() => {
    process.chdir(cwd)
    setBundledAssetsRoot('')
  })

  it('says nothing when the root holds the agent files', () => {
    setBundledAssetsRoot(AGENT_RESOURCES_ROOT)
    expect(missingAgentResourcesWarning(AGENT_RESOURCES_ROOT)).toBeUndefined()
  })

  it('names the folder and the variable when the root is still apps/electron', () => {
    // A working directory with no resources/ of its own, so only the root can answer
    const empty = mkdtempSync(join(tmpdir(), 'assets-root-'))
    try {
      process.chdir(empty)
      const old = join(AGENT_RESOURCES_ROOT, '..', '..', 'apps', 'electron')
      setBundledAssetsRoot(old)
      const warning = missingAgentResourcesWarning(old)
      expect(warning).toContain(join(old, 'resources'))
      expect(warning).toContain('NEXGILE_BUNDLED_ASSETS_ROOT')
      expect(warning).toContain('packages/agent-resources')
    } finally {
      process.chdir(cwd)
      rmSync(empty, { recursive: true, force: true })
    }
  })
})
