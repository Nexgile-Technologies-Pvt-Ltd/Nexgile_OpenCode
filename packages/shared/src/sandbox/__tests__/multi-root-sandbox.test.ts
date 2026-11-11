/**
 * Multi-root sessions (E2-10): the session sandbox (issue #11) keeps the session's extra folders
 * writable, like its working directory, for Pi's bash and for the Claude SDK's Bash.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SessionSandbox } from '../session-sandbox.ts'
import { planClaudeSdkSandbox } from '../claude-sdk.ts'
import { normalizeSandboxSettings } from '../settings.ts'
import { persistentFoldersKey, persistentToolsKey } from '../../agent/claude-agent/persistent-query.ts'

let base: string
let work: string
let extra: string

beforeAll(() => {
  base = mkdtempSync(join(tmpdir(), 'multi-root-sandbox-'))
  work = join(base, 'work')
  extra = join(base, 'extra')
  mkdirSync(work)
  mkdirSync(extra)
})

afterAll(() => {
  rmSync(base, { recursive: true, force: true })
})

describe('session sandbox with extra folders', () => {
  it('keeps the extra folders writable, read when asked (so changes apply to the next command)', () => {
    let dirs: string[] = []
    const sandbox = new SessionSandbox({ sessionId: 's', homeDir: join(base, 'home'), additionalDirectories: () => dirs })
    expect(sandbox.pathPolicy(work).writable).toEqual([work])
    dirs = [extra, join(base, 'missing')]
    expect(sandbox.pathPolicy(work).writable).toEqual([work, extra])
  })

  it('gives the Claude SDK sandbox every session folder to write in', async () => {
    const sandbox = new SessionSandbox({ sessionId: 's', homeDir: join(base, 'home') })
    const plan = await planClaudeSdkSandbox(
      { getEgressProxyPort: async () => 1, pathPolicy: (cwd) => sandbox.pathPolicy(cwd) },
      [work, extra],
      normalizeSandboxSettings({ enabled: true, network: 'open' }),
      { kind: 'bwrap', supportsLimitedNetwork: true, claudeSdk: { supported: true } },
    )
    expect(plan.sandbox?.filesystem?.allowWrite).toEqual(expect.arrayContaining([work, extra]))
  })

  it('restarts the Claude query only when the folders change', () => {
    const a = persistentFoldersKey({ additionalDirectories: [extra] })
    expect(persistentFoldersKey({ additionalDirectories: [extra] })).toBe(a)
    expect(persistentFoldersKey({})).not.toBe(a)
    expect(persistentFoldersKey({ additionalDirectories: [extra], sandbox: { enabled: true, filesystem: { allowWrite: [work] } } })).not.toBe(a)
  })

  it('restarts the Claude query when the mode offers other tools (MSH-01)', () => {
    const code = persistentToolsKey({ disallowedTools: ['Skill', 'AskUserQuestion'] })
    expect(persistentToolsKey({ disallowedTools: ['AskUserQuestion', 'Skill'] })).toBe(code)
    expect(persistentToolsKey({ disallowedTools: ['Skill', 'AskUserQuestion', 'Write', 'Bash'] })).not.toBe(code)
  })
})
