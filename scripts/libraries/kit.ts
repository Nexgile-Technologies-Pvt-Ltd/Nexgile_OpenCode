/**
 * Builds the kit as the package that npm gives to a customer (RDY-5, docs/agents/publish-libraries.md).
 *
 * In the repository the kit is TypeScript that reads two packages beside it. Outside there is neither, so their code and their types go in,
 * and what comes from npm stays a dependency. The command line is the one file of `build.ts`, with the licences of what is in it.
 */
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, sep } from 'node:path'
import { mergeEntries, packageDirsFromMetafiles, readPackageLicence, readPolicy, applyPolicy, describeFinding, renderThirdPartyList, REPO_ROOT, THIRD_PARTY_FILE, type LicenceEntry } from '../licenses/collect.ts'
import { buildCommand } from '../../packages/adk/scripts/build.ts'

const HERE = join(REPO_ROOT, 'packages/adk')
/** What a program can import: `.` is `@nexgile/adk`. */
export const ENTRIES = { '.': 'index.ts', './check': 'check/index.ts', './folders': 'folders/index.ts', './worker': 'worker/index.ts' } as const
/** The packages of this repository whose code goes in. */
const INSIDE = ['adk', 'agent-spec', 'agent-ontology', 'agent-connectors'] as const

interface Manifest { name: string; version: string; dependencies?: Record<string, string>; devDependencies?: Record<string, string>; [field: string]: unknown }
const manifestOf = (name: string): Manifest => JSON.parse(readFileSync(join(REPO_ROOT, 'packages', name, 'package.json'), 'utf8')) as Manifest
const posix = (path: string): string => path.split(sep).join('/')
const nameOf = (entry: string): string => (entry === '.' ? 'index' : entry.slice(2))

/** The code of the kit as modules for Node.js. Gives what it takes from npm. */
async function buildModules(folder: string): Promise<string[]> {
  const [taken, entries] = [new Set<string>(), mkdtempSync(join(tmpdir(), 'nexgile-adk-entries-'))]
  try {
    const entrypoints = Object.entries(ENTRIES).map(([entry, from]) => {
      const file = join(entries, `${nameOf(entry)}.ts`)
      writeFileSync(file, `export * from ${JSON.stringify(posix(join(HERE, 'src', from)))}\n`)
      return file
    })
    const made = await Bun.build({
      entrypoints, outdir: join(folder, 'dist'), target: 'node', format: 'esm', splitting: true, minify: { syntax: true, whitespace: true }, naming: { entry: '[name].js', chunk: 'parts/[name]-[hash].js' },
      plugins: [{
        name: 'only our own code inside',
        setup(build) {
          build.onResolve({ filter: /^[^./]/ }, ({ path }) => {
            if (/^([A-Za-z]:|node:|@nexgile\/)/.test(path)) return undefined
            taken.add(path.split('/').slice(0, path.startsWith('@') ? 2 : 1).join('/'))
            return { path, external: true }
          })
        },
      }],
    })
    if (!made.success) throw new AggregateError(made.logs, 'The kit could not be built')
  } finally {
    rmSync(entries, { recursive: true, force: true })
  }
  return [...taken].sort()
}

