/** What a template needs, what fills it, and a first template for a step or an agent, on a whole package. */
import * as cedar from '@cedar-policy/cedar-wasm/nodejs'
import { describe, expect, test } from 'bun:test'
import { good } from '../../check/__tests__/helpers.ts'
import { checkPackage } from '../../check/index.ts'
import { edit, type Command } from '../../edit/index.ts'
import { type PackageFiles, wordsOf } from '../../files/index.ts'
import type { Json, StepPath } from '../../schema/index.ts'
import { type Needed, placesAt, proposalsFor, starterAt, templateIn } from '../index.ts'

const FLOW = 'workflows/claim-delivery.yaml'
const files = good('supplier-claims')
const LETTER: StepPath = ['steps', 3, 'steps', 1]
const NOTE: StepPath = ['steps', 5]

const change = (from: PackageFiles, ...commands: Command[]): PackageFiles =>
  commands.reduce((now, command) => {
    const done = edit(now, command)
    if (!done.ok) throw new Error(done.problem.message)
    return done.files
  }, from)
const said = ({ needed }: { needed: Needed[] }): string[] => needed.map(({ name, is, inside, state }) => `${name}: ${is}${inside.length > 0 ? ` (${inside.join(', ')})` : ''}, ${state}`)

describe('the places of a template', () => {
  test('stand there once, in their order, with what the template uses of each value', () => {
    expect(said(placesAt(files, FLOW, LETTER)!)).toMatchInlineSnapshot(`
      [
        "supplier: group (name, street, city, contact), filled",
        "day: value, filled",
        "order: value, filled",
        "delivered: value, filled",
        "lines: part (part, name, note, ordered, came, missing, value), filled",
        "total: value, filled",
        "answer_by: value, filled",
        "wish: value, filled",
      ]
    `)
  })

  test('of a text in Markdown are the same', () => {
    expect(said(placesAt(files, FLOW, NOTE)!)).toMatchInlineSnapshot(`
      [
        "order: value, filled",
        "supplier: value, filled",
        "total: value, filled",
        "answer_by: value, filled",
        "lines: part (missing, part, name, note), filled",
      ]
    `)
  })

  test('of blocks are the same too, and blocks that are half written have none yet', () => {
    const [pages, PAGES] = [good('product-pages'), 'workflows/publish-product.yaml']
    const at = (blocks: Json): ReturnType<typeof placesAt> => placesAt(change(pages, { do: 'setField', file: PAGES, path: ['steps', 1, 'template'] }, { do: 'setField', file: PAGES, path: ['steps', 1, 'blocks'], value: blocks }), PAGES, ['steps', 1])
    const table = { table: 'lines', columns: [{ field: 'part', heading: 'Part' }] }
    expect(said(at([{ heading: 'About {{name}}' }, table, { picture: 'front', alt: 'From the front' }])!).map((one) => one.replace(/, \w+$/, ''))).toEqual(['name: value', 'lines: part (part)', 'front: value'])
    for (const half of [[{}], 'x', [{ heading: 'About {{name}}' }, { table: 'lines' }], []] as Json[]) expect(at(half)).toBeNull()
  })

  test('a step without a template and without a text has none, and neither has one whose template is not there', () => {
    expect(placesAt(files, FLOW, ['steps', 0])).toBeNull()
    expect(placesAt(change(files, { do: 'setField', file: FLOW, path: [...LETTER, 'template'], value: 'gone.docx' }), FLOW, LETTER)).toBeNull()
    expect([templateIn(files, 'gone.docx'), templateIn(files, 'claim')]).toEqual([null, null])
  })

  test('a value that nobody fills in any more is missing, with what the template uses of it', () => {
    const less = change(files, ...['lines', 'supplier', 'total'].map((name): Command => ({ do: 'setField', file: FLOW, path: [...LETTER, 'with', name] })))
    expect(said(placesAt(less, FLOW, LETTER)!).filter((one) => one.endsWith('missing'))).toMatchInlineSnapshot(`
      [
        "supplier: group (name, street, city, contact), missing",
        "lines: part (part, name, note, ordered, came, missing, value), missing",
        "total: value, missing",
      ]
    `)
  })

  test('a value of another shape is named with what it does not have, and whoever fills the name from outside of the list fills it', () => {
    const set = (name: string, value: Json): Command => ({ do: 'setField', file: FLOW, path: [...LETTER, 'with', name], value })
    const lacks = (some: PackageFiles) => Object.fromEntries(placesAt(some, FLOW, LETTER)!.needed.flatMap((one) => (one.lacks.length > 0 ? [[one.name, one.lacks]] : [])))
    expect(lacks(files)).toEqual({})
    // the lines of the order know nothing of what is missing
    const ordered = change(files, set('lines', '${input.lines}'))
    expect(lacks(ordered)).toEqual({ lines: ['missing', 'value'] })
    expect(said(placesAt(ordered, FLOW, LETTER)!)).toEqual(said(placesAt(files, FLOW, LETTER)!))
    expect(lacks(change(ordered, set('missing', '${steps.compare.output.total}')))).toEqual({ lines: ['value'] })
    // a group, one level down and two
    expect(lacks(change(files, set('supplier', { city: '${input.supplier.city}', name: '${input.supplier.name}' })))).toEqual({ supplier: ['street', 'contact'] })
    expect(lacks(change(files, set('supplier', '${input.order}')))).toEqual({})
  })

  test('the value of the run with this name and with these fields is proposed, and one with other fields is not', () => {
    const less = change(files, ...['order', 'supplier', 'lines', 'total', 'wish', 'answer_by'].map((name): Command => ({ do: 'setField', file: FLOW, path: [...LETTER, 'with', name] })))
    const { needed } = placesAt(less, FLOW, LETTER)!
    // "lines" of the input has no "missing", and "wish" is the name of nothing
    expect([...proposalsFor(less, FLOW, LETTER, needed)].map(([name, { text }]) => `${name}: ${text}`)).toMatchInlineSnapshot(`
      [
        "supplier: \${input.supplier}",
        "order: \${input.order}",
        "total: \${steps.compare.output.total}",
        "answer_by: \${steps.compare.output.answer_by}",
      ]
    `)
    const filled = change(less, ...[...proposalsFor(less, FLOW, LETTER, needed)].map(([name, { text }]): Command => ({ do: 'setField', file: FLOW, path: [...LETTER, 'with', name], value: text })))
    expect(said(placesAt(filled, FLOW, LETTER)!).filter((one) => one.endsWith('missing')).map((one) => one.split(':')[0]!)).toEqual(['lines', 'wish'])
  })
})

