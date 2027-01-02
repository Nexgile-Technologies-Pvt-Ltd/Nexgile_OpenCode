/** Files that a program writes, in TypeScript (./packages/supplier-claims.ts), say the same as in YAML (packages/agent-spec/fixtures/v1/supplier-claims), and the templates are the same to the last byte. */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { agentPackage, build, list, role, template, workflow, type StepBuilder } from '@nexgile/adk'
import { describeChanges } from '@nexgile/agent-spec/changes'
import { checkPackage } from '@nexgile/agent-spec/check'
import { readPackage } from '@nexgile/agent-spec/files'
import supplierClaims from './packages/supplier-claims.ts'

const YAML = resolve(import.meta.dir, '../../../../agent-spec/fixtures/v1/supplier-claims')
const paths = [...new Bun.Glob('**/*').scanSync(YAML)].map((path) => path.replaceAll('\\', '/')).sort()
const bytes = (path: string) => new Uint8Array(readFileSync(join(YAML, path)))

test('a letter, a table and slides are the same in TypeScript and in YAML', () => {
  const built = build(supplierClaims)
  if (!built.ok) throw new Error(built.problems.map(({ file, path, message }) => `${file} ${path.join('.')}: ${message}`).join('\n'))
  expect(checkPackage(built.files).findings).toEqual([])
  expect([...built.files.keys()]).toEqual(paths)
  for (const path of ['templates/claim.docx', 'templates/differences.xlsx', 'templates/week.pptx']) expect([path, built.files.get(path)]).toEqual([path, bytes(path)])
  const mine = readPackage(built.files)
  const theirs = readPackage(new Map(paths.map((path) => [path, bytes(path)] as const)))
  if (!mine.ok || !theirs.ok) throw new Error('One of the two cannot be read.')
  expect(describeChanges(theirs.package, mine.package)).toMatchObject({ changes: [], unreadable: [] })
  // a mistake in a template leads to the line that made it, and one in a step to the line of the step
  expect(built.sourceOf('templates/claim.docx')?.file).toEndWith('supplier-claims.ts')
  expect(built.sourceOf('workflows/claims-of-the-week.yaml', ['steps', 2, 'columns'])?.line).toBeGreaterThan(built.sourceOf('workflows/claims-of-the-week.yaml', ['steps', 1])!.line)
})

const letter = template('claim.docx', bytes('templates/claim.docx'))
const INPUT = { order: 'text', lines: list({ part: 'text', pieces: 'integer' }) } as const
type Builder = StepBuilder<typeof INPUT>
/** The first step of a workflow that this writes, or the first problem. */
function written(steps: (w: Builder) => void): unknown {
  const flow = workflow('flow', { timeZone: 'UTC', case: { key: ({ input }) => input.order }, input: INPUT, deadline: '1d' }, (w) => steps(w))
  const built = build(agentPackage({ name: 'a', version: '1.0.0', title: 'A', description: 'A.', owner: role('head'), contents: [flow] }))
  return built.ok ? built.package.workflows.flow!.steps[0] : built.problems[0]!.message
}
const wrong = (what: unknown) => written((w) => w.writeFile('letter', what as { name: string; content: string }))

