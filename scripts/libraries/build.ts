/**
 * Builds the files that go to the registries, each from a copy of its sources outside of the repository, so that nothing of a developer's folder
 * gets in. The version is written into the copy: in the repository every library is 0.0.0 and locked against a mistake (`private`).
 */
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, posix } from 'node:path'
import { buildKitPackage } from './kit.ts'
import { folderOf, type Library, REPOSITORY, REPOSITORY_URL, type Version, versionAt } from './packages.ts'

/** The last moment of a file in an archive: the same sources give the same bytes, on every day. */
const MOMENT = { iso: '2026-01-01T00:00:00Z', seconds: '1767225600' }
export const DOTNET = [process.env.DOTNET_ROOT && join(process.env.DOTNET_ROOT, process.platform === 'win32' ? 'dotnet.exe' : 'dotnet'), '/opt/dotnet/dotnet'].find((one) => one && existsSync(one)) ?? 'dotnet'
/** Without the compiler and the nodes of MSBuild that stay for the next build: they hold on to the output of the program that started them, and to its home. */
export const DOTNET_QUIET = { DOTNET_CLI_TELEMETRY_OPTOUT: '1', DOTNET_NOLOGO: '1', DOTNET_SKIP_FIRST_TIME_EXPERIENCE: '1', UseSharedCompilation: 'false', MSBUILDDISABLENODEREUSE: '1' }

