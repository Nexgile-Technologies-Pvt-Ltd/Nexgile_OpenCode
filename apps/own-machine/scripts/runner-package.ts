/**
 * MCH-11 (#2336): makes the runner for machines with Windows and macOS, on such a machine and for it alone: `bun scripts/runner-package.ts` in a checkout with its
 * packages installed. Into `dist/machine/` of the repository: `nexgile-runner-<system>-<processor>.tar.gz`, which ./release.ts puts into the signed release.
 *
 * It is what infra/Dockerfile.runner puts into the image, as far as it is of use there: the runner's own source code with the packages that it needs, the resources for the
 * agent, Bun, Node.js, gh, uv and Chromium. `links.json` names the packages of the repository that lead to each other: a link of Windows holds a whole path, so
 * the machine makes them where it unpacks the file (src/native/packages.ts).
 */
import { createHash } from 'node:crypto'
import { chmodSync, copyFileSync, cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { removeFolder } from '@nexgile/shared/utils/remove-folder'
import { OUT } from './build.ts'

const ROOT = resolve(import.meta.dir, '../../..')
const isWindows = process.platform === 'win32'
const SYSTEM = isWindows ? 'windows' : process.platform === 'darwin' ? 'macos' : null
export type PackageTarget = 'windows-x64' | 'macos-arm64' | 'macos-x64'

export const NODE_VERSION = '24.24.0'
const GH_VERSION = '2.106.0'
const UV_VERSION = '0.10.6'
/** Each was read from the list that its makers publish beside the files of that version, as for the image (infra/runner/README.md, "Versions"). */
const DOWNLOADS: Record<PackageTarget, Record<'node' | 'gh' | 'uv', [url: string, sha256: string]>> = {
  'windows-x64': {
    node: [`https://nodejs.org/dist/v${NODE_VERSION}/node-v${NODE_VERSION}-win-x64.zip`, '97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc'],
    gh: [`https://github.com/cli/cli/releases/download/v${GH_VERSION}/gh_${GH_VERSION}_windows_amd64.zip`, 'd406f442ca0baa3d3e9c695e9cded1aa48e67dad3294b8947e5ab84f980b4844'],
    uv: [`https://github.com/astral-sh/uv/releases/download/${UV_VERSION}/uv-x86_64-pc-windows-msvc.zip`, 'b27eb789f281e398a82197477de727fc8faf08605152115686da2c3cba0d25f7'],
  },
  'macos-arm64': {
    node: [`https://nodejs.org/dist/v${NODE_VERSION}/node-v${NODE_VERSION}-darwin-arm64.tar.gz`, 'a729e07b7a04780eaf657544ab0a6d6c25a64a06f835cbc4caf50d9fe4126e14'],
    gh: [`https://github.com/cli/cli/releases/download/v${GH_VERSION}/gh_${GH_VERSION}_macOS_arm64.zip`, '22b2b723dfbc69b6022b1b08604ff51c0db5aa8b6774b4ced1a47b8413a995d6'],
    uv: [`https://github.com/astral-sh/uv/releases/download/${UV_VERSION}/uv-aarch64-apple-darwin.tar.gz`, '3993249d8f51deaf34cfce037e57e294e82267ff1f9dc45b7983a17afaf065b4'],
  },
  'macos-x64': {
    node: [`https://nodejs.org/dist/v${NODE_VERSION}/node-v${NODE_VERSION}-darwin-x64.tar.gz`, '584e8ea7a28ae61bd74d550c23883026b6febf7c0def35588a0ff62128875272'],
    gh: [`https://github.com/cli/cli/releases/download/v${GH_VERSION}/gh_${GH_VERSION}_macOS_amd64.zip`, 'f43a04a5ffe0717e2e39d7591cbc50db24c6c38d09d0ea4998be27cd197758e3'],
    uv: [`https://github.com/astral-sh/uv/releases/download/${UV_VERSION}/uv-x86_64-apple-darwin.tar.gz`, 'd7647571fb17a5107d4d23cc190418039c157fd7361ddb59bc6f8127a49e3eac'],
  },
}

/** What the runner loads of the repository, as infra/Dockerfile.runner leaves it in the image. */
const WITHOUT_SOURCE = new Set(['apps/electron', 'apps/test-client', 'apps/platform-api', 'apps/web', 'packages/app-ui', 'packages/db'])
const NOT_LOADED = /^(?:packages\/agent-resources\/resources|packages\/code-graph\/vendor|apps\/cloud-runner\/engine)\//
const WORKSPACES = ['nexgile-code', '@nexgile/cloud-runner', '@nexgile/pi-agent-server']
/** CTL-13: the checks of messages are those of the Runtime of agents, whose other packages nothing here loads. */
const MORE_LINKS = ['agent-runtime', 'agent-spec', 'text-vectors']

/** Those of Apple that need nothing but their own file. `cc`, `swift` and what else builds also gets the folder of the SDK from the one in /usr/bin, and stays there. */
export const APPLE_PROGRAMS = ['git', 'make', 'gnumake', 'python3', 'pip3'] as const

const say = (text: string) => process.stdout.write(`${text}\n`)
/** The `tar` of the system, which reads zip files on both: the one of Git for Windows does not. */
const TAR = isWindows ? `${process.env.SystemRoot ?? 'C:\\Windows'}\\System32\\tar.exe` : '/usr/bin/tar'

async function must(argv: string[], cwd: string, env: Record<string, string> = {}): Promise<void> {
  say(`> ${argv.slice(0, 6).join(' ')}`)
  const code = await Bun.spawn(argv, { cwd, env: { ...process.env, ...env }, stdin: 'ignore', stdout: 'inherit', stderr: 'inherit' }).exited
  if (code !== 0) throw new Error(`${argv[0]} ended with ${code}`)
}

async function fetched(work: string, [url, sha256]: [string, string]): Promise<string> {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`${url} answers ${response.status}`)
  const bytes = new Uint8Array(await response.arrayBuffer())
  if (createHash('sha256').update(bytes).digest('hex') !== sha256) throw new Error(`${url} is not the file that was checked`)
  const [archive, folder] = [join(work, url.split('/').at(-1)!), join(work, `${url.split('/').at(-1)!}.d`)]
  writeFileSync(archive, bytes)
  mkdirSync(folder)
  await must([TAR, '-xf', archive, '-C', folder], work)
  const inside = readdirSync(folder)
  return inside.length === 1 && lstatSync(join(folder, inside[0]!)).isDirectory() ? join(folder, inside[0]!) : folder
}

