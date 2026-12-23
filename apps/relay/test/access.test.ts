/**
 * SRC-10 (#913): who may read a file by its access list, as Windows decides it: the first entry about the person decides. The rows
 * `windows_everyone`, `machine_group` and `denied` of reader-rules.ts are tried here.
 */
import { beforeEach, describe, expect, test } from 'bun:test'
import { GROUP_LEVELS_MAX } from '../../platform-api/src/knowledge/connectors/reader-rules.ts'
import { COMPANY, UnknownKind, type SourceGroup, type SourcePrincipal } from '../../platform-api/src/knowledge/connectors/readers.ts'
import { membersBut, namedBy, readersBy, shareReader } from '../src/files/access.ts'
import { readEntries, type Entry } from '../src/files/descriptor.ts'
import { FileIndex } from '../src/files/index-store.ts'
import { DOMAIN, groupNumbered, listNamed, madeUpDirectory, personNumbered, sidNumbered, type MadeUpDirectory } from './lists.ts'

const [ada, ben, cem, dora] = [personNumbered(1101, 'ada'), personNumbered(1102, 'ben'), personNumbered(1103, 'cem'), personNumbered(1104, 'dora')]
const [engineers, contractors, night] = [groupNumbered(1201, 'Engineers'), groupNumbered(1202, 'Contractors'), groupNumbered(1203, 'Night shift')]
let directory: MadeUpDirectory
let index: FileIndex
beforeEach(() => {
  // the night shift is in the engineers, and the engineers are in the night shift
  directory = madeUpDirectory([ada, ben, cem, dora], new Map<SourceGroup, SourcePrincipal[]>([[engineers, [ada, ben, night]], [contractors, [dora]], [night, [cem, engineers]]]))
  index = new FileIndex(':memory:')
})

const allow = (sid: string): Entry => ({ kind: 'allow', sid, type: 0 })
const deny = (sid: string): Entry => ({ kind: 'deny', sid, type: 1 })
const readers = (entries: Entry[], wide = true) => readersBy(entries, directory, index.lists, wide)
/** Everybody who comes in, as platform-api works it out: groups are asked for in turn. */
async function people(entries: Entry[], wide = true): Promise<string[]> {
  const found = new Set<string>()
  const seen = new Set<string>()
  const into = async (p: SourcePrincipal): Promise<void> => {
    if (p.kind === 'person') return void found.add(p.address!.split('@')[0]!)
    if (p.kind !== 'group' || seen.has(p.externalId)) return
    seen.add(p.externalId)
    const but = index.lists.find(p.externalId)
    for (const m of (but ? await membersBut(but, directory, 0) : await directory.members(p)).members) await into(m)
  }
  for (const p of await readers(entries, wide)) await into(p)
  return [...found].sort()
}

describe('who comes in', () => {
  test('a person and a group, each once', async () => {
    expect(await readers([allow(sidNumbered(1104)), allow(sidNumbered(1201)), allow(sidNumbered(1201))])).toEqual([dora, engineers])
    expect(await people([allow(sidNumbered(1104)), allow(sidNumbered(1201))])).toEqual(['ada', 'ben', 'cem', 'dora'])
  })

  test('nobody, when nobody is let in', async () => {
    expect(await readers([])).toEqual([])
    expect(await readers(readEntries(listNamed('nobody'))!)).toEqual([])
  })

  test.each(['everyone reads', 'signed in people read', 'domain users read'])('%s: everybody of the company', async (name) => {
    expect(await readers(readEntries(listNamed(name))!)).toEqual([COMPANY])
    // the connection can leave groups that hold everybody out
    expect(await readers(readEntries(listNamed(name))!, false)).toEqual([])
  })

  test('the administrators of the server and its system are nobody', async () => {
    expect(await readers(readEntries(listNamed('one group reads'))!)).toEqual([engineers])
    for (const sid of ['S-1-5-32-545', 'S-1-5-18', 'S-1-3-0', 'S-1-5-2', 'S-1-5-80-1-2-3-4-5']) expect(await readers([allow(sid)])).toEqual([])
  })

  test('an account that was deleted, or one of another domain, is nobody', async () => {
    expect(await readers([allow(sidNumbered(9999)), allow('S-1-5-21-1-2-3-1101'), allow(sidNumbered(1101))])).toEqual([ada])
  })

  test('an account of Entra ID closes the file, because the directory does not know it', async () => {
    expect(() => namedBy('S-1-12-1-1-2-3-4')).toThrow(UnknownKind)
    expect(readers([allow(sidNumbered(1101)), allow('S-1-12-1-1-2-3-4')])).rejects.toBeInstanceOf(UnknownKind)
  })

  test('an entry with a condition closes the file, also after others', async () => {
    expect(readers([allow(sidNumbered(1101)), { kind: 'other', sid: '', type: 9 }])).rejects.toHaveProperty('word', 'access entry 9')
  })

  test('a directory that does not answer is no empty list', async () => {
    directory.away = true
    expect(readers([allow(sidNumbered(1101))])).rejects.toMatchObject({ code: 'unavailable' })
  })
})

