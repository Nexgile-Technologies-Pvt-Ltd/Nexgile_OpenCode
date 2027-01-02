/** A company whose year does not begin in January: the days of each of its years and quarters, how they are called, and what an agent hears where nobody has said it. */
import { describe, expect, test } from 'bun:test'
import { MapWordSchema } from '../../schema/words.ts'
import { speaksOfYear } from '../business-year.ts'
import { askableOf, type Askable, type BusinessYear, checkQuestion, factsOf, periodOf, type SaidYear, tellTables, tellYear, whyNoYear, yearOf } from '../index.ts'
import { asked, FIGURES, read, refused, said, TABLES } from './world.ts'

const OCTOBER: BusinessYear = { begins: 10, calledAfter: 'end' }
const TODAY = '2027-01-02'
const days = (words: string, year: BusinessYear | null = OCTOBER, today = TODAY) => { const found = periodOf(words, today, year); return found && `${found.from} ${found.to}` }
const word = (id: string, title: string, begins_in: number, called_after?: 'start' | 'end', more: object = {}) => ({ title, business_year: { begins_in, ...(called_after && { called_after }) }, state: 'approved' as const, valid: { from: '2020-01-01', until: null }, id, ...more })
const withWords = (...words: Array<ReturnType<typeof word>>): Askable => askableOf({ ...FIGURES, words: Object.fromEntries(words.map(({ id, ...one }) => [id, one])) } as Parameters<typeof askableOf>[0], TABLES, TODAY)
const YEAR = withWords(word('business-year', 'Geschäftsjahr', 10, 'end'))

describe('the days of a business year', () => {
  test('of this one, the one before and the one after, as far as today, and a year before', () => {
    for (const [words, wanted] of [
      ['this business year', '2026-10-01 2027-09-30'], ['last business year', '2025-10-01 2026-09-30'], ['next business year', '2027-10-01 2028-09-30'], ['last 2 business years', '2024-10-01 2026-09-30'],
      ['this business year to date', '2026-10-01 2027-01-02'], ['last business year to date', '2025-10-01 2026-01-02'], ['this business year to date, a year before', '2025-10-01 2026-01-02'],
      ['last business year, a business year before', '2024-10-01 2025-09-30'], ['this business quarter', '2027-01-01 2027-03-31'], ['last business quarter', '2026-10-01 2026-12-31'],
      ['last 2 business quarters', '2026-07-01 2026-12-31'], ['this business year q1', '2026-10-01 2026-12-31'], ['last business year, q4', '2026-07-01 2026-09-30'],
    ] as const) expect([words, days(words)]).toEqual([words, wanted])
  })

  test('one by its name, with both numbers or with the one after which people call it', () => {
    for (const words of ['business year 2025/26', 'business year 2025/2026', 'Business Year 2025-26', 'fiscal year 2025/26', 'financial_year 2025/26', 'FY25/26', 'FY 2025/26', 'business year 2026', 'FY26', 'fy 2026', 'FY2026']) expect([words, days(words)]).toEqual([words, '2025-10-01 2026-09-30'])
    for (const words of ['business year 2025/26 q2', 'business year 2026, Q2', 'FY26 Q2', 'FY26-Q2', 'Q2 FY26', 'q2 of the fiscal year 2026', 'business year 2025/26 q2 to business year 2025/26 q2']) expect([words, days(words)]).toEqual([words, '2026-01-01 2026-03-31'])
    expect(days('business year 2026', { begins: 4, calledAfter: 'start' })).toBe('2026-04-01 2027-03-31')
    expect(days('business year 1999/00')).toBe('1999-10-01 2000-09-30')
    // where it is the year of the calendar, it has one number
    const calendar: BusinessYear = { begins: 1, calledAfter: null }
    expect([days('FY26', calendar), days('FY25/26', calendar), days('this business quarter', calendar)]).toEqual(['2026-01-01 2026-12-31', null, '2027-01-01 2027-03-31'])
  })

  test('words that name none, and words in which one of the two would be a year of the calendar', () => {
    for (const words of ['business year', 'business year 2025/27', 'business year 2025/26 q5', 'last business month', 'this 2 business years', 'next business year to date', 'business year 2025 to 2026', '2025 to business year 2026', 'business year 2025/26 to q3', 'FY', 'FY123']) expect([words, days(words)]).toEqual([words, null])
    // without the year of the company nobody knows them, and every other word stays what it was
    expect([days('this business year', null), days('FY26', null), days('this year', null), days('this year'), days('last quarter'), days('2026')]).toEqual([null, null, '2027-01-01 2027-12-31', '2027-01-01 2027-12-31', '2026-10-01 2026-12-31', '2026-01-01 2026-12-31'])
  })

  test('each month in which a year can begin, on every day of four years: today lies in this one, the years follow on each other, and four quarters are one', () => {
    const DAY = 86_400_000
    const iso = (at: number) => new Date(at).toISOString().slice(0, 10)
    for (let begins = 1; begins <= 12; begins++) {
      const year: BusinessYear = { begins, calledAfter: 'start' }
      for (let at = Date.UTC(2026, 0, 1); at < Date.UTC(2030, 0, 1); at += 5 * DAY) {
        const today = iso(at)
        const [before, now, after] = ['last business year', 'this business year', 'next business year'].map((words) => periodOf(words, today, year)!)
        const first = today.slice(5, 7) < String(begins).padStart(2, '0') ? Number(today.slice(0, 4)) - 1 : Number(today.slice(0, 4))
        expect(now).toEqual({ from: iso(Date.UTC(first, begins - 1, 1)), to: iso(Date.UTC(first + 1, begins - 1, 1) - DAY) })
        expect([iso(Date.parse(before!.to) + DAY), iso(Date.parse(now!.to) + DAY)]).toEqual([now!.from, after!.from])
        expect(periodOf(`business year ${first}`, today, year)).toEqual(now!)
        expect(periodOf(`business year ${first + 1}`, today, { begins, calledAfter: 'end' })).toEqual(begins === 1 ? after! : now!)
        const quarters = [1, 2, 3, 4].map((quarter) => periodOf(`this business year q${quarter}`, today, year)!)
        expect([quarters[0]!.from, quarters[3]!.to]).toEqual([now!.from, now!.to])
        for (const [index, quarter] of quarters.slice(1).entries()) expect(quarter.from).toBe(iso(Date.parse(quarters[index]!.to) + DAY))
        expect(quarters.filter(({ from, to }) => from <= today && today <= to)).toEqual([periodOf('this business quarter', today, year)!])
      }
    }
  })
})

