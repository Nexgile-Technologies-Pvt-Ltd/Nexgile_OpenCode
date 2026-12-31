/** What Homebrew, winget and npm get of a release, and the package of npm as a person has it: installed, started, updated, cut off. */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { cask, npmPackage, releaseOf, wingetFiles, writePackages } from '../scripts/package-managers'
import { archiveName, manifestKey, SYSTEMS, type System } from '../scripts/systems'
import { FILE, ReleaseHost } from './support/release'

const SYSTEM = `${process.platform}-${process.arch}` as System
const sum = (system: System) => String(Object.keys(SYSTEMS).indexOf(system)).repeat(64)

function manifest(version: string, own = sum(SYSTEM)) {
  const systems = Object.keys(SYSTEMS) as System[]
  return { version, binaries: Object.fromEntries(systems.map((system) => [manifestKey(system), { filename: archiveName(system), sha256: system === SYSTEM ? own : sum(system), size: 1 }])) }
}

let work: string
const works: string[] = []
beforeEach(() => {
  work = realpathSync(mkdtempSync(join(tmpdir(), 'nexgile-packages-')))
  works.push(work)
})
afterAll(() => { for (const one of works) rmSync(one, { recursive: true, force: true }) })

describe('the files for package managers', () => {
  it('take the six programs of a release, each with its checksum, and nothing else than a release', async () => {
    const release = releaseOf(manifest('1.2.0'))
    expect(Object.keys(release.sha256)).toEqual(Object.keys(SYSTEMS))
    const without = manifest('1.2.0')
    delete without.binaries['terminal-linux-arm64']
    expect(() => releaseOf(without)).toThrow('has no program for the terminal on linux-arm64')
    expect(() => releaseOf({ ...manifest('1.2.0'), version: '1.2.0"; system "x' })).toThrow('names no version')
    expect(() => releaseOf(manifest('1.2.0', 'x" end'))).toThrow(`on ${SYSTEM}`)
    expect(() => releaseOf(null)).toThrow('names no version')
  })

  it('name for Homebrew the file and the checksum of each of its four systems', () => {
    const text = cask(releaseOf(manifest('1.2.0')))
    for (const [key, system] of [['arm:', 'darwin-arm64'], ['intel:', 'darwin-x64'], ['arm64_linux:', 'linux-arm64'], ['x86_64_linux:', 'linux-x64']] as const) {
      expect(text).toMatch(new RegExp(`\\b${key} +"${sum(system)}"`))
      // The address that Homebrew makes for this system is the one of the archive
      const [platform, arch] = system.split('-')
      expect(text).toContain(`${platform === 'darwin' ? 'macos' : 'linux'}: "${platform}"`)
      expect(text).toContain(`${arch === 'arm64' ? 'arm' : 'intel'}: "${arch}"`)
      expect(archiveName(system)).toBe(`nexgile-${platform}-${arch}.tar.gz`)
    }
    expect(text).toContain('url "https://code.nexgile.com/releases/#{version}/nexgile-#{os}-#{arch}.tar.gz"')
    expect(text).not.toContain(sum('win32-x64'))
  })

  it('name for winget both files of Windows, and the program inside them', () => {
    const files = wingetFiles(releaseOf(manifest('1.2.0')))
    expect(Object.keys(files)).toEqual(['Nexgile.Terminal.yaml', 'Nexgile.Terminal.installer.yaml', 'Nexgile.Terminal.locale.en-US.yaml'])
    for (const text of Object.values(files)) expect(Bun.YAML.parse(text)).toMatchObject({ PackageIdentifier: 'Nexgile.Terminal', PackageVersion: '1.2.0', ManifestVersion: '1.12.0' })
    expect(Bun.YAML.parse(files['Nexgile.Terminal.installer.yaml']!)).toMatchObject({
      InstallerType: 'zip',
      NestedInstallerType: 'portable',
      NestedInstallerFiles: [{ RelativeFilePath: 'nexgile\\bin\\nexgile.exe', PortableCommandAlias: 'nexgile' }],
      Installers: [
        { Architecture: 'x64', InstallerUrl: 'https://code.nexgile.com/releases/1.2.0/nexgile-win32-x64.zip' },
        { Architecture: 'arm64', InstallerUrl: 'https://code.nexgile.com/releases/1.2.0/nexgile-win32-arm64.zip' },
      ],
    })
    expect(files['Nexgile.Terminal.installer.yaml']).toContain(`InstallerSha256: ${sum('win32-arm64').toUpperCase()}`)
  })

  it('leave a version for trying out of the tap, and give it another name in npm', async () => {
    await writePackages(manifest('1.3.0-rc.1'), join(work, 'out'))
    expect(readdirSync(join(work, 'out')).sort()).toEqual(['npm', 'winget'])
    expect(JSON.parse(readFileSync(join(work, 'out', 'npm', 'package.json'), 'utf8'))).toMatchObject({ version: '1.3.0-rc.1', publishConfig: { tag: 'next' } })
    await writePackages(manifest('1.3.0'), join(work, 'out'))
    expect(existsSync(join(work, 'out', 'homebrew', 'Casks', 'nexgile.rb'))).toBe(true)
    expect(readdirSync(join(work, 'out', 'winget', 'manifests', 'n', 'Nexgile', 'Terminal'))).toEqual(['1.3.0'])
    expect(JSON.parse(readFileSync(join(work, 'out', 'npm', 'package.json'), 'utf8')).publishConfig).toEqual({ access: 'public' })
  })
})

