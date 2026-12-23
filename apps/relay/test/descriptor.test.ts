/**
 * SRC-10 (#913): the access list of a file is read from its bytes. The bytes in fixtures/descriptors.json were made by Samba
 * (`security.descriptor.from_sddl`), not by this repository.
 */
import { describe, expect, test } from 'bun:test'
import { sidBytes, sidOf } from '../src/directory.ts'
import { readEntries, type Entry } from '../src/files/descriptor.ts'
import { DOMAIN, listNamed } from './lists.ts'

const kinds = (entries: Entry[] | null) => entries?.map((e) => `${e.kind} ${e.sid.replace(`${DOMAIN}-`, '')}`) ?? null

describe('an access list', () => {
  test.each([
    ['one group reads', ['allow S-1-5-18', 'allow S-1-5-32-544', 'allow 1201']],
    ['a person is denied first', ['deny 1102', 'allow 1201']],
    ['everyone reads', ['allow S-1-1-0']],
    ['signed in people read', ['allow S-1-5-11']],
    ['domain users read', ['allow 513']],
    ['generic rights', ['allow 1201', 'allow 1202']],
    ['only writes', ['allow 1202']],
    ['only for what is below', ['allow 1202']],
    ['nobody', []],
    ['a list of auditing too', ['allow 1201']],
    ['share visitors are denied', ['deny S-1-5-2', 'allow 1201']],
  ])('%s', (name, expected) => {
    expect(kinds(readEntries(listNamed(name)))).toEqual(expected)
  })

  test('a file without a list has none to go by, and is not open to everybody', () => {
    expect(readEntries(listNamed('no list'))).toBeNull()
    expect(readEntries(new Uint8Array())).toBeNull()
  })

  test('an entry of an object, and one with a condition, are of a kind that closes the file', () => {
    expect(readEntries(listNamed('an entry of an object'))).toMatchObject([{ kind: 'other', type: 5 }])
    const bytes = listNamed('one group reads').slice()
    // the third entry: an allowing one becomes one with a condition (type 9)
    const at = Buffer.from(bytes).indexOf(Buffer.from(sidBytes(`${DOMAIN}-1201`))) - 8
    expect(bytes[at]).toBe(0)
    bytes[at] = 9
    expect(readEntries(bytes)).toMatchObject([{ kind: 'allow' }, { kind: 'allow' }, { kind: 'other', type: 9 }])
  })

  test('bytes that do not add up are no list, wherever they were cut or changed', () => {
    const whole = listNamed('a person is denied first')
    const all = kinds(readEntries(whole))!
    for (let n = 0; n < whole.length; n++) {
      const read = kinds(readEntries(whole.slice(0, n)))
      // the owner and the group can lie behind the list
      if (read !== null) expect(read).toEqual(all)
    }
    for (let n = 0; n < whole.length; n++) for (const value of [0, 1, 0x7f, 0xff]) {
      const changed = whole.slice()
      changed[n] = value
      expect(() => readEntries(changed)).not.toThrow()
    }
    // the count says more entries than there are
    const more = whole.slice()
    const at = new DataView(more.buffer).getUint32(16, true)
    more[at + 4] = 9
    expect(readEntries(more)).toBeNull()
  })

  test('it can begin anywhere in a buffer', () => {
    const list = listNamed('everyone reads')
    const inside = new Uint8Array(list.length + 7)
    inside.set(list, 7)
    expect(kinds(readEntries(inside.subarray(7)))).toEqual(['allow S-1-1-0'])
  })
})

describe('a SID', () => {
  test.each(['S-1-1-0', 'S-1-5-18', 'S-1-5-32-544', `${DOMAIN}-513`, 'S-1-5-21-4294967295-4294967295-4294967295-4294967295', 'S-1-281474976710655-1'])('%s to bytes and back', (sid) => {
    expect(sidOf(sidBytes(sid))).toBe(sid)
  })
  test('none in too few bytes, or of another version', () => {
    expect(sidOf(sidBytes('S-1-5-18').slice(0, 11))).toBeNull()
    expect(sidOf(new Uint8Array([2, 1, 0, 0, 0, 0, 0, 5, 18, 0, 0, 0]))).toBeNull()
    expect(sidOf(new Uint8Array())).toBeNull()
  })
})
