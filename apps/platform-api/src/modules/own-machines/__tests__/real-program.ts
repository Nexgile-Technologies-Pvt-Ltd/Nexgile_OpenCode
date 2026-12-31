/**
 * MCH-9 (#2334): the program itself in a process of its own, as a customer runs it, for the tests with real containers: from its source code, or a packed one.
 */
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { spawnDocker } from '../../runners/providers/docker.ts'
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
const STUB = resolve(import.meta.dir, '../../../../test/fixtures/runner-stub')

/** Makes the real image with the stand-in for the runner in it, which goes on without a platform that knows it. Resolves with why it cannot, or null. */
export async function stubImage(): Promise<string | null> {
  const without = await withoutDocker()
  if (without) return without
  const context = mkdtempSync('/tmp/nxm-image-')
  cpSync(join(STUB, 'stub.ts'), join(context, 'stub.ts'))
  // refused by a platform, it would end: it calls a port of the gateway on which nobody listens, and tries again
  writeFileSync(join(context, 'Dockerfile'), `FROM ${REAL_IMAGE}\nCOPY stub.ts /stub/stub.ts\nENTRYPOINT []\nCMD ["sh", "-c", "NEXGILE_PLATFORM_URL=http://platform.machine.internal:9 exec bun /stub/stub.ts"]\n`)
  const built = await docker('build', '--pull=false', '-t', STUB_IMAGE, context)
  rmSync(context, { recursive: true })
  return built.code === 0 ? null : `the image for the test could not be built: ${built.stderr.trim().split('\n').at(-1)}`
}

/** What the program said last, when a test waited in vain. */
export const heard = <T>(program: Program, waited: Promise<T>): Promise<T> =>
  waited.catch((err: unknown) => {
    console.log(program.lines.slice(-20).map((l) => JSON.stringify(l)).join('\n'))
    throw err
  })

export class Program {
  readonly folder = mkdtempSync('/tmp/nxm-')
  readonly settings = join(this.folder, 'settings.json')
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
    return Bun.spawn([...this.command, ...words, '--settings', this.settings, '--folder', this.folder], { stdin: 'ignore', stdout: 'pipe', stderr: 'inherit', env: { PATH: process.env.PATH, HOME: process.env.HOME, ...this.env } })
  }

  async run(...words: string[]): Promise<{ code: number; text: string }> {
    const ran = this.spawn(words)
    const text = await new Response(ran.stdout).text()
    return { code: await ran.exited, text }
  }

  /** Pairs it with a key of `m`, and waits until it works there. */
  async join(m: MachinesWorld): Promise<void> {
    const { code, text } = await this.run('pair', (await m.key()).key, '--no-service')
    if (code !== 0) throw new Error(text)
    this.machineId = JSON.parse(readFileSync(join(this.folder, 'machine.json'), 'utf8')).machineId
    this.start()
    await heard(this, until(async () => (await m.shown(this.machineId)).state === 'works', 30_000, 'the program is connected'))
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

  status = async () => (await this.run('status')).text
}
