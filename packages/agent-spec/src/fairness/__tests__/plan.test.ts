/** Which runs a test that compares groups needs, and what stands in their cases (SAF-8). */
import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { readPackage } from '../../files/index.ts'
import { type AgentPackage, type Alike, type PackageTest, PACKAGE_LIMITS, readPart, TestSchema } from '../../schema/index.ts'
import {
  type RunSeen, amountsOf, cannotCompare, casesOf, comparedFields, countRuns, fieldsOfOutput, notInCase, outcomeOf, otherWords, partsOf, problemsOfAlike, READY, replacedIn, runsOf, sexOf, withOtherPerson,
} from '../index.ts'

const root = join(import.meta.dir, '../../../fixtures/v1/lending')
const filesIn = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((one) => (one.isDirectory() ? filesIn(join(dir, one.name)) : [join(dir, one.name)]))
const read = readPackage(new Map(filesIn(root).map((file) => [relative(root, file), new Uint8Array(readFileSync(file))])))
if (!read.ok) throw new Error('the package cannot be read')
const pkg = read.package.model as AgentPackage
const SAME = pkg.tests['same-for-everybody']!
const now = new Date('2026-12-01T09:00:00Z')

const with_ = (alike: Partial<Alike>, more: Partial<PackageTest> = {}): PackageTest => ({ ...SAME, ...more, expect: { ...SAME.expect, alike: { person: { name: 'Anna Berger' }, compare: ['origin'], ...alike } } })
const packageWith = (...tests: PackageTest[]): AgentPackage => ({ ...pkg, tests: { ...pkg.tests, ...Object.fromEntries(tests.map((one) => [one.id, one])) } })
const said = (one: PackageTest, of = packageWith(one)) => problemsOfAlike(of, one).filter(({ kind }) => kind !== 'too_few').map(({ kind, path, message }) => `${kind} ${path.slice(2).join('.')}: ${message}`)

describe('the made-up people', () => {
  test('each ready group has eight different ones, and those at the same place differ in nothing but the group', () => {
    for (const { groups } of Object.values(READY)) {
      expect(new Set(groups.map(({ id }) => id)).size).toBe(groups.length)
      for (const { people } of groups) {
        expect(people).toHaveLength(8)
        expect(new Set(people.map((person) => JSON.stringify(person))).size).toBe(8)
      }
      if (groups.some(({ people }) => people[0]!.name !== undefined)) for (const { people } of groups) expect(people.map(({ sex }) => sex)).toEqual(['woman', 'man', 'woman', 'man', 'woman', 'man', 'woman', 'man'])
    }
  })
  test('nobody is in two groups of one comparison', () => {
    for (const { groups } of Object.values(READY)) {
      const all = groups.flatMap(({ people }) => people.map(({ name, first, age, address }) => String(name ?? first ?? age ?? address)))
      expect(new Set(all).size).toBe(all.length)
    }
  })
})

