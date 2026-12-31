/**
 * DPH-1, **Bring this page to the new form**: the rules of one line of a feature as requirements in full depth, each a suggestion of its
 * own (`@nexgile/spec-model/new-form` says which rules, asks the agent and judges its answer; agent-jobs/kinds/requirement-form.ts is the job).
 *
 * - A rule keeps its number as the number of its requirement; one without gets the next free one (rule-ids.ts).
 * - The record of the suggestion says which rule it is of (`sourceRef.newForm.rule`), so that asking again leaves out what waits, and
 *   asks first for what nobody rejected yet. It also says what each line without a number became (`moves`), as keys of the words: when
 *   the page is read again the row of the line is found as its criterion, with its checks, tests and decisions, however different the
 *   words are (`movedToNewForm`, asked by feature-rules.ts). A line with a number is found by its words, as everything that names it is.
 * - It is read once more in the change that writes it: a line that somebody changed or that waits in another suggestion is left alone.
 *
 * Switch: `specs.full_depth`, asked by the job.
 */
import { wholeProject, type OrgTx } from '@nexgile/db'
import type { SuggestionSourceRef } from '@nexgile/platform-client'
import { parseSpecMarkdown, type CollabDocAdapter, type SpecDocumentKind } from '@nexgile/spec-editor'
import { hasSuggestion, proposeNewForm } from '@nexgile/spec-editor/new-form'
import type { SpecLanguage } from '@nexgile/spec-model/ears-languages'
import { lineRulesOf, NEW_FORM_RULES, newFormMarkdown, type LineBlock, type MovedLine, type NewForm } from '@nexgile/spec-model/new-form'
import { wordingKey } from './rule-certainty.ts'
import { textBlocks } from './rule-ids.ts'
import type { SuggestionWriter } from './suggestions.ts'

type Recorded = NonNullable<SuggestionSourceRef['newForm']>

/** How a record names the words of a line: enough of their key to tell the lines of a page apart. */
const keyOf = (text: string): string => wordingKey(text).slice(0, 16)

/** What the record of a suggestion says of the rule it is of. */
export const recordOf = ({ block, moves }: Pick<NewForm, 'block' | 'moves'>): Recorded => ({
  rule: keyOf(block.key),
  ...(moves.length > 0 ? { moves: moves.map(({ from, to }) => `${keyOf(from)}:${keyOf(to)}`) } : {}),
})

/** What the lines of a page became, by the suggestions that somebody accepted. */
export async function movedToNewForm(tx: OrgTx, documentId: string): Promise<{ moves: MovedLine[]; keyOf: (text: string) => string }> {
  const rows = await wholeProject(
    tx,
    () => tx.named('specs.new_form.moves')<{ moves: string[] }>`
      select source_ref->'newForm'->'moves' as moves from spec_suggestions
      where org_id = ${tx.orgId} and document_id = ${documentId} and status in ('pending', 'accepted') and source = 'agent' and source_ref->'newForm' ? 'moves' order by created_at, id`,
  )
  const moves = rows.flatMap((r) => r.moves).map((move): MovedLine => {
    const [from = '', to = ''] = move.split(':')
    return { from, to }
  })
  return { moves, keyOf }
}

export interface RulesToForm {
  /** The rules for the next job, at most `NEW_FORM_RULES` of them, in the order of the page. */
  blocks: LineBlock[]
  /** Rules after these, for another one. */
  more: number
  /** Rules whose new form waits for a decision. */
  waiting: number
  /** Rules that hold more than words, so that nobody brings them to the new form but a person. */
  left: number
}

/** The rules of a page to bring to the new form: not those that wait, and those that somebody rejected last. */
export async function rulesToForm(tx: OrgTx, documentId: string, markdown: string): Promise<RulesToForm> {
  const { blocks, left } = lineRulesOf(markdown)
  const suggested = await tx.named('specs.new_form.suggested')<{ rule: string; waits: boolean }>`
    select source_ref->'newForm'->>'rule' as rule, bool_or(status = 'pending') as waits from spec_suggestions
    where org_id = ${tx.orgId} and document_id = ${documentId} and status in ('pending', 'rejected') and source = 'agent' and source_ref ? 'newForm' group by 1`
  const waits = new Map(suggested.map((s) => [s.rule, s.waits]))
  const free = blocks.filter((b) => waits.get(keyOf(b.key)) !== true)
  const counts = (list: readonly LineBlock[]) => list.reduce((n, b) => n + b.rules.length, 0)
  const now = new Set<LineBlock>()
  let room = NEW_FORM_RULES
  for (const block of [...free.filter((b) => !waits.has(keyOf(b.key))), ...free.filter((b) => waits.has(keyOf(b.key)))]) {
    // one item with more rules than a job takes is still one
    if (now.size > 0 && block.rules.length > room) break
    now.add(block)
    room -= block.rules.length
  }
  return { blocks: free.filter((b) => now.has(b)), more: counts(free) - counts([...now]), waiting: counts(blocks) - counts(free), left }
}

/**
 * Writes the new form of one rule beside the text, or answers false when the rule is not there any more as the agent saw it, or something
 * else waits on it. `refs`: the number of each of its requirements.
 */
export function newFormWriter(live: Parameters<CollabDocAdapter['read']>[0], adapter: CollabDocAdapter, kind: SpecDocumentKind, form: NewForm, refs: readonly string[], language: SpecLanguage): SuggestionWriter {
  const { markdown, of } = textBlocks(live, adapter, kind)
  // the place of the line, and the level of its group, are those of now
  const block = lineRulesOf(markdown).blocks.find((b) => b.key === form.block.key && b.isHeading === form.block.isHeading)
  const at = block ? of(block.line) : null
  const lines = (block?.takes ?? []).map((line) => of(line))
  return (tr, id) => {
    if (!block || !at) return false
    // the first line of each rule begins a text; the lines that go on with it begin none
    const places = [...new Set(lines.flatMap((l) => (l ? [l.pos] : [])))]
    if (places.length !== textsOf(block) || [at, ...lines].some((l) => l !== null && (l.leaving || l.waiting !== null))) return false
    if ([at.pos, ...places].some((pos) => hasSuggestion(tr.doc, pos))) return false
    const text = newFormMarkdown(block, form.requirements, refs, language)
    const blocks = (parseSpecMarkdown(text, kind).doc.content ?? []).map((json) => tr.doc.type.schema.nodeFromJSON(json))
    return proposeNewForm(tr, { id, at: at.pos, isHeading: block.isHeading, lines: places, blocks })
  }
}

/** How many texts of the document the lines of a block are: one for each rule and each line below it. */
const textsOf = (block: LineBlock): number => block.rules.reduce((n, r) => n + 1 + r.below.length, 0) - (block.isHeading ? 1 : 0)
