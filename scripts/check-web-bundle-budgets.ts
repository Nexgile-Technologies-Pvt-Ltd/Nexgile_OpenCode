/**
 * Checks the built web app against the bundle budgets in apps/web/quality/budgets.json (WEB-12 step 13). Run after
 * `bun run web:build`:
 *
 *   bun run perf:bundle:web            # table + exit 1 when a budget is exceeded
 *   bun run perf:bundle:web --json     # machine-readable result
 *
 * It reads `apps/web/dist/bundle-report.json`, which the web build writes (WEB-01, `apps/web/build/guards.ts`):
 * - the shell: `index.html`'s entry chunk and its static imports, without FND-08's locale chunk, and their CSS;
 * - the locale chunk the shell loads at start, on its own line (WEB-12 splits the strings: `apps/web/build/locale-split.ts`);
 * - the workspace page: the shell plus the shared app's lazy chunk group (`@/AppRoot`) and the app's locale chunk,
 *   which the page loads before it mounts the app;
 * - the lists of the company map: what each page brings beyond the shell (PRV-6).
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
  /** By the name of the page's module, such as `EntriesPage`. */
  mapPagesInitialJsGzipKb?: Readonly<Record<string, number>>
}

interface Sizes { files: string[]; bytes: number; gzipBytes: number }

/** `apps/web/dist/bundle-report.json` (`BundleReport` of apps/web/build/guards.ts). */
export interface WebBundleReport {
  shell: { js: Sizes; css: Sizes }
  app: { js: Sizes; css: Sizes }
  /** The lists of the company map (PRV-6). */
  mapPages?: Readonly<Record<string, { js: Sizes }>>
  locales: Sizes
  /** The shared app's strings (WEB-12); absent in a report from before the split. */
  appLocales?: Sizes
}

const kb = (bytes: number) => Math.round(bytes / 1024)
const files = (n: number) => `${n} ${n === 1 ? 'file' : 'files'}`

/** Measures `report` against `budgets`. */
export function checkWebBundleBudgets(report: WebBundleReport, budgets: WebBundleBudgets): BudgetCheck[] {
  const { shell, app, locales } = report
  const appLocales = report.appLocales ?? { files: [], bytes: 0, gzipBytes: 0 }
  const localeParts = appLocales.files.length === 0 ? '' : appLocales.files.length === 1 ? ' + its locale chunk' : ` + its ${appLocales.files.length} locale chunks`
  const appParts = `${files(app.js.files.length)} of the app${localeParts}`
  return [
    { id: 'shellInitialJsGzipKb', name: `Shell initial JS, gzip (${files(shell.js.files.length)})`, actual: kb(shell.js.gzipBytes), budget: budgets.shellInitialJsGzipKb, unit: 'KB' },
    { id: 'localeChunkGzipKb', name: `Locale chunk, gzip (${files(locales.files.length)})`, actual: kb(locales.gzipBytes), budget: budgets.localeChunkGzipKb, unit: 'KB' },
    { id: 'shellInitialCssKb', name: `Shell initial CSS (${files(shell.css.files.length)})`, actual: kb(shell.css.bytes), budget: budgets.shellInitialCssKb, unit: 'KB' },
    { id: 'workspaceInitialJsGzipKb', name: `Workspace page initial JS, gzip (shell + ${appParts})`, actual: kb(shell.js.gzipBytes + app.js.gzipBytes + appLocales.gzipBytes), budget: budgets.workspaceInitialJsGzipKb, unit: 'KB' },
    ...Object.entries(budgets.mapPagesInitialJsGzipKb ?? {}).map(([page, budget]) => {
      // a page that is not in the build would be within every budget
      const js = report.mapPages?.[page]?.js ?? { files: [], gzipBytes: Infinity }
      return { id: `mapPagesInitialJsGzipKb.${page}`, name: `Company map, ${page}, initial JS, gzip (${files(js.files.length)} beside the shell)`, actual: kb(js.files.length === 0 ? Infinity : js.gzipBytes), budget, unit: 'KB' as const }
    }),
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
