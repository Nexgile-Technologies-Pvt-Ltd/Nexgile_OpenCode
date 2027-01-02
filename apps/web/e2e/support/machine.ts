/**
 * MCH-9: a machine that an organisation connects itself, for the tests in the browser: this computer, with the program `nexgile-machine` from its source
 * code, in a folder of its own (docs/cloud/own-machines.md).
 */
import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { promisify } from 'node:util'
import { test } from '@playwright/test'
import { myTurn } from './my-turn.ts'
import { REPO_ROOT } from './people.ts'

const MAIN = join(REPO_ROOT, 'apps', 'own-machine', 'src', 'main.ts')
/** The image that the stack's own runners have. */
const IMAGE = process.env.RUNNER_IMAGE || 'nexgile/cloud-runner:dev'
const STOP_MS = 30_000
/** What this computer needs to reach the internet is not what the made-up machine has. */
const ENV = { PATH: process.env.PATH, HOME: process.env.HOME }
const run = promisify(execFile)

interface MachineSettings {
  server: string
  name: string
  [setting: string]: unknown
}

export class OwnMachine {
  // short: the sockets of the workspaces stand below it
  readonly folder = mkdtempSync(join(tmpdir(), 'nxm-'))
  private readonly settings = join(this.folder, 'settings.json')
  private child: ChildProcess | null = null
  /** What it said, one entry for each line. */
  readonly said: Array<Record<string, unknown>> = []

  /**
   * One at a time on this computer: `remove` takes everything off that the program ever made on a machine, so beside another test it would take the workspaces of that one away. The test
   * that waits gets its time back.
   */
  static async make(settings: MachineSettings): Promise<OwnMachine> {
    const { timeout } = test.info()
    const giveBack = await myTurn('own-machine', ms => test.info().setTimeout(timeout + ms + 1_000))
    return new OwnMachine(settings, giveBack)
  }

  private constructor(settings: MachineSettings, private readonly giveBack: () => void) {
    writeFileSync(this.settings, JSON.stringify({ image: IMAGE, updates: { automatic: false }, ...settings }))
  }

  private words(...words: string[]): string[] {
    return [MAIN, ...words, '--settings', this.settings, '--folder', this.folder]
  }

  /** What somebody types there. */
  async type(...words: string[]): Promise<string> {
    return (await run('bun', this.words(...words), { timeout: 120_000, env: ENV })).stdout
  }

  start(): void {
    const child = spawn('bun', this.words('run'), { stdio: ['ignore', 'pipe', 'inherit'], env: ENV })
    createInterface({ input: child.stdout }).on('line', line => void this.said.push(JSON.parse(line)))
    this.child = child
  }

  async stop(signal: NodeJS.Signals = 'SIGTERM'): Promise<void> {
    const { child } = this
    this.child = null
    if (!child || child.exitCode !== null) return
    await new Promise<void>((resolve) => {
      const late = setTimeout(() => child.kill('SIGKILL'), STOP_MS)
      child.on('exit', () => (clearTimeout(late), resolve()))
      child.kill(signal)
    })
  }

  /** Takes everything off that the program made here. */
  async remove(): Promise<void> {
    try {
      await this.stop()
      await this.type('remove', '--yes')
    } finally {
      rmSync(this.folder, { recursive: true, force: true })
      this.giveBack()
    }
  }

  machineId = (): string => JSON.parse(readFileSync(join(this.folder, 'machine.json'), 'utf8')).machineId
}