describe('what the map says', () => {
  test('a word says it, and it stands for nothing else', () => {
    const entry = { id: 'business-year', title: 'Geschäftsjahr', description: 'From 1 October to 30 September.', business_year: { begins_in: 10, called_after: 'end' }, valid: { from: '2020-01-01', until: null }, owner: 'role:finance-head', source: { kind: 'document', ref: 'The rules of the company, page 2' } }
    expect(MapWordSchema.safeParse({ ...entry, state: 'draft' }).error?.issues ?? []).toEqual([])
    const wrong = (more: object) => MapWordSchema.safeParse({ ...entry, state: 'draft', ...more }).error?.issues.map(({ path }) => path.join('.'))
    expect([wrong({ stands_for: { number: 'turnover' } }), wrong({ business_year: { begins_in: 13 } }), wrong({ business_year: { begins_in: 0 } }), wrong({ business_year: {} }), wrong({ business_year: { begins_in: 4, called_after: 'middle' } })]).toEqual([['stands_for'], ['business_year.begins_in'], ['business_year.begins_in'], ['business_year.begins_in'], ['business_year.called_after']])
  })

  test('two words that say the same are one, and two that do not are none', () => {
    const one = (begins: number, calledAfter: SaidYear['calledAfter'] = null): SaidYear => ({ id: 'a', title: 'A', begins, calledAfter })
    expect([yearOf(), yearOf([]), yearOf([one(10)]), yearOf([one(10), one(10, 'end')]), yearOf([one(10, 'start'), one(10, 'end')]), yearOf([one(10), one(4)])]).toEqual([null, null, { begins: 10, calledAfter: null }, { begins: 10, calledAfter: 'end' }, null, null])
  })

  test('a word that nobody has approved, or that no longer holds, says nothing', () => {
    const words = [word('old', 'Old year', 4, 'end', { valid: { from: '2020-01-01', until: '2025-12-31' } }), word('draft', 'Draft year', 7, 'end', { state: 'draft' })]
    expect(withWords(...words).businessYears).toBeUndefined()
    expect(asked("SELECT turnover FROM order WHERE during('this business year')", withWords(...words, word('now', 'New year', 2)), TODAY).used.periods).toEqual([{ words: 'this business year', field: 't0.order_day', from: '2026-02-01', to: '2027-01-31' }])
  })
})

