/**
 * Builds `nexgile` as one file for each system, with everything in it: nothing has to be installed before it, not even Bun or Node.
 *
 *     bun scripts/build.ts [<system> …] [--no-archive] [--release]      the system of this computer when none is named; `all` for the six
 *
 * `--release` signs what macOS and Windows want signed (sign.ts), and stops when it cannot.
 *
 * Into `dist/terminal/`: the folder `<system>/nexgile/` and the file `nexgile-<system>.tar.gz` (`.zip` for Windows).
 *
 *     bin/nexgile            the program: the chat window, and the engine that works on the chats (src/program.ts). One file, on the screen in 50 ms
 *     lib/vendor/bun/        the runtime of the agent's helper programs
 *     lib/node_modules/      what is no JavaScript: the Agent SDK's program, ripgrep, the library for pictures; and the CodeGraph engine
 *     lib/resources/         what the desktop app ships for its agent too: skills, modes, rules, themes, the tools for documents
 *     lib/licenses/          the licences of all of it
 *     lib/version.json       the version and the system
 *
 * A release is built on a computer of each system (.github/workflows/release.yml), a try on any computer.
 */
import { createHash } from 'node:crypto'
import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { BunPlugin } from 'bun'
import { buildPiAgentServer } from '../../../packages/pi-agent-server/build.ts'
import { buildAppBuildWorker } from '../../../scripts/build/app-build-worker.ts'
import { copyCodeGraph, copyRipgrep, downloadBun, downloadRipgrepPrebuilt, downloadUv, platformBinaryPkg, windowsTar, type BuildConfig } from '../../../scripts/build/common.ts'
import { editionViteDefine } from '../../../scripts/build/edition.ts'
import { copyLibheif, LIBHEIF_SHIM } from '../../../scripts/build/libheif.ts'
import { takeNewestCodeGraph } from '../../../scripts/build/newest-code-graph.ts'
import { copyResources } from '../../../scripts/build/resource-copy.ts'
import { version } from '../package.json'
import { fetchPackage } from './fetch-package.ts'
import { sign } from './sign.ts'
import { archiveName, isSystem, noteName, programName, SYSTEMS, type ArchiveNote, type System } from './systems.ts'

const HERE = resolve(import.meta.dir, '..')
const ROOT = resolve(HERE, '..', '..')
export const OUT = join(ROOT, 'dist', 'terminal')

/** Of the desktop app's own files the terminal takes these: the commands for documents, and the keys that an update is checked with. */
const FROM_THE_APP = ['bin', 'update-keys']
/** Made or copied by the app's build beside its resources. */
const PACKED_FOR_THE_AGENT = ['artifact-kit', 'axe-core', 'vendor', 'powershell-parser.ps1']

/** The keys of the sign-ins at Slack and Microsoft, which the build of the app takes from the same places. */
const SIGN_IN_KEYS = ['SLACK_OAUTH_CLIENT_ID', 'SLACK_OAUTH_CLIENT_SECRET', 'MICROSOFT_OAUTH_CLIENT_ID', 'MICROSOFT_OAUTH_CLIENT_SECRET']

async function run(command: string[], cwd = ROOT): Promise<void> {
  const made = Bun.spawn(command, { cwd, stdin: 'ignore', stdout: 'ignore', stderr: 'inherit' })
  if ((await made.exited) !== 0) throw new Error(`${command.slice(0, 3).join(' ')} … did not work`)
}

/** libheif stays a file of its own that a person can replace, as its licence wants (scripts/build/libheif.ts). */
const ownLibheif: BunPlugin = {
  name: 'libheif-of-its-own',
  setup(build) {
    build.onResolve({ filter: /^libheif-js\/wasm-bundle$/ }, () => ({ path: join(ROOT, LIBHEIF_SHIM) }))
  },
}

/** A library with files of its own for each system lies in `lib/node_modules/`. */
const besideTheProgram: BunPlugin = {
  name: 'beside-the-program',
  setup(build) {
    build.onResolve({ filter: /^sharp$/ }, ({ path }) => ({ path, namespace: 'beside-the-program' }))
    build.onLoad({ filter: /.*/, namespace: 'beside-the-program' }, ({ path }) => ({
      loader: 'js',
      contents: `import { createRequire } from 'node:module'\nexport default createRequire(__dirname + '/version.json')(${JSON.stringify(path)})`,
    }))
  },
}

