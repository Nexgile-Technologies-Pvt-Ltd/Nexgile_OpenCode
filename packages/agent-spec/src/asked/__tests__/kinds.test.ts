/** "How many repairs did the workshop open?" came as all 1,965 jobs (#2519): what a job is stands in a column that the query never looked at. */
import { describe, expect, test } from 'bun:test'
import { link, number, object, thing } from '../../meanings/across/__tests__/company.ts'
import type { MapForNumbers } from '../../meanings/index.ts'
import { type Askable, askableOf, checkQuestion, flagsUnsaid, kindsBehind, kindsCounted, kindsElsewhere, kindsIn, valueSaid, wordsApart, wordsLeft } from '../index.ts'

type Field = Record<string, unknown>
const text = (title?: string, more: Field = {}): Field => ({ type: 'string', ...(title && { title }), agents_may: ['show', 'group'], ...more })
const key = (title: string): Field => text(title, { agents_may: ['show', 'group', 'join'] })
const JOB = { id: key('Number'), machine_no: key('Machine'), opened_on: text('Opened on', { format: 'date' }), kind: text('Kind'), cost: { type: 'string', format: 'decimal', currency: 'EUR', agents_may: ['show', 'add_up'] } }
interface Given { job?: Record<string, Field>; machine?: Record<string, Field>; numbers?: MapForNumbers['numbers']; things?: MapForNumbers['things']; also?: string[] }
const world = ({ job = {}, machine = {}, numbers = {}, things = {}, also }: Given = {}): Askable => {
  const objects = {
    job: object('job', 'erp', ['id'], { ...JOB, ...job }, { title: 'Workshop job', ...(also && { questions: { connection: 'erp', rows: [{ who: 'role:sales', all: true }], also } }) }),
    machine: object('machine', 'erp', ['machine_no'], { machine_no: key('Machine'), maker: text('Maker'), ...machine }),
  }
  const across = { things: Object.keys(things), connections: ['erp'] }
  return askableOf({ objects, links: { a: link('a', 'job', 'machine_no', 'machine', 'machine_no') }, numbers, things, matches: {}, examples: {} } as never, Object.keys(objects), () => true, ['sales'], across)
}
const checked = (query: string, askable: Askable) => {
  const found = checkQuestion(query, askable, { today: '2026-12-31', limit: 500 })
  if (!found.ok) throw new Error(`${query}: ${found.problems.map(({ message }) => message).join(' ')}`)
  return found.question
}
const kinds = (query: string, askable = world()): string[] => kindsIn(query, checked(query, askable), askable).map(({ table, column }) => `${table}.${column}`)
const left = (asking: string, query = 'select count(*) from job', askable = world()): string[] => wordsLeft(asking, query, checked(query, askable), askable)

