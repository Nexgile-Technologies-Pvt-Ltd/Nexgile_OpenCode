/** Queries about numbers over several sources, from the text to the lines of the answer, over the small rows of `work-out.test.ts`, each held against what somebody counts by hand. */
import { describe, expect, test } from 'bun:test'
import { askableOf, checkQuestion, type CheckedQuestion } from '@nexgile/agent-spec/asked'
import { company, number } from './company.ts'
import { rows } from './few-rows.ts'
import { Memory, type Rows } from './memory.ts'
import { answerOf, type AcrossQuestion, workOut } from '../index.ts'

const isAcross = (question: CheckedQuestion): question is AcrossQuestion => question.across !== undefined
function checkedHere(query: string, map = company(), limit = 500): { question: AcrossQuestion } {
  const askable = askableOf({ ...map, examples: {} }, Object.keys(map.objects), () => true, ['sales'], { things: Object.keys(map.things), connections: ['crm', 'erp', 'support', 'warehouse'] })
  const found = checkQuestion(query, askable, { today: '2026-12-31', limit })
  if (!found.ok) throw new Error(found.problems.map(({ message }) => message).join('\n'))
  const { question } = found
  if (!isAcross(question)) throw new Error('This is an ordinary question.')
  return { question }
}
async function ask(query: string, { map = company(), rows: own = rows(), limit = 500, letters = null }: { map?: ReturnType<typeof company>; rows?: Rows; limit?: number; letters?: string | null } = {}) {
  const { question } = checkedHere(query, map, limit)
  const memory = new Memory(map, own)
  const worked = await workOut(question.across.asked.map((one) => one.number), question.across.asked.map(({ wanted }) => wanted), memory)
  const { columns, rows: lines, more, notes } = answerOf(question, worked, { number: (id) => map.numbers[id]!.title, object: (id) => map.objects[id]!.title }, letters)
  return { titles: columns.map(({ title }) => title), lines: lines.map((line) => line.map((value) => value ?? '-').join(' | ')), more, notes, memory }
}
const lines = async (query: string, more: Parameters<typeof ask>[1] = {}): Promise<string[]> => (await ask(query, more)).lines

