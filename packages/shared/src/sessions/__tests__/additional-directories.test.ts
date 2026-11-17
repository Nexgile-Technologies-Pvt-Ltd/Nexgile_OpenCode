import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import type { StoredSession } from '../types.ts'
import { getSessionFilePath, listSessions, loadSession, saveSession } from '../storage.ts'

// Multi-root sessions (E2-10): the extra folders are saved with the session and survive a restart.
describe('session extra folders persistence', () => {
  let workspaceRoot: string

  beforeEach(() => {
    workspaceRoot = mkdtempSync(join(tmpdir(), 'multi-root-session-'))
    mkdirSync(workspaceRoot, { recursive: true })
  })

  afterEach(() => {
    rmSync(workspaceRoot, { recursive: true, force: true })
  })

  it('writes them to the header (home-relative) and reads them back', async () => {
    const inHome = join(homedir(), 'projects', 'api')
    const elsewhere = join(tmpdir(), 'web')
    const session = {
      id: 'multi-root-1',
      workspaceRootPath: workspaceRoot,
      createdAt: 1000,
      lastUsedAt: 1000,
      workingDirectory: join(homedir(), 'projects', 'app'),
      additionalDirectories: [inHome, elsewhere],
      messages: [],
      tokenUsage: { inputTokens: 0, outputTokens: 0, totalTokens: 0, contextTokens: 0, costUsd: 0 },
    } as StoredSession
    await saveSession(session)

    const header = JSON.parse(readFileSync(getSessionFilePath(workspaceRoot, 'multi-root-1'), 'utf8').split('\n')[0]!)
    // toPortablePath keeps the native separators after `~/` (`~/projects\api` on Windows)
    expect(header.additionalDirectories[0].replaceAll('\\', '/')).toBe('~/projects/api')

    expect(loadSession(workspaceRoot, 'multi-root-1')?.additionalDirectories).toEqual([inHome, elsewhere])
    expect(listSessions(workspaceRoot).find(s => s.id === 'multi-root-1')?.additionalDirectories).toEqual([inHome, elsewhere])
  })

  it('leaves sessions without extra folders as they were', async () => {
    await saveSession({
      id: 'single-root',
      workspaceRootPath: workspaceRoot,
      createdAt: 1,
      lastUsedAt: 1,
      messages: [],
      tokenUsage: { inputTokens: 0, outputTokens: 0, totalTokens: 0, contextTokens: 0, costUsd: 0 },
    } as StoredSession)
    const header = JSON.parse(readFileSync(getSessionFilePath(workspaceRoot, 'single-root'), 'utf8').split('\n')[0]!)
    expect('additionalDirectories' in header).toBe(false)
    expect(loadSession(workspaceRoot, 'single-root')?.additionalDirectories).toBeUndefined()
  })
})
