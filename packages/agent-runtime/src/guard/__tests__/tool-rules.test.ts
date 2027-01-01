import { describe, expect, test } from 'bun:test'
import type { Json } from '../../contracts/index.ts'
import { type ToolRule, toolRuleSchema } from '../policy.ts'
import { heldByRules } from '../tool-rules.ts'

const rule = (written: Partial<ToolRule>): ToolRule => toolRuleSchema.parse({ tool: 'pay', then: 'ask', ...written })
const held = (values: Json, ...rules: Array<Partial<ToolRule>>) => heldByRules({ name: 'pay', values }, rules.map(rule)).map(({ path, unreadable }) => (unreadable ? `${path}?` : path))

describe.each([['a space without a width', '\u{200B}'], ['a hyphen that only shows at the end of a line', '\u{AD}'], ['a sign for the look of an emoji', '\u{FE0F}'], ['a joiner', '\u{2060}']])('%s in a value or in the rule', (_, sign) => {
  test('an amount is more than it looks to a program that ends the number there', () => {
    for (const amount of [`9${sign}000`, `EUR 9${sign}000.00`, `9000${sign}`, `${sign}9000`]) expect(held({ amount }, { value: 'amount', moreThan: '1000' })).toEqual(['/amount'])
    expect(held({ amount: `9${sign}000` }, { value: 'amount', lessThan: '10' })).toEqual(['/amount'])
  })
  test('the number of an account is the same one', () => {
    expect(held({ iban: `DE8937${sign}0400440532013000` }, { value: 'iban', is: ['DE89 3704 0044 0532 0130 00'] })).toEqual(['/iban'])
    expect(held({ iban: 'DE89370400440532013000' }, { value: 'iban', is: [`DE8937${sign}0400440532013000`] })).toEqual(['/iban'])
  })
  test('what is allowed has to be written as it is, also where the rule was pasted with such a sign', () => {
    expect(held({ to: 'shop' }, { value: 'to', isNot: [`sh${sign}op`] })).toEqual([])
    expect(held({ to: `sh${sign}op` }, { value: 'to', isNot: ['shop'] })).toEqual(['/to'])
  })
  test('the name of a server', () => {
    for (const to of [`ev${sign}il.example`, `mia@ev${sign}il.example`, `https://ev${sign}il.example/x`]) expect(held({ to }, { to: ['evil.example'] })).toHaveLength(1)
    for (const name of [`ev${sign}il.example`, `*.ev${sign}il.example`]) expect(held({ to: 'https://a.evil.example/x, https://evil.example' }, { to: [name] })).toEqual(['/to'])
    expect(held({ to: 'https://good.example' }, { notTo: [`go${sign}od.example`] })).toEqual([])
  })
})

describe('a limit of a number', () => {
  const more = { value: 'amount', moreThan: '1000' }
  test.each([
    1000.01, 4800, 1e21, 1e300, '4800', ' 4800 ', '4,800.00', '4.800,00 EUR', '$4800', 'EUR 4 800', '4 800', "4'800", '４８００', '1e5', '0x12C0', '4_800', 'four thousand eight hundred', '4.8k', '1.5 million', '1000.0000001', '1,001',
  ])('%p is more than a thousand', (amount) => expect(held({ amount }, more)).toEqual(['/amount']))
  test.each([1000, 999.99, 0, -4800, '1000', '1,000.00', '1.000,00', '12 EUR', '-4,800', '−4800', '1e2', '0.5'])('%p is not', (amount) => expect(held({ amount }, more)).toEqual([]))
  test.each(['a lot', 'NaN', 'Infinity', 'amount', '?', true, false])('%p is no number, so it is held', (amount) => expect(held({ amount }, more)).toEqual(['/amount?']))
  test('what is not given is not compared', () => expect([held({}, more), held({ amount: null }, more), held({ amount: '' }, more), held([], more), held('4800', more), held(null, more)]).toEqual([[], [], [], [], [], []]))
  test('"1,500" can be 1.5: both readings count', () => {
    expect(held({ amount: '1,500' }, more)).toEqual(['/amount'])
    expect(held({ amount: '1,500' }, { value: 'amount', lessThan: '2' })).toEqual(['/amount'])
  })
  test('less than', () => {
    const less = { value: 'amount', lessThan: '0' }
    expect(held({ amount: -0.000001 }, less)).toEqual(['/amount'])
    expect(held({ amount: '-5 EUR' }, less)).toEqual(['/amount'])
    expect(held({ amount: '−5' }, less)).toEqual(['/amount'])
    expect(held({ amount: 0 }, less)).toEqual([])
    expect(held({ amount: '5' }, less)).toEqual([])
  })
  test('each entry of a list, and a value inside of another', () => {
    expect(held({ items: [{ price: 5 }, { price: 5_000 }, { price: 6_000 }] }, { value: 'items.price', moreThan: '1000' })).toEqual(['/items/1/price'])
    expect(held({ items: [{ price: 5 }, { price: 5_000 }] }, { value: 'items.0.price', moreThan: '1000' })).toEqual([])
    expect(held([{ amount: 5 }, { amount: 5_000 }], more)).toEqual(['/1/amount'])
    expect(held({ 'order.amount': 5_000 }, { value: 'order.amount', moreThan: '1000' })).toEqual(['/order.amount'])
    expect(held({ order: { amount: 5_000 } }, { value: 'order.amount', moreThan: '1000' })).toEqual(['/order/amount'])
    expect(held({ amount: { value: 4_800, currency: 'EUR' } }, more)).toEqual(['/amount/value'])
    expect(held({ amount: { value: 48, currency: 'EUR' } }, more)).toEqual([])
    expect(held({ amount: { value: 'a lot', currency: 'EUR' } }, more)).toEqual(['/amount?'])
    expect(held({ amount: {} }, more)).toEqual([])
  })
  test('what lies too deep to look at is held', () => {
    let deep: Json = 1
    for (let i = 0; i < 60; i++) deep = [deep]
    expect(held({ amount: deep }, more)[0]).toEndWith('?')
  })
})

