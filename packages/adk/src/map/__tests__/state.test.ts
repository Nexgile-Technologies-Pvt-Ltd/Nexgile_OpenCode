import { beforeAll, describe, expect, test } from 'bun:test'
import { contentText, EMPTY_MAP, entryDigest, mergeDrafts, type BusinessMap, type EntryContent, type MapEntry } from '@nexgile/agent-ontology/entry'
import { draftFromOpenApi } from '@nexgile/agent-ontology/from-openapi'
import { createLedgerly } from '../../../../../infra/dev/fake-business/ledgerly.ts'
import { digestOf, draftBytes, EMPTY_DISK, joinFiles, mapFileText, pathOf, readMapFile, sameFile, withoutComments, type MapOnDisk } from '../state.ts'

const AT = '2026-12-25T00:00:00.000Z'
const LATER = '2026-12-26T00:00:00.000Z'
const BY = { kind: 'program', name: 'nexgile-agents map draft' } as const
const bytes = (text: string) => new TextEncoder().encode(text)
const text = (made: Uint8Array | undefined) => new TextDecoder().decode(made)
const keyOf = ({ kind, content }: MapEntry) => `${kind}/${content.id}`

let files: Map<string, Uint8Array>
let disk: MapOnDisk
beforeAll(async () => {
  const drafts = await draftFromOpenApi({ text: JSON.stringify(createLedgerly().openApi('http://ledgerly.test')), ref: 'ledgerly', connection: 'ledgerly', readAt: AT })
  if (!drafts.ok) throw new Error(drafts.message)
  const { map } = await mergeDrafts(EMPTY_MAP, drafts.finds, BY, AT)
  files = new Map(map.entries.map((entry) => [pathOf(entry.kind, entry.content.id), draftBytes(entry)]))
  const written: Record<string, string> = {}
  for (const entry of map.entries) written[keyOf(entry)] = await digestOf(files.get(pathOf(entry.kind, entry.content.id))!)
  disk = { map, written, said: { ledgerly: { owner: 'role:finance-head' } }, approvals: {} }
})

const join = async (changed: Record<string, string | null>, known = disk): Promise<MapOnDisk> => {
  const now = new Map(files)
  for (const [path, content] of Object.entries(changed)) {
    if (content === null) now.delete(path)
    else now.set(path, bytes(content))
  }
  const joined = await joinFiles(now, known, LATER)
  if (!joined.ok) throw new Error(JSON.stringify(joined.problems))
  return joined.disk
}
const byKey = (list: MapEntry[]) => new Map(list.map((entry) => [keyOf(entry), entry]))
const entryIn = (map: BusinessMap, key: string): MapEntry => byKey(map.entries).get(key)!
const REFUND = 'ontology/objects/refund.yaml'

describe('what stands beside the files', () => {
  test('is the same after it was written and read, in one order whatever came first', () => {
    const { map, written, said } = disk
    const read = readMapFile(mapFileText(disk))!
    expect([byKey(read.map.entries), read.map.removed, read.written, read.said]).toEqual([byKey(map.entries), map.removed, written, said])
    expect(mapFileText({ ...disk, map: { ...map, entries: [...map.entries].reverse() }, written: Object.fromEntries(Object.entries(written).reverse()) })).toBe(mapFileText(disk))
  })

  test('nothing there yet is an empty map, and anything else is not guessed at', () => {
    expect(readMapFile(undefined)).toEqual(EMPTY_DISK)
    const sound = JSON.parse(mapFileText(disk)) as object
    const changed = (more: object) => JSON.stringify({ ...sound, ...more })
    const wrong = ['', '{}', 'null', '[]', '<<<<<<< HEAD\n{}', changed({ format: 'nexgile.agents-map/v2' }), changed({ entries: {} }), changed({ entries: [null] }), changed({ entries: [{ kind: 'toString', content: { id: 'x' } }] }), changed({ removed: [{ kind: 'object' }] }), changed({ written: [] })]
    expect(wrong.map(readMapFile)).toEqual(wrong.map(() => null))
  })
})

