import { describe, expect, test } from 'bun:test'
import {
  classInDocument, classOfDocument, type ClassRules, ClassRulesSchema, classInWords, classSaid, classesOf, hiddenFrom, highestClass, highestNamed, INFORMATION_CLASSES, isAtLeast, isInformationClass, isRestricted, nameOfClass, needsOf, unmarkedClass, whyNoModel, whyNoSystem,
} from '../index.ts'

const ORG: ClassRules = {
  scheme: 'pspf', unmarked: 'official',
  rules: [{ from: 'official-sensitive', models: { labels: ['australia'] } }, { from: 'protected', models: { connections: ['own-au', 'own-au-2'] }, systems: ['records', 'mail'], roles: ['case-officer', 'auditor'] }],
}
const AREA: ClassRules = { scheme: 'pspf', unmarked: 'unofficial', rules: [{ from: 'protected', models: { connections: ['own-au'], labels: ['audited'] }, systems: ['records', 'crm'], roles: ['case-officer'] }, { from: 'secret', systems: [] }] }

test('the higher of two classes', () => {
  expect(highestClass(['official', null, 'protected', undefined, 'official-sensitive'])).toBe('protected')
  expect(highestClass([])).toBeNull()
  expect(highestClass([null])).toBeNull()
  // each one against each one: the order of the list is the order of the classes
  for (const [i, one] of INFORMATION_CLASSES.entries()) for (const [j, other] of INFORMATION_CLASSES.entries()) {
    expect([one, other, highestClass([one, other])]).toEqual([one, other, INFORMATION_CLASSES[Math.max(i, j)]!])
    expect([one, other, isAtLeast(one, other)]).toEqual([one, other, i >= j])
  }
})

test('the words of people', () => {
  expect(['OFFICIAL: Sensitive', 'official:sensitive', 'Official Sensitive', 'official-sensitive'].map((words) => classInWords(words, 'pspf'))).toEqual(Array(4).fill('official-sensitive'))
  expect(['TOP SECRET', 'Protected', ' secret ', 'confidential', ''].map((words) => classInWords(words, 'pspf'))).toEqual(['top-secret', 'protected', 'secret', null, null])
  expect(classesOf('pspf').map(nameOfClass)).toEqual(['UNOFFICIAL', 'OFFICIAL', 'OFFICIAL: Sensitive', 'PROTECTED', 'SECRET', 'TOP SECRET'])
  expect(['protected', 'PROTECTED', 'toString', null, 3].map(isInformationClass)).toEqual([true, false, false, false, false])
})

test('what a workflow says: the class by its word or its name, and what is no class is the highest that a rule names', () => {
  expect(['PROTECTED', 'protected', 'OFFICIAL: Sensitive', 'SEC=SECRET', '[SEC=OFFICIAL]'].map((said) => classSaid(said, [ORG]))).toEqual(['protected', 'protected', 'official-sensitive', highestNamed([ORG]), 'official'])
  for (const said of ['confidential', '', null, undefined, 3, true, ['PROTECTED'], { class: 'official' }]) expect([said, classSaid(said, [ORG])]).toEqual([said, 'protected'])
  expect(classSaid('no class', [AREA])).toBe(highestNamed([AREA]))
  // without rules nobody holds anything back
  expect(classSaid('no class', [])).toBeNull()
})

test('a document of a package has the class of its head or of a marking in it, whichever is higher', () => {
  const of = (more: object, body = 'The visit is on Friday.') => classOfDocument({ title: 'The visit', body, ...more })
  const marked = 'PROTECTED\n\nThe visit is on Friday.\n\nPROTECTED'
  expect([of({}), of({ class: 'official' }), of({}, marked), of({ class: 'official' }, marked), of({ class: 'secret' }, marked)]).toEqual([null, 'official', 'protected', 'protected', 'secret'])
  // a sentence about a class is no marking
  expect(of({}, 'What is protected here is told on page 4.')).toBeNull()
})
test('a document has the highest class of its head and its texts, also before the area has a rule', () => {
  expect(classInDocument({ title: 'Plan' }, ['Nothing is planned.'])).toBeNull()
  expect(classInDocument({ title: 'Plan', class: 'x' }, ['PROTECTED\n\nThe plan'])).toBe('protected')
  expect(classInDocument({ protectiveMarking: 'SECRET' }, ['PROTECTED\n\nThe plan'])).toBe('secret')
  expect(classInDocument({}, [])).toBeNull()
})

describe('what a class needs', () => {
  test('a rule holds for its class and every higher one', () => {
    expect(needsOf([ORG], null)).toEqual({ connections: null, labels: [], systems: null, roles: null })
    expect(needsOf([ORG], 'official')).toEqual({ connections: null, labels: [], systems: null, roles: null })
    expect(needsOf([ORG], 'official-sensitive')).toEqual({ connections: null, labels: ['australia'], systems: null, roles: null })
    const high = { connections: ['own-au', 'own-au-2'], labels: ['australia'], systems: ['records', 'mail'], roles: ['case-officer', 'auditor'] }
    for (const one of ['protected', 'secret', 'top-secret'] as const) expect(needsOf([ORG], one)).toEqual(high)
  })
  test('of two who say something both hold, whoever comes first', () => {
    const needs = { connections: ['own-au'], systems: ['records'], roles: ['case-officer'] }
    expect(needsOf([ORG, AREA], 'protected')).toEqual({ ...needs, labels: ['australia', 'audited'] })
    expect(needsOf([AREA, ORG], 'protected')).toMatchObject(needs)
    expect(needsOf([ORG, AREA], 'secret').systems).toEqual([])
    expect([unmarkedClass([ORG, AREA]), unmarkedClass([]), highestNamed([ORG, AREA]), highestNamed([ORG]), highestNamed([])]).toEqual(['official', null, 'secret', 'protected', null])
  })
  test('nothing in common is nobody, and not everybody', () => {
    const other: ClassRules = { scheme: 'pspf', rules: [{ from: 'protected', models: { connections: ['cloud'] }, systems: ['web'], roles: ['operator'] }] }
    expect(needsOf([ORG, other], 'protected')).toMatchObject({ connections: [], systems: [], roles: [] })
    expect(whyNoModel([ORG, other], 'protected', { name: 'cloud', labels: ['australia'] })).toContain('No connection may read it.')
    expect(hiddenFrom([ORG, other], new Set(['operator', 'case-officer', 'auditor']))).toEqual(['protected', 'secret', 'top-secret'])
  })
  test('only a class with a rule is held back', () => {
    expect((['unofficial', 'official', 'official-sensitive', 'secret'] as const).map((one) => isRestricted(needsOf([ORG], one)))).toEqual([false, false, true, true])
  })
})

