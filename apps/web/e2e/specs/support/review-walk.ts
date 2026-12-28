/**
 * RVW-5: the questions of the seven findings of `findingsPage` (`findings.ts`), as an agent writes them: two or three answers for each, with
 * the change that puts it into the text. `askAll` puts them there without an agent, for the tests of the screen;
 * `questionsReply` is the same as the answer of a scripted model. The shop is made up.
 */
import type { Page } from '@playwright/test'
import type { CommentOffer, ReviewWalkAnswer } from '@nexgile/platform-client'
import { literal, systemSql } from './chat-turns.ts'
import type { FindingsPage } from './findings.ts'
import type { SpecsTeam } from './specs-fixtures.ts'

export interface PlannedAnswer {
  title: string
  pro: string
  con: string
  change: CommentOffer['change']
  text: string
  side?: ReviewWalkAnswer['side']
  /** The other findings that need no answer any more with this one, by their passage. */
  settles?: readonly string[]
}

export interface PlannedQuestion {
  /** The passage of its finding. */
  exact: string
  question: string
  why: string
  answers: readonly PlannedAnswer[]
  /** The answer that the agent would take, from 1. */
  recommended?: number
}

/** In the order in which they are gone through: contradictions, then what is missing, then what is unclear, each as it stands in the text. */
export const QUESTIONS: readonly PlannedQuestion[] = [
  {
    exact: 'add the numbers',
    question: 'How many are in the basket when both have the item?',
    why: 'Saved basket keeps the higher number, this page adds them.',
    recommended: 1,
    answers: [
      { title: 'The higher number', pro: 'One rule on both pages', con: 'Two that were meant become one', change: 'replace', text: 'keep the higher number' },
      { title: 'Both together', pro: 'Nothing is lost', con: 'Twice what somebody wanted', change: 'replace', text: 'add the numbers', side: 'there' },
    ],
  },
  {
    exact: 'keep the basket on this device',
    question: 'Where is the basket of a guest?',
    why: 'Saved basket shows the same one on every device.',
    recommended: 1,
    answers: [
      { title: 'On every device', pro: 'The same as for a saved basket', con: 'Guests have to be known again', change: 'replace', text: 'show the same basket on every device' },
      { title: 'Guests have none', pro: 'Least work', con: 'Guests start with nothing', change: 'replace', text: 'keep no basket', settles: ['WHILE a guest is not signed in', 'merge the basket like a saved one'] },
    ],
  },
  {
    exact: 'THE SYSTEM SHALL show the merged basket',
    question: 'What happens to an item that is no longer sold?',
    why: '1.3 says nothing about it. Mia asked it in the weekly of 12 December.',
    recommended: 1,
    answers: [
      { title: 'It stays, greyed out, and is not counted', pro: 'Nobody loses sight of what they wanted', con: 'The basket can fill with old things', change: 'insert', text: '\n4. WHEN an item is no longer sold THE SYSTEM SHALL show it greyed out and not count it' },
      { title: 'It is taken out, with a note', pro: 'The basket is clean', con: 'People ask where it went', change: 'insert', text: '\n4. WHEN an item is no longer sold THE SYSTEM SHALL take it out and say so' },
      { title: 'It is taken out silently', pro: 'Least work', con: 'Looks like a mistake, 6 people wrote about lost items', change: 'insert', text: '\n4. WHEN an item is no longer sold THE SYSTEM SHALL take it out' },
    ],
  },
  {
    exact: 'merge the basket like a saved one',
    question: 'What does somebody see when both baskets are empty?',
    why: '',
    recommended: 2,
    answers: [
      { title: 'An empty basket', pro: 'Nothing to build', con: 'It leads nowhere', change: 'insert', text: ' and show an empty basket when both are empty' },
      { title: 'What they looked at last', pro: 'They go on where they were', con: 'One more list to load', change: 'insert', text: ' and show the items they looked at last when both are empty' },
    ],
  },
  {
    exact: 'WHILE a guest is not signed in',
    question: 'How long does the basket of a guest stay?',
    why: 'A saved basket stays for 30 days.',
    recommended: 1,
    answers: [
      { title: '30 days, like a saved one', pro: 'One rule for all baskets', con: 'Prices can be old', change: 'insert', text: ', for at most 30 days,' },
      { title: 'Until the browser is closed', pro: 'Nothing is kept', con: 'It is lost by accident', change: 'insert', text: ', until the browser is closed,' },
    ],
  },
  {
    exact: 'say so beside the item',
    question: 'What stands beside an item with a new price?',
    why: '',
    recommended: 1,
    answers: [
      { title: 'The old and the new price', pro: 'Everybody sees what changed', con: 'Two prices in one line', change: 'replace', text: 'show the old and the new price beside the item' },
      { title: 'Only the new one', pro: 'Short', con: 'Nobody sees that it changed', change: 'replace', text: 'show the new price beside the item' },
    ],
  },
  {
    exact: 'fast enough',
    question: 'How long may the check of the prices take?',
    why: 'Payment uses 2 seconds.',
    recommended: 1,
    answers: [
      { title: '2 seconds', pro: 'The same as Payment', con: 'Slow lines miss it', change: 'replace', text: 'within 2 seconds' },
      { title: '5 seconds', pro: 'Slow lines make it', con: 'People press twice', change: 'replace', text: 'within 5 seconds' },
    ],
  },
]

