/** The program in a made-up terminal: a real one for the program (`Bun.spawn` with `terminal`), whose screen a test can read. */
import { Terminal } from '@xterm/headless'

export interface Place {
  cwd: string
  env: Record<string, string>
  columns?: number
  rows?: number
}

export const KEY = {
  enter: '\r', escape: '\x1b', tab: '\t', backtab: '\x1b[Z', up: '\x1b[A', down: '\x1b[B', left: '\x1b[D', right: '\x1b[C', pageUp: '\x1b[5~', pageDown: '\x1b[6~',
  ctrl: (letter: string) => String.fromCharCode(letter.toUpperCase().charCodeAt(0) - 64),
} as const

export class MadeUpTerminal {
  readonly screen: Terminal
  /** Everything that the program wrote, as it came */
  raw = ''
  readonly exited: Promise<number>
  private readonly child: ReturnType<typeof Bun.spawn>
  private readonly decoder = new TextDecoder()
  private pending: Promise<void> = Promise.resolve()

  constructor(command: string[], { cwd, env, columns = 100, rows = 30 }: Place) {
    this.screen = new Terminal({ cols: columns, rows, allowProposedApi: true, scrollback: 5_000 })
    this.child = Bun.spawn(command, {
      cwd,
      env: { TERM: 'xterm-256color', COLORTERM: 'truecolor', ...env },
      terminal: {
        cols: columns,
        rows,
        data: (_terminal, data) => {
          const text = this.decoder.decode(data, { stream: true })
          this.raw += text
          const before = this.pending
          this.pending = before.then(() => new Promise<void>((done) => { this.screen.write(text, done) }))
        },
      },
    })
    // What the program asks the terminal (its kind, its colours) gets its answer
    this.screen.onData((data) => { if (!this.child.terminal?.closed) this.child.terminal?.write(data) })
    this.exited = this.child.exited
  }

  get pid(): number { return this.child.pid }

  /** The rows that a person sees now. */
  async rows(): Promise<string[]> {
    await this.pending
    const { active } = this.screen.buffer
    return Array.from({ length: this.screen.rows }, (_, i) => active.getLine(active.viewportY + i)?.translateToString(true, 0, this.screen.cols) ?? '')
  }

  async text(): Promise<string> {
    return (await this.rows()).join('\n')
  }

  /** Waits until the screen shows it, and gives the screen. */
  async see(what: string | RegExp, ms = 20_000): Promise<string> {
    const until = Date.now() + ms
    for (;;) {
      const text = await this.text()
      if (typeof what === 'string' ? text.includes(what) : what.test(text)) return text
      if (Date.now() > until) throw new Error(`Not on the screen after ${ms} ms: ${String(what)}\n${frame(text, this.screen.cols)}`)
      await Bun.sleep(20)
    }
  }

  async seeNoMore(what: string | RegExp, ms = 20_000): Promise<string> {
    const until = Date.now() + ms
    for (;;) {
      const text = await this.text()
      if (!(typeof what === 'string' ? text.includes(what) : what.test(text))) return text
      if (Date.now() > until) throw new Error(`Still on the screen after ${ms} ms: ${String(what)}\n${frame(text, this.screen.cols)}`)
      await Bun.sleep(20)
    }
  }

  send(...keys: string[]): void {
    for (const key of keys) this.child.terminal!.write(key)
  }

  /** Writes a message and sends it; the two are not one paste. */
  async say(text: string): Promise<void> {
    this.send(text)
    await Bun.sleep(30)
    this.send(KEY.enter)
  }

  resize(columns: number, rows: number): void {
    this.screen.resize(columns, rows)
    this.child.terminal!.resize(columns, rows)
  }

  signal(name: NodeJS.Signals): void {
    this.child.kill(name)
  }

  close(): void {
    this.child.kill('SIGKILL')
    this.child.terminal?.close()
    this.screen.dispose()
  }
}

const frame = (text: string, columns: number): string => `┌${'─'.repeat(columns)}\n${text.split('\n').map((line) => `│${line}`).join('\n')}\n└${'─'.repeat(columns)}`