async function buildProgram(system: System, to: string): Promise<void> {
  const made = await Bun.build({
    entrypoints: [join(HERE, 'src', 'program.ts')],
    compile: {
      target: SYSTEMS[system].bun,
      outfile: to,
      // Else the program takes over the `.env` of the folder that it is started in, and runs the code that a `bunfig.toml` there names,
      // before anybody said that the folder can be trusted
      autoloadDotenv: false,
      autoloadBunfig: false,
      // Without these the libraries that lie beside the program (sharp) are not found: their `package.json` says which file they begin with
      autoloadPackageJson: true,
      // Only a computer with Windows can write these into the file
      ...(process.platform === 'win32' && SYSTEMS[system].platform === 'win32'
        ? { windows: { title: 'Nexgile', publisher: 'Nexgile', description: 'Nexgile Code in the terminal', version: `${version.split('-')[0]}.0`, icon: join(ROOT, 'apps', 'electron', 'resources', 'icon.ico') } }
        : {}),
    },
    target: 'bun',
    format: 'esm',
    // The code is prepared, so that the engine starts in 0.6 instead of 1.4 seconds. Deeper than one level it is 10 MB more to fetch, and no faster
    bytecode: true,
    bytecodeDepth: 1,
    // The chat window does not load the engine
    splitting: true,
    minify: { syntax: true, whitespace: true },
    external: ['electron'],
    plugins: [ownLibheif, besideTheProgram],
    // Bun writes the folder of the computer that builds in place of `__dirname`
    banner: 'const __nexgileLib = process.getBuiltinModule("node:path").resolve(process.getBuiltinModule("node:fs").realpathSync(process.execPath), "../../lib");',
    define: {
      __dirname: '__nexgileLib',
      ...editionViteDefine('standard'),
      ...Object.fromEntries(SIGN_IN_KEYS.map((name) => [`process.env.${name}`, JSON.stringify(process.env[name] ?? '')])),
    },
  })
  if (!made.success) throw new AggregateError(made.logs, `nexgile for ${system} could not be built`)
  if (readFileSync(to).includes(ROOT)) throw new Error(`The program for ${system} names a folder of this computer (${ROOT})`)
  chmodSync(to, 0o755)
}

/** The parts that are the same on every system. They are made once and copied. */
async function buildShared(lib: string): Promise<void> {
  const resources = join(lib, 'resources')
  const packed = join(lib, '.packed')
  copyResources(resources)
  await run([process.execPath, 'scripts/copy-assets.ts', '--resources-only', `--out=${packed}`], join(ROOT, 'apps', 'electron'))
  const wanted = new Set([...readdirSync(join(ROOT, 'packages', 'agent-resources', 'resources')), ...FROM_THE_APP])
  for (const name of readdirSync(resources)) if (!wanted.has(name)) rmSync(join(resources, name), { recursive: true })
  // Programs of this computer that an earlier build of the app left there
  for (const one of readdirSync(join(resources, 'bin'), { withFileTypes: true })) if (one.isDirectory()) rmSync(join(resources, 'bin', one.name), { recursive: true })
  for (const name of PACKED_FOR_THE_AGENT) {
    rmSync(join(resources, name), { recursive: true, force: true })
    renameSync(join(packed, name), join(resources, name))
  }
  rmSync(packed, { recursive: true })
  copyLibheif(resources)
  cpSync(join(ROOT, 'packages', 'code-graph', 'host'), join(resources, 'code-graph'), { recursive: true })
  await buildPiAgentServer(undefined, { outDir: join(resources, 'pi-agent-server'), define: editionViteDefine('standard') })

  await buildAppBuildWorker(lib)
  rmSync(join(lib, 'meta'), { recursive: true })
  const worker = Bun.resolveSync('@earendil-works/pi-codemode/worker', join(ROOT, 'packages', 'shared'))
  await run([process.execPath, 'run', 'esbuild', worker, '--bundle', '--platform=node', '--format=esm', '--log-level=warning', `--outfile=${join(lib, 'codemode-worker.mjs')}`])
  copyFileSync(Bun.resolveSync('quickjs-wasi/quickjs.wasm', resolve(worker, '..')), join(lib, 'quickjs.wasm'))
  await run([process.execPath, 'run', 'esbuild', 'packages/shared/src/unified-network-interceptor.ts', '--bundle', '--platform=node', '--format=cjs', '--log-level=warning',
    `--outfile=${join(lib, 'dist', 'interceptor.cjs')}`])
}

/** Each licence text of what is in the file, with the runtime and the programs. */
async function licences(lib: string, isRelease: boolean): Promise<void> {
  // A release also wants the owner's word on each exception, as the one of the app does
  await run([process.execPath, 'scripts/licenses/collect.ts', '--entry', 'apps/terminal', '--check', ...(isRelease ? ['--require-approved'] : []), '--out', join(lib, 'licenses')])
}

