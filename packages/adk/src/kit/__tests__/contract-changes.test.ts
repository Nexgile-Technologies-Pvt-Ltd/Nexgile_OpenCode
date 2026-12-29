/** Files in folders and beside records in TypeScript (./packages/contract-changes.ts) say the same as in YAML (packages/agent-spec/fixtures/v1/contract-changes). */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { action, agentPackage, build, file, object, read, role, text } from '@nexgile/adk'
import { describeChanges } from '@nexgile/agent-spec/changes'
import { checkPackage } from '@nexgile/agent-spec/check'
import { readPackage } from '@nexgile/agent-spec/files'
import contractChanges from './packages/contract-changes.ts'

const YAML = resolve(import.meta.dir, '../../../../agent-spec/fixtures/v1/contract-changes')
const paths = [...new Bun.Glob('**/*').scanSync(YAML)].map((path) => path.replaceAll('\\', '/')).sort()

test('a package with files in SharePoint, ServiceNow and on a server is the same in TypeScript and in YAML', () => {
  const built = build(contractChanges)
  if (!built.ok) throw new Error(built.problems.map(({ file, path, message }) => `${file} ${path.join('.')}: ${message}`).join('\n'))
  expect(checkPackage(built.files).findings).toEqual([])
  expect([...built.files.keys()].sort()).toEqual(paths)
  const mine = readPackage(built.files)
  const theirs = readPackage(new Map(paths.map((path) => [path, new Uint8Array(readFileSync(join(YAML, path)))] as const)))
  if (!mine.ok || !theirs.ok) throw new Error('One of the two cannot be read.')
  expect(describeChanges(theirs.package, mine.package)).toMatchObject({ changes: [], unreadable: [] })
})

describe('a call about files', () => {
  const ENTRY = { state: 'draft', source: { kind: 'service', ref: 'desk', place: 'x' }, owner: role('head'), valid: { from: '2027-01-01', until: null } } as const
  const thing = object('thing', { description: 'A thing.', key: ['id'], fields: { id: 'text' }, ...ENTRY })
  const callOf = (call: unknown, isAction = false): unknown => {
    const input = { letter: file(), folder: text(), ticket: text() }
    const look = read('look', { object: thing, connection: 'desk', call: (isAction ? { filesIn: '/', limit: 1 } : call) as never, input, output: { id: 'text' }, ...ENTRY })
    const change = () => action('change', { object: thing, connection: 'desk', call: call as never, input, effect: 'final', undo: null, key: ({ input }) => [input.folder], keySentAs: 'none', check: { read: look, with: ({ input }) => ({ letter: input.letter, folder: input.folder, ticket: input.ticket }), expect: 'true' }, limit: { max: 'none', reason: 'x' }, approval: { when: 'never', reason: 'x' }, ...ENTRY })
    const built = build(agentPackage({ name: 'a', version: '1.0.0', title: 'A', description: 'A.', owner: role('head'), connections: { desk: { kind: 'sftp', title: 'Desk', access: 'itself' } }, contents: [isAction ? change() : look] }))
    return built.ok ? (isAction ? built.package.actions.change!.call : built.package.reads.look!.call) : built.problems[0]!.message
  }
  type Input = { input: { letter: never; folder: never; ticket: never } }

  test('names a folder or a record, as a text or with values of the input', () => {
    expect(callOf(({ input }: Input) => ({ filesIn: { table: 'incident', record: input.ticket }, limit: 5 }))).toEqual({ files_in: { table: 'incident', record: '${input.ticket}' }, limit: 5 })
    expect(callOf({ fetch: 'a/b.pdf' })).toEqual({ fetch: 'a/b.pdf' })
    expect(callOf(({ input }: Input) => ({ fetch: input.folder, from: { table: 'incident', record: input.ticket } }))).toEqual({ fetch: '${input.folder}', from: { table: 'incident', record: '${input.ticket}' } })
    expect(callOf(({ input }: Input) => ({ put: input.letter, into: `Claims/${input.folder}` }), true)).toEqual({ put: '${input.letter}', into: 'Claims/${input.folder}' })
    expect(callOf(({ input }: Input) => ({ makeFolder: `Claims/${input.folder}` }), true)).toEqual({ make_folder: 'Claims/${input.folder}' })
    expect(callOf(({ input }: Input) => ({ removeFile: input.folder }), true)).toEqual({ remove_file: '${input.folder}' })
  })
  test('with a field that it does not have is refused by its name', () => {
    expect(callOf({ filesIn: '/', limit: 1, recursive: true })).toContain('"recursive"')
    expect(callOf(({ input }: Input) => ({ put: input.letter, into: { folder: 'x' } }), true)).toContain('"folder"')
    expect(callOf(({ input }: Input) => ({ put: input.letter, into: '/', overwrite: true }), true)).toContain('"overwrite"')
  })
})