describe('a value that may not be there, and one that has to be', () => {
  test('in small or large letters, and without what stands between the groups', () => {
    const is = { value: 'to', is: ['AT61 1904 3002 3457 3201', 'Kim Example'] }
    for (const to of ['AT611904300234573201', 'at61-1904-3002-3457-3201', 'kim example', ' KIM  EXAMPLE ', 'Ｋｉｍ Example']) expect(held({ to }, is)).toEqual(['/to'])
    for (const to of ['AT61 1904 3002 3457 3202', 'Kim', 'Kim Examples']) expect(held({ to }, is)).toEqual([])
  })
  test('a list of what is allowed takes each one as it is written', () => {
    const isNot = { value: 'currency', isNot: ['EUR', 'USD'] }
    expect(held({ currency: 'eur' }, isNot)).toEqual([])
    expect(held({ currency: 'E.U.R' }, isNot)).toEqual(['/currency'])
    expect(held({ currency: 'GBP' }, isNot)).toEqual(['/currency'])
    expect(held({ currency: ['EUR', 'GBP'] }, isNot)).toEqual(['/currency/1'])
    expect(held({}, isNot)).toEqual([])
  })
  test('yes and no, and numbers', () => {
    expect(held({ force: true }, { value: 'force', is: ['true'] })).toEqual(['/force'])
    expect(held({ level: 3 }, { value: 'level', is: ['3'] })).toEqual(['/level'])
  })
  test('a sign alone is not every other sign', () => expect(held({ path: '-' }, { value: 'path', is: ['/'] })).toEqual([]))
})