describe('a question about it', () => {
  test('the program puts the days in, names them in the answer, and says on which word they rest', () => {
    const question = asked("SELECT turnover FROM order WHERE during('this business year to date')", YEAR, TODAY)
    expect(read(question.where)).toContain('((t0.order_day >= 2026-10-01) and (t0.order_day <= 2027-01-02))')
    expect(question.used.words).toEqual(['business-year'])
    expect(factsOf(question, [['1200.00']], false)).toContain('"this business year to date" is 2026-10-01 to 2027-01-02.')
    expect(asked("SELECT turnover FROM order WHERE during('this year')", YEAR, TODAY).used).not.toHaveProperty('words')
  })

  test('beside each other, in a condition over sums, and in groups of its own', () => {
    const two = asked("SELECT turnover FILTER (WHERE during('this business year to date')) AS now, turnover FILTER (WHERE during('last business year to date')) AS before FROM order", YEAR, TODAY)
    expect(two.used.periods.map(({ from, to }) => `${from} ${to}`)).toEqual(['2026-10-01 2027-01-02', '2025-10-01 2026-01-02'])
    const first = asked("SELECT customer.name, count(*) AS n FROM order JOIN customer ON order.customer = customer.customer_no GROUP BY customer.name HAVING during(min(order_day), 'this business year')", YEAR, TODAY)
    expect([read(first.having).includes(String((Date.parse('2026-10-01') - Date.parse('1900-01-01')) / 86_400_000)), first.used.words]).toEqual([true, ['business-year']])
    const groups = asked("SELECT CASE WHEN during(order_day, 'business year 2025/26') THEN '2025/26' ELSE 'before' END AS year, turnover FROM order GROUP BY 1", YEAR, TODAY)
    expect(groups.used.words).toEqual(['business-year'])
  })

  test('the months of two business years, each against the same one before', () => {
    const question = asked("SELECT date_trunc('month', order_day) AS month, turnover FROM order WHERE during('this business year to date', 'last business year to date') GROUP BY 1", YEAR, '2026-12-31')
    const facts = factsOf(question, [['2025-10', '100.00'], ['2025-11', '100.00'], ['2025-12', '100.00'], ['2026-10', '150.00'], ['2026-11', '150.00'], ['2026-12', '150.00']], false).join('\n')
    expect(facts).toContain('450.00 EUR in "this business year to date", 300.00 EUR in "last business year to date". That is 150.00 EUR more, ')
  })

  test('split by its quarters, the answer says which one of the calendar is which', () => {
    const notes = (query: string, askable = YEAR) => asked(query, askable, TODAY).notes.join('\n')
    expect(notes("SELECT date_trunc('quarter', order_day) AS q, turnover FROM order WHERE during('last business year') GROUP BY 1")).toContain('The business year 2025/26 begins in October: 2025-Q4 is its quarter 1, 2026-Q1 is its quarter 2, 2026-Q2 is its quarter 3, 2026-Q3 is its quarter 4.')
    expect(notes("SELECT date_trunc('year', order_day) AS y, turnover FROM order WHERE during('last 2 business years') GROUP BY 1")).toContain('The lines are split by years of the calendar, and the business year of the company begins in October, so these are not its years.')
    expect(notes("SELECT date_trunc('month', order_day) AS m, turnover FROM order WHERE during('last business year') GROUP BY 1")).not.toContain('business year')
    // its quarters are those of the calendar there, and nobody has to hear of it
    expect(notes("SELECT turnover FROM order WHERE during('last quarter')")).not.toContain('calendar')
    const february = withWords(word('fy', 'Fiscal year', 2))
    expect(notes("SELECT turnover FROM order WHERE during('last quarter')", february)).toContain('"last quarter" is counted by the calendar here. The business year of the company begins in February, and by that it would be 2026-08-01 to 2026-10-31.')
    expect(notes("SELECT date_trunc('quarter', order_day) AS q, turnover FROM order WHERE during('last business year') GROUP BY 1", february)).toContain('so these are not its quarters')
    expect(notes("SELECT turnover FROM order WHERE during('2026-Q3')", february)).not.toContain('counted by the calendar')
  })

  test('nobody can split by it, and hears what to write', () => {
    for (const unit of ['business year', 'fiscal_year', 'business quarter']) expect(said(`SELECT date_trunc('${unit}', order_day) AS y, turnover FROM order GROUP BY 1`, YEAR).join()).toContain('Lines cannot be split by the business year.')
  })

  test('where nobody has said it, or two words say different things, or a name can be two years, nothing is guessed', () => {
    const why = (query: string, askable?: Askable) => refused(query, askable, TODAY).map(({ code, message }) => `${code}: ${message}`).join()
    const QUERY = "SELECT turnover FROM order WHERE during('this fiscal year')"
    expect(why(QUERY)).toContain('bad_date: The map does not say when the business year of the company begins, so nobody knows these days. Ask the person from when to when it goes')
    expect(why("SELECT customer.name, count(*) AS n FROM order JOIN customer ON order.customer = customer.customer_no GROUP BY customer.name HAVING during(min(order_day), 'this fiscal year')")).toContain('The map does not say when the business year')
    const both = withWords(word('gj', 'Geschäftsjahr', 10), word('fy', 'Fiscal year', 4, 'end'))
    expect(why(QUERY, both)).toContain('The words of the map say different things about the business year: "Geschäftsjahr" says that it begins in October, and "Fiscal year" says that it begins in April and is called after the year in which it ends. Ask the person')
    expect(why("SELECT turnover FROM order WHERE during('FY26')", withWords(word('gj', 'Geschäftsjahr', 10)))).toContain("This can be the business year 2025/26 (2025-10-01 to 2026-09-30) or 2026/27 (2026-10-01 to 2027-09-30): the map does not say whether a year is called after the one in which it begins or the one in which it ends. Write 'business year 2025/26' or 'business year 2026/27'")
    // one that is no year in any company is a mistake of another kind
    expect([whyNoYear('business year 2025/27', TODAY), whyNoYear('this year', TODAY), whyNoYear('business year 2025/27', TODAY, YEAR.businessYears)]).toEqual([null, null, null])
    expect(why("SELECT turnover FROM order WHERE during('business year 2025/27')", YEAR)).toContain('Nobody knows which days')
  })
})

