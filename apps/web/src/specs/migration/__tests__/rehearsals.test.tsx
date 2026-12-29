/**
 * RPL-2's web views, rendered with `react-dom/server` and the real English strings: the section's sentence, up to
 * three rehearsals side by side, the Enter a rehearsal form (what stops it, its body, a CSV read into it, no field for a
 * record), the refusals' sentences, and that every finding of the mapping's checks has its string.
 */
import { describe, expect, test } from 'bun:test'
import { CreateRehearsalBody, MigrationRehearsal, RehearsalList } from '@nexgile/platform-client'
import { checkMapping, checkMigrationChecks, judgeRehearsal, parseRehearsalCsv, type MigrationCheck } from '@nexgile/spec-model/data-migration'
import en from '@nexgile/shared/i18n/locales/en.json'
import { render, textOf } from '../../__tests__/fixtures'
import { CSV_ERROR_KEYS, durationOf, durationWords, emptyForm, formFaults, localDay, rehearsalBody, rehearsalProblem, valuesOf, withCsv, type RehearsalForm } from '../model'
import { RehearsalFields } from '../RehearsalDialog'
import { RehearsalsView, summaryWords } from '../RehearsalsSection'
import { RehearsalTable, resultWords } from '../RehearsalTable'

const strings = en as Record<string, string>
const id = (n: number) => `01a2273d-97a2-7000-9e62-${String(n).padStart(12, '0')}`
const TODAY = '2026-12-22'
const CHECKS: RehearsalList['checks'] = [
  { name: 'Customers', old: 'rows of old_customer', new: 'rows of customer', allowed: '0', reason: '' },
  { name: 'Open invoices', old: 'sum of old_invoice.amount', new: 'sum of invoice.total', allowed: '0.01', reason: 'rounding' },
]
const RULES = [
  { id: '1.1', text: 'WHEN a customer has no country THEN THE migration SHALL set it' },
  { id: '1.2', text: 'IF a customer has no name THEN THE migration SHALL leave it out' },
]
const facts = { checks: CHECKS, rules: RULES }

function rehearsal(n: number, open: [string, string] | null, extra: Partial<MigrationRehearsal> = {}): MigrationRehearsal {
  const values = [{ name: 'Customers', old: '12000000', new: '12000000' }, ...(open ? [{ name: 'Open invoices', old: open[0], new: open[1] }] : [])]
  const { held, results, dropped } = judgeRehearsal(CHECKS as MigrationCheck[], values)
  return MigrationRehearsal.parse({ id: id(n), heldOn: `2026-12-${10 + n}`, records: 12_000_000, durationSeconds: 5400, held, results, dropped, rejected: [], createdBy: id(90), createdByName: 'Eddie Editor', createdAt: '2026-12-20T10:00:00.000Z', mayDelete: false, ...extra })
}
const list = (items: MigrationRehearsal[], extra: Partial<RehearsalList> = {}): RehearsalList => RehearsalList.parse({ migration: true, required: false, checks: CHECKS, rules: RULES, items, total: items.length, mayAdd: true, ...extra })
const noop = () => undefined
const view = (l: RehearsalList, extra: Partial<Parameters<typeof RehearsalsView>[0]> = {}) => render(<RehearsalsView list={l} latest={l.items[0] ?? null} offset={0} folded={false} mayEdit busy={false} onFold={noop} onPage={noop} onEnter={noop} onDelete={noop} {...extra} />)

