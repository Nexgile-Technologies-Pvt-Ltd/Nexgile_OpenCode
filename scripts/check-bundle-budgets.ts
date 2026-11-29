/**
 * Checks the built desktop app against the bundle budgets in apps/electron/quality/budgets.json
 * (issue #92). Run after `bun run electron:build`:
 *
 *   bun run perf:bundle            # table + exit 1 when a budget is exceeded
 *   bun run perf:bundle --json     # machine-readable result
 *
 * "Initial" renderer code is what index.html loads before first paint: its module script, the
 * modulepreload links (Vite lists every static dependency there) and its stylesheets. Lazy chunks
 * (the code editor, language grammars, workers) are not counted, but `lazyOnly` markers must not
 * appear in initial code, so a stray static import can't pull them into startup.
 */
import { existsSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'

export interface BundleBudgets {
  rendererInitialJsKb: number
  rendererInitialJsGzipKb: number
  rendererInitialCssKb: number
  mainProcessKb: number
  preloadKb: number
  lazyOnly: { name: string; marker: string }[]
}

export interface BudgetCheck {
  /** Stable key (the budget's name in budgets.json, or `lazyOnly:<marker>`), so reports can match runs. */
  id: string
  name: string
  actual: number
  budget: number
  unit: string
  ok: boolean
}

/** Assets index.html loads up front, split into scripts and stylesheets (paths relative to the renderer dir). */
export function initialAssets(indexHtml: string): { scripts: string[]; styles: string[] } {
  const scripts = new Set<string>()
  const styles = new Set<string>()
  for (const tag of indexHtml.match(/<(?:script|link)\b[^>]*>/g) ?? []) {
    const url = /\b(?:src|href)="([^"]+)"/.exec(tag)?.[1]
    if (!url || /^(?:https?:|data:)/.test(url)) continue
    const path = url.replace(/^\.?\//, '')
    if (tag.startsWith('<script') && /type="module"/.test(tag)) scripts.add(path)
    else if (/rel="modulepreload"/.test(tag)) scripts.add(path)
    else if (/rel="stylesheet"/.test(tag)) styles.add(path)
  }
  return { scripts: [...scripts], styles: [...styles] }
}

const kb = (bytes: number) => Math.round(bytes / 1024)

/** Measures `distDir` (apps/electron/dist) against `budgets`. */
export function checkBundleBudgets(distDir: string, budgets: BundleBudgets): BudgetCheck[] {
  const rendererDir = join(distDir, 'renderer')
  const { scripts, styles } = initialAssets(readFileSync(join(rendererDir, 'index.html'), 'utf-8'))
  const scriptBodies = scripts.map(p => readFileSync(join(rendererDir, p)))
  const jsBytes = scriptBodies.reduce((n, b) => n + b.length, 0)
  const jsGzipBytes = scriptBodies.reduce((n, b) => n + gzipSync(b, { level: 6 }).length, 0)
  const cssBytes = styles.reduce((n, p) => n + statSync(join(rendererDir, p)).size, 0)
  const size = (file: string) => (existsSync(join(distDir, file)) ? statSync(join(distDir, file)).size : 0)

  const checks: BudgetCheck[] = [
    { id: 'rendererInitialJsKb', name: `Renderer initial JS (${scripts.length} files)`, actual: kb(jsBytes), budget: budgets.rendererInitialJsKb, unit: 'KB', ok: false },
    { id: 'rendererInitialJsGzipKb', name: 'Renderer initial JS, gzip', actual: kb(jsGzipBytes), budget: budgets.rendererInitialJsGzipKb, unit: 'KB', ok: false },
    { id: 'rendererInitialCssKb', name: `Renderer initial CSS (${styles.length} files)`, actual: kb(cssBytes), budget: budgets.rendererInitialCssKb, unit: 'KB', ok: false },
    { id: 'mainProcessKb', name: 'Main process (main.cjs)', actual: kb(size('main.cjs')), budget: budgets.mainProcessKb, unit: 'KB', ok: false },
    { id: 'preloadKb', name: 'Preload (bootstrap-preload.cjs)', actual: kb(size('bootstrap-preload.cjs')), budget: budgets.preloadKb, unit: 'KB', ok: false },
  ].map(c => ({ ...c, ok: c.actual <= c.budget }))

  const initialText = scriptBodies.map(b => b.toString('utf-8'))
  for (const { name, marker } of budgets.lazyOnly) {
    const found = initialText.filter(text => text.includes(marker)).length
    checks.push({ id: `lazyOnly:${marker}`, name: `${name} stays out of startup code`, actual: found, budget: 0, unit: 'files', ok: found === 0 })
  }
  return checks
}

function main() {
  const root = join(import.meta.dir, '..')
  const distDir = join(root, 'apps/electron/dist')
  if (!existsSync(join(distDir, 'renderer/index.html'))) {
    console.error('No build found in apps/electron/dist. Run `bun run electron:build` first.')
    process.exit(2)
  }
  const budgets = JSON.parse(readFileSync(join(root, 'apps/electron/quality/budgets.json'), 'utf-8')).bundle as BundleBudgets
  const checks = checkBundleBudgets(distDir, budgets)
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify(checks, null, 2))
  } else {
    const width = Math.max(...checks.map(c => c.name.length))
    console.log('Bundle budgets (apps/electron/quality/budgets.json)\n')
    for (const c of checks) {
      const pct = c.budget > 0 ? ` (${Math.round((c.actual / c.budget) * 100)}%)` : ''
      console.log(`${c.ok ? 'ok  ' : 'FAIL'}  ${c.name.padEnd(width)}  ${String(c.actual).padStart(7)} / ${c.budget} ${c.unit}${pct}`)
    }
  }
  const failed = checks.filter(c => !c.ok)
  if (failed.length > 0) {
    console.error(`\n${failed.length} bundle budget(s) exceeded. See docs/quality.md.`)
    process.exit(1)
  }
}

if (import.meta.main) main()