test('a signature stays with the approval that it is under, and goes with it', async () => {
  const signed: MapOnDisk = { ...disk, approvals: { 'object/refund': { as: 'role:finance-head', key_id: 'k', signature: 's' }, 'object/gone': { key_id: 'k', signature: 's' } } }
  expect(readMapFile(mapFileText(signed))!.approvals).toEqual(signed.approvals)
  // a file from before there were signatures has none, and does not change for that
  expect(mapFileText(disk)).not.toContain('approvals')
  expect(readMapFile(mapFileText(disk))!.approvals).toEqual({})
  const draft = entryIn(disk.map, 'object/refund')
  const approved = { by: 'person:mia@acme.test', at: AT, digest: await entryDigest(draft), tested: false }
  const file = (title: string, state = 'approved') => withoutComments(text(files.get(REFUND))).replace(/^title: .*$/m, `title: ${title}`).replace(/^state: .*$/m, `state: ${state}\napproved: ${JSON.stringify(approved)}`)
  expect((await join({ [REFUND]: file(draft.content.title) }, signed)).approvals).toEqual({ 'object/refund': signed.approvals['object/refund']! })
  // outdated can be confirmed again, so it stays
  expect(Object.keys((await join({ [REFUND]: file(draft.content.title, 'outdated') }, signed)).approvals)).toEqual(['object/refund'])
  expect((await join({ [REFUND]: file('Money back') }, signed)).approvals).toEqual({})
  expect((await join({}, signed)).approvals).toEqual({})
})

describe('a drafted file', () => {
  test('says what the map says, and joining it again changes nothing', async () => {
    expect(byKey((await join({})).map.entries)).toEqual(byKey(disk.map.entries))
    // the same without the memory: only from the files
    const alone = await join({}, EMPTY_DISK)
    for (const entry of disk.map.entries) expect(contentText(entryIn(alone.map, keyOf(entry)).content)).toBe(contentText(entry.content))
  })

  test('has every open point on top as a comment, and the comments can be taken off again', () => {
    for (const entry of disk.map.entries) {
      const drafted = text(draftBytes(entry))
      const head = drafted.slice(0, drafted.indexOf('\nid: '))
      expect(head.split('\n').filter((line) => line.startsWith('# Open, ')).length).toBe(entry.open?.length ?? 0)
      for (const line of head.split('\n')) expect(line).toStartWith('#')
      for (const { text: says } of entry.open ?? []) expect(head.replaceAll('\n#  ', '')).toContain(says.replaceAll(/\s+/g, ' '))
      expect(withoutComments(drafted)).toStartWith('id: ')
    }
  })

  test('only its own comments are taken off', () => {
    const own = text(files.get(REFUND))
    const head = own.slice(0, own.indexOf('id: '))
    expect(withoutComments(`${head}# Mia: see the contract\nid: refund\n`)).toBe('# Mia: see the contract\nid: refund\n')
    for (const other of ['# Ours\nid: refund\n', 'id: refund\n# Open, high risk: x\n', '']) expect(withoutComments(other)).toBe(other)
  })
})

