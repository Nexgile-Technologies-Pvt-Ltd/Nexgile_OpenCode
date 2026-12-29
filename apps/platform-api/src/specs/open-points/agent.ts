/**
 * REG-1.2: the open points an agent proposes (the chat's tool `propose_open_point` and the drafting jobs;
 * docs/specs/open-points.md, From the agent).
 *
 * An agent only proposes: the point is a row in state `proposed`, written by the person it works for through their agent,
 * and nothing here assigns, decides or dismisses one. Every side is words of a knowledge file, of a file attached to the
 * chat, of a ticket copied from Jira or a comment of it (JSY-3), or of a document of the project, looked for in it with that person's rights (`checkSides`); one that is not there
 * refuses the point (`SidesRefused`, which side and why). An assumption (REG-4) has no sides: it says what the agent goes
 * on with, and is there already when one of the project asks the same question. RUL-4: a rule of a feature that looks
 * wrong is named by its id or its words (`rule`), with one to five sides that say otherwise, lines of a test among them (DBR-7,
 * `sidesWithTests`); it is there already while its
 * code is as it was, whatever a person decided. IMP-7: an oddity of the code has the lines that show it in place of sides,
 * read from their repository before; one with the same title or in the same lines is there already. A point about the same passages is answered in its place,
 * whatever became of it: also one that a person dismissed is not proposed again, until one of its passages is changed. One about the same
 * sentence beside another rule or passage is named first (`isOfSentence`): the chat's agent then says whether its question is another one.
 */
import type { OrgTx } from '@nexgile/db'
import { OPEN_POINT_LIMITS, type OpenPointKind, type OpenPointState, type SuggestionSourceRef } from '@nexgile/platform-client'
import { testLinesOf } from '@nexgile/platform-client/mcp-tools'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import type { SpecsProjectRef } from '../authz.ts'
import { PROBLEM_TEXT, problemText, QuotedFiles, type SourceReader } from '../requirement-sources.ts'
import { namedRule, type RuleNotFound } from './behaviour.ts'
import type { SpecsChangeActor } from '../store.ts'
import { checkCodeSources, codeRefusalText, type CodeCheckEnv } from '../rule-evidence/check.ts'
import type { CheckedCode } from '../rule-evidence/rows.ts'
import type { PlacesRefused } from './oddities.ts'
import type { OddityPlace } from './oddity-rows.ts'
import { createPoint, OpenPointExists, SidesRefused, type CreatePointInput, type NewSide, type OpenPointsEnv, type PlacedLink } from './service.ts'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/** The first `max` characters: a job's answer has no schema, and a hidden key can make a text longer. */
const cut = (text: string, max: number) => Array.from(text).slice(0, max).join('')

/** What a source says, as an agent names it: the file (or the document) by its id, and the words. */
export interface NamedSide {
  fileId?: string | undefined
  documentId?: string | undefined
  /** JSY-3: a ticket copied from Jira, and the number of a comment of it. */
  ticket?: string | undefined
  comment?: number | undefined
  /** DBR-7: lines of a test, as `testLinesOf` reads them; `code`: what the check made of them. */
  test?: string | undefined
  code?: CheckedCode | undefined
  section?: string | undefined
  quote: string
  /** The day the source gives for it. */
  date?: string | undefined
}

export interface ProposedPoint {
  /** REG-4: `assumption` is what the agent goes on with because nobody could tell it. Without it: a contradiction. */
  kind?: OpenPointKind | undefined
  title: string
  note?: string | undefined
  /** RUL-4: the rule of a feature that looks wrong: the feature, and the rule's id or its words. */
  rule?: { documentId: string; rule: string } | undefined
  /** Of a contradiction, and what speaks against a rule that looks wrong. */
  sides?: readonly NamedSide[] | undefined
  /** IMP-7, of what looks wrong: who relies on it. */
  reliedOnBy?: string | undefined
  /** IMP-7, of an oddity: its lines of code, as they were read (`readPlaces`). */
  places?: readonly OddityPlace[] | undefined
  /** Of an assumption. */
  assumed?: string | undefined
  howToCheck?: string | undefined
  ifWrong?: string | undefined
  links: readonly PlacedLink[]
  sourceRef?: SuggestionSourceRef | undefined
  /** The sentence of a source that another point asks about: `any` point is answered in place of a new one, or only one that called it `outdated`. */
  oncePerSentence?: CreatePointInput['oncePerSentence']
}

