/** A judge that is a program of the package (EVA-5): what it gets, what it gives, and the programs to begin with. What needs a box stands in `packages/agent-runtime`. */
import { describe, expect, test } from 'bun:test'
import { found, short } from '../../check/__tests__/helpers.ts'
import { write } from '../../check/examples/index.ts'
import { JUDGE_SEES, type JudgeScale, JudgeSchema, PACKAGE_LIMITS } from '../../schema/index.ts'
import { inTheBox, readScript } from '../../scripts/index.ts'
import { BEGINNINGS, beginWith, type ForProgram, judgeOf, kindsOf, looksAt, MARK_LIMITS, placeOf, readMark, sayPlace, seenByProgram, seenNames, seenShape, severityScale } from '../index.ts'

const FIVE: JudgeScale = { levels: ['Bad', 'Not good', 'So so', 'Good', 'Very good'] }
const says = (scale: JudgeScale, given: unknown): string => {
  const read = readMark(scale, given)
  return read.ok ? `${read.mark.result} ${read.mark.reason}${read.mark.at ? ` ${JSON.stringify(read.mark.at)}` : ''}` : read.says
}

describe('what a program gives', () => {
  test.each<[JudgeScale, unknown, string]>([
    ['yes_no', { mark: 'right', reason: 'Two lines make 480.00' }, '1 Two lines make 480.00'],
    ['yes_no', { mark: 'wrong', reason: '470.00 is not 480.00', places: ['total'] }, '0 470.00 is not 480.00 {"fields":["total"]}'],
    ['yes_no', { mark: true }, '1 The program gave no reason.'],
    ['yes_no', { mark: false, reason: null, places: [] }, '0 The program gave no reason.'],
    [FIVE, { mark: 4, reason: ' Good  ' }, '4 Good'],
    ['percent', { mark: 0, reason: 'Nothing is the same' }, '0 Nothing is the same'],
    ['yes_no', { mark: 'wrong', reason: 'x', places: ['a', { call: 2 }, 'b', 'a', { message: 3 }, { call: 9 }] }, '0 x {"call":2,"message":3,"fields":["a","b"]}'],
  ])('is read: %j %j', (scale, given, read) => expect(says(scale, given)).toBe(read))

  test.each<[JudgeScale, unknown, string]>([
    [FIVE, { mark: 7 }, 'The program gave the mark 7, and this judge says a whole number from 1 to 5.'],
    [FIVE, { mark: 0 }, 'The program gave the mark 0, and this judge says a whole number from 1 to 5.'],
    [FIVE, { mark: 3.5 }, 'The program gave the mark 3.5, and this judge says a whole number from 1 to 5.'],
    [FIVE, { mark: true }, 'The program gave the mark true, and this judge says a whole number from 1 to 5.'],
    // whoever thinks of marks from 1 to 5 means with 1 the worst one, and here it would be the best
    ['yes_no', { mark: 1 }, 'The program gave the mark 1, and this judge says "right" or "wrong".'],
    // a text can be one of the case
    ['yes_no', { mark: 'Mia Member owes 40 euros' }, 'The program gave a text as its mark, and this judge says "right" or "wrong".'],
    ['yes_no', { mark: null }, 'The program gave nothing, and this judge says "right" or "wrong".'],
    ['yes_no', { result: 'right' }, 'What the program gave has no "mark".'],
    ['yes_no', null, 'The program gave nothing back. It gives a group of fields with "mark", "reason" and "places".'],
    ['yes_no', 'right', 'The program gave a text back. It gives a group of fields with "mark", "reason" and "places".'],
    ['yes_no', true, 'The program gave only true or false back. It gives a group of fields with "mark", "reason" and "places".'],
    ['yes_no', ['right'], 'The program gave a list back. It gives a group of fields with "mark", "reason" and "places".'],
    ['yes_no', { mark: 'right', reason: 5 }, 'The "reason" that the program gave is no text.'],
    ['yes_no', { mark: 'right', places: 'total' }, 'What it gave as "places" is no list, such as ["total"].'],
    ['yes_no', { mark: 'right', places: [{ call: 0 }] }, 'Something in "places" is no place: it is the name of a field, such as "total", or {"call": 2} or {"message": 3}.'],
  ])('is no mark: %j %j', (scale, given, why) => expect(says(scale, given)).toBe(why))

  test('is cut where it is too long, without breaking a letter', () => {
    const read = readMark('yes_no', { mark: 'wrong', reason: '😀'.repeat(2_000), places: Array.from({ length: 100 }, (_, index) => `f${index}`) })
    if (!read.ok) throw new Error(read.says)
    expect(read.mark.reason.length).toBeLessThanOrEqual(MARK_LIMITS.reason)
    expect(read.mark.reason.isWellFormed()).toBe(true)
    expect(read.mark.at?.fields).toHaveLength(MARK_LIMITS.places)
  })

  test('points at a field of the answer, at a call and at a message, and only at what is there', () => {
    const work = { calls: [{ tool: 'get-invoice', title: 'Read an invoice', input: {}, output: {}, state: 'done' as const, event: 7, run: 'r1' }], talk: [] }
    expect(placeOf({ call: 1, message: 4, fields: ['total'] }, work)).toEqual({ call: 1, fields: ['total'], event: 7, run: 'r1' })
    expect(placeOf({ call: 5 }, work)).toBeNull()
    expect(sayPlace({ fields: ['total', 'lines'] })).toBe('total, lines: ')
    expect(sayPlace({ call: 1, fields: ['total'] }, work)).toBe('Call 1, Read an invoice: ')
  })
})

