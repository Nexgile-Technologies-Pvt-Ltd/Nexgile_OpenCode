/**
 * The real program with its real engine, a made-up model and a made-up terminal, in a home folder of its own. Without anything else it is
 * the program of this checkout; NEXGILE_TERMINAL names an installed one (`bin/nexgile`).
 */
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { startScriptedLlmServer, type ScriptedLlmServer, type ScriptedToolCall } from '../../../electron/e2e/support/scripted-llm-server'
import { MadeUpTerminal } from '../support/terminal'

export const PROGRAM = process.env.NEXGILE_TERMINAL ? [resolve(process.env.NEXGILE_TERMINAL)] : [process.execPath, 'run', join(import.meta.dir, '..', '..', 'src', 'main.ts')]
/** The engine starts from its sources in about four seconds, and in less than one as it is installed. */
export const STARTS_WITHIN = 45_000

export interface Ran {
  code: number
  out: string
  err: string
  ms: number
}

export interface WorldOptions {
  script?: ScriptedToolCall[]
  finalReply?: string
  files?: Record<string, string>
  isGit?: boolean
  hasModel?: boolean
  isTrusted?: boolean
}

/** A home whose model is set up, and the address of that model */
let template: { dir: string; url: string } | null = null
const worlds: World[] = []

export const bash = (command: string, before?: () => Promise<void>): ScriptedToolCall => ({ toolPattern: /^bash$/i, arguments: { command, description: 'For the work' }, ...(before ? { before } : {}) })
export const edit = (path: string, from: string, to: string): ScriptedToolCall => ({ toolPattern: /^edit$/i, arguments: { path, file_path: path, oldText: from, newText: to, old_string: from, new_string: to } })
export const reply = (text: string, wordEvery?: number): ScriptedToolCall => ({ reply: text, ...(wordEvery === undefined ? {} : { wordEvery }) })

/** An address where nothing answers */
const NOWHERE = 'http://127.0.0.1:9'

function usualEnv(home: string): Record<string, string> {
  const kept = ['PATH', 'LANG', 'SYSTEMROOT', 'COMSPEC', 'PATHEXT', 'WINDIR', 'TMPDIR', 'TEMP', 'TMP', 'SYSTEMDRIVE', 'PROGRAMFILES', 'PROGRAMDATA'].flatMap((name) => (process.env[name] ? [[name, process.env[name]!]] : []))
  return {
    ...Object.fromEntries(kept),
    // Nothing of a test goes out of this computer: whatever tries is refused at once
    HTTP_PROXY: NOWHERE, HTTPS_PROXY: NOWHERE, NO_PROXY: '127.0.0.1,localhost',
    // And no page opens on the desktop of whoever runs the tests: as if they sat somewhere else
    SSH_CONNECTION: '127.0.0.1 1 127.0.0.1 22',
    HOME: home, USERPROFILE: home, SHELL: '/bin/bash',
    ...(process.platform === 'win32' ? { APPDATA: join(home, 'AppData', 'Roaming'), LOCALAPPDATA: join(home, 'AppData', 'Local') } : {}),
    // The engine goes soon after its last window, so that a test leaves nothing behind
    NEXGILE_ENGINE_IDLE_MS: '1500',
    // The keyring of whoever runs the tests stays as it is (`keys.e2e.ts` brings one of its own)
    NEXGILE_CREDENTIAL_STORE: 'file',
  }
}

export class World {
  model!: ScriptedLlmServer
  private readonly open: MadeUpTerminal[] = []

  private constructor(readonly home: string, readonly folder: string) {}

  static async make({ script = [], finalReply = 'All done.', files = {}, isGit = true, hasModel = true, isTrusted = true }: WorldOptions = {}): Promise<World> {
    const home = realpathSync.native(mkdtempSync(join(tmpdir(), 'nexgile-terminal-')))
    const folder = join(home, 'work', 'shop')
    mkdirSync(folder, { recursive: true })
    const world = new World(home, folder)
    worlds.push(world)
    world.model = await startScriptedLlmServer({ model: 'made-up', callIdPrefix: crypto.randomUUID().slice(0, 8), script, finalReply })
    for (const [name, text] of Object.entries(files)) {
      mkdirSync(dirname(join(folder, name)), { recursive: true })
      writeFileSync(join(folder, name), text)
    }
    writeFileSync(join(home, '.gitconfig'), '[user]\n\tname = Made Up\n\temail = made-up@shop.test\n[init]\n\tdefaultBranch = main\n[commit]\n\tgpgsign = false\n')
    if (isGit) world.git('init -q && git add -A && git commit -q --allow-empty -m Begin')
    if (hasModel) {
      // The first test sets the model up as a person does, and the others begin with its files
      if (template) {
        cpSync(template.dir, world.configDir, { recursive: true })
        for (const name of new Bun.Glob('**/*.json').scanSync({ cwd: world.configDir, absolute: true, dot: true })) {
          const text = readFileSync(name, 'utf8')
          if (text.includes(template.url)) writeFileSync(name, text.replaceAll(template.url, world.model.baseUrl))
        }
      } else {
        const done = await world.run(['login', '--url', world.model.baseUrl, '--model', 'made-up'], { input: 'a-key-of-nothing\n' })
        if (done.code !== 0) throw new Error(`The model could not be set up: ${done.err}${done.out}`)
        await world.engineGone()
        const kept = mkdtempSync(join(tmpdir(), 'nexgile-terminal-kept-'))
        cpSync(world.configDir, kept, { recursive: true })
        template = { dir: kept, url: world.model.baseUrl }
        process.once('exit', () => rmSync(kept, { recursive: true, force: true }))
      }
    }
    if (isTrusted && hasModel) await world.trust()
    return world
  }

