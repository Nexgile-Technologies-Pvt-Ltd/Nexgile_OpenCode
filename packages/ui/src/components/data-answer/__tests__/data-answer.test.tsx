/** The card of an answer to a question about data (WIS-5): how its numbers are written, which chart shows them, what its file has, and what a chat shows for a card that is gone. */
import { describe, expect, it } from 'bun:test'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { type AnswerCard, type AnswerLook, type AnswerPoints, makeAnswer, nothingSaid } from '@nexgile/shared/databases/answer'
import { durationInWords } from '@nexgile/shared/databases/missing'
import { parseChartSpec } from '../../charts/chart-spec'
import { chartTable } from '../../charts/chart-spec'
import { renderChartSvg } from '../../charts/chart-svg'
import { Markdown } from '../../markdown/Markdown'
import { changeOf, formOf, isInTime, numberInWords, priceInWords, sizeInWords, timeOfDay, unitBeside } from '../answer-format'
import { DataAnswerEntryContext, type DataAnswerEntryProps, DataAnswerWorkedOutContext } from '../actions'
import { rowsForFile } from '../answer-file'
import { DataAnswerCard } from '../DataAnswerCard'

const LOOK: AnswerLook = { question: 'How many <b>customers</b> bought something?', unit: 'customers', period: '28 December to 3 January', dataUntil: 'today 6:00', why: 'Two shops were closed.', valueColumn: null, labelColumn: 'week', seriesColumn: null, row: 'last', checkColumn: null, checkedHow: 'from the payments', because: null }
const source = (statement: string, rows: Array<Array<string | null>>, names = ['week', 'n']) => ({ id: 'aaaaaaaaaaaa', connection: 'sales', statement, at: '2026-12-31T08:00:00.000Z', tables: ['sales.orders'], bytes: 8e8, usd: 0.004, rows: { columns: names.map((name) => ({ name, kind: 'integer' })), rows, isCut: false } })
const WEEKS = [['W 49', '3180'], ['W 50', '3240'], ['W 51', '3420'], ['W 52', '3270'], ['W 53', '2914']]
const made = (look: Partial<AnswerLook> = {}, rows: Array<Array<string | null>> = WEEKS, second: string | null = '2914'): AnswerCard => {
  const answer = makeAnswer({ look: { ...LOOK, ...look }, asked: source('SELECT 1', rows), checked: second === null ? null : source('SELECT 2', [[second]], ['n']), notes: [{ about: 'active customer', note: 'has paid', by: 'Olivia Owner' }] })
  if ('problem' in answer) throw new Error(answer.problem)
  return answer.card
}
const points = (labels: string[], values: Array<string | null>, more: AnswerPoints['series'] = []): AnswerPoints => ({ labels, series: [{ name: '', values }, ...more], isCut: false })

