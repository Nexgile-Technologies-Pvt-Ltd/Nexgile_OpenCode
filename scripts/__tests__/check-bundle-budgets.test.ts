import { afterEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checkBundleBudgets, initialAssets, type BundleBudgets } from '../check-bundle-budgets'

const BUDGETS: BundleBudgets = {
  rendererInitialJsKb: 10,
  rendererInitialJsGzipKb: 10,
  rendererInitialCssKb: 10,
  mainProcessKb: 10,
  preloadKb: 10,
  lazyOnly: [{ name: 'Editor', marker: 'MonacoEnvironment' }],
}

let dir: string | null = null
afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }); dir = null })

function makeDist(files: Record<string, string>): string {
  dir = mkdtempSync(join(tmpdir(), 'bundle-budgets-'))
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(join(dir, path, '..'), { recursive: true })
    writeFileSync(join(dir, path), body)
  }
  return dir
}

const INDEX = `<html><head>
<script>window.x = 1</script>
<script type="module" crossorigin src="./assets/main.js"></script>
<link rel="modulepreload" crossorigin href="./assets/vendor.js">
<link rel="stylesheet" crossorigin href="./assets/index.css">
<link rel="icon" href="./favicon.png">
</head></html>`

describe('initialAssets', () => {
  it('lists the module script, modulepreloads and stylesheets, not inline scripts or icons', () => {
    expect(initialAssets(INDEX)).toEqual({ scripts: ['assets/main.js', 'assets/vendor.js'], styles: ['assets/index.css'] })
  })

  it('reads the real build when present', () => {
    const path = join(import.meta.dir, '../../apps/electron/dist/renderer/index.html')
    let html = ''
    try { html = readFileSync(path, 'utf-8') } catch { return }
    expect(initialAssets(html).scripts.length).toBeGreaterThan(0)
  })
})

describe('checkBundleBudgets', () => {
  it('passes within budget and fails over it', () => {
    const dist = makeDist({
      'renderer/index.html': INDEX,
      'renderer/assets/main.js': 'x'.repeat(4 * 1024),
      'renderer/assets/vendor.js': 'y'.repeat(4 * 1024),
      'renderer/assets/index.css': 'body{}',
      'renderer/assets/Workbench.js': 'self.MonacoEnvironment = {}',
      'main.cjs': 'z'.repeat(20 * 1024),
      'bootstrap-preload.cjs': '1',
    })
    const checks = checkBundleBudgets(dist, BUDGETS)
    const byName = (prefix: string) => checks.find(c => c.name.startsWith(prefix))!
    expect(byName('Renderer initial JS (2 files)')).toMatchObject({ actual: 8, ok: true })
    expect(byName('Main process')).toMatchObject({ actual: 20, ok: false })
    expect(byName('Editor stays out')).toMatchObject({ actual: 0, ok: true })
  })

  it("keys every check by its budget's name, so reports can match runs whose file counts differ", () => {
    const dist = makeDist({
      'renderer/index.html': INDEX,
      'renderer/assets/main.js': '',
      'renderer/assets/vendor.js': '',
      'renderer/assets/index.css': '',
      'main.cjs': '',
      'bootstrap-preload.cjs': '',
    })
    expect(checkBundleBudgets(dist, BUDGETS).map(c => c.id)).toEqual(['rendererInitialJsKb', 'rendererInitialJsGzipKb', 'rendererInitialCssKb', 'mainProcessKb', 'preloadKb', 'lazyOnly:MonacoEnvironment'])
  })

  it('fails when a lazy-only module is in startup code', () => {
    const dist = makeDist({
      'renderer/index.html': INDEX,
      'renderer/assets/main.js': 'import "./vendor.js"',
      'renderer/assets/vendor.js': 'self.MonacoEnvironment = {}',
      'renderer/assets/index.css': '',
      'main.cjs': '',
      'bootstrap-preload.cjs': '',
    })
    expect(checkBundleBudgets(dist, BUDGETS).find(c => c.name === 'Editor stays out of startup code')).toMatchObject({ actual: 1, ok: false })
  })
})