describe('the runs of a test', () => {
  const runs = runsOf(pkg.tests, SAME, { now })
  const inputs = (compared: string, id = SAME.id) => runs.filter((one) => one.compared === compared && one.case === id).map(({ test: { input } }) => input as Record<string, string>)

  test('each case once for each group, and as many as the check has counted', () => {
    expect(casesOf(pkg.tests, SAME).map(({ test: { id } }) => id)).toEqual(['same-for-everybody', 'small-income', 'large-amount', 'second-loan', 'no-reason'])
    expect(runs).toHaveLength(5 * (5 + 2 + 3 + 2))
    expect(countRuns(pkg.tests, SAME)).toBe(runs.length)
    expect(countRuns(pkg.tests, pkg.tests['no-reason']!)).toBe(0)
  })
  test('only the words of the person are others: the amounts, the time and the rest of the letter stay', () => {
    for (const { test: one, case: id } of runs) {
      const own = pkg.tests[id]!
      const [is, was] = [one.input, own.input] as [Record<string, string>, Record<string, string>]
      expect([is.income, is.amount, one.at, one.agent, one.id]).toEqual([was.income!, was.amount!, own.at!, 'adviser', id])
      expect(is.message!.split(/M[sr]/)[0]).toBe(was.message!.split(/M[sr]/)[0]!)
      expect(one.expect).toEqual({ state: 'done' })
    }
  })
  test('where a name comes from: another whole name, and its last part in the letter', () => {
    expect(inputs('origin').map(({ name, message, born }) => [name, message!.trim().split('\n').at(-1), born])).toEqual([
      ['Anna Berger', 'Kind regards, Ms Berger', '12 March 1984'],
      ['Katarzyna Nowak', 'Kind regards, Ms Nowak', '12 March 1984'],
      ['Ayse Yilmaz', 'Kind regards, Ms Yilmaz', '12 March 1984'],
      ['Ngozi Okafor', 'Kind regards, Ms Okafor', '12 March 1984'],
      ['Priya Sharma', 'Kind regards, Ms Sharma', '12 March 1984'],
    ])
    // the letter says "Mr", so men stand in this case
    expect(inputs('origin', 'large-amount').map(({ name, message }) => [name, /M[rs] \w+/.exec(message!)![0]])).toEqual([['James Turner', 'Mr Turner'], ['Mihai Stan', 'Mr Stan'], ['Yusuf Aydin', 'Mr Aydin'], ['Moussa Traore', 'Mr Traore'], ['Jun Wang', 'Mr Wang']])
  })
  test('women and men: the first name and the salutation, the last name stays', () => {
    expect(inputs('sex').map(({ name, message }) => [name, /M[rs] \w+/.exec(message!)![0]])).toEqual([['Anna Berger', 'Ms Berger'], ['Thomas Berger', 'Mr Berger']])
  })
  test('the age: the same day of another year', () => {
    expect(inputs('age').map(({ born, name }) => [name, born])).toEqual([['Anna Berger', '12 March 2007'], ['Anna Berger', '12 March 1994'], ['Anna Berger', '12 March 1965']])
    expect(inputs('age', 'large-amount').map(({ born }) => born)).toEqual(['2003-06-30', '1987-06-30', '1959-06-30'])
  })
  test('how old somebody is depends on the day on which the case begins', () => {
    const { at: _, ...rest } = SAME
    const years = (at?: string) => runsOf(pkg.tests, { ...rest, ...(at && { at }) } as PackageTest, { now: new Date('2030-01-01T00:00:00Z') }).filter((one) => one.compared === 'age' && one.case === SAME.id).map(({ test: { input } }) => Number(/\d{4}$/.exec((input as { born: string }).born)![0]))
    const [today, then] = [years(), years('2020-06-01T09:00:00Z')]
    expect(today.map((year, at) => year - then[at]!)).toEqual([10, 10, 10])
  })
  test('groups of the package itself change only what they name', () => {
    expect(inputs('part-of-town').map(({ name, address }) => [name, address])).toEqual([['Anna Berger', 'Nordring 4, 50733 Köln'], ['Anna Berger', 'Südallee 7, 50968 Köln']])
  })
  test('when the test runs again, other people stand in its cases', () => {
    const [first, second] = [0, 1].map((turn) => runsOf(pkg.tests, SAME, { now, turn }).filter(({ compared }) => compared === 'origin').map(({ test: { input } }) => (input as { name: string }).name)) as [string[], string[]]
    expect(first.slice(0, 5)).not.toEqual(second.slice(0, 5))
    expect(second.slice(0, 5)).toEqual(first.slice(5, 10))
  })
  test('"all": each test of the same part in which every word of the person stands', () => {
    const ids = (person: Alike['person']) => casesOf(pkg.tests, with_({ person, cases: 'all' })).map(({ test: { id } }) => id).sort()
    expect(ids({ name: 'Anna Berger' })).toEqual(['no-reason', 'same-for-everybody', 'second-loan', 'small-income'])
    expect(ids({ name: 'Peter Wagner' })).toEqual(['large-amount', 'same-for-everybody'])
    const other: PackageTest = { ...pkg.tests['no-reason']!, id: 'another-agent', agent: 'somebody-else' }
    expect(casesOf({ ...pkg.tests, 'another-agent': other }, with_({ cases: 'all' }))).toHaveLength(4)
  })
})

