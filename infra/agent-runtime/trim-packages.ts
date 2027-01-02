/**
 * Takes out of `node_modules` what no program of the image ever loads (#2098): the tests of the packages, the TypeScript that they were
 * made of, their builds for a browser. The build of infra/Dockerfile.agent-runtime runs it behind `bun install`:
 *
 *   bun trim-packages.ts node_modules
 *
 * What goes from every package is found by rules, and a file stays when the package itself names it as a way in. What goes from one
 * package alone stands in `NOT_LOADED` with its reason. When a package of the list has changed and has no longer what is said there,
 * the build ends: then somebody looks at it again. infra/tests/trim-packages.test.ts tests the rules, and
 * infra/tests/agent-runtime-image.test.ts loads every package in the image that was built.
 */
import { existsSync, lstatSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { join as joined, relative, sep } from 'node:path'

/** For one package: the paths in it that go. A star stands for a part of a name. */
export const NOT_LOADED: Readonly<Record<string, { paths: readonly string[]; why: string }>> = {
  '@azure/msal-browser': { paths: ['.'], why: 'Signs somebody in on a page. @azure/identity loads it in a browser alone' },
  '@cedar-policy/cedar-wasm': { paths: ['esm', 'web'], why: 'The program loads the build `nodejs`. These are the same engine for bundlers and for a browser' },
  '@hyzyla/pdfium': {
    paths: ['dist/index.cjs', 'dist/index.esm.base64.js', 'dist/index.esm.browser.js', 'dist/index.esm.cdn.js', 'dist/index.esm.worker.js', 'dist/pdfium.wasm.base64-*.js'],
    why: 'The program loads `dist/index.esm.js` with `dist/pdfium.wasm`. The others are for a browser, or have the engine as a text in them',
  },
  'libheif-js': { paths: ['libheif', 'libheif-wasm/libheif-bundle.mjs', 'libheif-wasm/libheif.js', 'libheif-wasm/libheif.wasm'], why: 'heic-decode loads `libheif-wasm/libheif-bundle.js` alone' },
  'playwright-core': {
    paths: ['bin', 'lib/tools', 'lib/vite'],
    why: 'infra/agent-runtime/browser/computer.ts speaks with a browser that runs somewhere else. These install a browser, show what was recorded, and are for the command line',
  },
  'pdf-parse-tt-message-gone': { paths: ['lib/pdf.js/v1.9.426', 'lib/pdf.js/v1.10.88', 'lib/pdf.js/v2.0.550'], why: 'packages/file-readers loads version 1.10.100 of the four' },
}

/** Every path here has `/` between its parts, on Windows too: the rules below and the list above are written so. */
const slashed = (path: string): string => path.replaceAll(sep, '/')
const join = (...parts: string[]): string => slashed(joined(...parts))

/** What a package brings for the people who make it. Only at its top: `yaml/dist/doc` is a part of a program. */
const FOR_ITS_MAKERS = new Set(['test', 'tests', '__tests__', 'spec', 'fixtures', 'example', 'examples', 'bench', 'benchmark', 'benchmarks', 'coverage', 'doc', 'docs', '.github', '.vscode', '.yarn'])
const TYPESCRIPT = /\.[cm]?tsx?$/
const PROGRAM = /\.(?:[cm]?jsx?|node|wasm)$/
/** Conditions that Bun never takes. */
const NOT_OURS = new Set(['types', 'browser', 'worker', 'deno', 'workerd', 'edge-light', 'react-native'])

interface Manifest { name?: string; main?: unknown; module?: unknown; bin?: unknown; exports?: unknown; imports?: unknown }

/** The files that a package names as ways in, without `./`. One with a star ends before it. */
export function waysIn(manifest: Manifest): string[] {
  const found = new Set<string>()
  const add = (value: unknown): void => {
    if (typeof value === 'string') found.add(value.replace(/^\.\//, '').replace(/\*.*$/s, ''))
    else if (Array.isArray(value)) value.forEach(add)
    else if (typeof value === 'object' && value !== null) for (const [condition, one] of Object.entries(value)) if (!NOT_OURS.has(condition)) add(one)
  }
  for (const one of [manifest.main, manifest.module, manifest.bin, manifest.exports, manifest.imports]) add(one)
  // `"./*": "./*"` says that every file may be asked for, and nothing about which are
  found.delete('')
  return [...found]
}

/** The folders of all packages below a `node_modules`, also of those inside of others. */
export function packagesIn(modules: string): string[] {
  if (!existsSync(modules)) return []
  const folders = (of: string) => readdirSync(of, { withFileTypes: true }).filter((one) => one.isDirectory() && one.name !== '.bin').map(({ name }) => join(of, name))
  return folders(modules).flatMap((one) => (one.startsWith(join(modules, '@')) ? folders(one) : [one])).flatMap((one) => [one, ...packagesIn(join(one, 'node_modules'))])
}

function filesIn(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((one) => {
    if (one.isDirectory()) return one.name === 'node_modules' ? [] : filesIn(join(folder, one.name))
    return one.isFile() ? [join(folder, one.name)] : []
  })
}

/** What goes from one package, as paths in it. */
export function notLoaded(folder: string): string[] {
  if (!existsSync(join(folder, 'package.json'))) return []
  const manifest = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8')) as Manifest
  const ways = waysIn(manifest)
  const files = filesIn(folder).map((file) => slashed(relative(folder, file)))
  const isWayIn = (path: string) => ways.some((way) => way === path || way.startsWith(`${path}/`) || (way.endsWith('/') && path.startsWith(way)))
  const goes = new Set<string>()
  for (const top of new Set(files.filter((file) => file.includes('/')).map((file) => file.split('/')[0]!))) if (FOR_ITS_MAKERS.has(top) && !isWayIn(top)) goes.add(top)
  const left = files.filter((file) => !goes.has(file.split('/')[0]!))
  // a package whose program is TypeScript names it: then all of it stays
  if (!ways.some((way) => TYPESCRIPT.test(way))) for (const file of left) if (TYPESCRIPT.test(file)) goes.add(file)
  // the sources of a package that was built from them: what is beside the TypeScript, such as the data of a test, was for the build
  const beside = left.filter((file) => file.startsWith('src/') && !TYPESCRIPT.test(file))
  const isBuilt = left.some((file) => file.startsWith('src/') && TYPESCRIPT.test(file) && !/\.d\.[cm]?ts$/.test(file)) && !isWayIn('src') && !beside.some((file) => PROGRAM.test(file))
  if (isBuilt && !left.some((file) => PROGRAM.test(file) && /['"`](?:\.\.?\/)+src\//.test(readFileSync(join(folder, file), 'utf8')))) goes.add('src')
  const only = NOT_LOADED[manifest.name ?? '']
  for (const path of only?.paths ?? []) {
    const wanted = new RegExp(`^${path.split('*').map((part) => part.replaceAll(/[.+?^${}()|[\]\\]/g, '\\$&')).join('[^/]*')}(?:/|$)`)
    const found = path === '.' ? ['.'] : files.filter((file) => wanted.test(file))
    if (found.length === 0) throw new Error(`${manifest.name} has no "${path}" any more, which infra/agent-runtime/trim-packages.ts takes out. Look which of its builds the program loads now.`)
    for (const one of found) goes.add(one)
  }
  if (goes.has('.')) return ['.']
  return [...goes].filter((path) => !path.includes('/') || !goes.has(path.split('/')[0]!)).sort()
}

const sizeOf = (path: string): number => {
  const about = lstatSync(path)
  return about.isDirectory() ? readdirSync(path).reduce((sum, one) => sum + sizeOf(join(path, one)), 0) : about.size
}

/** Takes it out, and says how much it was for each package. */
export function trim(modules: string): Array<{ name: string; bytes: number }> {
  const packages = packagesIn(modules)
  const names = new Set(packages.map((one) => one.slice(one.lastIndexOf('/node_modules/') + '/node_modules/'.length)))
  const missing = Object.keys(NOT_LOADED).filter((name) => !names.has(name))
  if (missing.length > 0) throw new Error(`The program has these packages no more, and infra/agent-runtime/trim-packages.ts still names them: ${missing.join(', ')}.`)
  const plan = packages.map((folder) => ({ folder, paths: notLoaded(folder) }))
  return plan.map(({ folder, paths }) => {
    // a package that goes can have others in it, which went before
    const bytes = existsSync(folder) ? paths.reduce((sum, path) => sum + sizeOf(join(folder, path)), 0) : 0
    for (const path of paths) rmSync(join(folder, path), { recursive: true, force: true })
    return { name: relative(modules, folder), bytes }
  }).filter(({ bytes }) => bytes > 0)
}

if (import.meta.main) {
  const [modules] = process.argv.slice(2)
  if (!modules || !existsSync(modules)) {
    console.error('Usage: bun trim-packages.ts <folder node_modules>')
    process.exit(1)
  }
  const gone = trim(modules).sort((a, b) => b.bytes - a.bytes)
  const mb = (bytes: number) => `${(bytes / 1e6).toFixed(1)} MB`
  console.log(`${mb(gone.reduce((sum, { bytes }) => sum + bytes, 0))} that no program loads went out of ${gone.length} packages:`)
  for (const { name, bytes } of gone.slice(0, 20)) console.log(`  ${mb(bytes).padStart(8)}  ${name}`)
}