/** The findings of the page in the order of the walk. */
export function inWalkOrder(made: Pick<FindingsPage, 'findings'>): FindingsPage['findings'] {
  return QUESTIONS.map(({ exact }) => made.findings.find((one) => one.anchor.type === 'range' && one.anchor.quote.exact === exact)!)
}

/** Puts the questions there, as the agent's job leaves them. */
export async function askAll(made: Pick<FindingsPage, 'findings'>, questions: readonly PlannedQuestion[] = QUESTIONS): Promise<void> {
  const idOf = (exact: string) => made.findings.find((one) => one.anchor.type === 'range' && one.anchor.quote.exact === exact)!.id
  await systemSql(
    questions.map((q) => {
      const answers = q.answers.map(({ settles = [], side = 'here', ...answer }) => ({ ...answer, side, settles: settles.map(idOf) }))
      return `insert into spec_review_questions (org_id, thread_id, project_id, document_id, model, question, why, answers, recommended, anchor, other_anchor, made_at)
        select org_id, id, project_id, document_id, 'scripted', ${literal(q.question)}, ${literal(q.why)}, ${literal(JSON.stringify(answers))}::jsonb, ${q.recommended === undefined ? 'null' : q.recommended - 1}, anchor - 'type',
          case when other ? 'range' then jsonb_set(other -> 'range', '{quote,exact}', other -> 'quote') end, now() from spec_comment_threads where id = ${literal(idOf(q.exact))}`
    }),
  )
}

/** The same questions as the answer of an agent, for the findings of its prompt in their numbers there. */
export function questionsReply(passages: readonly string[], questions: readonly PlannedQuestion[] = QUESTIONS): string {
  const numberOf = (exact: string) => passages.indexOf(exact) + 1
  const written = questions
    .filter((q) => numberOf(q.exact) > 0)
    .map((q) => ({
      finding: numberOf(q.exact),
      question: q.question,
      why: q.why,
      answers: q.answers.map((a) => ({ title: a.title, for: a.pro, against: a.con, change: { at: a.side ?? 'here', change: a.change, text: a.text }, settles: (a.settles ?? []).map(numberOf).filter((n) => n > 0) })),
      ...(q.recommended === undefined ? {} : { recommended: q.recommended }),
    }))
  return `\`\`\`json\n${JSON.stringify({ questions: written })}\n\`\`\``
}

export const walk = (page: Page) => page.locator('[data-walk]')
export const walkRow = (page: Page) => page.locator('[data-walk-start]')
export const begin = (page: Page) => page.locator('[data-walk-begin]')
export const question = (page: Page) => page.locator('[data-walk-question]')
export const choice = (page: Page, n: number) => page.locator(`[data-walk-choice="${n}"]`)
export const takeButton = (page: Page) => page.locator('[data-walk-take]')
export const ownField = (page: Page) => page.locator('[data-walk-own]')
export const progress = (page: Page) => page.locator('[data-walk-progress]')
