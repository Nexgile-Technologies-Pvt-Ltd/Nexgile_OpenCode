/** An organisation is offered in the code only what it has switched on (docs/agents/new-parts.md), as in the forms. */
import { describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { filesOf } from '../../../scripts/check-folder.ts'
import type { NewPartsGroup } from '../../new-parts/index.ts'
import { fixtureRoot } from '../../schema/__tests__/fixtures.ts'
import { hintsAt, type Hint } from '../index.ts'

const files = filesOf(join(fixtureRoot, 'refund'))
const everything = filesOf(join(fixtureRoot, 'everything'))
/** `text` has a "|" where the cursor stands. Undefined for `on`: nobody asks about switches. */
function hints(path: string, text: string, on?: readonly NewPartsGroup[]): Hint[] {
  const offset = text.indexOf('|')
  return hintsAt(files, path, text.slice(0, offset) + text.slice(offset + 1), offset, on && { on: new Set(on) })?.hints ?? []
}
const labels = (...args: Parameters<typeof hints>) => hints(...args).map(({ label }) => label)

describe('while a switch is off, the code does not offer what came with it', () => {
  test('a field', () => {
    const agent = 'id: a\ntitle: A\n|\n'
    expect(labels('agents/a.yaml', agent)).toEqual(expect.arrayContaining(['tools', 'sources', 'chat']))
    const off = labels('agents/a.yaml', agent, [])
    expect(off).toContain('tools')
    for (const name of ['sources', 'chat', 'calculate', 'write_files', 'temperature']) expect(off).not.toContain(name)
    expect(labels('agents/a.yaml', agent, ['saf'])).toContain('sources')
  })
  test('a kind of step, and the fields that only such a step has', () => {
    const kind = 'id: w\ntitle: W\nsteps:\n  - id: one\n    kind: |\n'
    expect(labels('workflows/w.yaml', kind)).toEqual(expect.arrayContaining(['agent', 'rank', 'script']))
    const off = labels('workflows/w.yaml', kind, [])
    expect(off).toContain('agent')
    for (const name of ['rank', 'script', 'computer', 'remember', 'keep-in-knowledge', 'write-file']) expect(off).not.toContain(name)
    const step = 'id: w\ntitle: W\nsteps:\n  - id: one\n    |\n'
    expect(labels('workflows/w.yaml', step, ['sbx'])).toContain('script')
    expect(labels('workflows/w.yaml', step, [])).not.toContain('script')
  })
  test('a kind of connection, with its fields', () => {
    const text = 'connections:\n  desk:\n    |\n'
    expect(labels('connections.yaml', text)).toEqual(expect.arrayContaining(['kind', 'app', 'base', 'sites']))
    expect(labels('connections.yaml', text, ['kbs'])).toEqual(expect.arrayContaining(['kind', 'base']))
    for (const name of ['app', 'base', 'sites', 'test_documents']) expect(labels('connections.yaml', text, [])).not.toContain(name)
    expect(labels('connections.yaml', 'connections:\n  desk:\n    kind: |\n', ['opn'])).toContain('a2a')
    expect(labels('connections.yaml', 'connections:\n  desk:\n    kind: |\n', [])).not.toContain('a2a')
  })
  test('one of several forms, and a field that is new in only one of them', () => {
    const call = 'id: r\ntitle: R\ncall:\n  |\n'
    expect(labels('ontology/reads/r.yaml', call)).toEqual(expect.arrayContaining(['method', 'table', 'question', 'skill']))
    const off = labels('ontology/reads/r.yaml', call, [])
    expect(off).toEqual(expect.arrayContaining(['method', 'table', 'where']))
    for (const name of ['question', 'skill', 'ask_facts', 'files_in', 'by', 'whole_table']) expect(off).not.toContain(name)
    const search = 'id: r\ntitle: R\ncall:\n  search: papers\n  |\n'
    expect(labels('ontology/reads/r.yaml', search, [])).not.toContain('where')
    expect(labels('ontology/reads/r.yaml', search, ['kbs'])).toContain('where')
    const start = 'id: w\ntitle: W\ntriggers:\n  - kind: |\n'
    expect([labels('workflows/w.yaml', start, []).includes('app'), labels('workflows/w.yaml', start, ['cnx']).includes('app')]).toEqual([false, true])
  })
  test('a word, a function, and who asks', () => {
    const fits = 'id: t\ntitle: T\ntable:\n  fits: |\n'
    expect(labels('ontology/rules/t.yaml', fits, [])).toEqual(['one', 'first'])
    expect(labels('ontology/rules/t.yaml', fits, ['flw']).length).toBeGreaterThan(2)
    const when = 'id: w\ntitle: W\nsteps:\n  - id: one\n    kind: choose\n    branches:\n      - id: b\n        when: |\n'
    expect(labels('workflows/w.yaml', when, ['flw'])).toEqual(expect.arrayContaining(['days_between', 'working_days_between', 'run.id']))
    const off = labels('workflows/w.yaml', when, [])
    expect(off).toEqual(expect.arrayContaining(['days_between', 'run.id']))
    for (const name of ['working_days_between', 'run.person.email', 'minutes_between']) expect(off).not.toContain(name)
    expect(labels('workflows/w.yaml', when, ['cht'])).toContain('run.person.email')
  })
})

test('a step and a connection of a new kind that a project has already get all of their fields', () => {
  const step = 'id: w\ntitle: W\nsteps:\n  - id: best\n    kind: rank\n    |\n'
  expect(labels('workflows/w.yaml', step)).toEqual(expect.arrayContaining(['items', 'by', 'at_once']))
  expect(labels('workflows/w.yaml', step, [])).toEqual(labels('workflows/w.yaml', step))
  const base = 'connections:\n  help:\n    kind: knowledge\n    |\n'
  expect(labels('connections.yaml', base, ['kbs'])).toEqual(expect.arrayContaining(['base', 'test_documents']))
})

test('with every switch on, nothing is missing', () => {
  const all = new Set<NewPartsGroup>(['cht', 'kbs', 'dat', 'cnx', 'fil', 'mdl', 'saf', 'qua', 'opn', 'flw', 'sbx', 'lib', 'mem', 'map'])
  for (const [path, bytes] of everything) {
    const text = path.endsWith('.yaml') ? new TextDecoder().decode(bytes) : ''
    // Behind each colon, as if its value was not there yet
    for (const { index } of text.matchAll(/: (?=[^\n])/g)) {
      const offset = index + 2
      expect([path, offset, hintsAt(everything, path, text, offset, { on: all })]).toEqual([path, offset, hintsAt(everything, path, text, offset)])
    }
  }
}, 60_000)