describe('a column that says of which kind a row is', () => {
  test('is found when the query never looks at it, in every table of the query', () => {
    for (const query of ['select count(*) from job', 'select sum(cost) from job', 'select id from job', "select count(*) from job where opened_on > '2026-01-01'", 'select count(*) from machine m where exists (select 1 from job j where j.machine_no = m.machine_no)',
      'select m.maker, count(*) from job j join machine m on j.machine_no = m.machine_no group by m.maker']) expect([query, kinds(query)]).toEqual([query, ['job.kind']])
    expect(kindsIn('select count(*) from job', checked('select count(*) from job', world()), world())).toEqual([{ table: 'job', column: 'kind', title: 'Kind', of: 'Workshop job', known: null, description: null }])
    expect(kinds('select count(*) from machine', world({ machine: { class: text('Class') } }))).toEqual(['machine.class'])
  })
  test('is not when the query looks at it', () => {
    for (const query of ["select count(*) from job where kind = 'repair'", 'select kind, count(*) from job group by kind', "select count(*) filter (where kind <> 'recall') from job", 'select count(distinct kind) from job', 'select count(*) from machine']) expect([query, kinds(query)]).toEqual([query, []])
  })
  test('is known by its name or its title, in the languages of this product', () => {
    const named = (name: string, field: Field): boolean => kinds('select count(*) from job', world({ job: { kind: text('Kind', { agents_may: 'never' }), [name]: field } })).length > 0
    for (const name of ['type', 'job_type', 'category', 'kategorie', 'art', 'klasse', 'tipo', 'categoría', 'catégorie', 'soort', 'reason', 'grund', 'group', 'article', 'Artikel', 'produit']) expect([name, named('zz', text(`The ${name.replaceAll('_', ' ')}`))]).toEqual([name, true])
    for (const name of ['type', 'job_type', 'category', 'art']) expect([name, named(name, text())]).toEqual([name, true])
    // what a call or a visit was about. A subject somebody has written by hand, and it is another one each time
    for (const name of ['topic', 'contact_topic', 'Thema', 'sujet', 'argomento', 'Ursache', 'cause']) expect([name, named(name, text())]).toEqual([name, true])
    for (const name of ['name', 'city', 'party', 'artist', 'note', 'subject', 'because']) expect([name, named(name, text(name))]).toEqual([name, false])
    for (const more of [{ format: 'date' }, { personal: true }, { agents_may: ['show'] }, { agents_may: ['group'] }, { agents_may: 'never' }, { agents_may: ['show', 'group', 'join'] }]) expect([more, named('type', text('Type', more))]).toEqual([more, false])
    expect(named('type', { type: 'integer', title: 'Type', agents_may: ['show', 'group'] })).toBe(false)
  })
  test('has what the map says of its values, whatever it is called', () => {
    const known = (field: Field) => kindsIn('select count(*) from machine', checked('select count(*) from machine', world()), world({ machine: { channel: field } })).map((one) => one.known)
    expect(known(text('Channel'))).toEqual([])
    expect(known(text('Channel', { enum: ['web', 'shop'] }))).toEqual([[{ value: 'web', word: 'web' }, { value: 'shop', word: 'shop' }]])
    expect(known(text('Channel', { enum: ['10', '30'], value_words: [{ word: 'phone', values: ['30'] }] }))).toEqual([[{ value: '30', word: 'phone' }, { value: '10', word: '10' }, { value: '30', word: '30' }]])
  })
  test('is no state and no currency: "open" can be said of something else, and "in euros" chooses none', () => {
    const values = { enum: ['open', 'EUR'] }
    for (const [name, title] of [['state', 'State'], ['x', 'Order status'], ['currency', 'Currency'], ['x', 'Document currency'], ['state_type', 'Type of state']] as const) {
      expect([name, title, kinds('select count(*) from machine', world({ machine: { [name]: text(title, values) } }))]).toEqual([name, title, []])
    }
    expect(kinds('select count(*) from machine', world({ machine: { x: text('Channel', values) } }))).toEqual(['machine.x'])
  })
  test('is none when it is the key, or leads to another table', () => {
    const askable = world({ machine: { machine_no: key('Machine'), type: text('Type') } })
    expect(kinds('select count(*) from machine', askable)).toEqual(['machine.type'])
    const objects = { machine: object('machine', 'erp', ['type'], { type: text('Type'), maker: text('Maker') }), maker: object('maker', 'erp', ['class'], { class: text('Class') }) }
    expect(kinds('select count(*) from machine', askableOf({ objects, links: {}, numbers: {}, examples: {} } as never, ['machine'], () => true, ['sales']))).toEqual([])
  })
  test('is found in a thing under the name that it has there', () => {
    const things = { crane: thing('crane', { erp: { object: 'machine', key: 'machine_no' } }) }
    const askable = world({ machine: { class: text('Class') }, things })
    expect(kinds('select count(*) from crane', askable)).toEqual(['crane.class'])
    expect(kinds("select count(*) from crane where class = 'big'", askable)).toEqual([])
  })
})

describe('the words of a question that nothing in the query says', () => {
  test('are those that are neither in it nor in the names of what it uses', () => {
    expect(left('How many repairs did the workshop open in 2026?', "select count(*) from job where during(opened_on, '2026')")).toEqual(['how', 'many', 'repairs', 'did', 'the'])
    expect(left('How many repairs?', "select count(*) from job where kind = 'repair'")).toEqual(['how', 'many'])
    expect(left('deliveries', "select count(*) from job where kind = 'delivery'")).toEqual([])
    expect(left('Umsätze', 'select count(*) from job')).toEqual(['umsatze'])
    expect(left('opened_on machines')).toEqual(['opened', 'machines'])
    expect(left('Orders of the workshop', 'select count(*) from job', world({ also: ['order'] }))).toEqual(['the'])
  })
  test('leave out what a number of the company says of itself', () => {
    const numbers = (more: object) => world({ numbers: { opened: number('opened', { title: 'Opened', object: 'job', ...more }) } })
    expect(left('repairs', 'select opened from job', numbers({}))).toEqual(['repairs'])
    for (const more of [{ description: 'Every repair that was begun.' }, { also: ['repairs'] }, { title: 'Repairs' }]) expect([more, left('repairs', 'select opened from job', numbers(more))]).toEqual([more, []])
    // a number that the query does not use says nothing for it
    expect(left('repairs', 'select count(*) from job', numbers({ title: 'Repairs' }))).toEqual(['repairs'])
  })
})

