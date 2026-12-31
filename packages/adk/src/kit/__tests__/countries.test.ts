/** Decision tables with variants, in TypeScript (./packages/countries.ts), say the same as in YAML (packages/agent-spec/fixtures/v1/countries). */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { agentPackage, build, integer, oneOf, role, rule, testCase, text, workflow } from '@nexgile/adk'
import { describeChanges } from '@nexgile/agent-spec/changes'
import { checkPackage } from '@nexgile/agent-spec/check'
import { readPackage } from '@nexgile/agent-spec/files'
import countries from './packages/countries.ts'

const YAML = resolve(import.meta.dir, '../../../../agent-spec/fixtures/v1/countries')
const paths = [...new Bun.Glob('**/*').scanSync(YAML)].map((path) => path.replaceAll('\\', '/')).sort()

test('a package with variants of its tables is the same in TypeScript and in YAML', () => {
  const built = build(countries)
  if (!built.ok) throw new Error(built.problems.map(({ file, path, message }) => `${file} ${path.join('.')}: ${message}`).join('\n'))
  expect(checkPackage(built.files).findings.filter(({ code }) => code !== 'approval_changed')).toEqual([])
  expect([...built.files.keys()].sort()).toEqual(paths)
  const mine = readPackage(built.files)
  const theirs = readPackage(new Map(paths.map((path) => [path, new Uint8Array(readFileSync(join(YAML, path)))] as const)))
  if (!mine.ok || !theirs.ok) throw new Error('One of the two cannot be read.')
  expect(describeChanges(theirs.package, mine.package)).toMatchObject({ changes: [], unreadable: [] })
})

const entry = { state: 'approved', source: { kind: 'person', ref: 'The head of finance' }, owner: role('finance-head'), valid: { from: '2028-01-01', until: null } } as const
const variant = { id: 'gold', values: ['gold'], state: 'approved' } as const
const problemsOf = (table: object, more: object = {}) => {
  const days = rule('days', { input: { plan: text(), amount: integer() }, output: { days: integer(), who: oneOf('us', 'them') }, table: { rows: [{ id: 'all', when: {}, then: { days: 3, who: 'us' } }], ...table } as never, ...entry })
  const flow = workflow('flow', { timeZone: 'Europe/Vienna', case: { key: ({ input }) => input.plan, keep: '90d' }, triggers: [{ id: 'by-hand', kind: 'manual' }], input: { plan: text() }, deadline: '1d' }, (w) => {
    w.rule('days', days, { plan: w.input.plan, amount: 1 })
  })
  const built = build(agentPackage({ name: 'plans', version: '1.0.0', title: 'Plans', description: 'How fast an answer comes.', owner: entry.owner, contents: [flow, testCase('one', { rule: days, input: { plan: 'gold', amount: 1 }, expect: { output: ['${output.days} == 3'] }, ...more } as never)] }))
  return built.ok ? [] : built.problems.map(({ message }) => message)
}

test('what is no variant is said in words of the kit', () => {
  expect(problemsOf({ variants: { by: 'plan', of: [variant] } }, { variants: { in: 'all' } })).toEqual([])
  // a word in the wrong form, or one that a variant does not know
  expect(problemsOf({ variants: { by: 'plan', of: [{ ...variant, whenNone: 'refuse' }] } }).join()).toContain('"whenNone"')
  expect(problemsOf({ variants: { by: 'plan', of: [{ ...variant, cells: { all: { then: { days: 2 }, was: {} } } }] } }).join()).toContain('"was"')
  expect(problemsOf({ variants: { by: 'plan', of: variant } }).join()).toContain('"of" is the list of the variants')
  expect(problemsOf({ variants: { by: 'plan', of: [{ id: 'gold', values: ['gold'] }] } }).join()).toContain('"state"')
  expect(problemsOf({ rows: [{ id: 'all', when: {}, then: { days: 3, who: 'us' }, before: 'x' }] }).join()).toContain('"before"')
})

test('null says that a condition does not hold, and that there is no "otherwise"', () => {
  const plans = rule('days', {
    input: { plan: text(), amount: integer() },
    output: { days: integer() },
    table: {
      rows: [{ id: 'large', when: { amount: { more: 5 } }, then: { days: 5 } }],
      otherwise: { days: 3 },
      variants: { by: 'plan', of: [{ ...variant, cells: { large: { when: { amount: null }, basis: { when: { amount: { more: 5 } } } } }, otherwise: null }] },
    },
    ...entry,
  })
  const built = build(agentPackage({ name: 'plans', version: '1.0.0', title: 'Plans', description: 'How fast an answer comes.', owner: entry.owner, contents: [plans] }))
  // a package without a workflow has a problem of its own, and this file is written all the same
  const text_ = built.ok ? new TextDecoder().decode(built.files.get('ontology/rules/days.yaml')) : JSON.stringify(built.problems)
  expect(text_).toMatch(/when: \{ amount: null \}|amount: null/)
  expect(text_).toContain('otherwise: null')
})

test('a field and a value that the table does not have do not compile', () => {
  const spec = { input: { plan: text({ oneOf: ['basic', 'gold'] }), amount: integer() }, output: { days: integer() }, ...entry } as const
  const rows = [{ id: 'large', when: {}, then: { days: 5 } }] as const
  // @ts-expect-error: the rule has no input of this name
  expect(rule('days', { ...spec, table: { rows, variants: { by: 'plam', of: [variant] } } })).toBeDefined()
  // @ts-expect-error: "days" is a number
  expect(rule('days', { ...spec, table: { rows, variants: { by: 'plan', of: [{ ...variant, cells: { large: { then: { days: 'two' } } } }] } } })).toBeDefined()
  // @ts-expect-error: nobody said whether this variant is approved
  expect(rule('days', { ...spec, table: { rows, variants: { by: 'plan', of: [{ id: 'gold', values: ['gold'] }] } } })).toBeDefined()
})
