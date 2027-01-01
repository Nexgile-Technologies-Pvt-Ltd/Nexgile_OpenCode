/**
 * What becomes of the files that a model proposes (STU-3): they are laid over the newest version of the project, and the whole package is
 * checked (PKG-4). Nothing here saves. Pure: it runs in a process of its own (`../reading`).
 *
 * Whatever a model writes or was told in a document, a test of the project is changed or taken out only with a reason, which the person reads
 * beside the draft (#1767). And three things stay with a person:
 *
 * - **A limit of "none".** A file that sets one where there was a limit is not taken.
 * - **The approval of an entry of the map.** What the assistant changes is a draft again, and an approval that it wrote is taken out.
 * - **The approval of a fact out of a document.** A fact that the project does not have in exactly this form is a draft.
 */
import * as cedar from '@cedar-policy/cedar-wasm/nodejs'
import { ALL_FACTS } from '@nexgile/agent-connectors/all'
import { checkPackage, WAITS_FOR_A_PERSON, type Finding } from '@nexgile/agent-spec/check'
import { bytesOfDraft, bytesOfWords, unreadableBecause, valueOfFile, wordsOf, type PackageFiles } from '@nexgile/agent-spec/files'
import { isOn, newPartsIn, type GroupsOn, type NewPartsGroup } from '@nexgile/agent-spec/new-parts'
import { type Json, partOfPath, type PartName } from '@nexgile/agent-spec/schema'
import type { StudioFinding } from '@nexgile/platform-client'
import { STUDIO_ASSISTANT_LIMITS as L } from '@nexgile/platform-client/schemas/studio-assistant'
import { findingJson } from '../reading/finding.ts'
import type { Texts } from '../reading/tasks.ts'

/** Files by their path. Null: the file is deleted. */
export type Changes = Array<[path: string, content: string | null]>

export interface ProposeTask {
  /** The newest version of the project. */
  package: Texts
  /** What the assistant proposed before, over that version. */
  draft: Changes
  changes: Changes
  /** Nobody said why a test of the project has to be another one, so those that it has stay as they are. */
  testsStay?: boolean
  /** The new parts of Studio that are switched on (`studio.gaps.<group>`). A file with something of another one is not taken, unless the project has the same already. Without this, nobody asks. */
  on?: readonly NewPartsGroup[]
}

export interface Refused {
  file: string
  line?: number
  message: string
}

export interface DraftCheck {
  /** Nothing is wrong that the assistant could repair. */
  ok: boolean
  errors: number
  warnings: number
  /** Errors first. At most `STUDIO_ASSISTANT_LIMITS.findings` of them; `rest` says how many more there are. */
  findings: StudioFinding[]
  rest: number
  /** Entries of the map that only wait for the approval of their owner. That is no mistake of the draft. */
  waiting: string[]
}

export interface Proposed {
  draft: Changes
  /** Files of the draft that say the same as in the project: only comments or the form are different. */
  same: string[]
  /** Tests of the project that ask for something else with the draft, or that go. A new test is not one of them. */
  tests: Array<{ path: string; change: 'changed' | 'deleted' }>
  refused: Refused[]
  check: DraftCheck
}

const ENTRIES: ReadonlySet<PartName> = new Set(['objects', 'links', 'numbers', 'examples', 'reads', 'rules', 'actions'])

type Fields = Record<string, unknown>
const fieldsOf = (value: unknown): Fields | null => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Fields) : null)
const read = (path: string, content: string | null | undefined): Fields | null => (typeof content === 'string' ? fieldsOf(valueOfFile(path, bytesOfWords(content))) : null)