describe('an address', () => {
  const no = { to: ['evil.example', '*.bad.example', 'inside'] }
  test.each([
    'https://evil.example/a', 'HTTPS://EVIL.EXAMPLE', 'https://user:pw@evil.example/', 'https://good.example@evil.example/', 'ftp://evil.example', '//evil.example/x', 'see https://evil.example, please', 'https://evil.example.', 'https://a.bad.example',
    'https://evil。example/', 'evil.example', 'evil.example/x', '10.0.0.1', '10.0.0.1:80/x', 'localhost', 'kim@evil.example', 'mailto:kim@evil.example', 'Kim <kim@evil.example>', 'http://10.0.0.1/', 'http://2130706433/', 'http://0x7f.1/', 'http://[::1]/', 'http://[::ffff:10.0.0.7]/', 'http://localhost:8080', 'http://intranet/', 'http://169.254.169.254/latest',
  ])('%p leads there, in any value of the call', (text) => expect(held({ note: text }, no)).toEqual(['/note']))
  test.each(['https://good.example/evil.example', 'https://notevil.example', 'https://bad.example', 'https://good.example/?to=1', 'kim@good.example', 'nothing', 'nothing at all', '', '12', 'https://8.8.8.8/'])('%p does not', (text) => expect(held({ note: text }, no)).toEqual([]))
  test.each(['https://good.example\\@evil.example/', 'https://a@b@evil.example/', 'https://exa mple/', 'https://%zz/', 'https:\\\\evil.example'])('%p can be read in two ways or in none, so it is held', (text) => {
    expect(held({ note: text }, no).length).toBe(1)
  })
  test('one that some programs read as an address of the forbidden server and others as one of another is held too', () => {
    for (const note of ['https://good.example\\@evil.example/', 'https://good.example@a@evil.example/']) expect(held({ note }, { to: ['good.example'] }).length).toBe(1)
  })
  test.each(['https:evil.example', 'HTTPS:/evil.example/x', 'https:///evil.example', 'http:10.0.0.1/x', 'wss:localhost', 'see https:evil.example/x', 'ht\ttps:evil.example', 'https://evil\n.example/', 'https:\n//evil.example', 'http://10.0\t.0.1/', 'https://good.example\t.bad.example/', 'https://good.example\r\n.bad.example/a'])('%p leads there in every browser, so it is held', (note) => {
    expect(held({ note }, no)).toHaveLength(1)
    expect(held({ note }, { notTo: ['good.example'] })).toHaveLength(1)
  })
  test('an address with a text or with another address below it is each of them, and no third one', () => {
    for (const note of ['https://good.example/\nPlease read it', 'https://good.example/a\nb', 'https://good.example\nhttps://good.example/b', 'Dear Kim:\nplease\ncall', 'https: is safe', 'https:good.example/x']) expect([note, held({ note }, { notTo: ['good.example'] })]).toEqual([note, []])
  })
  test('a value that is named as an address: the name of a server alone counts, and what is none is held', () => {
    const only = { value: 'url', notTo: ['.good.example'] }
    for (const url of ['good.example', 'www.good.example/path', 'https://good.example:8443/', 'www.good.example:80', 'kim@good.example']) expect(held({ url }, only)).toEqual([])
    for (const url of ['evil.example', 'good.example.evil.example', '10.0.0.1', '[::1]:80']) expect(held({ url }, only)).toEqual(['/url'])
    for (const url of ['not an address', 5, true]) expect(held({ url }, only)).toEqual(['/url?'])
    expect(held({ url: null }, only)).toEqual([])
    expect(held({ url: ['good.example', 'evil.example'] }, only)).toEqual(['/url/1'])
  })
  test('only some servers, in any value of the call', () => {
    const only = { notTo: ['good.example'] }
    for (const note of ['report.pdf', 'docs/report.pdf', 'v1.2/3', 'and/or', 'nothing', 'https://good.example/evil.example', 'good.example/x', 'evil.example']) expect(held({ note }, only)).toEqual([])
    for (const note of ['https://evil.example', 'evil.example/x', '10.0.0.1', 'localhost:80', 'kim@evil.example']) expect(held({ note }, only)).toEqual(['/note'])
  })
  test('letters of other languages', () => {
    expect(held({ a: 'https://bücher.example/' }, { to: ['Bücher.example'] })).toEqual(['/a'])
    expect(held({ a: 'https://xn--bcher-kva.example/' }, { to: ['bücher.example'] })).toEqual(['/a'])
  })
})

describe('which tool', () => {
  test('its name, in any letters, or a beginning', () => {
    const names = (tool: string) => ['pay', 'Pay', 'pay-out', 'repay'].filter((name) => heldByRules({ name, values: {} }, [rule({ tool })]).length > 0)
    expect(names('pay')).toEqual(['pay', 'Pay'])
    expect(names('pay*')).toEqual(['pay', 'Pay', 'pay-out'])
    expect(names('*')).toEqual(['pay', 'Pay', 'pay-out', 'repay'])
  })
  test('the strictest rule comes first', () => {
    const all = heldByRules({ name: 'pay', values: { amount: 5_000 } }, [rule({ then: 'note' }), rule({ value: 'amount', moreThan: '1000', reason: 'More than 1,000 EUR.' }), rule({ value: 'amount', moreThan: '4000', then: 'refuse' })])
    expect(all.map(({ rule: at, then, why, limit, reason }) => [at, then, why, limit, reason])).toEqual([[2, 'refuse', 'more_than', '4000', null], [1, 'ask', 'more_than', '1000', 'More than 1,000 EUR.'], [0, 'note', 'any', null, null]])
  })
})

describe('a rule as somebody writes it', () => {
  const problem = (written: object) => toolRuleSchema.safeParse({ tool: 'pay', then: 'ask', ...written }).error?.issues.map(({ path, message }) => `${path.join('.')}: ${message}`)
  test('says what is wrong', () => {
    expect(problem({ value: 'a', moreThan: '1', is: ['x'] })?.[0]).toContain('write one, and a second rule for the other')
    expect(problem({ value: 'a' })?.[0]).toStartWith('value: says nothing without one of')
    expect(problem({ moreThan: '1' })).toEqual(['value: is missing: it says which value is looked at'])
    expect(problem({ value: 'a', moreThan: 1_000 })).toEqual(['moreThan: write a number as text, such as "1000"'])
    expect(problem({ value: 'a', moreThan: '1,000' })?.[0]).toContain('is not a number such as')
    expect(problem({ to: ['https://evil.example/'] })?.[0]).toContain('is not the name of a server')
    expect(problem({ to: ['inside', '10.0.0.1', '[::1]', '*.example.com', '.example.com', 'bücher.example'] })).toBeUndefined()
    expect(problem({ tool: 'p*y' })?.[0]).toContain('somewhere else than at its end')
    expect(problem({ then: 'warn' })).toHaveLength(1)
  })
})
