/**
 * FND-08: `bun run lint:i18n:coverage` (scripts/check-i18n-coverage.ts) scans
 * the new products' folders, reports a missing key with its file, and skips
 * folders that do not exist yet.
 */
import { afterEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { checkI18nCoverage, SCAN_DIRS } from '../check-i18n-coverage'

const ROOT = resolve(import.meta.dir, '..', '..')

const NEW_PRODUCT_DIRS = [
  'apps/web/src',
  'apps/platform-api/src',
  'apps/cloud-runner/src',
  'packages/platform-client/src',
  'packages/spec-model/src',
  'packages/browser-host/src',
  'packages/spec-editor/src',
]

let roots: string[] = []
afterEach(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true })
  roots = []
})

function fixture(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'i18n-coverage-'))
  roots.push(root)
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), content)
  }
  return root
}

describe('i18n coverage over the new folders', () => {
  it('scans the desktop folders, the protocol package and every new product folder', () => {
    for (const dir of ['apps/electron/src', 'packages/app-ui/src', 'packages/shared/src', 'packages/protocol/src', 'packages/ui/src', ...NEW_PRODUCT_DIRS]) {
      expect(SCAN_DIRS).toContain(dir)
    }
  })

  it("reports t('web.missing.key') in a file under apps/web/src with the key, file and line", () => {
    const root = fixture({
      'apps/web/src/pages/Home.tsx': "export function Home() {\n  return <h1>{t('web.present')}</h1>\n}\nconst x = t('web.missing.key')\n",
    })
    const result = checkI18nCoverage(root, ['apps/web/src'], ['web.present'])
    expect(result.scannedDirs).toEqual(['apps/web/src'])
    expect(result.totalRefs).toBe(2)
    expect(result.missing).toEqual([
      { key: 'web.missing.key', file: join(root, 'apps/web/src/pages/Home.tsx'), line: 4 },
    ])
  })

  it('skips a folder that does not exist (or is a file) without an error', () => {
    const root = fixture({ 'apps/web/src/a.ts': "t('web.a')", 'packages/spec-editor/src': 'not a folder' })
    const result = checkI18nCoverage(root, ['apps/web/src', 'apps/platform-api/src', 'packages/spec-editor/src'], ['web.a'])
    expect(result.scannedDirs).toEqual(['apps/web/src'])
    expect(result.skippedDirs).toEqual(['apps/platform-api/src', 'packages/spec-editor/src'])
    expect(result.missing).toEqual([])
  })

  it('reads plural bases, i18nKey props and i18n.t, and ignores tests, dynamic keys and non-TS files', () => {
    const root = fixture({
      'apps/cloud-runner/src/a.ts': "i18n.t('cloud.runner.stopped'); t('cloud.tasks.count', { count })",
      'apps/platform-api/src/b.tsx': '<Trans i18nKey="cloud.mail.invite" />; t(`cloud.status.${s}`); t(key)',
      'apps/web/src/c.test.ts': "t('web.only.in.tests')",
      'apps/web/src/__tests__/d.ts': "t('web.only.in.tests')",
      'apps/web/src/e.md': "t('web.only.in.docs')",
    })
    const keys = ['cloud.runner.stopped', 'cloud.tasks.count_one', 'cloud.tasks.count_other', 'cloud.mail.invite']
    const result = checkI18nCoverage(root, NEW_PRODUCT_DIRS, keys)
    expect(result.missing).toEqual([])
    expect(result.totalRefs).toBe(3)
    // `files` are OS paths: compare them with `/` (DSK-06, Windows)
    expect(result.files.map((f) => relative(root, f).replaceAll('\\', '/')).sort()).toEqual(['apps/cloud-runner/src/a.ts', 'apps/platform-api/src/b.tsx'])
  })

  it('lists the scanned and skipped folders when run as `bun run lint:i18n:coverage`', () => {
    const run = Bun.spawnSync(['bun', 'scripts/check-i18n-coverage.ts'], { cwd: ROOT, stdout: 'pipe', stderr: 'pipe' })
    const out = run.stdout.toString()
    const scanned = /^Scanned folders: (.*)$/m.exec(out)?.[1]?.split(', ') ?? []
    const skipped = /^Skipped \(not present yet\): (.*)$/m.exec(out)?.[1]?.split(', ') ?? []
    expect([...scanned, ...skipped].sort()).toEqual([...SCAN_DIRS].sort())
    expect(scanned).toContain('apps/web/src')
    expect(run.exitCode).toBe(0)
    expect(out).toContain('i18n coverage OK')
  })
})