/** The rule an agent named is not a rule in the text of a feature of the project. */
export class RuleRefused extends Error {
  constructor(readonly problem: RuleNotFound) {
    super(problem)
  }
}

/** A new proposal, or the point there is about the same passages. */
export interface ProposedPointResult {
  result: 'proposed' | 'exists'
  number: number
  state: OpenPointState
  /** There is one about the same sentence of a source, but beside another rule or passage. */
  isOfSentence?: true
}

/** The sides as the service takes them. An id that is none names nothing (`not_found`). */
async function sideBodies(tx: OrgTx, reader: SourceReader, projectId: string, sides: readonly NamedSide[]): Promise<NewSide[]> {
  const files = new QuotedFiles(tx, reader, projectId)
  const out: NewSide[] = []
  const refused: Array<{ index: number; problem: 'not_found' }> = []
  for (const [index, side] of sides.entries()) {
    if (side.code) {
      out.push({ code: side.code })
      continue
    }
    if (side.ticket !== undefined) {
      out.push({ target: { kind: 'ticket', ticket: side.ticket, ...(side.comment === undefined ? {} : { comment: side.comment }), quote: side.quote }, ...(side.date ? { datedOn: side.date } : {}) })
      continue
    }
    const id = (side.fileId ?? side.documentId ?? '').trim().toLowerCase()
    if (!UUID.test(id)) {
      refused.push({ index, problem: 'not_found' })
      continue
    }
    const words = { quote: side.quote, ...(side.section ? { section: side.section } : {}) }
    const datedOn = side.date ? { datedOn: side.date } : {}
    if (side.fileId === undefined) out.push({ target: { kind: 'document', documentId: id, ...words }, ...datedOn })
    // a chat's file has an id of its own kind of row: looked for when no knowledge file has it
    else if (await files.file(id)) out.push({ target: { kind: 'knowledge', fileId: id, ...words }, ...datedOn })
    else out.push({ target: { kind: 'attachment', attachmentId: id, ...words }, ...datedOn })
  }
  if (refused.length > 0) throw new SidesRefused(refused)
  return out
}

/**
 * DBR-7: the lines of tests among the sides, compared with their files with the person's rights. It asks the repository's
 * host, so it runs before the transaction that writes. A test that is switched off says nothing against a rule, and lines
 * that nobody could compare are no side: the first refuses its side, the second is `silent`.
 */
export async function sidesWithTests(env: CodeCheckEnv, input: { orgId: string; projectId: string; userId: string }, sides: readonly NamedSide[]): Promise<NamedSide[] | 'silent'> {
  const tests = sides.flatMap((side, index) => (side.test === undefined ? [] : [{ index, side, at: testLinesOf(side.test) }]))
  if (tests.length === 0) return [...sides]
  const wrong = tests.filter((t) => t.at === null)
  if (wrong.length > 0) throw new SidesRefused(wrong.map((t) => ({ index: t.index, problem: 'file_not_found' })))
  const outcomes = await checkCodeSources(env, { ...input, byAgent: true }, tests.map((t) => ({ ...t.at!, quote: t.side.quote })))
  const refused = outcomes.flatMap((o, i) => ('refused' in o ? [{ index: tests[i]!.index, ...o.refused }] : []))
  if (refused.length > 0) throw new SidesRefused(refused)
  const out = [...sides]
  for (const [i, o] of outcomes.entries()) {
    if ('refused' in o) continue
    if (o.code.state !== 'checked') return 'silent'
    out[tests[i]!.index] = { ...tests[i]!.side, code: o.code }
  }
  return out
}

