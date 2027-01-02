/** MCH-11: a runner on a company's own Windows or Mac, without a container: where its folders are, when it leaves, and what it never offers. */
import { afterEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, normalize } from 'node:path'
import { PassThrough } from 'node:stream'
import { readRunnerConfig, RunnerConfigError } from '../config.ts'
import { WITHOUT_PLATFORM, WorkspaceMachine } from '../containers/index.ts'
import { credentialHelperValue } from '../github/gitconfig.ts'
import { goOnWithoutRevocationLists, ownPaths, prepareOwnFolders, setWorkspacePlace } from '../own-system.ts'
import { createSandboxLauncher } from '../sandbox-launcher.ts'
import { followParent } from '../shutdown.ts'

const folders: string[] = []
afterEach(() => {
  setWorkspacePlace(null)
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true })
})
const folder = () => folders[folders.push(mkdtempSync(join(tmpdir(), 'nx-own-system-'))) - 1]!

describe('the folders that the platform names', () => {
  const to = '/opt/nexgile-machine/w/one/workspace'

  it('are put at their real place, however deep they stand, and nothing else is touched', () => {
    const sent = {
      cwd: '/data/workspace', repos: [{ path: '/data/workspace/shop', branch: 'main' }, { path: '/data/workspaces/other', branch: '/data/home' }],
      count: 3, none: null, missing: undefined, isOn: true, nested: { deep: ['/data/workspace/a b/c.ts'] },
    }
    expect(ownPaths(sent, to)).toEqual({
      cwd: to, repos: [{ path: join(to, 'shop'), branch: 'main' }, { path: '/data/workspaces/other', branch: '/data/home' }],
      count: 3, none: null, missing: undefined, isOn: true, nested: { deep: [join(to, 'a b/c.ts')] },
    })
  })

  it('leaves what a person wrote, and what is no plain value', () => {
    const message = '/data/workspace/shop is slow.\nWhy?'
    expect(ownPaths(message, to)).toBe(message)
    expect(ownPaths('see /data/workspace/shop', to)).toBe('see /data/workspace/shop')
    const bytes = new Uint8Array([1, 2])
    const when = new Date(0)
    expect(ownPaths([bytes, when], to)).toEqual([bytes, when])
    expect(ownPaths([bytes], to)[0]).toBe(bytes)
  })

  it('leads nowhere out of the workspace that the same path did not lead to before', () => {
    expect(ownPaths('/data/workspace/../config', to)).toBe(normalize('/opt/nexgile-machine/w/one/config'))
  })

  it('in a container is the same value, not a copy', () => {
    const sent = { cwd: '/data/workspace' }
    expect(ownPaths(sent)).toBe(sent)
    setWorkspacePlace(to)
    expect(ownPaths(sent)).toEqual({ cwd: to })
  })
})

it('a start has an empty folder for temporary files, and keeps the home folder', () => {
  const dataDir = folder()
  const homeDir = join(dataDir, 'home')
  const temporary = join(dataDir, 'tmp')
  mkdirSync(join(temporary, 'old', 'deep'), { recursive: true })
  mkdirSync(join(temporary, 'bun'), { recursive: true })
  mkdirSync(homeDir, { recursive: true })
  writeFileSync(join(homeDir, 'mine.txt'), 'mine')
  const elsewhere = join(folder(), 'AppData')
  prepareOwnFolders({ dataDir, homeDir }, { APPDATA: join(homeDir, 'AppData', 'Roaming'), LOCALAPPDATA: elsewhere })
  expect(readdirSync(temporary)).toEqual(['bun'])
  expect(readdirSync(homeDir).sort()).toEqual(['.nexgile', 'AppData', 'mine.txt'])
  // never one of a person of this computer
  expect(existsSync(elsewhere)).toBe(false)
  if (process.platform !== 'win32') expect(statSync(join(homeDir, '.nexgile')).mode & 0o777).toBe(0o700)
})

it('on Windows a list of called-back certificates that cannot be reached stops nobody, and what somebody has set stays', () => {
  const home = folder()
  const env: NodeJS.ProcessEnv = {}
  goOnWithoutRevocationLists(home, env)
  goOnWithoutRevocationLists(home, env)
  expect(readdirSync(home)).toEqual(['.curlrc'])
  // `curl` takes each line but the comment as an option
  expect(readFileSync(join(home, '.curlrc'), 'utf8').split('\n').filter((line) => line && !line.startsWith('#'))).toEqual(['ssl-revoke-best-effort'])
  expect(env).toEqual({ CARGO_HTTP_CHECK_REVOKE: 'false', NUGET_CERT_REVOCATION_MODE: 'offline' })

  for (const name of ['.curlrc', '_curlrc']) {
    const own = folder()
    writeFileSync(join(own, name), 'silent\n')
    const set: NodeJS.ProcessEnv = { CARGO_HTTP_CHECK_REVOKE: 'true', NUGET_CERT_REVOCATION_MODE: 'online' }
    goOnWithoutRevocationLists(own, set)
    expect([readdirSync(own), readFileSync(join(own, name), 'utf8'), set]).toEqual([[name], 'silent\n', { CARGO_HTTP_CHECK_REVOKE: 'true', NUGET_CERT_REVOCATION_MODE: 'online' }])
  }
})