describe('a number', () => {
  it('is written in the language, with its unit, and keeps all its digits', () => {
    expect([numberInWords('2914', 'customers', 'en'), numberInWords('2914.5', 'EUR', 'en'), numberInWords('12.5', '%', 'en'), numberInWords('2914', null, 'de')]).toEqual(['2,914', '€2,914.50', '12.5%', '2.914'])
    expect(numberInWords('12345678901234567890', null, 'en')).toBe('12,345,678,901,234,567,890')
    expect([numberInWords('0.00123456', null, 'en'), numberInWords('3.14159', null, 'en'), numberInWords('-0.5', '%', 'en'), numberInWords('1e3', null, 'en'), numberInWords('100', 'JPY', 'en')]).toEqual(['0.00123', '3.14', '-0.5%', '1,000', '¥100'])
    expect(['customers', 'EUR', '%', 'SQL', 'XYZ', null].map((unit) => unitBeside(unit, 'en'))).toEqual(['customers', null, null, 'SQL', 'XYZ', null])
    expect([sizeInWords(8e8, 'en'), sizeInWords(999, 'en'), priceInWords(0.004, 'en'), priceInWords(12.5, 'en'), priceInWords(0, 'en')]).toEqual(['800 MB', '999 bytes', '$0.004', '$12.50', '$0.00'])
  })
  it('says how it changed: in percent, in points for a percentage, and in words from zero', () => {
    const of = (value: string, before: string, unit: string | null = null) => { const [now, then] = [Number(value), Number(before)]; return changeOf({ value, unit, change: { value: before, label: 'W 52', percent: then === 0 ? null : Math.round(((now - then) / Math.abs(then)) * 1_000) / 10 } }, 'en') }
    expect(of('2914', '3270')).toEqual({ key: 'dataAnswer.change.less', values: { label: 'W 52', value: '3,270', percent: '11%' } })
    expect(of('103', '100')!.values.percent).toBe('3%')
    expect(of('103.4', '100')).toMatchObject({ key: 'dataAnswer.change.more', values: { percent: '3.4%' } })
    expect(of('5', '0')!.key).toBe('dataAnswer.change.before')
    expect(of('5', '5')!.key).toBe('dataAnswer.change.same')
    expect(of('100001', '100000')!.key).toBe('dataAnswer.change.almost')
    expect(of('12.5', '10', '%')).toMatchObject({ key: 'dataAnswer.change.pointsMore', values: { points: '2.5' } })
    expect(changeOf({ value: null, unit: null, change: null }, 'en')).toBeNull()
  })
})

describe('the chart', () => {
  const many = (count: number, name = (n: number) => `Country ${n}`) => points(Array.from({ length: count }, (_, n) => name(n)), Array.from({ length: count }, (_, n) => String(n)))
  it('has columns where they fit, a line for a long time, and one bar under the other for 60 groups', () => {
    const five = points(['W 49', 'W 50', 'W 51', 'W 52', 'W 53'], ['1', '2', null, '4', '5'])
    expect(formOf(five, 'last', 600, ['1', '2', '–', '4', '5'])).toBe('columns')
    expect(formOf(five, 'last', 150, ['1', '2', '–', '4', '5'])).toBe('bars')
    expect(formOf(points(['a', 'b'], ['-1', '2']), 'all', 600, ['-1', '2'])).toBe('bars')
    expect(formOf(many(60), 'all', 600, [])).toBe('bars')
    expect(formOf(many(60, (n) => `2026-01-${String(n % 28 + 1).padStart(2, '0')}`), 'all', 600, [])).toBe('line')
    expect(formOf(many(60), 'last', 600, [])).toBe('line')
    expect(formOf(points(['a'], ['1'], [{ name: 'x', values: ['1'] }]), 'all', 600, [])).toBe('several')
    expect([isInTime(points(['W 1', 'W 2'], ['1', '2']), 'all'), isInTime(points(['2026-01', '2026-02'], ['1', '2']), 'all'), isInTime(points(['Wales', 'Kent'], ['1', '2']), 'all'), isInTime(points(['W 1'], ['1']), 'last')]).toEqual([true, true, false, false])
  })
  it('draws nothing where nothing is known, and no zero', () => {
    const spec = { ...parseChartSpec({ kind: 'line', labels: ['a', 'b', 'c', 'd'], series: [{ name: 'x', values: [5, 0, 6, 7] }] }) }
    spec.series[0]!.gaps = [1]
    const box = { x: 0, y: 0, w: 400, h: 200 }
    const style = { fontFamily: 'Arial', fontSize: 12, textColor: '#000000', gridColor: '#cccccc', palette: ['#123456'] }
    const line = renderChartSvg(spec, box, style)
    expect(line.targets.map(({ label }) => label)).toEqual(['a', 'c', 'd'])
    expect(line.svg.match(/<polyline/g)).toHaveLength(2)
    expect(renderChartSvg({ ...spec, kind: 'bar' }, box, style).targets).toHaveLength(3)
    expect(renderChartSvg({ ...spec, kind: 'stacked-bar' }, box, style).targets).toHaveLength(3)
    expect(renderChartSvg({ ...spec, kind: 'area' }, box, style).svg.match(/fill-opacity="0.18"/g)).toHaveLength(2)
    expect(chartTable(spec).rows).toEqual([['a', 5], ['b', ''], ['c', 6], ['d', 7]])
  })
})

