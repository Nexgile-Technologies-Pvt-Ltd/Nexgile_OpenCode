/**
 * The React libraries of the artifact kit (ART-66, #308): one ES module per library an `app` artifact may
 * import, built with esbuild from the installed packages, so the app compiler (ART-67) can bundle an app
 * against fixed files with nothing fetched and no node_modules (the packaged app has none).
 *
 * - kit:app/react.mjs             react and react/jsx-runtime
 * - kit:app/react-dom-client.mjs  react-dom/client, and react-dom (createPortal, flushSync) for Recharts
 * - kit:app/lucide-react.mjs      lucide-react
 * - kit:app/recharts.mjs          recharts, with its dependencies (d3, redux, immer, ...)
 * - kit:app/nexgile-ui.mjs        @nexgile/ui (ART-69, #311): our components, from packages/ui/src/artifact-app-ui,
 *                                 with Recharts kept outside like React; its types are kit:app/nexgile-ui.d.ts
 *
 * Each is a production build (`process.env.NODE_ENV = "production"`), minified (Lucide's keeps its line
 * breaks, see `keepsPureMarks`), and imports nothing but React and ReactDOM, by the bare names `react`
 * and `react-dom`, so an app has exactly one React. Which names each file answers is
 * `ARTIFACT_KIT_APP_LIBRARIES` (packages/shared/src/artifacts/kit-catalog.ts).
 *
 * The build is deterministic for the same esbuild and package versions (bun.lock pins both). The kit's
 * manifest.json pins each file's sha256; apps/electron/scripts/copy-assets.ts builds them into
 * dist/resources/artifact-kit/app/ and fails the build on a mismatch, as for the files it copies.
 *
 * The types of @nexgile/ui are written by `tsc` from the same source into one declaration file, kept in
 * the kit folder (packages/agent-resources/resources/artifact-kit/app/nexgile-ui.d.ts) for review and pinned like any
 * kit file. Changing the components' source changes both: run `bun run artifacts:app-kit`.
 *
 *   bun run artifacts:app-kit          # build, then write the sha256s, sizes, licence texts and types
 *   bun run artifacts:app-kit --check  # exit 1 when the manifest or a licence text is out of date
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, relative, sep } from 'node:path'
import { build, transform, version as esbuildVersion, type Metafile, type Plugin } from 'esbuild'
import ts from 'typescript'
import { AGENT_RESOURCES_ROOT } from '@nexgile/agent-resources'
import { ARTIFACT_KIT_APP_LIBRARIES, type ArtifactKitAppLibrary } from '../packages/shared/src/artifacts/kit-catalog.ts'

export const REPO_ROOT = join(import.meta.dir, '..')
export const SOURCE_KIT_DIR = join(AGENT_RESOURCES_ROOT, 'resources', 'artifact-kit')
/** The app's own package resolves the libraries: react, react-dom and recharts are its dependencies. */
const RESOLVE_FROM = join(REPO_ROOT, 'apps', 'electron')
const requireFromApp = createRequire(join(RESOLVE_FROM, 'package.json'))

/** The version esbuild must have for the manifest's sha256s to hold. */
export const ARTIFACT_KIT_APP_ESBUILD = esbuildVersion

/** One package whose code went into a kit module. */
export interface BundledPackage {
  name: string
  version: string
  license: string
  /** Its folder, for its licence text. */
  dir: string
}

export interface BuiltAppModule {
  library: ArtifactKitAppLibrary
  /** The kit path, `app/<name>.mjs`. */
  file: string
  bytes: Buffer
  sha256: string
  /** The packages its bytes come from, the library's own first. */
  packages: BundledPackage[]
  /** The bare names it imports: only `react` and `react-dom`. */
  imports: string[]
}

/** The names a module's own code imports from outside it, by what the build answers them with. */
const REACT_NAMES = /^react(?:\/jsx-runtime|\/jsx-dev-runtime)?$/
const REACT_DOM_NAMES = /^react-dom(?:\/client)?$/

/** A library's own source folder, for one written in this repository (`source`). */
const sourceDirOf = (library: ArtifactKitAppLibrary) => (library.source ? dirname(join(REPO_ROOT, ...library.source.split('/'))) : undefined)

