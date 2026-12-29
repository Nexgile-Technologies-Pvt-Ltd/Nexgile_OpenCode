/** What goes out of the packages of the agent Runtime's image (infra/agent-runtime/trim-packages.ts, #2098). The built image is tested in agent-runtime-image.test.ts. */
import { afterAll, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { NOT_LOADED, notLoaded, packagesIn, trim, waysIn } from '../agent-runtime/trim-packages.ts'

const folder = mkdtempSync(join(tmpdir(), 'trim-packages-'))
afterAll(() => rmSync(folder, { recursive: true, force: true }))
let made = 0
/** A `node_modules` with these files. */
function modules(files: Record<string, string>): string {
  const at = join(folder, String(made++), 'node_modules')
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(at, path)), { recursive: true })
    writeFileSync(join(at, path), text)
  }
  return at
}
const goes = (manifest: object, files: string[], text: Record<string, string> = {}): string[] =>
  notLoaded(join(modules({ 'one/package.json': JSON.stringify({ name: 'one', ...manifest }), ...Object.fromEntries(files.map((file) => [`one/${file}`, text[file] ?? ''])) }), 'one'))

describe('from every package', () => {
  test('its tests, its examples and its guides go, and a folder of the same name inside of its program stays', () => {
    expect(goes({ main: 'dist/index.js' }, ['dist/index.js', 'dist/doc/a.js', 'dist/test/b.js', 'test/a.js', 'docs/x.html', '.yarn/plugins/y.cjs', 'LICENSE', 'README.md'])).toEqual(['.yarn', 'docs', 'test'])
  })

  test('the TypeScript that it was made of goes, with the data beside it', () => {
    expect(goes({ main: 'dist/index.js' }, ['dist/index.js', 'src/index.ts', 'src/large.json', 'dist/index.d.cts'])).toEqual(['dist/index.d.cts', 'src'])
    // an own program in `src`, or one that asks for something there
    expect(goes({ main: 'index.js' }, ['index.js', 'src/a.ts', 'src/b.js'])).toEqual(['src/a.ts'])
    expect(goes({ main: 'dist/index.js' }, ['dist/index.js', 'src/a.ts', 'src/data.json'], { 'dist/index.js': "require('../src/data.json')" })).toEqual(['src/a.ts'])
  })

  test('what the package names as a way in stays, whatever it is called', () => {
    expect(goes({ exports: { '.': './index.js', './test': './test/index.js' } }, ['index.js', 'test/index.js'])).toEqual([])
    expect(goes({ main: './src/index.js' }, ['src/index.js', 'src/types.json'])).toEqual([])
    expect(goes({ exports: { '.': { types: './index.d.ts', bun: './src/index.ts', default: './index.js' } } }, ['index.js', 'src/index.ts', 'src/other.ts', 'test/a.ts'])).toEqual(['test'])
    expect(goes({ bin: { one: 'examples/run.js' } }, ['examples/run.js'])).toEqual([])
    // a way in for a browser is none here
    expect(goes({ main: 'index.js', exports: { '.': { browser: './bench/page.js', default: './index.js' } } }, ['index.js', 'bench/page.js'])).toEqual(['bench'])
  })

  test('the ways in of a package: every condition but those of others', () => {
    expect(waysIn({ main: './a.js', bin: 'b.js', module: 'c.mjs', imports: { '#d': './d.js' }, exports: { '.': { types: './no.d.ts', browser: './no.js', node: { import: './e.mjs', require: './e.cjs' } }, './f/*': './f/*.js', './*': './*', './g': null } }))
      .toEqual(['a.js', 'c.mjs', 'b.js', 'e.mjs', 'e.cjs', 'f/', 'd.js'])
  })

  test('packages in packages and packages of an organisation are found, and links of our own are left alone', () => {
    const at = modules({ 'a/package.json': '{}', 'a/node_modules/b/package.json': '{}', '@c/d/package.json': '{}', '@c/d/node_modules/@e/f/package.json': '{}', '.bin/x': '' })
    expect(packagesIn(at).map((one) => one.slice(at.length + 1)).sort()).toEqual(['@c/d', '@c/d/node_modules/@e/f', 'a', 'a/node_modules/b'])
  })
})

describe('from the packages of the list', () => {
  const all = () => modules(Object.fromEntries(Object.entries(NOT_LOADED).flatMap(([name, { paths }]) => [
    [`${name}/package.json`, JSON.stringify({ name })], [`${name}/kept.js`, 'kept'],
    ...paths.map((path) => [`${name}/${path === '.' ? 'index.js' : path.includes('.') && !/\d$/.test(path) ? path.replace('*', 'B7PS') : `${path}/inside.js`}`, 'x'.repeat(1000)]),
  ])))

  test('what is said there goes, and nothing else', () => {
    const at = all()
    const gone = new Map(trim(at).map(({ name, bytes }) => [name, bytes]))
    expect([...gone.keys()].sort()).toEqual(Object.keys(NOT_LOADED).sort())
    for (const [name, { paths, why }] of Object.entries(NOT_LOADED)) {
      expect([name, existsSync(join(at, name, 'kept.js'))]).toEqual([name, !paths.includes('.')])
      expect(gone.get(name)).toBeGreaterThanOrEqual(1000)
      expect(why.length).toBeGreaterThan(20)
    }
  })

  test('a package that has changed, or that is no longer there, ends the build with its name', () => {
    const changed = all()
    rmSync(join(changed, '@cedar-policy/cedar-wasm/web'), { recursive: true })
    expect(() => trim(changed)).toThrow('@cedar-policy/cedar-wasm has no "web" any more')
    const missing = all()
    rmSync(join(missing, 'libheif-js'), { recursive: true })
    expect(() => trim(missing)).toThrow('still names them: libheif-js')
    // and nothing is half done then
    expect(existsSync(join(missing, '@azure/msal-browser/index.js'))).toBe(true)
  })

  test('the readers load the version of pdf.js that stays', () => {
    const source = readFileSync(join(import.meta.dir, '../../packages/file-readers/src/pdf.ts'), 'utf8')
    const [, version] = /VERSION = '(v[\d.]+)'/.exec(source)!
    expect(NOT_LOADED['pdf-parse-tt-message-gone']!.paths.some((path) => path.endsWith(`/${version}`))).toBe(false)
  })
})
