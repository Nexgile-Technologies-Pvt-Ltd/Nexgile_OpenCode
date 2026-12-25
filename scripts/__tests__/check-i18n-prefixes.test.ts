/**
 * FND-08: `bun run lint:i18n:prefixes` (scripts/check-i18n-prefixes.ts).
 * Each rule is exercised on a throwaway folder; the last block runs the
 * check on the repository itself.
 */
import { afterEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import {
  checkI18nPrefixes,
  DEFAULT_REGISTRY,
  formatProblem,
  newProductDirs,
  type PrefixProblem,
  type PrefixRegistry,
} from '../check-i18n-prefixes'

const ROOT = resolve(import.meta.dir, '..', '..')

let roots: string[] = []
afterEach(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true })
  roots = []
})

/** A throwaway repository root holding `files` (relative path → content). */
function fixture(files: Record<string, string> = {}): string {
  const root = mkdtempSync(join(tmpdir(), 'i18n-prefixes-'))
  roots.push(root)
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), content)
  }
  return root
}

/** The check on a fixture: the default registry without its dynamic keys (they name files of this repository). */
function check(root: string, keys: string[], registry?: Partial<PrefixRegistry>): PrefixProblem[] {
  return checkI18nPrefixes({ root, keys, registry: { ...DEFAULT_REGISTRY, dynamicKeys: {}, ...registry } }).problems
}

const rules = (problems: PrefixProblem[]) => problems.map((p) => p.rule)

describe('keys must belong to a registered prefix and group', () => {
  it('reports an unknown top-level prefix', () => {
    const problems = check(fixture(), ['nonsense.title'])
    expect(problems).toEqual([
      expect.objectContaining({ rule: 'unknown-prefix', key: 'nonsense.title' }),
    ])
    expect(problems[0]!.message).toContain('"nonsense"')
    expect(problems[0]!.message).toContain('TOP_LEVEL_PREFIXES')
  })

  it('reports a key without a dot as an unknown prefix', () => {
    expect(rules(check(fixture(), ['lonely']))).toEqual(['unknown-prefix'])
  })

  it('reports an unknown specs group, including an empty one', () => {
    const problems = check(fixture(), ['specs.nonsense.title', 'specs.'])
    expect(problems.map((p) => [p.rule, p.key])).toEqual([
      ['unknown-specs-group', 'specs.nonsense.title'],
      ['unknown-specs-group', 'specs.'],
    ])
    expect(problems[0]!.message).toContain('"specs.nonsense"')
    expect(problems[0]!.message).toContain('SPECS_GROUPS')
  })

  it('rejects specs.items with a pointer to specs.workItems (and no second report)', () => {
    const problems = check(fixture(), ['specs.items.title', 'specs.items'])
    expect(problems.map((p) => [p.rule, p.key])).toEqual([
      ['rejected-specs-group', 'specs.items.title'],
      ['rejected-specs-group', 'specs.items'],
    ])
    expect(problems[0]!.message).toContain('use "specs.workItems"')
  })

  it('accepts registered prefixes, desktop specs groups and the specs.review leaf', () => {
    const root = fixture({ 'apps/web/src/page.tsx': "t('specs.review.requested'); t('specs.workItems.title')" })
    const keys = ['common.cancel', 'tray.noRunningSessions', 'specs.tasks.title', 'specs.review', 'specs.review.requested', 'specs.workItems.title']
    expect(check(root, keys)).toEqual([])
  })
})