describe('what an agent is told', () => {
  test('the year of the company where the map says it, and else only when somebody speaks of one', () => {
    const told = (askable: Askable, ...words: string[]) => tellTables(askable, words).text
    expect(told(YEAR, 'Umsatz pro Region')).toContain('"Geschäftsjahr": the business year of the company goes from the first of October to the end of September.')
    expect(told(YEAR, 'Umsatz pro Region')).toContain("'Business year 2026' is the one that ends in 2026.")
    const silent = withWords()
    expect(told(silent, 'Umsatz pro Region')).not.toContain('business year')
    expect(told(silent, 'Und im Geschäftsjahr 2025/26?')).toContain('The map does not say when the business year of the company begins. When the person speaks of a business, fiscal or financial year, ask them')
    expect(tellYear([{ id: 'a', title: 'Fiscal year', begins: 1, calledAfter: null }])).toBe('"Fiscal year": the business year of the company is the year of the calendar.')
  })

  test('the words for it in the languages of the product, and words that only look like it', () => {
    for (const text of ['Umsatz im Geschäftsjahr 2025/26', 'des letzten Geschäftsjahres', 'GJ25', 'turnover FY26', 'this fiscal year', 'the financial years', "l'exercice 2025", "l'année fiscale", 'año fiscal', 'del ejercicio 2025', 'anno fiscale', "dell'esercizio contabile", 'ano fiscal', 'exercício social', 'het boekjaar', 'w roku obrotowym', 'rok fiskalny', 'az üzleti évben', 'a pénzügyi év', '2025年度の売上', '今年度', '이번 회계연도', '上一财年', '会计年度']) expect([text, speaksOfYear(text)]).toEqual([text, true])
    for (const text of ['Umsatz dieses Jahr', 'turnover last year', 'exercice de sécurité', 'in the years of our business', 'ejercicio físico', 'Geschäftspartner', 'codice fiscale', 'rok kalendarzowy', '']) expect([text, speaksOfYear(text)]).toEqual([text, false])
  })
  test('as people say it in Japan, in Hindi, in Arabic and for the last one', () => {
    for (const text of [
      '今期の売上', '来期の予算', '2026年3月期', '通期の売上', '前期の売上', '上期は', 'last FY', 'FY26', 'वित्तीय वर्ष 2026', 'इस वित्त वर्ष', 'العام المالي', 'للسنة المالية 2026', 'dernier exercice', 'ejercicio anterior', 'scorso esercizio',
      'neste exercício', 'tax year 2026',
    ]) expect([text, speaksOfYear(text)]).toEqual([text, true])
    for (const text of [
      '今期待できる', '長期の契約', '期限切れ', '12月期間限定', '定期注文', 'Fyn', 'وزير المالية', 'تقرير مالي', 'exercice physique', 'ejercicio', 'l’esercizio commerciale', '今四半期', '今年の売上',
    ]) expect([text, speaksOfYear(text)]).toEqual([text, false])
  })

  test('every example in what it is told can be asked', () => {
    const examples = [...tellYear(YEAR.businessYears).matchAll(/'([^']*(?:business year|quarter|this year)[^']*)'/gi)].map(([, words]) => words!).filter((words) => words !== 'business')
    expect(examples.length).toBeGreaterThan(7)
    for (const words of examples) expect([words, checkQuestion(`SELECT turnover FROM order WHERE during('${words}')`, YEAR, { today: TODAY, limit: 1 }).ok]).toEqual([words, true])
  })
})
