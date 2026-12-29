/** OLD-1: a handbook in no folder gets one of its name when somebody chooses it, and nothing half done stays behind. */
import { describe, expect, test } from 'bun:test'
import { KNOWLEDGE_FOLDER_NAME_MAX_CHARS } from '@nexgile/platform-client'
import type { SpecsClient } from '../../hooks/useSpecsProject'
import { canBeHandbook, folderNameOf, giveFolder, readLooseFiles } from '../loose-files'

const params = { orgId: 'o1', projectId: 'p1' }
const file = { id: 'f1', name: 'Handbook 2009.pdf' }
const inKnowledge = { ...file, kind: 'file', status: 'ready', source: null, folderId: null, withdrawn: null, attachedTo: null, recording: null, meeting: null } as unknown as Parameters<typeof canBeHandbook>[0]

type Call = { route: string; input: { params?: unknown; query?: unknown; body?: unknown } }
/** Answers each request with what `answer` says, and keeps what was asked. */
function fake(answer: (call: Call) => unknown): { client: SpecsClient; calls: Call[] } {
  const calls: Call[] = []
  const call = (route: string, input: Call['input']) => {
    calls.push({ route, input })
    try {
      return Promise.resolve(answer({ route, input }))
    } catch (error) {
      return Promise.reject(error)
    }
  }
  return { client: { call } as unknown as SpecsClient, calls }
}
const refusal = (code: string) => Object.assign(new Error(code), { status: 409, code })

test('a file whose text can be read, that nobody put anywhere', () => {
  expect(canBeHandbook(inKnowledge)).toBe(true)
  const others = [{ kind: 'note' }, { status: 'processing' }, { status: 'failed' }, { source: { id: 's1' } }, { folderId: 'd1' }, { withdrawn: { at: 'now' } }, { attachedTo: { kind: 'spec' } }, { recording: {} }, { meeting: {} }]
  for (const other of others) expect(canBeHandbook({ ...inKnowledge, ...other } as unknown as typeof inKnowledge)).toBe(false)
})

test('only their names are kept of the list', async () => {
  const { client, calls } = fake(() => ({ items: [inKnowledge, { ...inKnowledge, id: 'f2', status: 'failed' }] }))
  expect(await readLooseFiles(client, params)).toEqual([file])
  expect(calls).toEqual([{ route: 'specs.knowledge.project.list', input: { params, query: { folderId: 'none', kind: 'file', limit: 100 } } }])
})

describe('the name of the folder', () => {
  test('is the one of the file without its ending', () => {
    expect(folderNameOf('Handbook 2009.pdf')).toBe('Handbook 2009')
    expect(folderNameOf('Handbook 2009.pdf', 2)).toBe('Handbook 2009 (2)')
    expect(folderNameOf('v1.2 rules.final.docx')).toBe('v1.2 rules.final')
    expect(folderNameOf('README')).toBe('README')
    // a name is left, whatever the file is called
    expect(folderNameOf('.pdf')).toBe('.pdf')
    expect(folderNameOf('保険規程.pdf')).toBe('保険規程')
    // what follows the last dot is not always an ending
    expect(folderNameOf('Rules from 1. January')).toBe('Rules from 1. January')
  })

  test('fits, also with a number, and is never cut through a character', () => {
    const long = `${'a'.repeat(KNOWLEDGE_FOLDER_NAME_MAX_CHARS - 1)}😀.pdf`
    expect(folderNameOf(long)).toBe('a'.repeat(KNOWLEDGE_FOLDER_NAME_MAX_CHARS - 1))
    expect(folderNameOf(long, 3)).toBe(`${'a'.repeat(KNOWLEDGE_FOLDER_NAME_MAX_CHARS - 4)} (3)`)
  })
})

describe('the folder of a chosen file', () => {
  const created = (id: string) => ({ folder: { id } })
  const named = ({ input }: Call) => (input.body as { name?: string }).name

  test('is made, and the file goes there', async () => {
    const { client, calls } = fake(({ route }) => (route.endsWith('folders.create') ? created('d1') : {}))
    expect(await giveFolder(client, params, file)).toBe('d1')
    expect(calls.map((c) => c.route)).toEqual(['specs.knowledge.project.folders.create', 'specs.knowledge.update'])
    expect(calls[1]!.input).toEqual({ params: { orgId: 'o1', fileId: 'f1' }, body: { folderId: 'd1' } })
  })

  test('has another name when there is one of that name; after nine nobody goes on trying', async () => {
    const taken = (free: number) => fake((call) => {
      if (!call.route.endsWith('folders.create')) return {}
      if (named(call) !== folderNameOf(file.name, free)) throw refusal('name_taken')
      return created(`d${free}`)
    })
    const third = taken(3)
    expect(await giveFolder(third.client, params, file)).toBe('d3')
    expect(third.calls.filter((c) => c.route.endsWith('folders.create')).map(named)).toEqual(['Handbook 2009', 'Handbook 2009 (2)', 'Handbook 2009 (3)'])
    const never = taken(99)
    await expect(giveFolder(never.client, params, file)).rejects.toThrow('name_taken')
    expect(never.calls).toHaveLength(9)
  })

  test('is taken away again when the file cannot go there, and the reason is the first one', async () => {
    const { client, calls } = fake(({ route }) => {
      if (route.endsWith('folders.create')) return created('d1')
      throw refusal(route === 'specs.knowledge.update' ? 'not_found' : 'forbidden')
    })
    await expect(giveFolder(client, params, file)).rejects.toThrow('not_found')
    expect(calls.at(-1)).toEqual({ route: 'specs.knowledge.folders.delete', input: { params: { orgId: 'o1', folderId: 'd1' } } })
  })

  test('anything else that goes wrong is said at once', async () => {
    const { client, calls } = fake(() => {
      throw refusal('forbidden')
    })
    await expect(giveFolder(client, params, file)).rejects.toThrow('forbidden')
    expect(calls).toHaveLength(1)
  })
})
