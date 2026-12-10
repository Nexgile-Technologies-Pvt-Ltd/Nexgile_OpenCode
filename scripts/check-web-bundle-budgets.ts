/**
 * Checks the built web app against the bundle budgets in apps/web/quality/budgets.json (WEB-12 step 13). Run after
 * `bun run web:build`:
 *
 *   bun run perf:bundle:web            # table + exit 1 when a budget is exceeded
 *   bun run perf:bundle:web --json     # machine-readable result
 *
 * It reads `apps/web/dist/bundle-report.json`, which the web build writes (WEB-01, `apps/web/build/guards.ts`):
 * - the shell: `index.html`'s entry chunk and its static imports, without FND-08's locale chunk, and their CSS;
 * - the locale chunks, on their own line;
 * - the workspace page: the shell plus the shared app's lazy chunk group (`@/AppRoot`).
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { BudgetCheck } from './check-bundle-budgets.ts'

export type { BudgetCheck }

export interface WebBundleBudgets {
  shellInitialJsGzipKb: number
  localeChunkGzipKb: number
  shellInitialCssKb: number
  workspaceInitialJsGzipKb: number
}

interface Sizes { files: string[]; bytes: number; gzipBytes: number }

/** `apps/web/dist/bundle-report.json` (`BundleReport` of apps/web/build/guards.ts). */
export interface WebBundleReport {
  shell: { js: Sizes; css: Sizes }
  app: { js: Sizes; css: Sizes }
  locales: Sizes
}

const kb = (bytes: number) => Math.round(bytes / 1024)
const files = (n: number) => `${n} ${n === 1 ? 'file' : 'files'}`

/** Measures `report` against `budgets`. */
export function checkWebBundleBudgets(report: WebBundleReport, budgets: WebBundleBudgets): BudgetCheck[] {
  const { shell, app, locales } = report
  return [
    { id: 'shellInitialJsGzipKb', name: `Shell initial JS, gzip (${files(shell.js.files.length)})`, actual: kb(shell.js.gzipBytes), budget: budgets.shellInitialJsGzipKb, unit: 'KB' },
    { id: 'localeChunkGzipKb', name: `Locale chunk, gzip (${files(locales.files.length)})`, actual: kb(locales.gzipBytes), budget: budgets.localeChunkGzipKb, unit: 'KB' },
    { id: 'shellInitialCssKb', name: `Shell initial CSS (${files(shell.css.files.length)})`, actual: kb(shell.css.bytes), budget: budgets.shellInitialCssKb, unit: 'KB' },
    { id: 'workspaceInitialJsGzipKb', name: `Workspace page initial JS, gzip (shell + ${files(app.js.files.length)} of the app)`, actual: kb(shell.js.gzipBytes + app.js.gzipBytes), budget: budgets.workspaceInitialJsGzipKb, unit: 'KB' },
  ].map(c => ({ ...c, ok: c.actual <= c.budget }))
}

/** The table `perf:bundle` prints, one line a budget. */
export function budgetTable(checks: BudgetCheck[]): string {
  const width = Math.max(...checks.map(c => c.name.length))
  return checks.map((c) => {
    const pct = c.budget > 0 ? ` (${Math.round((c.actual / c.budget) * 100)}%)` : ''
    return `${c.ok ? 'ok  ' : 'FAIL'}  ${c.name.padEnd(width)}  ${String(c.actual).padStart(7)} / ${c.budget} ${c.unit}${pct}`
  }).join('\n')
}

function main() {
  const root = join(import.meta.dir, '..')
  const reportPath = join(root, 'apps/web/dist/bundle-report.json')
  if (!existsSync(reportPath)) {
    console.error('No bundle report in apps/web/dist. Run `bun run web:build` first.')
    process.exit(2)
  }
  const report = JSON.parse(readFileSync(reportPath, 'utf-8')) as WebBundleReport
  const budgets = JSON.parse(readFileSync(join(root, 'apps/web/quality/budgets.json'), 'utf-8')).bundle as WebBundleBudgets
  const checks = checkWebBundleBudgets(report, budgets)
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify(checks, null, 2))
  } else {
    console.log('Web bundle budgets (apps/web/quality/budgets.json)\n')
    console.log(budgetTable(checks))
  }
  const failed = checks.filter(c => !c.ok)
  if (failed.length > 0) {
    console.error(`\n${failed.length} web bundle budget(s) exceeded. See docs/quality.md.`)
    process.exit(1)
  }
}

if (import.meta.main) main()