describe('new products do not add keys to desktop-owned specs groups', () => {
  it('reports a web file referencing a new key under the desktop group specs.tasks, with file and line', () => {
    const root = fixture({
      'apps/web/src/tasks/TaskList.tsx': "import { useTranslation } from 'react-i18next'\n\nexport const title = () => t('specs.tasks.cloudOnly')\n",
    })
    const problems = check(root, ['specs.tasks.cloudOnly'])
    expect(problems).toEqual([
      expect.objectContaining({
        rule: 'desktop-specs-group',
        key: 'specs.tasks.cloudOnly',
        file: 'apps/web/src/tasks/TaskList.tsx',
        line: 3,
      }),
    ])
    expect(problems[0]!.message).toContain('"specs.tasks" is a desktop-owned group')
    expect(formatProblem(problems[0]!)).toBe(
      '[desktop-specs-group] specs.tasks.cloudOnly at apps/web/src/tasks/TaskList.tsx:3\n  → ' + problems[0]!.message,
    )
  })

  it('also reports desktop keys reused from platform-api and packages/spec-*, and the desktop specs.review leaf', () => {
    const root = fixture({
      'apps/platform-api/src/mail.ts': 'const subject = "specs.ears.title"',
      'packages/spec-editor/src/Toolbar.tsx': "<Trans i18nKey='specs.review' />",
    })
    const problems = check(root, [])
    expect(problems.map((p) => [p.rule, p.key, p.file])).toEqual([
      ['desktop-specs-group', 'specs.ears.title', 'apps/platform-api/src/mail.ts'],
      ['desktop-specs-group', 'specs.review', 'packages/spec-editor/src/Toolbar.tsx'],
    ])
    expect(problems[1]!.message).toContain('"specs.review" is a desktop key')
  })

  it('allows a desktop key listed in SHARED_SPECS_KEYS', () => {
    const root = fixture({ 'apps/web/src/a.tsx': "t('specs.title')" })
    expect(check(root, ['specs.title'])).toHaveLength(1)
    expect(check(root, ['specs.title'], { sharedSpecsKeys: ['specs.title'] })).toEqual([])
  })

  it('leaves desktop folders, test files and template literals alone', () => {
    const root = fixture({
      'packages/app-ui/src/specs/SpecPanel.tsx': "t('specs.tasks.title')",
      'apps/web/src/__tests__/page.test.ts': "t('specs.tasks.title')",
      'apps/web/src/page.test.tsx': "t('specs.tasks.title')",
      'apps/web/src/dynamic.tsx': 't(`specs.tasks.${id}`)',
    })
    expect(check(root, ['specs.tasks.title'])).toEqual([])
  })

  it('finds every packages/spec-* folder', () => {
    const root = fixture({ 'packages/spec-model/src/a.ts': '', 'packages/spec-editor/src/a.ts': '', 'packages/specsy/src/a.ts': '' })
    expect(newProductDirs(root)).toEqual(['apps/web/src', 'apps/platform-api/src', 'packages/spec-editor/src', 'packages/spec-model/src'])
    expect(newProductDirs(join(root, 'missing'))).toEqual(['apps/web/src', 'apps/platform-api/src'])
  })
})

