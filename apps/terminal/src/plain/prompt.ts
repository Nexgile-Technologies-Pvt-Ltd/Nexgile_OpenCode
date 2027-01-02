/** Asks a person line by line, for the commands and for the plain reading. A key that is typed is never shown. */
import { clearLine, createInterface, cursorTo, type Interface } from 'node:readline'
import { Writable } from 'node:stream'
import { harmless } from '../screen/text'

export class Prompter {
  private readonly rl: Interface
  private isMuted = false
  private waiting: ((line: string | null) => void) | null = null
  private readonly early: string[] = []
  private isOver = false
  private words = ''
  /** Ctrl+C */
  onInterrupt: () => void = () => process.exit(130)

  constructor(private readonly isTerminal = process.stdin.isTTY === true && process.stdout.isTTY === true, history: string[] = []) {
    const output = new Writable({
      write: (chunk: Buffer, _encoding, done) => {
        if (!this.isMuted) process.stdout.write(chunk)
        done()
      },
    })
    Object.assign(output, { isTTY: isTerminal, columns: process.stdout.columns })
    process.stdout.on('resize', () => { Object.assign(output, { columns: process.stdout.columns }); output.emit('resize') })
    this.rl = createInterface({ input: process.stdin, output, terminal: isTerminal, history: history.toReversed(), historySize: 500 })
    this.rl.on('line', (line) => {
      if (this.isMuted) process.stdout.write('\n')
      if (this.waiting) this.answer(line)
      else this.early.push(line)
    })
    this.rl.on('SIGINT', () => this.onInterrupt())
    this.rl.on('close', () => { this.isOver = true; this.answer(null) })
  }

  private answer(line: string | null): void {
    const { waiting } = this
    this.waiting = null
    this.isMuted = false
    waiting?.(line)
  }

  /** What was typed on one line, or null at the end of the input. */
  line(words: string, { isSecret = false } = {}): Promise<string | null> {
    const early = this.early.shift()
    if (early !== undefined) return Promise.resolve(early)
    if (this.isOver) return Promise.resolve(null)
    return new Promise((done) => {
      this.waiting = done
      this.words = words
      this.rl.setPrompt(this.isTerminal ? words : '')
      this.rl.prompt()
      this.isMuted = isSecret && this.isTerminal
    })
  }

  /** Nobody waits for the line any more (the question was answered elsewhere). */
  drop(): void {
    this.waiting = null
    this.isMuted = false
  }

  /** Lines that were typed before anybody asked: they answer nothing that is asked from now on. */
  forget(): void {
    this.early.length = 0
  }

  /** Writes above the line that is being typed. */
  write(text: string): void {
    const isTyping = this.isTerminal && this.waiting !== null
    if (isTyping) { cursorTo(process.stdout, 0); clearLine(process.stdout, 0) }
    process.stdout.write(`${text}\n`)
    if (isTyping && !this.isMuted) this.rl.prompt(true)
    else if (isTyping) process.stdout.write(this.words)
  }

  /** The number of the row that was chosen, or null. */
  async choose(title: string, options: string[]): Promise<number | null> {
    this.write(harmless([title, ...options.map((option, i) => `  ${i + 1}. ${option}`)].join('\n')))
    for (;;) {
      const line = (await this.line(`Number (1 to ${options.length}): `))?.trim()
      if (line === undefined || line === '') return null
      const number = Number(line)
      if (Number.isInteger(number) && number >= 1 && number <= options.length) return number - 1
      this.write(`Write a number from 1 to ${options.length}, or nothing to go back.`)
    }
  }

  close(): void {
    this.isOver = true
    this.rl.close()
  }
}
