/**
 * IMP-8 in the web app: what a file came to in words, how it changed since the one before, a target as its margin is typed, the
 * page with its requirements and files, and a measurement as the source of a requirement. Rendered with `react-dom/server`
 * and the real English strings; the requests run in the browser (`e2e/specs/specs-measurements.e2e.ts`).
 */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { MEASURED_TARGET_PROBLEMS, MEASUREMENT_FAULTS, MEASUREMENT_LIMITS, Measurements, PlatformApiError, RequirementSource, SourcesToCheck, type ImportedMeasurements, type Measurement, type Spec, type SourceToCheck } from '@nexgile/platform-client'
import { SPEC_LANGUAGES } from '@nexgile/spec-model/ears-languages'
import { TO_MEASURE } from '@nexgile/spec-model/measured-targets'
import { QUALITY_SYSTEMS } from '@nexgile/spec-model/quality-catalogue'
import { en, render, textOf } from '../../__tests__/fixtures'
import { DOCUMENT, ORG, PROJECT, source } from '../../sources/__tests__/fixtures'
import { askedOf, changedAtOf, sourceProblem, toCheck } from '../../sources/model'
import { SourceItem } from '../../sources/SourceList'
import { actionsOf, CONFIRM_KEYS, confirmedWords, REQUEST_KEYS } from '../../sources-to-check/model'
import { SourceRow } from '../../sources-to-check/SourcesToCheckPage'
import { FilePreview, TargetRows } from '../dialogs'
import { changeWords, FAULT_KEYS, growthOf, marginOf, measurementsProblem, periodWords, previewOf, specsWithRequirements, TARGET_PROBLEM_KEYS, targetProblems, targetsThere, valueWords, type TargetRow } from '../model'
import { ImportList, MeasurementList, WhatToMeasure } from '../MeasurementsPage'
import { again, END, ID, measured, MEASURED_AGAIN, measurement, month, NIGHT, rowOf, SEARCH, series, SLOWER } from './fixtures'

const noop = () => undefined
const AT = { orgSlug: 'acme', projectKey: 'PAY' }
const refusal = (details: Record<string, unknown>, code = 'validation_failed', status = 400) => new PlatformApiError({ status, code: code as never, message: 'no', details })
const said = (words: { key: string; values?: Record<string, string | number> }) => en(words.key, words.values)
const list = (items: Measurement[], over: Partial<Measurements> = {}): Measurements => Measurements.parse({ enabled: true, mayEdit: true, items, itemsInAll: items.length, imports: [], importsInAll: 0, ...over })
const page = (value: Measurements) => render(<MeasurementList value={value} at={AT} />)
const row = (over: Partial<TargetRow> = {}): TargetRow => ({ isChosen: true, margin: '', what: '', measuredBy: '', ...over })
const PLACE = { documentId: DOCUMENT, specSlug: 'search', specTitle: 'Search', anchor: '1.2', proposed: false, limit: 600, share: 95, changed: false, beyond: false }

