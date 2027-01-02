/** What a program works out of the lines of an answer (#2481): shares, a sum that grows, the average of the months, the middle one. */
import { describe, expect, test } from 'bun:test'
import { company } from '../../meanings/across/__tests__/company.ts'
import { type Askable, askableOf, checkQuestion, factsOf, ofOneLine, TooManyLines, type WorkedOn, workOnLines } from '../index.ts'
import { ASKABLE, FIGURES, TABLES, TODAY } from './world.ts'

const COMPANY = company()
/** Numbers of the company over several sources. */
const ALL = askableOf({ ...COMPANY, examples: {} }, Object.keys(COMPANY.objects), () => true, ['sales'], { things: Object.keys(COMPANY.things), connections: ['crm', 'erp', 'support', 'warehouse'] })
const check = (query: string, askable: Askable = ASKABLE, limit = 1000) => checkQuestion(query, askable, { today: TODAY, limit, overLines: 50_000 })
const of = (query: string, askable?: Askable, limit?: number) => {
  const found = check(query, askable, limit)
  if (!found.ok) throw new Error(`${query}: ${found.problems.map(({ message }) => message).join(' ')}`)
  return found.question
}
const no = (query: string, askable?: Askable): string => { const found = check(query, askable); return found.ok ? 'asked' : found.problems.map(({ message }) => message).join(' ') }
type Lines = Array<Array<string | null>>
const worked = (query: string, lines: Lines, askable?: Askable, isCut = false): WorkedOn => workOnLines(of(query, askable), lines, isCut)
const rows = (...given: Parameters<typeof worked>): Lines => worked(...given).rows
/** What the source is asked for, by the titles of its columns. */
const titles = (query: string, askable?: Askable): string[] => of(query, askable).columns.map(({ title }) => title)
const heads = ({ question }: WorkedOn) => question.columns.map(({ title, kind, unit }) => [title, kind, unit])

describe('the share of each line in all of them', () => {
  const query = 'SELECT region, 100 * turnover / sum(turnover) OVER () AS share FROM order GROUP BY region'
  const lines: Lines = [['AT', '250.50'], ['CH', null], ['DE', '749.50'], [null, '1000.00']]
  test('is worked out of the lines, and the source is asked for the number alone', () => {
    expect(titles(query)).toEqual(['Region', 'Turnover'])
    expect(rows(query, lines)).toEqual([['AT', '12.525'], ['CH', null], ['DE', '37.475'], [null, '50']])
    expect(heads(worked(query, lines))).toEqual([['Region', 'text', null], ['share', 'number', '%']])
  })
  test('in each way to write it', () => {
    for (const written of [
      'SELECT region, turnover / sum(turnover) OVER () * 100 AS share FROM order GROUP BY region', 'SELECT region, 100.0 * turnover / nullif(sum(turnover) OVER (), 0) AS share FROM order GROUP BY 1',
      'select region, 100 * turnover / SUM(Turnover) over() as share from order group by region',
    ]) expect([written, rows(written, lines), heads(worked(written, lines))[1]]).toEqual([written, [['AT', '12.525'], ['CH', null], ['DE', '37.475'], [null, '50']], ['share', 'number', '%']])
    // beside the number itself, which is asked for once
    const beside = 'SELECT region, turnover AS t, round(100 * t / sum(t) OVER (), 1) AS share FROM order GROUP BY region'
    expect([titles(beside), rows(beside, lines)[0]]).toEqual([['Region', 't'], ['AT', '250.50', '12.5']])
    const counted = 'SELECT region, count(*) AS n, count(*) / sum(count(*)) OVER () AS part FROM order GROUP BY region'
    expect([titles(counted), rows(counted, [['AT', '1'], ['DE', '2']]), heads(worked(counted, []))[2]]).toEqual([['Region', 'n'], [['AT', '1', '0.3333'], ['DE', '2', '0.6667']], ['part', 'number', null]])
  })
  test('has an order of its own, and a limit takes lines away only when the whole is known', () => {
    const first = `${query} ORDER BY share DESC LIMIT 2`
    expect(of(first).limit).toBe(50_000)
    expect([rows(first, lines), worked(first, lines).more]).toEqual([[[null, '50'], ['DE', '37.475']], true])
    expect(rows(`${query} ORDER BY 2`, lines).map(([name]) => name)).toEqual(['AT', 'DE', null, 'CH'])
    expect(rows(`${query} ORDER BY 100 * turnover / sum(turnover) OVER () DESC, region`, lines).map(([name]) => name)).toEqual([null, 'DE', 'AT', 'CH'])
    // another order is that of the source
    expect(of(`${query} ORDER BY region DESC`).order).toEqual([{ by: { key: 0 }, isDescending: true }])
    expect(of(query, ASKABLE, 3).over!.each!.limit).toBe(3)
  })
  test('of those alone that have the same in another column', () => {
    const inside = "SELECT date_trunc('month', order_day) AS month, region, 100 * turnover / sum(turnover) OVER (PARTITION BY date_trunc('month', order_day)) AS share FROM order GROUP BY 1, 2"
    expect(rows(inside, [['2026-01', 'AT', '1'], ['2026-01', 'DE', '3'], ['2026-02', 'AT', '5']])).toEqual([['2026-01', 'AT', '25'], ['2026-01', 'DE', '75'], ['2026-02', 'AT', '100']])
    expect(rows(inside.replace("PARTITION BY date_trunc('month', order_day)", 'PARTITION BY month'), [['2026-01', 'AT', '1'], ['2026-01', 'DE', '3']])).toEqual([['2026-01', 'AT', '25'], ['2026-01', 'DE', '75']])
  })
  test('is none where the whole is 0, and is never worked out of a part of the lines', () => {
    expect(rows(query, [['AT', '5'], ['DE', '-5']])).toEqual([['AT', null], ['DE', null]])
    expect(rows(query, [])).toEqual([])
    expect(() => worked(query, lines, ASKABLE, true)).toThrow(TooManyLines)
    expect(() => worked(query, lines, ASKABLE, true)).toThrow('there are more than 4 of them')
  })
  test('of a number that lies in several sources', () => {
    const across = 'SELECT c.region, 100 * turnover / sum(turnover) OVER () AS share FROM customer c GROUP BY c.region ORDER BY share DESC'
    expect([of(across, ALL).used.numbers, rows(across, [['North', '1'], ['South', '4']], ALL), heads(worked(across, [], ALL))[1]]).toEqual([['turnover'], [['South', '80'], ['North', '20']], ['share', 'number', '%']])
  })
  // a correct query was refused with the advice to write what it was, and a model then took the sum of all years (#2481)
  test('of one time, with the time behind the number above and below', () => {
    const then = "turnover FILTER (WHERE during('2025'))"
    const share = (below: string, more = '') => `SELECT c.region, 100 * ${then} / ${below} AS share FROM customer c GROUP BY c.region${more}`
    const both = share(`sum(${then}) OVER ()`, ' QUALIFY share > 30 ORDER BY share DESC')
    expect([titles(both, ALL).length, of(both, ALL).notes.filter((note) => note.startsWith('Counted over all days'))]).toEqual([2, []])
    expect(rows(both, [['East', '2'], ['North', '5'], ['South', '3']], ALL)).toEqual([['North', '50']])
    expect(rows(share(`sum(${then}) OVER (PARTITION BY c.region)`), [['East', '2'], ['North', '5']], ALL)).toEqual([['East', '100'], ['North', '100']])
    // one bracket too early, in the sum inside of the one over all lines
    const sums = "sum(net_amount FILTER (WHERE region = 'DE'))"
    expect(titles(`SELECT date_trunc('month', order_day) AS m, 100 * ${sums} / sum(${sums}) OVER () AS share FROM order GROUP BY 1`).length).toBe(2)
    // and against all days it is said
    const said = ['Counted over all days: "Turnover" of one time is held here against "Turnover" of all days together.']
    const always = (query: string) => of(query, ALL).notes.filter((note) => note.startsWith('Counted over all days'))
    for (const below of ['sum(turnover) OVER ()', 'nullif(sum(turnover) OVER (), 0)', 'sum(turnover) OVER (PARTITION BY c.region)']) expect([below, always(share(below))]).toEqual([below, said])
    expect(always(`SELECT c.region, ${then} AS before FROM customer c GROUP BY c.region QUALIFY 100 * ${then} / sum(turnover) OVER () > 10`)).toEqual(said)
    for (const query of [
      "SELECT c.region, 100 * turnover / sum(turnover) OVER () AS share FROM customer c WHERE during('2025') GROUP BY c.region", 'SELECT c.region, 100 * turnover / sum(turnover) OVER () AS share FROM customer c GROUP BY c.region',
      share('sum(orders) OVER ()'), `SELECT c.region, ${then} AS before, 100 * turnover / sum(turnover) OVER () AS share FROM customer c GROUP BY c.region`,
    ]) expect([query, always(query)]).toEqual([query, []])
  })
})