describe('the rehearsals of a spec', () => {
  test('the sentence says how the latest one went, or what is missing', () => {
    const words = (l: RehearsalList) => textOf(view(l))
    expect(words(list([], { checks: [], mayAdd: false }))).toContain('The requirements name no checks yet.')
    expect(words(list([]))).toContain('No rehearsal yet. 2 checks must hold.')
    expect(words(list([rehearsal(2, ['1048576.10', '1048576.11'])]))).toContain('All 2 checks held in the latest rehearsal, on Dec 12, 2026.')
    expect(words(list([rehearsal(2, ['1048576.10', '1048576.12'])]))).toContain('1 of 2 checks did not hold in the latest rehearsal, on Dec 12, 2026.')
    expect(words(list([rehearsal(2, null)], { required: true }))).toContain("The spec's last document can be approved only when every check held")
    expect(summaryWords({ checks: [CHECKS[0]!], total: 0 }, null).values).toEqual({ count: 1 })
  })

  test('three side by side with their duration, each check in words, the difference exact', () => {
    const markup = view(list([rehearsal(3, ['1048576.10', '1048576.10']), rehearsal(2, ['1048576.10', '1048576.11'], { durationSeconds: 2700 }), rehearsal(1, ['1048576.10', '1048576.12'], { durationSeconds: 20 })]))
    expect(markup).toContain('data-rehearsals-table="3"')
    expect(markup.match(/scope="col"/g)).toHaveLength(4)
    const text = textOf(markup)
    for (const part of ['Dec 13, 2026', 'Dec 12, 2026', 'Dec 11, 2026', '1 h 30 min', '45 min', 'Under 1 min', 'Held, off by 0.01', 'Off by 0.02', 'Old 1048576.10, new 1048576.12', '12,000,000', 'Entered by Eddie Editor']) expect({ part, there: text.includes(part) }).toEqual({ part, there: true })
    expect(markup).not.toContain('data-rehearsal-delete')
  })

  test('rejected records by rule, a check without values, values of a renamed check, a deleted account', () => {
    const old = { ...rehearsal(1, null), dropped: [{ name: 'Old name', old: '1', new: '2' }], rejected: [{ rule: '1.2', count: 340 }], createdByName: null, createdBy: null, mayDelete: true }
    const markup = render(<RehearsalTable rehearsals={[rehearsal(2, ['1', '1']), old]} rules={RULES} onDelete={noop} />)
    const text = textOf(markup)
    for (const part of ['Records rejected by 1.2', 'IF a customer has no name', '340', 'Not counted', 'No values', 'Old name:', 'Old 1, new 2', 'Entered by Someone']) expect({ part, there: text.includes(part) }).toEqual({ part, there: true })
    expect(markup).toContain('aria-label="Delete the rehearsal of Dec 11, 2026"')
  })

  test('the buttons follow what the server allows; older ones by page; folded shows the sentence only', () => {
    const three = [rehearsal(3, ['1', '1']), rehearsal(2, ['1', '1']), rehearsal(1, ['1', '1'])]
    expect(view(list(three))).toContain('data-rehearsal-enter')
    expect(view(list(three, { mayAdd: false }))).not.toContain('data-rehearsal-enter')
    expect(view(list(three))).not.toContain('data-rehearsals-older')
    const many = view(list(three, { total: 100, mayAdd: false }), { offset: 3 })
    expect(textOf(many)).toContain('4 to 6 of 100')
    expect(textOf(many)).toContain('A spec keeps at most 100 rehearsals.')
    expect(textOf(view(list(three, { total: 100, mayAdd: false }), { mayEdit: false }))).not.toContain('at most 100')
    const folded = view(list(three), { folded: true })
    expect(folded).not.toContain('<table')
    expect(folded).toContain('aria-expanded="false"')
  })

  test('the filter for checks that did not hold shows only for a long table', () => {
    const many = Array.from({ length: 9 }, (_, i) => ({ name: `Check ${i}`, old: '', new: '', allowed: '0', reason: '', line: i }))
    const judged = judgeRehearsal(many, many.map((c) => ({ name: c.name, old: '1', new: '1' })))
    const long = { ...rehearsal(1, null), ...judged }
    expect(render(<RehearsalTable rehearsals={[long]} rules={[]} onDelete={noop} />)).toContain('data-rehearsals-filter')
    expect(render(<RehearsalTable rehearsals={[rehearsal(1, null)]} rules={[]} onDelete={noop} />)).not.toContain('data-rehearsals-filter')
  })
})

