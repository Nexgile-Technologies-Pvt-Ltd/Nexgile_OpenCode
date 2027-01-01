/** Files of HTML, JSON and XML are said in TypeScript (./packages/product-pages.ts) as in YAML (packages/agent-spec/fixtures/v1/product-pages), and the templates are the same to the last byte. */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { agent, agentPackage, build, list, money, role, template, text, workflow, type StepBuilder } from '@nexgile/adk'
import { describeChanges } from '@nexgile/agent-spec/changes'
import { checkPackage } from '@nexgile/agent-spec/check'
import { readPackage } from '@nexgile/agent-spec/files'
import productPages from './packages/product-pages.ts'

const YAML = resolve(import.meta.dir, '../../../../agent-spec/fixtures/v1/product-pages')
const paths = [...new Bun.Glob('**/*').scanSync(YAML)].map((path) => path.replaceAll('\\', '/')).sort()
const bytes = (path: string) => new Uint8Array(readFileSync(join(YAML, path)))

test('a page from a template, one from blocks, JSON, its lines and a feed in XML are the same in TypeScript and in YAML', () => {
  const built = build(productPages)
  if (!built.ok) throw new Error(built.problems.map(({ file, path, message }) => `${file} ${path.join('.')}: ${message}`).join('\n'))
  expect(checkPackage(built.files).findings).toEqual([])
  expect([...built.files.keys()].sort()).toEqual(paths)
  for (const path of ['templates/product.html', 'templates/feed.xml']) expect([path, built.files.get(path)]).toEqual([path, bytes(path)])
  const [mine, theirs] = [readPackage(built.files), readPackage(new Map(paths.map((path) => [path, bytes(path)] as const)))]
  if (!mine.ok || !theirs.ok) throw new Error('One of the two cannot be read.')
  expect(describeChanges(theirs.package, mine.package)).toMatchObject({ changes: [], unreadable: [] })
  // the names of the shape come in the order of the code, because the file has them in this order
  const [, , , data] = mine.package.model.workflows['publish-product']!.steps
  expect(Object.keys((data as { shape: { properties: object } }).shape.properties)).toEqual(['sku', 'name', 'price', 'text', 'sizes'])
})

const INPUT = { order: 'text', lines: list({ part: 'text', pieces: 'integer' }) } as const
/** The first step of a workflow that this writes, or the first problem. */
function written(steps: (w: StepBuilder<typeof INPUT>) => void): unknown {
  const flow = workflow('flow', { timeZone: 'UTC', case: { key: ({ input }) => input.order }, input: INPUT, deadline: '1d' }, (w) => steps(w))
  const built = build(agentPackage({ name: 'a', version: '1.0.0', title: 'A', description: 'A.', owner: role('head'), contents: [flow] }))
  return built.ok ? built.package.workflows.flow!.steps[0] : built.problems[0]!.message
}
const wrong = (what: object) => written((w) => w.writeFile('file', { name: 'File', ...what } as { name: string; content: string }))