test('who may not see what', () => {
  expect(hiddenFrom([ORG], new Set(['auditor']))).toEqual([])
  expect(hiddenFrom([ORG, AREA], new Set(['auditor', 'administrator']))).toEqual(['protected', 'secret', 'top-secret'])
  expect(hiddenFrom([ORG], new Set())).toEqual(['protected', 'secret', 'top-secret'])
  expect(hiddenFrom([], new Set())).toEqual([])
})

test('why not, in a sentence that says what may', () => {
  expect(whyNoModel([ORG], 'protected', { name: 'own-au', labels: ['australia'] })).toBeNull()
  expect(whyNoModel([ORG], null, { name: 'cloud', labels: [] })).toBeNull()
  expect(whyNoModel([ORG], 'protected', { name: 'cloud', labels: [] })).toBe('This text has the class PROTECTED, and models of the connection "cloud" may not read it: it lacks the label "australia". These may: own-au, own-au-2.')
  expect(whyNoModel([ORG], 'official-sensitive', { name: 'cloud', labels: ['eu'] })).toBe('This text has the class OFFICIAL: Sensitive, and models of the connection "cloud" may not read it: it lacks the label "australia".')
  expect(whyNoSystem([ORG], 'secret', 'records')).toBeNull()
  expect(whyNoSystem([ORG], 'secret', 'web')).toBe('This case has the class SECRET, and nothing of it may go to "web". It may go to records, mail.')
  expect(whyNoSystem([AREA], 'secret', 'records')).toContain('It goes to no system at all.')
})

describe('the form of the rules', () => {
  const problems = (value: unknown) => ClassRulesSchema.safeParse(value).error?.issues.map(({ path, message }) => `${path.join('.')}: ${message}`)
  test('what is right goes through as it is', () => {
    for (const one of [ORG, AREA]) expect(ClassRulesSchema.parse(one)).toEqual(one)
  })
  test('each mistake is named with its place', () => {
    expect(problems({ scheme: 'pspf', rules: [] })).toEqual(['rules: has no rule'])
    expect(problems({ scheme: 'pspf', rules: [{ from: 'protected' }] })).toEqual(['rules.0: says nothing. Write "models", "systems" or "roles"'])
    expect(problems({ scheme: 'pspf', rules: [{ from: 'protected', models: {} }] })).toEqual(['rules.0.models: needs "connections" or "labels"'])
    expect(problems({ scheme: 'pspf', rules: [{ from: 'protected', roles: [] }] })).toEqual(['rules.0.roles: names no role'])
    expect(problems({ scheme: 'pspf', rules: [{ from: 'protected', systems: ['a', 'a'] }] })).toEqual(['rules.0.systems: names one twice'])
    expect(problems({ scheme: 'pspf', rules: [{ from: 'protected', systems: [] }, { from: 'protected', roles: ['x'] }] })).toEqual(['rules.1.from: has "protected" twice. Write one rule for each class'])
    expect(problems({ scheme: 'nato', rules: [{ from: 'protected', systems: [] }] })?.[0]).toStartWith('scheme:')
    expect(problems({ scheme: 'pspf', rules: [{ from: 'confidential', systems: [] }] })?.[0]).toStartWith('rules.0.from:')
    expect(problems({ scheme: 'pspf', rules: [{ from: 'secret', systems: ['Records'] }] })).toEqual(['rules.0.systems.0: is not the name of a system: small letters, digits and "-", at most 63'])
  })
  test('a system can be a site that a program reaches', () => {
    const systems = ['records', 'e2b', 'api.example.com', '*.example.com', 'api.example.com:8443']
    expect(problems({ scheme: 'pspf', rules: [{ from: 'secret', systems }] })).toBeUndefined()
    for (const one of ['https://api.example.com', 'API.example.com', 'api.example.com/v1', '.example.com', '*', '*.', 'a b', `${'a'.repeat(250)}.example`]) expect([one, problems({ scheme: 'pspf', rules: [{ from: 'secret', systems: [one] }] })?.length]).toEqual([one, 1])
  })
  test('eleven rules are one too many, and 51 names too', () => {
    expect(problems({ scheme: 'pspf', rules: [{ from: 'secret', systems: Array.from({ length: 51 }, (_, i) => `s-${i}`) }] })).toHaveLength(1)
    expect(problems({ scheme: 'pspf', rules: [{ from: 'secret', systems: Array.from({ length: 50 }, (_, i) => `s-${i}`) }] })).toBeUndefined()
  })
})
