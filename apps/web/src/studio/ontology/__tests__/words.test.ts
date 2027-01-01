/**
 * The words of the review of the map (ONT-6): every entry of the examples of the package format reads without YAML and without a gap, every
 * decision, state and refusal has its text, and what changed is said as in the comparison of two versions.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { STUDIO_MAP_BLOCKS, STUDIO_MAP_DECISIONS, STUDIO_MAP_KINDS, STUDIO_MAP_REFUSALS, STUDIO_MAP_RISKS, STUDIO_MAP_STATES, type StudioMapKind } from '@nexgile/platform-client'
import { i18n, setupI18n, SUPPORTED_LANGUAGE_CODES } from '@nexgile/shared/i18n'
import { fieldLabel, ownerWords, rowsOf, sourceWords, valueWords } from '../entry-words'
import { kindWord } from '../entry-name'
import { changeLines, withSide } from '../entry-changes'
import { hasPlace, isUnsavedChange, placeWords, typedAs, valueGroups, withNewValues, withValue, type NewValue } from '../change-values'
import { conflictOf, mapProblem } from '../map-words'
import { MAP_STATES } from '../place'
import { AT, example, EXAMPLES } from './made-up'

setupI18n()
const { t } = i18n
const spoken = i18n.resolvedLanguage
beforeAll(() => { i18n.resolvedLanguage = 'en' })
afterAll(() => { i18n.resolvedLanguage = spoken })

/** What a person must never read: a key of a text, a place of a value, or a value that is none. */
const RAW = /studio\.(changes|words|map)|\{\{|\}\}|undefined|\[object|NaN|[\uE000\uE001]/
const said = (kind: StudioMapKind, content: Record<string, unknown>) => rowsOf(t, kind, content).map(({ field, lines }) => `${field}: ${lines.join(' / ')}`)
const textOf = (lines: ReturnType<typeof changeLines>) => lines.map((line) => (line.form === 'sentence' ? line.sentence.pieces.map(({ text }) => text).join('') : `${line.label}: ${line.before ?? 'none'} > ${line.after ?? 'none'}`))

describe('what an entry says', () => {
  test('every field of every example has its label and its words', () => {
    expect(EXAMPLES.length).toBeGreaterThan(28)
    expect(new Set(EXAMPLES.map(({ kind }) => kind)).size).toBe(10)
    const wrong: string[] = []
    for (const { from, kind, content } of EXAMPLES) {
      const rows = rowsOf(t, kind, content)
      // nothing of the entry is left out: its name and title stand above the fields, and that it is a copy of the company map has a part of its own (`company-map/FromMap.tsx`)
      const fields = Object.keys(content).filter((name) => !['id', 'title', 'company_map'].includes(name))
      // what is different in a variant is one field of its page, and a table with variants has one more
      const names = kind === 'variant' ? ['own', 'values', 'owner'] : kind === 'rule' && (content.table as { variants?: unknown } | undefined)?.variants ? [...fields, 'variants'] : fields
      expect(rows.map(({ field }) => field).sort(), from).toEqual(names.sort())
      for (const { field, label, lines, technical } of rows) {
        const text = lines.join('\n')
        if (label === field || RAW.test(label) || RAW.test(text) || text.trim() === '') wrong.push(`${from} ${field}: ${label}: ${text}`)
        // how a program calls the system stands in a part of its own; everything else is said without the marks of the file
        if (!technical && /[{}]|(role|person):\S|\$/.test(text)) wrong.push(`${from} ${field} is not in words: ${text}`)
      }
    }
    expect(wrong).toEqual([])
  })

  test('one entry of each kind, in full', () => {
    expect(said('rule', example('everything/may-close.yaml').content)).toMatchSnapshot()
    expect(said('action', example('refund/book-refund.yaml').content)).toMatchSnapshot()
    expect(said('object', example('refund/invoice.yaml').content)).toMatchSnapshot()
    expect(said('link', example('complaints/letter-invoice.yaml').content)).toMatchSnapshot()
    expect(said('read', example('refund/get-invoice.yaml').content)).toMatchSnapshot()
    expect(said('object', example('sales/order.yaml').content)).toMatchSnapshot()
    expect(said('number', example('sales/turnover.yaml').content)).toMatchSnapshot()
    expect(said('number', example('sales/orders-on-time.yaml').content)).toMatchSnapshot()
    expect(said('example', example('sales/turnover-by-region.yaml').content)).toMatchSnapshot()
  })

  test('what holds when no row fits ends with one full stop, also when its own words end with one', () => {
    const end = (next: string) => rowsOf(t, 'rule', { table: { rows: [], otherwise: { way: 'clerk', next } } }).flatMap(({ lines }) => lines).filter((line) => line.startsWith('When no row fits'))
    for (const next of ['A colleague writes to you.', 'A colleague writes to you']) expect(end(next)).toEqual(['When no row fits: way: clerk, next: A colleague writes to you.'])
  })

  test('a draft can hold anything in any field, and the page still says it', () => {
    const odd: unknown[] = [null, '', 'text', 0, -5, true, [], {}, [null], [[]], { rows: null }, { rows: [null, 1, {}] }, { properties: null }, { properties: { a: null } }, { object: 5, fields: 'x' }, { from: {}, until: [] }, 'größe 退款 المبلغ 🙂', '\u202e', '${', '{{t}}', '$t(common.cancel)']
    const fields = ['description', 'fields', 'key', 'table', 'from', 'to', 'many', 'when', 'object', 'input', 'output', 'connection', 'call', 'expressions', 'decided_by', 'effect', 'undo', 'limit', 'approval', 'check', 'depends_on', 'key_sent_as', 'owner', 'valid', 'questions', 'formula', 'where', 'unit', 'day', 'also', 'known', 'question', 'query', 'something_new']
    for (const kind of STUDIO_MAP_KINDS) {
      for (const value of odd) {
        const rows = rowsOf(t, kind, { id: 'a', title: 'A', ...Object.fromEntries(fields.map((field) => [field, value])) })
        // the page of a variant has its own few fields (variants.test.tsx), and this only has to say something
        if (kind !== 'variant') expect(rows.length).toBe(fields.length)
        for (const { field, lines } of rows) {
          expect(lines.length, `${kind} ${field} ${JSON.stringify(value)}`).toBeGreaterThan(0)
          if (value !== '{{t}}') expect(lines.join(' '), `${kind} ${field} ${JSON.stringify(value)}`).not.toMatch(/undefined|\[object|studio\./)
        }
      }
    }
    // what somebody wrote is no text of ours, so nothing in it is looked up
    expect(rowsOf(t, 'object', { description: '$t(common.cancel) {{t}}' })[0]!.lines).toEqual(['$t(common.cancel) {{t}}'])
  })

  test('60 fields are 60 lines', () => {
    const fields = Object.fromEntries(Array.from({ length: 60 }, (_, index) => [`f${index}`, { type: 'string' }]))
    expect(rowsOf(t, 'object', { id: 'a', title: 'A', fields })[0]!.lines.length).toBe(60)
  })

  test('who is responsible, where it comes from and what was guessed, in words', () => {
    expect([ownerWords(t, null), ownerWords(t, 'role:finance-lead'), ownerWords(t, 'person:mia@acme.test')]).toEqual(['nobody yet', 'the role finance-lead', 'mia@acme.test'])
    const [me, other] = ['01a2d209-dce4-74cb-a972-c2546f98831c', '01a2d209-dce4-74cb-a972-c2546f98831d']
    expect([ownerWords(t, `person:${me}`), textOf(changeLines(t, 'link', { owner: 'role:sales' }, { owner: `person:${other}` }))]).toEqual(['a person who works here', ['Who is responsible: the role sales > a person who works here']])
    expect([sourceWords(t, 'database shop'), sourceWords(t, 'document Handbook 2 of 3.pdf'), sourceWords(t, 'alone'), sourceWords(t, 'dream x')].map((text) => RAW.test(text))).toEqual([false, false, false, false])
    expect([valueWords(t, null), valueWords(t, { a: 1 }), valueWords(t, 'x')].every((text) => text !== '' && !RAW.test(text))).toBe(true)
    expect([fieldLabel(t, 'rule', 'table'), fieldLabel(t, 'object', 'table'), fieldLabel(t, 'object', 'something_new')]).toEqual(['The table that decides', 'Where it lies', 'something_new'])
  })
})

test('every kind, state, risk, decision and refusal has its text in every language', () => {
  const keys = [
    ...STUDIO_MAP_KINDS.flatMap((kind) => [`kind.${kind}`, `about.${kind}`]), ...STUDIO_MAP_STATES.map((state) => `state.${state}`), ...MAP_STATES.map((state) => `filter.states.${state}`), ...STUDIO_MAP_RISKS.map((risk) => `risk.${risk}`),
    ...STUDIO_MAP_DECISIONS.flatMap((decision) => [`history.${decision}`, `did.${decision}`, `done.${decision}`]), ...STUDIO_MAP_REFUSALS.map((reason) => `refused.${reason}`), ...STUDIO_MAP_BLOCKS.map((block) => `refused.${block}`),
    ...['guess', 'question', 'warning'].map((kind) => `point.${kind}`), ...['passed', 'failed', 'not_run'].map((outcome) => `check.${outcome}`), ...['key', 'match', 'description', 'model', 'person'].map((method) => `found.${method}`),
  ]
  for (const language of SUPPORTED_LANGUAGE_CODES) {
    const messages = i18n.getResourceBundle(language, 'translation') as Record<string, string>
    expect(keys.filter((key) => !messages[`studio.map.${key}`]), language).toEqual([])
  }
  for (const kind of STUDIO_MAP_KINDS) expect(kindWord(t, kind)).not.toMatch(RAW)
})

describe('what changed', () => {
  const { kind, content } = example('everything/may-close.yaml')
  const changed = (path: (string | number)[], value: unknown) => withValue(content, path, value) as Record<string, unknown>

  test('is said in the sentences of the comparison, the riskiest first', () => {
    expect(changeLines(t, kind, content, content)).toEqual([])
    const lines = textOf(changeLines(t, kind, content, changed(['title'], 'May it be opened?')))
    expect(lines.length).toBe(1)
    expect(lines[0]).toContain('May it be opened?')
    expect(lines.join()).not.toMatch(RAW)
    const action = example('refund/book-refund.yaml').content
    const more = withValue(withValue(action, ['title'], 'Pay it out'), ['limit', 'max'], '9000.00') as Record<string, unknown>
    // a sentence about a field names it, also when the field has no title
    const orders = { id: 'order', title: 'Orders', key: ['id'], fields: { id: { type: 'integer' } } }
    const [column] = changeLines(t, 'object', orders, { ...orders, fields: { ...orders.fields, express: { type: 'boolean' } } })
    expect(column).toMatchObject({ form: 'sentence', inside: ['Field express'] })
    const risky = changeLines(t, 'action', action, more)
    expect(risky.map((line) => line.form === 'sentence' && line.risk)).toEqual(['riskier', 'neutral'])
    expect(textOf(risky)[0]).toMatch(/^The limit was raised\. .*9,000\.00.*5,000\.00/)
  })

  test('another description is said once, whatever the entry is', () => {
    for (const { from: file, kind, content: one, rule } of EXAMPLES) if (typeof one.description === 'string') expect([file, changeLines(t, kind, one, { ...one, description: 'Said in another way.' }, rule).length]).toEqual([file, 1])
  })

  test('every single value of every example that is changed is said, with no gap', () => {
    const wrong: string[] = []
    let count = 0
    for (const { from, kind, content, rule } of EXAMPLES) {
      for (const { path, value } of valueGroups(kind, content).flatMap(({ values }) => values)) {
        if (typeof value !== 'number' && typeof value !== 'boolean') continue
        count++
        const after = withValue(content, path, typeof value === 'number' ? value + 1 : !value) as Record<string, unknown>
        const lines = textOf(changeLines(t, kind, content, after, rule))
        if (lines.length === 0 || RAW.test(lines.join())) wrong.push(`${from} ${path.join('.')}: ${lines.join(' / ')}`)
      }
    }
    expect(count).toBeGreaterThan(20)
    expect(wrong).toEqual([])
  })

  test('a draft that is not complete is compared field by field', () => {
    const before = { id: 'may-close', title: 'A' }
    const lines = textOf(changeLines(t, 'rule', before, { ...before, table: { rows: 5 }, title: 'B' }))
    expect(lines).toEqual(['Title: A > B', 'The table that decides: none > rows: 5'])
  })

  test('one side of a change is put into the content, and the entry of the page stays as it is', () => {
    const now = { id: 'a', title: 'New', limit: { max: '5' } }
    const text = JSON.stringify(now)
    expect(withSide(now, [{ path: ['title'], before: 'Old', after: 'New' }, { path: ['limit', 'max'], after: '5' }, { path: ['description'], before: 'Was here' }, { path: ['source', 'ref'], before: 'x' }, { path: ['valid', 'from'], before: '2027-01-01' }], 'before'))
      .toEqual({ id: 'a', title: 'Old', limit: {}, description: 'Was here', valid: { from: '2027-01-01' } })
    expect(JSON.stringify(now)).toBe(text)
  })
})

describe('the form', () => {
  test('has every single value of an entry once, with the place of it in words', () => {
    const { content } = example('everything/may-close.yaml')
    const groups = valueGroups('rule', content)
    expect(groups[0]!.field).toBe('table')
    // another id is another entry, and another owner is a decision of its own
    for (const field of ['id', 'owner']) expect({ field, isThere: content[field] !== undefined, isAsked: groups.some((group) => group.field === field) }).toEqual({ field, isThere: true, isAsked: false })
    const places = groups[0]!.values.map(({ path, value }) => `${placeWords(content, path)} = ${String(value)}`)
    expect(places).toContain('rows, near, when, amount, less = 10.00')
    expect(places).toContain('rows, near, when, country, 2 = AT')
    expect(new Set(groups.flatMap(({ values }) => values.map(({ path }) => JSON.stringify(path)))).size).toBe(groups.flatMap(({ values }) => values).length)
  })

  test('changes one value and nothing else', () => {
    for (const { kind, content } of EXAMPLES) {
      const text = JSON.stringify(content)
      for (const { path, value } of valueGroups(kind, content).flatMap(({ values }) => values)) {
        const next = withValue(content, path, 'CHANGED')
        expect(JSON.stringify(withValue(next, path, value))).toBe(text)
        expect(JSON.stringify(next)).toContain('CHANGED')
      }
      expect(JSON.stringify(content)).toBe(text)
    }
    expect(withValue({ id: 'a' }, ['valid', 'from'], '2027-01-01')).toEqual({ id: 'a', valid: { from: '2027-01-01' } })
    expect(withValue({ id: 'a', b: 1 }, ['b'], undefined)).toEqual({ id: 'a' })
  })

  test('a number stays a whole number, and an empty end stays "no end"', () => {
    expect([typedAs(5, ' 12 '), typedAs(5, '-3'), typedAs(5, '1.5'), typedAs(5, ''), typedAs(5, '1e3'), typedAs(5, '9'.repeat(20)), typedAs(5, '１２')]).toEqual([{ value: 12 }, { value: -3 }, null, null, null, null, null])
    expect([typedAs(null, ''), typedAs(null, '2027-01-01'), typedAs('a', ''), typedAs('5', '6')]).toEqual([{ value: null }, { value: '2027-01-01' }, { value: '' }, { value: '6' }])
  })

  test('a copy from Word or a PDF leaves the signs behind that nobody sees', () => {
    expect([typedAs('DE', 'D\u00adE\u200b'), typedAs(5, '\u200e12\u200b'), typedAs(null, '2027-01-01\ufeff'), typedAs('a', 'New\u00a0York ')]).toEqual([{ value: 'DE' }, { value: 12 }, { value: '2027-01-01' }, { value: 'New\u00a0York ' }])
  })
})

describe('why a decision was refused', () => {
  const conflict = (details: unknown) => ({ status: 409, code: 'conflict', details })
  test('each reason has its sentence, with the name of who was faster', () => {
    for (const reason of STUDIO_MAP_REFUSALS) {
      const problem = mapProblem(t, conflict({ reason })) as { text: string }
      expect(problem.text, reason).toBeTruthy()
      expect(problem.text, reason).not.toMatch(RAW)
    }
    const last = { id: '00000000-0000-4000-8000-000000000002', decision: 'approve', person: { id: '00000000-0000-4000-8000-000000000001', name: 'Olivia' }, at: AT, note: '', digest: null, version: 2 }
    expect((mapProblem(t, conflict({ reason: 'decided', last })) as { text: string }).text).toMatch(/because Olivia was faster \(approved, Dec 20, 2026/)
    expect((mapProblem(t, conflict({ reason: 'decided', last: { ...last, person: null } })) as { text: string }).text).toContain('Somebody who is not here any more')
  })
  test('another failure is said as everywhere else in Studio, and a full map has its number', () => {
    expect(conflictOf({ status: 500, code: 'internal' })).toBeNull()
    expect(conflictOf(conflict({ reason: 'only_a_newer_app_knows' }))).toBeNull()
    expect(mapProblem(t, { status: 500, code: 'internal' })).not.toHaveProperty('text')
    expect((mapProblem(t, { status: 409, code: 'limit_reached', details: { limit: 'studio_map_entries_per_project', max: 20_000 } }) as { text: string }).text).toBe('The map of a project can have at most 20000 entries. First take out some that no agent needs.')
  })
})

describe('what somebody wrote into an entry and did not save', () => {
  const rule = { title: 'Limits', valid: { from: '2027-01-01', until: '2027-12-31' }, limit: 5000, note: null, rows: [{ id: 'small', most: 100, ask: false }, { id: 'large', most: 900, ask: true }] }
  const at = (path: (string | number)[], value: string | boolean, place = placeWords(rule, path)): NewValue => ({ path, place, value })

  test('is put on the entry as the kind of value that stands there', () => {
    const { content, wrong } = withNewValues(rule, [at(['title'], 'Limits of 2027'), at(['limit'], ' 6000 '), at(['rows', 1, 'ask'], false), at(['note'], ''), at(['description'], 'New')])
    expect(content).toEqual({ ...rule, title: 'Limits of 2027', limit: 6000, description: 'New', rows: [rule.rows[0]!, { ...rule.rows[1]!, ask: false }] })
    expect(wrong).toEqual([])
    // the entry itself is not touched
    expect(rule.limit).toBe(5000)
  })
  test('what is no whole number is said and changes nothing', () => {
    expect(withNewValues(rule, [at(['limit'], '12,5'), at(['rows', 0, 'most'], '')])).toEqual({ content: rule, wrong: [['limit'], ['rows', 0, 'most']] })
  })
  test('an empty last day is no end', () => {
    expect(withNewValues(rule, [at(['valid', 'until'], '')]).content.valid).toEqual({ from: '2027-01-01', until: null })
    // an entry that came from a service says nothing about its days: a first day alone means that it has no end
    const { valid: _none, ...fresh } = rule
    expect(withNewValues(fresh, [at(['valid', 'from'], '2027-01-01')]).content.valid).toEqual({ from: '2027-01-01', until: null })
    expect(withNewValues(fresh, [at(['valid', 'from'], '2027-01-01'), at(['valid', 'until'], '2027-12-31')]).content.valid).toEqual({ from: '2027-01-01', until: '2027-12-31' })
    expect(withNewValues(fresh, [at(['title'], 'Bounds')]).content).not.toHaveProperty('valid')
    expect(withNewValues({ ...rule, valid: { from: '2027-01-01' } }, []).content.valid).toEqual({ from: '2027-01-01' })
  })
  test('finds its place in the entry as somebody else left it, and never gets into another row', () => {
    const most = at(['rows', 1, 'most'], '950')
    expect(hasPlace({ ...rule, limit: 1 }, most)).toBe(true)
    // the row before it was taken out, and another one stands in its place
    expect(hasPlace({ ...rule, rows: [rule.rows[1]!] }, most)).toBe(false)
    expect(hasPlace({ ...rule, rows: [rule.rows[1]!, rule.rows[0]!] }, most)).toBe(false)
    expect(hasPlace({ title: 'x' }, at(['limit'], '1'))).toBe(false)
    for (const path of [['title'], ['description'], ['valid', 'until']]) expect(hasPlace({}, at(path, 'x'))).toBe(true)
  })
  test('is known again after a reload, and nothing else is taken for it', () => {
    const change = { whole: null, values: [at(['rows', 1, 'most'], '950'), at(['rows', 0, 'ask'], true)], text: null }
    expect(isUnsavedChange(JSON.parse(JSON.stringify(change)))).toBe(true)
    expect(isUnsavedChange({ whole: { title: 'x' }, values: [], text: 'title: x' })).toBe(true)
    for (const other of [null, {}, { ...change, values: null }, { ...change, values: [{ path: 'title', place: '', value: 'x' }] }, { ...change, values: [{ path: ['a'], place: '', value: 1 }] }, { ...change, whole: 'x' }, { ...change, text: 1 }]) {
      expect(isUnsavedChange(other), JSON.stringify(other)).toBe(false)
    }
  })
})
