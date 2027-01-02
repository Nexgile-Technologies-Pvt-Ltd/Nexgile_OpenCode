import { readFileSync, utimesSync, writeFileSync } from 'node:fs'
import type { EditorText } from '../files.ts'

/** An editor with open files: what was typed stays apart from the disk until it is saved. */
export class MadeUpEditor implements EditorText {
  readonly open = new Map<string, string>()
  private readonly typed = new Set<string>()
  readonly calls: string[] = []
  /** It notices that somebody else wrote a file; without it the text that it has stays the old one */
  isWatching = true
  /** What it does with a text while it saves it */
  format = (text: string): string => text
  refuses: string | null = null
  /** It writes the file and leaves its window as it was, as an extension that knows only the disk does */
  writesPastWindow = false
  write?: (path: string, text: string) => Promise<void> = async (path, text) => {
    this.calls.push(`write ${path.split(/[\\/]/).at(-1)}`)
    if (this.refuses) throw new Error(this.refuses)
    const now = this.format(text)
    writeFileSync(path, now)
    if (this.writesPastWindow) return
    this.open.set(path, now.replace(/^\uFEFF/, ''))
    this.typed.delete(path)
  }

  /** The person opens a file, and types another text in it. */
  type(path: string, text = readFileSync(path, 'utf8')): void {
    this.open.set(path, text)
    this.typed.add(path)
  }

  async read(path: string): Promise<string | null> {
    const text = this.open.get(path)
    if (text === undefined) return null
    return this.typed.has(path) || !this.isWatching ? text : readFileSync(path, 'utf8')
  }
}

/** As if the file had been written long ago. */
export function aged(path: string, text: string): string {
  writeFileSync(path, text)
  const before = new Date(Date.now() - 60_000)
  utimesSync(path, before, before)
  return path
}
