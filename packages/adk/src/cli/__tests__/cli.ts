/** The command line as somebody has it: built into one file, and started as a process of its own in Node.js. */
import { spawn } from 'node:child_process'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildCommand } from '../../../scripts/build.ts'

export interface Ended {
  exit: number | null
  out: string
  error: string
  /** What stands in `out`, when it is JSON. */
  json: any
}

export interface CallOptions {
  cwd?: string
  env?: Record<string, string>
  /** What is typed. Null: the input stays open, and nothing ever comes. */
  input?: string | null
  /** Gets the process, for a test that stops it. */
  started?(process: ReturnType<typeof spawn>): void
}

export interface TestCli {
  /** An empty folder of this test file. Its name has a space and an umlaut. */
  folder: string
  /** The built file. */
  program: string
  call(args: string[], options?: CallOptions): Promise<Ended>
  remove(): void
}

export async function buildCli(): Promise<TestCli> {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'adk command ü ')))
  const program = await buildCommand(join(root, '.bin'))
  // nothing that this machine has set for the command or for a network
  const inherited = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^NEXGILE_|proxy|^NODE_/i.test(name)))
  return {
    folder: root,
    program,
    call: (args, { cwd = root, env = {}, input, started } = {}) =>
      new Promise((resolve, reject) => {
        const child = spawn('node', [program, ...args], { cwd, env: { ...inherited, HOME: root, ...env }, stdio: ['pipe', 'pipe', 'pipe'] })
        let [out, error] = ['', '']
        child.stdout.setEncoding('utf8').on('data', (text: string) => (out += text))
        child.stderr.setEncoding('utf8').on('data', (text: string) => (error += text))
        child.on('error', reject)
        child.on('exit', () => child.stdin.destroy())
        child.on('close', (exit) => resolve({ exit, out, error, json: out.startsWith('{') ? JSON.parse(out) : null }))
        if (input !== null) child.stdin.end(input)
        started?.(child)
      }),
    remove: () => rmSync(root, { recursive: true, force: true }),
  }
}