  get configDir(): string { return join(this.home, '.nexgile-opencode') }

  private async trust(): Promise<void> {
    const { code, err } = await this.run(['config', 'trust', 'yes'])
    if (code !== 0) throw new Error(`The folder could not be trusted: ${err}`)
  }

  git(words: string): string {
    return this.shell(`git ${words}`)
  }

  shell(command: string): string {
    const done = Bun.spawnSync(['bash', '-c', command], { cwd: this.folder, env: usualEnv(this.home) })
    return done.stdout.toString()
  }

  /** The requests of the agent's turns; the ones beside them (a title, a first try of the key) offer no tools. */
  get asked(): string[] {
    return this.model.chatRequests.filter((request) => request.tools?.length).map((request) => JSON.stringify(request.messages))
  }

  read(name: string): string {
    return readFileSync(join(this.folder, name), 'utf8')
  }

  has(name: string): boolean {
    return existsSync(join(this.folder, name))
  }

  start(args: string[], { env = {}, cwd = this.folder, input = 'ignore' }: { env?: Record<string, string>; cwd?: string; input?: 'ignore' | 'pipe' | Blob } = {}) {
    return Bun.spawn([...PROGRAM, ...args], { cwd, env: { ...usualEnv(this.home), ...env }, stdin: input, stdout: 'pipe', stderr: 'pipe' })
  }

  async run(args: string[], { input, ...place }: { env?: Record<string, string>; cwd?: string; input?: string } = {}): Promise<Ran> {
    const from = performance.now()
    const child = this.start(args, { ...place, ...(input === undefined ? {} : { input: new Blob([input]) }) })
    const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
    return { code, out, err, ms: performance.now() - from }
  }

  /** The program in a terminal, as a person has it. */
  terminal(args: string[] = [], { env = {}, cwd = this.folder, columns, rows }: { env?: Record<string, string>; cwd?: string; columns?: number; rows?: number } = {}): MadeUpTerminal {
    const one = new MadeUpTerminal([...PROGRAM, ...args], { cwd, env: { ...usualEnv(this.home), ...env }, ...(columns ? { columns } : {}), ...(rows ? { rows } : {}) })
    this.open.push(one)
    return one
  }

  /** The process of the engine that answers now, or null. */
  enginePid(): number | null {
    try {
      const { pid } = JSON.parse(readFileSync(join(this.configDir, '.nexgile-engine', 'here.json'), 'utf8')) as { pid: number }
      process.kill(pid, 0)
      return pid
    } catch {
      return null
    }
  }

  async engineGone(ms = 15_000): Promise<void> {
    for (const until = Date.now() + ms; this.enginePid() !== null; await Bun.sleep(50)) if (Date.now() > until) throw new Error('The engine still runs.')
  }

  /** Every chat of this home, as its files hold it. */
  chatFiles(): string[] {
    return [...new Bun.Glob('**/session.jsonl').scanSync({ cwd: this.configDir, absolute: true, dot: true })]
  }

  async end(): Promise<void> {
    for (const one of this.open) one.close()
    const pid = this.enginePid()
    if (pid !== null) {
      process.kill(pid, 'SIGTERM')
      await this.engineGone(5_000).catch(() => { process.kill(pid, 'SIGKILL') })
    }
    await this.model.close()
    rmSync(this.home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
}

export async function endWorlds(): Promise<void> {
  await Promise.all(worlds.splice(0).map((world) => world.end()))
}

/** What a script of the model waits for before it goes on. */
export function gate(): { passed: Promise<void>; open: () => void } {
  const { promise, resolve: open } = Promise.withResolvers<void>()
  return { passed: promise, open }
}
