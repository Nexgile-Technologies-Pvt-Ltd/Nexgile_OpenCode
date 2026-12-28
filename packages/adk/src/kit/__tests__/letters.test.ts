/** What a workflow keeps, in TypeScript (./packages/letters.ts), says the same as in YAML (packages/agent-spec/fixtures/v1/letters). */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { agentPackage, build, kept, list, role, testCase, text, workflow } from '@nexgile/adk'
import type { BooleanExpr, IntegerExpr, StepBuilder } from '@nexgile/adk'
import { describeChanges } from '@nexgile/agent-spec/changes'
import { checkPackage } from '@nexgile/agent-spec/check'
import { readPackage } from '@nexgile/agent-spec/files'
import letters from './packages/letters.ts'

const YAML = resolve(import.meta.dir, '../../../../agent-spec/fixtures/v1/letters')

test('the values that two workflows keep, every step that works with them, and their tests are the same in TypeScript and in YAML', () => {
  const built = build(letters)
  if (!built.ok) throw new Error(built.problems.map(({ file, path, message }) => `${file} ${path.join('.')}: ${message}`).join('\n'))
  expect(checkPackage(built.files).findings).toEqual([])
  const paths = [...new Bun.Glob('**/*').scanSync(YAML)].map((path) => path.replaceAll('\\', '/')).sort()
  expect([...built.files.keys()].sort()).toEqual(paths)
  const mine = readPackage(built.files)
  const theirs = readPackage(new Map(paths.map((path) => [path, new Uint8Array(readFileSync(join(YAML, path)))] as const)))
  if (!mine.ok || !theirs.ok) throw new Error('One of the two cannot be read.')
  expect(describeChanges(theirs.package, mine.package)).toMatchObject({ changes: [], unreadable: [] })
  expect(mine.package.model.workflows).toEqual(theirs.package.model.workflows)
  expect(mine.package.model.tests).toEqual(theirs.package.model.tests)
})

const INPUT = { number: 'integer', customer: 'text' } as const
type W = StepBuilder<typeof INPUT>
const last = kept('last-letter', { holds: 'integer', keep: '400d' })
const seen = kept('seen', { entries: text({ maxLength: 40 }), keep: '90d' })
const customers = kept('customers', { holds: list('text'), begin: [], keep: '400d' })

/** What a function that writes steps down gives: the workflow of the file, or what is wrong. */
function written(describe: (w: W) => unknown, all: unknown = [last, seen, customers]): { one?: any; messages: string[] } {
  const one = workflow('one', { timeZone: 'UTC', case: { key: ({ input }) => input.customer }, input: INPUT, ...(all !== 'nothing' && { kept: all as never }), deadline: '1h' }, (w) => {
    describe(w)
  })
  const built = build(agentPackage({ name: 'a', version: '1.0.0', title: 'A', description: 'A.', owner: role('lead'), contents: [one] }))
  if (!built.ok) return { messages: built.problems.map(({ message }) => message) }
  const read = readPackage(built.files)
  if (!read.ok) throw new Error('It cannot be read.')
  // the check says of each value that no step changes; here it is about the others
  return { one: read.package.model.workflows.one, messages: checkPackage(built.files).findings.map(({ message }) => message).filter((message) => !message.startsWith('No step of the workflow')) }
}