describe('which lines stay, by what is worked out of all of them', () => {
  const MONTH = "date_trunc('month', order_day)"
  /** The best of each region: `%s` is how it is said. */
  const LINES: Lines = [['N', '2026-01', '10'], ['N', '2026-02', '30'], ['S', '2026-01', '5'], ['S', '2026-02', null], ['S', '2026-03', '5.00'], ['W', '2026-01', null], [null, '2026-01', '7']]
  const BEST: Lines = [['N', '2026-02', '30'], ['S', '2026-01', '5'], ['S', '2026-03', '5.00'], [null, '2026-01', '7']]
  const PLACE = 'rank() OVER (PARTITION BY region ORDER BY turnover DESC)'
  const ASKED = `SELECT region, ${MONTH} AS m, turnover FROM order GROUP BY region, ${MONTH}`
  const WITH_PLACE = `SELECT region, ${MONTH} AS m, turnover, ${PLACE} AS place FROM order GROUP BY 1, 2`

  test('the best one of each region, however it is written, and two with the same value both', () => {
    for (const query of [
      `${ASKED} QUALIFY ${PLACE} = 1`, `${ASKED} QUALIFY ${PLACE.replace('rank()', 'row_number()')} <= 1`, `${ASKED} QUALIFY ${PLACE.replace('rank()', 'DENSE_RANK()')} < 2`,
      `${ASKED} QUALIFY turnover = max(turnover) OVER (PARTITION BY region)`, `SELECT region, m, turnover FROM (${WITH_PLACE}) WHERE place = 1`, `SELECT t.region, t.m, t.turnover FROM (${WITH_PLACE}) AS t WHERE t.place = 1`,
      `WITH t AS (${WITH_PLACE}) SELECT region, m, turnover FROM t WHERE place IN (1)`, `SELECT region, m, turnover FROM (${WITH_PLACE}) WHERE place BETWEEN 0 AND 1`, `SELECT region, m, turnover FROM (${WITH_PLACE}) WHERE NOT place > 1`,
    ]) expect([query, rows(query, LINES)]).toEqual([query, BEST])
    // the source is asked for all of them, and for nothing that it cannot know
    // behind ORDER BY it chooses the same
    const shape = (query: string) => JSON.stringify(of(query), (key, value: unknown) => (key === 'from' || key === 'to' || key === 'at' ? undefined : value))
    expect(shape(`${ASKED} ORDER BY region, turnover DESC QUALIFY ${PLACE} = 1 LIMIT 3`)).toBe(shape(`${ASKED} QUALIFY ${PLACE} = 1 ORDER BY region, turnover DESC LIMIT 3`))
    expect([titles(`${ASKED} QUALIFY ${PLACE} = 1`), of(`${ASKED} QUALIFY ${PLACE} = 1 LIMIT 3`).limit, of(`${ASKED} QUALIFY ${PLACE} = 1 LIMIT 3`).over!.isOfAll]).toEqual([['Region', 'm', 'Turnover'], 50_000, true])
    expect(() => workOnLines(of(`${ASKED} QUALIFY ${PLACE} = 1`), LINES, true)).toThrow(TooManyLines)
  })
  test('the place itself: with a gap behind two of the same, without one, and none for a line without a value', () => {
    const query = `SELECT region, ${MONTH} AS m, turnover, rank() OVER (ORDER BY turnover DESC) AS place, dense_rank() OVER (ORDER BY turnover) AS d FROM order GROUP BY 1, 2 ORDER BY place, m`
    expect(rows(query, LINES).map(([region, m, , ...places]) => [region, m, ...places])).toEqual([['N', '2026-02', '1', '4'], ['N', '2026-01', '2', '3'], [null, '2026-01', '3', '2'], ['S', '2026-01', '4', '1'], ['S', '2026-03', '4', '1'], ['W', '2026-01', null, null], ['S', '2026-02', null, null]])
    expect(heads(worked(query, LINES)).slice(3)).toEqual([['place', 'whole', null], ['d', 'whole', null]])
    // a second column decides between two of the same
    expect(rows(`${ASKED} QUALIFY row_number() OVER (PARTITION BY region ORDER BY turnover DESC, m DESC) = 1`, LINES)).toEqual([BEST[0]!, BEST[2]!, BEST[3]!])
  })
  test('those with more than a share, and how many there are of them', () => {
    const shares = `SELECT region, ${MONTH} AS m, 100 * turnover / sum(turnover) OVER () AS share FROM order GROUP BY 1, 2`
    expect(rows(`${shares} QUALIFY share > 15 ORDER BY share DESC`, LINES)).toEqual([['N', '2026-02', '52.6316'], ['N', '2026-01', '17.5439']])
    expect(rows(`SELECT count(*) AS n, sum(share) AS together FROM (${shares}) WHERE share > 15`, LINES)).toEqual([['2', '70.1754']])
    expect(worked(`SELECT count(*) FROM (${shares}) WHERE share > 15`, LINES).notes).toEqual(['Worked out of 2 lines, one for each "Region" and "m".'])
    expect(rows(`SELECT count(*) FROM (${shares}) WHERE share > 99`, LINES)).toEqual([['0']])
  })
  test('what is empty is neither more nor less, and can be asked for itself', () => {
    expect([rows(`${ASKED} QUALIFY turnover > 6`, LINES).length, rows(`${ASKED} QUALIFY NOT turnover > 6`, LINES).length, rows(`${ASKED} QUALIFY turnover IS NULL`, LINES).length, rows(`${ASKED} QUALIFY turnover IS NOT NULL`, LINES).length]).toEqual([3, 2, 2, 5])
    expect(rows(`${ASKED} QUALIFY turnover IS NULL OR turnover > 20`, LINES).length).toBe(3)
    expect(rows(`${ASKED} QUALIFY turnover IS NULL AND turnover > 20`, LINES)).toEqual([])
  })
  test('one SELECT around another one that says what one alone says', () => {
    const plain = `SELECT region, m AS month, turnover FROM (${ASKED} ORDER BY turnover)`
    expect([of(plain).over, titles(plain), of(plain).order, of(`${plain} ORDER BY turnover DESC LIMIT 2`).limit, of(`SELECT TOP 2 * FROM (${ASKED})`).limit]).toEqual([undefined, ['Region', 'month', 'Turnover'], of(`${ASKED} ORDER BY turnover`).order, 2, 2])
    // what is not shown still makes the lines
    expect(rows(`SELECT m FROM (${ASKED}) WHERE turnover > 20`, LINES.map(([region, m, turnover]) => [m!, turnover!, region!]))).toEqual([['2026-02']])
  })
  test('what some of them have of all: the two largest, however it is written', () => {
    const lines: Lines = [['N', '40.00'], ['S', '30'], ['W', '20'], ['O', '9.5'], [null, '0.5'], ['X', null]]
    const placed = 'SELECT region, turnover, rank() OVER (ORDER BY turnover DESC) AS place FROM order GROUP BY region'
    for (const query of [
      `SELECT 100 * sum(turnover) FILTER (WHERE place <= 2) / sum(turnover) AS share FROM (${placed}) t`, `SELECT 100.0 * sum(CASE WHEN place <= 2 THEN turnover END) / nullif(sum(turnover), 0) AS share FROM (${placed})`,
      `SELECT sum(CASE WHEN place < 3 THEN turnover ELSE 0 END) / sum(turnover) * 100 AS share FROM (${placed})`, `WITH t AS (${placed}) SELECT round(100 * sum(turnover) FILTER (WHERE place <= 2) / sum(turnover), 2) AS share FROM t`,
      'SELECT 100 * sum(t) FILTER (WHERE place <= 2) / sum(t) AS share FROM (SELECT region, t, rank() OVER (ORDER BY t DESC) AS place FROM (SELECT region, turnover AS t FROM order GROUP BY region) x) y',
      'WITH a AS (SELECT region, turnover AS t FROM order GROUP BY region), b AS (SELECT t, rank() OVER (ORDER BY t DESC) AS place FROM a) SELECT 100 * sum(t) FILTER (WHERE place <= 2) / sum(t) AS share FROM b',
      'SELECT sum(share) AS share FROM (SELECT region, 100 * turnover / sum(turnover) OVER () AS share FROM order GROUP BY region ORDER BY share DESC LIMIT 2)',
      'SELECT sum(share) AS share FROM (SELECT region, share, rank() OVER (ORDER BY share DESC) AS place FROM (SELECT region, 100 * turnover / sum(turnover) OVER () AS share FROM order GROUP BY region)) WHERE place <= 2',
    ]) expect([query, rows(query, titles(query)[0] === 'Region' ? lines : lines.map(([region, t]) => [t!, region!])).map(([value]) => Number(value)), heads(worked(query, []))]).toEqual([query, [70], [['share', 'number', '%']]])
    const both = `SELECT count(*) FILTER (WHERE turnover > 10) AS large, count(*) AS of_all, avg(turnover) FILTER (WHERE turnover > 10) AS middle, max(turnover) FILTER (WHERE turnover < 10) AS next, sum(turnover) FILTER (WHERE turnover > 99) AS none FROM (${placed})`
    expect(rows(both, lines)).toEqual([['3', '6', '30', '9.5', null]])
    expect(() => worked(both, lines, ASKABLE, true)).toThrow(TooManyLines)
  })
  test('a place by what is worked out of the lines itself, and QUALIFY around a SELECT', () => {
    const shares = `SELECT region, ${MONTH} AS m, 100 * turnover / sum(turnover) OVER (PARTITION BY m) AS share FROM order GROUP BY 1, 2`
    const best: Lines = [['N', '2026-01', '45.4545'], ['N', '2026-02', '100'], ['S', '2026-03', '100']]
    for (const query of [
      `${shares} QUALIFY rank() OVER (PARTITION BY m ORDER BY share DESC) = 1`, `SELECT region, m, share FROM (${shares}) t QUALIFY rank() OVER (PARTITION BY m ORDER BY share DESC) = 1`,
      `SELECT region, m, share FROM (SELECT region, m, share, rank() OVER (PARTITION BY m ORDER BY share DESC) AS place FROM (${shares}) t) x WHERE place = 1`,
    ]) expect([query, rows(query, LINES)]).toEqual([query, best])
    expect(no(`SELECT region FROM (${ASKED} QUALIFY turnover > 3) WHERE rank() OVER (ORDER BY turnover) = 1`)).toContain('one among those that stay')
    expect(no(`SELECT region FROM (${ASKED}) WHERE turnover > 3 QUALIFY rank() OVER (ORDER BY turnover) = 1`)).toContain('either WHERE or QUALIFY')
    expect(rows(`SELECT region, m, turnover / 2 AS half FROM (${ASKED}) WHERE turnover > 20`, LINES.map(([region, m, turnover]) => [region!, m!, turnover === null ? null : String(Number(turnover) / 2), turnover!]))).toEqual([['N', '2026-02', '15']])
  })
  test('the place of one of them: among all, and never of a line that stands there alone', () => {
    const lines: Lines = [['N', '40.00'], ['S', '30'], ['W', '50'], [null, '60']]
    const placed = 'SELECT region, turnover, rank() OVER (ORDER BY turnover DESC) AS place FROM order GROUP BY region'
    for (const query of [`SELECT region, place FROM (${placed}) WHERE region = 'S'`, `SELECT region, place FROM (${placed}) WHERE region IN ('S', 'X')`, `SELECT region, place FROM (${placed}) WHERE NOT region <> 'S'`, `SELECT region, rank() OVER (ORDER BY turnover DESC) AS place FROM order GROUP BY region QUALIFY region = 'S'`])
      expect([query, rows(query, lines)]).toEqual([query, [['S', '4']]])
    expect(rows(`SELECT max(place) AS place FROM (${placed}) WHERE region = 'S'`, lines)).toEqual([['4']])
    expect(rows(`SELECT 100 * sum(turnover) FILTER (WHERE region = 'S') / sum(turnover) AS share FROM (${placed})`, lines)).toEqual([['16.6667']])
    // what is empty is neither the South nor another one
    expect(rows(`SELECT region, place FROM (${placed}) WHERE region <> 'S'`, lines)).toEqual([['N', '3'], ['W', '2']])
    for (const query of [
      "SELECT region, rank() OVER (ORDER BY turnover DESC) AS place FROM order WHERE region = 'S' GROUP BY region", "SELECT region, 100 * turnover / sum(turnover) OVER () AS share FROM order WHERE during('2026') AND region = 'S' GROUP BY region",
      `SELECT region, place FROM (${placed.replace('GROUP BY', "WHERE region = 'S' GROUP BY")})`, "SELECT region, turnover FROM order WHERE region = 'S' GROUP BY region QUALIFY rank() OVER (ORDER BY turnover DESC) = 1",
    ]) expect([query, no(query)]).toEqual([query, expect.stringContaining('WHERE leaves one line here')])
    expect(no("SELECT region, 100 * turnover / sum(turnover) OVER () AS share FROM customer WHERE region = 'North' GROUP BY region", ALL)).toContain('WHERE leaves one line here')
    // among the months of one region there are several
    expect(no(`SELECT region, ${MONTH} AS m, turnover FROM order WHERE region = 'S' GROUP BY 1, 2 QUALIFY ${PLACE} = 1`)).toBe('asked')
  })
  test('what shows one line of a personal number is personal itself', () => {
    const private_ = { ...ASKABLE, tables: ASKABLE.tables.map((one) => (one.id === 'order' ? { ...one, fields: { ...one.fields, net_amount: { ...one.fields['net_amount']!, personal: true } } } : one)) } as Askable
    const made = (of_: string): boolean => of(`SELECT ${of_} AS x FROM (SELECT order_no, net_amount AS t, rank() OVER (ORDER BY t DESC) AS place FROM order WHERE region = 'DE')`, private_).over!.one![0]!.column.isPersonal
    expect(['sum(t)', 'max(t)', 'sum(t) FILTER (WHERE place = 1)', 'count(*) FILTER (WHERE place = 1)'].map(made)).toEqual([false, true, true, false])
  })
  test('over numbers of the company too', () => {
    const query = 'SELECT region, country, turnover FROM customer GROUP BY region, country QUALIFY rank() OVER (PARTITION BY region ORDER BY turnover DESC) = 1'
    expect([of(query, ALL).across !== undefined, rows(query, [['N', 'a', '1'], ['N', 'b', '2'], ['S', 'a', '3']], ALL)]).toEqual([true, [['N', 'b', '2'], ['S', 'a', '3']]])
  })
  test('what means nothing is refused with a word that helps', () => {
    for (const [query, words] of [
      [`${ASKED} QUALIFY region > 'N'`, 'Lines are chosen by numbers'], [`${ASKED} QUALIFY region IN ('N', 3)`, 'Lines are chosen by numbers'], [`${ASKED} QUALIFY m = '2026-01'`, 'Lines are chosen by numbers'], [`${ASKED} QUALIFY ${MONTH} > DATE '2026-01-01'`, 'Lines are chosen by numbers'], [`${ASKED} QUALIFY m = 3`, 'Lines are chosen by numbers'],
      [`${ASKED} QUALIFY turnover LIKE '3%'`, 'Lines are chosen by numbers'], [`${ASKED} QUALIFY rank() OVER (ORDER BY region) = 1`, '"Region" says nothing about who is first'],
      [`${ASKED} QUALIFY rank() OVER () = 1`, 'Say what gives the first place'], [`${ASKED} QUALIFY rank(turnover) OVER (ORDER BY turnover) = 1`, 'Nothing stands in the brackets of rank()'],
      ['SELECT turnover FROM order QUALIFY rank() OVER (ORDER BY turnover) = 1', 'The query gives one line, of everything'], [`SELECT region FROM (${ASKED} LIMIT 5) WHERE turnover > 3`, 'takes only its first lines already'],
      [`SELECT nix FROM (${ASKED}) WHERE turnover > 3`, 'has no column "nix"'], [`SELECT region FROM (${ASKED}) WHERE nix > 3`, 'has no column "nix"'], [`SELECT DISTINCT region FROM (${ASKED})`, 'Joins, groups and the order stand inside'],
      [`SELECT sum(place) FROM (${WITH_PLACE})`, 'cannot be added up'], [`${ASKED} QUALIFY sum(rank() OVER (ORDER BY turnover)) OVER () > 1`, 'One OVER does not stand in another one'],
      ['SELECT order_no, net_amount FROM order QUALIFY net_amount > 5 AND region', 'Lines are chosen by numbers'],
    ] as const) expect([query, no(query)]).toEqual([query, expect.stringContaining(words)])
    const found = checkQuestion(`${ASKED} QUALIFY ${PLACE} = 1`, ASKABLE, { today: TODAY, limit: 100 })
    expect(found.ok).toBe(false)
  })
  test('50,000 lines in many groups are done in a moment', () => {
    const many: Lines = Array.from({ length: 50_000 }, (_, at) => [`r${at % 9_000}`, `2026-${String(1 + (at % 12)).padStart(2, '0')}`, String((at * 7_919) % 100_003)])
    const began = performance.now()
    const { rows: found, more } = worked(`${ASKED} QUALIFY ${PLACE} = 1`, many)
    expect([found.length, more]).toEqual([1000, true])
    expect(performance.now() - began).toBeLessThan(3_000)
  })
})