/** The tracked files of the apps and the packages, without their tests, and what the runner reads from elsewhere. `../test/runner-package.test.ts` looks for one that is missing. */
export function sourceFiles(): string[] {
  const listed = Bun.spawnSync(['git', 'ls-files', '-z', 'apps', 'packages', 'patches', 'package.json', 'bun.lock', 'bunfig.toml', 'infra/runner/security/provider-hosts.json'], { cwd: ROOT, maxBuffer: 64 * 1024 ** 2 })
  if (listed.exitCode !== 0) throw new Error('git does not list the files')
  return listed.stdout.toString().split('\0').filter(Boolean).filter((file) => {
    const top = file.split('/').slice(0, 2).join('/')
    // `bun install` wants the package.json of every workspace
    return file.endsWith('/package.json') && file.split('/').length === 3 ? true : !WITHOUT_SOURCE.has(top) && !(NOT_LOADED.test(file) && !/vendor\/[^/]+\.tgz$/.test(file)) && !/\/(?:__tests__|test|tests|e2e)\//.test(file)
  })
}

async function sources(to: string): Promise<void> {
  for (const file of sourceFiles()) {
    mkdirSync(dirname(join(to, file)), { recursive: true })
    copyFileSync(join(ROOT, file), join(to, file))
  }
}

/** Takes the links of `bun install` out again, and says where they led. */
function linksOf(app: string): Array<[name: string, to: string]> {
  const links: Array<[string, string]> = []
  for (const kind of ['apps', 'packages']) {
    for (const folder of readdirSync(join(app, kind))) {
      const manifest = join(app, kind, folder, 'package.json')
      if (!existsSync(manifest)) continue
      const { name } = JSON.parse(readFileSync(manifest, 'utf8')) as { name: string }
      const at = join(app, 'node_modules', name)
      const isThere = lstatSync(at, { throwIfNoEntry: false })
      if (!isThere && !(kind === 'packages' && MORE_LINKS.includes(folder))) continue
      if (isThere) rmSync(at, { recursive: true, force: true })
      links.push([name, `${kind}/${folder}`])
    }
  }
  return links
}

/** Links below `folder` that lead elsewhere are of no use in a file that is unpacked at another place. */
function withoutLinks(folder: string): void {
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    const path = join(folder, entry.name)
    if (entry.isSymbolicLink()) throw new Error(`${path} is a link`)
    if (entry.isDirectory()) withoutLinks(path)
  }
}

