/**
 * REG-1.2: the open points an agent proposes (the chat's tool `propose_open_point` and the drafting jobs;
 * docs/specs/open-points.md, From the agent).
 *
 * An agent only proposes: the point is a row in state `proposed`, written by the person it works for through their agent,
 * and nothing here assigns, decides or dismisses one. Every side is words of a knowledge file, of a file attached to the
 * chat, of a ticket copied from Jira or a comment of it (JSY-3), or of a document of the project, looked for in it with that person's rights (`checkSides`); one that is not there
 * refuses the point (`SidesRefused`, which side and why). An assumption (REG-4) has no sides: it says what the agent goes
 * on with, and is there already when one of the project asks the same question. RUL-4: a rule of a feature that looks
 * wrong is named by its id or its words (`rule`), with one to five sides that say otherwise; it is there already while its
 * code is as it was, whatever a person decided. A point about the same passages is answered in its place,
 * whatever became of it: also one that a person dismissed is not proposed again, until one of its passages is changed.
 */
import type { OrgTx } from '@nexgile/db'
import { OPEN_POINT_LIMITS, type OpenPointKind, type OpenPointSideBody, type OpenPointState, type SuggestionSourceRef } from '@nexgile/platform-client'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import type { SpecsProjectRef } from '../authz.ts'
import { PROBLEM_TEXT, QuotedFiles, type SourceReader } from '../requirement-sources.ts'
import { namedRule, type RuleNotFound } from './behaviour.ts'
import type { SpecsChangeActor } from '../store.ts'
import { createPoint, OpenPointExists, SidesRefused, type OpenPointsEnv, type PlacedLink } from './service.ts'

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
  /** Of an assumption. */
  assumed?: string | undefined
  howToCheck?: string | undefined
  ifWrong?: string | undefined
  links: readonly PlacedLink[]
  sourceRef?: SuggestionSourceRef | undefined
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
}

/** The sides as the service takes them. An id that is none names nothing (`not_found`). */
async function sideBodies(tx: OrgTx, reader: SourceReader, projectId: string, sides: readonly NamedSide[]): Promise<OpenPointSideBody[]> {
  const files = new QuotedFiles(tx, reader, projectId)
  const out: OpenPointSideBody[] = []
  const refused: Array<{ index: number; problem: 'not_found' }> = []
  for (const [index, side] of sides.entries()) {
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
        sides: kind === 'assumption' ? [] : await sideBodies(tx, reader, project.id, point.sides ?? []),
        ...(kind === 'assumption' ? { assumed: long(point.assumed), howToCheck: long(point.howToCheck), ifWrong: long(point.ifWrong) } : {}),
      },
      links: point.links,
      state: 'proposed',
      sourceRef: point.sourceRef,
    })
    return { result: 'proposed', number: row.number, state: row.state }
  } catch (err) {
    // found before anything is written, so the transaction goes on
    if (err instanceof OpenPointExists) return { result: 'exists', ...err.point }
    throw err
  }
}

/** Characters of a refused quote the message repeats, to say which one it is. */
const QUOTE_CHARS = 60

/** What a refusal says to the agent: which side, and why. */
export function sidesRefusedText(sides: readonly NamedSide[], refused: SidesRefused['refused']): string {
  const lines = refused.map(({ index, problem }) => {
    const words = Array.from((sides[index]?.quote ?? '').replace(/\s+/g, ' ').trim())
    const quote = words.length > QUOTE_CHARS ? `${words.slice(0, QUOTE_CHARS - 1).join('')}…` : words.join('')
    return `sides[${index}]${quote ? ` (“${quote}”)` : ''}: ${problem === 'already_there' ? 'These are the words of another side: every side is another passage.' : PROBLEM_TEXT[problem]}`
  })
  return `Nothing was written: ${refused.length === 1 ? 'a side was' : `${refused.length} sides were`} refused.\n${lines.join('\n')}`
}