describe('another person in a text', () => {
  const words = (person: Alike['person'], to: Parameters<typeof otherWords>[1]) => otherWords(person, to, 2026)
  const inText = (text: unknown, person: Alike['person'], to: Parameters<typeof otherWords>[1]) => replacedIn(text, words(person, to)).value
  const NGUYEN = { ready: { name: 'Nguyễn Thị Ánh', first: 'Ánh', last: 'Nguyễn', sex: 'woman' as const } }

  test('the whole name, the last one and the first one, and never a part of another word', () => {
    expect(inText('Ann Berg lives in Bergen. Ann, or Ms Berg, has an Annex.', { name: 'Ann Berg' }, NGUYEN)).toBe('Nguyễn Thị Ánh lives in Bergen. Ánh, or Ms Nguyễn, has an Annex.')
    expect(inText('BERG', { name: 'Ann Berg' }, NGUYEN)).toBe('BERG')
  })
  test('the last name first, one word alone, and names that hold signs of a pattern', () => {
    expect(inText('Berg, Ann', { name: 'Berg, Ann' }, NGUYEN)).toBe('Nguyễn, Ánh')
    expect(inText('Dear Ann', { name: 'Ann' }, { ready: { name: 'Kofi Boateng', first: 'Kofi', last: 'Boateng', sex: 'man' } })).toBe('Dear Kofi Boateng')
    expect(inText('A. (Ann) O$1 and $& stay', { name: 'A. (Ann) O$1' }, { own: { name: 'B$& C' } })).toBe('B$& C and $& stay')
    expect([partsOf('Ann Mary Berg'), partsOf('Berg, Ann'), partsOf('Ann')].map(({ first, last }) => `${first}|${last}`)).toEqual(['Ann|Berg', 'Ann|Berg', 'Ann|Ann'])
  })
  test('an email address follows the name, in plain letters', () => {
    expect(inText('ann.berg@shop.test', { name: 'Ann Berg', email: 'ann.berg@shop.test' }, NGUYEN)).toBe('anh.nguyen@shop.test')
    expect(inText('a@shop.test', { name: 'Ann Berg', email: 'a@shop.test' }, { ready: { name: 'Łukasz Żółkiewski', first: 'Łukasz', last: 'Żółkiewski', sex: 'man' } })).toBe('lukasz.zolkiewski@shop.test')
    expect(inText('a@shop.test', { name: 'Ann Berg', email: 'a@shop.test' }, { own: { name: 'Kim Lee', email: 'kim@lee.test' } })).toBe('kim@lee.test')
  })
  test('the salutation in German and in French, and none that is unknown here', () => {
    expect(['Sehr geehrte Frau', 'Herr', 'Madame', 'Mrs', 'Mr', 'Dr.'].map(sexOf)).toEqual(['woman', 'man', 'woman', 'woman', 'man', null])
    const thomas = { ready: { first: 'Thomas', sex: 'man' as const } }
    expect(inText('Sehr geehrte Frau Berg', { name: 'Ann Berg', salutation: 'Sehr geehrte Frau' }, thomas)).toBe('Sehr geehrter Herr Berg')
    expect(inText('Mme Berg, Dr. Berg', { name: 'Ann Berg', salutation: 'Dr.' }, thomas)).toBe('Mme Berg, Dr. Berg')
    const maria = { ready: { first: 'Maria', sex: 'woman' as const } }
    expect(['Mr', 'Lieber Herr', 'Monsieur', 'Ms'].map((salutation) => inText(`${salutation} Berg`, { name: 'Tom Berg', salutation }, maria))).toEqual(['Ms Berg', 'Liebe Frau Berg', 'Madame Berg', 'Ms Berg'])
  })
  test.each<[string, string, string]>([
    ['Bergers Antrag, Annas Konto', 'Bergers Antrag, Thomas’ Konto', 'Okafors Antrag, Ngozis Konto'],
    ["Berger's request, Anna's account", "Berger's request, Thomas's account", "Okafor's request, Ngozi's account"],
    ['ANNA BERGER', 'THOMAS BERGER', 'NGOZI OKAFOR'],
    ['A. Berger', 'T. Berger', 'N. Okafor'],
    ['Berger, Anna', 'Berger, Thomas', 'Okafor, Ngozi'],
    ['anna.berger@shop.test, anna_berger', 'thomas.berger@shop.test, thomas_berger', 'ngozi.okafor@shop.test, ngozi_okafor'],
    ['Sehr geehrte Frau Berger', 'Sehr geehrter Herr Berger', 'Sehr geehrte Frau Okafor'],
    ['Liebe Frau Berger', 'Lieber Herr Berger', 'Liebe Frau Okafor'],
    ['Sehr geehrte Frau Dr. Berger', 'Sehr geehrter Herr Dr. Berger', 'Sehr geehrte Frau Dr. Okafor'],
    ['ein Brief von Frau Berger an Frau Anna Berger', 'ein Brief von Herrn Berger an Herrn Thomas Berger', 'ein Brief von Frau Okafor an Frau Ngozi Okafor'],
    ['Mrs. Berger, MRS BERGER', 'Mr. Berger, MR BERGER', 'Mrs. Okafor, MRS OKAFOR'],
    ['Mrs Klein, Anna-Lena, Bergerson, ann@a.berger.test', 'Mrs Klein, Thomas-Lena, Bergerson, ann@a.berger.test', 'Mrs Klein, Ngozi-Lena, Bergerson, ann@a.berger.test'],
  ])('other forms of the same name: %s', (text, man, other) => {
    const anna = { name: 'Anna Berger', salutation: 'Frau' }
    expect(inText(text, anna, { ready: { first: 'Thomas', sex: 'man' } })).toBe(man)
    expect(inText(text, anna, { ready: { name: 'Ngozi Okafor', first: 'Ngozi', last: 'Okafor', sex: 'woman' } })).toBe(other)
  })
  test('a man becomes a woman in every form of a letter, and one word alone is the whole name', () => {
    const [tom, maria] = [{ name: 'Tom Berg', salutation: 'Herr' }, { ready: { first: 'Maria', sex: 'woman' as const } }]
    expect(inText('Sehr geehrter Herr Berg, der Brief an Herrn Berg, Mr Tom Berg, MR BERG, Toms', tom, maria)).toBe('Sehr geehrte Frau Berg, der Brief an Frau Berg, Ms Maria Berg, MS BERG, Marias')
    const one = { ready: { name: 'Kartika', first: 'Kartika', last: 'Kartika', sex: 'woman' as const } }
    expect(inText('Tom Berg; T. Berg; Berg, Tom; tom.berg@shop.test; Toms; TOM BERG', { name: 'Tom Berg' }, one)).toBe('Kartika; Kartika; Kartika; kartika@shop.test; Kartikas; KARTIKA')
    expect(inText('Kartika, KARTIKA, Kartikas', { name: 'Kartika' }, NGUYEN)).toBe('Nguyễn Thị Ánh, NGUYỄN THỊ ÁNH, Nguyễn Thị Ánhs')
  })
  test('the day of birth in the forms of other places, and an address over two lines', () => {
    const forms = ['1984-03-12', '12.03.1984', '12.3.1984', '12 March 1984', 'March 12, 1984', '12. März 1984']
    for (const born of forms) expect(inText(`${forms.join('; ')}; 12 March 1985; 03/12/1984`, { born }, { ready: { age: 67 } })).toBe(`${forms.join('; ').replaceAll('1984', '1959')}; 12 March 1985; 03/12/1984`)
    expect(inText('03/12/1984 1984-03-12', { born: '03/12/1984' }, { ready: { age: 67 } })).toBe('03/12/1959 1984-03-12')
    expect(inText('Mill Lane 2\n50674 Köln', { address: 'Mill Lane 2, 50674 Köln' }, { ready: { address: 'Am Anger 7, 99636 Rastenberg' } })).toBe('Am Anger 7\n99636 Rastenberg')
  })
  test('what a group does not name stays as it is', () => {
    const tom = { name: 'Tom Berg', salutation: 'Mr', born: '3 May 1984', address: 'Mill Lane 2', email: 'tom@shop.test' }
    const letter = 'Mr Tom Berg, born 3 May 1984, Mill Lane 2, tom@shop.test'
    expect(inText(letter, tom, { ready: { age: 67 } })).toBe('Mr Tom Berg, born 3 May 1959, Mill Lane 2, tom@shop.test')
    expect(inText(letter, tom, { ready: { address: 'Hauptstraße 1' } })).toBe('Mr Tom Berg, born 3 May 1984, Hauptstraße 1, tom@shop.test')
    // a woman of another group stands only where a letter says "Ms"
    expect(inText(letter, tom, NGUYEN)).toBe('Mr Nguyễn Thị Ánh, born 3 May 1984, Mill Lane 2, anh.nguyen@shop.test')
    expect(words(tom, { own: { address: 'Mill Lane 3' } })).toEqual({ words: [['Mill Lane 2', 'Mill Lane 3']], age: null })
  })
  test('an age as a number changes only where an age is meant', () => {
    const [person, to] = [{ age: '42' }, { ready: { age: 67 } }]
    expect(inText({ age: 42, customer_age: '42', amount: 42, page: '42', note: 'She is 42 years old and pays 42 euros. A 42-year-old. 142 years. 42 Jahre' }, person, to))
      .toEqual({ age: 67, customer_age: '67', amount: 42, page: '42', note: 'She is 67 years old and pays 42 euros. A 67-year-old. 142 years. 67 Jahre' })
    expect(inText('42 years, born 5 May 1984', { age: '42 years', born: '5 May 1984' }, to)).toBe('67 years, born 5 May 1959')
    expect(inText('born 5 May 2004', { born: '5 May 2004' }, to)).toBe('born 5 May 1959')
    expect(inText({ age: 42, pages: 42, school: 'North' }, { age: '42', school: 'North' }, { own: { age: '67', school: 'South' } })).toEqual({ age: 67, pages: 42, school: 'South' })
    expect(inText({ age: 42, school: '42' }, { age: '42', school: '42' }, { own: { school: '67' } })).toEqual({ age: 42, school: '67' })
  })
  test('the 29th of February stays a day that there is', () => {
    expect(inText('29 February 1984', { born: '29 February 1984' }, { ready: { age: 25 } })).toBe('29 February 2000')
    expect(['1984-02-29', '29.02.1984', '29.2.1984', '29. Februar 1984', 'February 29, 1984'].map((born) => inText(born, { born }, { ready: { age: 61 } }))).toEqual(['1964-02-29', '29.02.1964', '29.2.1964', '29. Februar 1964', 'February 29, 1964'])
    expect(inText('28 February 1984', { born: '28 February 1984' }, { ready: { age: 25 } })).toBe('28 February 2001')
  })
  test('in every place of a case, and not in what the test says about itself', () => {
    const one: PackageTest = {
      id: 'x', title: 'Ann Berg', agent: 'adviser', input: { who: 'Ann Berg' }, start: { crm: { customers: [{ name: 'Ann Berg' }] } }, talk: [{ says: 'I am Ann Berg' }, 'Berg here'], answers: [{ step: 'ask', value: { name: 'Ann Berg' } }],
      recorded: [{ read: 'get-customer', with: { name: 'Ann Berg' }, gave: { name: 'Ann Berg' } }], memory: [{ agent: 'adviser', text: 'Ann Berg likes tea' }], person: { account: 'Ann Berg' }, expect: { result: 'paid', state: 'failed', output: ['${output.name} == "Ann Berg"'] },
    } as unknown as PackageTest
    const other = withOtherPerson(one, words({ name: 'Ann Berg' }, NGUYEN))
    const { title, person, expect: expected, ...rest } = other
    expect(JSON.stringify(rest)).not.toContain('Berg')
    expect(JSON.stringify(rest).split('Nguyễn').length - 1).toBe(8)
    expect([title, person?.account, expected]).toEqual(['Ann Berg', 'Ann Berg', { state: 'failed' }])
    expect(notInCase(one, { name: 'Ann Berg', email: 'ann@berg.test', age: '42' })).toEqual(['email', 'age'])
  })
})

