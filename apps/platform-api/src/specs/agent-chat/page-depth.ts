/**
 * DPH-4: what an agent is told of the requirements that it just handed in, while `specs.full_depth` is on: which of them say too little, and
 * which cases of the project nothing answers. An agent that writes a page, or eight pages, in one go forgets cases that it finds when it is asked for
 * them, so it says of each requirement what answers each case (`said-cases.ts`). It is no refusal: what was handed in stays, and each requirement is
 * named once, so a short one can stay short: one whose cases are answered, asked or, a few of them, not needed is not named, whatever its length.
 */
import type { OrgTx } from '@nexgile/db'
import { SPECS_MCP_LIMITS } from '@nexgile/platform-client/mcp-tools'
import { casedRequirementsOf, hasCases, type CasedRequirement } from '@nexgile/spec-model/cased-requirements'
import { DEFAULT_SPEC_LANGUAGE, vagueWords, type SpecLanguage, type VagueKind } from '@nexgile/spec-model/ears-languages'
import { sameTitle } from '@nexgile/spec-model/written-pieces'
import { casesFor } from '../requirement-cases/list.ts'
import { fitText } from '../fit-text.ts'
import { unansweredCases, type AskedCase, type SaidCases } from './said-cases.ts'

/** "Eight to fifteen criteria are usual" (the writing rules of requirements, "In full depth"). */
export const FEW_CRITERIA = 8
/** Cases of one short requirement that may be left out with a reason before the agent is asked to look at them again. */
export const FEW_REASONS = 3
/** So many short requirements of one page are mostly the limits, rights or errors of one action, cut into pieces. */
const MANY_SHORT = 3
/** Requirements and rules that one answer names. */
const NAMED = 12
/** The heading of a requirement in a feature's page, in a text that has none of the page's sections above it. */
const REQUIREMENT_HEADING = /^ {0,3}###[ \t]/m
const SECTION_HEADING = /^ {0,3}##?[ \t]/m
const ITEM_OF_A_LIST = /^[^\S\r\n]*\d{1,6}[.)][ \t]/m
/** The part of the longest text of a call that a page may have to be handed in again whole, with what is missing. */
const ROOM_TO_GROW = 0.6
/** Vague words of these kinds are named: the agent takes them over from a brief. The other kinds ("an order with several invoices") are mostly right. */
const UNTESTABLE: ReadonlySet<VagueKind> = new Set(['speed', 'usability', 'quality'])

export interface ShallowText {
  /** Requirements with fewer criteria than {@link FEW_CRITERIA}, of whose cases the agent said nothing. */
  few: Array<{ title: string; criteria: number }>
  /** Requirements with the cases that nothing answers, by name, as the agent's own list shows. */
  open: Array<{ title: string; cases: string[] }>
  /** Requirements with fewer criteria than {@link FEW_CRITERIA} and more reasons than {@link FEW_REASONS}, with the cases left out for a reason. */
  excused: Array<{ title: string; criteria: number; cases: string[] }>
  /** Requirements that change something, with the cases of a second press and of two people that the agent left out for a reason. */
  doubted: Array<{ title: string; cases: string[] }>
  /** Requirements with the cases for which the agent named a criterion that says nothing of what the case asks. */
  beside: Array<{ title: string; cases: Array<{ name: string; named: string; question?: string }> }>
  /** Requirements with the cases that a question is said to ask, where none stands. */
  unasked: Array<{ title: string; cases: string[] }>
  /** Requirements with enough criteria, of whose cases the agent said nothing. */
  unsaid: string[]
  /** Rules of one line beside requirements that have criteria: each says one case of one of them. */
  lines: string[]
  /** Requirements with words that no test can check ("as the person is used to it"), each word once. */
  vague: Array<{ title: string; words: string[] }>
}

/** What the agent was asked to say of the cases. Left out where nobody asked it. */
export interface SaidOfCases {
  said: SaidCases | undefined
  cases: readonly AskedCase[]
  /** The places of the page's questions; left out where the agent asks them in another way. */
  asked?: readonly string[]
}

/** What `markdown` says too little of. `before`: the page as it was, whose requirements were named already. `language`: of the project's documents. `named`: more
 * titles that were named already. */