export async function runnerPackage(): Promise<string> {
  const target = `${SYSTEM}-${process.arch}` as PackageTarget
  const downloads = DOWNLOADS[target]
  if (!SYSTEM || !downloads) throw new Error(`there is no such package for ${process.platform} on ${process.arch}`)
  const name = `nexgile-runner-${target}`
  const [work, to] = [join(OUT, `${name}.work`), join(OUT, name)]
  for (const folder of [work, to]) {
    rmSync(folder, { recursive: true, force: true })
    mkdirSync(folder, { recursive: true })
  }
  const at = (...parts: string[]) => join(to, ...parts)
  const exe = isWindows ? '.exe' : ''

  await must([process.execPath, 'run', 'server:build:subprocess'], ROOT)
  await must([process.execPath, 'scripts/copy-assets.ts', '--resources-only', `--out=${at('resources', 'resources')}`], join(ROOT, 'apps/electron'))

  await sources(at('app'))
  cpSync(join(ROOT, 'packages/pi-agent-server/dist'), at('app', 'packages/pi-agent-server/dist'), { recursive: true })
  await must([process.execPath, 'install', '--frozen-lockfile', '--production', '--ignore-scripts', ...WORKSPACES.flatMap((one) => ['--filter', one])], at('app'), { ELECTRON_SKIP_BINARY_DOWNLOAD: '1' })
  for (const needless of ['node_modules/.bin', 'node_modules/.cache', 'packages/code-graph/vendor', 'patches']) rmSync(at('app', needless), { recursive: true, force: true })
  // the root's preload is for the desktop app's own start; whoever starts the runner here names no folder with a bunfig of an agent
  const links = linksOf(at('app'))
  for (const found of new Bun.Glob('**/node_modules/.bin').scanSync({ cwd: at('app'), onlyFiles: false, dot: true })) rmSync(at('app', found), { recursive: true, force: true })
  withoutLinks(at('app'))
  writeFileSync(at('links.json'), JSON.stringify(links))

  mkdirSync(at('bin'), { recursive: true })
  mkdirSync(at('notices'), { recursive: true })
  copyFileSync(process.execPath, at('bin', `bun${exe}`))
  const [node, gh, uv] = [await fetched(work, downloads.node), await fetched(work, downloads.gh), await fetched(work, downloads.uv)]
  copyFileSync(join(node, isWindows ? 'node.exe' : 'bin/node'), at('bin', `node${exe}`))
  copyFileSync(join(gh, 'bin', `gh${exe}`), at('bin', `gh${exe}`))
  for (const program of ['uv', 'uvx']) copyFileSync(join(uv, `${program}${exe}`), at('bin', `${program}${exe}`))
  copyFileSync(join(node, 'LICENSE'), at('notices', 'node.txt'))
  copyFileSync(join(gh, 'LICENSE'), at('notices', 'gh.txt'))
  // Node.js brings its npm, which the image leaves to be fetched
  if (isWindows) {
    cpSync(join(node, 'node_modules'), at('bin', 'node_modules'), { recursive: true })
    for (const shim of ['npm', 'npm.cmd', 'npx', 'npx.cmd']) copyFileSync(join(node, shim), at('bin', shim))
  }

  mkdirSync(at('helpers'), { recursive: true })
  for (const helper of ['gh', 'nexgile', 'git-credential-nexgile', 'git-sign-nexgile', 'nexgile-sign-commit']) {
    copyFileSync(join(ROOT, 'infra/runner/bin', helper), at('helpers', helper))
    // for the command line of Windows and for PowerShell, which do not read the first line of a file
    if (isWindows) writeFileSync(at('helpers', `${helper}.cmd`), `@"%~dp0..\\bin\\bun.exe" --no-env-file --config=NUL "%~dp0${helper}" %*\r\n`)
  }
  if (SYSTEM === 'macos') {
    const own = (file: string) => join(import.meta.dir, '..', 'macos', file)
    copyFileSync(own('nohup'), at('helpers', 'nohup'))
    mkdirSync(at('apple'))
    for (const program of APPLE_PROGRAMS) copyFileSync(own('apple-program'), at('apple', program))
  }
  if (!isWindows) for (const folder of ['bin', 'helpers', ...(SYSTEM === 'macos' ? ['apple'] : [])]) for (const file of readdirSync(at(folder))) chmodSync(at(folder, file), 0o755)

  // on Node.js, as in the image: under Bun it does not find the address of the files
  await must([at('bin', `node${exe}`), join(ROOT, 'node_modules/playwright/cli.js'), 'install', 'chromium'], ROOT, { PLAYWRIGHT_BROWSERS_PATH: at('browsers') })
  rmSync(at('browsers', '.links'), { recursive: true, force: true })

  await must([process.execPath, 'scripts/licenses/collect.ts', '--entry', 'apps/cloud-runner', '--check', '--out', at('notices')], ROOT)

  const file = join(OUT, `${name}.tar.gz`)
  await must([TAR, '-czf', `${file}.new`, '-C', to, '.'], OUT)
  renameSync(`${file}.new`, file)
  for (const folder of [work, to]) await removeFolder(folder)
  say(`${file}: ${Math.round(statSync(file).size / 1024 ** 2)} MB`)
  return file
}

if (import.meta.main) await runnerPackage()
