/**
 * DPH-5: a page of the shop on which an agent left open questions, each with answers that write a new criterion and with the person who might know.
 * The agent is played by the test (`flags.ts`), so that no model and no container is needed. Its tool knows neither the new line of a criterion nor
 * the person, which only the check of depth gives: both are written into the rows.
 */
import { literal, systemSql } from './chat-turns.ts'
import { flaggedPage, PAGE, type Flag, type FlagsShop } from './flags.ts'
import { userIdOf } from './specs-fixtures.ts'

export const PARTNER = { question: 'What happens when the message to a partner fails?', says: 'Handbook, meeting and code do not say.' }
export const TRY_AGAIN = 'IF the message to a partner fails, THEN THE shop SHALL try it again for a day.'
export const REASON = { question: 'For how long is the reason kept?', says: 'Nobody says it.' }
export const TWO_YEARS = 'WHEN two years are over, THE shop SHALL forget the reason.'

/** At a criterion, by its number and its words. */
export const openQuestion = (at: string, quote: string, { question, says }: { question: string; says: string }, answers: ReadonlyArray<readonly [title: string, text: string]>): Flag => ({
  at,
  quote,
  kind: 'missing',
  says,
  question,
  answers: answers.map(([title, text]) => ({ title, change: 'insert', text: `- ${text}` })),
})
export const PARTNER_FAILS = openQuestion('REQ-CAN-003', 'WHEN an order is cancelled, THE shop SHALL tell each partner who asked for it.', PARTNER, [['Try it again for a day', TRY_AGAIN], ['Leave it', 'IF the message to a partner fails, THEN THE shop SHALL record it and go on.']])
export const HOW_LONG = openQuestion('REQ-CAN-004', 'THE shop SHALL keep the reason of the customer.', REASON, [['Two years', TWO_YEARS], ['As long as the order', 'WHEN an order is deleted, THE shop SHALL delete its reason.']])

/** The page with these questions, made by `email`; `who`: the person who might know all of them. */
export async function questionsPage(shop: FlagsShop, email: string, { title = 'Cancel an order', markdown = PAGE, questions = [PARTNER_FAILS, HOW_LONG], who = null }: { title?: string; markdown?: string; questions?: readonly Flag[]; who?: string | null } = {}): Promise<{ documentId: string; name: string }> {
  const made = await flaggedPage(shop, email, title, markdown, questions)
  const document = literal(made.documentId)
  await systemSql([
    `update spec_review_questions q set answers = (select jsonb_agg(a || jsonb_build_object('text', E'\\n' || (a ->> 'text')) order by n) from jsonb_array_elements(q.answers) with ordinality as x(a, n)) where document_id = ${document}`,
    ...(who ? [`update spec_comment_threads set flag = flag || jsonb_build_object('who', ${literal(userIdOf(shop.team, who))}) where document_id = ${document}`] : []),
  ])
  return made
}