it('the runner leaves once when the program of the machine is gone', async () => {
  let left = 0
  const input = new PassThrough()
  followParent(() => left++, input as unknown as NodeJS.ReadStream)
  input.write('something')
  await new Promise((resolve) => setImmediate(resolve))
  expect(left).toBe(0)
  const closed = new Promise((resolve) => input.once('close', resolve))
  input.end()
  await closed
  input.emit('error', new Error('late'))
  expect(left).toBe(1)
})

describe('what it says it is', () => {
  const platform = (extra: Record<string, string>) => ({
    NEXGILE_RUNNER_MODE: 'platform', NEXGILE_ENV: 'development', NEXGILE_WORKSPACE_ID: '11111111-2222-4333-8444-555555555555', NEXGILE_RUNNER_ID: '66666666-7777-4888-8999-aaaaaaaaaaaa',
    NEXGILE_PLATFORM_URL: 'http://127.0.0.1:4101', NEXGILE_RUNNER_TOKEN_ISSUER: 'http://localhost:4100', HOME: '/data/home', ...extra,
  })
  const problems = (env: Record<string, string>): string[] => {
    try {
      readRunnerConfig(env)
      return []
    } catch (error) {
      if (error instanceof RunnerConfigError) return error.problems
      throw error
    }
  }
  const other = process.platform === 'win32' ? 'macos' : 'windows'

  it('is refused where it is not true, and for a runner of a developer', () => {
    expect(problems(platform({ NEXGILE_OWN_SYSTEM: other }))).toEqual([`NEXGILE_OWN_SYSTEM=${other} is refused: this system is ${process.platform}`])
    expect(problems(platform({ NEXGILE_OWN_SYSTEM: 'linux' }))).toEqual([`NEXGILE_OWN_SYSTEM=linux is refused: this system is ${process.platform}`])
    expect(readRunnerConfig(platform({})).system).toBeNull()
  })

  it.skipIf(process.platform === 'linux')('is taken where it is', () => {
    const here = process.platform === 'win32' ? 'windows' : 'macos'
    expect(readRunnerConfig(platform({ NEXGILE_OWN_SYSTEM: here })).system).toBe(here)
    expect(problems({ ...platform({ NEXGILE_OWN_SYSTEM: here }), NEXGILE_RUNNER_MODE: 'dev' })).toContain('NEXGILE_OWN_SYSTEM is only for NEXGILE_RUNNER_MODE=platform')
  })
})

it('Git for Windows gets the helper by the whole path of Bun, as its shell finds none', () => {
  expect(credentialHelperValue('C:\\ProgramData\\Nexgile\\it', 'win32', 'C:\\Program Files\\bun\\bun.exe')).toMatch(/^!'C:\/Program Files\/bun\/bun\.exe' '--no-env-file' '--config=NUL' 'C:\/ProgramData\/Nexgile\/it\/git-credential-nexgile'$/)
  expect(credentialHelperValue('/opt/helpers', 'linux')).not.toContain('bun')
})

describe('commands without a sandbox', () => {
  const made = (isSandboxed: boolean, withoutSandbox?: true) => createSandboxLauncher({
    paths: { dataDir: '/data', configDir: '/data/config', homeDir: '/data/home', workspaceRoot: '/data/workspace' },
    env: { dropped: new Set(['NEXGILE_RUNNER_TOKEN']), workspaceSecrets: () => ({}), replaced: {} },
    limitRun: () => [], withoutSandbox,
    createSandbox: () => ({ wrapSpawn: async (file, args) => ({ file, args, env: {}, sandboxed: isSandboxed }), dispose: async () => {} }),
  })
  const request = { command: 'build.cmd', args: ['all'], cwd: '/', env: { PATH: '/usr/bin', NEXGILE_RUNNER_TOKEN: 'secret' }, purpose: 'setup' as const }

  it('run only where the system has none, and still get nothing of the runner', async () => {
    const started = await made(false, true).launch(request)
    expect([started.file, started.args]).toEqual(['build.cmd', ['all']])
    expect(started.env.NEXGILE_RUNNER_TOKEN).toBeUndefined()
  })
  it('are refused everywhere else', async () => {
    await expect(made(false).launch(request)).rejects.toThrow('could not turn the sandbox on')
  })
})

it('Docker and packages of Linux are not there, with a reason that names the computer', async () => {
  const dataDir = folder()
  const machine = new WorkspaceMachine({
    system: 'macos', dataDir, configDir: join(dataDir, 'config'), homeDir: join(dataDir, 'home'), workspaceRoot: join(dataDir, 'workspace'), memoryMb: 16_384, commandNproc: null, extraCertificates: [],
    offer: WITHOUT_PLATFORM, tell: null, timeScale: 1, launch: Object.assign(async () => { throw new Error('nothing starts here') }, {}),
  })
  await machine.prepare()
  const reason = (what: string) => `${what} is not available in this workspace: it runs on a Mac of your organisation, without a container of its own.`
  expect(machine.containers.state()).toMatchObject({ status: 'unsupported', reason: reason('Docker') })
  expect(machine.packages.state()).toMatchObject({ status: 'unsupported', reason: reason('A system package of Linux') })
})
