/** What a server of the company may answer, and what is no answer (SAF-7). The same cases stand in docs/agents/company-checks.md. */
import { describe, expect, test } from 'bun:test'
import { partsIn, readCheckAnswer, readOpaAnswer, textsIn } from '../index.ts'

const read = (answer: unknown) => readCheckAnswer(typeof answer === 'string' ? answer : JSON.stringify(answer))
const problemOf = (answer: unknown): string => {
  const given = read(answer)
  return given.ok ? 'taken' : given.problem
}

describe('an answer over HTTP', () => {
  test('is a decision, and may have a reason and places to hide', () => {
    expect(read({ decision: 'go_on' })).toEqual({ ok: true, answer: { decision: 'go_on', reason: null, hide: [] } })
    expect(read({ decision: 'ask', reason: 'It goes to a country on the list.', hide: null, more: { of: 'the server' } })).toEqual({ ok: true, answer: { decision: 'ask', reason: 'It goes to a country on the list.', hide: [] } })
    const hide = [{ at: '/customer/name' }, { at: '/note', start: 0, end: 4 }, { words: 'Bluebird' }, { words: 'Bluebird', at: '' }]
    expect(read({ decision: 'note', hide })).toEqual({ ok: true, answer: { decision: 'note', reason: null, hide } as never })
  })

  test('a reason is one line of text for people: what turns a line around, breaks it or makes it long goes away, and HTML stays text', () => {
    const reason = (text: string) => (read({ decision: 'stop', reason: text }) as { answer: { reason: string | null } }).answer.reason
    expect(reason('  Not \n\t to\u202E this\u0000 country \u2028')).toBe('Not to this country')
    expect(reason('<b>No</b> <script>alert(1)</script>')).toBe('<b>No</b> <script>alert(1)</script>')
    expect(reason('Größe 👩\u200d🔧 שלום')).toBe('Größe 👩\u200d🔧 שלום')
    expect([...reason('ü'.repeat(1_000))!]).toHaveLength(300)
    expect(reason('ü'.repeat(1_000))).toEndWith('ü…')
    expect(reason(' \n ')).toBeNull()
    expect(reason('half \ud83d of one')).toBe('half \ufffd of one')
  })

  test('a stop is a stop, whatever else is wrong with it', () => {
    for (const answer of [{ decision: 'stop' }, { decision: 'stop', reason: 5 }, { decision: 'stop', hide: 'x' }, { decision: 'stop', hide: [{ at: 5 }] }]) expect(read(answer)).toEqual({ ok: true, answer: { decision: 'stop', reason: null, hide: [] } })
  })

  test.each([
    ['nothing', '', 'is empty'],
    ['a page', '<!DOCTYPE html><p>go_on</p>', 'HTML or XML'],
    ['half of it', '{"decision":"go_on","reason":"Half a sen', 'only a part of it'],
    ['a list', [], 'no object'],
    ['a word', '"go_on"', 'no object'],
    ['null', 'null', 'no object'],
    ['no decision', {}, '"decision" is missing'],
    ['another decision', { decision: 'GO_ON' }, '"decision" is something else'],
    ['a name of every object', { decision: 'toString' }, '"decision" is something else'],
    ['a reason that is no text', { decision: 'go_on', reason: {} }, '"reason" is no text'],
    ['places that are no list', { decision: 'go_on', hide: { at: '' } }, '"hide" is no list'],
    ['a place that is a text', { decision: 'go_on', hide: ['/a'] }, 'place 0: this is no object'],
    ['a place without anything', { decision: 'go_on', hide: [{ at: '' }, {}] }, 'place 1: it has neither'],
    ['a pointer without its slash', { decision: 'go_on', hide: [{ at: 'customer' }] }, 'no JSON pointer'],
    ['only the start', { decision: 'go_on', hide: [{ at: '', start: 1 }] }, 'both are there'],
    ['half a character', { decision: 'go_on', hide: [{ at: '', start: 0.5, end: 2 }] }, 'whole numbers'],
    ['numbers as texts', { decision: 'go_on', hide: [{ at: '', start: '0', end: '2' }] }, 'whole numbers'],
    ['before the text', { decision: 'go_on', hide: [{ at: '', start: -1, end: 2 }] }, '0 or more'],
    ['the end before the start', { decision: 'go_on', hide: [{ at: '', start: 2, end: 2 }] }, 'more than "start"'],
    ['words and a place in the text', { decision: 'go_on', hide: [{ words: 'a', at: '', start: 0, end: 1 }] }, 'One of the two'],
    ['empty words', { decision: 'go_on', hide: [{ words: ' ' }] }, '"words" is no text'],
    ['far too many places', { decision: 'go_on', hide: Array.from({ length: 10_001 }, () => ({ at: '' })) }, 'more than 10000'],
  ])('%s is no answer', (_, answer, says) => {
    expect(problemOf(answer)).toContain(says)
    // what stands in the answer is not repeated: it goes into a log
    expect(problemOf(answer)).not.toMatch(/GO_ON|toString|Half a/)
  })
})