/** The line for cmd.exe. Each word stands in quotes and so does the whole line, or a script in `C:\Program Files` with a second word in quotes is looked for as `C:\Program`. */
export function scriptLine(words: string[]): string {
  const wrong = words.find((word) => /["%\r\n]/.test(word))
  if (wrong !== undefined) throw new Error(`cmd.exe would take this apart: ${JSON.stringify(wrong)}`)
  return `"${words.map((word) => `"${word}"`).join(' ')}"`
}

/** Runs a program to its end. What it says is only shown when it fails. */
export async function run(command: string[], { cwd, env = {}, minutes = 10, hide = [] }: { cwd: string; env?: Record<string, string | undefined>; minutes?: number; hide?: string[] }): Promise<string> {
  // on Windows npm and mvn are scripts of the shell, which `which` finds with their ending
  const program = Bun.which(command[0]!) ?? command[0]!
  const isScript = process.platform === 'win32' && /\.(?:cmd|bat)$/i.test(program)
  const child = Bun.spawn(isScript ? ['cmd.exe', '/d', '/s', '/c', scriptLine([program, ...command.slice(1)])] : [program, ...command.slice(1)], { windowsVerbatimArguments: isScript, cwd, env: { ...process.env, ...env }, stdin: 'ignore', stdout: 'pipe', stderr: 'pipe', timeout: minutes * 60_000 })
  const [out, wrong, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
  if (code === 0) return out
  const said = hide.filter((one) => one !== '').reduce((text, secret) => text.replaceAll(secret, '…'), `${out}${wrong}`)
  throw new Error(`"${[basename(command[0]!), ...command.slice(1, 3)].join(' ')}" ended with ${code}:\n${said.slice(-4_000)}`)
}

/** `C:\a folder\file` as a shell of Unix on Windows writes it. */
export const unixPath = (path: string): string => path.replace(/^([a-z]):(?=[\\/])/i, (_, drive: string) => `/${drive.toLowerCase()}`).replaceAll('\\', '/')
let isUnixGpg: boolean | undefined
/** A path for gpg. The one that comes with Git for Windows is a program of Unix: it takes `C:\…` for a name below the folder in which it runs. It says itself where its home is. */
export function gpgPath(path: string): string {
  if (process.platform !== 'win32') return path
  isUnixGpg ??= /: \/[a-z]\//m.test(Bun.spawnSync(['gpg', '--version']).stdout.toString())
  return isUnixGpg ? unixPath(path) : path
}

/** What a page of a registry cannot follow, it can follow afterwards: a way to a file of the repository becomes its address. */
export function readmeFor(text: string, folder: string, version: string): string {
  const inside = text
    // what only somebody with a checkout needs to read
    .replaceAll(/^<!-- in the repository -->\n[\s\S]*?^<!-- end -->\n\n?/gm, '')
    .replaceAll('0.0.0', version)
  return inside.replaceAll(/(!?\[[^\]]*\]\()([^)\s]+)(\))/g, (whole, before: string, to: string, after: string) => {
    if (/^([a-z]+:|#)/i.test(to)) return whole
    const [path = '', place] = to.split('#')
    const at = posix.normalize(posix.join(folder, path))
    if (at.startsWith('..') || !existsSync(join(REPOSITORY, at))) throw new Error(`${folder}/README.md leads to ${to}, and there is no such file`)
    return `${before}${before.startsWith('!') ? `https://raw.githubusercontent.com/${new URL(REPOSITORY_URL).pathname.slice(1)}/main/${at}` : `${REPOSITORY_URL}/blob/main/${at}${place === undefined ? '' : `#${place}`}`}${after}`
  })
}

/** Changes a text in one place, and fails when the place is gone: a version that is not written in would be published as 0.0.0. */
function change(file: string, places: Array<[from: string, to: string]>): void {
  let text = readFileSync(file, 'utf8')
  for (const [from, to] of places) {
    if (text.split(from).length !== 2) throw new Error(`${basename(file)} does not have "${from}" once`)
    text = text.replace(from, () => to)
  }
  writeFileSync(file, text)
}

const only = (folder: string, ending: RegExp): string[] => readdirSync(folder).filter((name) => ending.test(name)).sort().map((name) => join(folder, name))

/** Puts the files into `out` and gives their paths. */
type Build = (stage: string, out: string, version: Version, library: Library) => Promise<void>

async function pack(stage: string, out: string): Promise<void> {
  await run(['npm', 'pack', '--ignore-scripts', '--pack-destination', out], { cwd: stage })
}

const buildPython: Build = async (stage, out, version) => {
  change(join(stage, 'pyproject.toml'), [['version = "0.0.0"', `version = "${version.python}"`], ['"Private :: Do Not Upload", ', '']])
  await run(['uv', 'build', '--quiet', '--no-config', '--out-dir', out, stage], { cwd: stage, env: { SOURCE_DATE_EPOCH: MOMENT.seconds } })
  // uv keeps its folder of results out of Git
  rmSync(join(out, '.gitignore'), { force: true })
}

const BUILDS: Record<string, Build> = {
  async 'npm-runtime'(stage, out, version) {
    const file = join(stage, 'package.json')
    const { private: _, scripts: _scripts, ...manifest } = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>
    writeFileSync(file, `${JSON.stringify({ ...manifest, version: version.text }, null, 2)}\n`)
    await run([process.execPath, join(REPOSITORY, 'node_modules/typescript/bin/tsc'), '-p', stage, '--typeRoots', join(REPOSITORY, 'node_modules/@types')], { cwd: stage })
    await pack(stage, out)
  },
  async 'npm-adk'(stage, out, version, library) {
    rmSync(stage, { recursive: true })
    await buildKitPackage(stage, version.text)
    writeFileSync(join(stage, 'README.md'), readmeFor(readFileSync(join(stage, 'README.md'), 'utf8'), library.folder, version.text))
    await pack(stage, out)
  },
  'pypi-runtime': buildPython,
  'pypi-adk': buildPython,
  async 'maven-runtime'(stage, out, version) {
    change(join(stage, 'pom.xml'), [['<version>0.0.0</version>', `<version>${version.text}</version>`]])
    // the comment of the repository says nothing to whoever reads the file at the registry
    change(join(stage, 'pom.xml'), [[/<!-- The company of a customer[^\n]*-->\n/.exec(readFileSync(join(stage, 'pom.xml'), 'utf8'))![0], '']])
    await run(['mvn', '-q', '-B', '-P', 'central', 'package'], { cwd: stage })
    for (const file of only(join(stage, 'target'), /\.jar$/)) cpSync(file, join(out, basename(file)))
    cpSync(join(stage, 'pom.xml'), join(out, `nexgile-runtime-${version.text}.pom`))
  },
  async 'nuget-runtime'(stage, out, version) {
    await run([DOTNET, 'pack', '-c', 'Release', '--nologo', '-v', 'q', '-o', out, `-p:Version=${version.text}`, '-p:ContinuousIntegrationBuild=true', `-p:PathMap=${stage}=/_/`, ...(process.env.GITHUB_SHA ? [`-p:RepositoryCommit=${process.env.GITHUB_SHA}`] : []), 'src'], { cwd: stage, env: DOTNET_QUIET })
  },
}

/** What is no source of the package: a copy without it cannot let it in. */
const LEFT_OUT = /^(tests?|examples|dist|out|target|bin|obj|node_modules|__pycache__|uv\.lock|\.gitignore|\.venv|\..*_cache)$/

/** Builds one library and gives its files, each with its whole path. */
export async function buildLibrary(library: Library, version: Version, out: string): Promise<string[]> {
  const build = BUILDS[library.id]
  if (!build) throw new Error(`Nobody knows how to build ${library.id}`)
  mkdirSync(out, { recursive: true })
  if (readdirSync(out).length > 0) throw new Error(`${out} is not empty: files of an earlier build would go with it`)
  // the real path: macOS has its temporary folder behind a link, and the compiler of C# would write down the other one
  const stage = join(realpathSync(mkdtempSync(join(tmpdir(), 'nexgile-library-'))), basename(library.folder))
  try {
    const from = folderOf(library)
    if (library.id === 'npm-adk') mkdirSync(stage)
    else {
      // Java keeps its tests beside its sources, below src
      cpSync(from, stage, { recursive: true, filter: (path) => path === from || (!LEFT_OUT.test(basename(path)) && !path.endsWith('.pyc')) })
      writeFileSync(join(stage, 'README.md'), readmeFor(readFileSync(join(from, 'README.md'), 'utf8'), library.folder, versionAt(library.registry, version)))
    }
    await build(stage, out, version, library)
  } finally {
    rmSync(dirname(stage), { recursive: true, force: true })
  }
  return only(out, /./)
}
