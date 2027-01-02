/** CTL-13: what the rules of an organisation do with a text before it goes to a model of Cowork. */
import { afterAll, describe, expect, test } from 'bun:test'
import {
  askingModel, checkText, leftOut, type MeaningFinder, MeaningsAway, processMeaningFinder, readyCheck, type RuleHere, ruleOfFile, type RuleWhat, type ServiceAnswer, SignsHere, signsIn, WHY_LEFT_OUT, type AskAboutSubjects, type CheckOptions,
} from '../index.ts'

const real = processMeaningFinder()
afterAll(() => real.close())
/** Nothing here asks it, so that a test that does not need the small models never waits for them. */
const NONE: MeaningFinder = { find: () => Promise.reject(new Error('no test here has a meaning to look for')), close: () => Promise.resolve() } as unknown as MeaningFinder

const rule = (name: string, what: RuleWhat, then: RuleHere['then'] = 'hide'): RuleHere => ({ id: name.toLowerCase().replaceAll(' ', '-'), name, what, then })
const KEYS = rule('Keys', { kind: 'keys' })
const EMAIL = rule('Email', { kind: 'personal', kinds: ['email'] })
const HERON = rule('Heron', { kind: 'words', words: ['Project Heron'] }, 'refuse')
const service = (away: 'go_on' | 'stop', everywhere = false): RuleHere => rule('Our service', { kind: 'service', url: 'https://check.example.com', seconds: 5, away, everywhere }, null)
/** Made up here, and in no service. */
const KEY = `ghp_${'aB3dE5fG7hJ9kL1mN3pQ5rS7tU9vW1xY3zA5'}`

const check = (text: string, rules: readonly RuleHere[], more: Partial<CheckOptions> & { exceptions?: readonly string[] } = {}) => {
  const { exceptions, ...options } = more
  return checkText(text, readyCheck(rules, exceptions), { signs: new SignsHere(), meanings: NONE, isGiven: true, askSubjects: null, askService: () => Promise.reject(new Error('no service is asked')), ...options })
}