describe('a sum that grows', () => {
  const query = "SELECT date_trunc('month', order_day) AS month, sum(turnover) OVER (ORDER BY date_trunc('month', order_day)) AS so_far FROM order WHERE during('2026') GROUP BY 1"
  test('adds each line to those before it, in whatever order the lines stand', () => {
    expect(rows(query, [['2026-02', '20.50'], ['2026-01', '10.25'], ['2026-04', null], ['2026-03', '1']])).toEqual([['2026-02', '30.75'], ['2026-01', '10.25'], ['2026-04', '31.75'], ['2026-03', '31.75']])
    expect(heads(worked(query, []))).toEqual([['month', 'month', null], ['so_far', 'number', 'EUR']])
  })
  test('for each region by itself, by the name of the column, and with the words of SQL for the same', () => {
    const each = "SELECT date_trunc('month', order_day) AS month, region, sum(turnover) OVER (PARTITION BY region ORDER BY month ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS so_far FROM order GROUP BY 1, 2"
    expect(rows(each, [['2026-01', 'AT', '1'], ['2026-01', 'DE', '10'], ['2026-02', 'AT', '2'], ['2026-02', 'DE', '20']])).toEqual([['2026-01', 'AT', '1'], ['2026-01', 'DE', '10'], ['2026-02', 'AT', '3'], ['2026-02', 'DE', '30']])
    // without PARTITION BY two lines of one month are one step, as in every database
    expect(rows(each.replace('PARTITION BY region ', '').replace(/ ROWS.*?ROW/, ''), [['2026-01', 'AT', '1'], ['2026-01', 'DE', '10'], ['2026-02', 'AT', '2']]).map((line) => line[2])).toEqual(['11', '11', '13'])
  })
  test('from the largest on, in percent of all', () => {
    const grown = 'SELECT region, 100 * sum(turnover) OVER (ORDER BY turnover DESC) / sum(turnover) OVER () AS together FROM order GROUP BY region ORDER BY turnover DESC'
    expect(rows(grown, [['DE', '70'], ['AT', '20'], ['CH', '9'], ['FR', '1']])).toEqual([['DE', '70'], ['AT', '90'], ['CH', '99'], ['FR', '100']])
    // 9 comes after 20 and not before it
    expect(rows('SELECT region, count(*) OVER (ORDER BY turnover) AS place FROM order GROUP BY region', [['DE', '20'], ['AT', '9'], ['CH', '100']])).toEqual([['DE', '2'], ['AT', '1'], ['CH', '3']])
  })
  test('has no order by a name, and takes no part of the lines', () => {
    expect(no('SELECT region, sum(turnover) OVER (ORDER BY region) FROM order GROUP BY region')).toStartWith('The lines have no order by "Region"')
    expect(no("SELECT date_trunc('month', order_day), sum(turnover) OVER (ORDER BY date_trunc('month', order_day) ROWS BETWEEN 2 PRECEDING AND CURRENT ROW) FROM order GROUP BY 1")).toStartWith('OVER takes all lines, or with ORDER BY all up to this one.')
  })
  test('of 50,000 lines takes no longer than a moment', () => {
    const many = Array.from({ length: 50_000 }, (_, at): [string, string] => [`O-${at}`, `${at}.5`])
    const begun = performance.now()
    const all = workOnLines(of('SELECT order_no, sum(net_amount) OVER (ORDER BY net_amount) AS so_far FROM order', ASKABLE, 50_000), many, false).rows
    expect([all.at(-1), performance.now() - begun < 2_000]).toEqual([['O-49999', '1250000000'], true])
  })
})