const NODE = Bun.which('node')
describe.skipIf(!NODE || process.platform === 'win32')('the package of npm', () => {
  let host: ReleaseHost
  beforeAll(() => {
    host = new ReleaseHost()
    for (const version of ['1.0.0', '1.1.0', '1.2.0']) host.publish(version)
  })
  afterAll(() => { host.close() })
  beforeEach(() => { host.requests.length = 0 })

  const checksum = async (version: string) => new Bun.CryptoHasher('sha256').update(await (await fetch(`${host.url}/${version}/${FILE}`)).arrayBuffer()).digest('hex')
  const root = () => join(work, '.local', 'share', 'nexgile')

  /** As npm lays it out, with its files only */
  async function package_(version: string, own?: string): Promise<void> {
    const made = join(work, 'made')
    await npmPackage(releaseOf(manifest(version, own ?? await checksum(version))), made)
    const { files } = JSON.parse(readFileSync(join(made, 'package.json'), 'utf8')) as { files: string[] }
    const to = join(work, 'lib', 'node_modules', '@nexgile', 'terminal')
    rmSync(to, { recursive: true, force: true })
    mkdirSync(to, { recursive: true })
    for (const name of [...files, 'package.json']) Bun.spawnSync(['cp', '-R', join(made, name), to])
    mkdirSync(join(work, 'bin'), { recursive: true })
    Bun.spawnSync(['ln', '-sf', '../lib/node_modules/@nexgile/terminal/bin/nexgile.js', join(work, 'bin', 'nexgile')])
    host.requests.length = 0
  }

  async function run(args: string[], env: Record<string, string> = {}) {
    const child = Bun.spawn([join(work, 'bin', 'nexgile'), ...args], { cwd: work, env: { PATH: process.env.PATH!, HOME: work, NEXGILE_RELEASES_URL: host.url, ...env }, stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' })
    const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
    return { out: out.trim(), err, code }
  }

  it('fetches the program at its first start, says so beside the output, and then only starts it', async () => {
    await package_('1.1.0')
    const first = await run(['--version'])
    expect(first).toMatchObject({ out: '1.1.0', code: 0 })
    expect(first.err).toContain('Fetching nexgile 1.1.0')
    // The checksum came with the package, so nobody else is asked for it
    expect(host.requests).toEqual(['/releases/1.1.0/manifest.json', `/releases/1.1.0/${FILE}`])
    host.requests.length = 0
    expect(await run(['--version'])).toEqual({ out: '1.1.0', err: '', code: 0 })
    expect(host.requests).toEqual([])
    // npm has made the command already
    expect(existsSync(join(work, '.local', 'bin'))).toBe(false)
  })

  it('brings the newer version of a newer package, and leaves who went back where they are', async () => {
    await package_('1.0.0')
    await run(['--version'])
    await package_('1.1.0')
    expect((await run(['--version'])).out).toBe('1.1.0')
    // As `nexgile update 1.0.0` does it
    expect(Bun.spawnSync([join(root(), 'versions', '1.0.0', 'bin', 'nexgile'), '__install']).success).toBe(true)
    expect(await run(['--version'])).toEqual({ out: '1.0.0', err: '', code: 0 })
    await package_('1.2.0')
    expect((await run(['--version'])).out).toBe('1.2.0')
  })

  it('takes a newer one that `nexgile update` brought, and never an older one instead', async () => {
    await package_('1.2.0')
    await run(['--version'])
    await package_('1.1.0')
    expect(await run(['--version'])).toEqual({ out: '1.2.0', err: '', code: 0 })
    expect(host.requests).toEqual([])
  })

  it('refuses a file with another checksum than the package has, and starts nothing', async () => {
    await package_('1.1.0', 'a'.repeat(64))
    const done = await run(['--version'])
    expect(done).toMatchObject({ out: '', code: 1 })
    expect(done.err).toContain('does not have the checksum that it should have')
    expect(existsSync(join(root(), 'current'))).toBe(false)
  })

  it('goes on with the version that is there when the new one cannot be fetched, and tries it again at the next start', async () => {
    await package_('1.0.0')
    await run(['--version'])
    await package_('1.1.0')
    const away = await run(['--version'], { NEXGILE_RELEASES_URL: 'http://127.0.0.1:9' })
    expect(away).toMatchObject({ out: '1.0.0', code: 0 })
    expect(away.err).toContain('nexgile 1.1.0 could not be installed now, so this is still 1.0.0.')
    expect((await run(['--version'])).out).toBe('1.1.0')
  })

  it('ends as the program ends: with its number, or with its signal, which reaches it too', async () => {
    writeFileSync(join(work, 'start.ts'), `import { start } from ${JSON.stringify(join(import.meta.dir, '..', 'src', 'npm', 'launcher.ts'))}\nstart('sh', ['-c', process.argv[2]!])\n`)
    const begin = (script: string) => Bun.spawn([process.execPath, join(work, 'start.ts'), script], { stdin: 'ignore', stdout: 'pipe', stderr: 'ignore' })
    expect(await begin('exit 7').exited).toBe(7)
    const own = begin('kill -9 $$')
    await own.exited
    expect(own.signalCode).toBe('SIGKILL')
    const long = begin('trap "echo heard; exit 5" TERM; echo ready; while :; do sleep 0.05; done')
    const reader = long.stdout.getReader()
    let said = new TextDecoder().decode((await reader.read()).value)
    expect(said).toBe('ready\n')
    long.kill('SIGTERM')
    for (let part = await reader.read(); !part.done; part = await reader.read()) said += new TextDecoder().decode(part.value)
    expect(said).toContain('heard')
    expect(await long.exited).toBe(5)
  })
})