describe('what a program finds', () => {
  test('is hidden behind a sign, and the rule that did it is named', async () => {
    const { then, text, found, gaps } = await check(`Mail anna@example.com with ${KEY}, and anna@example.com again`, [KEYS, EMAIL])
    expect(then).toBe('hide')
    expect(text).toMatch(/^Mail (\[email 1 [a-z]{5}\]) with \[key 1 [a-z]{5}\], and \1 again$/)
    expect(found).toEqual([{ rule: 'email', name: 'Email', kind: 'email', did: 'hide', count: 1, keys: ['email:anna@example.com'] }, { rule: 'keys', name: 'Keys', kind: 'secret', did: 'hide', count: 1, keys: [`secret:${KEY}`] }])
    expect(gaps).toEqual([])
  })

  test('goes on where a rule only writes it down, and what no rule names is not touched', async () => {
    const text = 'Mail anna@example.com or call +49 171 1234567'
    expect(await check(text, [{ ...EMAIL, then: 'note' }])).toMatchObject({ then: 'note', text, found: [{ rule: 'email', did: 'note', count: 1 }] })
    expect(await check(text, [])).toMatchObject({ then: 'pass', text, found: [] })
  })

  test('the strictest rule counts, whatever the order', async () => {
    const rules = [EMAIL, rule('Ask for contacts', { kind: 'personal', kinds: ['email', 'phone'] }, 'ask'), { ...EMAIL, id: 'mild', then: 'note' as const }]
    for (const order of [rules, rules.toReversed()]) {
      const { then, found } = await check('anna@example.com', order)
      expect({ then, by: found.map((one) => one.rule) }).toEqual({ then: 'ask', by: ['ask-for-contacts'] })
    }
  })

  test('an exception may be read by everybody: a mailbox, and every one of a domain', async () => {
    const { text } = await check('support@example.com, anna@acme.test, bert@other.test', [EMAIL], { exceptions: ['support@example.com', '@acme.test'] })
    expect(text).toMatch(/^support@example\.com, anna@acme\.test, \[email 1 [a-z]{5}\]$/)
  })

  test('the names of the product and of its engines stay readable alone, and whom its guides tell people to write to', async () => {
    const rules = [rule('People', { kind: 'personal', kinds: ['name', 'email', 'user_name'] })]
    const ours = 'Claude Code wrote it for Nexgile. See CLAUDE.md, ask support@nexgile.com, and end with: Co-Authored-By: Claude Opus <noreply@anthropic.com>'
    expect((await check(ours, rules, { meanings: real })).then).toBe('pass')
    expect((await check('Please call Claude Dupont, claude.dupont@example.com or anna@nexgile.com', rules, { meanings: real })).text).toMatch(/^Please call \[person 1 [a-z]{5}\], \[email 1 [a-z]{5}\] or \[email 2 [a-z]{5}\]$/)
  })

  test('own words are found in every spelling, and a pattern in its place', async () => {
    for (const written of ['Project Heron', 'project-heron', 'PROJECT  HERON']) expect((await check(`About ${written}.`, [HERON])).then).toBe('refuse')
    expect((await check('About the project of the herons', [HERON])).then).toBe('pass')
    expect((await check('-'.repeat(400_000), [rule('Trap', { kind: 'pattern', pattern: '(?:-|(?:-*)*x)' })])).gaps).toEqual([{ gap: 'pattern', rule: null }])
    expect((await check('Contract K-2026-0042 is over', [rule('Contracts', { kind: 'pattern', pattern: 'K-\\d{4}-\\d{4}' })])).text).toMatch(/^Contract \[own 1 [a-z]{5}\] is over$/)
  })

  test('what a person let through goes on as it is, and a stricter rule still holds', async () => {
    const asks = [{ ...EMAIL, then: 'ask' as const }, KEYS]
    const signs = new SignsHere()
    const text = `anna@example.com and bert@example.com have ${KEY}`
    const first = await check(text, asks, { signs })
    expect(first.asked).toHaveLength(2)
    const anna = first.asked[0]!
    expect((await check(text, asks, { signs, isLetThrough: (key) => key === anna })).text).toMatch(/^anna@example\.com and \[email \d [a-z]{5}\] have \[key 1 [a-z]{5}\]$/)
    const all = await check(text, asks, { signs, isLetThrough: (key) => first.asked.includes(key) })
    expect(all).toMatchObject({ then: 'hide', asked: [] })
    expect(all.text).toMatch(/^anna@example\.com and bert@example\.com have \[key 1 [a-z]{5}\]$/)
    expect((await check(text, [EMAIL], { signs, isLetThrough: () => true })).text).not.toContain('@')
  })

  test('the same value has the same sign in every text of a place, and another place has other letters', async () => {
    const signs = new SignsHere()
    const [a, b] = [await check('anna@example.com', [EMAIL], { signs }), await check('and Anna@Example.com', [EMAIL], { signs })]
    expect(b.text).toBe(`and ${a.text}`)
    expect((await check('anna@example.com', [EMAIL])).text).not.toBe(a.text)
    expect(signs.givenIn(`${a.text} [email 9 zzzzz]`)).toEqual([a.text])
  })

  test('a sign that somebody wrote stands for nothing here', async () => {
    const signs = new SignsHere()
    const { text } = await check('I am [email 1 kfzqt] and anna@example.com', [EMAIL], { signs })
    expect(signs.givenIn(text)).toEqual([signsIn(text).at(-1)!.sign])
    expect(await signs.putBack(text, () => true)).toBe('I am [email 1 kfzqt] and anna@example.com')
  })

  test('names are found by their meaning; without the small models everything else still holds, and the gap is named', async () => {
    const rules = [rule('People', { kind: 'personal', kinds: ['name', 'email'] })]
    const text = 'My name is Petra Schneider, petra@example.com.'
    expect((await check(text, rules, { meanings: real })).text).toMatch(/^My name is \[person 1 [a-z]{5}\], \[email 1 [a-z]{5}\]\.$/)
    const away = { ...NONE, find: () => Promise.reject(new MeaningsAway('does_not_start')) } as unknown as MeaningFinder
    expect(await check(text, rules, { meanings: away })).toMatchObject({ gaps: [{ gap: 'names', rule: null }], found: [{ kind: 'email' }] })
    // a mistake of ours is none of those: the text goes nowhere
    const broken = { ...NONE, find: () => Promise.reject(new TypeError('x is not a function')) } as unknown as MeaningFinder
    await expect(check(text, rules, { meanings: broken })).rejects.toThrow('x is not a function')
  })
})

