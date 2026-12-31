/** What stands around the Runtime in the load test of the Monday (END-4, #2214): programs in containers of this machine, which can be gone, silent and there again. */
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { join, resolve } from 'node:path'

export const INFRA = resolve(import.meta.dir, '..', '..')
const COMPOSE = readFileSync(join(INFRA, 'compose.yaml'), 'utf8')
/** The images that infra/compose.yaml names, by their digest. */
export const IMAGES = { postgres: imageOf(/image: (pgvector\/pgvector:\S+-pg16\S*@sha256:[0-9a-f]{64})/), objects: imageOf(/image: (chrislusf\/seaweedfs:\S+@sha256:[0-9a-f]{64})/) }
function imageOf(line: RegExp): string {
  const found = line.exec(COMPOSE)?.[1]
  if (!found) throw new Error(`infra/compose.yaml has no ${line}`)
  return found
}

/** Never waits in this process: what else is in it, such as the made-up Studio, goes on meanwhile. */
export const docker = (...args: string[]): Promise<{ status: number | null; stdout: string; stderr: string }> =>
  new Promise((done, reject) => {
    const child = spawn('docker', args, { stdio: ['ignore', 'pipe', 'pipe'] })
    const said = { stdout: '', stderr: '' }
    child.stdout.on('data', (some) => (said.stdout += some))
    child.stderr.on('data', (some) => (said.stderr += some))
    child.on('error', reject)
    child.on('close', (status) => done({ status, ...said }))
  })
export const hasDocker = async (): Promise<boolean> => process.platform === 'linux' && (await docker('info').then(({ status }) => status === 0, () => false))

/** Below the ports that the machine gives to its own calls: else one of those could take it while the program behind it is gone. */
export async function freePort(): Promise<number> {
  for (;;) {
    const port = 20_000 + Math.floor(Math.random() * 12_000)
    const server = createServer()
    const isFree = await new Promise<boolean>((done) => server.once('error', () => done(false)).listen(port, '127.0.0.1', () => done(true)))
    if (!isFree) continue
    await new Promise((done) => server.close(done))
    return port
  }
}

/** One of them. Whoever starts it gives it a fixed port, so that it is at the same address when it is started again. */
export class Container {
  constructor(readonly name: string) {}

  private async does(...args: string[]): Promise<string> {
    const { status, stdout, stderr } = await docker(...args)
    if (status !== 0) throw new Error(`docker ${args[0]} ${this.name} failed: ${stderr.slice(-800)}`)
    return stdout.trim()
  }

  static async run(name: string, args: readonly string[]): Promise<Container> {
    const one = new Container(name)
    await one.does('run', '--detach', '--name', name, ...args)
    return one
  }

  /** The port of the machine that leads to this one of the container. */
  portOf = async (inside: number): Promise<number> => Number((await this.does('port', this.name, String(inside))).split('\n')[0]!.split(':').at(-1))
  isThere = async (): Promise<boolean> => (await docker('inspect', this.name)).status === 0
  isRunning = async (): Promise<boolean> => (await this.does('inspect', '--format', '{{.State.Running}}', this.name)) === 'true'
  lastWords = async (): Promise<string> => (await docker('logs', '--tail', '5', this.name)).stderr

  /** As when its machine loses the power. */
  kill = (): Promise<unknown> => this.does('kill', this.name)
  start = (): Promise<unknown> => this.does('start', this.name)
  /** A command in it. Gives what it said. */
  inside = async (...command: string[]): Promise<string> => {
    const { status, stdout, stderr } = await docker('exec', this.name, ...command)
    if (status !== 0) throw new Error(`${command[0]} in ${this.name} failed: ${stderr.slice(-800)}`)
    return stdout.trim()
  }
  restart = (): Promise<unknown> => this.does('restart', this.name)
  stop = (): Promise<unknown> => this.does('stop', this.name)
  /** It keeps every line open and says nothing. */
  silent = (): Promise<unknown> => this.does('pause', this.name)
  speaks = (): Promise<unknown> => this.does('unpause', this.name)
  remove = (): Promise<unknown> => docker('rm', '--force', '--volumes', this.name)

  async goneFor(ms: number): Promise<void> {
    await this.kill()
    await Bun.sleep(ms)
    await this.start()
  }

  async silentFor(ms: number): Promise<void> {
    await this.silent()
    await Bun.sleep(ms)
    await this.speaks()
  }
}
