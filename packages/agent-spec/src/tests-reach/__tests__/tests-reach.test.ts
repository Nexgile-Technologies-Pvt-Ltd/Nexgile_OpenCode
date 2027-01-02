import { describe, expect, test } from 'bun:test'
import { checkIn } from '../../content-rules/index.ts'
import { problemOfTester, REAL_PEOPLE_CHECK, reachesNobody, realNow, type RealPeople, realPeopleIn, realPeopleOf, realPeopleWords, TestsReachSchema } from '../index.ts'

const NOBODY: RealPeople = { at: [], inPackage: false, answers: false, everybody: false }
const problemsOf = (value: unknown): string[] => TestsReachSchema.safeParse(value).error?.issues.map(({ path, message }) => `${path.join('.')}: ${message}`) ?? []

describe('the words about a test that reaches somebody for real', () => {
  test('name the fields, and no address', () => {
    expect(realPeopleWords({ ...NOBODY, at: ['/to', '/guests/1'] })).toBe('This is an area for tests, and somebody outside of the company would get this for real: “to”, “guests/1”. A person decides.')
    expect(realPeopleWords({ at: ['/to'], inPackage: true, answers: true, everybody: true })).toBe('This is an area for tests, and somebody outside of the company would get this for real: “to”, an address in the package, whoever is answered, everybody who can read it. A person decides.')
  })
  test('say the same in German', () => {
    expect(realPeopleIn('de', realPeopleWords({ at: ['/to', '/guests/1'], inPackage: true, answers: true, everybody: true }))).toBe('Das ist ein Testbereich, und jemand außerhalb des Unternehmens bekäme das wirklich: „to“, „guests/1“, eine Adresse im Paket, wer die Antwort bekommt, alle, die es lesen können. Ein Mensch entscheidet.')
    expect(checkIn('de', REAL_PEOPLE_CHECK, realPeopleWords({ ...NOBODY, answers: true }))).toEqual({ name: 'Ein Test, der echte Menschen erreicht', reason: 'Das ist ein Testbereich, und jemand außerhalb des Unternehmens bekäme das wirklich: wer die Antwort bekommt. Ein Mensch entscheidet.', isOurs: true })
  })
  test('tell a page again what they were made of', () => {
    for (const one of [{ ...NOBODY, at: ['/to'] }, { ...NOBODY, answers: true }, { at: ['/a/0/mail', '/b'], inPackage: true, answers: false, everybody: true }]) expect(realPeopleOf(realPeopleWords(one))).toEqual({ ...one, hasMore: false })
    for (const other of ['', 'This is an area for tests.', 'To judge the text could cost more.']) expect([realPeopleOf(other), realPeopleIn('de', other)]).toEqual([null, other])
  })
  test('stay short when many would get it, and a name of a field cannot end them or add somebody', () => {
    const many = realPeopleWords({ ...NOBODY, at: Array.from({ length: 30 }, (_, at) => `/to/${at}`) })
    expect(many).toContain('“to/9”, and more.')
    expect(realPeopleIn('de', many)).toContain('„to/9“, und weitere.')
    expect([realPeopleOf(many)!.at.length, realPeopleOf(many)!.hasMore]).toEqual([10, true])
    const odd = realPeopleWords({ ...NOBODY, at: ['/x”, everybody who can read it, “y'] })
    expect(realPeopleOf(odd)).toMatchObject({ at: ['/x   everybody who can read it   y'], everybody: false })
  })
})

