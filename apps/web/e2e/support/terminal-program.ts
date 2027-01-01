/**
 * A computer with the terminal program (`apps/terminal`, CLI-1, CLI-2) for the browser tests: a home folder of its own, the real program with its
 * engine, and somebody who types.
 */
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Page } from '@playwright/test'
import { expect, type FakeGithubHelpers } from './fixtures.ts'
import { ISSUER } from './oauth-client.ts'

/** The program of this checkout, or an installed one (`bin/nexgile`) */
const PROGRAM = process.env.NEXGILE_TERMINAL ? [process.env.NEXGILE_TERMINAL] : ['bun', 'run', fileURLToPath(new URL('../../../terminal/src/main.ts', import.meta.url))]
const IN_A_TERMINAL = fileURLToPath(new URL('../../../terminal/test/support/in-a-terminal.ts', import.meta.url))

const CONTROL = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[=>()][A-Z0-9]?|\r/g

export interface Run {
  /** The error output, or in a terminal nothing */
  said: string
  out: string
  /** What a person reads in a terminal */
  readonly screen: string
  type(text: string): void
  kill(signal?: NodeJS.Signals): void
  code: Promise<number | null>
}

/** The program on a computer without a browser, with a home folder of its own. */
export class TerminalComputer {
  readonly home = mkdtempSync(join(tmpdir(), 'terminal-e2e-'))
  private readonly children: ChildProcess[] = []

  env(more: Record<string, string> = {}): NodeJS.ProcessEnv {
    return { PATH: process.env.PATH, HOME: this.home, USERPROFILE: this.home, TMPDIR: process.env.TMPDIR, NEXGILE_ENGINE_IDLE_MS: '1500', NEXGILE_CREDENTIAL_STORE: 'file', NO_PROXY: '127.0.0.1,localhost', GIT_TERMINAL_PROMPT: '0', ...more } as NodeJS.ProcessEnv
  }

  private begin([program, ...command]: string[], cwd: string, env: Record<string, string>): Run {
    const child = spawn(program!, command, { cwd, env: this.env(env), stdio: ['pipe', 'pipe', 'pipe'] })
    this.children.push(child)
    const run: Run = {
      said: '', out: '',
      get screen() { return run.out.replace(CONTROL, '') },
      type: (text) => { child.stdin.write(text) },
      kill: (signal = 'SIGTERM') => { child.kill(signal) },
      code: new Promise<number | null>((done) => { child.once('close', done) }),
    }
    child.stderr.on('data', (data: Buffer) => { run.said += data.toString() })
    child.stdout.on('data', (data: Buffer) => { run.out += data.toString() })
    return run
  }

  /** As a script runs it: nobody can be asked. */
  start(args: string[], { cwd = this.home, env = {}, input = '' }: { cwd?: string; env?: Record<string, string>; input?: string } = {}): Run {
    const run = this.begin([...PROGRAM, ...args], cwd, env)
    run.type(input)
    this.children.at(-1)!.stdin!.end()
    return run
  }

  /** Another program of this computer, with its home folder: `ssh`. */
  other(program: string, args: string[]): Run {
    const run = this.begin([program, ...args], this.home, {})
    this.children.at(-1)!.stdin!.end()
    return run
  }

  async run(args: string[], place: { cwd?: string; env?: Record<string, string>; input?: string } = {}): Promise<{ code: number | null; out: string; said: string }> {
    const run = this.start(args, place)
    const code = await run.code
    return { code, out: run.out, said: run.said }
  }

  /** As a person runs it. */
  terminal(args: string[], { cwd = this.home, env = {}, columns = 110, rows = 30 }: { cwd?: string; env?: Record<string, string>; columns?: number; rows?: number } = {}): Run {
    return this.begin(['bun', IN_A_TERMINAL, String(columns), String(rows), ...PROGRAM, ...args], cwd, { TERM: 'xterm-256color', ...env })
  }

  /** `nexgile login cloud`, until the code stands there. */
  async signsIn(): Promise<{ run: Run; code: string }> {
    const run = this.start(['login', 'cloud', ISSUER])
    await expect.poll(() => run.said, { timeout: 60_000 }).toContain('Ctrl+C')
    return { run, code: /^ {4}(\S{4}-\S{4})$/m.exec(run.said)![1]! }
  }

  /** The whole sign-in, allowed by whoever is signed in on `page`. */
  async signIn(page: Page): Promise<void> {
    const { run, code } = await this.signsIn()
    await page.goto(`/oauth/device?code=${code}`)
    await page.locator('[data-oauth-device-continue]').click()
    await page.locator('[data-oauth-allow]').click()
    await expect(page.locator('[data-oauth-device-done="allowed"]')).toBeVisible()
    expect(await run.code).toBe(0)
  }

  async doctor(): Promise<string> {
    const { out } = await this.run(['doctor', '--json'])
    return (JSON.parse(out) as { id: string; what: string }[]).find((one) => one.id === 'cloud')!.what
  }

  put(path: string, text: string): void {
    mkdirSync(dirname(join(this.home, path)), { recursive: true })
    writeFileSync(join(this.home, path), text)
  }

  read(path: string): string { return readFileSync(join(this.home, path), 'utf8') }

  git(folder: string, ...args: string[]): string {
    return execFileSync('git', args, { cwd: join(this.home, folder), env: this.env(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trimEnd()
  }

  /** A clone of a repository of the made-up GitHub, with a sign-in that stands in the settings of Git and not in the folder. */
  async clone(fakeGithub: FakeGithubHelpers, repo: string, folder: string): Promise<string> {
    const withToken = new URL(await fakeGithub.inClone(repo, (git) => git('remote', 'get-url', 'origin')))
    const basic = Buffer.from(`${withToken.username}:${withToken.password}`).toString('base64')
    this.put('.gitconfig', `[user]\n\tname = Olivia Owner\n\temail = owner@acme.test\n[http "${withToken.origin}"]\n\textraHeader = Authorization: Basic ${basic}\n`)
    mkdirSync(join(this.home, folder), { recursive: true })
    this.git(folder, 'clone', '-q', `${withToken.origin}/${repo}.git`, '.')
    return join(this.home, folder)
  }

  async close(): Promise<void> {
    for (const child of this.children) child.kill()
    const here = join(this.home, '.nexgile-opencode', '.nexgile-engine', 'here.json')
    // Its engine goes by itself, a moment after its last window
    await expect.poll(() => existsSync(here) && isAlive((JSON.parse(readFileSync(here, 'utf8')) as { pid: number }).pid), { timeout: 20_000 }).toBe(false)
    rmSync(this.home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}