describe('who is denied', () => {
  test('a person of a group: the others of it come in', async () => {
    const entries = readEntries(listNamed('a person is denied first'))!
    expect(await people(entries)).toEqual(['ada', 'cem'])
    // the group has another id than the engineers, and the same one for the same denial
    const [found] = await readers(entries)
    expect(found).toMatchObject({ kind: 'group', name: 'Engineers', externalId: expect.stringMatching(/^but:[0-9a-f]{40}$/) })
    expect(await readers(entries)).toEqual([found!])
  })

  test('the order decides: a denial after the entry that lets in changes nothing', async () => {
    expect(await people([allow(sidNumbered(1201)), deny(sidNumbered(1102))])).toEqual(['ada', 'ben', 'cem'])
    // and one between two is for the second
    expect(await people([allow(sidNumbered(1104)), deny(sidNumbered(1202)), allow(sidNumbered(513))])).toEqual(['ada', 'ben', 'cem', 'dora'])
    expect(await people([deny(sidNumbered(1202)), allow(sidNumbered(513))])).toEqual(['ada', 'ben', 'cem'])
  })

  test('a group in a group is denied with it', async () => {
    expect(await people([deny(sidNumbered(1203)), allow(sidNumbered(513))])).toEqual(['dora'])
    expect(await readers([deny(sidNumbered(1201)), allow(sidNumbered(1103))])).toEqual([])
    expect(await readers([deny(sidNumbered(1202)), allow(sidNumbered(1103))])).toEqual([cem])
  })

  test('everybody, or everybody who comes over the network: nobody comes after that', async () => {
    for (const sid of ['S-1-1-0', 'S-1-5-11', 'S-1-5-2', sidNumbered(513)]) expect(await readers([allow(sidNumbered(1104)), deny(sid), allow(sidNumbered(1101))])).toEqual([dora])
    expect(await readers(readEntries(listNamed('share visitors are denied'))!)).toEqual([])
  })

  test('a group of the server closes the file: who is in it is not known here', async () => {
    expect(readers([deny('S-1-5-32-546'), allow(sidNumbered(1101))])).rejects.toBeInstanceOf(UnknownKind)
  })

  test('somebody whom the directory does not know may be a group: nobody comes in after it', async () => {
    expect(await people([deny(sidNumbered(9999)), allow(sidNumbered(1201))])).toEqual([])
    expect(await readers([deny(sidNumbered(9999)), allow(sidNumbered(1101))])).toEqual([])
  })

  test('groups nested deeper than is read: nobody comes in', async () => {
    const chain = Array.from({ length: GROUP_LEVELS_MAX + 2 }, (_, i) => groupNumbered(2000 + i, `Level ${i}`))
    directory = madeUpDirectory([ada, ben], new Map<SourceGroup, SourcePrincipal[]>([...chain.map((g, i): [SourceGroup, SourcePrincipal[]] => [g, i + 1 < chain.length ? [chain[i + 1]!] : [ben]]), [engineers, [ada, ben]]]))
    expect(await people([deny(sidNumbered(2000)), allow(sidNumbered(1201))])).toEqual([])
    expect(await people([deny(sidNumbered(2003)), allow(sidNumbered(1201))])).toEqual(['ada'])
  })

  test('its people are worked out when they are asked for, so a new denied person is out', async () => {
    const entries = [deny(sidNumbered(1202)), allow(sidNumbered(1201))]
    const [group] = await readers(entries)
    const but = index.lists.find((group as SourceGroup).externalId)!
    expect(but).toEqual({ of: sidNumbered(1201), but: [sidNumbered(1202)] })
    expect((await membersBut(but, directory, 0)).members).toHaveLength(3)
    directory = madeUpDirectory([ada, ben, cem, dora], new Map<SourceGroup, SourcePrincipal[]>([[engineers, [ada, ben]], [contractors, [dora, ada]]]))
    expect((await membersBut(but, directory, 0)).members).toEqual([ben])
    expect(index.lists.find('but:unknown')).toBeNull()
  })
})

test('who the share lets in: the domain users are everybody', () => {
  expect(shareReader({ kind: 'group', externalId: `sid:${DOMAIN}-513`, name: 'Domain Users' })).toEqual([COMPANY])
  expect(shareReader(engineers)).toEqual([engineers])
  expect(shareReader(ada)).toEqual([ada])
  expect(shareReader(null)).toEqual([])
})
