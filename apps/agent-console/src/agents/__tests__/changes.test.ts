import { expect, test } from 'bun:test'
import { CHANGE_KEYS, THING_KINDS, describeChanges } from '@nexgile/agent-spec/changes'
import type { ChangeRefusal, InstallRefusal } from '@nexgile/agent-runtime/releases'
import { PART_NAMES } from '@nexgile/agent-spec/schema'
import { everyChange, largerChanges } from '@nexgile/agent-spec/changes/__tests__/every-change'
import { LANGUAGES, LOCALES, textsOf } from '../../i18n/all.ts'
import { changeWords, refusalText, unclearText, valueText, type ReleaseChange } from '../changes.ts'

const en = textsOf('en')
const de = textsOf('de')
const plain = (text: string | null): string | null => text && text.replace(/\u00a0/g, ' ')
const CHANGE: ReleaseChange = { key: 'action.limit', kind: 'changed', risk: 'riskier', part: 'actions', id: 'book-refund', title: 'Book a refund', inside: [], before: { sum_of: '${input.amount}', currency: 'EUR', max: '5000.00', per: 'day', for: 'agent' }, after: { sum_of: '${input.amount}', currency: 'EUR', max: '8000.00', per: 'day', for: 'agent' }, isCut: false }
const PAY = { what: 'step', id: 'pay', title: 'Pay it back' }

test('everything that can be different in a package has a name in each language, and no name is left over', () => {
  for (const language of LANGUAGES) {
    const names = Object.keys(LOCALES[language]).filter((key) => key.startsWith('agents.change.') && !/^agents\.change\.(?:did|value)\.|^agents\.change\.called$/.test(key))
    expect(names.map((name) => name.slice('agents.change.'.length)).sort()).toEqual(CHANGE_KEYS.map(({ key }) => key).sort())
  }
})

test('a change in words: where it is, what is different, and both values', () => {
  const words = changeWords(en, CHANGE)
  expect({ ...words, before: plain(words.before), after: plain(words.after) }).toEqual({ where: 'Action “Book a refund”', what: 'Limit', before: 'At most EUR 5,000.00 a day, for each agent. It adds up ${input.amount}.', after: 'At most EUR 8,000.00 a day, for each agent. It adds up ${input.amount}.' })
  expect(plain(changeWords(de, CHANGE).after)).toBe('Höchstens 8.000,00 EUR am Tag, für jeden Agenten. Zusammengezählt wird ${input.amount}.')
  expect(changeWords(en, { ...CHANGE, key: 'step.deadline', part: 'workflows', id: 'refund', title: 'Refund', inside: [PAY], before: '48h', after: '3d' })).toEqual({ where: 'Workflow “Refund” › Step “Pay it back”', what: 'Deadline', before: '48 hours', after: '3 days' })
  // a value that came or went stands on one side only
  expect(changeWords(en, { ...CHANGE, key: 'agent.tools', kind: 'added', part: 'agents', id: 'clerk', title: 'Clerk', before: undefined, after: 'action:book-refund' })).toEqual({ where: 'Agent “Clerk”', what: 'New: Tool', before: null, after: 'action:book-refund' })
})

test('a number with one meaning and what agents may do with a column are named like everything else', () => {
  const turnover = { ...CHANGE, part: 'numbers', id: 'turnover', title: 'Turnover' }
  expect(changeWords(en, { ...turnover, key: 'number.formula', before: 'sum(gross)', after: 'sum(net)' })).toEqual({ where: 'Number with one meaning “Turnover”', what: 'How it is worked out', before: 'sum(gross)', after: 'sum(net)' })
  expect(changeWords(de, { ...turnover, key: 'number', kind: 'added', before: undefined, after: { id: 'turnover' } })).toEqual({ where: '', what: 'Neu: Zahl mit einer Bedeutung „Turnover“', before: null, after: null })
  const orders = { ...CHANGE, part: 'objects', id: 'order', title: 'Orders' }
  expect(changeWords(en, { ...orders, key: 'object.questions.rows', kind: 'removed', before: { who: 'role:sales-de', where: 'region = "DE"' }, after: undefined })).toEqual({ where: 'Object “Orders”', what: 'Gone: Which rows a role sees', before: 'who: the role “sales de”, where: region = "DE"', after: null })
  expect(changeWords(en, { ...orders, key: 'object_field.agents_may', inside: [{ what: 'field', id: 'name', title: 'Name' }], before: ['show', 'group'], after: 'never' })).toMatchObject({ before: 'show, group', after: 'never' })
})

