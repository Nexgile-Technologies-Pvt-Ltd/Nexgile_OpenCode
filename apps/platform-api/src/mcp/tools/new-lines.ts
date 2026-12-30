/**
 * #1240: a text with lines of its own (a further criterion, a row of a table), or one for several quoted lines, as
 * `suggest_spec_change` and `suggest_knowledge_change` write it: beside the quoted block or line by line
 * (`suggestNewLines`), and never into the quoted line. What has no place is refused, and says how else.
 */
import type { NewLinesPlace } from '@nexgile/spec-editor'
import type { SuggestedSources } from '../../specs/requirement-sources.ts'
import { suggestNewLines, type BlockSuggestionSkip, type SuggestionsEnv } from '../../specs/suggestions.ts'
import { McpToolFailure } from '../errors.ts'
import type { QuoteForm } from './quote-forms.ts'
import { changeActorOf } from './services.ts'

type Refused = Extract<NewLinesPlace, { refused: string }>

/** Why nothing was suggested, for the agent that can correct it. */
function noPlace(out: Refused): string {
  switch (out.refused) {
    case 'under_item':
      return 'a line indented under a list item cannot be added on its own: it would become part of the line of the item. Write it into the item with kind replace, or add an item of its own.'
    case 'number_taken':
      return `the list has an item ${out.number} already, or one waits in another suggestion, and an item keeps its number. Number the new one ${out.next}: it goes after the last item. In a list of tasks the _Depends:_ lines say what is built first, not the numbers, so a task that others wait for can be the last one: name it in their _Depends:_ lines. When the one that waits is yours and this text is to stand in its place, name its id in insteadOf (read_spec_document with suggestions: true has it).`
    case 'number_passed':
      return `the list goes up to ${out.next - 1} already, and a new item stands after the last one: number it ${out.next}. The number of a deleted item is not used again.`
    case 'number_kept':
      return `the quoted item is number ${out.number}, and it stays number ${out.number}: a suggestion changes the words of an item, never its number, since others may refer to it. Give the new words under ${out.number}. For another order, quote the items together and give each number the words it is to have; do not say that you renumbered them.`
    case 'no_number':
      return 'the new criterion would become a second line of the quoted one. Begin it as the other items of the list begin, with its mark and its ID.'
    case 'part_inserted':
      return 'its first line would go on in the quoted line, and the lines below it would become words of that line. Begin the text with an empty line to add it as lines of its own after the quoted passage, or insert the words of the line alone.'
    case 'part_replaced':
      return 'a replacement stays inside the quoted line, so further lines, or a heading, would become words of that line. Replace the line alone, and add the new lines with kind insert in a call of their own.'
    case 'lines_replaced':
      return `the quote has ${out.quoted} lines and the text ${out.given}, so nobody could say which is for which. Give as many lines as you quote, or replace each line in a call of its own; a further line goes in with kind insert, and one that goes with kind delete.`
    case 'row_cells':
      return `the table has ${out.columns} columns, and a row of the text would have another number of cells. Give each new row whole, on a line of its own from | to |, and write a pipe inside a cell as \\|.`
    case 'table_waits':
      return 'a change of this very row waits for a person already. Quote another row to add yours below it, or say in your answer that the row can be changed once that one is decided.'
  }
}

export const NOT_PLACED: Record<BlockSuggestionSkip, string> = {
  changed: 'The document changed while the suggestion was written; read it again and retry.',
  empty: 'The text makes no block to add.',
  range: 'Nothing can be added at the end of this document.',
  not_text: 'Nothing can be added at the end of this document.',
  marks_not_allowed: 'Nothing can be added at the end of this document.',
  unchanged: 'The text is there already, so nothing would change.',
  misfit: 'The text would leave a document that does not fit its kind (for example a heading or a block it does not allow).',
}
const SAID_BESIDE: ReadonlySet<BlockSuggestionSkip> = new Set(['misfit', 'empty', 'changed', 'unchanged'])

/** A change with lines of its own (`suggestNewLines`), or `inline` when it is not one. */
export async function newLinesAt(
  env: SuggestionsEnv,
  ctx: Parameters<typeof changeActorOf>[0],
  orgId: string,
  documentId: string,
  input: { kind: 'insert' | 'replace'; text: string; note: string; answersThread?: string | undefined },
  form: QuoteForm,
  named: { id?: string; sources?: SuggestedSources; check?: Parameters<typeof suggestNewLines>[4]['check'] } = {},
) {
  const out = await suggestNewLines(env, changeActorOf(ctx), orgId, documentId, {
    kind: input.kind,
    quote: form.quote,
    // the pipes around the quoted cells are the table's own
    text: form.cells && form.text !== undefined ? form.text : input.text,
    note: input.note,
    ...(input.answersThread !== undefined ? { answersThreadId: input.answersThread } : {}),
    ...named,
  })
  if (out === 'inline') return out
  if ('refused' in out) throw new McpToolFailure('invalid_input', `text: ${noPlace(out)} Nothing was suggested.`)
  if ('skipped' in out) throw new McpToolFailure('invalid_input', SAID_BESIDE.has(out.skipped) ? NOT_PLACED[out.skipped] : 'New lines cannot be added at this passage. Nothing was suggested.')
  return out
}
