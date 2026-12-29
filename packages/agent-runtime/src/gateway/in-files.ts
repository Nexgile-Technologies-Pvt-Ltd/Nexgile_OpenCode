/** What the checks of the content say to a file that leaves with a call (FIL-5, #2026). In a file no sign can stand for a value, so nothing in it is hidden. */
import type { RulesForFiles } from '../content-checks/index.ts'
import type { ContentAbout, ContentAnswer, ContentChecks, FoundInFile, RunEvent, RunScope, SentFile } from '../contracts/index.ts'
import { inputDigest } from '../ledger/index.ts'
import type { FilesToSend } from './parts.ts'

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

/** What the checks say to one file that leaves. `isOpened`: the system gets its bytes, and not only its name. */
export async function checkedFile(
  { content, filesToSend }: { content: Pick<ContentChecks, 'check'>; filesToSend: Pick<FilesToSend, 'textsOf'> },
  scope: RunScope,
  { field, file, isOpened, rules }: { field: string; file: Pick<SentFile, 'id' | 'name'>; isOpened: boolean; rules: RulesForFiles },
  about: ContentAbout,
  signal: AbortSignal | undefined,
): Promise<ContentAnswer> {
  const texts = isOpened ? await filesToSend.textsOf(scope, file.id, signal) : []
  const checked = await content.check({ areaId: scope.areaId, caseId: scope.caseId, place: 'to_system', value: { [field]: [file.name, ...(texts ?? [])] }, about }, signal)
  return isOpened ? inOpenedFile(checked, texts === null ? { field, needsPerson: rules === 'holds_back' } : null) : checked
}

/** What the record hears of a look at a value that leaves or comes in. Null: there is nothing to say. The same answer twice stands there once. */
export function contentEvent(requestKey: string, place: 'to_system' | 'from_outside', { verdict, found, harms, checks, marks, gaps, raisesApproval }: ContentAnswer): { eventKey: string; event: RunEvent } | null {
  if (found.length + (harms?.length ?? 0) + (checks?.length ?? 0) + marks.length + gaps.length === 0 && verdict === 'pass' && !raisesApproval) return null
  const what = { verdict, found, ...(harms && { harms }), ...(checks && { checks }), marks, gaps, raisesApproval }
  const digest = inputDigest(JSON.parse(JSON.stringify(what))).slice(0, 16)
  return { eventKey: `${requestKey}/content/${place}/${digest}`, event: { type: 'content.checked', v: 1, step: null, requestKey, place, ...what } }
}