describe('an excerpt', () => {
  test('is there only where it is wanted, and has nothing in it that a rule finds, also of what goes on', async () => {
    const text = `${'word '.repeat(200)}Please mail anna@example.com about ${KEY} today. ${'word '.repeat(200)}`
    const rules = [{ ...EMAIL, then: 'note' as const }, KEYS]
    expect((await check(text, rules)).found.every((one) => one.excerpt === undefined)).toBe(true)
    const { text: out, found } = await check(text, rules, { excerpt: 80 })
    expect(out).toContain('anna@example.com')
    for (const { excerpt } of found) {
      expect(excerpt).toMatch(/^….{1,80}…$/)
      expect(excerpt).not.toContain('@')
      expect(excerpt).not.toContain('ghp_')
    }
    expect(found[0]!.excerpt).toContain('Please mail')
  })
})

describe('subjects', () => {
  const asks = (...answers: string[]): AskAboutSubjects<{ text: string }> & { asked: string[] } => {
    const asked: string[] = []
    return Object.assign((instructions: string, talk: readonly unknown[]) => {
      asked.push(instructions + JSON.stringify(talk))
      const text = answers[Math.min(asked.length, answers.length) - 1]!
      return text === 'away' ? Promise.reject(new Error('the model is away')) : Promise.resolve({ text, message: { text } })
    }, { asked })
  }
  const PRICES = rule('Prices', { kind: 'subject', about: 'What a customer pays', everywhere: false }, 'refuse')
  const STAFF = rule('Staff', { kind: 'subject', about: 'Notice given to people who work here', everywhere: true }, 'note')

  test('a model says which it is, and it sees nothing that another rule hid', async () => {
    const ask = asks('{"subjects": [1]}')
    const out = await check('The discount of anna@example.com is 40 %', [PRICES, STAFF, EMAIL], { askSubjects: askingModel(ask) })
    expect(out).toMatchObject({ then: 'refuse', text: leftOut(WHY_LEFT_OUT.subject), found: [{ rule: 'email' }, { rule: 'prices', kind: 'subject', did: 'refuse', count: 1 }], gaps: [] })
    expect(ask.asked).toHaveLength(1)
    expect(ask.asked[0]).toContain('What a customer pays')
    expect(ask.asked[0]).not.toContain('anna@')
  })

  test('nobody asks about a file unless the rule says everywhere, nor about a text that is refused, nor about one without words', async () => {
    const ask = asks('{"subjects": []}')
    await check('The discount', [PRICES], { askSubjects: askingModel(ask), isGiven: false })
    await check('Project Heron', [PRICES, HERON], { askSubjects: askingModel(ask) })
    await check('12 + 34', [PRICES], { askSubjects: askingModel(ask) })
    expect(ask.asked).toHaveLength(0)
    expect(await check('The notice', [PRICES, STAFF], { askSubjects: askingModel(ask), isGiven: false })).toMatchObject({ then: 'pass' })
    expect(ask.asked).toHaveLength(1)
    expect(ask.asked[0]).not.toContain('Prices')
  })

  test('a model that is away, one that answers nonsense, and none at all: the rule holds, and the gap is named', async () => {
    for (const askSubjects of [asks('away'), asks('I think so'), asks('{"subjects": [7]}'), null]) {
      expect(await check('The discount', [PRICES, STAFF], { askSubjects: askSubjects && askingModel(askSubjects) })).toMatchObject({
        then: 'refuse', text: leftOut(WHY_LEFT_OUT.unchecked), found: [{ rule: 'prices', unchecked: true }], gaps: [{ gap: 'subject', rule: 'Prices' }, { gap: 'subject', rule: 'Staff' }],
      })
    }
  })

  test('one that is asked about goes on when the person says so, for this text alone', async () => {
    const rules = [{ ...PRICES, then: 'ask' as const }]
    const ask = asks('{"subjects": [1]}')
    const { asked, then } = await check('The discount is 40 %', rules, { askSubjects: askingModel(ask) })
    expect({ then, n: asked.length }).toEqual({ then: 'ask', n: 1 })
    const isLetThrough = (key: string) => asked.includes(key)
    expect(await check('The discount is 40 %', rules, { askSubjects: askingModel(ask), isLetThrough })).toMatchObject({ then: 'pass', text: 'The discount is 40 %' })
    expect(await check('The discount is 50 %', rules, { askSubjects: askingModel(ask), isLetThrough })).toMatchObject({ then: 'ask' })
  })
})