describe('the card', () => {
  const html = (card: AnswerCard, more: object = {}) => renderToStaticMarkup(<DataAnswerCard card={card} {...more} />)
  it('calls a day of the week by its name', () => {
    // the chart is drawn only where it has a width; the time of the card stands there at once
    const card: AnswerCard = { ...made(), period: '1', points: points(['1', '7'], ['3180', '12']) }
    expect([card, { ...card, points: { ...card.points!, of: 'weekday' as const } }].map((one) => /data-answer-time="">(\w+)/.exec(html(one))![1])).toEqual(['1', 'Monday'])
  })
  it('marks the day on which a number began to mean something else, in each kind of chart, with the sentence below it and at its number', () => {
    // without a browser nothing is as wide as a chart: the sentence stands there all the same
    const text = 'The number changed on 1 January'
    const said = html(made(), { marks: [{ at: 3, side: 'start', text }] })
    expect(said).toContain('data-answer-marks')
    expect(said).toContain(text)
    expect(html(made())).not.toContain('data-answer-marks')
    const spec = { kind: 'line' as const, title: 't', labels: ['a', 'b', 'c'], series: [{ name: 'x', values: [1, 2, 3] }] }
    const [box, style] = [{ x: 0, y: 0, w: 300, h: 200 }, { fontFamily: 'Arial', fontSize: 12, textColor: '#000000', gridColor: '#cccccc', palette: ['#123456'] }]
    const at = (marks?: Array<{ at: number; side: 'start' | 'end' }>) => [...renderChartSvg(spec, box, style, { marks }).svg.matchAll(/<line x1="([\d.]+)"[^>]*stroke-dasharray="4 3"/g)].map(([, x]) => Number(x))
    expect([at(), at([])]).toEqual([[], []])
    const [start] = at([{ at: 1, side: 'start' }])
    // behind the one before is the same place
    expect(at([{ at: 0, side: 'end' }, { at: 2, side: 'end' }])).toEqual([start!, expect.any(Number)])
    expect(at([{ at: 2, side: 'end' }])[0]!).toBeGreaterThan(start!)
  })
  it('says which numbers are older than the others', () => {
    expect(html({ ...made(), older: { labels: ['2026-07', '2026-08'], at: '2026-11-03T08:00:00.000Z' } })).toMatch(/data-answer-older="2"[^>]*>dataAnswer\.older\.several</)
    expect(html(made())).not.toContain('data-answer-older')
  })
  it('says that it was counted as the company map says it (CMP-6)', () => {
    const notes = [{ about: 'active customer', note: 'has paid', by: 'Olivia Owner', entry: 'word/active-customer' }, { about: 'margin', note: 'without tax', by: null, entry: 'word/margin' }, { about: 'bundle', note: 'in one box', by: null }]
    expect(html(nothingSaid({ question: 'Why?', connection: 'sales', why: 'No table has the reason.', asked: null, notes })).match(/dataAnswer\.note\w*/g)).toEqual(['dataAnswer.noteOfMap', 'dataAnswer.noteOfMap', 'dataAnswer.noteOfNobody'])
  })
  it('has the number, whether it was counted in two ways, why, both statements, what it read, and the note with its writer', () => {
    const text = html(made())
    expect([text, html({ ...made(), ownRows: true })].map((one) => one.includes('dataAnswer.ownRows'))).toEqual([false, true])
    for (const part of ['data-answer-number="2914"', '2,914 customers', 'data-answer-check="same"', '28 December to 3 January, dataAnswer.asOf · dataAnswer.change.less', 'Two shops were closed.', 'SELECT 1', 'SELECT 2', 'sales.orders', '$0.008', 'dataAnswer.note', 'dataAnswer.asFile']) expect(text).toContain(part)
    const says = html({ ...made(), differs: ['Name: CRM says "<b>Lind</b>", and ERP says "Lind & Co". CRM counts.'] })
    expect([says.includes('data-answer-systems'), says.includes('CRM says &quot;&lt;b&gt;Lind&lt;/b&gt;&quot;'), text.includes('data-answer-systems')]).toEqual([true, true, false])
    // what was typed is shown as it was typed
    expect(text).toContain('How many &lt;b&gt;customers&lt;/b&gt;')
    expect(text).not.toContain('<b>')
  })
  it('says what is not out of the company map, and calls a question by its name (ACR-3)', () => {
    const [own, across] = [html({ ...made(), outsideMap: true }), html({ ...made(), across: { id: 'x' } })]
    expect([html(made()), own, across].map((one) => one.includes('dataAnswer.outsideMap'))).toEqual([false, true, false])
    expect([html(made()), own, across].map((one) => [one.includes('dataAnswer.statement'), one.includes('dataAnswer.question')])).toEqual([[true, false], [true, false], [false, true]])
  })
  describe('with the company map (USE-1)', () => {
    const counted = [{ kind: 'number', id: 'turnover', title: 'Turnover <b>net</b>', approvedAt: '2026-12-01T08:00:00.000Z', sources: 1 }, { kind: 'thing', id: 'customer', title: 'Customer', sources: 3, isNew: true as const }, { kind: 'word', id: 'open-complaint', title: 'Open complaint' }]
    const Entry = ({ entry, at }: DataAnswerEntryProps) => <p data-reads={entry.id}>{at}</p>
    const read = (card: AnswerCard) => renderToStaticMarkup(<DataAnswerEntryContext.Provider value={Entry}><DataAnswerCard card={card} /></DataAnswerEntryContext.Provider>)
    const ofMap = (): AnswerCard => ({ ...made(), across: { id: 'x' }, counted, notes: [{ about: 'Open complaint', note: 'not closed', by: null, entry: 'word/open-complaint' }] })
    it('says what counted, each to press on where the map can be read, and what was approved anew', () => {
      const [pressed, told] = [read(ofMap()), html(ofMap())]
      for (const text of [pressed, told]) {
        expect(text.match(/data-counted="[^"]+"/g)).toEqual(['data-counted="number/turnover"', 'data-counted="thing/customer"', 'data-counted="word/open-complaint"'])
        expect(text.match(/dataAnswer\.(?:countedApproved|countedIn)/g)).toEqual(['dataAnswer.countedApproved', 'dataAnswer.countedIn', 'dataAnswer.countedApproved'])
        expect(text).toContain('data-answer-new')
        // what an entry is called was written by people
        expect(text).not.toContain('<b>')
      }
      expect([pressed, told].map((text) => text.match(/aria-expanded="false"/g)?.length ?? 0)).toEqual([4, 1])
      // what the word says is behind its name, or below the card where nobody can press on it
      expect([pressed, told].map((text) => text.includes('dataAnswer.noteOfMap'))).toEqual([false, true])
      expect(html(made())).not.toContain('data-answer-counted')
    })
    it('calls a number checked only when the program says so, and then not "in one way"', () => {
      const one = made({ because: 'one way' }, WEEKS, null)
      const [checked, plain] = [html({ ...one, checkedNumber: 'turnover' }), html(one)]
      expect([checked, plain].map((text) => [text.includes('dataAnswer.checkedNumber'), text.includes('data-answer-check="none"')])).toEqual([[true, false], [false, true]])
      expect(html({ ...made(), checkedNumber: 'turnover' })).toContain('data-answer-check="same"')
    })
    it('says above its rows which number they are, when the page has the question already', () => {
      const title = (more: Partial<AnswerCard>) => /data-answer-title="">([^<]*)</.exec(renderToStaticMarkup(<DataAnswerCard card={{ ...ofMap(), kind: 'rows', value: null, unit: 'EUR', checkedNumber: 'turnover', ...more }} hasTitle />))![1]
      expect(title({})).toBe('Turnover &lt;b&gt;net&lt;/b&gt;')
      expect(title({ unit: 'invoices' })).toBe('Turnover &lt;b&gt;net&lt;/b&gt; (invoices)')
      expect(title({ unit: 'turnover' })).toBe('Turnover &lt;b&gt;net&lt;/b&gt;')
      const { checkedNumber: _, ...own } = ofMap()
      expect([title({ ...own, kind: 'rows', value: null, checkedNumber: undefined as never, unit: 'parcels' }), title({ checkedNumber: undefined as never })]).toEqual(['parcels', 'dataAnswer.rows'])
    })
    it('a card that the app did not write says so, and nothing about how it was counted', () => {
      const text = html({ ...made(), notOurs: true })
      expect(['data-answer-not-ours', 'dataAnswer.notOurs', 'data-answer-check='].map((part) => text.includes(part))).toEqual([true, true, false])
      expect(html(made())).not.toContain('dataAnswer.notOurs')
    })
    it('says that an approved number was not taken, with the reason of the agent as text', () => {
      const text = html({ ...made(), outsideMap: true, notTaken: { numbers: [{ id: 'turnover', title: 'Turnover' }], why: '<i>It is without tax</i>' } })
      for (const part of ['data-answer-outside-map', 'data-answer-not-taken="turnover"', 'dataAnswer.notTakenWhy']) expect(text).toContain(part)
      expect(text).not.toContain('<i>')
      expect(html({ ...made(), notTaken: { numbers: [{ id: 'turnover', title: 'Turnover' }], why: null } })).not.toContain('dataAnswer.notTakenWhy')
    })
  })
  it('says that two counts differ, with the other number and the reason', () => {
    const text = html(made({ because: 'It has the orders of tests.' }, WEEKS, '3001'))
    expect(text).toContain('data-answer-check="differs"')
    expect(text).toContain('It has the orders of tests.')
    expect(html(made({ because: 'There is one table only.' }, WEEKS, null))).toContain('data-answer-check="none"')
    // with the name of the other system when it was counted there (#2461)
    const elsewhere = (one: AnswerCard): string => html({ ...one, check: { ...one.check, sources: ['CRM', 'Support'] } })
    expect([elsewhere(made()), elsewhere(made({ because: 'It has the orders of tests.' }, WEEKS, '3001'))].map((one) => [one.includes('dataAnswer.check.sameIn'), one.includes('dataAnswer.otherIn')])).toEqual([[true, false], [false, true]])
  })
  it('says that the data does not say it, without a number, a chart or a file', () => {
    const text = html(nothingSaid({ question: 'Why?', connection: 'sales', why: 'No table has the reason.', asked: null, notes: [] }))
    expect(text).toContain('dataAnswer.doesNotSay')
    expect(text).toContain('No table has the reason.')
    for (const none of ['data-answer-number', 'data-answer-check', 'data-answer-chart', 'data-answer-file', 'data-answer-statement']) expect(text).not.toContain(none)
  })
  it('gives a file with the rows, and with every digit', () => {
    expect(rowsForFile(made())).toEqual({ columns: [{ key: 'label', label: 'week', type: 'text' }, { key: 'v0', label: 'customers', type: 'number' }], rows: WEEKS.map(([label, value]) => ({ label, v0: Number(value) })) })
    expect(rowsForFile({ points: null, look: null, unit: 'EUR', value: '12345678901234567890.12', period: null })).toEqual({ columns: [{ key: 'value', label: 'EUR', type: 'number' }], rows: [{ value: '12345678901234567890.12' }] })
    expect(rowsForFile({ points: points(['a'], [null], [{ name: 'DE', values: ['5'] }]), look: null, unit: null, value: null, period: null }).rows).toEqual([{ label: 'a', v0: null, v1: 5 }])
  })
})

describe('the block in a chat', () => {
  it('is drawn in both kinds of a message, and says when there is no card, never what stands in the fence', () => {
    for (const mode of ['minimal', 'full'] as const) {
      const text = renderToStaticMarkup(<Markdown mode={mode}>{'Here:\n\n```data-answer\n{"src": "/w/answer-1.json", "value": "999999"}\n```\n'}</Markdown>)
      expect(text).toContain('data-ca-block-type="data-answer"')
      expect(text).toContain('dataAnswer.notThere')
      expect(text).not.toContain('999999')
    }
  })
})

describe('where an answer comes from (ACR-6)', () => {
  const html = (card: AnswerCard, worked: React.ContextType<typeof DataAnswerWorkedOutContext> = null) => renderToStaticMarkup(<DataAnswerWorkedOutContext.Provider value={worked}><DataAnswerCard card={card} /></DataAnswerWorkedOutContext.Provider>)
  const from = [{ source: 'Support', about: 'Open <i>complaints</i>', rows: 1204, at: '2026-12-31T08:00:00.000Z' }, { source: 'ERP', about: 'Orders', rows: 1, at: '2026-12-30T23:00:00.000Z', isAddedUp: true as const, behind: 540 }]
  const missing = (level: 'below' | 'beside', more: object = {}) => ({ kind: 'lost' as const, of: 'Complaint', in: 'Support', partner: 'Customer', partnerIn: 'ERP', rows: 1204, without: 3, keys: 3, level, ...more })
  const card = (more: Partial<AnswerCard>): AnswerCard => ({ ...made(), across: { id: 'q-1' }, from, ...more })

  it('has each source with its time and its rows, and no time and table a second time', () => {
    const text = html(card({}))
    expect([text.match(/data-source-of-answer=/g)?.length, text.includes('dateTime="2026-12-30T23:00:00.000Z"'), text.includes('dataAnswer.from.addedUp'), text.includes('dataAnswer.from.behind')]).toEqual([2, true, true, true])
    expect([text.includes('sales.orders'), text.includes('dataAnswer.askedAt'), text.includes('<i>'), text.includes('data-answer-missing')]).toEqual([false, false, false, false])
    // one of before says it as it did
    expect([html(made()).includes('dataAnswer.askedAt'), html(made()).includes('dataAnswer.from.title')]).toEqual([true, false])
  })
  it('names a source once for all that it was asked at that time, and once more for another time', () => {
    const [one, other] = [from[0]!, from[1]!]
    const text = html(card({ from: [other, one, { ...other, about: 'Rates' }, { ...other, about: 'Old', at: '2026-12-29T23:00:00.000Z' }] }))
    expect(text.match(/data-source-of-answer="(?:ERP|Support)"/g)).toEqual(['data-source-of-answer="ERP"', 'data-source-of-answer="Support"', 'data-source-of-answer="ERP"'])
    expect([text.match(/<bdi>ERP<\/bdi>/g)?.length, text.match(/dataAnswer\.from\.(?:addedUp|one|rows)/g)?.length]).toEqual([2, 4])
  })
  it('says a few without a partner below, and many beside the number', () => {
    const [few, many] = [html(card({ missing: [missing('below')] })), html(card({ missing: [missing('beside', { without: 40, keys: 2 }), missing('below', { partnerIn: 'CRM' })] }))]
    expect([few.includes('data-answer-missing="below"'), few.includes('data-answer-missing="beside"'), few.includes('dataAnswer.missing.lost'), few.includes('dataAnswer.missing.keys')]).toEqual([true, false, true, false])
    expect(many.indexOf('data-answer-missing="beside"')).toBeGreaterThan(many.indexOf('data-answer-number'))
    expect(many.indexOf('data-answer-missing="beside"')).toBeLessThan(many.indexOf('dataAnswer.from.title'))
    expect([many.match(/data-missing=/g)?.length, many.includes('dataAnswer.missing.keys'), many.includes('data-answer-missing="below"')]).toEqual([2, true, true])
  })
  it('leaves no room for a reason that nobody gave', () => {
    const check = { state: 'none' as const, statement: null, value: null, how: null }
    expect(['one list', '', null].map((because) => html(card({ check: { ...check, because } })).includes('data-answer-because'))).toEqual([true, false, false])
  })
  it('says what nobody could count, and shows how it was worked out only where there is a place for it', () => {
    const not = { of: 'Complaint', in: 'Support', partner: 'Customer', partnerIn: 'ERP', why: 'rights' as const }
    expect(html(card({ notCounted: [not] }))).toContain('data-not-counted="rights"')
    const worked = { show: () => undefined, isShown: () => true }
    expect([html(card({})).includes('data-worked-out-of'), html(card({}), worked).includes('aria-expanded="true"'), html(card({ from: undefined }), worked).includes('data-worked-out-of="q-1"'), html(made(), worked).includes('data-worked-out-of')]).toEqual([false, true, true, false])
  })
  it('has the days that an agent wrote as the reader writes them, and the words beside them', () => {
    const text = renderToStaticMarkup(<DataAnswerCard card={{ ...made(), period: '2026-12-01 to 2026-12-31 (last month)', dataUntil: 'the newest order in the data is 2026-12-26' }} />)
    expect(text).toContain('December 2026 (last month), ')
    expect(text).not.toMatch(/2026-12-(?:01|26|31)|newest order/)
  })

  it('says what else the program says beside the rows, in the language of the app and below the sources', () => {
    const text = html(card({ says: ['Amounts in USD were changed into EUR with the rates of "Rates".', 'Something new, <b>as it is</b>.'] }))
    expect([text.match(/data-answer-says=/g)?.length, text.includes('dataAnswer.says.changed'), text.includes('Something new, &lt;b&gt;as it is&lt;/b&gt;.')]).toEqual([2, true, true])
    expect(text.indexOf('data-answer-says')).toBeGreaterThan(text.indexOf('data-source-of-answer'))
    // one that has nothing else to say beside its rows keeps its place for it
    expect([html(card({ from: undefined, says: ['Something new.'] })).includes('data-answer-says'), html(card({})).includes('data-answer-says')]).toEqual([true, false])
  })
  it('says beside the number that two things in it do not count the same rows, with the signs of what is missing, and not once more below', () => {
    const apart = '"Claims" counts all rows, and "Orders" only those that the person who asks may see. So they are not about the same, and what is worked out of both can be wrong.'
    const text = html(card({ says: [apart, 'Something new.'] }))
    expect([text.match(/dataAnswer\.says\.notTheSame/g)?.length, text.match(/data-answer-says=/g)?.length, text.includes('data-answer-missing="beside"')]).toEqual([1, 2, true])
    expect(text.indexOf('data-answer-says="beside"')).toBeGreaterThan(text.indexOf('data-answer-number'))
    expect(text.indexOf('data-answer-says="beside"')).toBeLessThan(text.indexOf('dataAnswer.from.title'))
  })
  it('writes a time of today without its day, and how far behind a copy is without making it newer', () => {
    const t = (key: string, { time }: Record<string, string>) => `${key} ${time}`
    const now = new Date(2026, 11, 31, 12, 0)
    expect([timeOfDay(new Date(2026, 11, 31, 0, 4).toISOString(), 'de', t, now), timeOfDay(new Date(2026, 11, 30, 23, 59).toISOString(), 'de', t, now)]).toEqual(['dataAnswer.from.today 00:04', '30.12.2026, 23:59'])
    expect([0, 1, 59, 60, 61, 32_400, 90_000].map((one) => durationInWords(one, 'en'))).toEqual(['1 second', '1 second', '59 seconds', '1 minute', '2 minutes', '9 hours', '2 days'])
  })
})
