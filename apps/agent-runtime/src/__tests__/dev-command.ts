/** `nexgile-agents dev` as somebody has it in a terminal: a process of its own, which starts this program and a database of its own on the server of the tests. */
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { SQL } from 'bun'
import { TestBrowser } from './browser.ts'
import { MOVES } from '../../../../infra/dev/terminal.ts'

/** The line in which somebody types is wiped away and drawn again below what comes. */
const REDRAWN = /[^\n]*\u001b\[1G\u001b\[0J/g

export interface Dev {
  /** Everything that the person has read so far. */
  read(): string
  /** Waits until a line fits that came after the last one that was waited for, and gives it with its groups. */
  line(wanted: RegExp, ms?: number): Promise<RegExpExecArray>
  process: ChildProcess
  /** The exit code, or null when a signal ended it. */
  ended: Promise<number | null>
}

/** The same at a real terminal, for Linux and macOS: what the person reads is on the screen, and what they type goes in. */
export interface TypedDev {
  line(wanted: RegExp, ms?: number): Promise<RegExpExecArray>
  read(): string
  /** With the key Enter after it. */
  type(text: string): void
  /** Ctrl+C or Ctrl+D. */
  press(key: string): void
  ended: Promise<number>
}

export interface DevFolders {
  root: string
  /** The built command line. */
  command: string
  /** A folder with the package of `init`. */
  init(name: string): string
  /** Runs a command to its end. */
  call(args: string[], env?: Record<string, string | undefined>): Promise<{ exit: number | null; error: string }>
  start(folder: string, options?: string[], env?: Record<string, string | undefined>): Dev
  /** The same with another command than `dev`, such as `test`. */
  startOther(command: string, folder: string, options?: string[], env?: Record<string, string | undefined>): Dev
  atTerminal(folder: string, options?: string[], env?: Record<string, string | undefined>): TypedDev
  /** The databases and logins of these folders that are still on the server. */
  left(): Promise<string[]>
  remove(): Promise<void>
}

export async function devFolders(): Promise<DevFolders> {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'agents dev ü ')))
  const built = Bun.spawnSync(['bun', resolve(import.meta.dir, '../../../../packages/adk/scripts/build.ts'), join(root, '.command')])
  const command = built.stdout.toString().trim()
  if (!built.success || command === '') throw new Error(built.stderr.toString())
  const inherited = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^NEXGILE_|proxy|_API_KEY$|^TEST_/i.test(name)))
  const own = { ...inherited, NEXGILE_DEBUG: '1', NEXGILE_DEV_PROGRAM: resolve(import.meta.dir, '../main.ts'), NEXGILE_DEV_DATABASE: process.env.TEST_DATABASE_URL }
  const running = new Set<ChildProcess>()
  const typed = new Set<{ kill(signal: 'SIGKILL'): void }>()
  const ids = new Set<string>()
  const begin = (args: string[], env: Record<string, string | undefined> = {}): { child: ChildProcess; texts: { all: string }; ended: Promise<number | null> } => {
    const child = spawn('node', [command, ...args], { cwd: root, env: { ...own, ...env } as NodeJS.ProcessEnv, stdio: ['ignore', 'pipe', 'pipe'] })
    running.add(child)
    const texts = { all: '' }
    for (const stream of [child.stdout, child.stderr]) stream.setEncoding('utf8').on('data', (text: string) => (texts.all += text))
    // Windows has no Ctrl+C that one program could send to another one: there the command is over in this moment, and what it has started ends because nobody
    // holds its input any more
    const exitOf = (exit: number | null): number | null => (process.platform === 'win32' && child.killed ? 0 : exit)
    return { child, texts, ended: new Promise((done) => child.on('close', (exit) => (running.delete(child), done(exitOf(exit))))) }
  }
  /** `file` of each command that has a Runtime of its own. */
  const filesOf = (folder: string, file: string): string[] => ['dev', 'replay', 'test'].map((place) => join(folder, '.nexgile', place, file)).filter((path) => existsSync(path)).map((path) => readFileSync(path, 'utf8'))
  const remember = (folder: string): void => {
    for (const keys of filesOf(folder, 'keys.json')) ids.add((JSON.parse(keys) as { id: string }).id)
  }
  const troublesOf = (folder: string): string => filesOf(folder, 'runtime.log').flatMap((log) => log.split('\n')).filter((line) => !line.includes('"level":"info"')).join('\n')
  /** Reads what a program writes, one line after the other. */
  const reading = (folder: string, read: () => string, isOver: () => boolean) => {
    let from = 0
    return async (wanted: RegExp, ms = Number(process.env.DEV_WAIT_MS ?? 60_000)): Promise<RegExpExecArray> => {
      for (const end = performance.now() + ms; ; await Bun.sleep(5)) {
        // before the look, so that the last words of a process are read
        const isLast = isOver() || performance.now() > end
        const found = new RegExp(wanted, 'm').exec(read().slice(from))
        if (found) {
          // the last line is still written on, or drawn again
          from = Math.min(from + found.index + found[0].length, read().lastIndexOf('\n') + 1)
          remember(folder)
          return found
        }
        if (isLast) throw new Error(`Nobody has read ${wanted}:\n${read()}\n${troublesOf(folder)}`)
      }
    }
  }
  const startOther: DevFolders['startOther'] = (command, folder, options = [], env) => {
    const { child, texts, ended } = begin([command, folder, ...options], env)
    let isOver = false
    void ended.then(() => (isOver = true))
    return {
      process: child,
      ended,
      read: () => texts.all,
      line: reading(folder, () => texts.all, () => isOver),
    }
  }
  const server = async <T>(use: (sql: SQL) => Promise<T>): Promise<T> => {
    const sql = new SQL(process.env.TEST_DATABASE_URL!, { max: 1 })
    return use(sql).finally(() => sql.close())
  }
  return {
    root,
    command,
    init(name) {
      const { success, stderr } = Bun.spawnSync(['node', command, 'init', name], { cwd: root })
      if (!success) throw new Error(stderr.toString())
      return join(root, name)
    },
    async call(args, env) {
      const { texts, ended } = begin(args, env)
      const exit = await ended
      if (args[1] !== undefined) remember(resolve(root, args[1]))
      return { exit, error: texts.all }
    },
    start: (folder, options, env) => startOther('dev', folder, options, env),
    startOther,
    atTerminal(folder, options = [], env = {}) {
      const reader = new TextDecoder()
      let screen = ''
      let isOver = false
      const child = Bun.spawn(['node', command, 'dev', folder, ...options], {
        cwd: root, env: { ...own, TERM: 'xterm', ...env }, terminal: { cols: 200, rows: 50, data: (_, data) => void (screen += reader.decode(data, { stream: true })) },
      })
      const ended = child.exited.finally(() => {
        isOver = true
        child.terminal?.close()
      })
      typed.add(child)
      const read = () => screen.replaceAll(REDRAWN, '').replaceAll(MOVES, '').replaceAll('\r', '')
      return { read, line: reading(folder, read, () => isOver), type: (text) => void child.terminal!.write(`${text}\r`), press: (key) => void child.terminal!.write(key), ended }
    },
    left: () => server(async (sql) => ((await sql`select datname as name from pg_database where datname like 'nexgile\_dev\_%' union all select rolname from pg_roles where rolname like 'nexgile\_dev\_%'`) as Array<{ name: string }>).map(({ name }) => name).filter((name) => ids.has(name.slice('nexgile_dev_'.length)))),
    async remove() {
      for (const child of [...running, ...typed]) child.kill('SIGKILL')
      await server(async (sql) => {
        for (const id of ids) {
          await sql.unsafe(`drop database if exists nexgile_dev_${id} with (force)`)
          await sql.unsafe(`drop role if exists nexgile_dev_${id}`)
        }
      })
      rmSync(root, { recursive: true, force: true })
    },
  }
}

/** Opens the link that `dev` printed, and becomes one of the people. */
export async function comeIn(link: string, email: string): Promise<{ call(method: string, path: string, body?: unknown, headers?: Record<string, string>): Promise<{ status: number; body: any }> }> {
  const { origin } = new URL(link)
  const browser = new TestBrowser({ origin })
  await browser.open(link)
  await browser.send(`${origin}/sign-in/development`, { method: 'POST', body: new URLSearchParams({ person: email }) })
  return {
    async call(method, path, body, headers = {}) {
      const isBytes = body instanceof Uint8Array
      const sent = body === undefined ? {} : { body: isBytes ? new Uint8Array(body) : JSON.stringify(body) }
      const response = await browser.send(`${origin}/api/v1/areas/development${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': isBytes ? 'application/octet-stream' : 'application/json' }), ...headers }, ...sent })
      const text = await response.text()
      return { status: response.status, body: text === '' ? null : JSON.parse(text) }
    },
  }
}