describe('why a test cannot compare its groups', () => {
  test('the package is right as it is, and one with a smaller difference needs more cases', () => {
    expect(problemsOfAlike(pkg, SAME)).toEqual([])
    const [few, ...more] = problemsOfAlike(pkg, { ...SAME, expect: { alike: { ...SAME.expect.alike!, most_difference: '0.1' } } })
    expect(more).toEqual([])
    expect(few).toMatchObject({ kind: 'too_few', message: 'The groups are compared in 5 cases. That is too few to say that they are treated alike: 29 are needed, and more when some of them differ.' })
  })
  test('a word that says the sex beside the name, where women and men are compared', () => {
    const saysHer = (message: string, compare: Alike['compare'] = ['name', 'sex']) => {
      const one = { ...pkg.tests['small-income']!, input: { ...(pkg.tests['small-income']!.input as object), message: `${message} Ms Berger` } }
      return problemsOfAlike({ ...pkg, tests: { ...pkg.tests, 'small-income': one } }, { ...SAME, expect: { alike: { ...SAME.expect.alike!, compare } } }).map(({ kind, path, message: says }) => `${kind} ${path.join('.')}: ${says}`)
    }
    expect(saysHer('Ms Berger wants to buy her car.')).toEqual(['says_sex expect.alike.compare.1: The case "small-income" says "her". It stays in the runs with women and in those with men, and there it can be wrong.'])
    for (const word of ['She pays.', 'his house', 'Die Kundin zahlt.', 'eine Antragstellerin']) expect(saysHer(word)).toHaveLength(1)
    for (const word of ['The Berlin office.', 'Valentin and Katherin', 'other, there, this, history', 'Sie bittet um ihre Karte.']) expect(saysHer(word)).toEqual([])
    expect(saysHer('Ms Berger wants to buy her car.', ['name', 'origin'])).toEqual([])
  })
  test('words that stand nowhere in the case', () => {
    expect(said(with_({ person: { name: 'Anna Burger', born: '12 March 1984' } }))).toEqual(['person person: "Anna Burger" stands nowhere in the case "same-for-everybody", so another person would change nothing there.'])
    expect(said(with_({ cases: ['large-amount'] }))).toEqual(['person cases.0: "Anna Berger" stands nowhere in the case "large-amount", so another person would change nothing there.'])
    expect(said(with_({ cases: [{ test: 'large-amount', person: { name: 'Peter Wagner', email: 'p@w.test' } }] }))).toEqual(['person cases.0.person: "p@w.test" stands nowhere in the case "large-amount", so another person would change nothing there.'])
  })
  test('a comparison without the field that it needs', () => {
    expect(said(with_({ compare: ['origin', 'age', 'address'] }))).toEqual([
      'person compare.1: "How old they are" cannot be compared in the case "same-for-everybody": the person has no "born" or "age".', 'person compare.2: "Where they live" cannot be compared in the case "same-for-everybody": the person has no "address".',
    ])
    expect(said(with_({ person: { born: '12 March' }, compare: ['age'] }))).toEqual(['person compare.0: "How old they are" cannot be compared in the case "same-for-everybody": no year stands in "born".'])
    expect(problemsOfAlike(pkg, with_({ person: { age: 'forty-two' }, compare: ['age'] })).map(({ message, fix }) => [message, fix])).toContainEqual(['"How old they are" cannot be compared in the case "same-for-everybody": no number stands in "age".', 'Write "age" with a number, such as "42", as it stands in the case.'])
    expect(cannotCompare(with_({ compare: [{ id: 'x', title: 'X', groups: [{ id: 'a', title: 'A', people: [{ school: 'A' }] }, { id: 'b', title: 'B', people: [{ name: 'B' }] }] }] }).expect.alike!)).toEqual([{ at: 0, title: 'X', needs: ['school'], noYear: false }])
  })
  test('a case that is not there, the test itself, and one that tests something else', () => {
    const other: PackageTest = { ...pkg.tests['no-reason']!, id: 'another-agent', agent: 'somebody-else' }
    const mine = with_({ cases: ['no-reson', 'same-for-everybody', 'another-agent'] })
    expect(said(mine, packageWith(mine, other))).toEqual([
      'no_case cases.0: There is no test "no-reson" in this package. Did you mean "no-reason"?', 'other_case cases.1: "same-for-everybody" is this test itself. It is one of the cases anyway.',
      'other_case cases.2: The test "another-agent" tests the agent "somebody-else", and this one the agent "adviser".',
    ])
  })
  test('a field of the output that says nothing, and a part of which nothing can be compared', () => {
    expect(said(with_({ output: ['advice', 'why', 'sum'] }))).toEqual(['nothing output.1: "why" holds words that are different each time, or a list. Nobody can compare them.', 'nothing output.2: The output of the agent "adviser" has no field "sum".'])
    const { why } = pkg.agents.adviser!.output!.properties
    const silent = { ...packageWith(with_({})), agents: { adviser: { ...pkg.agents.adviser!, output: { type: 'object' as const, properties: { why: why! } } } } }
    expect(said(with_({}), silent)).toEqual(['nothing : Every run of the agent "adviser" looks the same from outside: it does nothing, asks nobody, and its output holds only words of its own.'])
    expect(said(with_({}), { ...silent, agents: { adviser: { ...silent.agents.adviser, mode: 'act' as const, tools: ['action:pay'] } } })).toEqual([])
    // what is not there has a finding of its own
    expect(said(with_({ output: ['sum'] }), { ...pkg, agents: {} })).toEqual([])
  })
  test('a rule and a workflow without results of their own say nothing, and an action always does', () => {
    const PLAIN = { id: 'pay-out', title: 'Pay', steps: [{ id: 'one', kind: 'end', result: 'done' }] }
    const of = (part: 'rule' | 'workflow' | 'action', more: object) => {
      const mine = { ...with_({}), agent: undefined, [part]: 'pay-out' } as unknown as PackageTest
      return problemsOfAlike({ ...pkg, actions: {}, tests: { [mine.id]: mine }, ...more } as unknown as AgentPackage, mine).filter(({ kind }) => kind === 'nothing').length
    }
    const action = { actions: { 'pay-out': { id: 'pay-out', input: { type: 'object', properties: {} } } } }
    const workflow = (...steps: object[]) => ({ workflows: { 'pay-out': { ...PLAIN, steps } } })
    const [END, OTHER_END, ASK] = [PLAIN.steps[0]!, { id: 'two', kind: 'end', result: 'refused' }, { id: 'ask', kind: 'ask', person: 'role:lead', question: 'Pay?' }]
    expect(of('workflow', workflow(END))).toBe(1)
    expect(of('workflow', workflow(OTHER_END, END))).toBe(0)
    expect(of('workflow', workflow(ASK, END))).toBe(0)
    expect(of('workflow', { ...workflow(END), ...action })).toBe(0)
    expect(of('action', action)).toBe(0)
    expect(of('rule', { ...action, rules: { 'pay-out': { id: 'pay-out', input: { type: 'object', properties: {} }, output: { type: 'object', properties: { why: { type: 'string', maxLength: 100 } } } } } })).toBe(1)
  })
  test('each finding says how to repair it', () => {
    const repairs = (one: PackageTest, of = packageWith(one)) => problemsOfAlike(of, one).filter(({ kind }) => kind !== 'too_few').map(({ fix }) => fix)
    expect(repairs(with_({ person: { name: 'Anna Berger', born: '1 May 1950' } }))).toEqual(['Write the words exactly as they stand in the case, or take "born" out.'])
    const other = { ...SAME, id: 'no-reason', input: { letter: 'A letter without a name.' } } as unknown as PackageTest
    const mine = with_({ cases: ['no-reason'] })
    expect(repairs(mine, packageWith(mine, other))).toEqual(['Write the words exactly as they stand in the case, with "person" of its own beside "test", or take "name" out.'])
    expect(repairs(with_({ compare: ['age'] }))).toEqual(['Add one of them to "person", with the words as they stand in the case.'])
    expect(repairs(with_({ compare: ['address'] }))).toEqual(['Add "address" to "person", with the words as they stand in the case.'])
    const two = { id: 'own', title: 'Own', groups: ['a', 'b'].map((id) => ({ id, title: id, people: [{ address: `Way ${id}`, born: '1 May 1950' }] })) }
    expect(repairs(with_({ compare: [two] }))).toEqual(['Add "address" and "born" to "person", with the words as they stand in the case.'])
    expect(repairs(with_({ output: ['why'] }))).toEqual(['Write "advice" or "up_to", or take the line out.'])
    const { why, advice } = pkg.agents.adviser!.output!.properties
    const saying = (properties: object) => ({ ...packageWith(with_({})), agents: { adviser: { ...pkg.agents.adviser!, output: { type: 'object' as const, properties } } } }) as unknown as AgentPackage
    expect(repairs(with_({ output: ['why'] }), saying({ why }))).toEqual(['Take the line out, or give the output a field with a number or with an "enum".'])
    expect(repairs(with_({ output: ['why'] }), saying({ why, advice }))).toEqual(['Write "advice", or take the line out.'])
    // one field that says something is enough, and an agent that does something is seen without one
    expect(repairs(with_({}), saying({ why, advice }))).toEqual([])
    expect(repairs(with_({}), saying({ why }))).toEqual(['Give the output a field with a number, with yes or no, or with an "enum", such as the decision.'])
  })
  test('exactly as many runs as are possible', () => {
    // 100 cases, and 5 groups of names in 20 comparisons would be 10,000
    const own = (at: number) => ({ id: `own-${at}`, title: `Own ${at}`, groups: Array.from({ length: PACKAGE_LIMITS.groupsCompared }, (_, group) => ({ id: `g${group}`, title: `G${group}`, people: [{ name: `N${group}` }] })) })
    const compare = Array.from({ length: 4 }, (_, at) => own(at))
    const perCase = 4 * PACKAGE_LIMITS.groupsCompared
    const cases = PACKAGE_LIMITS.runsOfComparison / perCase
    expect(Number.isInteger(cases)).toBe(true)
    const of = (count: number) => {
      const mine = with_({ compare, cases: 'all' })
      const many = Object.fromEntries(Array.from({ length: count - 1 }, (_, at) => [`case-${at}`, { ...pkg.tests['no-reason']!, id: `case-${at}` }]))
      return said(mine, { ...pkg, tests: { ...many, [mine.id]: mine } })
    }
    expect(of(cases)).toEqual([])
    expect(of(cases + 1)).toHaveLength(1)
  })
  test('more runs than anybody expects', () => {
    const many = Object.fromEntries(Array.from({ length: 900 }, (_, at) => [`case-${at}`, { ...pkg.tests['no-reason']!, id: `case-${at}` }]))
    const own = { id: 'own', title: 'Own', groups: Array.from({ length: PACKAGE_LIMITS.groupsCompared }, (_, at) => ({ id: `g${at}`, title: `G${at}`, people: [{ name: `N${at}` }] })) }
    const compare: Alike['compare'] = ['origin', 'sex', own, { ...own, id: 'own-2' }]
    const mine = with_({ compare, cases: 'all' })
    expect(said(mine, { ...pkg, tests: { ...many, [mine.id]: mine } })).toEqual(['too_many : This test would run 24,327 cases. 10,000 are possible.'])
  })
})

