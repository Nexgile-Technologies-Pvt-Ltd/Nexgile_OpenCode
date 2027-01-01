/**
 * What a file said in all the versions of all the branches of a project (BLD-9): at some of its places, or whether some pieces of text stood in it. history.ts asks for it when
 * something was taken out of a file, and it has to find the words that are still there. The contents are read as they are asked for, the newest first.
 */
import type { Single } from '@nexgile/agent-spec/merge'
import { packageReading } from '../reading/index.ts'
import type { Point, Said } from './history.ts'
import type { Asked } from './said.ts'

export interface PastContent {
  branch: string
  from: number
  /** The version in which it had another content, or was gone. */
  to: number | null
  sha256: string
}
export interface PastFiles {
  /** Each content that the file ever had in these branches, the oldest of each branch first. */
  past(path: string, branches: readonly string[]): Promise<PastContent[]>
  /** The words of the contents that began with these versions of a branch. */
  words(branch: string, path: string, from: readonly number[]): Promise<Map<number, string>>
}

/** So many contents of a file are read. What it said before those counts as something that nobody knows any more. */
const MOST = 400
const AT_ONCE = 20

class NotRead {
  constructor(readonly branch: string, readonly index: number) {}
}

export class Past {
  /** What each content says, by its sum. Null: reading it took too long. */
  private readonly read = new Map<string, Array<Single | undefined> | null>()

  private constructor(private readonly files: PastFiles, private readonly path: string, private readonly asked: Asked, private readonly contents: ReadonlyMap<string, readonly PastContent[]>, private readonly there: (branch: string) => boolean) {}

  static async of(files: PastFiles, path: string, asked: Asked, branches: readonly string[], there: (branch: string) => boolean): Promise<Past> {
    return new Past(files, path, asked, Map.groupBy(await files.past(path, branches.filter(there)), ({ branch }) => branch), there)
  }

  /** What is said about the place, or the piece, with this number. */
  about(nth: number): Said<Single> {
    return ({ branch, version }: Point) => {
      if (!this.there(branch)) return null
      const contents = this.contents.get(branch) ?? []
      const index = contents.findLastIndex(({ from }) => from <= version)
      const content = contents[index]
      if (!content || (content.to !== null && content.to <= version)) return { value: undefined, since: content?.to ?? 1 }
      const said = this.read.get(content.sha256)
      if (said) return { value: said[nth], since: content.from }
      if (said === null || this.read.size >= MOST) return null
      throw new NotRead(branch, index)
    }
  }

  /** Asks as often as a content is missing for the answer. */
  async ask<T>(question: () => T): Promise<T> {
    for (;;) {
      try {
        return question()
      } catch (missing) {
        if (!(missing instanceof NotRead)) throw missing
        await this.readBefore(missing)
      }
    }
  }

  private async readBefore({ branch, index }: NotRead): Promise<void> {
    const next = [...new Map(this.contents.get(branch)!.slice(Math.max(0, index + 1 - AT_ONCE), index + 1).map((content) => [content.sha256, content])).values()].filter(({ sha256 }) => !this.read.has(sha256))
    const words = await this.files.words(branch, this.path, next.map(({ from }) => from))
    const said = await packageReading().said({ path: this.path, contents: next.map(({ from }) => words.get(from)!), asked: this.asked })
    for (const [at, { sha256 }] of next.entries()) this.read.set(sha256, said?.[at] ?? null)
  }
}
