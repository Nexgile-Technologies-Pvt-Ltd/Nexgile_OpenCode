/** Files over HTTP in TypeScript (./packages/signed-contract.ts) say the same as in YAML (packages/agent-spec/fixtures/v1/signed-contract). */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { aboutFile, agentPackage, build, file, list, object, read, role, text } from '@nexgile/adk'
import { describeChanges } from '@nexgile/agent-spec/changes'
import { checkPackage } from '@nexgile/agent-spec/check'
import { readPackage } from '@nexgile/agent-spec/files'
import signedContract from './packages/signed-contract.ts'

const YAML = resolve(import.meta.dir, '../../../../agent-spec/fixtures/v1/signed-contract')
const paths = [...new Bun.Glob('**/*').scanSync(YAML)].map((path) => path.replaceAll('\\', '/')).sort()

test('a package that fetches, sends and files a file is the same in TypeScript and in YAML', () => {
  const built = build(signedContract)
  if (!built.ok) throw new Error(built.problems.map(({ file, path, message }) => `${file} ${path.join('.')}: ${message}`).join('\n'))
  expect(checkPackage(built.files).findings).toEqual([])
  expect([...built.files.keys()].sort()).toEqual(paths)
  const mine = readPackage(built.files)
  const theirs = readPackage(new Map(paths.map((path) => [path, new Uint8Array(readFileSync(join(YAML, path)))] as const)))
  if (!mine.ok || !theirs.ok) throw new Error('One of the two cannot be read.')
  expect(describeChanges(theirs.package, mine.package)).toMatchObject({ changes: [], unreadable: [] })
})

describe('what is known about a file', () => {
  const ENTRY = { state: 'draft', source: { kind: 'service', ref: 'desk', place: 'GET /x' }, owner: role('head'), valid: { from: '2027-01-01', until: null } } as const
  const thing = object('thing', { description: 'A thing.', key: ['id'], fields: { id: 'text' }, ...ENTRY })
  const written = (call: Parameters<typeof read>[1]['call']) => {
    const one = read('look', { object: thing, connection: 'desk', call: call as never, input: { letter: file(), all: list('file'), no: text() }, output: { id: 'text' }, ...ENTRY })
    const built = build(agentPackage({ name: 'a', version: '1.0.0', title: 'A', description: 'A.', owner: role('head'), connections: { desk: { kind: 'http', title: 'Desk', access: 'itself' } }, contents: [one] }))
    return built.ok ? built.package.reads.look!.call : built.problems[0]!.message
  }
  type Call = (values: { input: { letter: never; all: never; no: never } }) => unknown

  test('stands in a body, and its whole content as Base64', () => {
    const call: Call = ({ input }) => { const letter = aboutFile(input.letter); return { method: 'POST', path: '/x/{letter.name}', body: { name: letter.name, type: letter.type, size: letter.size, sha256: letter.sha256, content: letter.base64 } } }
    expect(written(call as never)).toEqual({ method: 'POST', path: '/x/{letter.name}', body: { name: '${input.letter.name}', type: '${input.letter.type}', size: '${input.letter.size}', sha256: '${input.letter.sha256}', content: '${input.letter.base64}' } })
  })
  test('of what is no file, or several, is refused with a sentence that shows how it is right', () => {
    for (const field of ['no', 'all'] as const) expect(written((({ input }) => ({ method: 'POST', path: '/x', body: { name: aboutFile(input[field]).name } })) as Call as never)).toContain('aboutFile() needs a field of the input that is a file: input: { letter: file() }')
  })
})
