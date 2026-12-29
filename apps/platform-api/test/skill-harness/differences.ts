/**
 * DFT-2 in the skill harness: `report_difference` as the tool answers it, by the platform's own rules (src/drift/differences): a
 * quote stands in one place of its document, an extract in the file at the commit that is named, all that is wrong with a call is
 * said at once, what is known already is not written down again, and one answer writes down at most `DIFFERENCE_LIMITS.perRun`.
 *
 * The repository at a push's `after` is the fixture's files with the push's diff in them, on top of the push it follows; at its first
 * `before`, and at the commit the code index names, they are as they lie in the fixture. The harness knows no Git host that is
 * silent, no hidden file and no document file that was changed in the repository: the tool's integration tests do.
 */
import { DIFFERENCE_LIMITS } from '@nexgile/platform-client'
import type { SpecsMcpErrorCode } from '@nexgile/platform-client/mcp-tools'
import { CODE_EVIDENCE_MIN_SIGNS, codeLinesOf, codeSigns, codeText, withoutLineNumbers } from '@nexgile/spec-model/code-evidence'
import { likeness, type DifferencePlaceKey } from '@nexgile/spec-model/differences'
import { extractIn, pathInRepository, type CodeProblem } from '../../src/drift/differences/check-code.ts'
import { passageOf } from '../../src/drift/differences/check-text.ts'
import { codeSide, sideOfDocument, textSide } from '../../src/drift/differences/words.ts'
import { CODE_PROBLEMS } from '../../src/mcp/tools/report-difference.ts'
import { repositoryFileText, type FixtureDocument, type SkillFixture } from './fixtures.ts'

/** What the agent named, as the tool's schema has it. */
export interface NamedDifference {
  question: string
  documents: Array<{ document: string; quote?: string; place?: string; value?: string }>
  code?: Array<{ repository: string; commit: string; path: string; line: number; extract: string; value?: string }>
  opinion: { side: 'code' | 'text' | 'unsure'; reason: string }
}

/** A difference that is written down, with the words of the documents and the lines of the files. */
export interface SkillDifference {
  number: number
  question: string
  documents: Array<{ documentId: string; place: string; says: string | null; value: string | null }>
  code: Array<{ commit: string; path: string; line: number; says: string; value: string | null }>
  opinion: NamedDifference['opinion']
  keys: DifferencePlaceKey[]
}

/** The text of `before` with a diff as GitHub gives one of a file; it throws when the diff is of another text. */
export function patched(before: string, patch: string): string {
  const lines = codeLinesOf(before)
  const out: string[] = []
  let at = 0
  for (const line of patch.split('\n')) {
    const hunk = /^@@ -(\d+)(?:,(\d+))? \+/.exec(line)
    if (hunk) {
      // a hunk that takes no line stands behind the one it names
      const from = hunk[2] === '0' ? Number(hunk[1]) : Number(hunk[1]) - 1
      while (at < from) out.push(lines[at++]!)
    } else if (line.startsWith('+')) out.push(line.slice(1))
    else if (line.startsWith('-') || line.startsWith(' ')) {
      if (lines[at] !== line.slice(1)) throw new Error(`the diff is of another text: line ${at + 1} is ${JSON.stringify(lines[at])}, not ${JSON.stringify(line.slice(1))}`)
      if (line.startsWith(' ')) out.push(lines[at]!)
      at++
    }
  }
  return `${[...out, ...lines.slice(at)].join('\n').replace(/\n+$/, '')}\n`
}

/** The text of a file of the fixture's repository at `commit`: null when it is not there, undefined when there is no such commit. */
export function fileAt(fixture: SkillFixture, commit: string, path: string, indexed: string): string | null | undefined {
  const push = fixture.pushes.find((p) => p.after === commit)
  if (!push) return commit === indexed || fixture.pushes.some((p) => p.before === commit) ? repositoryFileText(fixture, fixture.repository!, path) : undefined
  const file = push.files.find((f) => f.path === path)
  if (!file) return push.files.some((f) => f.previousPath === path) ? null : fileAt(fixture, push.before, path, indexed)
  if (file.status === 'removed') return null
  const was = file.status === 'added' ? '' : fileAt(fixture, push.before, file.previousPath ?? path, indexed)
  return typeof was === 'string' ? patched(was, file.patch) : was
}