const hasNoLimit = (action: Fields | null): boolean => [action?.limit].flat().some((limit) => fieldsOf(limit)?.max === 'none')
export const isTest = (path: string): boolean => partOfPath(path)?.part === 'tests'
/** A test, a judge of the answers in tests, or who asks an agent for what: each says what the person wants, and what puts right a mistake leaves it alone. */
const WANTED: Partial<Record<PartName, { what: string; repair: string }>> = {
  tests: { what: 'test', repair: 'what it tests' },
  judges: { what: 'judge', repair: 'what it judges' },
  personas: { what: 'simulated user', repair: 'the agent that they talk with' },
  wishes: { what: 'wish', repair: 'the agent that it is about' },
}
const wantedIn = (path: string) => WANTED[partOfPath(path)?.part ?? 'manifest']
export const saysWhatIsWanted = (path: string): boolean => wantedIn(path) !== undefined
const stays = ({ what, repair }: { what: string; repair: string }) =>
  `This is a ${what} of the project, and it says what the person wants. Leave it as it is, and put right ${repair}. Only when the ${what} itself is wrong, propose it again and say in tests_because why: the person reads that beside the draft.`
const NO_LIMIT = 'Only a person may set a limit to "none", by hand and with a reason. Write a limit. When you do not know which one, ask the person.'
const NOTES_ARE_FOR_PEOPLE = 'Only people write notes on the picture (notes/). Say it in your answer.'

/** The facts of the file, each a draft again unless a person has approved the same one: with the same words, about the same things. Null: nothing is different. */
function draftsOfFacts(was: Fields | null, is: Fields): Fields | null {
  const list = (file: Fields | null): unknown[] => (Array.isArray(file?.facts) ? file.facts : [])
  const known = new Map(list(was).map((fact) => [fieldsOf(fact)?.id, fact]))
  const things = (file: Fields | null, fact: Fields) => ['from', 'to'].map((side) => fieldsOf(file?.things)?.[String(fact[side])])
  const maySay = (fact: Fields): boolean => fact.state !== 'approved' || (Bun.deepEquals(known.get(fact.id), fact) && Bun.deepEquals(things(was, fact), things(is, fact)))
  const facts = list(is).map((one) => {
    const fact = fieldsOf(one)
    return fact === null || maySay(fact) ? one : { ...fact, state: 'draft' }
  })
  return facts.every((fact, index) => fact === list(is)[index]) ? null : { ...is, facts }
}

/** The text as it is kept, or why it is not. `before` is the file in the project's version. */
function take(path: string, content: string, before: string | undefined): { content: string } | { refused: Refused[] } {
  if (!content.isWellFormed() || content.includes('\0')) return { refused: [{ file: path, message: 'This is not a text: it has a character that no text has.' }] }
  const unreadable = unreadableBecause(path, bytesOfWords(content))
  if (unreadable.length > 0) return { refused: unreadable.map(({ line, message }) => ({ file: path, ...(line !== undefined && { line }), message })) }
  const part = partOfPath(path)!.part
  if (part === 'notes') return { refused: [{ file: path, message: NOTES_ARE_FOR_PEOPLE }] }
  if (!ENTRIES.has(part) && part !== 'facts') return { content }
  const [was, is] = [read(path, before), read(path, content)]
  if (is === null) return { content }
  if (part === 'facts') {
    const drafts = draftsOfFacts(was, is)
    return { content: drafts === null ? content : wordsOf(bytesOfDraft(path, drafts as Record<string, Json>, bytesOfWords(content))) }
  }
  if (part === 'actions' && hasNoLimit(is) && !hasNoLimit(was)) {
    return { refused: [{ file: path, message: NO_LIMIT }] }
  }
  // the same words in another form need no new approval
  if (was !== null && Bun.deepEquals(was, is)) return { content }
  if (is.state !== 'approved' && is.state !== 'tested' && is.approved === undefined) return { content }
  const { approved: _approved, ...entry } = is
  return { content: wordsOf(bytesOfDraft(path, { ...entry, state: 'draft' }, bytesOfWords(content))) }
}

const bytes = (draft: ReadonlyMap<string, string | null>): number => [...draft.values()].reduce((sum, content) => sum + (content === null ? 0 : Buffer.byteLength(content)), 0)

/** The files of a package with the draft over them. */
export function layOver(files: Texts, draft: Changes): Texts {
  const all = new Map(files)
  for (const [path, content] of draft) {
    if (content === null) all.delete(path)
    else all.set(path, content)
  }
  return [...all]
}

const bytesOf = (files: Texts): PackageFiles => new Map(files.map(([path, content]) => [path, bytesOfWords(content)]))

