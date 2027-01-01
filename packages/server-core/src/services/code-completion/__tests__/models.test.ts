/**
 * Which model suggestions ask (SHW-7). `@nexgile/shared/config` finds its folder when it is loaded, so the cases run in a process with a folder of its own.
 */
import { expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const MODELS = pathToFileURL(join(import.meta.dir, '..', 'models.ts')).href

/** What is picked for each case: `[allowed, chosen]`, the models that the organisation allows (null: every one) and what somebody chose. */
function picked(cases: [string[] | null, unknown][]): unknown[] {
  const dir = mkdtempSync(join(tmpdir(), 'nexgile-typing-models-'))
  try {
    writeFileSync(join(dir, 'config.json'), JSON.stringify({
      workspaces: [], activeWorkspaceId: null, activeSessionId: null, defaultLlmConnection: 'mine',
      llmConnections: [{ slug: 'mine', name: 'Mine', providerType: 'pi_compat', authType: 'none', createdAt: 1, models: ['large', 'middle', 'small'], defaultModel: 'large' }],
    }))
    const script = `
      import { setManagedSettingsProvider } from '@nexgile/shared/managed-settings/runtime'
      import { createCompletionModels } from '${MODELS}'
      const models = createCompletionModels()
      const out = []
      for (const [allowed, chosen] of ${JSON.stringify(cases)}) {
        setManagedSettingsProvider(() => (allowed ? { allowedModels: allowed } : {}))
        out.push(models.pick({ chosen })?.model ?? null)
      }
      console.log('OUT' + JSON.stringify(out))
      process.exit(0)
    `
    const { stdout, stderr } = Bun.spawnSync([process.execPath, '-e', script], { cwd: import.meta.dir, env: { ...process.env, NEXGILE_CONFIG_DIR: dir, HOME: dir } })
    const line = stdout.toString().split('\n').find(one => one.startsWith('OUT'))
    if (!line) throw new Error(stderr.toString())
    return JSON.parse(line.slice(3))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

const MIDDLE = { connection: 'mine', model: 'middle' }

test('the one that somebody chose, or the small one of the connection; and only what the organisation allows, whatever was chosen before', () => {
  expect(picked([
    [null, MIDDLE], [null, null], [null, { connection: 'gone', model: 'middle' }],
    [['large'], MIDDLE], [['large'], null], [['middle'], MIDDLE], [[], MIDDLE], [[], null],
  ])).toEqual(['middle', 'small', 'small', 'large', 'large', 'middle', null, null])
})