describe('what a program sees', () => {
  const all: ForProgram = {
    output: { total: '480.00' }, known: null, input: { secret: 'in the input' }, instructions: 'in the instructions', sources: [{ source: 'x', text: 'in a source' }],
    work: {
      tools: [{ name: 'get-invoice', kind: 'read' }], facts: [{ name: 'Customer', text: 'in the facts' }], talk: [{ by: 'person', text: 'in the talk', event: 3 }],
      calls: [{ tool: 'get-invoice', input: { id: 'inv-1' }, output: 'in a call', state: 'done', event: 5, run: 'r1' }, { tool: 'find-rules', kind: 'search', input: {}, output: 'in a search', state: 'done' }],
    },
  }

  test('is nothing beyond what its file names', () => {
    expect(seenByProgram([], all)).toEqual({ output: { total: '480.00' }, known: null })
    const text = JSON.stringify(seenByProgram(['input'], all))
    expect(text).toContain('in the input')
    for (const hidden of ['instructions', 'source', 'call', 'search', 'facts', 'talk', 'event']) expect(text).not.toContain(hidden)
  })
  test('has the numbers by which it points at something, and no number of the record', () => {
    const seen = seenByProgram(JUDGE_SEES, { ...all, call: 1 }) as Record<string, any>
    expect(Object.keys(seen).sort()).toEqual([...seenNames(JUDGE_SEES)].sort())
    expect(seen.calls.map(({ number, tool, title, state }: any) => [number, tool, title, state])).toEqual([[1, 'get-invoice', 'get-invoice', 'done'], [2, 'find-rules', 'find-rules', 'done']])
    expect(seen.searches.map(({ number }: any) => number)).toEqual([2])
    expect(seen.call.number).toBe(1)
    expect(seen.talk).toEqual([{ number: 1, by: 'person', text: 'in the talk', did: [] }])
    expect(JSON.stringify(seen)).not.toMatch(/"event"|"run"/)
  })
  test('has a shape with the same names, for whoever writes the program', () => {
    expect(Object.keys(seenShape(JUDGE_SEES).properties).sort()).toEqual([...seenNames(JUDGE_SEES)].sort())
    expect(Object.keys(seenShape([]).properties).sort()).toEqual(['call', 'known', 'output'])
  })
})

