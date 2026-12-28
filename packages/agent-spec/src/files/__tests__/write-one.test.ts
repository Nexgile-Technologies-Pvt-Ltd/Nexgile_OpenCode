import { describe, expect, test } from 'bun:test'
import { filePath, partOfPath, type PartName } from '../../schema/index.ts'
import { valueOfFile, wordsOf, writeFile } from '../index.ts'
import { readYaml } from '../yaml.ts'
import { bytes, example, examples, textOf } from './helpers.ts'
import { pick, randomFrom } from './random.ts'

const refund = example('v1/refund')
const [ACTION, RULE] = ['ontology/actions/book-refund.yaml', 'ontology/rules/refund-allowed.yaml']
const value = (path: string, text = textOf(refund, path)) => valueOfFile(path, bytes(text)) as Record<string, unknown>
function written(...args: Parameters<typeof writeFile>): string {
  const result = writeFile(...args)
  if (!result.ok) throw new Error(JSON.stringify(result.problems))
  return result.text
}

describe('what one file says (ONT-6)', () => {
  test('every file of every example, a half-written one, and one that no package would take', () => {
    for (const name of examples) for (const [path, content] of example(name)) expect([name, path, valueOfFile(path, content) === undefined]).toEqual([name, path, false])
    expect(value(RULE, 'id: refund-allowed\ntable:\n')).toEqual({ id: 'refund-allowed', table: null })
    expect(value(RULE, '- 1\n') as unknown).toEqual([1])
    expect(value(RULE)).toMatchObject({ id: 'refund-allowed', valid: { from: '2027-01-01' } })
  })
  test('nothing when nobody can read it', () => {
    for (const [path, content] of [[RULE, 'id: a\nid: b\n'], [RULE, '\ta: 1'], [RULE, new Uint8Array([0xff])], ['ontology/things/a.yaml', 'id: a'], ['../a.yaml', 'id: a'], [RULE, new Uint8Array(1024 * 1024 + 1)]] as const) {
      expect(valueOfFile(path, typeof content === 'string' ? bytes(content) : content)).toBeUndefined()
    }
  })
})

