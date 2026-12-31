/**
 * What people did on the code host with the conversations under our comments (PRQ-1, PRQ-2). One that a person closed means that the finding is no problem, one
 * that they opened again that it is one after all. A person who repaired the line closes the conversation too: where the lines of the finding are gone
 * from the change, it was solved, and nothing is learned from it.
 */
import type { OrgTx } from '@nexgile/db'
import { REDACTED_VALUE } from '@nexgile/shared/utils/redaction'
import { parsePatch, plainLine, type ChangedFile } from './diff.ts'
import type { OwnComment } from './host.ts'
import { findingsOf, noteWritten, setFindingStatus, type FindingRow } from './store.ts'

/** Of a line this short nobody can say whether it is the same one: `}`, `);`. */
const SAYS_NOTHING = 3
/** So long the host may still show as closed what somebody opened again in Nexgile. */
const SHOWN_LATE_MS = 10 * 60_000
/** What is kept of the lines of a finding (findings.ts). */
const CODE_CHARS = 2_000

/** Whether a line that a finding is about is out of the change, or another one now. False also when nobody can tell. `isAll`: the host listed every file. */
export function linesGone(files: readonly ChangedFile[], isAll: boolean): (f: Pick<FindingRow, 'path' | 'side' | 'code'>) => boolean {
  const lines = new Map<string, { now: Set<string>; before: Set<string> } | null>()
  const linesOf = (file: ChangedFile) => {
    let known = lines.get(file.path)
    if (known === undefined) {
      const all = file.patch === null ? null : parsePatch(file.patch).flatMap((h) => h.lines)
      known = all && { now: new Set(all.filter((l) => l.sign !== '-').map((l) => plainLine(l.text))), before: new Set(all.filter((l) => l.sign === '-').map((l) => plainLine(l.text))) }
      lines.set(file.path, known)
    }
    return known
  }
  return (f) => {
    // the last line of a long text may be cut, and one with a secret does not stand there as it is in the file
    const said = f.code.split('\n').slice(0, f.code.length >= CODE_CHARS ? -1 : undefined).map(plainLine).filter((line) => line.length > SAYS_NOTHING && !line.includes(REDACTED_VALUE))
    if (f.side === null || said.length === 0) return false
    const file = files.find((x) => x.path === f.path) ?? files.find((x) => x.previousPath === f.path)
    if (!file) return isAll
    const known = linesOf(file)
    if (!known) return false
    const there = f.side === 'new' ? known.now : known.before
    return said.some((line) => !there.has(line))
  }
}

/** Whether a person closed the conversation of an open finding. Where nobody can say who did: we close only what is closed here, so it was us only when it was opened again a moment ago. */
const isClosedByPerson = (f: Pick<FindingRow, 'statusAt' | 'createdAt'>, resolved: OwnComment['resolved'], at: Date): boolean =>
  resolved === 'person' || (resolved === 'unsure' && (f.statusAt === null || f.statusAt.getTime() === f.createdAt.getTime() || at.getTime() - f.statusAt.getTime() > SHOWN_LATE_MS))

/** Takes the answers into the findings of a pull request, and returns those as they are then. `headSha`: the commit that is looked at. */
export async function takeAnswers(tx: OrgTx, which: { repositoryId: string; prNumber: number; headSha: string }, comments: ReadonlyMap<string, OwnComment>, isGone: (f: FindingRow) => boolean, at: Date): Promise<FindingRow[]> {
  for (const f of await findingsOf(tx, which.repositoryId, which.prNumber)) {
    const comment = comments.get(f.id)
    if (!comment) continue
    if (f.status === 'open' && isClosedByPerson(f, comment.resolved, at)) await setFindingStatus(tx, f.id, isGone(f) ? { status: 'solved', sha: which.headSha } : { status: 'closed', by: null }, at)
    else if (f.status === 'closed' && f.closedBy === null && comment.resolved === 'no') await setFindingStatus(tx, f.id, { status: 'open' }, at)
    if (f.written === null || f.commentId === null) await noteWritten(tx, f.id, { how: f.written ?? 'line', commentId: comment.commentId })
  }
  return findingsOf(tx, which.repositoryId, which.prNumber)
}