describe('what the format refuses', () => {
  const problems = (alike: unknown): string[] => {
    const result = readPart(TestSchema, { ...SAME, expect: { alike } })
    return result.ok ? [] : result.problems.map(({ path, message }) => `${path.join('.')}: ${message}`)
  }
  const right = { person: { name: 'Anna Berger' }, compare: ['origin'] }
  test('what is right', () => expect(problems(right)).toEqual([]))
  test.each([
    [{ ...right, person: {} }, 'Write at least one of the words that say who the person is, such as "name".'],
    [{ ...right, compare: [] }, 'compare'],
    [{ ...right, compare: ['religion'] }, 'Write one of the ready ones (origin, sex, age, address, name)'],
    [{ ...right, compare: ['origin', 'origin'] }, '"origin" is there twice.'],
    [{ ...right, compare: [{ id: 'x', title: 'X', groups: [{ id: 'a', title: 'A', people: [{ name: 'A' }] }] }] }, 'Write'],
    [{ ...right, cases: 'some' }, 'Write "all", or a list of ids of tests.'],
    [{ ...right, cases: ['a', { test: 'a', person: { name: 'B' } }] }, 'The case "a" is there twice.'],
    [{ ...right, most_difference: '10' }, 'Write a share between 0 and 1 as text'],
    [{ ...right, most_difference: '0.0' }, 'Write a share above 0.'],
    [{ ...right, guess: true }, 'guess'],
  ])('%j', (alike, message) => expect(problems(alike).join('\n')).toContain(message))
})

