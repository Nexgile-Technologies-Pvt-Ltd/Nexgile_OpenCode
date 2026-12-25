/** A person at a real terminal, for tests: starts a program there, and types an answer to each question. For Linux and macOS. */

export interface AtTerminal {
  exit: number
  /** Everything that stood on the screen, without the signs that move the cursor. */
  said: string
}

export const CTRL_C = '\u0003'
export const CTRL_D = '\u0004'
/** What a terminal gets to move its cursor. */
export const MOVES = /\u001b\[[\d;?]*[A-Za-z]/g

/** An answer is typed as soon as the screen ends with something that `asks` fits. The program has to end by itself. */
export async function atTerminal(command: string[], options: { cwd: string; env?: Record<string, string>; asks: RegExp; answers: readonly string[] }): Promise<AtTerminal> {
  const reader = new TextDecoder()
  const left = [...options.answers]
  let said = ''
  let seen = 0
  const program = Bun.spawn(command, {
    cwd: options.cwd, env: { PATH: process.env.PATH, TERM: 'xterm', ...options.env },
    terminal: {
      cols: 200, rows: 50,
      data(terminal, data) {
        said += reader.decode(data, { stream: true })
        if (left.length === 0 || !options.asks.test(said.slice(seen).replaceAll(MOVES, '').trimEnd())) return
        seen = said.length
        const answer = left.shift()!
        terminal.write(answer === CTRL_C || answer === CTRL_D ? answer : `${answer}\r`)
      },
    },
  })
  const exit = await program.exited
  program.terminal?.close()
  if (left.length > 0) throw new Error(`${left.length} answers were not asked for:\n${said}`)
  return { exit, said: said.replaceAll(MOVES, '').replaceAll(/\r+\n/g, '\n') }
}
