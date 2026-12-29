/**
 * DFT-1: where the code of a difference stands in the files of a commit, and what it says there (follow-code.ts, who-changed.ts): it is looked
 * for by its name (`KEEP_DAYS`), or by the shape of its lines, never by their numbers.
 */
import { cardCode } from '@nexgile/shared/codebase-index/mainframe-code'
import { codeSigns } from '@nexgile/spec-model/code-evidence'
import { codeIdentity, followValue, locateCode } from '@nexgile/spec-model/differences'
import type { ComparedFileChanges } from '../../modules/git/github/client.ts'
import type { GitHostClient, RepoRef } from '../../specs/repo-sync/git-host.ts'
import { atMost } from '../../specs/at-most.ts'
import { CODE_FILE_MAX_BYTES, READS_AT_ONCE, type CodeRepository } from '../../specs/rule-evidence/check.ts'
import { codeFileLines, codeFileText } from '../../specs/rule-evidence/file-text.ts'
import type { PlaceRow } from './store.ts'
import { codeSide } from './words.ts'

/** Files of a push that are looked through for code that left its own. */
const FILES_LOOKED_THROUGH = 40

export interface Found {
  path: string
  lines: string[]
  line: number
}

/** The files of one commit, each read once. */
export class Files {
  private readonly read = new Map<string, Promise<string[] | null | 'unread'>>()
  private readonly slot = atMost(READS_AT_ONCE)
  constructor(
    private readonly host: GitHostClient,
    private readonly ref: RepoRef,
    private readonly commit: string,
    private readonly codePage: CodeRepository['codePage'],
  ) {}
  /** Null: no such file; `unread`: it holds no text, or too much of it. */
  lines(path: string): Promise<string[] | null | 'unread'> {
    let file = this.read.get(path)
    if (!file) {
      file = this.slot(async () => {
        const got = await this.host.readFileAt(this.ref, this.commit, path, CODE_FILE_MAX_BYTES)
        if (!got) return null
        const text = got.bytes && codeFileText(path, got.bytes, this.codePage)
        return text === null ? 'unread' : codeFileLines(path, text)
      })
      this.read.set(path, file)
    }
    return file
  }
}

const extensionOf = (path: string) => /\.[^./]*$/.exec(path)?.[0] ?? ''
const isNamed = (p: PlaceRow) => p.names.some((n) => !n.endsWith('()'))

/** What a place kept, without the numbers of a mainframe's cards: it may have been read when they were kept too. */
export function keptIn(lines: readonly string[], p: PlaceRow): PlaceRow {
  const says = p.says === null ? null : cardCode(p.path!, lines).of(p.says)
  return says === p.says || codeSigns(says!) === codeSigns(p.says!) ? p : { ...p, says, shapes: codeIdentity(says!, { value: p.value }).shapes }
}

/** Where a place's code stands at the head: null when it is in none of the files the push changed; `unread` when its file cannot be read. */
export async function find(files: Files, changes: readonly ComparedFileChanges[] | null, p: PlaceRow): Promise<Found | null | 'unread'> {
  const renamed = changes?.find((f) => f.status === 'renamed' && f.previousPath === p.path)?.path
  const path = renamed ?? p.path!
  const lines = await files.lines(path)
  if (lines === 'unread') return 'unread'
  const line = lines && locateCode(lines, keptIn(lines, p), p.lineFrom!)
  if (lines && line) return { path, lines, line }
  // it may have moved to another file: only a name is telling enough to look for it there, and only when one file has it
  if (!isNamed(p)) return null
  const others = (changes ?? []).filter((f) => f.status !== 'removed' && f.status !== 'unchanged' && f.path !== path && extensionOf(f.path) === extensionOf(p.path!)).slice(0, FILES_LOOKED_THROUGH)
  const found: Found[] = []
  for (const f of others) {
    const there = await files.lines(f.path)
    const at = there && there !== 'unread' ? locateCode(there, keptIn(there, p), 1) : null
    if (at) found.push({ path: f.path, lines: there as string[], line: at })
  }
  return found.length === 1 ? found[0]! : null
}

/** A place as its code stands at the head. */
export function placeNow(row: PlaceRow, found: Found, commit: string, at: Date): PlaceRow {
  const p = keptIn(found.lines, row)
  const size = p.lineTo! - p.lineFrom! + 1
  // the line it is known by, in the lines that were kept
  const own = (locateCode((p.says ?? '').split('\n'), p, 1) ?? 1) - 1
  const from = Math.max(1, found.line - own)
  const to = Math.min(found.lines.length, Math.max(found.line, from + size - 1))
  const said = codeSide(found.lines.slice(from - 1, to).join('\n'), from, { file: found.lines })
  const place: PlaceRow = { ...row, commit, path: found.path, lineFrom: said?.lineFrom ?? from, lineTo: said?.lineTo ?? to, goneAt: null }
  if (!said || said.says === p.says) return place
  // read for the first time (check-code.ts)
  if (p.says === null) return { ...place, says: said.says }
  const value = p.value === null || p.says === null ? null : followValue(p.says, said.says, p.value, 'code')
  return { ...place, shapes: p.shapes, says: said.says, value, since: at, byUserId: null, byName: null, changedAt: at }
}
