/**
 * Which files of a folder without a telling name are mainframe members (CIX-6, `memberLanguageOf`): their first lines
 * are read, and what they say is kept until the file changes or is read in another character set.
 */
import { open } from 'node:fs/promises'
import { join } from 'node:path'
import { decodeSource, type CodePage } from './charset.ts'
import { NAMES_ONLY_LABEL } from './file-rules.ts'
import { canBeMember, languageByContent, MEMBER_HEAD_BYTES } from './mainframe-code.ts'
import type { ContentFacts } from './repository-rules.ts'

/** The start of a file; null when it cannot be read. */
async function headOf(path: string): Promise<{ bytes: Buffer; stamp: string } | null> {
  try {
    const file = await open(path, 'r')
    try {
      const info = await file.stat()
      if (!info.isFile()) return null
      const { bytesRead, buffer } = await file.read(Buffer.alloc(MEMBER_HEAD_BYTES), 0, MEMBER_HEAD_BYTES, 0)
      return { bytes: buffer.subarray(0, bytesRead), stamp: stampOf(info) }
    } finally {
      await file.close()
    }
  } catch {
    return null
  }
}

const stampOf = (info: { size: number; mtimeMs: number }): string => `${info.size}:${info.mtimeMs}`

export class Members implements ContentFacts {
  private readonly known = new Map<string, { stamp: string; as: CodePage | undefined; language: string | undefined }>()

  constructor(private readonly root: string) {}

  /** What the file at `rel` is taken in for, as far as it was looked at. */
  reasonOf(rel: string): 'member' | 'names_only' | undefined {
    const language = this.known.get(rel)?.language
    return language === undefined ? undefined : language === NAMES_ONLY_LABEL ? 'names_only' : 'member'
  }

  /** Looks at the file at `rel`, when only its content can say what it is. `now` is what the file is known to be now. */
  async look(rel: string, codePage: CodePage | undefined, now?: { size: number; mtimeMs: number }): Promise<void> {
    if (!canBeMember(rel)) return
    const held = this.known.get(rel)
    if (now && held && held.stamp === stampOf(now) && held.as === codePage) return
    const head = await headOf(join(this.root, rel))
    if (!head) {
      this.known.delete(rel)
      return
    }
    if (held && held.stamp === head.stamp && held.as === codePage) return
    const text = decodeSource(head.bytes, codePage)?.text
    this.known.set(rel, { stamp: head.stamp, as: codePage, language: text === undefined ? undefined : languageByContent(rel, text.split(/\r?\n/)) })
  }

  /** Forgets every file that is not among `paths`. */
  keepOnly(paths: ReadonlySet<string>): void {
    for (const rel of this.known.keys()) if (!paths.has(rel)) this.known.delete(rel)
  }
}