/** The types of the entries, and of everything that they name. `@nexgile/agent-spec/schema` becomes the way to its file. */
function buildTypes(folder: string): void {
  const [settings, out] = [mkdtempSync(join(tmpdir(), 'nexgile-adk-types-')), join(folder, 'types')]
  // by their folders: TypeScript writes no types for what it finds in node_modules
  const paths = Object.fromEntries(INSIDE.flatMap((name) => [[`@nexgile/${name}`, [join(REPO_ROOT, 'packages', name, 'src/index.ts')]], [`@nexgile/${name}/*`, [join(REPO_ROOT, 'packages', name, 'src/*/index.ts')]]]))
  try {
    const file = join(settings, 'tsconfig.json')
    writeFileSync(file, JSON.stringify({
      extends: join(HERE, 'tsconfig.json'),
      compilerOptions: { noEmit: false, declaration: true, emitDeclarationOnly: true, rootDir: join(REPO_ROOT, 'packages'), outDir: out, typeRoots: [join(REPO_ROOT, 'node_modules/@types')], paths },
      include: [], files: Object.values(ENTRIES).map((entry) => join(HERE, 'src', entry)),
    }))
    const { success, stdout } = Bun.spawnSync([process.execPath, join(REPO_ROOT, 'node_modules/typescript-7/bin/tsc'), '-p', file], { cwd: REPO_ROOT, stdout: 'pipe', stderr: 'inherit' })
    if (!success) throw new Error(`The types of the kit could not be written:\n${stdout.toString().slice(0, 4_000)}`)
  } finally {
    rmSync(settings, { recursive: true, force: true })
  }
  const all = readdirSync(out, { recursive: true, encoding: 'utf8' }).filter((one) => one.endsWith('.d.ts'))
  for (const name of all) {
    const file = join(out, name)
    const text = readFileSync(file, 'utf8').replaceAll(/(from |import\()(["'])@nexgile\/([a-z-]+)(?:\/([a-z-]+))?\2/g, (_, before: string, quote: string, inside: string, part?: string) => {
      const to = join(out, inside, 'src', part ?? '', 'index.d.ts')
      if (!(INSIDE as readonly string[]).includes(inside) || !existsSync(to)) throw new Error(`${name} names @nexgile/${inside}${part ? `/${part}` : ''}, and its types are not there`)
      const way = posix(relative(dirname(file), to)).replace(/\.d\.ts$/, '.js')
      return `${before}${quote}${way.startsWith('.') ? way : `./${way}`}${quote}`
    })
    // Node.js reads the types of a module by the name that the code would have
    writeFileSync(file, text.replaceAll(/(from |import\()(["'])(\.[^"']*)\.ts\2/g, '$1$2$3.js$2'))
  }
  // only what an entry names, and what that names in turn
  const [named, next] = [new Set<string>(), Object.values(ENTRIES).map((entry) => join(out, 'adk/src', entry.replace(/\.ts$/, '.d.ts')))]
  for (let file; (file = next.pop()) !== undefined; ) {
    if (named.has(file)) continue
    named.add(file)
    for (const [, way] of readFileSync(file, 'utf8').matchAll(/(?:from |import\(|import )["'](\.[^"']*)\.js["']/g)) next.push(join(dirname(file), `${way}.d.ts`))
  }
  for (const name of all) if (!named.has(join(out, name))) rmSync(join(out, name))
}

/** The licences of what the one file of the command line holds. */
function licencesInside(metafile: string): LicenceEntry[] {
  const found = [...packageDirsFromMetafiles([metafile], REPO_ROOT, [REPO_ROOT, HERE]).keys()].map((dir) => ({ ...readPackageLicence(dir), source: 'bundle' as const, dir }))
  const { failures } = applyPolicy(found, readPolicy(join(REPO_ROOT, 'scripts/licenses/policy.json')))
  if (failures.length > 0) throw new Error(`The command line holds what no customer may get: ${failures.map(describeFinding).join('; ')}`)
  return mergeEntries(found)
}

export async function buildKitPackage(folder: string, version: string): Promise<void> {
  mkdirSync(folder, { recursive: true })
  const metafile = join(folder, 'command.meta.json')
  const [taken] = await Promise.all([buildModules(folder), buildCommand(join(folder, 'dist'), { version, metafile })])
  buildTypes(folder)

  const own = manifestOf('adk')
  const known: Record<string, string> = Object.assign({}, ...INSIDE.map((name) => manifestOf(name)).flatMap(({ dependencies, devDependencies }) => [devDependencies, dependencies]))
  const { name, description, license, keywords, homepage, repository, bugs, author, engines } = own
  const dependencies = Object.fromEntries(taken.map((one) => {
    if (known[one] === undefined || known[one].startsWith('workspace:')) throw new Error(`The kit takes ${one} from npm, and no package.json says which version`)
    return [one, known[one]]
  }))
  const manifest = {
    name, version, description, keywords, license, author, homepage, repository, bugs, type: 'module', sideEffects: false, engines, files: ['dist', 'types', 'NOTICE', THIRD_PARTY_FILE],
    exports: Object.fromEntries(Object.entries(ENTRIES).map(([entry, file]) => [entry, { types: `./types/adk/src/${file.replace(/\.ts$/, '.d.ts')}`, default: `./dist/${nameOf(entry)}.js` }])),
    bin: { 'nexgile-agents': 'dist/nexgile-agents.mjs' }, dependencies, publishConfig: { access: 'public' },
  }
  writeFileSync(join(folder, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`)
  const inside = licencesInside(metafile)
  rmSync(metafile)
  writeFileSync(join(folder, THIRD_PARTY_FILE), renderThirdPartyList(inside, { intro: ['The kit is licensed under the Apache License 2.0 (LICENSE, NOTICE). Its command line, dist/nexgile-agents.mjs, is one file that holds', 'the open-source packages listed below, each under its own licence. What package.json names under "dependencies" comes from npm.'] }))
  for (const file of ['LICENSE', 'NOTICE']) copyFileSync(join(REPO_ROOT, file), join(folder, file))
  copyFileSync(join(HERE, 'README.md'), join(folder, 'README.md'))
}