describe('one line out of all', () => {
  const months = "SELECT date_trunc('month', order_day) AS month, turnover, claims AS n FROM order WHERE during('2026') GROUP BY 1".replace(', claims AS n', ', count(*) AS n')
  const lines: Lines = [['2026-01', '10.10', '1'], ['2026-02', '20.20', '2'], ['2026-03', null, '3'], ['2026-04', '0.01', '4']]
  test('is the average, the middle one, the sum, the ends and the number of them', () => {
    const query = `SELECT avg(turnover) AS a, median(turnover) AS m, sum(turnover) AS s, min(turnover) AS low, max(turnover) AS high, count(*) AS lines, count(turnover) AS filled, median(n) AS middle, max(month) AS last FROM (${months})`
    const found = worked(query, lines)
    expect(found.rows).toEqual([['10.1', '10.1', '30.31', '0.01', '20.2', '4', '3', '2.5', '2026-04']])
    expect(heads(found)).toEqual([['a', 'number', 'EUR'], ['m', 'number', 'EUR'], ['s', 'number', 'EUR'], ['low', 'number', 'EUR'], ['high', 'number', 'EUR'], ['lines', 'whole', null], ['filled', 'whole', null], ['middle', 'number', null], ['last', 'month', null]])
    expect(found.notes).toEqual(['Worked out of 4 lines, one for each "month".'])
  })
  test('in each way to write it', () => {
    for (const query of [`WITH months AS (${months}) SELECT avg(turnover) FROM months`, `SELECT avg(m.turnover) FROM (${months}) AS m`, `SELECT round(avg(turnover), 2) AS average FROM (${months}) m LIMIT 1;`, `SELECT sum(turnover) / count(turnover) FROM (${months}) m`]) expect([query, Number(rows(query, lines)[0]![0])]).toEqual([query, 10.1])
    expect(rows(`SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY turnover DESC) FROM (${months}) m`, lines)).toEqual([['10.1']])
    // amounts that are divided have the digits of an amount, and other numbers a few more
    expect(rows('SELECT avg(turnover), avg(n) FROM (SELECT region, turnover, count(*) AS n FROM order GROUP BY region)', [['AT', '10', '1'], ['DE', '10', '1'], ['CH', '0', '0']])).toEqual([['6.67', '0.6667']])
  })
  test('of the largest alone, when the SELECT inside takes only them', () => {
    const query = 'SELECT sum(turnover) AS together FROM (SELECT customer.name AS name, turnover FROM order JOIN customer GROUP BY 1 ORDER BY turnover DESC LIMIT 3)'
    expect([of(query).limit, of(query).over!.isOfAll]).toEqual([3, false])
    // there are more lines than these three, and nobody asked for them
    expect(rows(query, [['A', '5'], ['B', '4'], ['C', '3']], ASKABLE, true)).toEqual([['12']])
    expect(() => worked(`SELECT avg(turnover) FROM (${months})`, lines, ASKABLE, true)).toThrow(TooManyLines)
  })
  test('of their shares in the whole, which is more than these', () => {
    const query = 'SELECT sum(share) AS together FROM (SELECT customer.name AS name, 100 * turnover / sum(turnover) OVER () AS share FROM order JOIN customer GROUP BY 1 ORDER BY share DESC LIMIT 2)'
    expect(of(query).limit).toBe(50_000)
    const found = worked(query, [['A', '1'], ['B', '4'], ['C', '2']])
    expect([found.rows, heads(found), found.notes]).toEqual([[['85.7143']], [['together', 'number', '%']], ['Worked out of 2 lines, one for each "name".']])
    // a sum of rounded shares would be 85.6
    expect(rows(query.replace('100 * turnover / sum(turnover) OVER ()', 'round(100 * turnover / sum(turnover) OVER (), 1)'), [['A', '1'], ['B', '4'], ['C', '2']])).toEqual([['85.7']])
  })
  test('of rows, when they stand in a SELECT of their own', () => {
    expect(rows('SELECT median(days) FROM (SELECT days_between(order_day, shipped_day) AS days FROM order WHERE shipped_day IS NOT NULL)', [['1'], ['4'], [null]])).toEqual([['2.5']])
  })
  test('with a share of the lines as well: nine of ten regions', () => {
    const ten: Lines = Array.from({ length: 11 }, (_, at) => [String(at), String(at * 10)])
    for (const [written, is] of [['percentile_cont(0.9) WITHIN GROUP (ORDER BY turnover)', '90'], ['percentile_cont(0.95) WITHIN GROUP (ORDER BY turnover)', '95'], ['percentile_disc(0.95) WITHIN GROUP (ORDER BY turnover)', '100'], ['percentile_cont(0.9) WITHIN GROUP (ORDER BY turnover DESC)', '10'], ['quantile(turnover, 0.25)', '25'], ['percentile_cont(0.5) WITHIN GROUP (ORDER BY turnover)', '50']]) expect([written, rows(`SELECT ${written} AS x FROM (SELECT region, turnover FROM order GROUP BY region)`, ten)]).toEqual([written!, [[is!]]])
    expect(rows('SELECT region, percentile_cont(0.9) WITHIN GROUP (ORDER BY turnover) OVER () AS nine FROM order GROUP BY region', ten)[0]).toEqual(['0', '90'])
  })
  test('is nothing when there is no line, and a count is 0', () => {
    expect(rows(`SELECT avg(turnover), sum(turnover), count(*) FROM (${months})`, [])).toEqual([[null, null, '0']])
  })
})

