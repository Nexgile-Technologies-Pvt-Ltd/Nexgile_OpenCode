/**
 * FND-03: the rules of `bun run check:app-ui-browser` (scripts/check-app-ui-browser.ts), on fixture
 * lists of module ids, and on the build of one small module. The build of the app itself runs in the
 * browser smoke test (packages/app-ui/src/renderer/host/test/mount.browser.test.ts).
 */
import { describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildAppUiBrowserBundle, checkBrowserBundle, findForbiddenModules, formatBrowserCheck, type BrowserBundle } from '../check-app-ui-browser'

describe('findForbiddenModules', () => {
  it.each([
    ['electron', 'electron'],
    ['electron/renderer', 'electron'],
    ['electron-log/renderer', 'electron-log'],
    ['electron-log', 'electron-log'],
    ['@sentry/electron/renderer', '@sentry/electron'],
    ['@sentry/electron', '@sentry/electron'],
    ['ws', 'ws (Node WebSocket library)'],
    ['ws/lib/websocket.js', 'ws (Node WebSocket library)'],
    ['node:fs', 'Node built-in (node:fs)'],
    ['node:worker_threads', 'Node built-in (node:worker_threads)'],
    ['fs', 'Node built-in (fs)'],
    ['fs/promises', 'Node built-in (fs/promises)'],
    ['path', 'Node built-in (path)'],
    ['os', 'Node built-in (os)'],
    ['child_process', 'Node built-in (child_process)'],
    ['crypto', 'Node built-in (crypto)'],
    ['__vite-browser-external', 'Node built-in (replaced by an empty Vite stand-in)'],
    ['__vite-browser-external:fs', 'Node built-in (fs)'],
  ])('reports %p (%s)', (id, rule) => {
    expect(findForbiddenModules([id])).toEqual([{ id, rule }])
  })

  it.each([
    ['node_modules/electron-log/src/renderer/index.js', 'electron-log'],
    ['/home/dev/repo/node_modules/@sentry/electron/esm/renderer/index.js', '@sentry/electron'],
    ['C:\\repo\\node_modules\\ws\\index.js', 'ws (Node WebSocket library)'],
    ['\0node_modules/electron/index.js?commonjs-proxy', 'electron'],
  ])('reports a file inside a forbidden package: %p', (id, rule) => {
    const [finding] = findForbiddenModules([id])
    expect(finding?.rule).toBe(rule)
  })

  it.each([
    '@sentry/react',
    '@sentry/browser',
    'events',
    'apps/electron-docs/x.ts',
    'apps/electron/src/renderer/x.ts',
    'packages/app-ui/src/renderer/host/desktop/crash.ts',
    'node_modules/electron-to-chromium/index.js',
    'node_modules/wsx/index.js',
    'path-browserify',
    'crypto-js',
    'osx-thing',
    'react-dom/client',
    'node_modules/vite/dist/client/env.mjs',
  ])('allows %p', id => {
    expect(findForbiddenModules([id])).toEqual([])
  })

  it('reports each id once, in the order first seen, and keeps the allowed ones out', () => {
    const found = findForbiddenModules(['@sentry/react', 'node:fs', 'events', 'electron-log/renderer', 'node:fs', 'fs/promises', '@sentry/electron/renderer'])
    expect(found.map(f => f.id)).toEqual(['node:fs', 'electron-log/renderer', 'fs/promises', '@sentry/electron/renderer'])
  })

  it('an empty list has no finding', () => {
    expect(findForbiddenModules([])).toEqual([])
  })
})

function bundle(overrides: Partial<BrowserBundle> = {}): BrowserBundle {
  return {
    outDir: '/tmp/out',
    moduleIds: ['packages/app-ui/src/renderer/host/test/entry.tsx', 'node_modules/react/index.js'],
    importers: new Map(),
    externalImports: [],
    files: ['entry.js', 'entry.css'],
    durationMs: 1234,
    ...overrides,
  }
}

describe('checkBrowserBundle', () => {
  it('passes a clean bundle', () => {
    const result = checkBrowserBundle(bundle())
    expect(result.ok).toBe(true)
    expect(result.modules).toBe(2)
    expect(formatBrowserCheck(result, 'entry.tsx')).toContain('  ok: no Electron module, ws or Node built-in in the module graph or the output')
  })

  it('fails on a forbidden module in the graph and names who imported it', () => {
    const result = checkBrowserBundle(bundle({
      moduleIds: ['packages/app-ui/src/renderer/host/test/entry.tsx', 'node_modules/electron-log/src/renderer/index.js'],
      importers: new Map([['electron-log/renderer', ['packages/app-ui/src/renderer/lib/logger.ts', 'packages/app-ui/src/renderer/lib/logger.ts']]]),
    }))
    expect(result.ok).toBe(false)
    expect(result.graphFindings.map(f => f.id)).toEqual(['node_modules/electron-log/src/renderer/index.js', 'electron-log/renderer'])
    expect(result.graphFindings[1]!.importers).toEqual(['packages/app-ui/src/renderer/lib/logger.ts'])
    const lines = formatBrowserCheck(result, 'entry.tsx')
    expect(lines).toContain('  FAIL  electron-log/renderer  (electron-log)')
    expect(lines).toContain('          imported by packages/app-ui/src/renderer/lib/logger.ts')
  })

  it('fails on a Node built-in Vite replaced with its empty stand-in', () => {
    const result = checkBrowserBundle(bundle({ moduleIds: ['__vite-browser-external'], importers: new Map([['fs', ['packages/shared/src/x.ts']]]) }))
    expect(result.ok).toBe(false)
    expect(result.graphFindings.map(f => f.rule)).toEqual(['Node built-in (replaced by an empty Vite stand-in)', 'Node built-in (fs)'])
  })

  it('fails when a built file still imports a forbidden module from outside the bundle', () => {
    const result = checkBrowserBundle(bundle({ externalImports: [{ file: 'AppRoot-abc.js', id: 'electron' }, { file: 'entry.js', id: 'https://cdn.example.test/x.js' }] }))
    expect(result.ok).toBe(false)
    expect(result.outputFindings).toEqual([{ file: 'AppRoot-abc.js', id: 'electron', rule: 'electron' }])
    expect(formatBrowserCheck(result, 'entry.tsx')).toContain('  FAIL  AppRoot-abc.js imports electron  (electron)')
  })

  it('a require() inside a try/catch counts as an import: the bundler puts what it names into the bundle', async () => {
    const outDir = mkdtempSync(join(tmpdir(), 'nexgile-browser-check-test-'))
    try {
      const result = checkBrowserBundle(await buildAppUiBrowserBundle({ entry: join(import.meta.dir, 'fixtures/browser-entry/optional-require.ts'), outDir }))
      expect(result.ok).toBe(false)
      expect(result.graphFindings.find(f => f.id === 'electron-log/main')).toEqual({
        id: 'electron-log/main',
        rule: 'electron-log',
        importers: ['scripts/__tests__/fixtures/browser-entry/optional-require.ts'],
      })
    } finally {
      rmSync(outDir, { recursive: true, force: true })
    }
  }, 120_000)
})
