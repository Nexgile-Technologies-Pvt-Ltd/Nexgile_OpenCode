/**
 * `runners.ts`: whether the stack runs cloud workspaces in runner containers (WEB-04's tests that need a running
 * workspace skip otherwise).
 */
import { describe, expect, it } from 'bun:test'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runnerContainers, runnersModeOf } from '../runners.ts'

describe('runnersModeOf', () => {
  it('reads the value, unquoted, and ignores comments and other keys', () => {
    expect(runnersModeOf('# NEXGILE_DEV_RUNNERS=provider\nA=1\nNEXGILE_DEV_RUNNERS=provider\n')).toBe('provider')
    expect(runnersModeOf('NEXGILE_DEV_RUNNERS="host"')).toBe('host')
    expect(runnersModeOf('NEXGILE_DEV_RUNNERS=\n')).toBeUndefined()
    expect(runnersModeOf('NEXGILE_DEV_RUNNERS_X=provider')).toBeUndefined()
  })
})

describe('runnerContainers', () => {
  function repoWith(envFile: string | null): string {
    const root = mkdtempSync(join(tmpdir(), 'web04-runners-'))
    mkdirSync(join(root, 'infra'))
    if (envFile !== null) writeFileSync(join(root, 'infra', '.env.local'), envFile)
    return root
  }

  it("the process's NEXGILE_DEV_RUNNERS wins over infra/.env.local", () => {
    const root = repoWith('NEXGILE_DEV_RUNNERS=host\n')
    try {
      expect(runnerContainers({ NEXGILE_DEV_RUNNERS: 'provider' }, root)).toBe(true)
      expect(runnerContainers({}, root)).toBe(false)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('reads infra/.env.local, and is host without one', () => {
    const provider = repoWith('NEXGILE_DEV_RUNNERS=provider\n')
    const none = repoWith(null)
    try {
      expect(runnerContainers({}, provider)).toBe(true)
      expect(runnerContainers({}, none)).toBe(false)
    } finally {
      rmSync(provider, { recursive: true, force: true })
      rmSync(none, { recursive: true, force: true })
    }
  })
})
