/**
 * What a check has made and not taken away yet, on this disk (RDY-3): so that nothing is lost when the program ends without a word. The next start with the
 * same account takes it away. It holds no secret. It has the names and numbers of the things, so it stays in a folder that only its owner may read.
 */
import { randomInt } from 'node:crypto'
import { closeSync, fsyncSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, writeSync } from 'node:fs'
import { join } from 'node:path'
import type { Journal, Made } from '@nexgile/agent-connectors/proof'
import { processMark, stillOurs } from '../agents-dev/processes.ts'

export interface Kept {
  system: string
  number: number
  account: { id: string; name: string }
  /** The connection as it was, without its secret: the things lie on the server that it names. */
  settings: Record<string, unknown>
  began: string
  pid: number
  mark: string | null
  made: Made[]
}

const FIRST = 100_000
const LAST = 999_999

export class Journals {
  constructor(private readonly folder: string) {
    mkdirSync(folder, { recursive: true, mode: 0o700 })
  }

  /** All that is there of this system, the oldest first. What nobody can read is no journal. */
  of(system: string): Kept[] {
    return readdirSync(this.folder)
      .filter((name) => name.endsWith('.json'))
      .flatMap((name) => {
        try {
          return [JSON.parse(readFileSync(join(this.folder, name), 'utf8')) as Kept]
        } catch {
          return []
        }
      })
      .filter((one) => one.system === system)
      .sort((a, b) => (a.began < b.began ? -1 : 1))
  }
  /** Those whose program is gone, when something is left. Another check that runs at this moment takes away its own things. */
  leftOf(system: string): Kept[] {
    const over = this.of(system).filter(({ pid, mark, began }) => !stillOurs({ name: 'check', pid, mark }, began))
    for (const one of over) if (one.made.length === 0) this.forget(one)
    return over.filter(({ made }) => made.length > 0)
  }

  /** One for a new check. All numbers are equally long, so none is the beginning of another one. */
  begin({ system, account, settings }: Pick<Kept, 'system' | 'account' | 'settings'>, now = new Date()): Journal & { number: number; end(): void } {
    const used = new Set(this.of(system).map(({ number }) => number))
    let number = randomInt(FIRST, LAST)
    while (used.has(number)) number = randomInt(FIRST, LAST)
    const kept: Kept = { system, number, account, settings, began: now.toISOString(), pid: process.pid, mark: processMark(process.pid), made: [] }
    this.keep(kept)
    return { number, write: async (made) => this.keep({ ...kept, made: [...made] }), end: () => this.forget(kept) }
  }
  /** The one of an earlier check, while somebody takes its things away. */
  goOn(kept: Kept): Journal {
    const own = { ...kept, pid: process.pid, mark: processMark(process.pid) }
    this.keep(own)
    return { write: async (made) => this.keep({ ...own, made: [...made] }) }
  }
  forget({ system, number }: Pick<Kept, 'system' | 'number'>): void {
    rmSync(this.fileOf(system, number), { force: true })
  }

  /** Whole or not at all, and on the disk when it comes back: what is made next may be the last thing that this program does. */
  private keep(kept: Kept): void {
    const file = this.fileOf(kept.system, kept.number)
    const next = `${file}.next`
    const open = openSync(next, 'w', 0o600)
    try {
      writeSync(open, JSON.stringify(kept, null, 1))
      fsyncSync(open)
    } finally {
      closeSync(open)
    }
    renameSync(next, file)
  }
  private fileOf(system: string, number: number): string {
    return join(this.folder, `${system}-${number}.json`)
  }
}