describe('in words', () => {
  test('the worst value of a month is not said to be of a day', () => {
    const size = series([rowOf('Database', '5', 'GB', '2026-11')])[0]!
    const run = series([rowOf('Nightly run: duration', '200', 'min', '2026-10'), rowOf('Nightly run: duration', '230', 'min', '2026-11')])[0]!
    const words = textOf(page(list([measurement(size), measurement(run), measurement(END)])))
    expect(words).toContain('Most 5 GB in November 2026')
    expect(words).toContain('Worst value 230 minutes in November 2026')
    expect(words).toContain('Worst day 05:25 on 30 November 2026')
  })

  test('a value in the unit people read, and its period', () => {
    expect([valueWords(END.average, END), valueWords(END.worst, END), valueWords(SEARCH.worst, SEARCH), valueWords(NIGHT[2]!.worst, NIGHT[2]!)]).toEqual(['04:46', '05:25', '1200 ms', '1,200,000'])
    expect([periodWords(END), periodWords(END.worstAt)]).toEqual(['November 2026', '30 November 2026'])
  })
  test('a second file: slower, faster, more, less, later, earlier, the same', () => {
    expect(said(changeWords({ percent: 18 }, SEARCH))).toBe('Slower by 18%')
    expect(said(changeWords({ percent: -7.5 }, SEARCH))).toBe('Faster by 7.5%')
    expect(said(changeWords({ percent: 3 }, NIGHT[2]!))).toBe('More by 3%')
    expect(said(changeWords({ percent: -3 }, NIGHT[2]!))).toBe('Less by 3%')
    expect(said(changeWords({ minutes: 1 }, END))).toBe('1 minute later')
    expect(said(changeWords({ minutes: -40 }, END))).toBe('40 minutes earlier')
    expect([said(changeWords({ minutes: 0 }, END)), said(changeWords({ percent: 0 }, SEARCH))]).toEqual(['At the same time as before', 'As before'])
  })
  test('how much a size grows in a year is said only when it does', () => {
    const [bigger] = series([rowOf('Database: size', '100', 'GB', '2025-01-01'), rowOf('Database: size', '130', 'GB', '2026-01-01')])
    const [smaller] = series([rowOf('Database: size', '130', 'GB', '2025-01-01'), rowOf('Database: size', '100', 'GB', '2026-01-01')])
    expect([growthOf(bigger!), growthOf(smaller!), growthOf(SEARCH)]).toEqual([30, null, null])
  })
  test('every fault of a file and every problem of a target has a sentence, with its line and column', () => {
    for (const fault of MEASUREMENT_FAULTS) {
      const words = said(measurementsProblem(refusal({ reason: fault, column: 'unit', row: 1204, most: 200 })))
      expect(words, fault).not.toMatch(/specs\.measurements|\{\{/)
      expect(measurementsProblem(refusal({ reason: fault })).key.startsWith('specs.measurements.fault.')).toBe(true)
    }
    expect(Object.keys(FAULT_KEYS).sort()).toEqual([...MEASUREMENT_FAULTS].sort())
    expect(said(measurementsProblem(refusal({ reason: 'personal_data', column: 'source', row: 12 })))).toBe('Line 12 has what looks like data of a person in the column “source”. Remove it and try again.')
    expect(said(measurementsProblem(refusal({ reason: 'personal_data', column: 'employee' })))).toBe('The column “employee” has what looks like data of people. Remove it and try again.')
    expect(said(measurementsProblem(refusal({ reason: 'characters' })))).toContain('Save it as UTF-8')
    for (const problem of MEASURED_TARGET_PROBLEMS) expect(en(TARGET_PROBLEM_KEYS[problem], { min: 1, max: 2, words: 'x' }), problem).not.toMatch(/specs\.measurements|\{\{/)
  })
  test('other refusals say what to do', () => {
    expect(measurementsProblem(refusal({ reason: 'targets_waiting' }, 'conflict', 409)).key).toBe('specs.measurements.errors.waiting')
    expect(measurementsProblem(refusal({}, 'feature_disabled', 403))).toEqual({ key: 'specs.measurements.errors.off', stale: true })
    expect(measurementsProblem(refusal({}, 'document_locked', 409)).key).toBe('specs.measurements.errors.locked')
    expect(measurementsProblem(refusal({}, 'limit_reached', 422))).toEqual({ key: 'specs.measurements.errors.tooMany', values: { max: String(MEASUREMENT_LIMITS.imports) } })
    expect(measurementsProblem(refusal({}, 'forbidden', 403)).notAllowed).toBe(true)
  })
})

describe('a target as it is typed', () => {
  test('a margin is a number in its range, with a point or a comma; anything else is none', () => {
    expect(['20', ' 20 ', '+20', '-10', '−10', '7,5', '0', '２０'].map((m) => marginOf(m, SEARCH))).toEqual([20, 20, 20, -10, -10, 7.5, 0, 20])
    for (const margin of ['', 'x', '20%', '1e3', '-95', '1001', '--5', '1.234']) expect([margin, marginOf(margin, SEARCH)]).toEqual([margin, null])
    expect([marginOf('-100', SEARCH), marginOf('-100', END), marginOf('721', END)]).toEqual([null, -100, null])
  })
  test('nothing is shown before a person has chosen a margin; then the whole criterion with today’s value, in the document’s language', () => {
    expect(previewOf(END, row(), NIGHT, { language: 'en', called: '' })).toBeNull()
    const sentence = previewOf(END, row({ margin: '35' }), NIGHT, { language: 'en', called: 'the payroll' })!
    expect(sentence.problems).toEqual([])
    for (const part of ['THE payroll SHALL', '06:00', '22:00', '1,200,000', '04:46', '05:25', '30 November 2026']) expect(sentence.text).toContain(part)
    const written = SPEC_LANGUAGES.map((language) => previewOf(SEARCH, row({ margin: '20' }), [SEARCH], { language, called: '' })!)
    expect(written.map((w) => w.problems)).toEqual(SPEC_LANGUAGES.map(() => []))
    expect(new Set(written.map((w) => w.text)).size).toBe(SPEC_LANGUAGES.length)
  })
  test('a word that the writing checks refuse is named before anything is sent', () => {
    const vague = previewOf(SEARCH, row({ margin: '20', what: 'the fast search' }), [SEARCH], { language: 'en', called: '' })!
    expect(vague.problems.join(' ')).toContain('fast')
    const rows = (over: Partial<TargetRow>) => render(<TargetRows measurements={[measurement(SEARCH)]} rows={new Map([[SEARCH.key, row(over)]])} language="en" called="" busy={false} problems={new Map()} onRow={noop} />)
    expect(textOf(rows({ margin: '20', what: 'the fast search' }))).toContain('The writing checks refuse this:')
    expect(rows({ margin: '20' })).not.toContain('data-target-preview-problem')
    expect(rows({ margin: '' })).not.toContain('data-target-preview=')
  })
  test('a target that the spec has from the same measurement: which one, and the new values with its words, as the platform writes them', () => {
    const old = previewOf(SEARCH, row({ margin: '20', what: 'the search' }), [SEARCH], { language: 'en', called: 'web shop' })!.text
    const markdown = `# Requirements Document: Search\n\n## Requirements\n\n### Requirement 1: Quality targets\n\n#### Acceptance Criteria\n\n1. THE web shop SHALL keep a log\n2. ${old}\n`
    const at = (over: Partial<typeof PLACE> = {}, text = markdown) => targetsThere([{ ...measurement(SEARCH), places: [{ ...PLACE, ...over }] }, measurement(END)], { id: DOCUMENT, markdown: text, language: 'en' })
    expect([...at()]).toEqual([[SEARCH.key, { anchor: '1.2', words: { what: 'the search', called: 'web shop' } }]])
    // it waits, stands in another document, or is gone
    for (const none of [at({ proposed: true }), at({ documentId: ID(9) }), at({ anchor: '1.3' }), targetsThere([measurement(SEARCH)], null)]) expect(none.size).toBe(0)
    expect(at({}, markdown.replace(old, 'THE web shop SHALL be quick')).get(SEARCH.key)).toEqual({ anchor: '1.2', words: null })

    const rows = (called: string, over: Partial<TargetRow> = {}) => textOf(render(<TargetRows measurements={[SEARCH, END].map((s) => measurement(s))} rows={new Map([[SEARCH.key, row({ margin: '50', ...over })], [END.key, row({ margin: '30' })]])} language="en" called={called} busy={false} problems={new Map()} there={at()} onRow={noop} />))
    expect(rows('').match(/Criterion 1\.2 of this spec was set from the same measurement\. The new target takes its place\./g)).toHaveLength(1)
    expect(rows('')).toContain('WHEN the search is called THEN THE web shop SHALL answer')
    expect(rows('')).toContain('THEN THE web shop SHALL finish by')
    expect(rows('till', { what: 'the find' })).toContain('WHEN the find is called THEN THE till SHALL answer')
    expect(measurementsProblem(refusal({ reason: 'targets_there' }, 'conflict', 409)).key).toBe('specs.measurements.errors.there')
  })
  test('the rows: values that can have a target, no margin filled in, minutes for a time of day, and what is wrong beside the row', () => {
    const html = render(<TargetRows measurements={[...NIGHT, SEARCH].map((s) => measurement(s))} rows={new Map([[END.key, row()], [SEARCH.key, row({ margin: 'x' })]])} language="en" called="" busy={false} problems={new Map([[SEARCH.key, { key: TARGET_PROBLEM_KEYS.margin }]])} onRow={noop} />)
    // when a run starts is no target of its own: it stands in the sentence about its end
    expect([...html.matchAll(/data-target="([^"]+)"/g)].map((m) => m[1])).toEqual(['Nightly run: end', 'Nightly run: records', 'Search: answer time'])
    expect([...html.matchAll(/<input[^>]*data-target-margin=""[^>]*>/g)].map((m) => / value="([^"]*)"/.exec(m[0])?.[1])).toEqual(['', 'x'])
    expect(textOf(html)).toContain('Margin on today’s time, in minutes')
    expect(textOf(html)).toContain('Write a number from -90 to 1,000.')
    expect(textOf(html)).toContain('Today 04:46 on average, at worst 05:25 on 30 November 2026.')
    expect(html.match(/aria-invalid="true"/g)).toHaveLength(1)
  })
  test('what the platform refuses is found by its place in the call', () => {
    expect([...targetProblems(refusal({ targets: [{ index: 1, problem: 'words', detail: 'fast' }, { index: 2, problem: 'twice' }, { index: 'x', problem: 'twice' }, { index: 3, problem: 'made_up' }, null] }))]).toEqual([
      [1, { key: TARGET_PROBLEM_KEYS.words, values: { words: 'fast' } }],
      [2, { key: TARGET_PROBLEM_KEYS.twice, values: { words: '' } }],
    ])
    expect(targetProblems(new Error('x')).size).toBe(0)
  })
  test('only specs with a requirements document, by title', () => {
    const spec = (title: string, kinds: string[]) => ({ id: title, title, slug: title.toLowerCase(), documents: kinds.map((kind) => ({ id: `${title}-${kind}`, kind })) }) as unknown as Spec
    expect(specsWithRequirements([spec('Search', ['requirements', 'design']), spec('Bug', ['bugfix']), spec('Pay', ['requirements'])]).map((s) => [s.title, s.documentId])).toEqual([['Pay', 'Pay-requirements'], ['Search', 'Search-requirements']])
  })
})

describe('the page', () => {
  test('average, worst day with its date, period, and the end of a month that is missing', () => {
    const [short] = series(month('Search: answer time', 'ms', () => '500', 11, 20))
    const html = page(list([measurement(END), measurement(short!)]))
    const [end, search] = html.split('data-measurement="').slice(1).map(textOf) as [string, string]
    for (const part of ['04:46', '05:25', 'on 30 November 2026', 'November 2026', '(30 values)', 'From Control-M.']) expect(end).toContain(part)
    expect(end).not.toContain('Without the end of a month')
    expect(search).toContain('Without the end of a month')
    expect(search).toContain('1 to 20 November 2026')
  })
  test('a second file: the change in words, the values before, and the requirement to look at; those come first', () => {
    const html = page(list([measurement(END), again(SEARCH, SLOWER, { places: [{ ...PLACE, changed: true, beyond: true }, { ...PLACE, anchor: '1.3', proposed: true }] })]))
    expect([...html.matchAll(/data-measurement="([^"]+)"/g)].map((m) => m[1])).toEqual(['Search: answer time', 'Nightly run: end'])
    expect(html).toContain('data-measured-worse=""')
    const words = textOf(html)
    for (const part of ['Slower by 18%', 'Before: 523 ms on average, November 2026.', 'Search, criterion 1.2', 'Limit: 600 ms', 'Today is beyond the limit', 'Check the requirement', 'Suggested']) expect(words).toContain(part)
    expect(html).toContain('href="/o/acme/specs/PAY/s/search/requirements?place=1.2"')
    expect(html).toContain(`href="/o/acme/specs/PAY/sources-to-check?document=${DOCUMENT}"`)
    // a suggestion is not in the text yet: there is no place to open
    expect(html).not.toContain('place=1.3')
  })
  test('of a criterion that is in other words by now, the limit is said as the one it was set with', () => {
    const words = textOf(page(list([{ ...measurement(SEARCH), places: [{ ...PLACE, reworded: true }] }])))
    expect(words).toContain('Limit when it was set: 600 ms. The criterion has other words now.')
    expect(words).not.toContain('Limit: 600 ms')
  })
  test('what got better is said without a warning', () => {
    const html = page(list([again(SLOWER, SEARCH)]))
    expect(textOf(html)).toContain('Faster by 15')
    expect(html).not.toContain('data-measured-worse')
  })
  test('nothing yet, and more than one answer lists', () => {
    expect(textOf(page(list([])))).toContain('Nothing was measured yet.')
    expect(textOf(page(list([measurement(END)], { itemsInAll: 3 })))).toContain('2 more measurements are not shown.')
  })
  test('a name is text, whatever it holds', () => {
    const [odd] = series([rowOf('<img src=x onerror=alert(1)>: answer time', '5', 'ms', '2026-11-30')])
    expect(page(list([measurement(odd!)]))).not.toContain('<img')
  })
  test('what to measure for each kind of system, and a file to fill in', () => {
    for (const system of QUALITY_SYSTEMS) {
      const html = render(<WhatToMeasure system={system} onSystem={noop} onTemplate={noop} />)
      const mine = TO_MEASURE.filter((m) => m.systems.includes(system))
      expect(mine.length, system).toBeGreaterThan(0)
      for (const m of mine) expect(textOf(html), `${system} ${m.id}`).toContain(m.what)
      expect(html).toContain('data-to-measure-template')
    }
  })
  test('the files: who imported them, and Delete only for who may', () => {
    const one = { id: ID(3), importedAt: '2026-12-02T10:00:00.000Z', by: { id: ID(4), name: 'Ana Editor' }, rows: 90, names: 3, from: '2026-11-01', to: '2026-11-30', sources: ['Control-M'] }
    const html = render(<ImportList imports={[one, { ...one, id: ID(5), by: null }]} total={3} mayEdit onDelete={noop} />)
    for (const part of ['3 measurements, 90 rows. Imported by Ana Editor on Dec 2, 2026.', '3 measurements, 90 rows. Imported on Dec 2, 2026.', '1 older file is not shown.']) expect(textOf(html)).toContain(part)
    expect(html).toContain('aria-label="Delete the values of November 2026, imported on Dec 2, 2026"')
    expect(render(<ImportList imports={[one]} total={1} mayEdit={false} onDelete={noop} />)).not.toContain('data-measurement-delete')
  })
})

describe('the look before an import', () => {
  const answer = (over: Partial<ImportedMeasurements> = {}): ImportedMeasurements => ({ importId: null, already: false, rows: 31, from: SLOWER.from, to: SLOWER.to, items: [{ series: SLOWER, before: SEARCH, change: { percent: 18 } }], marked: 0, ...over })
  test('says what was read, how it differs, and that nothing is kept yet', () => {
    const words = textOf(render(<FilePreview answer={answer()} />))
    for (const part of ['31 rows with 1 measurement for December 2026.', 'Nothing is kept until you import it.', 'Slower by 18%', 'Before: 523 ms on average, November 2026.']) expect(words).toContain(part)
    expect(words).not.toContain('Some of these values have no end of a month')
  })
  test('warns when no end of a month is in the period, and says when the same rows were imported before', () => {
    const [short] = series(month('Search: answer time', 'ms', () => '500', 11, 20))
    expect(textOf(render(<FilePreview answer={answer({ items: [{ series: short!, before: null, change: null }] })} />))).toContain('Some of these values have no end of a month in their period.')
    const same = textOf(render(<FilePreview answer={answer({ already: true })} />))
    expect(same).toContain('These values were imported before')
    expect(same).not.toContain('Nothing is kept')
  })
})

describe('as the source of a requirement', () => {
  const item = (one: RequirementSource, onStillRight: ((s: RequirementSource) => void) | null = null) => render(createElement(SourceItem, { orgId: ORG, projectId: PROJECT, source: one, pathname: '/o/acme/specs/PAY/s/search/requirements', onRemove: noop, onStillRight }))
  test('the fixtures are what the API answers', () => {
    for (const one of [measured(), measured(MEASURED_AGAIN)]) expect(RequirementSource.parse(one)).toEqual(one)
  })
  test('while nothing newer is there: the kind, the words of then, the limit and the way to the measurements', () => {
    const html = item(measured(), noop)
    for (const part of ['What was measured of the system that runs today', 'Search: answer time', 'Today the search answers in 500 ms on average.', 'The limit: 600 ms for 95 of 100.']) expect(textOf(html)).toContain(part)
    expect(html).toContain('href="/o/acme/specs/PAY/measurements"')
    expect(html).not.toMatch(/data-source-to-check|data-source-still-right/)
  })
  test('in other words by now: the limit it was set with', () => {
    const one = measured({ reworded: true })
    expect(RequirementSource.parse(one)).toEqual(one)
    expect(textOf(item(one))).toContain('The limit when the target was set: 600 ms. The criterion has other words now.')
  })
  test('measured again: both values, by how much, beyond the limit, and "Still right" for who may say so', () => {
    const mine = measured(MEASURED_AGAIN)
    expect([toCheck(mine), toCheck(measured()), changedAtOf(mine), changedAtOf(measured()), askedOf(mine), askedOf(source())]).toEqual([true, false, MEASURED_AGAIN.changedAt!, null, 'measured', 'change'])
    const html = item(mine, noop)
    for (const part of ['It was measured again (Jan 2, 2027).', 'Slower by 18%', 'What was measured since is beyond the limit.', 'When the target was set', 'Measured since', 'the new values become its source']) expect(textOf(html)).toContain(part)
    expect(html).toContain('aria-label="Still right: Search: answer time"')
    expect(item(mine)).not.toContain('data-source-still-right')
    expect(textOf(item(measured({ ...MEASURED_AGAIN, beyond: false })))).not.toContain('beyond the limit')
  })
  test('one of the sources to check: its own words for the agent, for "Still right" and for what that came to', () => {
    const entry: SourceToCheck = { source: measured(MEASURED_AGAIN), openers: [], allowed: ['confirm', 'suggest', 'reopen', 'remove'], document: { id: DOCUMENT, kind: 'requirements', name: null, title: 'requirements.md', specId: ID(7), specSlug: 'search', specTitle: 'Search', approved: false, phase: 'requirements', ownerName: null } }
    SourcesToCheck.parse({ items: [entry], counts: { all: 1, approved: 0, hidden: 0 }, nextCursor: null })
    // it is still there: nothing to take away
    expect(actionsOf(entry, true)).toEqual(['confirm', 'suggest', 'reopen'])
    const html = render(createElement(SourceRow, { item: entry, at: { orgId: ORG, orgSlug: 'acme', projectId: PROJECT, projectKey: 'PAY' }, agent: true, busy: false, onAction: noop }))
    expect(textOf(html)).toContain('What was measured since is beyond the limit.')
    // the row has its own button
    expect(html).not.toContain('data-source-still-right')
    expect(en(REQUEST_KEYS.measured, { place: 'criterion 1.1', document: 'Search' })).toContain('What was measured for criterion 1.1 in Search changed.')
    expect(en(CONFIRM_KEYS.measured)).toContain('the new values')
    expect(said(confirmedWords({ confirmed: null }, ID(1), 'Criterion 1.1', 'measured'))).toBe('Criterion 1.1 still holds. The new values are its source.')
    expect(en(sourceProblem(refusal({ reason: 'no_measurement' }, 'conflict', 409)).key)).toBe('There are no new values to take over.')
  })
})
