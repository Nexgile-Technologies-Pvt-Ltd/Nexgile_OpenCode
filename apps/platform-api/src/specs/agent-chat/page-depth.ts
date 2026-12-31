/**
 * DPH-4: what an agent is told of the requirements that it just handed in, while `specs.full_depth` is on: which of them say too little, and
 * which cases of the project it has to take them through. An agent that writes a page, or eight pages, in one go forgets cases that it finds when it
 * is asked for them. It is no refusal: what was handed in stays, and each requirement is named once, so a short one can stay short.
 */
import type { OrgTx } from '@nexgile/db'
import { SPECS_MCP_LIMITS } from '@nexgile/platform-client/mcp-tools'
import { casedRequirementsOf } from '@nexgile/spec-model/cased-requirements'
import { sameTitle } from '@nexgile/spec-model/written-pieces'
import { casesFor } from '../requirement-cases/list.ts'
import { fitText } from '../fit-text.ts'

/** "Eight to fifteen criteria are usual" (the writing rules of requirements, "In full depth"). */
export const FEW_CRITERIA = 8
/** Requirements and rules that one answer names. */
const NAMED = 12
/** The part of the longest text of a call that a page may have to be handed in again whole, with what is missing. */
const ROOM_TO_GROW = 0.6

export interface ShallowText {
  /** Requirements with criteria, and fewer than {@link FEW_CRITERIA}. */
  few: Array<{ title: string; criteria: number }>
  /** Rules of one line beside requirements that have criteria: each says one case of one of them. */
  lines: string[]
}

/** What `markdown` says too little of. `before`: the page as it was, whose requirements were named already. */
export function shallowOf(markdown: string, kind: string, before: string | null = null): ShallowText {
  const known = before === null ? [] : casedRequirementsOf(before, kind)
  const all = casedRequirementsOf(markdown, kind)
  const fresh = all.filter((r) => !known.some((k) => sameTitle(k.title, r.title)))
  const isLine = (r: { criteria: readonly unknown[]; story: string }) => r.criteria.length === 0 && r.story === ''
  // a page whose rules are all of one line has the older form, which only a person changes
  const hasForm = all.some((r) => !isLine(r))
  return {
    few: fresh.filter((r) => !isLine(r) && r.criteria.length < FEW_CRITERIA).map((r) => ({ title: r.title, criteria: r.criteria.length })),
    lines: hasForm ? fresh.filter(isLine).map((r) => r.title) : [],
  }
}

const named = (all: readonly string[]) => all.slice(0, NAMED).join(', ') + (all.length > NAMED ? ` and ${all.length - NAMED} more` : '')
const quoted = (words: string) => `"${words.length > 90 ? `${fitText(words, 89)}…` : words}"`

/**
 * The note in words; empty when nothing is shallow or the project asks for no case. `where`: how the agent adds what is missing: on the card of a new
 * page, piece by piece or (`whole`) with all of its text, or as suggestions in a page that exists.
 */
export function shallowNote({ few, lines }: ShallowText, cases: readonly string[], where: 'pieces' | 'whole' | 'page'): string {
  if (cases.length === 0 || (few.length === 0 && lines.length === 0)) return ''
  return [
    ' This page is not in full depth yet.',
    ...(few.length > 0
      ? [
          `${named(few.map((r) => `${quoted(r.title)} has ${r.criteria} ${r.criteria === 1 ? 'criterion' : 'criteria'}`))}; ${FEW_CRITERIA} to 15 are usual. Take each of them now, before another page, through all ${cases.length} cases of the project: ${cases.map(quoted).join(', ')}. What you read answers a case: write it as a criterion. Nothing answers it, and somebody has to decide it: ask it at the requirement. It does not apply: it stays out. Never add a criterion that says nothing new.`,
        ]
      : []),
    ...(lines.length > 0 ? [`${lines.length === 1 ? 'This rule stands' : 'These rules stand'} as a line of its own: ${named(lines.map(quoted))}. Write each as a criterion of the requirement that it limits.`] : []),
    where === 'page'
      ? 'Suggest what is missing after the last criterion of its requirement, or suggest the requirement again and name this suggestion in insteadOf.'
      : where === 'whole' || few.length === 0
        ? 'Then hand in the page once more with goesOn: false and all of its text, without those lines.'
        : 'Then hand in each such requirement once more, whole, with goesOn: true and the same type and title: it takes the place of the one that is there.',
    ...(few.length > 0 ? ['When the person asked for a short page, leave it as it is and name the cases that you left out.'] : []),
  ].join(' ')
}

/** {@link shallowNote} for the page on a card, `before` as it was. */
export async function depthOfCard(tx: OrgTx, projectId: string, page: { markdown: string; kind: string }, before: string | null): Promise<string> {
  const found = shallowOf(page.markdown, page.kind, before)
  // the lines go away only with the whole page, which has to fit into one call
  const lines = page.markdown.length <= SPECS_MCP_LIMITS.proposalMarkdownChars * ROOM_TO_GROW ? found.lines : []
  return noteFor(tx, projectId, { ...found, lines }, lines.length > 0 ? 'whole' : 'pieces')
}

/** {@link shallowNote} for requirements that were suggested in a page that exists: only those that have criteria, since such a page keeps its form. */
export const depthOfSuggested = (tx: OrgTx, projectId: string, text: string, kind: string): Promise<string> => noteFor(tx, projectId, { ...shallowOf(text, kind), lines: [] }, 'page')

async function noteFor(tx: OrgTx, projectId: string, text: ShallowText, where: 'pieces' | 'whole' | 'page'): Promise<string> {
  if (text.few.length === 0 && text.lines.length === 0) return ''
  const { cases } = await casesFor(tx, projectId)
  return shallowNote(text, cases.map((c) => c.name), where)
}
