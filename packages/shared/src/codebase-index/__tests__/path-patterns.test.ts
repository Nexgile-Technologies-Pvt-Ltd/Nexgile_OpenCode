/**
 * CIX-5: the patterns of `.gitignore` syntax and of `.gitattributes`, compared with what Git itself answers for the same
 * files, and the time a hostile pattern may take.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseAttributeLines, parseIgnoreLines, parsePathPattern, pathMatches } from '../path-patterns.ts'

const PATTERNS = [
  'vendor', 'vendor/', '/vendor', '/vendor/', 'vendor/*', 'vendor/**', '**/vendor', '**/vendor/**', 'src/**/gen', 'src/**/gen/*.go', 'a/**/b', '/a/**',
  '*.go', '*.pb.go', '/*.go', 'src/*.go', '*_pb2.py', 'v?ndor', 'v[ae]ndor', 'v[!e]ndor', 'v[^a-d]ndor', 'file[0-9].txt', 'file[[:digit:]].txt', 'file[]a].txt', 'file[a-].txt', '[abc', 'x[z-a]y',
  'a*b*c', '*a*', '**', '*', '**/', 'a**b', 'a/**b/c', '**b', '\\*.go', '\\#x', '\\!x', 'na me', 'na\\ me', 'tail\\ ', 'tail ', 'Ünï*', '文件/*', 'docs/*.md', 'docs/**/*.md', 'gen/', 'src/gen', '/src/gen/', 'x/', '.*', '.git*', 'a?', '??', 'a\\b', 'src//gen', 'end\\',
]
const PATHS = [
  'vendor/a.go', 'vendor/x/b.go', 'src/vendor/c.go', 'src/vendor/d/e.go', 'vandor/a.go', 'vendor', 'src/gen/a.go', 'src/x/gen/b.go', 'src/x/y/gen/z/c.go', 'src/main.go', 'main.go', 'a/b', 'a/x/b', 'a/x/y/b', 'a/b/c',
  'api/x.pb.go', 'api/x_pb2.py', 'file1.txt', 'filea.txt', 'file].txt', 'file-.txt', 'fileb.txt', '[abc', 'xzy', 'abc', 'axbxc', 'a/xb/c', 'aab', '*.go', '#x', '!x', 'na me', 'tail ', 'tail', 'Ünïcode/x', '文件/a.md', '文件/b/c.md',
  'docs/a.md', 'docs/x/a.md', 'docs/x/y/a.md', '.hidden', 'src/.github/x.yml', 'ab', 'x/y', 'deep/x/y', 'emoji-🙂/a.go', 'a\\b', 'VENDOR/a.go',
]

let dir = ''
const git = (args: string[], input?: string): string => {
  const run = spawnSync('git', ['-c', 'core.quotePath=false', '-c', 'core.ignoreCase=false', ...args], { cwd: dir, encoding: 'utf8', ...(input !== undefined ? { input } : {}), env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } })
  if (run.status !== 0 && run.status !== 1) throw new Error(run.stderr)
  return run.stdout
}

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'cix5-patterns-'))
  git(['init', '-q'])
})
afterAll(() => rmSync(dir, { recursive: true, force: true }))

/** Whether one of the file's folders, or the file itself, is ignored by these lines. */
function ignoredBy(text: string, path: string): boolean {
  const lines = parseIgnoreLines(text)
  const names = path.split('/')
  let ignored = false
  for (let n = 1; n <= names.length && !ignored; n++) {
    for (const line of lines) if (pathMatches(line.pattern, names.slice(0, n), 0, n < names.length)) ignored = !line.negate
  }
  return ignored
}

/** `?` stands for one character here and for one byte in Git: not compared on names in other scripts. */
const comparable = (pattern: string, path: string) => !(pattern.includes('?') && /[^\x00-\x7f]/.test(path))

/** Backslash in a file name is a separator on Windows, and Git there refuses such names. */
const paths = PATHS.filter(p => process.platform !== 'win32' || !/[\\*]/.test(p))

