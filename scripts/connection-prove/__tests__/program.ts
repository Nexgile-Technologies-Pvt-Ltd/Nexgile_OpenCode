/** The command as somebody has it in front of them: the real program at a terminal of its own, against the made-up copies. */
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const COMMAND = join(import.meta.dir, '../../connection-prove.ts')
/** Moves and colors, and the title of the window, which Windows writes at the start. */
const MOVES = /\u001B(?:\[[0-9;?]*[ -/]*[@-~]|\][^\u0007\u001B]*(?:\u0007|\u001B\\)|O.|.)/g

export interface Running {
  /** Everything that stood on the screen, without its moves. */
  read(): string
  /** Waits until it says this, and gives everything up to there. */
  says(words: string | RegExp, withinMs?: number): Promise<string>
  type(text: string): void
  /** Ctrl+C. */
  stop(): void
  kill(signal?: NodeJS.Signals): void
  ended: Promise<number>
  pid: number
}

export function programs() {
  const folder = mkdtempSync(join(tmpdir(), 'connection-prove-'))
  const all: Bun.Subprocess[] = []
  return {
    folder,
    start(args: readonly string[], env: Record<string, string> = {}): Running {
      const reader = new TextDecoder()
      let screen = ''
      const child = Bun.spawn([process.execPath, '--no-env-file', COMMAND, ...args, '--folder', folder], {
        env: { ...process.env, TERM: 'xterm', NO_PROXY: 'localhost,127.0.0.1', no_proxy: 'localhost,127.0.0.1', ...env }, terminal: { cols: 200, rows: 50, data: (_, data) => void (screen += reader.decode(data, { stream: true })) },
      })
      all.push(child)
      const read = () => screen.replaceAll(MOVES, '').replaceAll('\r\n', '\n')
      let isOver = false
      const ended = child.exited.finally(() => { isOver = true })
      return {
        read, ended, pid: child.pid,
        async says(words, withinMs = 15_000) {
          const until = Date.now() + withinMs
          while (!(typeof words === 'string' ? read().includes(words) : words.test(read()))) {
            if (isOver || Date.now() > until) throw new Error(`It ${isOver ? 'has ended' : 'still runs'} and does not say ${String(words)}:\n${read()}`)
            await Bun.sleep(5)
          }
          return read()
        },
        type: (text) => void child.terminal!.write(`${text}\r`),
        stop: () => void child.terminal!.write('\u0003'),
        kill: (signal = 'SIGKILL') => child.kill(signal),
      }
    },
    /** What lies in its folder, by the end of the name. */
    files: (ending: string): string[] => readdirSync(folder).filter((name) => name.endsWith(ending)).sort().map((name) => readFileSync(join(folder, name), 'utf8')),
    journals: (): string[] => readdirSync(join(folder, 'journal')).filter((name) => name.endsWith('.json')),
    remove() {
      for (const child of all) child.kill('SIGKILL')
      rmSync(folder, { recursive: true, force: true })
    },
  }
}