export function shallowOf(markdown: string, kind: string, before: string | null = null, about: SaidOfCases | null = null, language: SpecLanguage = DEFAULT_SPEC_LANGUAGE, named: readonly string[] = []): ShallowText {
  const known = [...named, ...(before === null ? [] : casedRequirementsOf(before, kind).map((r) => r.title))]
  const all = casedRequirementsOf(markdown, kind)
  const fresh = all.filter((r) => !known.some((title) => sameTitle(title, r.title)))
  const isLine = (r: { criteria: readonly unknown[]; story: string }) => r.criteria.length === 0 && r.story === ''
  // a page whose rules are all of one line has the older form, which only a person changes
  const hasForm = all.some((r) => !isLine(r))
  const of = (r: CasedRequirement) => (about ? unansweredCases(r, about.said, about.cases, { requirements: all, asked: about.asked }) : null)
  const whole = fresh.filter((r) => !isLine(r)).map((r) => ({ title: r.title, criteria: r.criteria.length, cases: of(r) }))
  return {
    few: whole.filter((r) => r.cases === null && r.criteria < FEW_CRITERIA).map(({ title, criteria }) => ({ title, criteria })),
    open: whole.flatMap(({ title, cases }) => (cases && cases.unsaid.length > 0 ? [{ title, cases: cases.unsaid }] : [])),
    excused: whole.flatMap(({ title, criteria, cases }) => (cases && criteria < FEW_CRITERIA && cases.excused.length > FEW_REASONS ? [{ title, criteria, cases: cases.excused }] : [])),
    doubted: whole.flatMap(({ title, cases }) => (cases && cases.doubted.length > 0 ? [{ title, cases: cases.doubted }] : [])),
    beside: whole.flatMap(({ title, cases }) => (cases && cases.beside.length > 0 ? [{ title, cases: cases.beside }] : [])),
    unasked: whole.flatMap(({ title, cases }) => (cases && cases.unasked.length > 0 ? [{ title, cases: cases.unasked }] : [])),
    unsaid: about ? whole.filter((r) => r.cases === null && r.criteria >= FEW_CRITERIA).map((r) => r.title) : [],
    vague: fresh.flatMap(({ title, criteria }) => {
      const words = [...new Set(criteria.flatMap((c) => vagueWords(c.text, language).flatMap((v) => (UNTESTABLE.has(v.kind) ? [v.word] : []))))]
      return words.length > 0 ? [{ title, words }] : []
    }),
    lines: hasForm ? fresh.filter(isLine).map((r) => r.title) : [],
  }
}

const named = (all: readonly string[]) => all.slice(0, NAMED).join(', ') + (all.length > NAMED ? ` and ${all.length - NAMED} more` : '')
const counted = (n: number) => `${n} ${n === 1 ? 'criterion' : 'criteria'}`
const quoted = (words: string) => `"${words.length > 90 ? `${fitText(words, 89)}…` : words}"`

/**
 * The note in words; empty when nothing is shallow or the project asks for no case. `where`: how the agent adds what is missing: on the card of a new
 * page, piece by piece or (`whole`) with all of its text, or in the place of the suggestion that it just made.
 */
export function shallowNote({ few, open, excused, doubted, beside, unasked, unsaid, lines, vague }: ShallowText, cases: readonly string[], where: 'pieces' | 'whole' | 'page'): string {
  const isThin = [few, open, excused, doubted, beside, unasked, unsaid].some((found) => found.length > 0)
  if (cases.length === 0 || (!isThin && lines.length === 0 && vague.length === 0)) return ''
  const isAsked = few.length > 0 || unsaid.length > 0
  const mayBeOne = where === 'pieces' && few.length + excused.length >= MANY_SHORT
  return [
    ' This page is not in full depth yet.',
    ...(few.length > 0 ? [`${named(few.map((r) => `${quoted(r.title)} has ${counted(r.criteria)}`))}; ${FEW_CRITERIA} to 15 are usual.`] : []),
    ...(open.length > 0 ? [`Nothing answers these cases: ${named(open.map((r) => `of ${quoted(r.title)} ${r.cases.map(quoted).join(' and ')}`))}.`] : []),
    ...(excused.length > 0
      ? [
          `You left out as not needed: ${named(excused.map((r) => `of ${quoted(r.title)}, which has ${counted(r.criteria)}, ${r.cases.map(quoted).join(', ')}`))}. Look at each of them once more: does it happen to somebody who uses this, or to the product itself, now and then? Then it applies, also when no source speaks of it. ${FEW_CRITERIA} to 15 criteria are usual.`,
        ]
      : []),
    ...(doubted.length > 0
      ? [
          `You left out as not needed: ${named(doubted.map((r) => `of ${quoted(r.title)} ${r.cases.map(quoted).join(' and ')}`))}. Something is changed there, so it happens, also where one person alone may do it: a request is sent twice, somebody has two windows open, a colleague does it beside them. Say in a criterion what the product does then.`,
        ]
      : []),
    ...(beside.length > 0
      ? [
          `The criteria that you named do not say what these cases ask: ${named(beside.map((r) => `of ${quoted(r.title)} ${r.cases.map((c) => `${quoted(c.name)} (${c.named})`).join(' and ')}`))}.`,
          ...[...new Map(beside.flatMap((r) => r.cases).flatMap((c) => (c.question ? [[c.name, c.question] as const] : [])))].map(([name, question]) => `${quoted(name)} asks: ${question}`),
          'Where one answer holds for the whole page, write it once, in the requirement where it is seen first and never as a requirement of its own, and name that criterion by its id in the other requirements.',
        ]
      : []),
    ...(unasked.length > 0 ? [`You say that a question asks these cases, and none stands there: ${named(unasked.map((r) => `of ${quoted(r.title)} ${r.cases.map(quoted).join(' and ')}`))}. Give each question in flags.`] : []),
    ...(unsaid.length > 0 ? [`You did not say in cases what answers the cases of ${named(unsaid.map(quoted))}.`] : []),
    ...(isThin
      ? [
          `Take each of them now, before another page, through ${isAsked ? `all ${cases.length} cases of the project: ${cases.map(quoted).join(', ')}` : 'those cases'}. What you read answers a case: write it as a criterion. Nothing answers it, and somebody has to decide it: ask it at the requirement. It does not apply: say in cases why it cannot happen. Never add a criterion that says nothing new.`,
        ]
      : []),
    ...(lines.length > 0 ? [`${lines.length === 1 ? 'This rule stands' : 'These rules stand'} as a line of its own: ${named(lines.map(quoted))}. Write each as a criterion of the requirement that it limits.`] : []),
    ...(vague.length > 0
      ? [`No test can check these words: ${named(vague.map((r) => `of ${quoted(r.title)} ${r.words.map(quoted).join(' and ')}`))}. Write in their place the number, the setting or the message that decides it, or ask for it.`]
      : []),
    ...(mayBeOne ? ['Are some of them limits, rights or errors of the same action? Then they are one requirement: hand in the whole page once more with goesOn: false, with one for them. If not:'] : []),
    where === 'page'
      ? `Then suggest this text once more${isThin ? ', with what is missing and with cases,' : ''} and name this suggestion in insteadOf.`
      : where === 'whole' || (!isThin && vague.length === 0)
        ? 'Then hand in the page once more with goesOn: false and all of its text, without those lines.'
        : `${mayBeOne ? 'hand' : 'Then hand'} in each requirement that changes once more, whole, with goesOn: true and the same type and title: it takes the place of the one that is there.`,
    ...(few.length > 0 ? ['When the person asked for a short page, leave it as it is and name the cases that you left out.'] : []),
  ].join(' ')
}