describe('writing one file (ONT-6)', () => {
  test('changes only the lines of what changed', () => {
    const before = textOf(refund, ACTION)
    expect(written('actions', 'book-refund', value(ACTION), before)).toBe(before)
    const text = written('actions', 'book-refund', { ...value(ACTION), title: 'Give money back' }, before)
    expect(text).toBe(before.replace('title: Book a refund', 'title: Give money back'))
    expect(text).toContain('# money that is gone does not come back by itself')
    for (const form of [before.replaceAll('\n', '\r\n'), `\uFEFF${before}`]) expect(written('actions', 'book-refund', { ...value(ACTION), title: 'Give money back' }, form)).toBe(form.replace('title: Book a refund', 'title: Give money back'))
  })
  test('without a file before it, the fields stand in the order of the format', () => {
    const { id, title, ...rest } = value(RULE)
    const text = written('rules', 'refund-allowed', { ...rest, title, id })
    expect(text).toStartWith('id: refund-allowed\ntitle: When a refund is allowed\n')
    expect(value(RULE, text)).toEqual(value(RULE))
  })
  test('refuses what is no valid part, with the place, and what is under another name', () => {
    const { limit: _limit, ...without } = value(ACTION)
    expect(writeFile('actions', 'book-refund', without)).toMatchObject({ ok: false, problems: [{ file: ACTION, path: ['limit'] }] })
    expect(writeFile('actions', 'other', value(ACTION))).toMatchObject({ ok: false, problems: [{ file: 'ontology/actions/other.yaml', path: ['id'] }] })
  })
  test('a draft may miss anything, and is what it was when somebody reads it again', () => {
    const { limit: _limit, ...without } = value(ACTION)
    const text = written('actions', 'book-refund', without, textOf(refund, ACTION), { draft: true })
    expect(value(ACTION, text)).toEqual(without)
    expect(text).toContain('# money that is gone does not come back by itself')
    // whatever the file said before
    for (const before of ['- a\n', 'id: a\n', 'just words\n', '# nothing yet\nx:\n']) expect(value(ACTION, written('actions', 'book-refund', without, before, { draft: true }))).toEqual(without)
    // nobody writes over a file that nobody can read
    for (const before of ['', 'id: a\nid: b\n', '\ta: 1']) expect(() => writeFile('actions', 'book-refund', without, before, { draft: true })).toThrow('cannot be read')
  })
  test('a name that a person has chosen can change: the field keeps its place, its form and its comments', () => {
    const before = 'models:\n  # Reads everything\n  main:   # the first one\n    description: Does it. # well\n    reserve: small\n\n  small: { description: "Small" } # beside\n'
    const next = written('models', '', { models: { big: { description: 'Does it.', reserve: 'tiny' }, tiny: { description: 'Small' } } }, before, { draft: true })
    // "big" says something else too, so it could be another model: it is written anew. "tiny" is "small" with another name
    expect(next).toEndWith('\n  tiny: { description: "Small" } # beside\n')
    expect(written('models', '', { models: { big: { description: 'Does it.', reserve: 'small' }, small: { description: 'Small' } } }, before, { draft: true })).toBe(before.replace('main:', 'big:'))
    const flow = 'id: a\ninput: { type: object, properties: { "first": { type: string,  maxLength: 5 }, second: {type: string}, third: { type: string } } }\n'
    const text = (properties: object) => written('rules', 'a', { id: 'a', input: { type: 'object', properties } }, flow, { draft: true })
    expect(text({ one: { type: 'string', maxLength: 5 }, second: { type: 'string' }, third: { type: 'string' } })).toBe(flow.replace('"first"', 'one'))
    // Two that say the same: the first one that is gone becomes the first new one
    expect(text({ first: { type: 'string', maxLength: 5 }, two: { type: 'string' }, three: { type: 'string' } })).toBe(flow.replace('second', 'two').replace('third', 'three'))
  })
  test('a name of the format is another field when it is another one', () => {
    expect(written('agents', 'a', { id: 'a', role: 'Same words' }, 'id: a\n# Shown to people\ntitle: Same words # short\n', { draft: true })).toBe('id: a\nrole: Same words\n')
  })
  test('what stood on one line and grows gets lines of its own, unless a person has written a long line', () => {
    const steps = (step: object, before: string) => written('workflows', 'a', { id: 'a', steps: [step] }, `id: a\nsteps:\n  - ${before}\n`, { draft: true }).split('\n').slice(2, -1)
    const step = { id: 'x', title: 'X', kind: 'wait' }
    expect(steps({ ...step, title: 'Pause' }, '{ id: x, title: X, kind: wait } # soon')).toEqual(['  - { id: x, title: Pause, kind: wait } # soon'])
    expect(steps({ ...step, for: '1h' }, '{ id: x, title: X, kind: wait }')).toEqual(['  - id: x', '    title: X', '    kind: wait', '    for: 1h'])
    expect(steps({ ...step, for: '2h' }, '{ id: x, title: X, kind: wait, for: 1h } # soon')).toEqual(['  - { id: x, title: X, kind: wait, for: 2h } # soon'])
    const grown = steps({ ...step, for: '1h' }, '{ id: x, title: X, kind: wait } # soon')
    expect(grown.join('\n')).toContain('# soon')
  })
  test('reading the same text again gives a value of its own', () => {
    const [one, two] = [value(RULE), value(RULE)]
    ;(one.valid as { from: string }).from = 'never'
    expect(two).toMatchObject({ valid: { from: '2027-01-01' } })
    expect(value(RULE)).toMatchObject({ valid: { from: '2027-01-01' } })
  })
  test('the last few texts are not taken apart again, and no more than these are kept', () => {
    const read = (text: string) => readYaml(text).document
    const [first, large] = [read('a: 1'), `a: ${'x'.repeat(100_000)}`]
    expect([read('a: 1') === first, read(large) === read(large)]).toEqual([true, false])
    for (const text of ['b: 1', 'c: 1', 'd: 1']) read(text)
    expect(read('a: 1')).toBe(first)
    for (const text of ['b: 1', 'c: 1', 'd: 1', 'e: 1']) read(text)
    expect(read('a: 1')).not.toBe(first)
  })
  test('words that are no bytes of a file are refused', () => {
    const [good, bad] = [wordsOf(new Uint8Array([0, 1, 2])), 'data:application/octet-stream;base64,AAEC!']
    expect(writeFile('templates', 'a.docx', good)).toEqual({ ok: true, text: good })
    for (const [part, id] of [['templates', 'a.docx'], ['skillFiles', 'a/b.png']] as const) expect(writeFile(part, id, bad)).toMatchObject({ ok: false, problems: [{ code: 'wrong_value', message: expect.stringContaining('only Base64') }] })
  })
  test('is refused when it is larger than a file may be', () => {
    expect(writeFile('rules', 'refund-allowed', { ...value(RULE), description: 'x'.repeat(1024 * 1024) }, undefined, { draft: true })).toMatchObject({ ok: false, problems: [{ code: 'too_large' }] })
  })
  test('400 drafts with anything in them say the same after they were written, over each kind of file', () => {
    const words = ['a', '', ' x ', 'yes', '2027-01-01', '1.10', '"', "it's", 'a: b', '# no comment', '- a', 'line\nline', '  two\n\nlines\n', '${input.x}', '\u00fc', '\ud83d\ude00', 'null', '~', '0x1', '1e3', '&a', '*a', '!a', '\t', '{', '%', '@']
    const files = examples.flatMap((name) => [...example(name)].filter(([path]) => path.startsWith('ontology/')))
    for (let seed = 1; seed <= 400; seed++) {
      const random = randomFrom(seed)
      const make = (depth: number): unknown => {
        const kind = random(depth > 2 ? 5 : 8)
        if (kind < 3) return pick(random, words)
        if (kind === 3) return pick(random, [0, 5, -3, 0.5, 1e21, true, false, null])
        if (kind === 4) return pick(random, [[], {}])
        if (kind < 6) return Array.from({ length: random(4) }, () => make(depth + 1))
        return Object.fromEntries(Array.from({ length: random(4) }, (_, n) => [pick(random, ['fields', 'title', 'x y', '1', 'on', `f${n}`]), make(depth + 1)]))
      }
      const [path, content] = pick(random, files)
      const { part, id } = partOfPath(path)!
      const old = valueOfFile(path, content) as Record<string, unknown>
      const next: Record<string, unknown> = { ...old, title: pick(random, words), [pick(random, Object.keys(old).slice(2))]: make(0), extra: make(0), state: 'draft' }
      const text = written(part as PartName, id!, next, random(4) === 0 ? undefined : new TextDecoder().decode(content), { draft: true })
      expect([seed, valueOfFile(filePath(part, id), bytes(text))]).toEqual([seed, next])
    }
  })
})
