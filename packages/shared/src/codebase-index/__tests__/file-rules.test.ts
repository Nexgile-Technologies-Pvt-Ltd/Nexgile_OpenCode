import { describe, expect, test } from 'bun:test'
import {
  ALWAYS_SKIPPED_DIRS,
  classifyPath,
  INDEXED_FILE_MAX_BYTES,
  isIndexedPath,
  LEFT_OUT_REASONS,
  LeftOutCounter,
  leftOutLabel,
  manyUnknownTypes,
  METADATA_LABEL,
  type PathVerdict,
} from '../file-rules.ts'
import { DEFAULT_WALK_LIMITS, isIndexableFileName } from '../walker.ts'

describe('isIndexedPath (BRN-2: the index rules on a repository path)', () => {
  test('a text file anywhere outside the skipped folders', () => {
    expect(isIndexedPath('README.md')).toBe(true)
    expect(isIndexedPath('src/billing/invoice.ts')).toBe(true)
    expect(isIndexedPath('services/api/Dockerfile')).toBe(true)
    expect(isIndexedPath('src/ünïcødé/文件.py')).toBe(true)
  })

  test('nothing inside an always-skipped folder, at any depth; a file named like one is still indexed', () => {
    expect(isIndexedPath('node_modules/left-pad/index.js')).toBe(false)
    expect(isIndexedPath('packages/web/node_modules/x/y.ts')).toBe(false)
    expect(isIndexedPath('.git/config')).toBe(false)
    expect(isIndexedPath('.nexgile/specs/demo/design.md')).toBe(false)
    expect(isIndexedPath('docs/venv.md')).toBe(true)
    expect(isIndexedPath('src/node_modules.ts')).toBe(true)
  })

  test('binaries, lock files and generated files are not indexed', () => {
    expect(isIndexedPath('assets/logo.png')).toBe(false)
    expect(isIndexedPath('bun.lock')).toBe(false)
    expect(isIndexedPath('web/package-lock.json')).toBe(false)
    expect(isIndexedPath('dist/app.min.js')).toBe(false)
    expect(isIndexedPath('src/__snapshots__/a.test.ts.snap')).toBe(false)
  })

  test('the walker uses the same rules and size', () => {
    expect(ALWAYS_SKIPPED_DIRS.has('node_modules')).toBe(true)
    expect(DEFAULT_WALK_LIMITS.maxFileBytes).toBeNull()
    expect(isIndexableFileName('src/a.ts')).toBe(isIndexedPath('src/a.ts'))
  })
})

/** The rules as they were before CIX-1 (`main` at 32a7da5), to show that the set of indexed files is the same. */
const OLD = (() => {
  const dirs = new Set([
    '.git', '.hg', '.svn', '.jj', 'node_modules', 'bower_components', '__pycache__', '.venv', 'venv',
    '.tox', '.mypy_cache', '.pytest_cache', '.ruff_cache', '.next', '.nuxt', '.svelte-kit', '.turbo',
    '.cache', '.parcel-cache', '.gradle', '.idea', '.terraform', 'Pods', 'DerivedData', '.dart_tool',
    '.nexgile', '.claude',
  ])
  const extensions = new Set([
    'ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'mts', 'cts', 'vue', 'svelte', 'astro',
    'py', 'pyi', 'go', 'rs', 'java', 'kt', 'kts', 'cs', 'swift', 'scala', 'dart', 'groovy',
    'rb', 'rake', 'php', 'c', 'h', 'cc', 'cpp', 'cxx', 'hpp', 'hh', 'hxx', 'm', 'mm',
    'lua', 'pl', 'pm', 'r', 'jl', 'ex', 'exs', 'erl', 'hrl', 'clj', 'cljs', 'elm', 'hs', 'ml', 'mli',
    'fs', 'fsx', 'zig', 'nim', 'v', 'sol',
    'sh', 'bash', 'zsh', 'fish', 'ps1', 'psm1', 'bat', 'cmd',
    'sql', 'graphql', 'gql', 'proto', 'prisma',
    'html', 'htm', 'css', 'scss', 'sass', 'less', 'xml', 'xsd', 'svg',
    'json', 'jsonc', 'json5', 'yaml', 'yml', 'toml', 'ini', 'cfg', 'conf', 'properties', 'env',
    'md', 'mdx', 'markdown', 'rst', 'txt', 'adoc', 'tex',
    'gradle', 'cmake', 'mk', 'tf', 'hcl', 'nix', 'dockerfile',
  ])
  const names = new Set([
    'dockerfile', 'makefile', 'rakefile', 'gemfile', 'procfile', 'justfile', 'cmakelists.txt',
    'readme', 'license', 'jenkinsfile', 'vagrantfile', 'brewfile',
  ])
  const locks = new Set([
    'package-lock.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lock', 'bun.lockb', 'cargo.lock',
    'poetry.lock', 'composer.lock', 'gemfile.lock', 'go.sum', 'uv.lock', 'pipfile.lock',
  ])
  const isIndexed = (relPath: string): boolean => {
    const parts = relPath.split('/')
    for (let i = 0; i < parts.length - 1; i++) if (dirs.has(parts[i]!)) return false
    const base = parts.at(-1)!.toLowerCase()
    if (locks.has(base)) return false
    if (/\.min\.(js|css)$/.test(base) || /\.(map|snap)$/.test(base)) return false
    if (names.has(base)) return true
    const dot = base.lastIndexOf('.')
    return extensions.has(dot > 0 ? base.slice(dot + 1) : '')
  }
  return { dirs, extensions, names, locks, isIndexed }
})()

