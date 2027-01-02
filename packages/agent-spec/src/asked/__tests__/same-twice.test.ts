/** "How many were there on 31 December, and how many a year before?" came back as 775 and 775: one number under two names (#2556). */
import { expect, test } from 'bun:test'
import { company } from '../../meanings/across/__tests__/company.ts'
import { askableOf, checkQuestion, SAME_NUMBER } from '../index.ts'

const map = company()
const askable = askableOf({ ...map, examples: {} }, Object.keys(map.objects), () => true, ['sales'], { things: Object.keys(map.things), connections: ['crm', 'erp', 'support', 'warehouse'] })
const notes = (query: string): string[] => {
  const checked = checkQuestion(query, askable, { today: '2026-12-31', limit: 500, overLines: 1_000 })
  if (!checked.ok) throw new Error(`${query}: ${checked.problems.map(({ message }) => message).join(' ')}`)
  return checked.question.notes.filter((one) => one.endsWith(SAME_NUMBER))
}

test('one number under two names is said, whatever the names promise', () => {
  expect(notes("SELECT turnover AS in_2026, turnover AS in_2025 FROM customer WHERE during('2026')")).toEqual([`"in 2026" and "in 2025" ${SAME_NUMBER}`])
  expect(notes('SELECT o.channel, count(*) AS n, sum(o.weight) AS weight,  count( * )  AS before FROM order o GROUP BY o.channel')).toEqual([`"n" and "before" ${SAME_NUMBER}`])
  // three times is said once
  expect(notes('SELECT count(*) AS a, count(*) AS b, count(*) AS c FROM order o')).toEqual([`"a" and "b" ${SAME_NUMBER}`])
})
test('two times, two kinds and a name that stands there twice are not the same number', () => {
  for (const query of [
    "SELECT turnover FILTER (WHERE during('2026')) AS in_2026, turnover FILTER (WHERE during('2025')) AS in_2025 FROM customer", "SELECT count(*) FILTER (WHERE o.channel = 'web') AS web, count(*) FILTER (WHERE o.channel = 'shop') AS shop FROM order o",
    'SELECT count(*) AS n, count(DISTINCT o.buyer_no) AS customers FROM order o', 'SELECT o.channel AS a, o.channel AS b, count(*) AS n FROM order o GROUP BY o.channel',
  ]) expect([query, notes(query)]).toEqual([query, []])
})