/** The programs and libraries of one system. */
async function buildNative(system: System, lib: string): Promise<void> {
  const { platform, arch } = SYSTEMS[system]
  const config: BuildConfig = { platform, arch, rootDir: ROOT, electronDir: lib }
  const modules = join(lib, 'node_modules')
  const isThisOne = platform === process.platform && arch === process.arch
  const take = async (name: string, to = join(modules, name)) => {
    const installed = join(ROOT, 'node_modules', name)
    if (existsSync(installed)) cpSync(installed, to, { recursive: true, dereference: true })
    else await fetchPackage(ROOT, name, to)
  }

  await take(`@anthropic-ai/${platformBinaryPkg(config)}`, join(modules, '@anthropic-ai', 'claude-agent-sdk-binary'))
  if (isThisOne) copyRipgrep(config)
  else {
    mkdirSync(join(modules, '@vscode', 'ripgrep'), { recursive: true })
    for (const name of ['package.json', 'LICENSE']) copyFileSync(join(ROOT, 'node_modules', '@vscode', 'ripgrep', name), join(modules, '@vscode', 'ripgrep', name))
    downloadRipgrepPrebuilt(config, join(modules, '@vscode', 'ripgrep', 'bin'))
  }
  for (const name of ['sharp', '@img/colour', 'detect-libc', 'semver', `@img/sharp-${system}`]) await take(name)
  // On Windows the library is inside the package before
  if (platform !== 'win32') await take(`@img/sharp-libvips-${system}`)
  copyCodeGraph(config)
  await downloadBun(config)
  await downloadUv(config)
}

async function pack(system: System): Promise<string> {
  const folder = join(OUT, system)
  const file = join(OUT, archiveName(system))
  for (const old of [file, join(OUT, noteName(system))]) rmSync(old, { force: true })
  if (SYSTEMS[system].platform !== 'win32') {
    // Nobody's name and number in it, whoever builds it
    const isGnu = Bun.spawnSync(['tar', '--version']).stdout.toString().includes('GNU')
    await run(['tar', ...(isGnu ? ['--sort=name', '--owner=0', '--group=0', '--numeric-owner'] : ['--uid', '0', '--gid', '0', '--uname', '', '--gname', '']), '-czf', file, '-C', folder, 'nexgile'])
  } else if (process.platform === 'win32') await run([windowsTar(), '-a', '-cf', file, '-C', folder, 'nexgile'])
  else await run(['zip', '-q', '-r', '-X', file, 'nexgile'], folder)
  const hash = createHash('sha256')
  for await (const part of Bun.file(file).stream()) hash.update(part)
  const note: ArchiveNote = { version, system, file: archiveName(system), size: Bun.file(file).size, sha256: hash.digest('hex') }
  writeFileSync(join(OUT, noteName(system)), `${JSON.stringify(note)}\n`)
  return file
}

export async function build(systems: readonly System[], { isPacked = true, isRelease = false } = {}): Promise<string[]> {
  const shared = join(OUT, '.shared')
  rmSync(shared, { recursive: true, force: true })
  mkdirSync(shared, { recursive: true })
  const made: string[] = []
  // As the desktop app's build does: the newest CodeGraph engine, or the one that a release looked up once for all its files
  if (isRelease || process.env.NXGRAPH_VERSION) await takeNewestCodeGraph({ required: isRelease })
  try {
    await buildShared(shared)
    await licences(shared, isRelease)
    for (const system of systems) {
      console.log(`nexgile ${version} for ${system}`)
      const folder = join(OUT, system, 'nexgile')
      rmSync(join(OUT, system), { recursive: true, force: true })
      cpSync(shared, join(folder, 'lib'), { recursive: true })
      await buildNative(system, join(folder, 'lib'))
      writeFileSync(join(folder, 'lib', 'version.json'), `${JSON.stringify({ version, system })}\n`)
      mkdirSync(join(folder, 'bin'))
      await buildProgram(system, join(folder, 'bin', programName(system)))
      if (isRelease) await sign(SYSTEMS[system].platform, folder)
      made.push(isPacked ? await pack(system) : folder)
    }
  } finally {
    rmSync(shared, { recursive: true, force: true })
  }
  return made
}

if (import.meta.main) {
  const asked = process.argv.slice(2)
  const isPacked = !asked.includes('--no-archive')
  const isRelease = asked.includes('--release')
  const names = asked.filter((name) => !name.startsWith('--'))
  const systems = names.includes('all') ? Object.keys(SYSTEMS) : names.length ? names : [`${process.platform}-${process.arch}`]
  const unknown = [...systems.filter((name) => !isSystem(name)), ...asked.filter((name) => name.startsWith('--') && name !== '--no-archive' && name !== '--release')]
  if (unknown.length > 0) {
    console.error(`unknown: ${unknown.join(', ')}. There are --no-archive, --release, all, ${Object.keys(SYSTEMS).join(', ')}.`)
    process.exit(2)
  }
  for (const file of await build(systems.filter(isSystem), { isPacked, isRelease })) console.log(file)
}
