/**
 * WEB-12 step 13: the web app's bundle budgets (`apps/web/quality/budgets.json`) against the build's
 * `bundle-report.json` (WEB-01).
 */
import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { budgetTable, checkWebBundleBudgets, type WebBundleBudgets, type WebBundleReport } from '../check-web-bundle-budgets'

const KB = 1024
const sizes = (count: number, bytes: number, gzipBytes: number) => ({ files: Array.from({ length: count }, (_, i) => `assets/f${i}.js`), bytes, gzipBytes })

const BUDGETS: WebBundleBudgets = { shellInitialJsGzipKb: 250, localeChunkGzipKb: 160, shellInitialCssKb: 300, workspaceInitialJsGzipKb: 2800 }

function report(over: Partial<WebBundleReport> = {}): WebBundleReport {
  return {
    shell: { js: sizes(4, 900 * KB, 240 * KB), css: sizes(1, 120 * KB, 20 * KB) },
    app: { js: sizes(12, 9000 * KB, 2400 * KB), css: sizes(1, 80 * KB, 12 * KB) },
    locales: sizes(1, 600 * KB, 150 * KB),
    ...over,
  }
}

describe('checkWebBundleBudgets', () => {
  it('within every budget: four lines, all ok, in KB', () => {
    const checks = checkWebBundleBudgets(report(), BUDGETS)
    expect(checks.map(c => [c.id, c.actual, c.budget, c.ok])).toEqual([
      ['shellInitialJsGzipKb', 240, 250, true],
      ['localeChunkGzipKb', 150, 160, true],
      ['shellInitialCssKb', 120, 300, true],
      ['workspaceInitialJsGzipKb', 2640, 2800, true],
    ])
  })

  it('the locale chunk is its own line and not in the shell; the workspace page is the shell plus the app', () => {
    const bigLocale = checkWebBundleBudgets(report({ locales: sizes(1, 900 * KB, 400 * KB) }), BUDGETS)
    expect(bigLocale.find(c => c.id === 'localeChunkGzipKb')!.ok).toBe(false)
    expect(bigLocale.find(c => c.id === 'shellInitialJsGzipKb')!.ok).toBe(true)
    expect(bigLocale.find(c => c.id === 'workspaceInitialJsGzipKb')!.actual).toBe(2640)
  })

  it('the app\'s locale chunk (WEB-12\'s split) counts with the workspace page, not on the locale line', () => {
    const checks = checkWebBundleBudgets(report({ locales: sizes(1, 300 * KB, 80 * KB), appLocales: sizes(1, 500 * KB, 140 * KB) }), BUDGETS)
    expect(checks.find(c => c.id === 'localeChunkGzipKb')!.actual).toBe(80)
    const workspace = checks.find(c => c.id === 'workspaceInitialJsGzipKb')!
    expect(workspace.actual).toBe(240 + 2400 + 140)
    expect(workspace.ok).toBe(true)
    expect(workspace.name).toBe('Workspace page initial JS, gzip (shell + 12 files of the app + its locale chunk)')
  })

  it('a budget exceeded by a single KB fails its line only', () => {
    const checks = checkWebBundleBudgets(report({ shell: { js: sizes(4, 900 * KB, 251 * KB), css: sizes(1, 120 * KB, 20 * KB) } }), BUDGETS)
    expect(checks.filter(c => !c.ok).map(c => c.id)).toEqual(['shellInitialJsGzipKb'])
  })

  it('names the file counts and prints a table with FAIL on the line over its budget', () => {
    const checks = checkWebBundleBudgets(report({ shell: { js: sizes(1, 900 * KB, 300 * KB), css: sizes(2, 120 * KB, 20 * KB) } }), BUDGETS)
    expect(checks[0]!.name).toBe('Shell initial JS, gzip (1 file)')
    expect(checks[2]!.name).toBe('Shell initial CSS (2 files)')
    const lines = budgetTable(checks).split('\n')
    expect(lines).toHaveLength(4)
    expect(lines[0]).toMatch(/^FAIL {2}Shell initial JS, gzip \(1 file\) +300 \/ 250 KB \(120%\)$/)
    expect(lines.slice(1).every(line => line.startsWith('ok  '))).toBe(true)
  })
})

describe('the lists of the company map (PRV-6)', () => {
  const budgets = { ...BUDGETS, mapPagesInitialJsGzipKb: { EntriesPage: 125, QualityPage: 225 } }
  it('each has its own line, and the one that got too large fails alone', () => {
    const checks = checkWebBundleBudgets(report({ mapPages: { EntriesPage: { js: sizes(60, 1900 * KB, 560 * KB) }, QualityPage: { js: sizes(70, 500 * KB, 190 * KB) } } }), budgets)
    expect(checks.slice(4).map(c => [c.id, c.name, c.actual, c.budget, c.ok])).toEqual([
      ['mapPagesInitialJsGzipKb.EntriesPage', 'Company map, EntriesPage, initial JS, gzip (60 files beside the shell)', 560, 125, false],
      ['mapPagesInitialJsGzipKb.QualityPage', 'Company map, QualityPage, initial JS, gzip (70 files beside the shell)', 190, 225, true],
    ])
  })
  it('a page that is not found in the build fails, because nobody measured it', () => {
    expect(checkWebBundleBudgets(report({ mapPages: { QualityPage: { js: sizes(0, 0, 0) } } }), budgets).slice(4).map(c => c.ok)).toEqual([false, false])
  })
})

describe('apps/web/quality/budgets.json', () => {
  const file = JSON.parse(readFileSync(join(import.meta.dir, '../../apps/web/quality/budgets.json'), 'utf-8'))

  it('holds the issue\'s budgets (the locale chunk at start 160 KB, with the strings split: docs/quality.md), and no accessibility targets', () => {
    const { mapPagesInitialJsGzipKb, ...first } = file.bundle
    expect(first).toEqual(BUDGETS)
    expect(mapPagesInitialJsGzipKb).toEqual({ EntriesPage: 125, 'open-entry': 330, NumberAtWork: 240, LeadingFields: 210, MatchOfEntry: 280, DraftsPage: 210, QualityPage: 225, SourcesPage: 170 })
    expect(file.runtime).toEqual({ signInReadyMs: 3000, workspaceComposerReadyMs: 10000, keystrokeToPaintMs: 50 })
    expect(file.accessibility).toBeUndefined()
  })
})