describe('what a person did to the files', () => {
  test('nothing: Git on Windows gave them other ends of lines', async () => {
    const windows = text(files.get(REFUND)).replaceAll('\n', '\r\n')
    expect((await join({ [REFUND]: windows })).map.entries.every(({ writtenBy }) => writtenBy.kind === 'program')).toBe(true)
    expect(sameFile(bytes(windows), files.get(REFUND)!)).toBe(true)
    expect(sameFile(bytes('a\rb'), bytes('ab'))).toBe(false)
  })

  test('a comment, and nothing else: it is a file of this person now, and what is open stays open', async () => {
    const { map, written } = await join({ [REFUND]: `# Mia looks at this\n${text(files.get(REFUND))}` })
    expect(entryIn(map, 'object/refund')).toEqual({ ...entryIn(disk.map, 'object/refund'), writtenBy: { kind: 'person', id: 'person:by-hand', roles: [] } })
    expect('object/refund' in written).toBe(false)
  })

  test('another content: joining it twice is the same as once, and where it came from is still known', async () => {
    const changed = { [REFUND]: text(files.get(REFUND)).replace('title: Refund', 'title: Money back') }
    const once = await join(changed)
    const entry = entryIn(once.map, 'object/refund')
    expect([entry.state, entry.writtenBy.kind, entry.writtenAt, entry.content.title]).toEqual(['draft', 'person', LATER, 'Money back'])
    const { origin, lastFound } = entryIn(disk.map, 'object/refund')
    expect([entry.origin, entry.lastFound]).toEqual([origin!, lastFound!])
    expect(await join(changed, once)).toEqual(once)
  })

  test('the file is gone: the id stays taken. It is back: the id is free for it', async () => {
    const gone = await join({ [REFUND]: null })
    expect([gone.map.entries.length, gone.map.removed.map(({ kind, id }) => `${kind}/${id}`)]).toEqual([disk.map.entries.length - 1, ['object/refund']])
    const back = await join({}, gone)
    expect([back.map.entries.length, back.map.removed]).toEqual([disk.map.entries.length, []])
  })

  test('a file of their own, also a rule, which no machine drafts here', async () => {
    const { state, writtenBy, content } = entryIn((await join({ 'ontology/rules/small-refunds.yaml': 'id: small-refunds\ntitle: Small refunds\n' })).map, 'rule/small-refunds')
    expect([state, writtenBy.kind, content.title]).toEqual(['draft', 'person', 'Small refunds'])
  })

  test('an approval holds only for the content that was approved', async () => {
    const approved = { by: 'person:mia@acme.test', at: AT, digest: await entryDigest(entryIn(disk.map, 'object/refund')) }
    const withApproval = text(files.get(REFUND)).replace('state: draft', `state: approved\napproved: ${JSON.stringify(approved)}`)
    const joined = async (content: string) => {
      const entry = entryIn((await join({ [REFUND]: content })).map, 'object/refund')
      return [entry.state, entry.approved]
    }
    expect(await joined(withApproval)).toEqual(['approved', approved as never])
    expect(await joined(withApproval.replace('title: Refund', 'title: Money back'))).toEqual(['draft', undefined])
    // no word about who: nobody approved it
    expect(await joined(text(files.get(REFUND)).replace('state: draft', 'state: approved'))).toEqual(['draft', undefined])
    expect(await joined(withApproval.replace('state: approved', 'state: outdated'))).toEqual(['outdated', approved as never])
  })

  test('a file that is no entry is a finding with its place, and nothing is joined', async () => {
    for (const [content, field, says] of [
      ['id: money\ntitle: Refund\n', 'id', 'The id has to be "refund", as the name of the file.'],
      ['id: refund\n', 'title', 'Every entry has a title.'],
      ['id: refund\ntitle: [Refund]\n', 'title', 'Every entry has a title.'],
      ['- id: refund\n', undefined, 'This file holds no entry with "id" and "title".'],
      ['id: refund\ntitle: Refund\nsource: Mia told me\n', 'source', 'A source is a group with "kind" and "ref", or a list of them.'],
      ['id: refund\nid: refund\n', undefined, 'twice'],
    ] as const) {
      const joined = await joinFiles(new Map([...files, [REFUND, bytes(content)]]), disk, LATER)
      if (joined.ok) throw new Error(`"${content}" was taken`)
      expect(joined.problems.map(({ file, path }) => [file, path.join('.')])).toEqual([[REFUND, field ?? '']])
      expect(joined.problems[0]!.message).toContain(says)
    }
  })
})

test('a text with signs that YAML and comments could take for something else comes back whole', async () => {
  const content = { id: 'odd', title: '# Not a comment: "yes" \u2028 ü 🧾', description: 'Line one\nid: other\n# Open, high risk: no', source: { kind: 'database', ref: 'orders', place: 'public.odd' } } as unknown as EntryContent
  const open = [{ code: 'no_key', risk: 'high', text: 'Line one\nid: other\r\nstate: approved' }] as unknown as MapEntry['open'] & object
  const joined = await joinFiles(new Map([[pathOf('object', 'odd'), draftBytes({ kind: 'object', content, state: 'draft', writtenBy: BY, writtenAt: AT, open })]]), EMPTY_DISK, LATER)
  if (!joined.ok) throw new Error(JSON.stringify(joined.problems))
  const [entry] = joined.disk.map.entries
  expect([contentText(entry!.content), entry!.state]).toEqual([contentText(content), 'draft'])
})