describe('a step that writes a file', () => {
  test('from a template, which is a part of the package because the step names it', () => {
    expect(written((w) => {
      const one = w.writeFile('letter', { name: `Claim ${w.input.order}`, template: () => letter, with: { order: w.input.order, all: w.input.lines, sum: 3 }, as: 'pdf', language: 'de-AT', retry: { attempts: 2, wait: '5s' }, title: 'The letter' })
      w.end('done', { message: `${one.output.name}, version ${one.output.version}, from ${one.output.madeFrom}`, when: one.output.version.above(1) })
    })).toEqual({
      id: 'letter', title: 'The letter', kind: 'write-file', name: 'Claim ${input.order}', template: 'claim.docx', with: { order: '${input.order}', all: '${input.lines}', sum: 3 }, as: 'pdf', language: 'de-AT', retry: { attempts: 2, wait: '5s' },
    })
  })

  test('from Markdown and from a list, with only what was said', () => {
    expect(written((w) => { w.writeFile('note', { name: 'Note', content: '# {{order}}\r\n\r\nEnd.\n', with: { order: w.input.order } }) })).toEqual({ id: 'note', title: 'Note', kind: 'write-file', name: 'Note', content: '# {{order}}\n\nEnd.\n', with: { order: '${input.order}' } })
    expect(written((w) => { w.writeFile('table', { name: w.input.order, rows: w.input.lines.where('pieces', '>', 1), columns: [{ field: 'part' }, { field: 'pieces', heading: 'Pieces' }] }) })).toEqual({
      id: 'table', title: 'Table', kind: 'write-file', name: '${input.order}', rows: 'where(${input.lines}, "pieces", ">", 1)', columns: [{ field: 'part' }, { field: 'pieces', heading: 'Pieces' }],
    })
  })

  test('what cannot be written is said with a sentence that shows how it is right', () => {
    const says = 'The workflow "flow": '
    expect(wrong('Letter')).toBe(`${says}The step "letter" says which file it writes: { name: 'Letter', template: claimLetter, with: { order: w.input.order } }.`)
    expect(wrong({ content: 'a' })).toStartWith(`${says}"name" is missing.`)
    expect(wrong({ name: 'a' })).toBe(`${says}The step "letter" writes a file in one way: { template: claimLetter }, { content: '# Claim' }, { blocks: [{ heading: 'Claim' }] }, { rows: list } or { value: list, shape: list({ part: 'text' }) }. None is there.`)
    expect(wrong({ name: 'a', content: 'a', rows: 'b' })).toEndWith('Here are "content" and "rows".')
    expect(wrong({ name: 'a', content: 'a', format: 'pdf' })).toStartWith(`${says}The step "letter" (write-file) has no field "format".`)
    expect(wrong({ name: 'a', content: 'a', timeout: '1m' })).toStartWith(`${says}The step "letter" (write-file) has no field "timeout".`)
    expect(wrong({ name: 'a', content: 5 })).toStartWith(`${says}"content" of the step "letter" is a text in Markdown`)
    expect(wrong({ name: 'a', content: 'a', with: 'b' })).toStartWith(`${says}"with" of the step "letter" holds the values by the name of their place`)
    expect(wrong({ name: 'a', rows: 'b', columns: { part: 'Part' } })).toStartWith(`${says}"columns" of the step "letter" is a list, because the columns have an order`)
    expect(wrong({ name: 'a', rows: 'b', columns: ['part'] })).toBe(`${says}A column of the step "letter" is { field: 'part', heading: 'Part number' }. This is the text "part".`)
    expect(wrong({ name: 'a', rows: 'b', columns: [{ field: 'part', title: 'Part' }] })).toStartWith(`${says}A column of the step "letter" has no field "title".`)
    expect(wrong({ name: 'a', template: 'claim.docx' })).toStartWith(`${says}"the template of the step "letter"" names an entry of the package, and this is the text "claim.docx".`)
    expect(wrong({ name: 'a', template: role('head') })).toContain('this is the text "role:head"')
    expect(wrong({ name: 'a', template: template('claim.docx', 'words' as never) })).toBe(`The template "claim.docx": A template is the file itself, as bytes: template('claim.docx', readFileSync(new URL('./templates/claim.docx', import.meta.url))). This is the text "words".`)
    // a name that no template can have is said where the format says it
    expect(wrong({ name: 'a', template: template('claim.docm' as 'claim.docx', bytes('templates/claim.docx')) })).toContain('Open this one in Word, Excel or PowerPoint, and save it as one of them.')
    expect(wrong({ name: 'a', template: template('claim.dotx' as 'claim.docx', bytes('templates/claim.docx')) })).toContain('Here the name of this file ends with ".docx". Change the ending, and leave the file as it is.')
  })
})
