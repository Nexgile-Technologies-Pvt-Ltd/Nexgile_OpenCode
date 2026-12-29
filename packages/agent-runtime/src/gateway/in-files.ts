/** What the checks of the content say to a file that leaves with a call (FIL-5, #2026). In a file no sign can stand for a value, so nothing in it is hidden. */
import type { ContentAnswer, FoundInFile } from '../contracts/index.ts'

/**
 * A system that opens the file gets all of it. So what a rule hides is something that a person is asked about here, and the record says `ask` and not
 * that something was hidden. `unread`: nobody could read the file, and with `needsPerson` that is a reason to ask too.
 */
export function inOpenedFile(checked: ContentAnswer, unread: { field: string; needsPerson: boolean } | null): ContentAnswer {
  const found = checked.found.map((one) => (one.rule === 'hide' ? { ...one, rule: 'ask' as const } : one))
  const needsPerson = unread?.needsPerson === true || found.some(({ rule }) => rule === 'ask')
  return {
    ...checked, found, verdict: checked.verdict === 'pass' && needsPerson ? 'ask' : checked.verdict,
    gaps: unread === null ? checked.gaps : [...checked.gaps, { kind: 'file', count: 1, paths: [`/${unread.field}`] }],
  }
}

/** Because of this one a person is asked. Without a value. */
export const foundIn = (file: string, { found, gaps }: ContentAnswer): FoundInFile => ({
  file, found: found.flatMap(({ kind, by, count, rule }) => (rule === 'ask' ? [{ kind, ...(by !== undefined && { by }), count }] : [])), ...(gaps.some(({ kind }) => kind === 'file') && { isUnread: true }),
})

/** For whoever asked, also a model: which file it is, and never what stands there. */
export const heldInFiles = (files: readonly FoundInFile[]): string =>
  files.map(({ file, isUnread }) => (isUnread ? `Nobody can read the file ${file}, so nobody knows what would leave with it.` : `The file ${file} holds something that the rules of this area hide or ask about, and in a file nothing can be hidden.`)).join(' ')