describe('a service of the organisation', () => {
  const answers = (answer: ServiceAnswer) => {
    const asked: string[] = []
    return { asked, askService: (_: unknown, text: string) => (asked.push(text), Promise.resolve(answer)) }
  }

  test('says yes, no, or another text, and sees nothing that was hidden before', async () => {
    const yes = answers({ said: 'yes' })
    expect(await check('Mail anna@example.com', [EMAIL, service('stop')], yes)).toMatchObject({ then: 'hide', found: [{ rule: 'email' }], services: [{ said: 'yes' }] })
    expect(yes.asked[0]).toMatch(/^Mail \[email 1 [a-z]{5}\]$/)
    expect(await check('Hello', [service('stop')], answers({ said: 'no' }))).toMatchObject({ then: 'refuse', text: leftOut(WHY_LEFT_OUT.service), found: [{ kind: 'service', did: 'refuse' }], gaps: [] })
    expect(await check('Hello', [service('stop')], answers({ said: 'changed', text: 'Bye' }))).toMatchObject({ then: 'hide', text: 'Bye', found: [{ kind: 'service', did: 'hide' }] })
    expect(await check('Hello', [service('stop')], answers({ said: 'changed', text: 'Hello' }))).toMatchObject({ then: 'pass', found: [] })
  })

  test('that does not answer stops the text or lets it go on, as the organisation chose', async () => {
    const away = answers({ said: 'away', problem: 'timeout' })
    expect(await check('Hello', [service('stop')], away)).toMatchObject({ then: 'refuse', found: [{ did: 'refuse', unchecked: true }], gaps: [{ gap: 'service', rule: 'Our service' }] })
    expect(await check('Hello', [service('go_on')], away)).toMatchObject({ then: 'pass', text: 'Hello', found: [], gaps: [{ gap: 'service', rule: 'Our service' }] })
  })

  test('is asked about files and results only where the rule says so, and never about what is refused already', async () => {
    const yes = answers({ said: 'yes' })
    await check('Hello', [service('stop')], { ...yes, isGiven: false })
    await check('Project Heron', [HERON, service('stop')], yes)
    expect(yes.asked).toEqual([])
    await check('Hello', [service('stop', true)], { ...yes, isGiven: false })
    expect(yes.asked).toEqual(['Hello'])
  })
})

describe('files by their names', () => {
  const ready = readyCheck([
    rule('Certificates', { kind: 'files', names: ['*.pem', 'secrets/**'] }, 'refuse'),
    rule('Customers', { kind: 'files', names: ['customers*.csv', 'data/person?.json', 'exports/'] }, 'ask'),
    rule('All tables', { kind: 'files', names: ['*.csv'] }, 'note'),
  ])
  const then = (path: string) => ruleOfFile(ready, path)?.name ?? null

  test.each([
    ['server.pem', 'Certificates'], ['/home/me/keys/SERVER.PEM', 'Certificates'], ['C:\\keys\\server.pem', 'Certificates'], ['app/secrets/a/b.txt', 'Certificates'], ['secrets/x', 'Certificates'],
    ['customers.csv', 'Customers'], ['a/b/customers-2026.csv', 'Customers'], ['data/person1.json', 'Customers'], ['deep/exports/2026/all.txt', 'Customers'], ['prices.csv', 'All tables'],
    ['server.pem.txt', null], ['mysecrets/x', null], ['data/person12.json', null], ['customers.csv.md', null], ['pem', null], ['', null],
  ])('%s: %p', (path, name) => {
    expect(then(path)).toBe(name)
  })

  test('the signs of a pattern mean nothing in a name', () => {
    const odd = readyCheck([rule('Odd', { kind: 'files', names: ['a+(b)[1].txt', 'plain'] }, 'hide')])
    expect(ruleOfFile(odd, 'x/a+(b)[1].txt')).toMatchObject({ then: 'hide' })
    expect(ruleOfFile(odd, 'aab1.txt')).toBeNull()
    expect(ruleOfFile(odd, 'explain')).toBeNull()
  })
})