/** The entry module of each library, as source: named exports listed so CommonJS packages export them too. */
function entrySource(library: ArtifactKitAppLibrary): string {
  if (library.source) return `export * from ${JSON.stringify(join(REPO_ROOT, ...library.source.split('/')).split(sep).join('/'))}`
  const namesOf = (specifier: string) => {
    const previous = process.env.NODE_ENV
    const loadedBefore = new Set(Object.keys(requireFromApp.cache))
    process.env.NODE_ENV = 'production'
    try {
      return Object.keys(requireFromApp(specifier) as object).filter(name => name !== 'default' && name !== '__esModule')
    } finally {
      // Forget the production build this loaded: left in the module cache, it would be the `react` of
      // everything this process loads later (a test run's react-dom in development mode then fails, DSK-13)
      for (const id of Object.keys(requireFromApp.cache)) if (!loadedBefore.has(id)) delete requireFromApp.cache[id]
      if (previous === undefined) delete process.env.NODE_ENV
      else process.env.NODE_ENV = previous
    }
  }
  switch (library.package) {
    case 'react': {
      // React is CommonJS: name every export, add the JSX runtime's two functions, and keep a default export
      const names = namesOf('react')
      const runtime = namesOf('react/jsx-runtime').filter(name => !names.includes(name))
      return [
        `import * as React from 'react'`,
        `import { ${runtime.join(', ')} } from 'react/jsx-runtime'`,
        `export const { ${names.join(', ')} } = React`,
        `export { ${runtime.join(', ')} }`,
        `export default React`,
      ].join('\n')
    }
    case 'react-dom': {
      const names = namesOf('react-dom')
      const client = namesOf('react-dom/client').filter(name => !names.includes(name))
      return [
        `import * as ReactDOM from 'react-dom'`,
        `import * as ReactDOMClient from 'react-dom/client'`,
        `export const { ${names.join(', ')} } = ReactDOM`,
        ...(client.length ? [`export const { ${client.join(', ')} } = ReactDOMClient`] : []),
        `export default ReactDOM`,
      ].join('\n')
    }
    case 'lucide-react': {
      // Lucide's own `icons` export is a namespace built by a call, which keeps every icon in an app that
      // imports one. Here it is a plain object of the same icons, which a build drops when nothing reads it.
      const icons = Object.keys((requireFromApp('lucide-react') as { icons: object }).icons)
      const names = namesOf('lucide-react').filter(name => name !== 'icons')
      return [`import { ${names.join(', ')} } from 'lucide-react'`, `export { ${names.join(', ')} }`, `export const icons = { ${icons.join(', ')} }`].join('\n')
    }
    default:
      // ES module packages: re-export the package as published
      return `export * from '${library.package}'`
  }
}

/**
 * Keeps React and ReactDOM outside every module but their own, under one name each. An ES import stays an
 * import; a CommonJS `require("react")` (react-dom, use-sync-external-store) goes through a small module
 * that imports React, so the output never calls `require`, which a browser does not have.
 */
function externalReact(library: ArtifactKitAppLibrary): Plugin {
  const SHIM = 'nexgile-kit-shim'
  return {
    name: 'nexgile-kit-external-react',
    setup(build) {
      if (library.source) {
        // Our own module: Recharts is a kit module of its own, and nothing else from npm may come in,
        // so the module holds only code written here
        build.onResolve({ filter: /^recharts$/ }, () => ({ path: 'recharts', external: true }))
        build.onResolve({ filter: /^[^./]/ }, args =>
          /^react(?:-dom)?(?:\/.*)?$/.test(args.path) || /^[a-zA-Z]:[\\/]/.test(args.path) ? undefined : { errors: [{ text: `${library.package} may import only react, react-dom and recharts, not "${args.path}"` }] },
        )
      }
      build.onResolve({ filter: /^react(?:-dom)?(?:\/.*)?$/ }, args => {
        const target = REACT_NAMES.test(args.path) ? 'react' : REACT_DOM_NAMES.test(args.path) ? 'react-dom' : undefined
        if (!target) return undefined
        // The library's own module bundles itself (react bundles react, react-dom bundles react-dom)
        if (target === library.package) return undefined
        if (args.namespace === SHIM) return { path: target, external: true }
        if (args.kind === 'require-call') return { path: target, namespace: SHIM }
        return { path: target, external: true }
      })
      build.onLoad({ filter: /.*/, namespace: SHIM }, args => ({ contents: `export * from '${args.path}'\nexport { default } from '${args.path}'`, loader: 'js' }))
    },
  }
}