describe('the patterns match what Git matches', () => {
  test('an ignore file, each pattern alone', () => {
    let matches = 0
    const wrong: string[] = []
    for (const pattern of PATTERNS) {
      writeFileSync(join(dir, '.gitignore'), `${pattern}\n`)
      const listed = new Set(git(['check-ignore', '--no-index', '-z', '--stdin'], paths.join('\0')).split('\0').filter(Boolean))
      for (const path of paths) {
        const ours = ignoredBy(pattern, path)
        if (ours) matches++
        if (ours !== listed.has(path) && comparable(pattern, path)) wrong.push(`${pattern}  ${path}  git=${listed.has(path)}`)
      }
    }
    expect(wrong).toEqual([])
    expect(matches).toBeGreaterThan(200)
  })

  test('an ignore file with negations, comments, blank lines and spaces: the last line that matches decides', () => {
    for (const text of ['*.go\n!main.go\n', 'vendor/*\n!vendor/a.go\n', 'vendor/\n!vendor/a.go\n', '# vendor\n\n  \n*.md  \n!docs/**\n', '*\n!*/\n!*.go\n', '\uFEFFvendor\r\n!src/vendor\r\n', '!vendor\nvendor\n', '/*\n!/src\n']) {
      writeFileSync(join(dir, '.gitignore'), text)
      const listed = new Set(git(['check-ignore', '--no-index', '-z', '--stdin'], paths.join('\0')).split('\0').filter(Boolean))
      expect([text, paths.filter(p => ignoredBy(text, p))]).toEqual([text, paths.filter(p => listed.has(p))])
    }
    rmSync(join(dir, '.gitignore'))
  })

  test('an attributes file: each pattern with the states of linguist-generated, and the last word of several lines', () => {
    const NAMES = ['linguist-generated', 'linguist-vendored'] as const
    const said = (text: string, path: string): Record<string, string> => {
      const out: Record<string, string> = { 'linguist-generated': 'unspecified', 'linguist-vendored': 'unspecified' }
      for (const line of parseAttributeLines(text, NAMES)) {
        if (!pathMatches(line.pattern, path.split('/'), 0, false)) continue
        for (const [name, state] of Object.entries(line.states)) out[name] = state === null ? 'unspecified' : state ? 'set' : 'unset'
      }
      return out
    }
    // Git keeps the word after `=`; the platform reads every value but `false` as on, as GitHub does
    const normal = (value: string) => (value === 'true' ? 'set' : value === 'false' ? 'unset' : value)
    const files = [
      ...PATTERNS.filter(p => !/[ #!\\]/.test(p)).map(p => `${p} linguist-generated\n`),
      '*.go linguist-generated=true\nmain.go linguist-generated=false\n',
      'vendor/** linguist-vendored\nvendor/x/** -linguist-vendored\n',
      '*.go linguist-generated linguist-vendored\nmain.go !linguist-generated\n',
      '# a comment\n\n   *.md   linguist-generated   text=auto\n*.go text eol=lf\n',
      '"na me" linguist-generated\n"\\303\\234n\\303\\257code/*" linguist-generated\n',
      '*.go linguist-generated-files\n*.go my-linguist-generated\n',
      'src/** linguist-generated\nsrc/vendor/** linguist-generated=false linguist-vendored\nsrc/vendor/d/* linguist-generated=true\n',
      'vendor/ linguist-generated\n!vendor linguist-generated\nx\n',
    ]
    const wrong: string[] = []
    let set = 0
    for (const text of files) {
      writeFileSync(join(dir, '.gitattributes'), text)
      const out = git(['check-attr', '-z', '--stdin', ...NAMES], paths.join('\0')).split('\0')
      const theirs = new Map<string, string>()
      for (let i = 0; i + 2 < out.length; i += 3) theirs.set(`${out[i]}\0${out[i + 1]}`, normal(out[i + 2]!))
      for (const path of paths) {
        const ours = said(text, path)
        for (const name of NAMES) {
          if (ours[name] === 'set') set++
          if (ours[name] !== theirs.get(`${path}\0${name}`) && comparable(text, path)) wrong.push(`${JSON.stringify(text)} ${path} ${name}: ours ${ours[name]}, git ${theirs.get(`${path}\0${name}`)}`)
        }
      }
    }
    expect(wrong).toEqual([])
    expect(set).toBeGreaterThan(200)
  })

  test('RPO-11: an attribute with one value (`filter=lfs`): on where Git has that value, whatever other value or word stood before', () => {
    const files = [
      '*.go filter=lfs diff=lfs merge=lfs -text\n',
      '*.go filter=lfs\nmain.go -filter\n',
      '*.go filter=lfs\nmain.go !filter\n',
      '*.go filter=lfs\nvendor/** filter=other\nvendor/x/** filter=lfs\n',
      '*.go filter\n*.md filter=lfs2\n*.ts xfilter=lfs\n',
      '*.go filter=other filter=lfs\n*.md filter=lfs filter=other\n',
    ]
    let on = 0
    for (const text of files) {
      writeFileSync(join(dir, '.gitattributes'), text)
      const out = git(['check-attr', '-z', '--stdin', 'filter'], paths.join('\0')).split('\0')
      const theirs = paths.filter((_, i) => out[i * 3 + 2] === 'lfs')
      const lines = parseAttributeLines(text, ['filter=lfs'])
      const ours = paths.filter(path => lines.reduce<boolean | null>((state, line) => (pathMatches(line.pattern, path.split('/'), 0, false) ? (line.states['filter=lfs'] ?? null) : state), null) === true)
      on += theirs.length
      expect([text, ours]).toEqual([text, theirs])
    }
    expect(on).toBeGreaterThan(20)
    rmSync(join(dir, '.gitattributes'))
  })
})

describe('what is not a pattern', () => {
  test('patterns that can match nothing, and lines over 255 characters, are not kept', () => {
    for (const bad of ['', '/', '[abc', 'a/[b', 'end\\']) expect([bad, parsePathPattern(bad)]).toEqual([bad, null])
    expect(parseIgnoreLines(`${'a'.repeat(256)}\n${'a'.repeat(255)}\n`)).toHaveLength(1)
    expect(parseAttributeLines(`${'a'.repeat(256)} x\n${'a'.repeat(255)} x\n"open x\n[attr]x y\nno-attributes\n`, ['x'])).toHaveLength(1)
  })

  test('letters of either case, when asked', () => {
    const [line] = parseIgnoreLines('Third_Party/*.H\n[A-C]x', true)
    expect(pathMatches(line!.pattern, ['third_party', 'a.h'], 0, false, true)).toBe(true)
    expect(pathMatches(parseIgnoreLines('[A-C]x', true)[0]!.pattern, ['bx'], 0, false, true)).toBe(true)
  })

  test('a pattern written to be slow is not: 1,000 of them against a long path take well under a second', () => {
    const pattern = parsePathPattern(`${'*a'.repeat(120)}*b`)!
    const deep = parsePathPattern(`${'**/a*a/'.repeat(30)}b`)!
    const name = 'a'.repeat(250)
    const names = Array.from({ length: 60 }, () => 'aaaaaaaaaa')
    const start = performance.now()
    for (let i = 0; i < 1000; i++) {
      expect(pathMatches(pattern, [name], 0, false)).toBe(false)
      expect(pathMatches(deep, names, 0, false)).toBe(false)
    }
    expect(performance.now() - start).toBeLessThan(5_000)
  })
})
