/** What the checks of the content say to a file that leaves with a call (FIL-5, #2026). In a file no sign can stand for a value, so nothing in it is hidden. */
import type { FileExtra, FileExtraRule } from '@nexgile/agent-spec/content-rules'
import type { ContentPolicy, RulesForFiles } from '../content-checks/index.ts'
import { checkedEvent, keptNote, saysSomething } from '../content-checks/note.ts'
import type { BesideFinding, BesidePage, BesidePages, ContentAbout, ContentAnswer, ContentChecks, FoundInFile, RunEvent, RunScope, SentFile } from '../contracts/index.ts'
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
export const foundIn = (file: string, { found, gaps }: ContentAnswer, beside: readonly BesidePages[] = []): FoundInFile => ({
  file, found: found.flatMap(({ kind, by, count, rule }) => (rule === 'ask' ? [{ kind, ...(by !== undefined && { by }), count }] : [])), ...(gaps.some(({ kind }) => kind === 'file') && { isUnread: true }), ...(beside.length > 0 && { beside: [...beside] }),
})

/** For whoever asked, also a model: which file it is, and never what stands there. */
export const heldInFiles = (files: readonly FoundInFile[]): string =>
  files.map(({ file, isUnread }) => (isUnread ? `Nobody can read the file ${file}, so nobody knows what would leave with it.` : `The file ${file} holds something that the rules of this area hide or ask about, and in a file nothing can be hidden.`)).join(' ')

const NOTHING_FOUND: ContentAnswer = { value: null as ContentAnswer['value'], verdict: 'pass', found: [], marks: [], gaps: [], raisesApproval: false }
const RULE_OF: Readonly<Record<BesidePage, FileExtra>> = {
  open_changes: 'open_changes', comments: 'comments', hidden_sheets: 'hidden', hidden_cells: 'hidden', hidden_slides: 'hidden', hidden_text: 'hidden', speaker_notes: 'speaker_notes',
}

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

/**
 * The same, and with `toOutside` also what goes along in it and stands on none of its pages (#2215). Null: nobody outside gets it. `beside`: what of that a person is
 * asked about, or because of which it does not go.
 */
export async function checkedOnItsWay(
  { content, filesToSend }: { content: Pick<ContentChecks, 'check'>; filesToSend: Pick<FilesToSend, 'textsOf' | 'besidePages'> },
  scope: RunScope,
  { toOutside, ...leaves }: Parameters<typeof checkedFile>[2] & { toOutside: ContentPolicy['filesToOutside'] | null },
  about: ContentAbout,
  signal: AbortSignal | undefined,
): Promise<{ answer: ContentAnswer; beside: BesidePages[] }> {
  const { field, file, isOpened, rules } = leaves
  const answer = rules === 'nothing' ? NOTHING_FOUND : await checkedFile({ content, filesToSend }, scope, leaves, about, signal)
  const beside = isOpened && toOutside !== null ? ((await filesToSend.besidePages?.(scope, file.id, signal)) ?? []) : []
  if (toOutside === null || beside.length === 0) return { answer, beside: [] }
  const ruleOf = (one: BesidePages): FileExtraRule => toOutside[RULE_OF[one.what]]
  const verdict = answer.verdict === 'refuse' || beside.some((one) => ruleOf(one) === 'refuse') ? 'refuse' : answer.verdict === 'pass' && beside.some((one) => ruleOf(one) === 'approval') ? 'ask' : answer.verdict
  const stops = answer.verdict === 'refuse' ? [] : beside.filter((one) => ruleOf(one) === (verdict === 'refuse' ? 'refuse' : 'approval'))
  return { answer: { ...answer, verdict, beside: besideFindings(beside, field, ruleOf) }, beside: stops }
}

/** For the record, without a name: each kind once. */
function besideFindings(all: readonly BesidePages[], field: string, ruleOf: (one: BesidePages) => FileExtraRule): BesideFinding[] {
  const counts = new Map<BesidePage, BesideFinding>()
  for (const one of all) counts.set(one.what, { what: one.what, rule: ruleOf(one), count: one.count + (counts.get(one.what)?.count ?? 0), paths: [`/${field}`] })
  return [...counts.values()]
}

const BESIDE_WORDS: Readonly<Record<BesidePage, string>> = {
  open_changes: 'changes that nobody has accepted', comments: 'comments', hidden_sheets: 'hidden sheets', hidden_cells: 'hidden rows or columns', hidden_slides: 'hidden slides', hidden_text: 'hidden words', speaker_notes: 'the notes of a speaker',
}
/** For whoever asked, also a model: what of it stands in its way, and never what somebody has written there. */
export const besideRefused = (field: string, beside: readonly BesidePages[]): string =>
  `The file in "${field}" holds ${listOf([...new Set(beside.map(({ what }) => BESIDE_WORDS[what]))])}. Somebody outside would see that, and the rules of this area do not let it go out. Send a file without it, such as one that was made for them, or ask a person for one.`
const listOf = (words: readonly string[]): string => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`)

/** What the record hears of a look at a value that leaves or comes in. Null: there is nothing to say. The same answer twice stands there once. */
export function contentEvent(requestKey: string, place: 'to_system' | 'from_outside', note: ContentAnswer): { eventKey: string; event: RunEvent } | null {
  if (!saysSomething(note) && !note.raisesApproval) return null
  const what = keptNote(note)
  const digest = inputDigest(JSON.parse(JSON.stringify(what))).slice(0, 16)
  return { eventKey: `${requestKey}/content/${place}/${digest}`, event: checkedEvent({ step: null, requestKey, place }, note) }
}