/**
 * Marks each Lucide icon's `createLucideIcon(...)` call pure, so an app's build drops the icons it does
 * not use (Lucide's files do not mark it, and a call is otherwise kept for what it might do).
 */
function pureLucideIcons(): Plugin {
  return {
    name: 'nexgile-kit-pure-lucide-icons',
    setup(build) {
      build.onLoad({ filter: /[\\/]lucide-react[\\/]dist[\\/]esm[\\/]icons[\\/][^\\/]+\.js$/ }, args => ({
        contents: readFileSync(args.path, 'utf8').replace(/\bcreateLucideIcon\(/g, '/* @__PURE__ */ createLucideIcon('),
        loader: 'js',
      }))
    },
  }
}

/** The npm package a bundled file belongs to (the innermost node_modules/<name> of its path). */
function packageDirOf(input: string): string | undefined {
  const parts = input.split(/[\\/]/)
  const at = parts.lastIndexOf('node_modules')
  if (at === -1) return undefined
  const name = parts[at + 1]?.startsWith('@') ? parts.slice(at + 1, at + 3) : parts.slice(at + 1, at + 2)
  return join(RESOLVE_FROM, ...parts.slice(0, at + 1), ...name)
}

/** The packages whose code is in a build, from its metafile, each once, the library's own first. */
function bundledPackages(metafile: Metafile, library: ArtifactKitAppLibrary): BundledPackage[] {
  const dirs = new Set<string>()
  for (const output of Object.values(metafile.outputs)) {
    for (const [input, used] of Object.entries(output.inputs)) {
      if (used.bytesInOutput === 0) continue
      const dir = packageDirOf(input)
      if (dir) dirs.add(dir)
    }
  }
  const packages = [...dirs].map(dir => {
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { name: string; version: string; license?: string }
    return { name: pkg.name, version: pkg.version, license: pkg.license ?? 'UNKNOWN', dir }
  })
  // A package folder can hold a nested package.json (es6/package.json); keep one row per name and version
  const unique = new Map(packages.map(item => [`${item.name}@${item.version}`, item]))
  return [...unique.values()].sort((a, b) => (a.name === library.package ? -1 : b.name === library.package ? 1 : a.name.localeCompare(b.name)))
}

/** The names a build imports from outside itself (its external imports), from its metafile. */
function externalImportsOf(metafile: Metafile): string[] {
  const found = new Set<string>()
  for (const output of Object.values(metafile.outputs)) {
    for (const item of output.imports) if (item.external) found.add(item.path)
  }
  return [...found].sort()
}

/**
 * Lucide's module keeps its pure marks (`@__PURE__` comments), so an app's build drops the icons it does
 * not use (ART-67). esbuild drops them whenever it minifies whitespace, so that module is minified
 * without it and then loses its indentation and file-name comments here instead.
 */
function keepsPureMarks(library: ArtifactKitAppLibrary): boolean {
  return library.package === 'lucide-react'
}

/**
 * The text without esbuild's `// <file>` lines, indentation and blank lines. Throws unless it minifies
 * to the same code as before, which a line inside a multi-line string or template would not.
 */
async function compactWhitespace(text: string): Promise<string> {
  const compact = text
    .split('\n')
    .filter(line => !/^\s*\/\/ /.test(line))
    .map(line => line.trimStart())
    .filter(line => line !== '')
    .join('\n')
  const minified = async (code: string) => (await transform(code, { minify: true, format: 'esm', charset: 'utf8', legalComments: 'none' })).code
  if ((await minified(compact)) !== (await minified(text))) throw new Error('compacting the module changed its code')
  return compact
}

/** Builds one library's module in memory. */
export async function buildAppModule(library: ArtifactKitAppLibrary): Promise<BuiltAppModule> {
  const file = library.files[0]!
  const pureMarks = keepsPureMarks(library)
  const result = await build({
    stdin: { contents: entrySource(library), resolveDir: RESOLVE_FROM, sourcefile: `${library.package.replace(/[@/]/g, '-')}-entry.js`, loader: 'js' },
    absWorkingDir: RESOLVE_FROM,
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'browser',
    target: 'es2020',
    minifySyntax: true,
    minifyIdentifiers: true,
    minifyWhitespace: !pureMarks,
    legalComments: 'none',
    charset: 'utf8',
    metafile: true,
    logLevel: 'silent',
    define: { 'process.env.NODE_ENV': '"production"' },
    jsx: 'automatic',
    plugins: [externalReact(library), ...(pureMarks ? [pureLucideIcons()] : [])],
    outfile: file,
  })
  const output = result.outputFiles[0]!
  const packages = bundledPackages(result.metafile!, library)
  // One legal header in place of the packages' own comments (Lucide has one per icon): every package
  // with its version and licence, and where the full texts are
  const header = library.source
    ? `/*! ${library.name} ${library.version} (${library.package}), kit:${file}, built for Nexgile Code app artifacts from ${relative(REPO_ROOT, sourceDirOf(library)!).split(sep).join('/')} (${library.license}). Types: kit:${library.files[1]}. Licence text: kit:${library.licenseFile}. */\n`
    : `/*! ${library.name} ${library.version}, kit:${file}, built for Nexgile Code app artifacts. Contains ${packages
        .map(pkg => `${pkg.name} ${pkg.version} (${pkg.license})`)
        .join(', ')}. Licence texts: kit:${library.licenseFile}. */\n`
  const code = pureMarks ? await compactWhitespace(output.text) : output.text
  const bytes = Buffer.from(header + code, 'utf8')
  return {
    library,
    file,
    bytes,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    packages,
    imports: externalImportsOf(result.metafile!),
  }
}

/** Builds every library's module, in the catalog's order. */
export async function buildAppModules(): Promise<BuiltAppModule[]> {
  return Promise.all(Object.values(ARTIFACT_KIT_APP_LIBRARIES).map(library => buildAppModule(library)))
}

/** Builds every module into `kitDir` (`<kitDir>/app/react.mjs` ...). */
export async function writeAppModules(kitDir: string): Promise<BuiltAppModule[]> {
  const built = await buildAppModules()
  for (const module of built) {
    const to = join(kitDir, ...module.file.split('/'))
    mkdirSync(dirname(to), { recursive: true })
    writeFileSync(to, module.bytes)
  }
  return built
}

/** The licence text of a package: its LICENSE / LICENCE / COPYING file. */
function licenceTextOf(dir: string): string {
  const name = readdirSync(dir).find(file => /^(?:licen[cs]e|copying)(?:\.(?:md|txt))?$/i.test(file))
  if (!name) throw new Error(`no licence file in ${relative(REPO_ROOT, dir).split(sep).join('/')}`)
  return readFileSync(join(dir, name), 'utf8').replace(/\r\n/g, '\n').trim()
}

/** The kit's licence file for a built module: every package in it, with its licence text. */
export function licenceFileText(module: BuiltAppModule): string {
  const { library } = module
  if (library.source) {
    return [
      `${library.name} ${library.version} (${library.package}) as kit:${module.file} (Nexgile Code artifact kit, ART-69).`,
      `Written for Nexgile Code; licensed under the ${library.license} licence below.`,
      '',
      `${'='.repeat(72)}\nNexgile Code (${library.license})\n${'='.repeat(72)}\n\n${readFileSync(join(REPO_ROOT, 'LICENSE'), 'utf8').replace(/\r\n/g, '\n').trim()}`,
      '',
    ].join('\n')
  }
  const head = [
    `${library.name} ${library.version} as kit:${module.file} (Nexgile Code artifact kit, ART-66).`,
    `This file holds the code of the packages below, built into one module with esbuild. Each is listed with its licence.`,
  ].join('\n')
  const sections = module.packages.map(pkg => `${'='.repeat(72)}\n${pkg.name} ${pkg.version} (${pkg.license})\n${'='.repeat(72)}\n\n${licenceTextOf(pkg.dir)}`)
  return `${head}\n\n${sections.join('\n\n')}\n`
}

/** The manifest entry for a built module. */
export function manifestEntryOf(module: BuiltAppModule): Record<string, unknown> {
  const { library } = module
  return {
    file: module.file,
    name: `${library.name} (ES module for app artifacts)`,
    version: library.version,
    license: library.license,
    licenseFile: library.licenseFile,
    source: library.source ? `nexgile-code ${relative(REPO_ROOT, sourceDirOf(library)!).split(sep).join('/')}` : `npm:${library.package}@${library.version}/package.json`,
    builtFrom: library.package,
    ...(module.packages.length > 1 ? { contains: module.packages.slice(1).map(pkg => `${pkg.name} ${pkg.version} (${pkg.license})`) } : {}),
    bytes: module.bytes.length,
    sha256: module.sha256,
  }
}

/** The library's type declarations: `tsc` over its source, each file's declarations in the entry's order, as one module. */
export interface BuiltAppTypes {
  library: ArtifactKitAppLibrary
  /** The kit path, `app/<name>.d.ts`. */
  file: string
  text: string
  sha256: string
}

/** Writes one declaration file for a library written here (`source`): what an app may import from it, with its comments. */
export function buildAppTypes(library: ArtifactKitAppLibrary): BuiltAppTypes {
  const entry = join(REPO_ROOT, ...library.source!.split('/'))
  const dir = dirname(entry)
  const order = [...readFileSync(entry, 'utf8').matchAll(/^export \* from '\.\/([\w-]+)'$/gm)].map(match => match[1]!)
  const files = order.map(name => [join(dir, `${name}.tsx`), join(dir, `${name}.ts`)].find(existsSync)!)
  const emitted = new Map<string, string>()
  const program = ts.createProgram(files, {
    declaration: true,
    emitDeclarationOnly: true,
    jsx: ts.JsxEmit.ReactJSX,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    target: ts.ScriptTarget.ES2020,
    strict: true,
    skipLibCheck: true,
    removeComments: false,
    types: [],
    outDir: join(dir, '.d.ts-out'),
  })
  const problems = ts.getPreEmitDiagnostics(program)
  if (problems.length) throw new Error(ts.formatDiagnostics(problems, { getCanonicalFileName: name => name, getCurrentDirectory: () => REPO_ROOT, getNewLine: () => '\n' }))
  program.emit(undefined, (name, text) => emitted.set(name.split(sep).join('/').replace(/^.*\/([\w-]+)\.d\.ts$/, '$1'), text))
  // One module: the imports from npm merged, those between the files dropped (their names are all here)
  const imports = new Map<string, Set<string>>()
  const bodies: string[] = []
  for (const name of order) {
    const text = emitted.get(name)
    if (text === undefined) throw new Error(`tsc wrote no declarations for ${name}`)
    const body: string[] = []
    for (const line of text.replace(/\r\n/g, '\n').split('\n')) {
      const imported = /^import (?:type )?\{([^}]*)\} from '([^']+)';$/.exec(line)
      if (imported) {
        if (!imported[2]!.startsWith('.')) {
          const names = imports.get(imported[2]!) ?? new Set<string>()
          for (const part of imported[1]!.split(',')) if (part.trim()) names.add(part.trim().replace(/^type\s+/, ''))
          imports.set(imported[2]!, names)
        }
        continue
      }
      if (/^import /.test(line)) throw new Error(`${name}.d.ts: an import the types file cannot merge: ${line}`)
      body.push(line)
    }
    bodies.push(`// ── ${name} ${'─'.repeat(Math.max(4, 66 - name.length))}\n\n${body.join('\n').trim()}`)
  }
  const head = [
    `/**`,
    ` * ${library.name} ${library.version}: the types of \`${library.imports[0]}\` (kit:${library.files[0]}) for app artifacts.`,
    ` * Written by scripts/artifact-kit-app.ts from ${relative(REPO_ROOT, dir).split(sep).join('/')}: do not edit by hand.`,
    ` */`,
    ...[...imports].sort(([a], [b]) => a.localeCompare(b)).map(([from, names]) => `import type { ${[...names].sort().join(', ')} } from '${from}';`),
  ].join('\n')
  const text = `${head}\n\n${bodies.join('\n\n')}\n`
  return { library, file: library.files[1]!, text, sha256: createHash('sha256').update(text).digest('hex') }
}

