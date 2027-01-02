/** What is said of the days of a table that no map describes (#2481). */
import { expect, test } from 'bun:test'
import { saysOfItsDays } from '../index.ts'

const columns = (text: string) => text.split(', ').map((one) => { const at = one.indexOf(' '); return { name: one.slice(0, at), type: one.slice(at + 1) } })

test.each([
  ['date, integer', 'day date, site text, containers integer'],
  ['DATE, NUMBER(38,0)', 'day DATE, site VARCHAR(20), containers NUMBER(38;0)'],
  ['DATE, INT64', 'day DATE, site STRING, containers INT64'],
])('a stock of each day (%s)', (_, text) => {
  expect(saysOfItsDays({ name: 'container_levels', primaryKey: ['day', 'site'], columns: columns(text) })).toBe(
    'Each row says how it stood on one day, so containers is never added up over several days: how it stands is the sum over the rows of the last day of the time that is meant, and for each month over those of the last day that stands there in that month.')
})
test.each([
  ['boolean', 'is_current is true'],
  ['bit', 'is_current is true'],
  ['char(1)', 'valid_from is not after today and valid_to is empty or not before today'],
])('versions of a carrier, with a %s for the newest one', (type, today) => {
  const own = columns(`carrier_key bigint, carrier_no varchar(12), region text, valid_from date, valid_to date, is_current ${type}`)
  const said = saysOfItsDays({ name: type === 'char(1)' ? 'carriers_history' : 'carriers', primaryKey: ['carrier_key'], columns: own })
  expect(said).toBe(`Each row says what held from valid_from until valid_to, so one carrier_no can have several rows. Today holds the row of which ${today}, and a question that names no time is about today. Beside a row of another table belongs the one that held on the day of that row.`)
})
test('says nothing of other tables, and nothing of what whoever asks does not see', () => {
  const sales = columns('day date, site text, revenue numeric(12,2)'.replace('(12,2)', ''))
  expect(saysOfItsDays({ name: 'sales_by_day', primaryKey: ['day', 'site'], columns: sales })).toBeNull()
  expect(saysOfItsDays({ name: 'orders', primaryKey: ['order_no'], columns: columns('order_no text, ordered_on date, amount numeric') })).toBeNull()
  const levels = columns('day date, site text, containers integer')
  expect(saysOfItsDays({ name: 'container_levels', primaryKey: ['day', 'site'], columns: levels.map((one) => ({ ...one, isHidden: one.name === 'containers' })) })).toBeNull()
  expect(saysOfItsDays({ name: 'container_levels', primaryKey: ['day', 'site'], columns: levels.map((one) => ({ ...one, isHidden: one.name === 'site' })) })).toBeNull()
  expect(saysOfItsDays({ name: 'container_levels', primaryKey: null, columns: levels })).toBeNull()
})
