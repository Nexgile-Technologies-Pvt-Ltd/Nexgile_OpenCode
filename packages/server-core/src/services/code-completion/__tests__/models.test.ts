/**
 * Which model suggestions ask (SHW-7). `@nexgile/shared/config` finds its folder when it is loaded, so the cases run in a process with a folder of its own.
 */
import { expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const MODELS = pathToFileURL(join(import.meta.dir, '..', 'models.ts')).href

/** Runs it in a process whose folder has one connection with three models. It pushes to `out`. */
function there(what: string): unknown[] {
  const dir = mkdtempSync(join(tmpdir(), 'nexgile-typing-models-'))
  try {
    writeFileSync(join(dir, 'config.json'), JSON.stringify({
      workspaces: [{ id: 'here', name: 'Here', rootPath: join(dir, 'here'), createdAt: 1 }], activeWorkspaceId: null, activeSessionId: null, defaultLlmConnection: 'mine',
      llmConnections: [{ slug: 'mine', name: 'Mine', providerType: 'pi_compat', authType: 'none', createdAt: 1, models: ['large', 'middle', 'small'], defaultModel: 'large' }],
    }))
    const script = `
      const out = []
      ${what}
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

/** What is picked for each case: `[allowed, chosen]`, the models that the organisation allows (null: every one) and what somebody chose. */
const picked = (cases: [string[] | null, unknown][]): unknown[] => there(`
  const { setManagedSettingsProvider } = await import('@nexgile/shared/managed-settings/runtime')
  const models = (await import('${MODELS}')).createCompletionModels()
  for (const [allowed, chosen] of ${JSON.stringify(cases)}) {
    setManagedSettingsProvider(() => (allowed ? { allowedModels: allowed } : {}))
    out.push(models.pick({ chosen })?.model ?? null)
  }
`)

const MIDDLE = { connection: 'mine', model: 'middle' }

test('the one that somebody chose, or the small one of the connection; and only what the organisation allows, whatever was chosen before', () => {
  expect(picked([
    [null, MIDDLE], [null, null], [null, { connection: 'gone', model: 'middle' }],
    [['large'], MIDDLE], [['large'], null], [['middle'], MIDDLE], [[], MIDDLE], [[], null],
  ])).toEqual(['middle', 'small', 'small', 'large', 'large', 'middle', null, null])
})

test('no thinking before an answer that somebody waits for between two letters, and thinking where the caller says so', () => {
  expect(there(`
    const { mock } = await import('bun:test')
    const backend = await import('@nexgile/shared/agent/backend')
    const runtime = await import('../../../sessions/session-manager/runtime')
    runtime.setSessionPlatform({ appRootPath: process.env.HOME, isPackaged: false })
    const agent = { postInit: async () => {}, destroy() {}, queryLlm: async ({ maxTokens, thinking }) => { out.push([maxTokens, thinking ?? null]); return { text: 'Yes' } } }
    mock.module('@nexgile/shared/agent/backend', () => ({ ...backend, createBackendFromConnection: () => agent }))
    const models = (await import('${MODELS}')).createCompletionModels()
    const ask = { model: models.pick({ chosen: null }), person: null, systemPrompt: 's', prompt: 'p', signal: new AbortController().signal, timeoutMs: 1000 }
    await models.ask({ ...ask, maxTokens: 100 })
    await models.ask({ ...ask, maxTokens: 8192, thinks: true })
  `)).toEqual([[100, 'off'], [8192, null]])
})