/** The manifest entry for a library's types file. */
export function typesManifestEntryOf(types: BuiltAppTypes): Record<string, unknown> {
  const { library } = types
  return {
    file: types.file,
    name: `${library.name} (types for app artifacts)`,
    version: library.version,
    license: library.license,
    licenseFile: library.licenseFile,
    source: `nexgile-code ${relative(REPO_ROOT, sourceDirOf(library)!).split(sep).join('/')} (tsc declarations)`,
    sha256: types.sha256,
  }
}

/** Installed version of a package, as the app resolves it. */
export function installedVersionOf(name: string): string {
  return (JSON.parse(readFileSync(requireFromApp.resolve(`${name}/package.json`), 'utf8')) as { version: string }).version
}

if (import.meta.main) {
  const check = process.argv.includes('--check')
  const manifestPath = join(SOURCE_KIT_DIR, 'manifest.json')
  const manifestText = readFileSync(manifestPath, 'utf8')
  const manifest = JSON.parse(manifestText) as { files: Array<Record<string, unknown>> }
  const built = await buildAppModules()
  const stale: string[] = []
  for (const module of built) {
    const installed = module.library.source ? module.library.version : installedVersionOf(module.library.package)
    if (installed !== module.library.version) {
      console.error(`✗ ${module.library.package} ${installed} is installed; kit-catalog.ts pins ${module.library.version}. Change ARTIFACT_KIT_APP_LIBRARIES with the dependency.`)
      process.exit(1)
    }
    const licencePath = join(SOURCE_KIT_DIR, ...module.library.licenseFile.split('/'))
    const licence = licenceFileText(module)
    if (!existsSync(licencePath) || readFileSync(licencePath, 'utf8') !== licence) {
      stale.push(module.library.licenseFile)
      if (!check) writeFileSync(licencePath, licence)
    }
    const entry = manifestEntryOf(module)
    const at = manifest.files.findIndex(item => item.file === module.file)
    if (at === -1) manifest.files.push(entry)
    else manifest.files[at] = entry
  }
  // The types of the libraries written here, kept in the kit folder
  for (const library of Object.values(ARTIFACT_KIT_APP_LIBRARIES) as ArtifactKitAppLibrary[]) {
    if (!library.source) continue
    const types = buildAppTypes(library)
    const typesPath = join(SOURCE_KIT_DIR, ...types.file.split('/'))
    if (!existsSync(typesPath) || readFileSync(typesPath, 'utf8') !== types.text) {
      stale.push(types.file)
      if (!check) {
        mkdirSync(dirname(typesPath), { recursive: true })
        writeFileSync(typesPath, types.text)
      }
    }
    const entry = typesManifestEntryOf(types)
    const at = manifest.files.findIndex(item => item.file === types.file)
    if (at === -1) manifest.files.push(entry)
    else manifest.files[at] = entry
  }
  const nextManifest = `${JSON.stringify(manifest, null, '\t')}\n`
  if (nextManifest !== manifestText) {
    stale.push('manifest.json')
    if (!check) writeFileSync(manifestPath, nextManifest)
  }
  const total = built.reduce((sum, module) => sum + module.bytes.length, 0)
  for (const module of built) console.log(`  kit:${module.file}  ${(module.bytes.length / 1024).toFixed(1)} KB  ${module.packages.length} packages  imports ${module.imports.join(', ') || 'nothing'}`)
  console.log(`  total ${(total / 1024).toFixed(1)} KB (esbuild ${esbuildVersion})`)
  if (check && stale.length) {
    console.error(`✗ out of date: ${stale.join(', ')}. Run bun run artifacts:app-kit.`)
    process.exit(1)
  }
  console.log(check ? '✓ the app modules match the manifest' : stale.length ? `✓ wrote ${stale.join(', ')}` : '✓ nothing to change')
}