/** What in this file came with a new part of Studio that is switched off, by its name. What the project has somewhere already may be written again. */
function tooEarly(project: Texts, path: string, content: string, on: GroupsOn): string[] {
  const off = newPartsIn(bytesOf([[path, content]])).filter(({ groups }) => !isOn(groups, on))
  if (off.length === 0) return []
  const has = new Set(newPartsIn(bytesOf(project)).map(({ name }) => name))
  return [...new Set(off.filter(({ name }) => !has.has(name)).map(({ name, path: at }) => (at.length === 0 ? `a file in ${path.split('/').slice(0, -1).join('/')}/` : `"${name}"`)))]
}

export function propose({ package: files, draft: before, changes, testsStay = false, on }: ProposeTask): Proposed {
  const project = new Map(files)
  /** It says the same as in the project, whatever its form. */
  const isSame = (path: string, content: string | null): boolean => {
    const is = read(path, content)
    return is !== null && Bun.deepEquals(read(path, project.get(path)), is)
  }
  const draft = new Map(before)
  const refused: Refused[] = []
  for (const [path, content] of changes) {
    if (content === null && !project.has(path) && !draft.has(path)) {
      refused.push({ file: path, message: 'There is no such file, so it cannot be deleted.' })
      continue
    }
    const taken = content === null ? { content } : take(path, content, project.get(path))
    if ('refused' in taken) {
      refused.push(...taken.refused)
      continue
    }
    const isAsBefore = taken.content === project.get(path) || taken.content === draft.get(path) || isSame(path, taken.content)
    if (testsStay && saysWhatIsWanted(path) && project.has(path) && !isAsBefore) {
      refused.push({ file: path, message: stays(wantedIn(path)!) })
      continue
    }
    const early = taken.content === null || on === undefined ? [] : tooEarly(files, path, taken.content, new Set(on))
    if (early.length > 0) {
      refused.push({ file: path, message: `This organisation cannot use these parts of the format yet: ${early.join(', ')}. Write the file without them, and tell the person what they cannot have yet.` })
      continue
    }
    const had = draft.get(path)
    if (taken.content === (project.get(path) ?? null)) draft.delete(path)
    else draft.set(path, taken.content)
    if (draft.size <= L.draftFiles && bytes(draft) <= L.draftBytes) continue
    refused.push({ file: path, message: `A change can have at most ${L.draftFiles} files and ${L.draftBytes / 1024 / 1024} MB together. Finish this one first, so that the person can take it.` })
    if (had === undefined) draft.delete(path)
    else draft.set(path, had)
  }
  const kept: Changes = [...draft].sort(([a], [b]) => (a < b ? -1 : 1))
  const same = kept.filter(([path, content]) => isSame(path, content)).map(([path]) => path)
  const tests = kept.filter(([path]) => saysWhatIsWanted(path) && project.has(path) && !same.includes(path)).map(([path, content]) => ({ path, change: content === null ? 'deleted' as const : 'changed' as const }))
  return { draft: kept, same, tests, refused, check: checkDraft(layOver(files, kept)) }
}

export function checkDraft(files: Texts): DraftCheck {
  const { findings, rest, ...all } = checkPackage(bytesOf(files), { cedar, apps: ALL_FACTS, most: Infinity })
  const waiting = findings.filter(({ code }) => WAITS_FOR_A_PERSON.has(code))
  const own = findings.filter(({ code }) => !WAITS_FOR_A_PERSON.has(code))
  const inOrder = [...own.filter(({ severity }) => severity === 'error'), ...own.filter(({ severity }) => severity !== 'error')]
  // those that the check only counts are in it
  const of = (severity: Finding['severity'], count: number): number => count - waiting.filter((one) => one.severity === severity).length
  const errors = of('error', all.errors)
  return {
    ok: errors === 0,
    errors,
    warnings: of('warning', all.warnings),
    findings: inOrder.slice(0, L.findings).map(findingJson),
    rest: Math.max(0, own.length - L.findings) + rest,
    waiting: [...new Set(waiting.map(({ file }) => file))].sort(),
  }
}