describe('what a workflow keeps', () => {
  test('a value, a list and a long list, each with what was said about it and no more', () => {
    const { one, messages } = written((w) => w.end('done'))
    expect(messages).toEqual([])
    expect(one.kept).toEqual({
      'last-letter': { schema: { type: 'integer' }, keep: '400d' },
      seen: { entries: { type: 'string', maxLength: 40 }, keep: '90d' },
      customers: { schema: { type: 'array', items: { type: 'string' } }, begin: [], keep: '400d' },
    })
    // a workflow that keeps nothing says nothing about it: its digest is the one from before
    expect(written((w) => w.end('done'), 'nothing').one).not.toHaveProperty('kept')
  })

  test('.value is the value as the run has found it', () => {
    const { one, messages } = written((w) => w.end('later', { when: w.input.number.above(last.value) }))
    // the check says that there may be none: nothing says how it begins
    expect(messages).toEqual([expect.stringContaining('may be missing')])
    expect(one.steps[0].when).toBe('${input.number} > ${kept.last-letter}')
  })

  test('the key of a step is a value of the case', () => {
    const count = kept('count', { holds: 'integer', key: ({ input }) => input.customer, keep: '1d' })
    const { one, messages } = written((w) => {
      w.remember('one-more', count, { add: 1 })
      w.remember('of-another', count, { key: 'lower(${input.customer})', add: w.input.number })
      w.remember('of-this', count, { key: w.input.customer.lower(), look: true })
    }, [count])
    expect(messages).toEqual([])
    expect(one.kept.count.key).toBe('${input.customer}')
    expect(one.steps.map(({ key, add }: { key?: string; add?: unknown }) => [key, add])).toEqual([[undefined, 1], ['lower(${input.customer})', '${input.number}'], ['lower(${input.customer})', undefined]])
  })

  test('later steps know what a step gives', () => {
    const { messages } = written((w) => {
      const now = w.remember('now', last, { look: true })
      const value: IntegerExpr = now.output.value
      const set = w.remember('set', last, { set: w.input.number, onlyIf: value })
      const before: IntegerExpr = set.output.before
      const put = w.remember('put', customers, { put: w.input.customer })
      const wasThere: BooleanExpr = put.output.wasThere
      const long = w.remember('look', seen, { look: w.input.customer })
      const gone = w.remember('gone', last, { forget: true })
      w.end('done', { when: wasThere.and(long.output.wasThere).and(put.output.value.length().above(3)).and(before.isMissing().or(gone.output.before.isMissing())) })
      // @ts-expect-error a look changes nothing, so there is no value from before
      now.output.before
      // @ts-expect-error what a long list holds, nobody can say
      seen.value
      // @ts-expect-error nothing can be added to a list
      w.remember('add', customers, { add: 1 })
    })
    expect(messages).toEqual([expect.stringContaining('There is no field "before" in the output of the step "now" (what it did with "last-letter"). Its fields are: value.')])
  })

  const wrong: [string, () => { messages: string[] }, string][] = [
    ['a name in place of what is kept', () => written((w) => w.remember('now', 'last-letter' as never, { look: true } as never)), 'this is the text "last-letter". Describe it before the workflow'],
    ['one that the workflow does not name', () => written((w) => w.remember('now', last, { look: true }), [seen]), 'does not keep it. Name it in the workflow: kept: [seen, lastLetter].'],
    ['another one with the same name', () => written((w) => w.remember('now', kept('last-letter', { holds: 'integer', keep: '1d' }), { look: true })), 'does not keep it.'],
    ['two with one name', () => written((w) => w.end('done'), [last, kept('last-letter', { holds: 'text', keep: '1d' })]), 'The workflow "one" keeps two values that are called "last-letter"'],
    ['no way', () => written((w) => w.remember('now', last, {} as never)), 'does one thing with "last-letter": { look: true }, { set: value }, { add: 1 }, { put: value } or { forget: true }. None is there.'],
    ['two ways', () => written((w) => w.remember('now', last, { set: 1, add: 1 })), 'Here are "set" and "add".'],
    ['a way that is not there', () => written((w) => w.remember('now', last, { look: true, onlyif: 1 } as never)), 'has no field "onlyif". Write "onlyIf".'],
    ['no way at all', () => written((w) => (w.remember as (...args: unknown[]) => void)('now', last)), 'says what it does with "last-letter"'],
    ['a retry: it is done once, whatever happens', () => written((w) => w.remember('now', last, { look: true, retry: { attempts: 2, wait: '1s' } } as never)), 'has no field "retry"'],
    ['a list in place of kept()', () => written((w) => w.end('done'), [{ name: 'last-letter', holds: 'integer' }]), 'kept[0] of the workflow "one" is no value that is kept.'],
    ['an object in place of the list', () => written((w) => w.end('done'), { last }), '"kept" of the workflow "one" is a list of what kept() gave: kept: [lastLetter].'],
    ['a key that the input does not have', () => written((w) => w.end('done'), [kept('count', { holds: 'integer', key: ({ input }) => input.supplier, keep: '1d' })]), 'There is no field "supplier" in the input of the workflow "one"'],
    ['a field of the test that is not there', () => {
      const one = workflow('one', { timeZone: 'UTC', case: { key: ({ input }) => input.customer }, input: INPUT, kept: [seen], deadline: '1h' }, (w) => w.end('done'))
      const built = build(agentPackage({ name: 'a', version: '1.0.0', title: 'A', description: 'A.', owner: role('lead'), contents: [one, testCase('t', { workflow: one, input: { number: 1, customer: 'C' }, expect: { kept: [{ name: seen, has: ['a'], has_not: ['b'] } as never] } })] }))
      return { messages: built.ok ? [] : built.problems.map(({ message }) => message) }
    }, 'expect.kept[0] has no field "has_not". Write "hasNot".'],
  ]
  for (const [what, run, message] of wrong) {
    test(`it says what is wrong: ${what}`, () => {
      const { messages } = run()
      expect(messages).toHaveLength(1)
      expect(messages[0]).toContain(message)
    })
  }

  test('what is said when a value is described wrongly', () => {
    const says = (describe: () => unknown) => {
      try {
        describe()
      } catch (error) {
        return (error as Error).message
      }
      return 'nothing'
    }
    const loose = kept as (...args: unknown[]) => unknown
    expect(says(() => loose(7, {}))).toBe('The first argument of kept() is the name, a text such as "last-letter". This is number.')
    expect(says(() => loose('a'))).toBe(`What is kept as "a" says what it holds and how long it is kept: kept('a', { holds: 'integer', keep: '400d' }).`)
    expect(says(() => loose('a', { holds: 'integer' }))).toContain('"keep" is missing.')
    expect(says(() => loose('a', { keep: '1d' }))).toBe('What is kept as "a" has either "holds" for a value, or "entries" for a long list that only answers whether something is in it.')
    expect(says(() => loose('a', { keep: '1d', holds: 'integer', entries: 'text' }))).toContain('has either "holds" for a value, or "entries"')
    expect(says(() => loose('a', { keep: '1d', schema: 'integer' }))).toContain('has no field "schema"')
  })
})