describe('a first template', () => {
  const errorsOf = (some: PackageFiles) => checkPackage(some, { cedar }).findings.filter(({ code }) => /TEMPLATE|PLACE|VALUE_NOT/.test(code)).map(({ code, file, message }) => `${code} ${file}: ${message}`)

  test.each(['docx', 'xlsx', 'pptx'] as const)('%s for a step that has its values: each of them has a place', (kind) => {
    const made = starterAt(files, FLOW, LETTER, { kind, title: 'Claim' })
    if (!made.ok) throw new Error(made.message)
    const name = `first.${kind}`
    const changed = change(files, { do: 'addThing', part: 'templates', id: name, value: wordsOf(made.bytes) }, { do: 'setField', file: FLOW, path: [...LETTER, 'template'], value: name }, { do: 'setField', file: FLOW, path: [...LETTER, 'with'], value: made.with })
    expect(errorsOf(changed)).toEqual(['TEMPLATE_UNUSED templates/claim.docx: No step and no agent uses the template "claim.docx".'])
    expect(placesAt(changed, FLOW, LETTER)!.needed.every(({ state }) => state === 'filled')).toBe(true)
  })

  test('for a step that has no values yet, with those that the workflow begins with, so it can be written at once', () => {
    const fresh = change(files, { do: 'setField', file: FLOW, path: [...LETTER, 'with'] })
    const made = starterAt(fresh, FLOW, LETTER, { kind: 'docx', title: 'Claim' })
    if (!made.ok) throw new Error(made.message)
    expect(made.with).toEqual({ order: '${input.order}', delivered: '${input.delivered}', supplier: '${input.supplier}', lines: '${input.lines}' })
    expect(errorsOf(change(fresh, { do: 'setField', file: 'templates/claim.docx', path: [], value: wordsOf(made.bytes) }, { do: 'setField', file: FLOW, path: [...LETTER, 'with'], value: made.with }))).toEqual([])
  })

  test('for an agent: what it writes freely has a place of its own', () => {
    const agent: Json = {
      title: 'Clerk', mode: 'read', tools: [], input: { type: 'object', properties: { order: { type: 'string' } }, required: ['order'] }, output: { type: 'object', properties: {} },
      write_files: { templates: [{ template: 'claim.docx', name: 'Letter' }] },
    }
    const withAgent = change(files, { do: 'addThing', part: 'agents', id: 'clerk', value: agent })
    const at: StepPath = ['write_files', 'templates', 0]
    const made = starterAt(withAgent, 'agents/clerk.yaml', at, { kind: 'docx', title: 'Answer' })
    if (!made.ok) throw new Error(made.message)
    expect(made.with).toEqual({ order: '${input.order}' })
    const changed = change(withAgent, { do: 'addThing', part: 'templates', id: 'answer.docx', value: wordsOf(made.bytes) }, { do: 'setField', file: 'agents/clerk.yaml', path: [...at, 'template'], value: 'answer.docx' }, { do: 'setField', file: 'agents/clerk.yaml', path: [...at, 'with'], value: made.with })
    expect(said(placesAt(changed, 'agents/clerk.yaml', at)!)).toEqual(['order: value, filled', 'text: value, written'])
    expect(errorsOf(changed)).toEqual([])
  })
})