describe('the words of a question that stand only in a name that says more', () => {
  const apart = (asking: string, query = 'select count(*) from job', askable = world()): string[] => wordsApart(asking, query, checked(query, askable), askable)
  const repairs = (more: Given = {}) => world({ ...more, job: { kind: text('Kind'), ...more.job } })
  test('are a part of the name of a table or of a number, and the question has not all of it', () => {
    expect(apart('How many jobs did the workshop open?')).toEqual([])
    expect(apart('What does the workshop cost?')).toEqual(['workshop'])
    expect(apart('How many workshop jobs are there?')).toEqual([])
    const opened = repairs({ numbers: { repairs_begun: number('repairs_begun', { title: 'Repairs begun', object: 'job', description: 'How many repairs were begun.' }) } })
    expect(apart('How many repairs?', 'select repairs_begun from job', opened)).toEqual(['repairs'])
    expect(apart('How many repairs were begun?', 'select repairs_begun from job', opened)).toEqual([])
    // one that the query does not use says nothing
    expect(apart('How many repairs?', 'select count(*) from job', opened)).toEqual([])
    expect(apart('How many repairs?', 'select REPAIRS_BEGUN from JOB', opened)).toEqual(['repairs'])
    expect(apart('Machines of the workshop', 'select count(*) from machine')).toEqual([])
    expect(apart('Orders of the workshop', 'select count(*) from job', world({ also: ['order'] }))).toEqual(['workshop'])
    expect(apart('Orders of the workshop', 'select count(*) from job', world({ also: ['order', 'workshop'] }))).toEqual([])
  })
  test('are what the query itself calls its number, or a table', () => {
    for (const query of ['select sum(cost) as repair_cost from job', 'select sum(cost) AS "repair cost" from job', 'select count(*) from job as repair']) expect([query, apart('The repairs of 2026', query)]).toEqual([query, ['repairs']])
  })
  test('are no word that stands in the query as well, as a value or a column', () => {
    expect(apart('The repairs of 2026', "select sum(cost) as repair_cost from job where kind = 'repair'")).toEqual([])
    expect(apart('What did repairs cost?', 'select sum(cost) as repair_cost from job')).toEqual(['repairs'])
    expect(apart('the id', 'select id as its_id from job')).toEqual([])
    expect(valueSaid('Erlöse aus Transport', ['transport'], [{ value: 'V', word: 'Transportversicherung' }])).toBe(null)
  // two letters are in every second sentence
    expect(apart('what is on hand', 'select count(*) as on_hand from job')).toEqual(['hand'])
  })
})

test('a value is said when all its words stand in the question, and one of them nowhere else', () => {
  const values = ['damage', 'repair', 'spare part', 'late delivery', 'on', 'no'].map((value) => ({ value, word: value }))
  const said = (asking: string, words = asking.toLowerCase().split(' ')): string | null => valueSaid(asking, words, values)?.value ?? null
  expect(said('how many repairs')).toBe('repair')
  expect(said('how many spare parts')).toBe('spare part')
  expect(said('how many parts')).toBe(null)
  expect(said('how many late deliveries', ['late', 'deliveries'])).toBe('late delivery')
  expect(said('how many late deliveries', ['late'])).toBe('late delivery')
  expect(said('which spare time')).toBe(null)
  // what the query says already is not missing in it
  expect(said('how many repairs', ['how', 'many'])).toBe(null)
  expect(said('how many spare parts', ['parts'])).toBe('spare part')
  // German writes words together, and the value is at the begin or at the end of one
  expect([said('Reparaturkosten', ['reparaturkosten']), valueSaid('Mieterlöse 2026', ['mieterlose'], [{ value: 'MIETE', word: 'MIETE' }])?.value]).toEqual([null, 'MIETE'])
  expect(valueSaid('Kosten der Kranmiete', ['kranmiete'], [{ value: 'MIETE', word: 'MIETE' }])?.value).toBe('MIETE')
  // a part of a value is not the value, and three letters are in many words
  expect([said('the repair'), valueSaid('the rep', ['rep'], [{ value: 'report', word: 'report' }]), valueSaid('Artikel', ['artikel'], [{ value: 'ART', word: 'art' }])]).toEqual(['repair', null, null])
  // two letters are in every second sentence
  expect(said('what is on hand')).toBe(null)
  expect(valueSaid('orders by phone', ['phone'], [{ value: '30', word: 'phone' }])).toEqual({ value: '30', word: 'phone' })
})

