/** RPL-9: what the page for closing an old system works out: where points and dates stand, what a form sends, and the sentences of refusals. */
import { describe, expect, test } from 'bun:test'
import { CLOSING_DATE_KINDS, CLOSING_KINDS, CLOSING_REFUSALS, CLOSING_ROLES } from '@nexgile/platform-client'
import en from '../../../../../../../packages/shared/src/i18n/locales/en.json'
import { askToFillShown } from '../ask-agent'
import { byKind, closingProblem, DATE_KIND_KEYS, dateStateOf, dayOf, fileFault, inOrder, KIND_KEYS, mayConfirm, mayConfirmDate, pointBody, pointChange, pointFaults, pointForm, ROLE_KEYS, stateOf } from '../model'
import { closing, date, feed, ID, list, ME, OTHER, point, proof } from './fixtures'

const said = (key: string) => (en as Record<string, string>)[key]
const refused = (code: string, details?: object) => Object.assign(new Error('x'), { code, details })

describe('where a point stands', () => {
  test('open, without its file, waiting for somebody else, done', () => {
    expect(stateOf(point())).toBe('open')
    expect(stateOf(point({ proof: proof({ kind: 'file' }) }))).toBe('file')
    expect(stateOf(point({ proof: proof() }))).toBe('second')
    expect(stateOf(point({ proof: proof(), done: true }))).toBe('done')
  })
  test('only somebody else looks at a proof, and only at one of data', () => {
    expect(mayConfirm(point({ proof: proof({ by: OTHER }) }), ID.me)).toBe(true)
    expect(mayConfirm(point({ proof: proof({ by: ME }) }), ID.me)).toBe(false)
    expect(mayConfirm(point({ proof: proof({ kind: 'file', by: OTHER }) }), ID.me)).toBe(false)
    expect(mayConfirm(point(), ID.me)).toBe(false)
    expect(mayConfirm(feed({ proof: proof({ by: OTHER }), done: true }), ID.me)).toBe(false)
  })
  test('a file that would be refused is told before it takes the place of the proof', () => {
    const file = (name: string, type: string, size = 10) => fileFault({ name, type, size })
    expect(fileFault(null)).toBe('specs.closing.proof.fileMissing')
    for (const [name, type] of [['record.pdf', 'application/pdf'], ['shot.png', 'image/png'], ['notes.md', ''], ['table.csv', 'text/csv']] as const) expect([name, file(name, type)]).toEqual([name, null])
    for (const [name, type] of [['tool.exe', 'application/x-msdownload'], ['page.html', 'text/html'], ['film.mp4', 'video/mp4'], ['noname', '']] as const) expect([name, file(name, type)]).toEqual([name, 'specs.editor.attachments.typeNotAllowed'])
    expect(file('empty.txt', 'text/plain', 0)).toBe('specs.editor.attachments.typeNotAllowed')
    expect(file('large.pdf', 'application/pdf', 10 * 1024 * 1024)).toBeNull()
    expect(file('large.pdf', 'application/pdf', 10 * 1024 * 1024 + 1)).toBe('specs.editor.attachments.tooLarge')
  })
  test('the kinds come in the order of the usual list, without empty ones', () => {
    expect(byKind([feed(), point({ kind: 'other' }), point()]).map(([kind]) => kind)).toEqual(['data_keep', 'interface', 'other'])
    expect(byKind([])).toEqual([])
  })
})