test('a thing that came, went or moved is named itself, and its whole content is not poured out', () => {
  const step = { ...CHANGE, key: 'step', part: 'workflows', id: 'refund', title: 'Refund', inside: [PAY] }
  expect(changeWords(en, { ...step, kind: 'added', before: undefined, after: { id: 'pay' } })).toEqual({ where: 'Workflow “Refund”', what: 'New: Step “Pay it back”', before: null, after: null })
  expect(changeWords(en, { ...step, kind: 'removed', before: { id: 'pay' }, after: undefined })).toEqual({ where: 'Workflow “Refund”', what: 'Gone: Step “Pay it back”', before: null, after: null })
  expect(changeWords(en, { ...step, kind: 'renamed', before: 'pay', after: 'pay-back' })).toEqual({ where: 'Workflow “Refund”', what: 'Has another id now: Step “Pay it back”', before: 'pay', after: 'pay-back' })
  expect(changeWords(en, { ...step, kind: 'moved', before: {}, after: { behind: { what: 'step', id: 'ask', title: 'Ask' }, in: { what: 'branch', title: 'Large' } } })).toMatchObject({ before: 'the first', after: 'behind Step “Ask”, Branch “Large”' })
  expect(changeWords(en, { ...CHANGE, key: 'agent', kind: 'added', part: 'agents', id: 'reader', title: 'Reader', before: undefined, after: { id: 'reader' } })).toEqual({ where: '', what: 'New: Agent “Reader”', before: null, after: null })
  expect(changeWords(en, { ...CHANGE, key: 'policy.statement', kind: 'added', part: 'policies', id: 'refund', title: undefined, inside: [{ what: 'statement', title: 'permit all' }], before: undefined, after: 'permit (…)' })).toMatchObject({ where: 'Policies “refund”', what: 'New: Statement “permit all”' })
})

test('another name of an action, an agent or a workflow says what begins anew; every other thing that nobody can judge says so', () => {
  const anew = (['action', 'agent', 'workflow'] as const).map((key) => [en, de].map((texts) => unclearText(texts, { key, kind: 'renamed' })))
  expect(new Set(anew.flat()).size).toBe(6)
  expect(anew[0]).toEqual([expect.stringContaining('the same work can be done a second time'), expect.stringContaining('kann dieselbe Arbeit ein zweites Mal getan werden')])
  for (const change of [{ key: 'action', kind: 'changed' }, { key: 'step', kind: 'renamed' }, { key: 'rule.expressions', kind: 'changed' }] as const) expect(unclearText(en, change)).toBe('From the file, nobody can say whether that is more or less.')
})

test('values in words, and signs that hide in a text are seen', () => {
  expect(([null, '', [], true, false, 1234.5, '10m', 'role:finance-lead', { amount: '0.20', currency: 'EUR' }, ['a', 'b'], { a: 1, b: { c: 'x' } }, 'Pay \u202eback'] as unknown[]).map((value) => plain(valueText(en, value)))).toEqual([
    'nothing', 'nothing', 'nothing', 'yes', 'no', '1,234.5', '10 minutes', 'the role “finance lead”', 'EUR 0.20', 'a, b', 'a: 1, b: (c: x)', 'Pay [U+202E]back',
  ])
  expect(changeWords(en, { ...CHANGE, title: 'Pay \u202eback' }).where).toBe('Action “Pay [U+202E]back”')
})