describe('classifyPath (CIX-1: every file has one reason)', () => {
  /** A made-up repository of 60 files. */
  const REPOSITORY: Record<PathVerdict, Array<[path: string, size?: number]>> = {
    indexed: [
      ['README.md'], ['LICENSE'], ['Makefile'], ['Dockerfile'], ['package.json'], ['src/app.ts'], ['src/orders/order.ts'], ['src/orders/order.test.ts'],
      ['src/ünï/文件.py'], ['src/emoji-🙂/a.go'], ['web/index.html'], ['web/app.css'], ['db/001_init.sql'], ['docs/guide.md'], ['config/app.yaml'],
      ['config/prod.env'], ['data/exact.json', INDEXED_FILE_MAX_BYTES], ['dist/app.js'], ['src/empty.ts', 0], ['.github/workflows/ci.yml'],
    ],
    unknown_type: [['rules/a.xyz'], ['rules/b.xyz'], ['rules/HUGE.XYZ', 9_000_000], ['src/billing.cbl'], ['src/legacy.pas'], ['bin/run'], ['data/rows.csv'], ['a.b c']],
    dependency: [['node_modules/left-pad/index.js'], ['web/node_modules/x/logo.png'], ['venv/lib/a.py'], ['ios/Pods/Lib/A.swift'], ['bower_components/jq/package.json']],
    generated: [['.next/server/app.js'], ['src/__pycache__/a.pyc'], ['web/app.min.js'], ['web/app.min.css'], ['web/app.js.map'], ['src/__snapshots__/a.test.ts.snap']],
    binary: [['assets/logo.png'], ['assets/font.woff2'], ['lib/core.jar'], ['docs/contract.docx'], ['data/app.sqlite'], ['tools/run.exe']],
    lock_file: [['bun.lock'], ['web/package-lock.json'], ['go.sum'], ['Gemfile.lock']],
    too_large: [['data/big.json', INDEXED_FILE_MAX_BYTES + 1], ['src/huge.ts', 5_000_000]],
    ignored: [['.gitignore'], ['.editorconfig'], ['web/.gitkeep'], ['.env'], ['.env.production'], ['certs/server.pem'], ['.idea/workspace.xml'], ['.claude/settings.json'], ['.nexgile/specs/a/design.md']],
    over_limit: [],
    setting: [],
  }

  test('a made-up repository of 60 files: each file has exactly the reason expected, and the reasons add up to 60', () => {
    const counter = new LeftOutCounter()
    let indexed = 0
    for (const [reason, files] of Object.entries(REPOSITORY) as Array<[PathVerdict, Array<[string, number?]>]>) {
      for (const [path, size] of files) {
        const verdict = classifyPath(path, size ?? 100)
        expect([path, verdict]).toEqual([path, reason])
        if (verdict === 'indexed') indexed++
        else counter.add(verdict, leftOutLabel(path, verdict))
      }
    }
    const leftOut = counter.result()
    expect(indexed).toBe(20)
    expect(leftOut.files).toBe(40)
    expect(indexed + leftOut.groups.reduce((n, g) => n + g.files, 0)).toBe(60)
    expect(leftOut.groups).toEqual([
      { reason: 'binary', label: null, files: 6 },
      { reason: 'ignored', label: null, files: 6 },
      { reason: 'generated', label: null, files: 4 },
      { reason: 'lock_file', label: null, files: 4 },
      { reason: 'unknown_type', label: '.xyz', files: 3 },
      { reason: 'dependency', label: 'node_modules', files: 2 },
      { reason: 'too_large', label: null, files: 2 },
      { reason: 'unknown_type', label: '', files: 2 },
      { reason: 'dependency', label: 'Pods', files: 1 },
      { reason: 'dependency', label: 'bower_components', files: 1 },
      { reason: 'dependency', label: 'venv', files: 1 },
      { reason: 'generated', label: '.next', files: 1 },
      { reason: 'generated', label: '__pycache__', files: 1 },
      { reason: 'ignored', label: '.claude', files: 1 },
      { reason: 'ignored', label: '.idea', files: 1 },
      { reason: 'ignored', label: '.nexgile', files: 1 },
      { reason: 'unknown_type', label: '.cbl', files: 1 },
      { reason: 'unknown_type', label: '.csv', files: 1 },
      { reason: 'unknown_type', label: '.pas', files: 1 },
    ])
  })

  test('the set of indexed files is what it was before: both functions agree on 5,000 paths and more', () => {
    const pick = <T>(items: readonly T[], n: number): T => items[n % items.length]!
    const folders = ['', 'src', 'lib/a', 'docs', 'dist', 'vendor/x', 'Docs/API', 'node_modules2', 'my.git', ...OLD.dirs]
    const stems = ['index', 'a.b', '.hidden', 'x.min', 'UPPER', '文件', 'emoji-🙂', 'with space', 'tail.', '.env', 'package-lock']
    const endings = [...OLD.extensions, '', 'xyz', 'png', 'map', 'snap', 'min.js', 'min.css', 'lock', 'pas', 'cbl', 'dat', 'TS', 'Md', 'pem', 'PNG', 'd.ts', 'gitignore', 'so', 'pdf']
    const names = [...OLD.names, ...OLD.locks, 'README', 'Dockerfile', 'LICENSE', 'Gemfile.lock', '.gitignore', '.env', '.npmrc']
    const paths = new Set<string>()
    let n = 0
    for (const end of endings) for (const stem of stems) for (let i = 0; i < 5; i++) {
      const dir = [pick(folders, n), pick(folders, n * 7 + i)].filter(Boolean).slice(0, 1 + (i % 2)).join('/')
      paths.add(`${dir ? `${dir}/` : ''}${stem}${end ? `.${end}` : ''}`)
      n++
    }
    for (const dir of folders) for (const name of names) paths.add(`${dir ? `${dir}/` : ''}${name}`)
    expect(paths.size).toBeGreaterThan(5000)
    let indexed = 0
    for (const path of paths) {
      const now = isIndexedPath(path)
      expect([path, now]).toEqual([path, OLD.isIndexed(path)])
      expect(classifyPath(path, null) === 'indexed').toBe(now)
      if (now) indexed++
    }
    // both answers are common, so the comparison says something
    expect(indexed).toBeGreaterThan(1000)
    expect(paths.size - indexed).toBeGreaterThan(1500)
    expect([...ALWAYS_SKIPPED_DIRS].sort()).toEqual([...OLD.dirs].sort())
  })

  test("the folder decides before the name, and the name before the size; a size that is not known never makes a file too large", () => {
    expect(classifyPath('node_modules/x/bun.lock', 10)).toBe('dependency')
    expect(classifyPath('.git/hooks/node_modules/x.png', 10)).toBe('ignored')
    expect(classifyPath('web/package-lock.json', 9_000_000)).toBe('lock_file')
    expect(classifyPath('assets/film.mp4', 9_000_000)).toBe('binary')
    expect(classifyPath('src/a.ts', null)).toBe('indexed')
    expect(classifyPath('src/a.ts', 11, 10)).toBe('too_large')
    // folder names are compared as they are written, file names in any case
    expect(classifyPath('Node_Modules/x.ts', 1)).toBe('indexed')
    expect(classifyPath('BUN.LOCK', 1)).toBe('lock_file')
    // a file called like a folder that is never entered is a file
    expect(classifyPath('src/venv', 1)).toBe('unknown_type')
  })

  test('labels: the extension of an unknown type, the folder of a folder rule, never a path or an odd string', () => {
    expect(leftOutLabel('a/b/rows.CSV', 'unknown_type')).toBe('.csv')
    expect(leftOutLabel('a/run', 'unknown_type')).toBe('')
    expect(leftOutLabel('a/.htaccess', 'unknown_type')).toBe('')
    expect(leftOutLabel('a/b.', 'unknown_type')).toBe('')
    expect(leftOutLabel('a/x.a b', 'unknown_type')).toBe('')
    expect(leftOutLabel(`a/x.${'y'.repeat(25)}`, 'unknown_type')).toBe('')
    expect(leftOutLabel('a/x.<script>', 'unknown_type')).toBe('')
    expect(leftOutLabel('a/x.日本', 'unknown_type')).toBe('.日本')
    expect(leftOutLabel('web/node_modules/y/z.ts', 'dependency')).toBe('node_modules')
    expect(leftOutLabel('web/app.min.js', 'generated')).toBeNull()
    expect(leftOutLabel('assets/logo.png', 'binary')).toBeNull()
  })

  test('the metadata of Salesforce: what holds rules is indexed, what holds none is ignored with a label of its own (CIX-7)', () => {
    const at = (path: string) => `force-app/main/default/${path}`
    for (const path of [
      'objects/Order__c/Order__c.object-meta.xml', 'objects/Order__c/fields/Amount__c.field-meta.xml', 'objects/Order__c/validationRules/A.validationRule-meta.xml', 'flows/A.flow-meta.xml',
      'permissionsets/A.permissionset-meta.xml', 'profiles/Admin.profile-meta.xml', 'labels/CustomLabels.labels-meta.xml', 'customMetadata/A.B.md-meta.xml', 'classes/A.cls', 'triggers/A.trigger', 'pages/A.page',
      'aura/A/A.cmp', 'aura/A/A.evt', 'aura/A/A.app', 'lwc/a/a.js',
    ]) expect({ path, is: classifyPath(at(path), 900) }).toEqual({ path, is: 'indexed' })
    for (const path of [
      'layouts/A-B Layout.layout-meta.xml', 'translations/de.translation-meta.xml', 'objectTranslations/A-de/A-de.objectTranslation-meta.xml', 'classes/A.cls-meta.xml', 'triggers/A.trigger-meta.xml',
      'lwc/a/a.js-meta.xml', 'tabs/A.tab-meta.xml', 'flexipages/A.flexipage-meta.xml', 'staticresources/logo.resource-meta.xml', 'LAYOUTS/OLD.LAYOUT',
    ]) {
      expect({ path, is: classifyPath(at(path), 900) }).toEqual({ path, is: 'ignored' })
      expect(leftOutLabel(at(path), 'ignored')).toBe(METADATA_LABEL)
    }
    // a folder's rule comes first, and so does the size of a file that would be read
    expect(classifyPath('node_modules/x/A.layout-meta.xml', 1)).toBe('dependency')
    expect(classifyPath(at('objects/A/A.object-meta.xml'), 3_000_000)).toBe('indexed')
    expect(classifyPath(at('objects/A/A.object-meta.xml'), 5_000_000)).toBe('too_large')
    // another tool's folder and a secret keep what they said before
    expect(leftOutLabel('.claude/settings.json', 'ignored')).toBe('.claude')
    expect(leftOutLabel('deploy/server.key', 'ignored')).toBeNull()
  })

  test('the exports of platforms are known by the names that the platforms give them (DBR-9)', () => {
    for (const path of ['crm/Purchasing_1_2_0_5.zip', 'crm/Purchasing_1_2_0_5_managed.zip', 'CRM/PURCHASING_1_0.ZIP', 'now/sys_remote_update_set_0a1b.xml', 'sap/data/t169g.tabu.json']) {
      expect({ path, is: classifyPath(path, 3_000_000) }).toEqual({ path, is: 'indexed' })
      expect({ path, is: classifyPath(path, 5_000_000) }).toEqual({ path, is: 'too_large' })
    }
    // any other package stays closed, whatever its size, and a folder's rule comes first
    for (const path of ['crm/Purchasing.zip', 'dist2/shop-1.2.0.zip', 'a/b_1.zip', 'a/b_1_2.tar.gz', 'a/b_1_2.jar']) expect({ path, is: classifyPath(path, 900) }).toEqual({ path, is: 'binary' })
    expect(classifyPath('node_modules/x/Purchasing_1_2_0_5.zip', 900)).toBe('dependency')
    // other XML and JSON keep the limit they had
    for (const path of ['now/table.xml', 'sap/rows.json']) expect({ path, is: classifyPath(path, 3_000_000) }).toEqual({ path, is: 'too_large' })
  })

  test('the reasons are the ones the platform\'s answers name', async () => {
    const { LEFT_OUT_GROUPS } = await import('../file-rules.ts')
    const client = await import('../../../../platform-client/src/schemas/code-index.ts')
    expect([...client.LEFT_OUT_REASONS]).toEqual([...LEFT_OUT_REASONS])
    expect(client.LEFT_OUT_GROUPS).toBe(LEFT_OUT_GROUPS)
  })

  test("the code pages are the ones a project's setting offers (CIX-9)", async () => {
    const { CODE_PAGES } = await import('../charset.ts')
    const client = await import('../../../../platform-client/src/schemas/code-index.ts')
    expect([...client.CODE_PAGES]).toEqual([...CODE_PAGES])
  })
})