test('a value is said too by what somebody did', () => {
  const said = (asking: string, value: string): boolean => valueSaid(asking, asking.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').split(' '), [{ value, word: value }]) !== null
  for (const [asking, value] of [
    ['customers who complained in December', 'complaint'], ['machines that were inspected', 'Inspection'], ['meters we installed', 'installation'], ['parts that we delivered', 'delivery'], ['contracts we renewed', 'renewal'], ['pumps that were replaced', 'replacement'],
    ['Kunden die reklamiert haben', 'Reklamation'], ['clientes que han reclamado', 'reclamación'], ['clienti che hanno reclamato', 'reclamo'],
  ] as const) expect([asking, said(asking, value)]).toEqual([asking, true])
  // a product is no production, and our customers have nothing to do with the customs. Four letters in common are too few to be sure
  for (const [asking, value] of [['how many products', 'production'], ['the product', 'production'], ['our customers', 'customs'], ['what was used', 'usage'], ['who was asked', 'assembly'], ['rented cranes', 'rental']] as const) expect([asking, said(asking, value)]).toEqual([asking, false])
})

describe('a column with yes or no that the question does not name', () => {
  const flag = (title: string, more: Field = {}): Field => ({ type: 'boolean', title, agents_may: ['show', 'group'], ...more })
  const askable = world({ machine: { on_loan: flag('On loan'), covered: flag('With a service plan', { description: 'Machines whose owner pays by the month.', also: ['contrat'] }), is_active: flag('In use'), newest: flag('Current row') } })
  const flags = (asking: string, where: string): string[] => { const query = `select count(*) from machine m where ${where}`; return flagsUnsaid(asking, query, checked(query, askable), askable).map(({ column }) => column) }
  test('is found, however it is written', () => {
    for (const where of ['covered', 'm.covered', 'covered = true', "maker = 'X' and (covered = TRUE)", "maker = 'covered' or m.covered is true", 'exists (select 1 from job j where j.machine_no = m.machine_no) and m.covered']) expect([where, flags('Combien de bonnes machines ?', where)]).toEqual([where, ['covered']])
    const query = 'select count(*) filter (where covered) from machine'
    expect(flagsUnsaid('How many good machines?', query, checked(query, askable), askable)).toEqual([{ table: 'machine', column: 'covered', title: 'With a service plan', of: 'Machines', description: 'Machines whose owner pays by the month.', isUsual: false }])
    expect(flags('How many good machines?', 'covered and on_loan')).toEqual(['on_loan', 'covered'])
  })
  test('is not when the question says it, by its title, another word for it or its sentence', () => {
    for (const asking of ['How many machines have a service plan?', 'Combien de machines sous contrat ?', 'How many machines do we have that are paid for by month?', 'Machines covered?']) expect([asking, flags(asking, 'covered')]).toEqual([asking, []])
    expect(flags('How many good machines?', 'on_loan')).toEqual(['on_loan'])
    expect(flags('How many machines are on loan?', 'on_loan')).toEqual([])
  })
  test('is not when the query takes those with no, shows it or groups by it, or when the column says which rows count at all', () => {
    for (const where of ['not covered', 'covered = false', 'covered is null', 'covered is not true', 'not (covered)', "maker = 'covered'", 'newest = true', "maker = 'X'"]) expect([where, flags('How many good machines?', where)]).toEqual([where, []])
    for (const query of ['select covered, count(*) from machine group by covered', 'select count(*) from machine order by 1']) expect([query, flagsUnsaid('How many good machines?', query, checked(query, askable), askable)]).toEqual([query, []])
  })
  // "How many customers do we have?" came as the 333 active ones of 400, and nothing said that 67 others are there (#2481)
  test('is one that says what still holds, so whoever reads the number knows that the others are left out', () => {
    const query = 'select count(*) from machine where is_active'
    const found = (asking: string, by = askable) => flagsUnsaid(asking, query, checked(query, by), by).map(({ column, isUsual }) => [column, isUsual])
    expect(found('How many machines do we have?')).toEqual([['is_active', true]])
    expect(found('How many machines are in use?')).toEqual([])
    expect(found('How many active machines do we have?')).toEqual([])
    // what counts with yes is not said of what is over with yes
    const gone = world({ machine: { is_deleted: flag('Deleted') } })
    expect(flagsUnsaid('How many machines?', 'select count(*) from machine where is_deleted', checked('select count(*) from machine where is_deleted', gone), gone)).toEqual([])
  })
})

describe('a kind that stands behind the rows of a query, and nobody has explained it', () => {
  const behind = (words: string[], query = 'select count(*) from job', askable = world({ machine: { class: text('Class') } })): string[] => kindsBehind(words, query, checked(query, askable), askable).map(({ table, column }) => `${table}.${column}`)
  test('is found when a word of the question stands nowhere in the map', () => {
    expect(behind(['excavators'])).toEqual(['machine.class'])
    // a crane is a thing of the company, and it is looked at once
    const things = { crane: thing('crane', { erp: { object: 'machine', key: 'machine_no' } }) }
    expect(behind(['excavators'], undefined, world({ machine: { class: text('Class') }, things }))).toEqual(['crane.class'])
  })
  test('and not when the map has the word, the column is explained, the query is there already, or a row has several of them', () => {
    expect(behind(['excavators', 'makers']).concat(behind(['makers']))).toEqual(['machine.class'])
    for (const more of [{ enum: ['E', 'C'] }]) expect([more, behind(['excavators'], undefined, world({ machine: { class: text('Class', more) } }))]).toEqual([more, []])
    expect(behind(['excavators'], 'select count(*) from job j join machine m on j.machine_no = m.machine_no')).toEqual([])
    expect(behind(['recalls'], 'select count(*) from machine')).toEqual([])
  })
})

describe('a kind in a table that a query does not use', () => {
  const elsewhere = (query: string, askable: Askable): string[] => kindsElsewhere(query, checked(query, askable), askable).map(({ table, column }) => `${table}.${column}`)
  test('is found also where a row can have several of them, and where the map knows its values', () => {
    expect(elsewhere('select count(*) from machine', world())).toEqual(['job.kind'])
    expect(elsewhere('select count(*) from machine', world({ job: { kind: text('Kind', { enum: ['repair', 'recall'] }) } }))).toEqual(['job.kind'])
    expect(elsewhere('select count(*) from job', world({ machine: { class: text('Class') } }))).toEqual(['machine.class'])
  })
  test('not in a table of the query, also in EXISTS, nor by the name of a thing a second time', () => {
    const askable = world({ machine: { class: text('Class') }, things: { crane: thing('crane', { erp: { object: 'machine', key: 'machine_no' } }) } })
    expect(elsewhere('select count(*) from job', askable)).toEqual(['machine.class'])
    expect(elsewhere("select count(*) from machine m where exists (select 1 from job j where j.machine_no = m.machine_no)", askable)).toEqual([])
    expect(elsewhere('select count(*) from crane', askable)).toEqual(['job.kind'])
  })
  test('nor in another source, which would be asked for nothing', () => {
    const objects = { job: object('job', 'erp', ['id'], JOB), call: object('call', 'desk', ['id'], { id: key('Number'), kind: text('Kind') }) }
    const askable = askableOf({ objects, links: {}, numbers: {}, things: {}, matches: {}, examples: {} } as never, Object.keys(objects), () => true, ['sales'], { things: [], connections: ['erp', 'desk'] })
    expect([elsewhere('select count(*) from job', askable), elsewhere('select count(*) from call', askable)]).toEqual([[], []])
  })
})

describe('a question that chooses by a word elsewhere, while the rows that are counted say it themselves', () => {
  const askable = world({ job: { kind: text('Kind', { value_words: [{ values: ['R'], word: 'Repair' }] }), type: text('Type') }, machine: { works_with: text('Works with') } })
  const counted = (asking: string, query: string): { kinds: string[]; words: string[] } => {
    const { kinds, words } = kindsCounted(asking, query, checked(query, askable), askable)
    return { kinds: kinds.map(({ table, column }) => `${table}.${column}`), words }
  }
  const byMachine = "select sum(cost) from job j where exists (select 1 from machine m where m.machine_no = j.machine_no and m.works_with = 'Gas')"
  test('the kinds of the rows that are counted come back, with the word', () => {
    expect(counted('What did the jobs with gas cost?', byMachine)).toEqual({ kinds: ['job.kind', 'job.type'], words: ['gas'] })
  })
  test('nothing comes back when the query looks at the rows themselves, or when the question has no such word', () => {
    expect(counted('What did the jobs with gas cost?', "select sum(cost) from job where type = 'Gas'").kinds).toEqual(['job.kind'])
    expect(counted('What did all jobs cost?', byMachine)).toEqual({ kinds: [], words: [] })
    expect(counted('What did the jobs of 2026 cost?', "select sum(cost) from job where opened_on > '2026-01-01'")).toEqual({ kinds: [], words: [] })
  })
})
