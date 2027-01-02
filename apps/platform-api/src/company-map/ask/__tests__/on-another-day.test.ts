/** What a model hears of a number that says how things are today, and when the question is about today after all (#2481). */
import { describe, expect, test } from 'bun:test'
import { CAME_THEN, FROM_THERE_ON, NO_DAY_SAYS, OF_TODAY, ON_ANOTHER_DAY } from '@nexgile/agent-spec/asked'
import { canBeCounted, goesByToday, isAboutToday, wasThereBefore } from '../on-another-day.ts'

const claims = `- open_claims (Open claims): claims without an end. ${OF_TODAY} ${ON_ANOTHER_DAY} SELECT count(DISTINCT claim_no) FROM claim_letter WHERE written_at < '2026-01-01' AND (closed_at IS NULL OR closed_at >= '2026-01-01'). Any other day in the same way, with the day after it.`
const pipeline = `- pipeline (Pipeline): what is open. ${OF_TODAY} ${NO_DAY_SAYS} "Stage" is as it is, so how many there were on a day that is over is not known here. What is of a month is counted as with any other number.`

describe('a time from some day on', () => {
  const note = `"Pipeline" goes by "Stage" as it is today. The time here goes by "Closes on"${FROM_THERE_ON}.`
  test('is how it stood then, unless the question says since, after or from', () => {
    for (const question of [
      'How much were our open opportunities worth at the end of September 2026?', 'How many were open on 1 October 2026?', 'Wie hoch war die Pipeline Ende September 2026?', 'Combien d’opportunités étaient ouvertes fin septembre 2026 ?', '2026年9月末の商談はいくつでしたか？',
    ]) expect([question, isAboutToday(note, question)]).toEqual([question, false])
    for (const question of [
      'How much are the open opportunities worth that close after September 2026?', 'Open opportunities since October 2026', 'Open opportunities from the middle of October 2026', 'Offene Chancen seit Oktober 2026', 'Offene Chancen ab Ende Oktober 2026', 'Opportunités ouvertes depuis octobre 2026',
      'Oportunidades abiertas desde octubre de 2026', 'Opportunità aperte da ottobre 2026', 'Oportunidades abertas desde outubro de 2026', '2026年10月以降の商談', '2026년 10월 이후 영업 기회', '2026年10月以来的商机', 'How much is our pipeline worth?',
    ]) expect([question, isAboutToday(note, question)]).toEqual([question, true])
  })
  test('the model hears that nobody knows how it stood', () => {
    expect(goesByToday(note, "SELECT pipeline FROM deal WHERE closes_on > '2026-09-30'", [pipeline])).toContain('nobody knows it: end with cannot_answer, missing.')
  })
})

describe('the end of each month', () => {
  test('is counted with what the number counts, and not with count(*): the letters about a claim are no claims', () => {
    expect(canBeCounted(claims, 'How did our open claims develop since January 2026, month by month?')).toContain("write one column for each of these days, and no GROUP BY: count(DISTINCT claim_no) FILTER (WHERE began < '2026-02-01' AND (ended IS NULL OR ended >= '2026-02-01')) AS january")
    expect(goesByToday('"Claim" goes by "Closed at" as it is today. The time here goes by "Written at".', "SELECT date_trunc('month', written_at) AS m, count(*) AS n FROM claim WHERE closed_at IS NULL GROUP BY 1", [])).toContain('no GROUP BY: the same count or sum with FILTER (WHERE began')
    // a state has no days, and a question without a time is about today
    expect([canBeCounted(pipeline, 'How high was the pipeline a year ago?'), canBeCounted(claims, 'How many open claims do we have?')]).toEqual([null, null])
  })
  test('what came on one day is told with how all of that day are counted', () => {
    expect(wasThereBefore(`Only what has a "Written at" from 2026-11-30 to 2026-11-30 counts here. ${CAME_THEN}`)).toContain('take all that had begun by then, whenever that was: began < the day after it AND (ended IS NULL OR ended >= the day after it)')
  })
})