describe('where a date stands', () => {
  test('what is due comes first, then what waits for somebody, what is later, and what is done', () => {
    const due = date({ id: 'due', due: true, dueOn: '2026-12-01' })
    const second = date({ id: 'second', kind: 'delete', doneOn: '2026-12-02', waitsForSecond: true })
    const soon = date({ id: 'soon', dueOn: '2027-01-01' })
    const later = date({ id: 'later', dueOn: '2036-01-01' })
    const done = date({ id: 'done', doneOn: '2026-11-01' })
    expect([due, second, soon, later, done].map(dateStateOf)).toEqual(['due', 'second', 'later', 'later', 'done'])
    expect(inOrder([done, later, second, soon, due]).map((d) => d.id)).toEqual(['due', 'second', 'soon', 'later', 'done'])
  })
  test('only somebody else says that the data is gone', () => {
    const check = { id: ID.check, dueOn: '2026-12-01', worked: true, note: 'gone', by: OTHER, at: '2026-12-01T00:00:00.000Z', second: null }
    expect(mayConfirmDate({ waitsForSecond: true, checks: [check] }, ID.me)).toBe(true)
    expect(mayConfirmDate({ waitsForSecond: true, checks: [{ ...check, by: ME }] }, ID.me)).toBe(false)
    expect(mayConfirmDate({ waitsForSecond: false, checks: [check] }, ID.me)).toBe(false)
  })
  test('a day is the one the person has, not the one in Greenwich', () => {
    expect(dayOf(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05')
    expect(dayOf(new Date(2026, 11, 31, 0, 1))).toBe('2026-12-31')
  })
})

describe('the form of a point', () => {
  test('sends the details of its kind only, and nothing for an empty field', () => {
    const form = { ...pointForm(), name: '  Customer addresses ', keepYears: ' 10 ', why: 'Tax law', readers: '  ', otherSide: 'left over from another kind' }
    expect(pointBody(form)).toEqual({ kind: 'data_keep', name: 'Customer addresses', note: null, unknown: null, details: { keepYears: 10, why: 'Tax law', where: null, readers: null }, ownerId: null })
    expect(pointBody({ ...form, kind: 'interface' }).details).toEqual({ otherSide: 'left over from another kind' })
    expect(pointBody({ ...form, kind: 'job' }).details).toEqual({})
  })
  test('says what is wrong: no name, no years, too long; a field that does not show is never wrong', () => {
    const wrong = (over: Partial<ReturnType<typeof pointForm>>) => Object.keys(pointFaults({ ...pointForm(point()), ...over }))
    expect(wrong({})).toEqual([])
    expect(wrong({ name: '  ' })).toEqual(['name'])
    for (const years of ['0', '101', '-1', '1.5', '1e2', 'ten', '٣']) expect(wrong({ keepYears: years })).toEqual(['keepYears'])
    for (const years of ['', '1', '100', ' 7 ']) expect(wrong({ keepYears: years })).toEqual([])
    expect(wrong({ keepYears: 'ten', kind: 'job' })).toEqual([])
    expect(wrong({ why: 'x'.repeat(501) })).toEqual(['why'])
    expect(wrong({ why: 'x'.repeat(501), kind: 'interface' })).toEqual([])
    expect(wrong({ name: 'x'.repeat(200), note: 'x'.repeat(2_000), unknown: 'x'.repeat(1_000) })).toEqual([])
    expect(wrong({ name: 'x'.repeat(201), note: 'x'.repeat(2_001), unknown: 'x'.repeat(1_001) }).sort()).toEqual(['name', 'note', 'unknown'])
  })
  test('sends only what this person changed, on the version that is there now', () => {
    const opened = point({ note: 'as it was' })
    const form = pointForm(opened)
    expect(pointChange(opened, form, 9)).toBeNull()
    expect(pointChange(opened, { ...form, name: ' Invoices ' }, 9)).toBeNull()
    expect(pointChange(opened, { ...form, where: 'Archive shelf 5' }, 9)).toEqual({ version: 9, details: { where: 'Archive shelf 5' } })
    expect(pointChange(opened, { ...form, note: '', ownerId: ID.me }, 9)).toEqual({ version: 9, note: null, ownerId: ID.me })
    expect(pointChange(opened, { ...form, keepYears: '' }, 9)).toEqual({ version: 9, details: { keepYears: null } })
    // another kind sends the details of that kind
    expect(pointChange(opened, { ...form, kind: 'interface', otherSide: 'Bank' }, 9)).toEqual({ version: 9, kind: 'interface', details: { otherSide: 'Bank' } })
  })
})

describe('what goes wrong', () => {
  test('each refusal has its sentence', () => {
    for (const reason of CLOSING_REFUSALS) expect(said(closingProblem(refused('conflict', { reason })).key)).toBeTruthy()
    expect(closingProblem(refused('conflict', { reason: 'closing_same_person' })).stale).toBeUndefined()
    // turned off while a dialog was open: these changes, not all of Specs
    expect(closingProblem(refused('feature_disabled'))).toEqual({ key: 'specs.closing.off', stale: true })
    expect(closingProblem(refused('version_conflict', { version: 4 }))).toEqual({ key: 'specs.closing.errors.changed', stale: true })
  })
  test('a limit says which one, and its number', () => {
    expect(closingProblem(refused('limit_reached', { limit: 'closing_dates', max: 500 }))).toEqual({ key: 'specs.closing.errors.tooManyDates', values: { max: '500' } })
    expect(closingProblem(refused('limit_reached', { limit: 'closing_points' }))).toEqual({ key: 'specs.closing.errors.tooManyPoints', values: { max: '200' } })
  })
  test('anything else is said as on every page of the specs', () => {
    expect(closingProblem(new Error('offline')).key).not.toStartWith('specs.closing.')
    expect(closingProblem(refused('conflict', { reason: 'constructor' })).key).not.toStartWith('specs.closing.')
  })
  test('each kind, date and role has a name', () => {
    for (const key of [...CLOSING_KINDS.map((k) => KIND_KEYS[k]), ...CLOSING_DATE_KINDS.map((k) => DATE_KIND_KEYS[k]), ...CLOSING_ROLES.map((r) => ROLE_KEYS[r])]) expect(said(key)).toBeTruthy()
  })
})

describe('asking the agent to fill the list', () => {
  test('for who edits a list that is open, while its switches are on', () => {
    const on = () => true
    expect(askToFillShown('o', closing(), on)).toBe(true)
    expect(askToFillShown('o', closing({ mayEdit: false }), on)).toBe(false)
    expect(askToFillShown('o', closing({ list: null }), on)).toBe(false)
    expect(askToFillShown('o', closing({ list: list({ closed: { on: '2026-12-20', reason: null, by: ME, at: '2026-12-20T00:00:00.000Z' } }) }), on)).toBe(false)
    for (const off of ['specs.agent_chat', 'specs.agent_writes', 'specs.closing']) expect(askToFillShown('o', closing(), (_o, key) => key !== off)).toBe(false)
  })
})