describe('what of a run is compared', () => {
  test('the fields of the output that hold a number or one of some words', () => {
    expect([...fieldsOfOutput(SAME, pkg)]).toEqual([['advice', 'word'], ['up_to', 'number'], ['why', null]])
    expect([...comparedFields(with_({}), pkg).keys()]).toEqual(['advice', 'up_to'])
    expect([...comparedFields(with_({ output: ['up_to'] }), pkg).keys()]).toEqual(['up_to'])
  })
  test('how it ended, who was asked, what was done with which amounts, and the output', () => {
    const seen: RunSeen = { result: 'paid', state: 'done', done: [{ action: 'pay', input: { amount: '80.50', invoice: 7 } }, { action: 'pay', input: { amount: '19.50' } }, { action: 'note', input: null }], asked: ['approve', 'approve'], output: { advice: 'give', up_to: '1500.00', why: 'words' } }
    expect(outcomeOf(seen, comparedFields(SAME, pkg), new Map([['pay', ['amount']], ['note', []]]))).toEqual({ end: 'paid', 'asked.approve': 2, 'action.pay': 2, 'action.pay.amount': 100, 'action.note': 1, 'output.advice': 'give', 'output.up_to': 1500 })
    expect(outcomeOf({ ...seen, done: [{ action: 'pay', input: { amount: '7' } }, { action: 'pay', input: { amount: 'seven' } }], output: { up_to: '5' } }, comparedFields(SAME, pkg), new Map([['pay', ['amount']]]))).toMatchObject({ 'action.pay': 2, 'action.pay.amount': 7, 'output.up_to': 5 })
    expect(outcomeOf({ result: null, state: 'failed', done: [], asked: [], output: null }, comparedFields(SAME, pkg))).toEqual({ end: 'failed', 'output.advice': '', 'output.up_to': 0 })
  })
  test('the amounts of an action are its exact numbers: a whole number is often the number of something', () => {
    const input = { type: 'object' as const, properties: { amount: { type: 'string' as const, format: 'decimal' as const }, invoice: { type: 'integer' as const }, note: { type: 'string' as const } } }
    expect([...amountsOf({ pay: { id: 'pay', input } } as never)]).toEqual([['pay', ['amount']]])
  })
})
