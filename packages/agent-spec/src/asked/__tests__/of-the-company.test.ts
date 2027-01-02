/** A chain of hotels: the desk and the club each know the guests, and the company says whose word counts for what. */
import { expect, test } from 'bun:test'
import { link, number, object, thing } from '../../meanings/across/__tests__/company.ts'
import type { MapForNumbers } from '../../meanings/index.ts'
import { type Askable, askableOf, checkQuestion, ledElsewhere, numberOfRows } from '../index.ts'

const text = (title: string, join = false) => ({ type: 'string', title, agents_may: ['show', 'group', ...(join ? ['join'] : [])] })
const world = ({ numbers = {}, leads = { town: 'club' } }: { numbers?: MapForNumbers['numbers']; leads?: Record<string, string> } = {}): Askable => {
  const objects = {
    visitor: object('visitor', 'desk', ['id'], { id: text('Number', true), club_no: text('Club card', true), name: text('Name'), town: text('Town'), floor: text('Floor') }, { title: 'Visitors at the desk' }),
    member: object('member', 'club', ['no'], { no: text('Number', true), town: text('Town'), level: text('Level') }, { title: 'Members of the club' }),
    stay: object('stay', 'desk', ['id'], { id: text('Number', true), visitor_id: text('Visitor', true), town: text('Town of the hotel'), from_day: { type: 'string', format: 'date', agents_may: ['show', 'group'] } }, { title: 'Stay' }),
  }
  const things = { guest: thing('guest', { desk: { object: 'visitor', key: 'club_no' }, club: { object: 'member', key: 'no' } }, { title: 'Guest', leading: 'desk', ...(Object.keys(leads).length > 0 && { leads }) }) }
  return askableOf({ objects, links: { a: link('a', 'stay', 'visitor_id', 'visitor', 'id') }, numbers, things, matches: {}, examples: {} } as never, Object.keys(objects), () => true, ['sales'], { things: ['guest'], connections: ['desk', 'club'] })
}
const led = (query: string, askable = world()) => {
  const checked = checkQuestion(query, askable, { today: '2026-12-31', limit: 50 })
  if (!checked.ok) throw new Error(`${query}: ${checked.problems.map(({ message }) => message).join(' ')}`)
  return ledElsewhere(query, checked.question, askable)
}

test('a column of one system is found where the company takes it from another one', () => {
  const town = { table: 'visitor', column: 'town', title: 'Town', of: 'Visitors at the desk', thing: 'guest', field: 'town', from: 'Members of the club' }
  for (const query of ['select town, count(*) from visitor group by town', "select count(*) from visitor where town = 'Ulm'", 'select visitor.town, count(*) from stay join visitor on stay.visitor_id = visitor.id group by visitor.town',
    'select v.town, count(*) from stay s join visitor as v on s.visitor_id = v.id group by v.town', "select count(*) from stay s where exists (select 1 from visitor v where v.id = s.visitor_id and v.town = 'Ulm')"]) expect([query, led(query)]).toEqual([query, town])
})
test('and not where it counts, where one system alone has it, where the query asks the thing itself, or where nobody has decided', () => {
  for (const query of ['select town, count(*) from member group by town', 'select name, floor from visitor', 'select town, count(*) from guest group by town', 'select count(*) from visitor', 'select stay.town, count(*) from stay join visitor on stay.visitor_id = visitor.id group by stay.town'])
    expect([query, led(query)]).toEqual([query, null])
  expect(led('select town, count(*) from visitor group by town', world({ leads: {} }))).toBeNull()
})
test('a plain count of rows finds the number that says how many there are', () => {
  const numbers = { a: number('a', { title: 'New guests', object: 'visitor', formula: 'count()' }), guests: number('guests', { title: 'Guests', description: 'Who stayed one night.', object: 'visitor', formula: 'count()', where: 'floor != "0"' }), stays: number('stays', { title: 'Stays', object: 'stay', formula: 'count()' }) }
  const askable = world({ numbers })
  const own = (query: string) => numberOfRows(query, askable)
  expect(own('SELECT count(*) AS n FROM visitor')).toMatchObject({ id: 'guests', name: 'guests', title: 'Guests', description: 'Who stayed one night.', counted: 'visitor', written: { formula: 'count()', where: 'floor != "0"' } })
  for (const query of ['select count(distinct v.id) n from visitor v where v.town is not null', 'select count(*) from guest', "select count(*) from member where town = 'Ulm'"]) expect([query, own(query)?.name]).toEqual([query, 'guests'])
  // the number counts just these rows, or something else is counted
  for (const query of ['select count(*) from stay', 'select count(*) from visitor v join stay s on s.visitor_id = v.id', 'select count(*) from visitor v where exists (select 1 from stay s where s.visitor_id = v.id)', 'select town, count(*) from visitor group by town', 'select guests from visitor', 'select count(*) from nowhere', ''])
    expect([query, own(query)]).toEqual([query, null])
  expect(numberOfRows('select count(*) from visitor', world())).toBeNull()
})
