/**
 * The agent's source tools find a source's stored sign-in in a workspace that keeps its data in `<folder>/.nexgile`
 * (each cloud workspace, and each one made on the desktop since that layout): the credentials are stored under the
 * folder's name, not under `.nexgile`. source_test called a source that works disconnected, and source_oauth_trigger
 * asked for a sign-in that was there (#1123).
 */
import { afterEach, expect, spyOn, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { handleSourceOAuthTrigger } from '@nexgile/session-tools-core'
import { getSourceCredentialManager } from '../../sources/index.ts'
import type { LoadedSource } from '../../sources/types.ts'
import { createClaudeContext } from '../claude-context.ts'

const folder = mkdtempSync(join(tmpdir(), 'claude-context-'))
const root = join(folder, 'cloud', '.nexgile')
const spies: Array<{ mockRestore(): void }> = []

afterEach(() => {
  for (const spy of spies.splice(0)) spy.mockRestore()
  rmSync(folder, { recursive: true, force: true })
})

test('the stored token of a source is found in a workspace whose data is in .nexgile', async () => {
  const dir = join(root, 'sources', 'handbook')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'config.json'), JSON.stringify({
    id: 'handbook_1', name: 'Handbook', slug: 'handbook', enabled: true, provider: 'coral', type: 'mcp', isAuthenticated: true,
    mcp: { transport: 'http', url: 'https://mcp.coral-mobile.test/mcp', authType: 'oauth' },
  }))
  const asked: string[] = []
  const manager = getSourceCredentialManager()
  const stored = async (source: LoadedSource) => {
    asked.push(source.workspaceId)
    return source.workspaceId === 'cloud' ? 'token' : null
  }
  spies.push(spyOn(manager, 'getToken').mockImplementation(stored), spyOn(manager, 'refresh').mockImplementation(stored))
  const signIns: unknown[] = []
  const ctx = createClaudeContext({ sessionId: 's1', workspacePath: root, workspaceId: 'cloud', onPlanSubmitted: () => {}, onAuthRequest: request => { signIns.push(request) } })

  const answer = await handleSourceOAuthTrigger(ctx, { sourceSlug: 'handbook' })

  expect(JSON.stringify(answer)).toContain('has been refreshed successfully')
  expect(signIns).toEqual([])
  const config = ctx.loadSourceConfig('handbook')!
  // As source_test builds it: from the path's last part
  const source = { config, folderPath: dir, workspaceRootPath: root, workspaceId: '.nexgile' }
  expect(await ctx.credentialManager!.getToken(source)).toBe('token')
  expect(await ctx.credentialManager!.hasValidCredentials(source)).toBe(true)
  expect(asked).toEqual(['cloud', 'cloud', 'cloud'])
})
