/** `The sales rose.[^1]` and `[^1]: Source: …` somewhere else. The words get a little number, and what it says stands at the end of the text. */
import { outsideOfCode } from './free-text.ts'

const BEGIN = /^ {0,3}\[\^([^\]\s]{1,60})\]:[ \t]*(.*)$/

export class Footnotes {
  /** The text without them. */
  readonly text: string
  private readonly said = new Map<string, string>()
  /** Their numbers, in the order in which the text has them. */
  private readonly used = new Map<string, number>()

  constructor(text: string) {
    if (!/^ {0,3}\[\^/m.test(text)) {
      this.text = text
      return
    }
    let open: string | null = null
    let isAfterRoom = false
    this.text = outsideOfCode(text.split('\n'), (line) => {
      const [, name, words = ''] = BEGIN.exec(line) ?? []
      if (name !== undefined && !this.said.has(name)) {
        this.said.set((open = name), words)
        isAfterRoom = false
        return null
      }
      const isRoom = line.trim() === ''
      // it goes on in the next line, and behind an empty one only with room before it
      if (open !== null && !isRoom && (!isAfterRoom || /^(?: {2,}|\t)/.test(line))) {
        this.said.set(open, `${this.said.get(open)}${isAfterRoom ? '\n\n' : '\n'}${line.trim()}`)
        isAfterRoom = false
        return null
      }
      if (open !== null && !isRoom) open = null
      isAfterRoom = isRoom
      return line
    }).join('\n')
  }

  /** The number of one that the text has, or null. */
  numberOf(name: string): number | null {
    if (!this.said.has(name)) return null
    if (!this.used.has(name)) this.used.set(name, this.used.size + 1)
    return this.used.get(name)!
  }
  /** What they say, in the order of their numbers. Those that no word has come last. */
  get all(): Array<{ number: number; text: string }> {
    for (const name of this.said.keys()) this.numberOf(name)
    return [...this.used].map(([name, number]) => ({ number, text: this.said.get(name)! }))
  }
}