describe('what would be a wrong number is refused', () => {
  test('one line of everything has no average, no middle and no share', () => {
    for (const query of ['SELECT avg(turnover) FROM (SELECT turnover FROM order)', 'SELECT turnover, 100 * turnover / sum(turnover) OVER () FROM order', 'SELECT avg(n) FROM (SELECT count(*) AS n FROM order)']) expect([query, no(query)]).toEqual([query, expect.stringMatching(/^The query gives one line, of everything, so nothing can be made of its lines\. Say with GROUP BY what each line stands for(?:\.$|, such as SELECT median\(turnover\) FROM \(SELECT order_no,)/)])
    expect(no('SELECT median(turnover) FROM order')).toContain('One number out of each of them: SELECT median(turnover) FROM (SELECT order_no, turnover FROM order GROUP BY order_no), with the WHERE inside.')
  })
  test('what is counted once in each line stands in several of them, and a share is no sum', () => {
    for (const inside of ['SELECT region, count(DISTINCT customer) AS n FROM order GROUP BY region', 'SELECT region, average_order AS n FROM order GROUP BY region', 'SELECT region, sum(net_amount) / count(*) AS n FROM order GROUP BY region', 'SELECT region, max(net_amount) AS n FROM order GROUP BY region', "SELECT region, 100 * count(*) FILTER (WHERE state = 'open') / count(*) AS n FROM order GROUP BY region"]) {
      expect([inside, no(`SELECT sum(n) FROM (${inside})`)]).toEqual([inside, 'The lines of "n" cannot be added up: a share and an average are no sums, and who is counted once in each line can stand in several of them. For the whole, ask the same number without GROUP BY.'])
      // the average of them, and the largest one, is something
      expect([inside, no(`SELECT avg(n), max(n) FROM (${inside})`)]).toEqual([inside, 'asked'])
    }
    expect(no('SELECT region, 100 * count(DISTINCT customer) / sum(count(DISTINCT customer)) OVER () FROM order GROUP BY region')).toContain('cannot be added up')
    // a number of the company that is a difference of two sums adds up like them
    expect(no('SELECT sum(n) FROM (SELECT region, sum(net_amount) - sum(net_amount) FILTER (WHERE state = \'open\') AS n FROM order GROUP BY region)')).toBe('asked')
    expect(no('SELECT sum(claims_per_thousand) FROM (SELECT c.region, claims_per_thousand FROM customer c GROUP BY c.region)', ALL)).toContain('cannot be added up')
  })
  test('amounts in several currencies, also when each line has its own', () => {
    for (const query of [
      'SELECT currency, 100 * sum(amount) / sum(sum(amount)) OVER () AS share FROM invoice GROUP BY currency', 'SELECT max(a) FROM (SELECT currency, sum(amount) AS a FROM invoice GROUP BY currency)', 'SELECT median(amount) FROM invoice',
      'SELECT max(amount) FROM (SELECT invoice_no, amount FROM invoice)',
    ]) expect([query, /currenc/.test(no(query))]).toEqual([query, true])
    expect(heads(worked("SELECT median(amount) AS middle FROM invoice WHERE currency = 'EUR'", []))).toEqual([['middle', 'number', 'EUR']])
  })
  test('what the map lets nobody add up, and what would count again for each row beside it', () => {
    for (const [query, says] of [['SELECT sum(list_price) FROM (SELECT list_price FROM product)', 'may not be added up'], ['SELECT avg(line_no) FROM (SELECT line_no FROM order_line)', 'There is no average of "line_no"'], ['SELECT median(line_no) FROM order_line', 'There is no average of "line_no"']] as const) expect([query, no(query)]).toEqual([query, expect.stringContaining(says)])
    // a price has an average and a middle, and the lines of a group by it have them too
    for (const query of ['SELECT median(list_price) AS middle FROM product', 'SELECT avg(list_price) FROM (SELECT product_no, list_price FROM product)']) expect([query, no(query)]).toEqual([query, 'asked'])
    const rated = (...agents_may: string[]) => { const product = FIGURES.objects.product!; return askableOf({ ...FIGURES, objects: { ...FIGURES.objects, product: { ...product, fields: { ...product.fields, rating: { type: 'integer', title: 'Rating', column: 'rating', agents_may } } } } } as unknown as typeof FIGURES, TABLES, TODAY) }
    const byRating = (how: string) => `SELECT ${how}(rating) FROM (SELECT rating, count(*) AS n FROM product GROUP BY rating)`
    expect([no(byRating('avg'), rated('show', 'group')), no(byRating('median'), rated('group', 'add_up'))]).toEqual(['asked', 'asked'])
    expect([no(byRating('sum'), rated('show', 'group', 'add_up')), no(byRating('avg'), rated('group'))]).toEqual([expect.stringContaining('The lines of "Rating" cannot be added up'), 'There is no average of "Rating": its single values may not be shown.'])
    // the amount of an order stands beside each of its lines
    expect(no('SELECT median(o.net_amount) FROM order o JOIN order_line l')).not.toBe('asked')
    expect(no('SELECT median(words) FROM complaint')).not.toBe('asked')
  })
  test('texts, and days where only a number has a meaning', () => {
    expect(no('SELECT max(region) FROM (SELECT region, turnover FROM order GROUP BY region)')).toBe('"Region" is no number, so there is no max of it.')
    expect(no("SELECT avg(month) FROM (SELECT date_trunc('month', order_day) AS month, turnover FROM order GROUP BY 1)")).toContain('is no number, so there is no average of it')
    expect(no("SELECT max(month) - min(month) FROM (SELECT date_trunc('month', order_day) AS month, turnover FROM order GROUP BY 1)")).toBe('Only numbers are worked out here, and no days or texts.')
  })
  test('and the other words of SQL say what helps', () => {
    for (const [query, words] of [
      ['SELECT region, lag(turnover) OVER (ORDER BY turnover DESC) FROM order GROUP BY region', 'sort with ORDER BY and take LIMIT, and for the first ones of each group write QUALIFY rank() OVER'],
      ["SELECT date_trunc('month', order_day), turnover - lag(turnover) OVER (ORDER BY date_trunc('month', order_day)) FROM order GROUP BY 1", 'the answer says by itself'],
      ['SELECT region, turnover FROM order GROUP BY region HAVING turnover > avg(turnover) OVER ()', 'OVER stands behind SELECT, QUALIFY and ORDER BY alone'],
      ['SELECT region, sum(2 * turnover) FILTER (WHERE region = \'DE\') OVER () FROM order GROUP BY region', 'so no FILTER stands in front of it'],
      ['SELECT region, avg(turnover) FILTER (WHERE region = \'DE\') OVER () FROM order GROUP BY region', 'so no FILTER stands in front of it'],
      ['SELECT region, sum(turnover) FILTER (WHERE region = \'DE\') OVER () FROM order GROUP BY region', 'Each line has one region already'],
      ['SELECT region, sum(sum(turnover) OVER ()) OVER () FROM order GROUP BY region', 'One OVER does not stand in another one'],
      ['SELECT region, turnover FROM order GROUP BY region LIMIT 3 QUALIFY rank() OVER (ORDER BY turnover DESC) = 1', 'QUALIFY stands once, behind GROUP BY and HAVING and before LIMIT.'],
      ['SELECT region, turnover FROM order GROUP BY region QUALIFY turnover > 1 ORDER BY region QUALIFY turnover > 2', 'QUALIFY stands once, behind GROUP BY and HAVING and before LIMIT.'],
      ['SELECT region, sum(turnover) OVER w FROM order GROUP BY region', 'Window functions are not possible'],
      ['SELECT region, avg(turnover) FROM (SELECT region, turnover FROM order GROUP BY region)', 'has another value in each line'],
      ['SELECT avg(t) FROM (SELECT region, turnover FROM order GROUP BY region)', 'The SELECT inside has no column "t". It has region, turnover.'],
      ['SELECT avg(turnover) FROM (SELECT region, turnover FROM order GROUP BY region) WHERE region LIKE \'D%\'', 'A condition about a day or a part of a name stands in WHERE, before GROUP BY: in the SELECT inside'],
      ['SELECT region, avg(turnover) FROM (SELECT region, turnover FROM order GROUP BY region) GROUP BY region', 'Joins, groups and the order stand inside'],
      ['SELECT avg(x) FROM (SELECT avg(turnover) AS x FROM (SELECT region, turnover FROM order GROUP BY region))', 'The SELECT inside gives one line already'],
      ['SELECT avg(turnover) FROM (SELECT turnover FROM (SELECT turnover FROM (SELECT turnover FROM (SELECT region, turnover FROM order GROUP BY region))))', 'at most three around one'],
      ['SELECT avg(turnover) FROM (SELECT region, turnover FROM order GROUP BY region', 'The SELECT inside of the query has no end.'],
      ['SELECT percentile_cont(90) WITHIN GROUP (ORDER BY turnover) FROM (SELECT region, turnover FROM order GROUP BY region)', '90 of a hundred is 0.9. Write percentile_cont(0.9) WITHIN GROUP'],
      ["SELECT avg(turnover) FILTER (WHERE region LIKE 'D%') FROM (SELECT region, turnover FROM order GROUP BY region)", 'Lines are chosen by numbers'],
      ["SELECT avg(CASE WHEN turnover > 3 THEN turnover ELSE 0 END) FROM (SELECT region, turnover FROM order GROUP BY region)", 'Around another SELECT stand sum, avg'],
      ['WITH a AS (SELECT region, turnover FROM order GROUP BY region), b AS (SELECT turnover FROM order) SELECT avg(turnover) FROM a', 'Two SELECTs never stand beside each other'],
      ['WITH a AS (SELECT region, turnover FROM order GROUP BY region) SELECT avg(turnover) FROM a JOIN a ON TRUE', 'Joins, groups and the order stand inside'],
    ] as const) expect([query, no(query)]).toEqual([query, expect.stringContaining(words)])
  })
  test('whoever does not work on the lines is never given such a question', () => {
    for (const query of ['SELECT region, 100 * turnover / sum(turnover) OVER () FROM order GROUP BY region', 'SELECT avg(turnover) FROM (SELECT region, turnover FROM order GROUP BY region)', 'SELECT median(net_amount) FROM order']) {
      expect([query, checkQuestion(query, ASKABLE, { today: TODAY, limit: 1000 }).ok]).toEqual([query, false])
    }
    // and another question is the same with it and without it
    const plain = 'SELECT region, turnover FROM order GROUP BY region ORDER BY 2 DESC LIMIT 3'
    expect(check(plain)).toEqual(checkQuestion(plain, ASKABLE, { today: TODAY, limit: 1000 }))
    expect(worked(plain, [['DE', '1']], ASKABLE, true)).toEqual({ question: of(plain), rows: [['DE', '1']], more: true, notes: [] })
  })
})

test('what is said beside the lines fits what came out', () => {
  const { question, rows: shown, more } = worked('SELECT region, 100 * turnover / sum(turnover) OVER () AS share FROM order GROUP BY region', [['AT', '1'], ['CH', '4'], ['DE', '5']])
  // shares are not added up, and no total says 100
  expect(factsOf(question, shown, more).filter((fact) => /total|sum/i.test(fact))).toEqual([])
  const one = worked("SELECT avg(turnover) AS a FROM (SELECT date_trunc('month', order_day) AS month, turnover FROM order WHERE during('2026') GROUP BY 1)", [['2026-01', '1']])
  expect([factsOf(one.question, one.rows, one.more), one.notes]).toEqual([['"2026" is 2026-01-01 to 2026-12-31.'], ['Worked out of 1 line, one for each "month".']])
})

test('a line that nobody sees can stand for what may be shown and is no group, such as each order', () => {
  const EACH = 'SELECT order_no, turnover FROM order GROUP BY order_no'
  expect(no(EACH)).toContain('Nothing may be grouped by "order_no"')
  expect(no(`SELECT median(turnover) AS middle, max(turnover) AS most, count(*) AS n FROM (${EACH})`)).toBe('asked')
  const { rows, notes } = worked(`SELECT median(turnover) AS middle, count(*) AS n FROM (${EACH})`, [['A', '10'], ['B', '30'], ['C', '1000']])
  expect([rows, notes]).toEqual([[['30', '3']], ['Worked out of 3 lines, one for each "Order number".']])
  // what may not even be shown stays away
  expect(no('SELECT count(*) FROM (SELECT bank_account, turnover FROM order GROUP BY bank_account)')).toContain('bank_account')
})

test('an average of one line is that line', () => {
  const MONTHS = "SELECT avg(turnover) FROM (SELECT date_trunc('month', order_day) AS month, turnover FROM order GROUP BY 1)"
  const notesOf = (lines: Lines, query = MONTHS) => worked(query, lines).notes
  expect([ofOneLine(MONTHS, notesOf([['2026-12', '5']])), ofOneLine(MONTHS, notesOf([['2026-11', '5'], ['2026-12', '5']])), ofOneLine(MONTHS, [])]).toEqual([true, false, false])
  const MOST = MONTHS.replace('avg', 'max')
  expect(ofOneLine(MOST, notesOf([['2026-12', '5']], MOST))).toBe(false)
})

test('who asks for the largest or the middle order in another way is told this one', () => {
  const WAY = (how: string) => `SELECT ${how}(turnover) FROM (SELECT order_no, turnover FROM order GROUP BY order_no)`
  for (const how of ['max', 'min', 'avg', 'median']) expect([how, no(`SELECT ${how}(turnover) FROM order`, ALL)]).toEqual([how, expect.stringContaining(`${WAY(how)}, with the WHERE inside.`)])
  for (const how of ['max', 'median']) expect([how, no(`SELECT ${how}(turnover) FROM order`)]).toEqual([how, expect.stringContaining(`${WAY(how)}, with the WHERE inside.`)])
  expect(no('SELECT order_no, turnover FROM order ORDER BY turnover DESC LIMIT 1')).toContain('For one number out of all of them it may: SELECT max(turnover) FROM (SELECT order.order_no, turnover FROM … GROUP BY order.order_no)')
  for (const how of ['max', 'median']) expect([how, no(`SELECT ${how}(net_amount) FROM order`, ALL)]).toEqual([how, expect.stringContaining(`Of each one by itself: ${WAY(how)}, with the WHERE inside`)])
  for (const how of ['max', 'median']) expect([how, no(WAY(how)), no(WAY(how), ALL)]).toEqual([how, 'asked', 'asked'])
  // one currency alone is no answer about all orders, and whoever reads it hears so
  expect(of("SELECT median(net_amount) FROM order WHERE currency = 'EUR'", ALL).notes).toContain('Only amounts in EUR count here, and what "Orders" has in another currency is left out. turnover (Turnover) has all of them, changed into EUR.')
})

test('who asks each line for its own part of itself hears of the sum of all lines, and only where that can be asked', () => {
  const OWN = "SELECT region, 100 * turnover FILTER (WHERE region = 'DE') / turnover AS share FROM order GROUP BY region"
  expect(no(OWN)).toContain('divide by the sum of all lines: 100 * turnover / sum(turnover) OVER ().')
  expect(no('SELECT region, 100 * turnover / turnover FILTER (WHERE TRUE) AS share FROM order GROUP BY region')).toContain('write 100 * turnover / sum(turnover) OVER () beside GROUP BY.')
  const plain = checkQuestion(OWN, ASKABLE, { today: TODAY, limit: 1000 })
  expect(plain.ok ? [] : plain.problems.map(({ message }) => [message.includes('each in a column of its own'), message.includes('OVER')])).toEqual([[true, false]])
})