describe('web, cloud and Specs-product keys must be used', () => {
  it('reports an unused web.* key, then passes once a file under apps/web/src uses it (the manual check)', () => {
    const keys = ['web.example.title']
    const empty = fixture()
    const problems = check(empty, keys)
    expect(problems).toEqual([expect.objectContaining({ rule: 'unused-key', key: 'web.example.title' })])
    expect(problems[0]!.message).toContain('DYNAMIC_KEYS')

    const used = fixture({ 'apps/web/src/Example.tsx': 'export const Example = () => <h1>{t("web.example.title")}</h1>' })
    expect(check(used, keys)).toEqual([])
  })

  it('reports unused cloud.*, studio.* and Specs-product keys, but not unused desktop or shared keys', () => {
    const keys = ['cloud.tasks.empty', 'specs.collab.title', 'specs.review.requested', 'specs.review', 'specs.tasks.title', 'studio.home.title', 'common.ok']
    expect(check(fixture(), keys).map((p) => p.key)).toEqual(['cloud.tasks.empty', 'specs.collab.title', 'specs.review.requested', 'studio.home.title'])
  })

  it('counts any quoted literal in any scanned folder, including keys kept in tables and Unicode segments', () => {
    const root = fixture({
      'packages/app-ui/src/nav.ts': "export const NAV = [{ labelKey: 'cloud.nav.tasks' }]",
      'apps/cloud-runner/src/errors.ts': 'export const E = `cloud.errors.runnerStopped`',
      'packages/platform-client/src/x.ts': "t('web.café')",
    })
    expect(check(root, ['cloud.nav.tasks', 'cloud.errors.runnerStopped', 'web.café'])).toEqual([])
  })

  it('treats a plural base reference as a use of its _one/_other keys', () => {
    const root = fixture({ 'apps/web/src/list.tsx': "t('web.tasks.count', { count })" })
    expect(check(root, ['web.tasks.count_one', 'web.tasks.count_other'])).toEqual([])
  })

  it("treats a use of a key as a use of its context variants (i18next's context: `<key>_personalSpace`, ADR 0014)", () => {
    const root = fixture({ 'apps/web/src/usage.tsx': "t('web.settings.usage.description'); t('web.tasks.count', { count })" })
    const keys = ['web.settings.usage.description', 'web.settings.usage.description_personalSpace', 'web.tasks.count_one', 'web.tasks.count_other', 'web.tasks.count_personalSpace_one', 'web.tasks.count_personalSpace_other']
    expect(check(root, keys)).toEqual([])
    // Unused with its base: both are reported, each as unused
    expect(check(fixture(), ['web.a.b', 'web.a.b_personalSpace']).map(p => [p.rule, p.key])).toEqual([
      ['unused-key', 'web.a.b'],
      ['unused-key', 'web.a.b_personalSpace'],
    ])
  })

  it('reports a context variant without a base key, in any prefix: i18next would never read it', () => {
    const root = fixture({ 'apps/web/src/usage.tsx': "t('web.settings.usage.description_personalSpace')" })
    const problems = check(root, ['web.settings.usage.description_personalSpace', 'common.ok_personalSpace', 'web.tokens.subject_personal'])
    expect(problems.map(p => [p.rule, p.key])).toEqual([
      ['orphan-variant', 'web.settings.usage.description_personalSpace'],
      ['orphan-variant', 'common.ok_personalSpace'],
      // Not a registered context: an ordinary key, and an unused one
      ['unused-key', 'web.tokens.subject_personal'],
    ])
    expect(problems[0]!.message).toContain('web.settings.usage.description')
    // A registry with another context word reads its own variants only
    expect(check(root, ['web.x_trial'], { keyContexts: ['trial'] }).map(p => p.rule)).toEqual(['orphan-variant'])
  })

  it('does not count a template literal with a placeholder, or the registry file itself', () => {
    const root = fixture({
      'apps/web/src/status.tsx': 't(`cloud.status.${state}`)',
      'packages/shared/src/i18n/prefixes.ts': "export const X = ['cloud.status.running']",
    })
    expect(rules(check(root, ['cloud.status.running']))).toEqual(['unused-key'])
  })

  it('does not read code between two strings as a key literal', () => {
    // `'a').concat('` must not swallow the opening quote of 'web.next.title'.
    const root = fixture({ 'apps/web/src/a.ts': "x('a').concat('web.next.title')" })
    expect(check(root, ['web.next.title'])).toEqual([])
  })

  it('accepts DYNAMIC_KEYS entries (exact and .* prefix) and reports one whose file is gone', () => {
    const root = fixture({ 'apps/web/src/errors.ts': 'export const k = (code: string) => t(`cloud.errors.${code}`)' })
    const keys = ['cloud.errors.notFound', 'cloud.errors.quota_one', 'cloud.errors.quota_other', 'web.banner.title']
    const dynamicKeys = { 'cloud.errors.*': 'apps/web/src/errors.ts', 'web.banner.title': 'apps/web/src/errors.ts' }
    expect(check(root, keys, { dynamicKeys })).toEqual([])

    const stale = check(root, [], { dynamicKeys: { 'web.gone.*': 'apps/web/src/gone.ts' } })
    expect(stale).toEqual([expect.objectContaining({ rule: 'stale-dynamic-key', key: 'web.gone.*', file: 'apps/web/src/gone.ts' })])
  })

  it('a .* entry covers only keys below that prefix', () => {
    const root = fixture({ 'apps/web/src/errors.ts': '' })
    const problems = check(root, ['cloud.errorsX.a', 'cloud.errors'], { dynamicKeys: { 'cloud.errors.*': 'apps/web/src/errors.ts' } })
    expect(problems.map((p) => p.key)).toEqual(['cloud.errorsX.a', 'cloud.errors'])
  })
})

