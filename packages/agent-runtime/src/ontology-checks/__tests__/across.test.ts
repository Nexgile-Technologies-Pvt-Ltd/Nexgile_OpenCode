/**
 * The last step of a question over several sources (`@nexgile/data-across/join`), against an answer that is worked out row by row without any SQL (`own-tables/answer.ts`), with the questions that
 * every database is asked (`asked-world.ts`).
 */
import { describe, expect, test } from 'bun:test'
import { checkQuestion, type CheckedQuestion } from '@nexgile/agent-spec/asked'
import { putTogether } from '@nexgile/data-across/join'
import { figureRows, FIGURES_TODAY } from '../../testing/figures.ts'
import { partsFor } from './across-world.ts'
import { ASKABLE, checked, madeUp, MIA, OF_A_PERSON, QUERIES, wrongIn } from './asked-world.ts'

const rows = figureRows(300)
/** The same questions of the same person go together, as an answer and its counts do. What comes back is looked up. */
async function mistakesOf(queries: readonly string[], roles: string[]): Promise<unknown[]> {
  const answers = new Map<string, Array<Array<string | null>>>()
  const bare = (question: CheckedQuestion): string => JSON.stringify(question)
  const groups = Array.from({ length: Math.ceil(queries.length / 12) }, (_, at) => queries.slice(at * 12, at * 12 + 12).map((query) => checked(query)))
  await Promise.all(groups.map(async (group) => {
    // the databases say that there is more with one more line
    const answer = await putTogether({ parts: partsFor(rows, group, roles), asks: group.map((one) => ({ ...one, limit: one.limit + 1 })), asker: MIA })
    if (!answer.ok) throw new Error(`${answer.why}: ${answer.message}`)
    group.forEach((one, at) => answers.set(bare(one), answer.answers[at]!.rows))
  }))
  const wrong = wrongIn(rows, async (question) => answers.get(bare(question))!)
  return (await Promise.all(queries.map((query) => wrong(query, roles)))).filter(Boolean)
}

describe('what it answers', () => {
  test('is what somebody counts by hand, for everything that a question can say', async () => {
    expect(await mistakesOf(QUERIES, ['finance-lead'])).toEqual([])
  }, 60_000)
  test('and for 200 questions that are put together by chance', async () => {
    const queries = madeUp(260, 20_457).filter((query) => checkQuestion(query, ASKABLE, { today: FIGURES_TODAY, limit: 1000 }).ok)
    expect(queries.length).toBeGreaterThanOrEqual(200)
    expect((await mistakesOf(queries, ['finance-lead'])).slice(0, 5)).toEqual([])
  }, 60_000)
  test('a person sees the rows of their roles in each part, also behind a link and in a sum', async () => {
    const all = await Promise.all([['sales-de'], ['sales-at'], ['sales-person'], ['sales-at', 'sales-person']].map((roles) => mistakesOf(OF_A_PERSON, roles)))
    expect(all.flat()).toEqual([])
  }, 60_000)
})
