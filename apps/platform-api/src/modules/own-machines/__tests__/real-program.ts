/**
 * MCH-9 (#2334): the program itself in a process of its own, as a customer runs it, for the tests with real containers: from its source code, or a packed one. On Windows
 * and macOS (MCH-11) its runners are programs with an account of their own, so there it needs a whole computer: `NEXGILE_TEST_THIS_MACHINE=1`, as root, on Windows as the
 * system itself (apps/own-machine/scripts/ci.ts).
 */
import { appendFileSync, chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { newReleaseKey, release } from '../../../../../own-machine/scripts/release.ts'
import { isAdministrator } from '../../../../../own-machine/src/native/native.ts'
import { foldersIn, systemHere } from '../../../../../own-machine/src/native/system.ts'
import { VERSION } from '../../../../../own-machine/src/version.ts'
import { shortFolder } from '../../../../../own-machine/test/folders.ts'
import { stubPackage } from '../../../../../own-machine/test/stub-package.ts'
import { containerName, spawnDocker, VOLUME_PREFIX } from '../../runners/providers/docker.ts'
import { until, type MachinesWorld } from './machines-world.ts'

const MAIN = resolve(import.meta.dir, '../../../../../own-machine/src/main.ts')
export const REAL_IMAGE = process.env.RUNNER_TEST_IMAGE?.trim() || 'nexgile/cloud-runner:dev'
export const docker = (...args: string[]) => spawnDocker(args, { timeoutMs: 120_000 })

/** Why nothing here can run with containers; null: it can. */
export async function withoutDocker(): Promise<string | null> {
  const info = await docker('info', '--format', '{{.ServerVersion}}')
  if (info.code !== 0 || !info.stdout.trim()) return 'docker info failed'
  return (await docker('image', 'inspect', '--format', '{{.Id}}', REAL_IMAGE)).code === 0 ? null : `the image ${REAL_IMAGE} is not present (RUNNER_TEST_IMAGE)`
}

export const STUB_IMAGE = 'nexgile/own-machine-test:dev'
/** The same, but it speaks with its platform, and keeps on its disk each runner that began there (`/data/workspace/boots`). */
export const STUB_IMAGE_THAT_JOINS = 'nexgile/own-machine-test:joins'
const STUB = resolve(import.meta.dir, '../../../../test/fixtures/runner-stub')

/** Makes the real image with the stand-in for the runner in it, which goes on without a platform that knows it unless it `joins`. Resolves with why it cannot, or null. */
export async function stubImage({ joins = false } = {}): Promise<string | null> {
  const without = await withoutDocker()
  if (without) return without
  const context = mkdtempSync('/tmp/nxm-image-')
  cpSync(join(STUB, 'stub.ts'), join(context, 'stub.ts'))
  // refused by a platform, it would end: it calls a port of the gateway on which nobody listens, and tries again
  const starts = joins ? 'mkdir -p /data/workspace && echo $NEXGILE_RUNNER_ID >> /data/workspace/boots && exec bun /stub/stub.ts' : 'NEXGILE_PLATFORM_URL=http://platform.machine.internal:9 exec bun /stub/stub.ts'
  writeFileSync(join(context, 'Dockerfile'), `FROM ${REAL_IMAGE}\nCOPY stub.ts /stub/stub.ts\nENTRYPOINT []\nCMD ["sh", "-c", "${starts}"]\n`)
  const built = await docker('build', '--pull=false', '-t', joins ? STUB_IMAGE_THAT_JOINS : STUB_IMAGE, context)
  rmSync(context, { recursive: true })
  return built.code === 0 ? null : `the image for the test could not be built: ${built.stderr.trim().split('\n').at(-1)}`
}

const SYSTEM = systemHere()
const TAR = process.platform === 'win32' ? `${process.env.SystemRoot}\\System32\\tar.exe` : 'tar'
export const ARCHITECTURE = process.arch === 'arm64' ? 'arm64' : 'x64'

/** Why this computer may not be changed by a test; null: it is there for that. */
export async function notThisMachine(): Promise<string | null> {
  if (SYSTEM === 'linux') return 'for Windows and macOS'
  if (process.env.NEXGILE_TEST_THIS_MACHINE !== '1') return 'it makes an account and rules of the firewall on this computer: NEXGILE_TEST_THIS_MACHINE=1 allows it'
  return (await isAdministrator(SYSTEM)) ? null : 'it has to run as an administrator (root on macOS)'
}

/** What runs workspaces on this computer, as a test looks at it from outside. */
export interface Place {
  settings: object
  /** The names of the runners of a workspace, and whether each one runs. */
  runnersOf(workspaceId: string): Promise<Array<{ name: string; isRunning: boolean }>>
  /** Lines of a file in the workspace's folder. */
  read(workspaceId: string, file: string): Promise<string[]>
  append(workspaceId: string, file: string, line: string): Promise<void>
  hasDisk(workspaceId: string): Promise<boolean>
}

const linesOf = (text: string): string[] => text.split('\n').map((l) => l.trim()).filter(Boolean)

const CONTAINERS: Place = {
  settings: { image: STUB_IMAGE_THAT_JOINS },
  runnersOf: async (id) => linesOf((await docker('ps', '-a', '--filter', `label=nexgile.workspace=${id}`, '--format', '{{.Names}}\t{{.State}}')).stdout).filter((l) => l.startsWith(containerName(''))).map((l) => ({ name: l.split('\t')[0]!, isRunning: l.endsWith('\trunning') })),
  read: async (id, file) => linesOf((await inDisk(id, 'cat "/data/workspace/$1"', file)).stdout),
  async append(id, file, line) {
    const written = await inDisk(id, 'echo "$2" >> "/data/workspace/$1"', file, line)
    if (written.code !== 0) throw new Error(written.stderr)
  },
  hasDisk: async (id) => linesOf((await docker('volume', 'ls', '-q', '--filter', `label=nexgile.workspace=${id}`)).stdout).includes(`${VOLUME_PREFIX}${id}`),
}
const inDisk = (id: string, script: string, ...args: string[]) => docker('run', '--rm', '--network', 'none', '--user', '10001:10001', '-v', `${VOLUME_PREFIX}${id}:/data`, '--entrypoint', 'sh', STUB_IMAGE_THAT_JOINS, '-c', script, 'sh', ...args)

/** Of a program whose folder is `folder()`: its keepers and its disks. */
const programsIn = (folder: () => string): Omit<Place, 'settings'> => ({
  async runnersOf(id) {
    const { runners } = foldersIn(folder())
    return readdirSync(runners).flatMap((name) => {
      const read = <T>(file: string): T | null => (existsSync(join(runners, name, file)) ? (JSON.parse(readFileSync(join(runners, name, file), 'utf8')) as T) : null)
      if (read<{ workspaceId: string }>('start.json')?.workspaceId !== id) return []
      const keeper = read<{ pid: number }>('keeper.json')
      let isRunning = keeper !== null && read('ended.json') === null
      try {
        if (isRunning) process.kill(keeper!.pid, 0)
      } catch {
        isRunning = false
      }
      return [{ name, isRunning }]
    })
  },
  read: async (id, file) => linesOf(readFileSync(join(foldersIn(folder()).disk(id), 'workspace', file), 'utf8')),
  append: async (id, file, line) => appendFileSync(join(foldersIn(folder()).disk(id), 'workspace', file), `${line}\n`),
  hasDisk: async (id) => existsSync(foldersIn(folder()).disk(id)),
})

/** A release of the version that runs from this source code, whose runner is the small one of the tests: what the platform gives a Windows or a Mac. */
export async function serveStub(m: MachinesWorld, served: string): Promise<{ releaseKeys: string[] }> {
  const { publicKey, privateKey } = newReleaseKey()
  const made = join(served, 'made')
  await stubPackage(made, 'joins')
  const target = `${SYSTEM}-${ARCHITECTURE}`
  const packed = Bun.spawnSync([TAR, '-czf', join(served, `nexgile-runner-${target}.tar.gz`), '-C', made, '.'])
  if (packed.exitCode !== 0) throw new Error(packed.stderr.toString())
  rmSync(made, { recursive: true })
  // nobody takes this one: the program is there already
  writeFileSync(join(served, `nexgile-machine-${target}`), 'not for use')
  await release({ dir: served, version: VERSION, privateKey, images: {} })
  for (const copy of m.copies) Object.assign((copy.machines.releases as unknown as { o: { dir: string | null } }).o, { dir: served })
  return { releaseKeys: [publicKey] }
}

/** Where the program's workspaces that join their platform run on this computer; or why none can. */
export async function placeHere(m: () => Promise<MachinesWorld>, folder: () => string): Promise<Place | { skip: string }> {
  const skip = SYSTEM === 'linux' ? await stubImage({ joins: true }) : await notThisMachine()
  if (skip) return { skip }
  if (SYSTEM === 'linux') return CONTAINERS
  const served = folderFor('served')
  return { settings: { updates: { automatic: false, ...(await serveStub(await m(), served)) } }, ...programsIn(folder) }
}

/** Short, and with a way through it for the agent's account, which has workspaces below it. */
export function folderFor(what: string): string {
  const folder = shortFolder(`nxm-${what}-`)
  chmodSync(folder, 0o711)
  mkdirSync(folder, { recursive: true })
  return folder
}

/** What the program said last, when a test waited in vain. */
export const heard = <T>(program: Program, waited: Promise<T>): Promise<T> =>
  waited.catch((err: unknown) => {
    console.log(program.lines.slice(-20).map((l) => JSON.stringify(l)).join('\n'))
    throw err
  })

const childrenOf = (pid: number): number[] =>
  Bun.spawnSync(SYSTEM === 'windows' ? ['powershell.exe', '-NoProfile', '-Command', `Get-CimInstance Win32_Process -Filter "ParentProcessId=${pid}" | ForEach-Object ProcessId`] : ['pgrep', '-P', String(pid)])
    .stdout.toString().split('\n').map(Number).filter(Boolean)

export class Program {
  readonly folder = SYSTEM === 'linux' ? mkdtempSync('/tmp/nxm-') : folderFor('m')
  /** Beside it on Windows and macOS: there "pair" takes no folder that has files of somebody else. */
  readonly settings = SYSTEM === 'linux' ? join(this.folder, 'settings.json') : `${this.folder}.json`
  machineId = ''
  private child: ReturnType<Program['spawn']> | null = null
  readonly lines: Array<Record<string, unknown>> = []

  /** `command`: how it is started; from its source code by default. */
  constructor(
    server: string,
    settings: object = {},
    private readonly command: readonly string[] = [process.execPath, MAIN],
    private readonly env: Record<string, string> = {},
  ) {
    this.set({ server, updates: { automatic: false }, ...settings })
  }

  set(settings: object): void {
    writeFileSync(this.settings, JSON.stringify(settings))
  }

  private spawn(words: string[]) {
    return Bun.spawn([...this.command, ...words, '--settings', this.settings, '--folder', this.folder], { stdin: 'ignore', stdout: 'pipe', stderr: 'inherit', env: { ...(SYSTEM === 'windows' ? process.env : { PATH: process.env.PATH, HOME: process.env.HOME }), ...this.env } })
  }

  async run(...words: string[]): Promise<{ code: number; text: string }> {
    const ran = this.spawn(words)
    const text = await new Response(ran.stdout).text()
    return { code: await ran.exited, text }
  }

  /** Pairs it with a key of `m`, and waits until it works there. */
  async join(m: MachinesWorld): Promise<void> {
    const { code, text } = await this.run('pair', (await m.key()).key, '--no-service', ...(SYSTEM === 'linux' ? [] : ['--yes']))
    if (code !== 0) throw new Error(text)
    this.machineId = JSON.parse(readFileSync(join(this.folder, 'machine.json'), 'utf8')).machineId
    this.start()
    await heard(this, until(async () => (await m.shown(this.machineId)).state === 'works', 30_000, 'the program is connected', 250))
  }

  start(): void {
    this.child = this.spawn(['run'])
    void (async () => {
      let rest = ''
      const words = new TextDecoder()
      for await (const part of this.child!.stdout as unknown as AsyncIterable<Uint8Array>) {
        const all = (rest + words.decode(part, { stream: true })).split('\n')
        rest = all.pop()!
        for (const line of all) this.lines.push(JSON.parse(line))
      }
    })()
  }

  async stop(signal: NodeJS.Signals = 'SIGTERM'): Promise<void> {
    this.child?.kill(signal)
    await this.child?.exited
    this.child = null
  }

  /** Ends it at once, as a power cut or the kernel does: the whole program, or only the part that works (its supervisor starts that again). */
  async kill(what: 'all' | 'worker'): Promise<void> {
    const child = this.child
    if (!child) return
    const worker = childrenOf(child.pid)
    if (what === 'all') {
      child.kill('SIGKILL')
      await child.exited
      this.child = null
    }
    for (const pid of worker) {
      try {
        process.kill(pid, 'SIGKILL')
      } catch {
        // it was over by itself
      }
    }
  }

  /** After `kill`: what a service does with a program that is gone. */
  startAgain(): void {
    if (!this.child) this.start()
  }

  status = async () => (await this.run('status')).text
}