describe('translations never become HTML without escaping', () => {
  it('reports t() output passed to dangerouslySetInnerHTML, on one line or several', () => {
    const root = fixture({
      'apps/web/src/Banner.tsx': [
        'export function Banner() {',
        "  return <p dangerouslySetInnerHTML={{ __html: t('web.banner.html') }} />",
        '}',
        'export function Notice() {',
        '  return <p',
        '    dangerouslySetInnerHTML={{',
        "      __html: i18n.t('web.notice.html', { name }),",
        '    }}',
        '  />',
        '}',
      ].join('\n'),
    })
    const problems = check(root, ['web.banner.html', 'web.notice.html'])
    expect(problems.map((p) => [p.rule, p.file, p.line])).toEqual([
      ['html-from-t', 'apps/web/src/Banner.tsx', 2],
      ['html-from-t', 'apps/web/src/Banner.tsx', 6],
    ])
    expect(problems[0]!.message).toContain('tHtml')
  })

  it('reports innerHTML, outerHTML and insertAdjacentHTML fed by t() in platform-api and app-ui', () => {
    const root = fixture({
      'apps/platform-api/src/mail.ts': "body.innerHTML = t('web.mail.body')\n",
      'packages/app-ui/src/x.ts': "el.outerHTML = props.t('web.a')\nel.insertAdjacentHTML('beforeend', t('web.b'))\n",
    })
    expect(check(root, ['web.mail.body', 'web.a', 'web.b']).map((p) => [p.file, p.line])).toEqual([
      ['apps/platform-api/src/mail.ts', 1],
      ['packages/app-ui/src/x.ts', 1],
      ['packages/app-ui/src/x.ts', 2],
    ])
  })

  it('passes tHtml, other functions, comparisons, test files and folders outside the rule', () => {
    const root = fixture({
      'apps/web/src/ok.tsx': [
        "<p dangerouslySetInnerHTML={{ __html: tHtml(t, 'web.ok.html', { name }) }} />",
        '<p dangerouslySetInnerHTML={{ __html: format(svg) }} />',
        "if (el.innerHTML === t('web.ok.text')) {}",
        "el.innerHTML = sanitize(svg); label.textContent = t('web.ok.text')",
      ].join('\n'),
      'apps/web/src/ok.test.tsx': "<p dangerouslySetInnerHTML={{ __html: t('web.ok.html') }} />",
      'packages/ui/src/x.tsx': "<p dangerouslySetInnerHTML={{ __html: t('web.ok.html') }} />",
    })
    expect(check(root, ['web.ok.html', 'web.ok.text'])).toEqual([])
  })
})

describe('on the repository', () => {
  const en = JSON.parse(readFileSync(join(ROOT, 'packages/shared/src/i18n/locales/en.json'), 'utf-8')) as Record<string, string>

  it('passes with the committed registry', () => {
    const result = checkI18nPrefixes({ root: ROOT, keys: Object.keys(en) })
    expect(result.problems.map(formatProblem)).toEqual([])
    expect(result.keys).toBe(Object.keys(en).length)
    expect(result.filesScanned).toBeGreaterThan(1000)
  })

  it('runs as `bun run lint:i18n:prefixes` and is part of validate:ci', () => {
    const run = Bun.spawnSync(['bun', 'scripts/check-i18n-prefixes.ts'], { cwd: ROOT, stdout: 'pipe', stderr: 'pipe' })
    expect(run.stderr.toString()).toBe('')
    expect(run.exitCode).toBe(0)
    expect(run.stdout.toString()).toMatch(/^i18n prefixes OK \(\d+ keys, \d+ files scanned\)\n$/)

    const scripts = (JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf-8')) as { scripts: Record<string, string> }).scripts
    expect(scripts['lint:i18n:prefixes']).toBe('bun run scripts/check-i18n-prefixes.ts')
    expect(scripts['validate:ci']).toContain('bun run lint:i18n:prefixes')
  })
})