export type ReportAnswer = { is: 'new' | 'known'; difference: SkillDifference } | { is: 'refused'; code: SpecsMcpErrorCode; says: string }

export interface ReportingChat {
  fixture: SkillFixture
  documents: readonly FixtureDocument[]
  /** What is written down in the project already. */
  known: readonly SkillDifference[]
  /** How many this answer wrote down before. */
  inAnswer: number
  /** The commit the code index names (`get_code_index_status`). */
  indexed: string
}

/** What `report_difference` answers a call that passed the tool's schema. */
export function reportDifference(chat: ReportingChat, given: NamedDifference): ReportAnswer {
  const { fixture } = chat
  const problems: Array<{ code: SpecsMcpErrorCode; at: string; says: string }> = []
  const documents: SkillDifference['documents'] = []
  const keys: DifferencePlaceKey[] = []
  given.documents.forEach((d, i) => {
    const doc = chat.documents.find((x) => x.id === d.document)
    if (!doc) return problems.push({ code: 'not_found', at: `documents.${i}`, says: 'there is no such document in this project, or you cannot open it' })
    const found = passageOf(doc, d)
    if ('code' in found) return problems.push({ ...found, at: `documents.${i}` })
    const side = textSide(found.says ?? null, found.value)
    documents.push({ documentId: doc.id, place: found.anchor, ...side })
    keys.push({ kind: sideOfDocument(doc.kind), documentId: doc.id, specId: doc.spec?.id ?? null, anchor: found.anchor, value: side.value })
  })
  const code: SkillDifference['code'] = []
  ;(given.code ?? []).forEach((c, i) => {
    const refuse = (problem: CodeProblem) => problems.push({ ...CODE_PROBLEMS[problem], at: `code.${i}` })
    if (fixture.repository === null || ![fixture.repositoryId!, fixture.repository.toLowerCase()].includes(c.repository.toLowerCase())) return refuse('repository_not_connected')
    const extract = withoutLineNumbers(c.extract)
    const [commit, path] = [c.commit.toLowerCase(), pathInRepository(c.path, fixture.repository)]
    const text = fileAt(fixture, commit, path, chat.indexed)
    if (text === undefined) return refuse('commit_not_found')
    if (text === null) return refuse('file_not_found')
    const lines = codeLinesOf(text)
    const at = extractIn(lines, extract, c.line)
    if (codeSigns(extract) === '') return refuse('extract_too_short')
    if (!at) return refuse('extract_not_found')
    if (codeSigns(extract).length < CODE_EVIDENCE_MIN_SIGNS) return refuse('extract_too_short')
    const side = codeSide(codeText(lines, at), at.from, { value: c.value ?? null, texts: documents.map((d) => d.says), file: lines })!
    code.push({ commit, path, line: side.lineFrom, says: side.says, value: side.value })
    keys.push({ kind: 'code', repositoryId: fixture.repositoryId, path, code: { names: side.names, shapes: side.shapes }, value: side.value })
  })
  if (problems.length > 0) return { is: 'refused', code: problems[0]!.code, says: `Nothing was written down: ${problems.map((p) => `${p.at}: ${p.says}`).join('; ')}. Put it right and report this difference again, or leave it and go on with your other findings.` }

  const known = chat.known.find((k) => ['same', 'beside'].includes(likeness(k.keys, keys).is))
  if (known) return { is: 'known', difference: known }
  if (chat.inAnswer >= DIFFERENCE_LIMITS.perRun) return { is: 'refused', code: 'limit_reached', says: `${DIFFERENCE_LIMITS.perRun} new differences are written down, the most for one run, so this one was not.` }
  return { is: 'new', difference: { number: chat.known.length + 1, question: given.question, documents, code, opinion: given.opinion, keys } }
}