describe('a step that writes a file for a browser or a program', () => {
  test('blocks, with only what was said', () => {
    expect(written((w) => { w.writeFile('page', { name: 'Page', blocks: [{ heading: 'Order {{order}}' }, { figures: [{ label: 'Lines', value: '{{count}}' }] }, { table: 'lines', columns: [{ field: 'part' }] }], with: { order: w.input.order, count: 2, lines: w.input.lines }, html: { picturesFrom: ['img.shop.test'] } }) })).toEqual({
      id: 'page', title: 'Page', kind: 'write-file', name: 'Page', blocks: [{ heading: 'Order {{order}}' }, { figures: [{ label: 'Lines', value: '{{count}}' }] }, { table: 'lines', columns: [{ field: 'part' }] }],
      with: { order: '${input.order}', count: 2, lines: '${input.lines}' }, html: { pictures_from: ['img.shop.test'] },
    })
  })

  test('a value in the shape of another program', () => {
    expect(written((w) => { w.writeFile('data', { name: 'Data', value: { id: w.input.order, lines: w.input.lines }, shape: { id: 'text', lines: list({ part: 'text' }) }, layout: 'compact', amounts: 'number' }) })).toEqual({
      id: 'data', title: 'Data', kind: 'write-file', name: 'Data', value: { id: '${input.order}', lines: '${input.lines}' }, layout: 'compact', amounts: 'number',
      shape: { type: 'object', properties: { id: { type: 'string' }, lines: { type: 'array', items: { type: 'object', properties: { part: { type: 'string' } }, required: ['part'] } } }, required: ['id', 'lines'] },
    })
  })

  test('a page and a file of XML can stand in the code, and a file of Word cannot', () => {
    const feed = template('feed.xml', '<Order id="{{order}}"/>')
    expect(written((w) => { w.writeFile('feed', { name: 'Feed', template: feed, with: { order: w.input.order } }) })).toMatchObject({ kind: 'write-file', template: 'feed.xml' })
    // @ts-expect-error -- a file of Word is no text
    const letter = template('letter.docx', '{{order}}')
    expect(written((w) => { w.writeFile('letter', { name: 'Letter', template: letter }) })).toContain('A template is the file itself, as bytes')
    // @ts-expect-error -- a feed in XML has no rules for a page
    expect(written((w) => { w.writeFile('feed', { name: 'Feed', template: feed, with: { order: w.input.order }, html: { scripts: true } }) })).toContain('"html" belongs to a file of the kind "html"')
  })

  test('what cannot be written is said with a sentence that shows how it is right', () => {
    const says = 'The workflow "flow": '
    expect(wrong({ value: 'a' })).toStartWith(`${says}The step "file" writes a value for another program, so "shape" says what that one expects: `)
    expect(wrong({ value: 'a', blocks: [] })).toEndWith('Here are "blocks" and "value".')
    expect(wrong({ blocks: { heading: 'A' } })).toStartWith(`${says}"blocks" of the step "file" is a list: [`)
    expect(wrong({ blocks: [{ heading: 'A' }, { heading: 'A', text: 'B' }] })).toStartWith(`${says}The block 2 of the step "file" is one of these: { heading: '…' }`)
    expect(wrong({ blocks: [{ heading: 'A', columns: [] }] })).toStartWith(`${says}The block 1 of the step "file" has no field "columns".`)
    expect(wrong({ blocks: [{ table: 'lines', columns: 'part' }] })).toStartWith(`${says}"columns" of the block 1 of the step "file" is a list`)
    expect(wrong({ blocks: [{ figures: { label: 'A' } }] })).toStartWith(`${says}The block 1 of the step "file" has a list of figures: `)
    expect(wrong({ blocks: [{ figures: ['A'] }] })).toStartWith(`${says}A figure of the block 1 of the step "file" is { label: `)
    expect(wrong({ content: 'a', as: 'html', html: 'yes' })).toStartWith(`${says}"html" of the step "file" says what a page may have beside its words: `)
    expect(wrong({ content: 'a', as: 'html', html: { picturesFrom: 'img.shop.test' } })).toStartWith(`${says}"picturesFrom" of "html" of the step "file" is a list of servers: `)
  })
})

describe('an agent that writes JSON', () => {
  const files = (writeFiles: unknown): unknown => {
    const one = agent('one', { role: 'You help.', instructions: 'Help.', model: 'main', mode: 'read', tools: [], input: { month: text() }, output: { done: 'boolean' }, budget: { money: money('0.10', 'EUR') }, maxModelCalls: 2, writeFiles: writeFiles as { kinds: ['md'] } })
    const built = build(agentPackage({ name: 'a', version: '1.0.0', title: 'A', description: 'A.', owner: role('head'), models: { main: { description: 'Helps.' } }, contents: [one] }))
    return built.ok ? built.package.agents.one!.write_files : built.problems[0]!.message
  }
  test('gets each file with its shape, from a list or from a function that knows the input', () => {
    const data = [{ id: 'sums', name: 'Sums', shape: { total: 'decimal' } }]
    const shape = { type: 'object', properties: { total: { type: 'string', format: 'decimal' } }, required: ['total'] }
    expect(files({ data })).toEqual({ data: [{ id: 'sums', name: 'Sums', shape }] })
    expect(files({ data: ({ input }: { input: { month: string } }) => [{ ...data[0], name: `Sums ${input.month}`, as: 'json', layout: 'compact' }] })).toEqual({ data: [{ id: 'sums', name: 'Sums ${input.month}', shape, as: 'json', layout: 'compact' }] })
  })
  test('what is missing is said', () => {
    expect(files({ data: { id: 'sums' } })).toContain('"writeFiles.data" is a list, or a function that gives one: ')
    expect(files({ data: ['sums'] })).toContain('"writeFiles.data[0]" is a file with its shape: ')
    expect(files({ data: [{ id: 'sums', name: 'Sums' }] })).toContain('"shape" is missing.')
    expect(files({ data: [{ id: 'sums', name: 'Sums', shape: { total: 'decimal' }, with: 'a' }] })).toContain('"writeFiles.data[0].with" holds the values by the name of their field: ')
  })
})
