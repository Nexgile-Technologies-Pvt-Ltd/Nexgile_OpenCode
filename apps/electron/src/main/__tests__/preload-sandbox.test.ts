/**
 * The main window runs with `sandbox: true` (issue #9). A sandboxed preload can
 * only load `electron` (and a few browser-safe modules), so the bundled preloads
 * must not require Node built-ins or packages at load time.
 */
import { describe, expect, it } from 'bun:test'
import { mkdtempSync, readFileSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'

const ROOT = join(import.meta.dir, '..', '..', '..', '..', '..')
// `ws` is only required lazily for self-signed TLS from Node and falls back to the
// browser WebSocket when it cannot load (WsRpcClient.createWebSocket).
const ALLOWED = new Set(['electron', 'ws'])

function bundleRequires(entry: string): string[] {
  const out = join(mkdtempSync(join(tmpdir(), 'nexgile-preload-')), 'preload.cjs')
  // Same flags as scripts/electron-build-preload.ts
  const run = Bun.spawnSync(['bun', 'run', 'esbuild', entry, '--bundle', '--platform=node', '--format=cjs', `--outfile=${out}`, '--external:electron', '--external:ws', '--log-level=error'], { cwd: ROOT, stdout: 'pipe', stderr: 'pipe' })
  if (run.exitCode !== 0) throw new Error(run.stderr.toString())
  const code = readFileSync(out, 'utf-8')
  return [...new Set([...code.matchAll(/\brequire\("([^"]+)"\)/g)].map(m => m[1]!))]
}

describe('sandboxed preloads', () => {
  for (const entry of ['apps/electron/src/preload/bootstrap.ts', 'apps/electron/src/preload/browser-toolbar.ts']) {
    it(`${entry} needs nothing a sandboxed preload cannot load`, () => {
      const requires = bundleRequires(entry)
      expect(requires.filter(name => !ALLOWED.has(name))).toEqual([])
    }, 60_000)
  }

  it('the main window and the browser toolbar are created sandboxed', () => {
    const windowManager = readFileSync(join(ROOT, 'apps/electron/src/main/window-manager.ts'), 'utf-8')
    const prefs = windowManager.slice(windowManager.indexOf("preload: join(__dirname, 'bootstrap-preload.cjs')"))
    expect(prefs.slice(0, 600)).toMatch(/sandbox: true/)
    const panes = readFileSync(join(ROOT, 'apps/electron/src/main/browser-pane-manager.ts'), 'utf-8')
    expect(panes).not.toMatch(/sandbox: false/)
  })
})