test('every kind of file and everything that stands in one has a name, also a thing of the map, its sources and a word', () => {
  // the notes are for the people who build: nothing of them is compared
  for (const part of PART_NAMES.filter((one) => one !== 'notes')) for (const texts of [en, de]) expect(changeWords(texts, { ...CHANGE, key: 'x.y', part, id: 'a', title: 'A' }).where).not.toMatch(new RegExp(`^${part} `))
  const named = THING_KINDS.filter((what) => !['field', 'input', 'output', 'items'].includes(what)).map((what) => changeWords(en, { ...CHANGE, key: 'x.y', inside: [{ what, id: 'a' }] }).where.split(' › ')[1]!)
  expect(named.filter((name) => name.startsWith('Field “'))).toEqual([])
  expect(new Set(named).size).toBe(named.length)

  const customer = { ...CHANGE, part: 'things', id: 'customer', title: 'Customer', inside: [{ what: 'source', id: 'shop' }], before: undefined }
  expect(changeWords(en, { ...customer, key: 'thing_part', kind: 'added', after: { object: 'buyer' } })).toEqual({ where: 'Thing in several sources “Customer”', what: 'New: Source of a thing “shop”', before: null, after: null })
  expect(changeWords(de, { ...customer, key: 'key_rule.strip', kind: 'added', after: 'C-' })).toEqual({ where: 'Ding in mehreren Quellen „Customer“ › Quelle eines Dings „shop“', what: 'Neu: Was am Anfang seines Schlüssels wegfällt', before: null, after: 'C-' })
  expect(changeWords(en, { ...CHANGE, key: 'map_word.stands_for', part: 'words', id: 'buyer', title: 'Buyer', before: { thing: 'customer' }, after: { number: 'buyers' } })).toMatchObject({ where: 'Word of the company “Buyer”', what: 'What it stands for in the map' })
})

test('fields that are called like a word of ours are fields of the package, and an empty value is no place', () => {
  expect(valueText(en, { list: ['a'], in: 'x', behind: '5m' })).toBe('list: a, in: x, behind: 5 minutes')
  expect(valueText(en, { with: {} })).toBe('with: (nothing)')
})

test('for every small change of a package, the two sides never say the same', () => {
  const alike: string[] = []
  let count = 0
  for (const { what, before, after } of [...everyChange(), ...largerChanges()]) {
    for (const change of describeChanges(before, after).changes) {
      count++
      const words = changeWords(en, { ...change, words: undefined } as unknown as ReleaseChange)
      if (words.before !== null && words.before === words.after) alike.push(`${what}: ${words.before}`)
    }
  }
  expect(alike).toEqual([])
  expect(count).toBeGreaterThan(8_000)
}, 180_000)

test('every reason of the Runtime against a release has a sentence of the Console', () => {
  const reasons: Record<Exclude<InstallRefusal | ChangeRefusal, 'not_found' | 'reason_unusable'>, true> = {
    another_is_active: true, bad_signature: true, code_not_allowed: true, digest_differs: true, format_too_new: true, in_use: true, key_expired: true, key_revoked: true, missing_bases: true, missing_connections: true, missing_features: true, missing_labels: true, missing_models: true, missing_packages: true, missing_tools: true, packages_later: true, breaks_others: true, used_by_others: true, not_a_release: true, package_invalid: true,
    release_revoked: true, release_unusable: true, test_report_missing: true, tests_not_passed: true, unknown_key: true, version_taken: true,
  }
  for (const texts of [en, de]) for (const reason of Object.keys(reasons)) expect(refusalText(texts, reason)).toMatch(/[.:]$/)
})

test('a kind of change and a reason that only a newer Runtime knows do not break the page', () => {
  expect(changeWords(en, { ...CHANGE, key: 'action.color', part: 'colors' })).toMatchObject({ where: 'colors “Book a refund”', what: 'action.color' })
  expect([refusalText(en, 'missing_models'), refusalText(en, 'something_new'), refusalText(en, null)]).toEqual(['The settings name no model for a role that it uses.', null, null])
})