describe('in a file', () => {
  const FILE = { id: 'sums', title: 'Sums are right', code: { language: 'python' as const, script: 'sums' } }
  const problems = (more: Record<string, unknown>, code: Record<string, unknown> = {}) => JudgeSchema.safeParse({ ...FILE, code: { ...FILE.code, ...code }, ...more }).error?.issues.map(({ path, message }) => [path.join('.'), message]) ?? []

  test('it is right or wrong, sees the input and has the limits of a script, when nothing else is written', () => {
    expect(judgeOf(FILE)).toEqual({ kind: 'code', id: 'sums', title: 'Sums are right', version: null, language: 'python', script: 'sums', values: {}, limits: { seconds: 10, memory_mb: 256 }, scale: 'yes_no', goodFrom: 1, sees: ['input'] })
    const strict = judgeOf(JudgeSchema.parse({ ...FILE, scale: FIVE, good_from: 4, severity: { critical: 1, high: 3 }, code: { ...FILE.code, limits: { seconds: 2 }, values: { tolerance: '0.01', words: ['a'], most: 5, strict: true } } }))!
    expect(strict).toMatchObject({ goodFrom: 4, limits: { seconds: 2, memory_mb: 256 }, values: { tolerance: '0.01', words: ['a'], most: 5, strict: true } })
    expect(severityScale(strict)).toEqual({ least: 1, goodFrom: 4 })
  })
  test('it looks at real work as a judge that asks a model does', () => {
    expect(kindsOf(FILE)).toEqual(['run', 'answer'])
    expect(kindsOf({ ...FILE, sees: ['calls', 'talk'] })).toEqual(['run', 'answer', 'talk', 'call'])
    expect(kindsOf({ ...FILE, real_work: ['call'] })).toEqual(['call'])
    expect(looksAt(judgeOf({ ...FILE, sees: ['calls'] })!)).toEqual(['answer', 'calls'])
  })
  test('what belongs to a model has no place in it, and a mark has its border', () => {
    for (const field of [{ model: 'judge' }, { judges: 2 }, { own_model: 'allowed' }, { examples: [{ answer: 'x', result: 1 }] }]) expect(problems(field)).toEqual([[Object.keys(field)[0]!, 'A program needs no such field. It belongs to a judge that asks a model.']])
    expect(problems({ question: 'Is it so?' })).toEqual([['', 'Say how it is judged: exactly one of "ready", "question", "check" and "code".']])
    expect(problems({ scale: FIVE })).toEqual([['good_from', 'Say from which result on the answer is good.']])
    expect(problems({ scale: FIVE, good_from: 6 })[0]![0]).toBe('good_from')
    expect(problems({ sees: ['input', 'input'] })).toEqual([['sees', 'Something stands here twice.']])
  })
  test('each limit is taken, and one more is refused', () => {
    const values = (count: number) => Object.fromEntries(Array.from({ length: count }, (_, index) => [`v${index}`, index]))
    const { judgeValues, judgeSeconds, judgeLine, judgeWords, scriptMemoryMb } = PACKAGE_LIMITS
    expect(problems({}, { values: values(judgeValues) })).toEqual([])
    expect(problems({}, { values: values(judgeValues + 1) })).toEqual([['code.values', `A program has at most ${judgeValues} values of its own.`]])
    expect(problems({}, { limits: { seconds: judgeSeconds, memory_mb: scriptMemoryMb } })).toEqual([])
    expect(problems({}, { limits: { seconds: judgeSeconds + 1 } })).toHaveLength(1)
    expect(problems({}, { limits: { memory_mb: scriptMemoryMb + 1 } })).toHaveLength(1)
    expect(problems({}, { values: { a: 'x'.repeat(judgeLine), b: Array(judgeWords).fill('w') } })).toEqual([])
    expect(problems({}, { values: { a: 'x'.repeat(judgeLine + 1) } })).toHaveLength(1)
    expect(problems({}, { values: { a: Array(judgeWords + 1).fill('w') } })).toHaveLength(1)
    // a number with a point would not be the same number on the next machine
    expect(problems({}, { values: { tolerance: 0.01 } })).toEqual([['code.values.tolerance', 'A value of a program is a text, a whole number, true or false, or a list of texts. Write a number with a point as text: "0.01".']])
    expect(problems({}, { values: { 'to-lerance': '0.01' } })).toHaveLength(1)
  })
})

describe('the six programs to begin with', () => {
  const SHAPE = {
    type: 'object' as const, required: ['invoiceNumber', 'grossTotal'],
    properties: {
      invoiceNumber: { type: 'string' as const }, from: { type: 'string' as const, format: 'date' as const }, until: { type: 'string' as const, format: 'date' as const }, note: { type: 'string' as const, maxLength: 2_000 },
      positions: { type: 'array' as const, items: { type: 'object' as const, properties: { text: { type: 'string' as const }, price: { type: 'string' as const, format: 'decimal' as const } } } }, grossTotal: { type: 'string' as const, format: 'decimal' as const },
    },
  }

  test('each has a function "judge" in both languages that takes its values', () => {
    for (const about of [{}, { shape: SHAPE, tools: ['get-invoice'] }]) {
      for (const id of BEGINNINGS) {
        const { programs, values } = beginWith(id, about)
        for (const language of ['python', 'javascript'] as const) {
          const { problem, run, imports } = readScript(language, programs[language], 'judge')
          expect([id, language, problem, run?.givesNothing, run?.named?.values.map(({ name }) => name)]).toEqual([id, language, null, false, Object.keys(values)])
          expect(imports.filter(({ module }) => inTheBox(language, module) !== 'there')).toEqual([])
        }
      }
    }
  })
  test('the names of the fields of the own answer stand in it', () => {
    const about = { shape: SHAPE, tools: ['get-invoice', 'get-order'] }
    const sums = beginWith('sums', about).programs
    for (const name of ['positions', 'price', 'grossTotal']) for (const text of Object.values(sums)) expect(text).toContain(name)
    expect(beginWith('dates', about).values).toEqual({ order: ['from', 'until'] })
    expect(beginWith('system', about).values).toEqual({ tool: 'get-invoice', field: 'grossTotal' })
    expect(beginWith('shape', about).values.needed).toEqual(['invoiceNumber', 'grossTotal'])
    expect(beginWith('alike', about).programs.python).toContain('["note"]')
  })
  test('the check finds nothing wrong in a package with any of them, in both languages', () => {
    for (const id of BEGINNINGS) {
      const { title, sees, scale, goodFrom, values, programs } = beginWith(id)
      for (const [language, ending] of [['python', 'py'], ['javascript', 'js']] as const) {
        const file = { id, title, code: { language, script: id, values }, sees, ...(scale && { scale }), ...(goodFrom !== undefined && { good_from: goodFrom }), for: 'every_test' }
        expect([id, language, found('deliveries', write(`judges/${id}.yaml`, JSON.stringify(file)), write(`scripts/${id}.${ending}`, programs[language])).map(short)]).toEqual([id, language, []])
      }
    }
  })
})