/** {@link shallowNote} for the page on a card, `before` as it was, with what the agent said of its cases. */
export async function depthOfCard(tx: OrgTx, projectId: string, page: { markdown: string; kind: string; cases?: SaidCases | undefined; asked: readonly string[] }, before: string | null): Promise<string> {
  if (!hasCases(page.kind)) return ''
  const { cases, language } = await casesFor(tx, projectId)
  const found = shallowOf(page.markdown, page.kind, before, { said: page.cases, cases, asked: page.asked }, language)
  // the lines go away only with the whole page, which has to fit into one call
  const lines = page.markdown.length <= SPECS_MCP_LIMITS.proposalMarkdownChars * ROOM_TO_GROW ? found.lines : []
  return shallowNote({ ...found, lines }, namesOf(cases), lines.length > 0 ? 'whole' : 'pieces')
}

const namesOf = (cases: readonly AskedCase[]) => cases.map((c) => c.name)

/**
 * The requirements that a suggestion brings into a page, as a page of their own; null when it brings none. One that takes the place of a text with
 * criteria (`replaced`) has the length that the change asks for. In front of the first one may stand further criteria of the one before.
 */
export function suggestedPage(text: string, kind: string, replaced: string | null): string | null {
  if (!hasCases(kind) || (replaced !== null && ITEM_OF_A_LIST.test(replaced))) return null
  // requirements that go into a feature's page come without the heading of the section that they go under
  const at = kind === 'feature' ? text.search(REQUIREMENT_HEADING) : -1
  const page = at === -1 || SECTION_HEADING.test(text.slice(0, at)) ? text : `## Requirements\n\n${text.slice(at)}`
  // a heading alone, in the place of a heading, is a new name
  return replaced === null || casedRequirementsOf(page, kind).some((r) => r.criteria.length > 0) ? page : null
}

/**
 * {@link shallowNote} for requirements that were suggested in a page that exists. Its rules of one line are not named, since such a page keeps its form.
 * `insteadOf`: the suggestions in whose place this one stands: what one of them brought was named then, and each requirement is named once.
 */
export async function depthOfSuggested(
  tx: OrgTx,
  projectId: string,
  { text, kind, replaced, said, insteadOf = [] }: { text: string; kind: string; replaced: string | null; said: SaidCases | undefined; insteadOf?: readonly string[] | undefined },
): Promise<string> {
  const page = suggestedPage(text, kind, replaced)
  if (page === null) return ''
  const { cases, language } = await casesFor(tx, projectId)
  const before = insteadOf.length === 0 ? [] : await tx.named('specs.agent_chat.suggested_before')<{ text: string }>`select after_text as text from spec_suggestions where org_id = ${tx.orgId} and project_id = ${projectId} and id = any(${`{${insteadOf.join(',')}}`}::uuid[])`
  const named = before.flatMap((s) => s.text.split('\n'))
  return shallowNote({ ...shallowOf(page, kind, null, { said, cases }, language, named), lines: [] }, namesOf(cases), 'page')
}