describe('LeftOutCounter', () => {
  test('more groups than fit: the largest keep their names, the rest is added up per reason, and nothing is lost', () => {
    const counter = new LeftOutCounter()
    for (let i = 0; i < 60; i++) for (let k = 0; k <= i; k++) counter.add('unknown_type', `.t${i}`)
    counter.add('binary', null)
    counter.add('dependency', 'node_modules')
    const all = counter.result()
    expect(all.files).toBe((60 * 61) / 2 + 2)
    expect(all.groups).toHaveLength(40)
    expect(all.groups.reduce((n, g) => n + g.files, 0)).toBe(all.files)
    // 37 types keep their names (40 rows less one of the rest per reason), the 23 smallest are one row
    expect(all.groups.filter(g => g.reason === 'unknown_type' && g.label !== null)).toHaveLength(37)
    expect(all.groups.find(g => g.reason === 'unknown_type' && g.label === null)).toEqual({ reason: 'unknown_type', label: null, files: (23 * 24) / 2 })
    expect(all.groups.find(g => g.reason === 'binary')).toEqual({ reason: 'binary', label: null, files: 1 })
    expect(all.groups.find(g => g.reason === 'dependency')).toEqual({ reason: 'dependency', label: null, files: 1 })
  })

  test("a file without an extension and the rest of a reason are different rows", () => {
    const counter = new LeftOutCounter()
    counter.add('unknown_type', '')
    counter.add('unknown_type', null)
    expect(counter.result().groups).toHaveLength(2)
    expect(new LeftOutCounter().result()).toEqual({ files: 0, groups: [] })
  })

  test('the note: only over 5 % of all files, and only for unknown types', () => {
    const leftOut = (unknown: number, other: number) => ({ files: unknown + other, groups: [{ reason: 'unknown_type', label: '.xyz', files: unknown }, { reason: 'binary', label: null, files: other }] })
    expect(manyUnknownTypes(95, leftOut(5, 0))).toBe(false)
    expect(manyUnknownTypes(94, leftOut(6, 0))).toBe(true)
    expect(manyUnknownTypes(10, leftOut(0, 90))).toBe(false)
    expect(manyUnknownTypes(0, { files: 0, groups: [] })).toBe(false)
    expect(manyUnknownTypes(0, leftOut(40, 0))).toBe(true)
  })
})