describe('the form', () => {
  const typed = (extra: Partial<RehearsalForm> = {}): RehearsalForm => ({ ...emptyForm(TODAY), records: '12000000', hours: '1', minutes: '30', values: { customers: { old: '12000000', new: '12000000' }, 'open invoices': { old: ' 1048576.10 ', new: '1048576.11' } }, ...extra })
  const faults = (form: RehearsalForm) => [...formFaults(form, facts, TODAY)].map(([field, words]) => [field, strings[words.key] ?? `no string: ${words.key}`])

  test('what is typed right becomes a body the server takes, digit by digit', () => {
    const form = typed({ rejected: [{ rule: '1.2', count: '340' }] })
    expect(faults(form)).toEqual([])
    const body = rehearsalBody(form, CHECKS)
    expect(CreateRehearsalBody.parse(body)).toEqual({ heldOn: TODAY, records: 12_000_000, durationSeconds: 5400, checks: [{ name: 'Customers', old: '12000000', new: '12000000' }, { name: 'Open invoices', old: '1048576.10', new: '1048576.11' }], rejected: [{ rule: '1.2', count: 340 }] })
    // a check may be left without values: it does not hold
    const partly = typed({ values: { customers: { old: '1', new: '1' } } })
    expect(faults(partly)).toEqual([])
    expect(judgeRehearsal(CHECKS as MigrationCheck[], valuesOf(partly, CHECKS)).held).toBe(false)
  })

  test('each thing typed wrong is said at its field', () => {
    expect(faults(emptyForm(TODAY)).map(([f]) => f)).toEqual(['records', 'duration'])
    expect(faults(typed({ heldOn: '' }))).toEqual([['heldOn', 'Choose the day it ran.']])
    expect(faults(typed({ heldOn: '2026-12-23' }))).toEqual([['heldOn', 'Choose today or an earlier day.']])
    expect(faults(typed({ heldOn: '1999-12-31' }))).toEqual([['heldOn', 'Choose the day it ran.']])
    for (const records of ['12 000 000', '12,000,000', '1.5', '-1', 'many', '9'.repeat(14), '1000000000001']) expect([records, faults(typed({ records })).map(([f]) => f)]).toEqual([records, ['records']])
    for (const [hours, minutes] of [['', ''], ['1', '60'], ['1.5', ''], ['-1', '0'], ['9000', '0'], ['8784', '1']]) expect([hours, minutes, faults(typed({ hours, minutes })).map(([f]) => f)]).toEqual([hours, minutes, ['duration']])
    expect(faults(typed({ values: { customers: { old: '1', new: '' } } }))).toEqual([['check:customers', 'Enter both values, or neither.']])
    for (const wrong of ['1,5', '1 000', '1e3', '٣', 'Test Person', '.5']) expect([wrong, faults(typed({ values: { customers: { old: wrong, new: '1' } } })).map(([f]) => f)]).toEqual([wrong, ['check:customers']])
    expect(faults(typed({ rejected: [{ rule: '1.1', count: '' }, { rule: '9.9', count: '3' }] }))).toEqual([['rule:1.1', 'Enter a whole number.'], ['rule:9.9', 'The requirements no longer have this rule. Remove it.']])
    // values of a check the document no longer has are not sent and stop nothing
    expect(rehearsalBody(typed({ values: { gone: { old: 'x', new: 'y' } } }), CHECKS).checks).toEqual([])
  })

  test('a duration: hours or minutes alone, and its words', () => {
    expect([durationOf({ hours: '2', minutes: '' }), durationOf({ hours: '', minutes: '45' }), durationOf({ hours: '0', minutes: '0' }), durationOf({ hours: '8784', minutes: '0' })]).toEqual([7200, 2700, 0, 366 * 86_400])
    expect([0, 29, 60, 3600, 5400, 86_400].map((s) => durationWords(s).key.split('.').at(-1))).toEqual(['underMinute', 'underMinute', 'minutes', 'hours', 'hoursMinutes', 'hours'])
  })

  test('a CSV fills the form and leaves the rest; a file of records is refused', () => {
    const known = { checks: CHECKS.map((c) => c.name), rules: RULES.map((r) => r.id) }
    const checks = parseRehearsalCsv('check,old,new\nOpen invoices,5.00,5.01', known)
    const rules = parseRehearsalCsv('rule;rejected\n1.1;12\n1.2;3', known)
    if (!checks.ok || !rules.ok) throw new Error('not read')
    const form = withCsv(withCsv(typed({ rejected: [{ rule: '1.1', count: '1' }] }), checks), rules)
    expect(form.values).toEqual({ customers: { old: '12000000', new: '12000000' }, 'open invoices': { old: '5.00', new: '5.01' } })
    expect(form.rejected).toEqual([{ rule: '1.1', count: '12' }, { rule: '1.2', count: '3' }])
    expect(parseRehearsalCsv('customer,name,city\n1,Test Person,Berlin', known)).toEqual({ ok: false, error: 'header', line: 1 })
    for (const key of Object.values(CSV_ERROR_KEYS)) expect([key, typeof strings[key]]).toEqual([key, 'string'])
  })

  test('it has no field for a record: a day, numbers, a rule from the list and a file', () => {
    const markup = render(<RehearsalFields form={typed({ rejected: [{ rule: '1.1', count: '7' }] })} checks={CHECKS} rules={RULES} faults={new Map()} busy={false} onChange={noop} />)
    const inputs = [...markup.matchAll(/<(?:input|textarea|select)[^>]*>/g)].map((m) => m[0])
    expect(inputs).toHaveLength(11)
    expect(markup).not.toContain('<textarea')
    for (const input of inputs) expect({ input, numeric: /inputMode="(?:numeric|decimal)"|type="(?:date|file)"|<select/i.test(input) }).toEqual({ input, numeric: true })
    const text = textOf(markup)
    for (const part of ['Old: rows of old_customer', 'New: sum of invoice.total', 'Held, off by 0.01', 'Allowed difference: 0.01.', '2 of 2 checks hold.', 'Remove 1.1', 'is not uploaded']) expect({ part, there: text.includes(part) }).toEqual({ part, there: true })
    const wrong = render(<RehearsalFields form={typed({ records: 'x' })} checks={CHECKS} rules={[]} faults={formFaults(typed({ records: 'x' }), facts, TODAY)} busy onChange={noop} />)
    expect(wrong).toContain('aria-invalid="true"')
    expect(textOf(wrong)).toContain('Enter a whole number without separators')
    expect(textOf(wrong)).not.toContain('Rejected records')
  })

  test('the day it is where the person is', () => {
    expect(localDay(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05')
  })
})

test('each refusal has its sentence; a changed document has the form read it again', () => {
  const refuse = (code: string, status: number, details?: unknown) => Object.assign(new Error(code), { code, status, details })
  const said = (error: unknown) => {
    const p = rehearsalProblem(error)
    expect([p.key, typeof strings[p.key]]).toEqual([p.key, 'string'])
    return [p.key.split('.').at(-1), p.changed === true]
  }
  expect(said(refuse('rehearsal_no_checks', 409))).toEqual(['noChecks', true])
  expect(said(refuse('validation_failed', 400, [{ path: 'body.checks.0.name', reason: 'unknown_check' }]))).toEqual(['changed', true])
  expect(said(refuse('validation_failed', 400, [{ path: 'body.records' }]))).toEqual(['invalid', false])
  expect(said(refuse('limit_reached', 422, { limit: 'rehearsals_per_spec' }))).toEqual(['limit', false])
  expect(said(refuse('phase_approved', 409))).toEqual(['kept', false])
  expect(said(refuse('feature_disabled', 403))).toEqual(['disabled', false])
  expect(said(refuse('not_found', 404))).toEqual(['notFound', false])
})

test('every finding of the mapping and of the checks has its string, the same words as its message', () => {
  const mapping = ['| Old table and field | New table and field | Type | Rule | Example | Wrong values |', '| --- | --- | --- | --- | --- | --- |', '| a.x | b.x | varchar(20) to varchar(10) | | | |', '| a.y | b.x | text to text | | | |', '| | b.z | text, required | | | |', '| a.q | | text | | | |', '| a.r | b.r ? | text | | | |', '| a.s | b.s | varchar(20) to varchar(10) | | | cut |'].join('\n')
  const checks = ['| Check | Old count or sum | New count or sum | Allowed difference | Reason |', '| --- | --- | --- | --- | --- |', '| A | | | some | |', '| a | | | | |', ...Array.from({ length: 501 }, (_, i) => `| n${i} | | | | |`)].join('\n')
  const found = [...checkMapping(mapping), ...checkMigrationChecks(checks)]
  expect(new Set(found.map((f) => f.key)).size).toBe(9)
  for (const f of found) expect(strings[`specs.migration.checks.${f.key}`]?.replace(/\{\{(\w+)\}\}/g, (_, name) => String(f.values[name]))).toBe(f.message)
})

test('the words of a result', () => {
  expect(resultWords({ state: 'held', difference: '0.00' }).key).toBe('specs.migration.result.held')
  expect(resultWords({ state: 'held', difference: '-0.01' })).toEqual({ key: 'specs.migration.result.heldWithin', values: { difference: '-0.01' } })
  expect(resultWords({ state: 'missing', difference: null }).key).toBe('specs.migration.result.missing')
})