/** Proposes a point for a person to accept, decide or dismiss. The caller checked that the person may add one. */
export async function proposePoint(tx: OrgTx, env: OpenPointsEnv, reader: SourceReader, actor: SpecsChangeActor, project: SpecsProjectRef, point: ProposedPoint): Promise<ProposedPointResult> {
  const long = (text: string | undefined) => (text ? cut(redactSecretsInText(text), OPEN_POINT_LIMITS.assumptionChars) : null)
  const kind = point.kind ?? 'contradiction'
  let ruleId: string | undefined
  if (kind === 'behaviour') {
    const found = await namedRule(tx, project.id, point.rule?.documentId ?? '', point.rule?.rule ?? '', new Date(env.now()))
    if ('problem' in found) throw new RuleRefused(found.problem)
    ruleId = found.id
  }
  try {
    const row = await createPoint(tx, env, reader, actor, project, {
      body: {
        kind,
        title: cut(redactSecretsInText(point.title), OPEN_POINT_LIMITS.titleChars),
        ...(point.note ? { note: cut(redactSecretsInText(point.note), OPEN_POINT_LIMITS.noteChars) } : {}),
        ...(ruleId ? { ruleId } : {}),
        ...(point.reliedOnBy ? { reliedOnBy: cut(redactSecretsInText(point.reliedOnBy), OPEN_POINT_LIMITS.reliedOnByChars) } : {}),
        sides: kind === 'assumption' || kind === 'oddity' ? [] : await sideBodies(tx, reader, project.id, point.sides ?? []),
        ...(kind === 'assumption' ? { assumed: long(point.assumed), howToCheck: long(point.howToCheck), ifWrong: long(point.ifWrong) } : {}),
      },
      links: point.links,
      places: point.places,
      state: 'proposed',
      sourceRef: point.sourceRef,
      oncePerSentence: point.oncePerSentence,
    })
    return { result: 'proposed', number: row.number, state: row.state }
  } catch (err) {
    // found before anything is written, so the transaction goes on
    if (err instanceof OpenPointExists) return { result: 'exists', ...err.point, ...(err.about === 'sentence' ? { isOfSentence: true } : {}) }
    throw err
  }
}

/** Characters of a refused quote the message repeats, to say which one it is. */
const QUOTE_CHARS = 60

/** What a refusal says to the agent: which side, and why. */
export function sidesRefusedText(sides: readonly NamedSide[], refused: SidesRefused['refused']): string {
  const lines = refused.map(({ index, ...refusal }) => {
    const words = Array.from((sides[index]?.quote ?? '').replace(/\s+/g, ' ').trim())
    const quote = words.length > QUOTE_CHARS ? `${words.slice(0, QUOTE_CHARS - 1).join('')}…` : words.join('')
    return `sides[${index}]${quote ? ` (“${quote}”)` : ''}: ${refusal.problem === 'already_there' ? 'These are the words of another side: every side is another passage.' : problemText(refusal)}`
  })
  return `Nothing was written: ${refused.length === 1 ? 'a side was' : `${refused.length} sides were`} refused.\n${lines.join('\n')}`
}


/** What a refusal of an oddity's lines says to the agent: which place, and why. */
export function placesRefusedText(places: ReadonlyArray<{ path: string }>, refused: PlacesRefused['refused']): string {
  const lines = refused.map((r) => `code[${r.index}] (${places[r.index]?.path ?? ''}): ${codeRefusalText(r) || PROBLEM_TEXT[r.problem]}`)
  return `Nothing was written: ${refused.length === 1 ? 'a place in the code was' : `${refused.length} places in the code were`} refused.\n${lines.join('\n')}`
}
