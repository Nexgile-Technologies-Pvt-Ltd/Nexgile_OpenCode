/** The terminal of the command: it asks, and what is secret appears nowhere. */

/** Somebody pressed Ctrl+C at a question, or nobody is there any more. */
export class NobodyThere extends Error {}

export interface Terminal {
  say(text?: string): void
  /** Stands in the last line until the next word comes. Without a terminal, it is not said at all. */
  now(text: string): void
  /** `hidden`: what is typed is not shown, and it is told only that something came. */
  ask(question: string, how?: { hidden?: boolean }): Promise<string>
  yes(question: string): Promise<boolean>
  /** Ends a question that is still open, because the answer has come in another way. */
  leave(): void
  close(): void
}

interface Lines {
  input: NodeJS.ReadStream
  output: NodeJS.WriteStream
}

const MOVES = /\u001B(?:\[[0-9;?]*[ -/]*[@-~]|O.|.)/g
const [CTRL_C, CTRL_D, BACKSPACE, DELETE] = ['\u0003', '\u0004', '\b', '\u007F']

/** Words from outside, such as the name of an account or what a system says, move nothing on the screen and do not turn its direction around. */
export const plainly = (text: string): string => text.replaceAll(MOVES, '').replaceAll(/[\u0000-\u0009\u000B-\u001F\u007F-\u009F\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, '')

export function openTerminal({ input, output }: Lines = { input: process.stdin, output: process.stdout }): Terminal {
  const isScreen = output.isTTY === true
  let typed = ''
  let isOver = false
  let hears: (() => void) | null = null
  let isNow = false
  let isLeft = false
  const wipe = () => {
    if (isNow) output.write('\r\u001B[K')
    isNow = false
  }
  const raw = (on: boolean) => void (input.isTTY && input.setRawMode(on))
  input.setEncoding('utf8')
  input.on('data', (text: string) => {
    typed += text
    hears?.()
  })
  input.on('end', () => {
    isOver = true
    hears?.()
  })
  // it is heard only while a question is open. Else Ctrl+C is a signal again
  input.pause()

  const terminal: Terminal = {
    say(text = '') {
      wipe()
      output.write(`${plainly(text)}\n`)
    },
    now(words) {
      if (!isScreen) return
      wipe()
      const text = plainly(words).replaceAll('\n', ' ')
      const width = Math.max(20, (output.columns || 80) - 1)
      output.write(text.length > width ? `${text.slice(0, width - 1)}…` : text)
      isNow = true
    },
    async ask(question, { hidden = false } = {}) {
      wipe()
      // first of all: whoever types as soon as they see the question would else see what they type
      raw(true)
      input.resume()
      output.write(`${plainly(question)} `)
      let answer = ''
      const shows = isScreen && !hidden ? (text: string) => void output.write(text) : () => {}
      try {
        for (;;) {
          if (typed === '') {
            if (isOver) throw new NobodyThere()
            await new Promise<void>((resolve) => { hears = resolve })
            hears = null
            if (isLeft) {
              isLeft = false
              output.write('\n')
              throw new NobodyThere()
            }
          }
          typed = typed.replaceAll(MOVES, '')
          while (typed !== '') {
            const one = [...typed][0]!
            typed = typed.slice(one.length)
            if (one === CTRL_C || (one === CTRL_D && answer === '')) {
              output.write('\n')
              throw new NobodyThere()
            }
            if (one === '\r' || one === '\n') {
              if (one === '\r' && typed.startsWith('\n')) typed = typed.slice(1)
              // what came behind a secret in one go is a part of it, and no answer to the next question
              if (hidden && input.isTTY) typed = ''
              output.write(hidden ? `${answer === '' ? '' : '(not shown)'}\n` : '\n')
              return answer.trim()
            }
            if (one === BACKSPACE || one === DELETE) {
              const last = [...answer].at(-1)
              if (last === undefined) continue
              answer = answer.slice(0, -last.length)
              shows('\b \b')
            } else if (one >= ' ') {
              answer += one
              shows(one)
            }
          }
        }
      } finally {
        hears = null
        raw(false)
        input.pause()
      }
    },
    async yes(question) {
      for (;;) {
        const answer = (await terminal.ask(`${question} [y/N]`)).toLowerCase()
        if (['y', 'yes'].includes(answer)) return true
        if (['', 'n', 'no'].includes(answer)) return false
        terminal.say('Write "y" or "n".')
      }
    },
    leave() {
      if (!hears) return
      isLeft = true
      hears()
    },
    close() {
      wipe()
      raw(false)
      input.pause()
    },
  }
  return terminal
}