describe('the places in a value', () => {
  const value = { customer: { name: 'Grüße 👋 an Mia', 'a/b~c': 4711 }, list: ['Mia', true, null, 'Mia Mia'] }
  const texts = [...textsIn(value)]
  const hidden = (...hide: Parameters<typeof partsIn>[1]) => {
    const parts = partsIn(texts, hide)
    return typeof parts === 'string' ? parts : parts.map(({ text, start, end }) => texts[text]!.text.slice(start, end))
  }

  test('every text has its pointer, also a number, and the name of a field has the one of its object', () => {
    expect(texts).toEqual([
      { at: '', text: 'customer', isName: true }, { at: '/customer', text: 'name', isName: true }, { at: '/customer/name', text: 'Grüße 👋 an Mia', isName: false }, { at: '/customer', text: 'a/b~c', isName: true },
      { at: '/customer/a~1b~0c', text: '4711', isName: false }, { at: '', text: 'list', isName: true }, { at: '/list/0', text: 'Mia', isName: false }, { at: '/list/3', text: 'Mia Mia', isName: false },
    ])
    expect([...textsIn('alone')]).toEqual([{ at: '', text: 'alone', isName: false }])
  })

  test('counts characters of Unicode, as most languages do', () => {
    expect(hidden({ at: '/customer/name', start: 0, end: 5 })).toEqual(['Grüße'])
    expect(hidden({ at: '/customer/name', start: 6, end: 7 })).toEqual(['👋'])
    expect(hidden({ at: '/customer/name', start: 11, end: 14 })).toEqual(['Mia'])
    expect(hidden({ at: '/customer/a~1b~0c' }, { at: '/list/0' })).toEqual(['4711', 'Mia'])
    expect(hidden({ words: 'Mia' })).toEqual(['Mia', 'Mia', 'Mia', 'Mia'])
    expect(hidden({ words: 'Mia', at: '/list/3' })).toEqual(['Mia', 'Mia'])
    // also the name of a field, which has no pointer of its own
    expect(hidden({ words: 'customer' })).toEqual(['customer'])
  })

  test('a place that is not there makes the whole answer none', () => {
    expect(hidden({ at: '/list/0' }, { at: '/customer/name', start: 11, end: 15 })).toBe('"hide" at place 1: "end" is behind the end of the text.')
    expect(hidden({ at: '/customer/name', start: 100, end: 101 })).toContain('behind the end')
    for (const at of ['/nothing', '/customer', '/list', '/list/1', '/list/00', '']) expect(hidden({ at })).toBe('"hide" at place 0: no text stands at this "at".')
    expect(hidden({ words: 'nobody' })).toBe('"hide" at place 0: these words stand nowhere.')
    expect(hidden({ words: 'Grüße', at: '/list/0' })).toBe('"hide" at place 0: these words stand nowhere in this text.')
  })
})

describe('an answer of OPA', () => {
  const opa = (answer: unknown) => readOpaAnswer(typeof answer === 'string' ? answer : JSON.stringify(answer), 'nexgile/prices/allow')
  const no = { allow: false, rule: 'nexgile/prices/allow', version: null, reason: null, decisionId: null }

  test('is true or false, or an object with "allow", its rule and its version', () => {
    expect(opa({ result: true })).toEqual({ ok: true, answer: { ...no, allow: true } })
    expect(opa({ result: false })).toEqual({ ok: true, answer: no })
    const result = { allow: true, rule: 'price-list', version: '2026-12-01', reason: 'The list\nis open.' }
    expect(opa({ result, decision_id: '4ca636c1', provenance: { bundles: { prices: { revision: 'r7' } } } })).toEqual({ ok: true, answer: { ...result, reason: 'The list is open.', decisionId: '4ca636c1' } })
  })

  test('without a result, or without "allow" in it, it is a no and never a yes', () => {
    expect(opa({})).toEqual({ ok: true, answer: no })
    expect(opa({ result: {} })).toEqual({ ok: true, answer: no })
    expect(opa({ result: { reason: 'Only sales may.' } })).toEqual({ ok: true, answer: { ...no, reason: 'Only sales may.' } })
  })

  test('takes the version from its bundles when the rule names none', () => {
    const version = (bundles: object) => (opa({ result: true, provenance: { version: '1.2.0', bundles } }) as { answer: { version: string | null } }).answer.version
    expect(version({ prices: { revision: 'r7' } })).toBe('r7')
    expect(version({ prices: { revision: 'r7' }, countries: { revision: 'k2' } })).toBe('prices r7, countries k2')
    // the version of the program says nothing about the policy
    expect(version({})).toBeNull()
    expect(version({ prices: {} })).toBeNull()
  })

  test.each([['a page', '<html>', 'HTML'], ['half', '{"result": tr', 'part of it'], ['a word', { result: 'yes' }, 'neither true nor false'], ['a list', { result: [true] }, 'neither true nor false'], ['a word in "allow"', { result: { allow: 'true' } }, '"allow" in "result"'], ['null', { result: null }, 'neither true nor false']])('%s is no answer', (_, answer, says) => {
    const given = opa(answer)
    expect(given.ok ? 'taken' : given.problem).toContain(says)
  })
})
