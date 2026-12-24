/**
 * The agent's source_test writes 'error', 'disconnected' or 'unknown' as a source's connection. Read as they were, the
 * platform's list of a workspace's sources left the source out, since its schema has other words, and the checks for
 * 'failed' did not see it (#1123).
 */
import { afterEach, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { loadSourceConfig, loadWorkspaceSources } from '../storage.ts'

const root = mkdtempSync(join(tmpdir(), 'tested-status-'))
afterEach(() => rmSync(root, { recursive: true, force: true }))

test('a source the agent tested is read in the words of the app', () => {
  const words = { error: 'failed', disconnected: 'failed', unknown: 'untested', connected: 'connected', needs_auth: 'needs_auth', local_disabled: 'local_disabled' }
  for (const written of Object.keys(words)) {
    const dir = join(root, 'sources', written.replace('_', '-'))
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'config.json'), JSON.stringify({
      id: written, name: written, slug: written.replace('_', '-'), enabled: true, provider: 'coral', type: 'mcp', connectionStatus: written,
      mcp: { transport: 'http', url: 'https://mcp.coral-mobile.test/mcp', authType: 'oauth' },
    }))
  }
  for (const [written, read] of Object.entries(words)) expect(loadSourceConfig(root, written.replace('_', '-'))?.connectionStatus as string).toBe(read)
  const loaded = Object.fromEntries(loadWorkspaceSources(root).map(s => [s.config.id, s.config.connectionStatus as string]))
  expect(loaded).toEqual(words)
})