describe('who may get something from tests', () => {
  test('is a domain, an address or a telephone number with its country, and a connection by its name', () => {
    expect(['agency.com', 'sub.agency.co.uk', 'tester@agency.com', 'tester@gmail.com', '+49 170 1234567'].map(problemOfTester)).toEqual([null, null, null, null, null])
    expect(TestsReachSchema.parse({ people: ['agency.com', 'tester@gmail.com', '+49 170 1234567'], connections: ['crm-sandbox'] })).toEqual({ people: ['agency.com', 'tester@gmail.com', '+49 170 1234567'], connections: ['crm-sandbox'] })
    expect(TestsReachSchema.parse({})).toEqual({ people: [], connections: [] })
  })
  test('is refused when it is something else, twice there, or too much', () => {
    expect(problemsOf({ people: ['0170 1234567'] })).toEqual([expect.stringContaining('people.0: is no domain')])
    for (const open of ['gmail.com', 'GMX.de ', 'web.de']) expect([open, problemsOf({ people: [open] })]).toEqual([open, ['people.0: is a domain at which everybody can get an address, and customers have theirs there too: name each address']])
    for (const wrong of ['', '*', 'com', '@agency.com', 'everybody', 'a b@c.de']) expect(problemsOf({ people: [wrong] })).toHaveLength(1)
    expect(problemsOf({ people: ['Agency.com', 'agency.com '] })).toEqual(['people: has the same one twice'])
    expect(problemsOf({ connections: ['Not a name'] })).toHaveLength(1)
    expect(problemsOf({ people: Array.from({ length: 201 }, (_, at) => `t${at}@agency.com`) })).toHaveLength(1)
    expect(problemsOf({ everybody: true })).toHaveLength(1)
  })
  test('is not asked about a domain that belongs to nobody', () => {
    for (const nobody of ['anna@shop.test', 'anna@example.com', 'anna@mail.example.org', 'anna@x.example', 'a@b.invalid', 'a@localhost', 'Anna@EXAMPLE.net.']) expect([nobody, reachesNobody(nobody)]).toEqual([nobody, true])
    for (const real of ['anna@gmail.com', 'anna@test.de', 'anna@myexample.com', 'anna@example.com.evil.org', 'test@contest']) expect([real, reachesNobody(real)]).toEqual([real, false])
  })
})

describe('who gets it, as it stands in the request', () => {
  const said = (real: Partial<RealPeople>, input: unknown, name = REAL_PEOPLE_CHECK) => realNow([{ name: 'size', reason: null }, { name, reason: realPeopleWords({ at: [], inPackage: false, answers: false, everybody: false, ...real }) }], input)

  test('what stands in the fields that the check names, each once', () => {
    expect(said({ at: ['/to/0', '/to/2', '/cc'] }, { to: ['anna@lampworld.com', 'mia@acme.com', 'ben@agency.com'], cc: 'anna@lampworld.com' })).toEqual({
      stands: [{ path: ['to', '0'], written: 'anna@lampworld.com' }, { path: ['to', '2'], written: 'ben@agency.com' }, { path: ['cc'], written: 'anna@lampworld.com' }],
      written: ['anna@lampworld.com', 'ben@agency.com'], hasMore: false, inPackage: false, answers: false, everybody: false,
    })
    expect(said({ at: ['/people/0/phone'] }, { people: [{ phone: 491701234567 }] })?.written).toEqual(['491701234567'])
  })

  test('whoever does not see the values reads none, and of a field that is gone that there are others', () => {
    for (const nothing of [null, undefined, {}, 'text', { to: [] }]) expect(said({ at: ['/to/0'] }, nothing)).toMatchObject({ stands: [], written: [], hasMore: false })
    expect(said({ at: ['/to/0', '/cc'] }, { to: ['anna@lampworld.com'] })).toMatchObject({ written: ['anna@lampworld.com'], hasMore: true })
    expect(said({ at: ['/constructor/name', '/to'] }, { to: { anna: 1 } })).toMatchObject({ written: [] })
  })

  test('without the check, and for a sentence that is not ours, there is nothing', () => {
    expect(said({ at: ['/to'] }, { to: 'anna@lampworld.com' }, 'another check')).toBeNull()
    expect(realNow([{ name: REAL_PEOPLE_CHECK, reason: 'Something else.' }], {})).toBeNull()
    expect(realNow([{ name: REAL_PEOPLE_CHECK, reason: null }], {})).toBeNull()
    expect(realNow([], {})).toBeNull()
  })
})