describe('the lines of a query', () => {
  test('are its groups, with the numbers that somebody counts by hand', async () => {
    // 100.10 + 180 + 50, 160, and 7.77 of a buyer whom the CRM does not know
    expect(await ask('SELECT c.region, turnover, orders, claims FROM customer c GROUP BY c.region')).toMatchObject({ titles: ['region', 'Turnover', 'Orders', 'Claims'], lines: ['North | 330.1 | 3 | 1', 'South | 160 | 1 | 0', '- | 7.77 | 1 | 2'], more: false })
    expect(await lines('SELECT turnover')).toEqual(['497.87'])
    expect(await lines("SELECT date_trunc('month'), claims, orders GROUP BY 1")).toEqual(['2026-10 | 1 | 2', '2026-11 | 2 | 2', '2026-12 | 1 | 1'])
    expect(await lines("SELECT turnover, channel, date_trunc('quarter') AS quarter FROM order GROUP BY quarter, channel")).toEqual(['187.77 | shop | 2026-Q4', '310.1 | web | 2026-Q4'])
  })

  test('are chosen before the sums by WHERE, and after them by HAVING', async () => {
    expect(await lines("SELECT region, turnover FROM customer WHERE region = 'North' GROUP BY region")).toEqual(['North | 330.1'])
    expect(await lines("SELECT region, turnover FROM customer c JOIN order o WHERE o.channel = 'web' GROUP BY region")).toEqual(['North | 150.1', 'South | 160'])
    expect(await lines('SELECT region, turnover FROM customer GROUP BY region HAVING turnover > 100')).toEqual(['North | 330.1', 'South | 160'])
    expect(await lines('SELECT region FROM customer GROUP BY region HAVING turnover > 100 AND NOT claims = 0')).toEqual(['North'])
    expect(await lines('SELECT region FROM customer GROUP BY region HAVING claims = 0 OR turnover < 10')).toEqual(['South', '-'])
    // the cent counts: 330.10 is not more than 330.10
    expect(await lines('SELECT region FROM customer GROUP BY region HAVING turnover > 330.10')).toEqual([])
    expect(await lines('SELECT region FROM customer GROUP BY region HAVING turnover >= 330.10')).toEqual(['North'])
  })

  test('take what is empty for different from everything, as every other question does', async () => {
    // the South has no claim, so nobody can say how many orders it has for each of them
    const map = company()
    map.numbers['orders-per-claim'] = number('orders-per-claim', { title: 'Orders for each claim', thing: 'customer', formula: 'orders / claims' })
    const query = (having: string): string => `SELECT region, orders_per_claim FROM customer GROUP BY region HAVING ${having}`
    expect(await lines(query('orders_per_claim <> 3'), { map })).toEqual(['South | -', '- | 0.5'])
    expect(await lines(query('NOT orders_per_claim = 3'), { map })).toEqual(['South | -', '- | 0.5'])
    expect(await lines(query('orders_per_claim < 3'), { map })).toEqual(['- | 0.5'])
    expect((await ask(query('orders > 0'), { map })).notes).toEqual(['"Orders for each claim" has no number in 1 of these 3 lines, because it is divided by something that is 0 there. Say so, and do not write 0.'])
  })

  test('have no percentage of a change from a loss, and say why', async () => {
    const map = company()
    map.numbers.result = number('result', { title: 'Result', thing: 'customer', formula: 'turnover - 300' })
    const change = 'SELECT region, result, 100 * (turnover - result) / result AS change FROM customer GROUP BY region'
    const { lines: found, notes } = await ask(change, { map })
    expect(found).toEqual(['North | 30.1 | 996.6777', 'South | -140 | -', '- | -292.23 | -'])
    expect(notes).toContain('"change" has no number in 2 of these 3 lines, because what it has changed from is 0 or less there, and from that nothing changes by a percentage. Say so, and do not write 0.')
    // no order and no condition takes it for a number either
    expect(await lines(`${change} HAVING 100 * (turnover - result) / result < 0`, { map })).toEqual([])
  })

  test('of the largest are never what belongs to nobody, and it says what that is', async () => {
    const { lines: found, notes } = await ask('SELECT region, turnover FROM customer GROUP BY region ORDER BY turnover LIMIT 1')
    expect(found).toEqual(['South | 160'])
    expect(notes.slice(0, 1)).toEqual([expect.stringMatching(/^What belongs to no "[^"]+" is in none of these lines: "Turnover" 7\.77 EUR\. Say so\.$/)])
    // where it is not cut off, it stands there, and nothing has to be said twice
    expect((await ask('SELECT region, turnover FROM customer GROUP BY region ORDER BY turnover DESC LIMIT 3')).notes.join()).not.toContain('belongs to no')
  })

  test('stand in the order of the query, what is empty at the end, and ties by their groups', async () => {
    expect(await lines('SELECT region, turnover FROM customer GROUP BY region ORDER BY turnover')).toEqual(['South | 160', 'North | 330.1', '- | 7.77'])
    expect(await lines('SELECT region, orders FROM customer GROUP BY region ORDER BY region DESC')).toEqual(['South | 1', 'North | 3', '- | 1'])
    expect(await lines('SELECT country, orders FROM customer GROUP BY country ORDER BY orders DESC')).toEqual(['AT | 2', 'DE | 2', 'IT | 1'])
    const map = company()
    map.numbers['orders-per-claim'] = number('orders-per-claim', { title: 'Orders for each claim', thing: 'customer', formula: 'orders / claims' })
    for (const way of ['', ' DESC']) expect((await lines(`SELECT region, orders_per_claim FROM customer GROUP BY region ORDER BY orders_per_claim${way}`, { map })).slice(-2)).toEqual(['South | -', '- | 0.5'])
  })

  test('go by the letters of a language, and not by the numbers of their signs', async () => {
    const own = rows()
    own['account']![0]!['region'] = 'Österreich'
    own['account']![1]!['region'] = 'Zürich'
    own['account']![2]!['region'] = 'osten'
    const query = 'SELECT region, orders FROM customer GROUP BY region'
    expect(await lines(query, { rows: own, letters: 'de' })).toEqual(['osten | 1', 'Österreich | 2', 'Zürich | 1', '- | 1'])
    expect(await lines(query, { rows: own })).toEqual(['Zürich | 1', 'osten | 1', 'Österreich | 2', '- | 1'])
  })

  test('end where the query says, or where nobody reads on, and the answer says that there are more', async () => {
    const query = 'SELECT region, turnover FROM customer GROUP BY region ORDER BY turnover DESC'
    expect(await ask(`${query} LIMIT 1`)).toMatchObject({ lines: ['North | 330.1'], more: true })
    expect(await ask(query, { limit: 2 })).toMatchObject({ lines: ['North | 330.1', 'South | 160'], more: true })
    expect(await ask(query, { limit: 3 })).toMatchObject({ more: false })
  })
})

describe('calculations with numbers', () => {
  test('are exact, and rounded only where somebody reads them', async () => {
    // 1/3 * 3 is 1, and not 0.99
    expect(await lines('SELECT orders / 3 * 3, round(orders / 3, 1), orders / 3, 100 * turnover / orders FROM order')).toEqual(['5 | 1.7 | 1.6667 | 9957.4'])
    expect(await lines('SELECT region, 100 * turnover FILTER (WHERE channel = \'web\') / turnover AS share FROM customer JOIN order GROUP BY region')).toEqual(['North | 45.4711', 'South | 100', '- | 0'])
    expect(await lines('SELECT turnover - turnover, -turnover, turnover * 2 FROM order')).toEqual(['0 | -497.87 | 995.74'])
  })

  test('compare two times in one line', async () => {
    const query = "SELECT turnover FILTER (WHERE during('2026-11')) AS november, turnover FILTER (WHERE during('2026-10')) AS october, november - october, 100 * (november - october) / october FROM order"
    expect(await lines(query)).toEqual(['210 | 280.1 | -70.1 | -25.0268'])
    expect(await lines("SELECT turnover FROM order WHERE during('2026-10', '2026-12')")).toEqual(['287.87'])
  })

  test('of a year that begins in November, and beside the year before', async () => {
    expect(await lines("SELECT turnover, orders WHERE during('2026-11 to 2027-10')")).toEqual(['217.77 | 3'])
    expect(await lines("SELECT orders FILTER (WHERE during('2026-11 to 2027-10')) AS now, orders FILTER (WHERE during('2025-11 to 2026-10')) AS before, now - before FROM order")).toEqual(['3 | 2 | 1'])
  })

  test('are a percent of percents and an average of everything, and not one of the values that stand there', async () => {
    const map = company()
    map.numbers.cancelled = number('cancelled', { title: 'Cancelled', thing: 'order', formula: '100 * count(state == "cancelled") / count()', day: 'ordered_on' })
    map.numbers.online = number('online', { title: 'Online', thing: 'order', formula: '100 * count(channel == "web") / count()', day: 'ordered_on' })
    map.numbers['of-both'] = number('of-both', { title: 'Of both', thing: 'order', formula: '100 * cancelled / online' })
    map.numbers['average-order'] = number('average-order', { title: 'Average order', thing: 'order', formula: 'average(net_amount)', where: 'currency == "EUR"', day: 'ordered_on', unit: 'EUR' })
    // one of six is cancelled and four of six came over the web: a quarter, whatever the groups say. Euros are shown in cents: 524.995 and 289.465
    expect(await lines('SELECT cancelled, online, of_both FROM order', { map })).toEqual(['16.6667 | 66.6667 | 25'])
    expect(await lines("SELECT date_trunc('month'), of_both, average_order FROM order GROUP BY 1", { map })).toEqual(['2026-10 | 0 | 100.1', '2026-11 | 33.3333 | 525', '2026-12 | - | 7.77'])
    expect(await lines('SELECT average_order FROM order', { map })).toEqual(['289.47'])
  })

  test('have a customer who moved in July where the CRM says today', async () => {
    const own = rows()
    own.account![0]!.region = 'South'
    expect(await lines('SELECT c.region, orders FROM customer c GROUP BY c.region', { rows: own })).toEqual(['North | 1', 'South | 3', '- | 1'])
  })

  test('with nothing are nothing, with the reason, and never 0', async () => {
    const map = company()
    map.numbers['average-order'] = number('average-order', { title: 'Average order', thing: 'order', formula: 'average(weight)', day: 'ordered_on' })
    const { lines: found, notes } = await ask('SELECT average_order, average_order + 1, orders / (orders - 5), orders FROM order', { map })
    expect(found).toEqual(['- | - | - | 5'])
    expect(notes).toEqual([
      '"Average order" has no number, because nothing is there that counts. Say so, and do not write 0.', expect.stringContaining('because nothing is there that counts'), expect.stringContaining('because it is divided by something that is 0 there'),
    ])
  })
})

describe('many lines', () => {
  test('are put in their order by values that are worked out once for each of them', async () => {
    const { question } = checkedHere('SELECT region, turnover FROM customer GROUP BY region ORDER BY turnover * 2 DESC')
    let looks = 0
    const many = Array.from({ length: 2_000 }, (_, at) => {
      const value = { value: { over: BigInt((at * 7_919) % 2_003), under: 1n }, why: null }
      return { keys: [`Region ${at}`], sums: [], get values() { looks++; return [value] } }
    })
    const { rows: found } = answerOf(question, { lines: many, changed: [], begins: [] }, { number: (id) => id, object: (id) => id })
    expect(found.map(([, turnover]) => Number(turnover))).toEqual(many.map((_, at) => (at * 7_919) % 2_003).sort((a, b) => b - a).slice(0, 500))
    // and once more for each of the 500 that are shown, for the number and for the reason of an empty one
    expect(looks).toBeLessThan(2_000 + 3 * 500)
  })
})

describe('the answer says', () => {
  test('which amounts were changed, and with which rates', async () => {
    expect((await ask('SELECT turnover')).notes).toEqual(['Amounts in USD were changed into EUR with the rates of "Rates".'])
    expect((await ask('SELECT orders')).notes).toEqual([])
    // once, also where two columns have it
    expect((await ask("SELECT turnover, turnover FILTER (WHERE during('2026')) FROM order")).notes).toHaveLength(1)
  })

  test('since when a source has something, so that nobody takes half a year for a whole one', async () => {
    const own = rows()
    own['letter'] = own['letter']!.map((one) => ({ ...one, written_at: '2026-11-15 10:00' }))
    const { lines: found, notes } = await ask("SELECT date_trunc('month'), claims, orders GROUP BY 1", { rows: own })
    expect(found).toEqual(['2026-10 | - | 2', '2026-11 | 3 | 2', '2026-12 | 0 | 1'])
    expect(notes).toEqual([
      '"Claims" has no number in 1 of these 3 lines, because one of its sources has nothing of that time yet, and that is not 0. Say so, and do not write 0.',
      'The first row of "Claims" is of 2026-11-15. Before that day nothing is known of it, so a part of the time that was asked about is missing in this number. Say so.',
    ])
  })

  test('nothing of a source twice: each sum goes through its table once', async () => {
    const { memory } = await ask("SELECT region, claims, orders, 1000 * claims / orders AS mine, claims_per_thousand FROM customer WHERE during('2026') GROUP BY region HAVING orders > 0 ORDER BY claims")
    expect(memory.asked.map(({ object }) => object).sort()).toEqual(['letter', 'order'])
  })
})

describe('a number that looks back from a day', () => {
  const map = () => {
    const all = company()
    all.numbers['active-buyers'] = number('active-buyers', { title: 'Active buyers', thing: 'order', formula: 'count_different(buyer_no)', where: 'state != "cancelled"', day: 'ordered_on', looks_back: '30 days' })
    all.numbers['turnover-back'] = number('turnover-back', { title: 'Turnover of two months', thing: 'order', formula: 'sum(net_amount)', where: 'state != "cancelled"', unit: 'EUR', day: 'ordered_on', rates: { object: 'rate' }, looks_back: '2 months' })
    all.numbers['orders-each'] = number('orders-each', { title: 'Orders for each active buyer', thing: 'customer', formula: 'orders / active_buyers' })
    return all
  }
  /** Counted by hand out of the rows, in another way: each day by itself. */
  const buyersUpTo = (to: string, back: number): number => {
    const from = new Date(Date.parse(to) - (back - 1) * 86_400_000).toISOString().slice(0, 10)
    return new Set(rows().order!.filter((one) => one.state !== 'cancelled' && one.ordered_on! >= from && one.ordered_on! <= to).map((one) => one.buyer_no)).size
  }
  test('counts them for the day that is asked for, and for none as of today', async () => {
    for (const to of ['2026-10-31', '2026-11-15', '2026-12-31']) expect([to, await lines(`SELECT active_buyers WHERE during('${to}')`, { map: map() })]).toEqual([to, [String(buyersUpTo(to, 30))]])
    expect(await lines('SELECT active_buyers', { map: map() })).toEqual([String(buyersUpTo('2026-12-31', 30))])
  })
  test('has a line for each month, where an order counts in each month that looks back to it', async () => {
    const ends = ['2026-10-31', '2026-11-30', '2026-12-31']
    expect(await lines("SELECT date_trunc('month'), active_buyers, orders WHERE during('2026-Q4') GROUP BY 1", { map: map() })).toEqual(ends.map((to, at) => `${to.slice(0, 7)} | ${buyersUpTo(to, 30)} | ${[2, 2, 1][at]}`))
    // two months up to the end of November are October and November, in euros as ever
    const [october, november] = (await lines("SELECT date_trunc('month'), turnover WHERE during('2026-10 to 2026-11') GROUP BY 1")).map((line) => Number(line.split(' | ')[1]))
    const made = await ask("SELECT date_trunc('month'), turnover_back WHERE during('2026-11') GROUP BY 1", { map: map() })
    expect(made.lines).toEqual([`2026-11 | ${Number((october! + november!).toFixed(2))}`])
    expect(made.notes.filter((note) => note.startsWith('Amounts in'))).toHaveLength(1)
  })
  test('stands beside others in a formula, each with its own days, and split by a field', async () => {
    expect(await lines("SELECT orders_each WHERE during('2026-12')", { map: map() })).toEqual([String(1 / buyersUpTo('2026-12-31', 30))])
    const split = await lines("SELECT region, date_trunc('month'), active_buyers FROM customer WHERE during('2026-11', '2026-12') GROUP BY 1, 2", { map: map() })
    expect(split.every((line) => /^(North|South|-) \| 2026-1[12] \| \d$/.test(line))).toBeTrue()
    expect(split.reduce((sum, line) => sum + Number(line.split(' | ')[2]), 0)).toBe(buyersUpTo('2026-11-30', 30) + buyersUpTo('2026-12-31', 30))
  })
  test('has no number for a day before its source begins', async () => {
    const before = await ask("SELECT active_buyers WHERE during('2025-12-31')", { map: map() })
    expect(before.lines).toEqual(['-'])
  })
})
