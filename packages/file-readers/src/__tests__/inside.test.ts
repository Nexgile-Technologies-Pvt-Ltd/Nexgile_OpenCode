/** The files in an archive and on an email (FIL-3): their ways, how each one is opened again, and how deep somebody looks. */
import { describe, expect, test } from 'bun:test'
import { ARCHIVE_LIMITS, ArchiveRefused } from '../archive.ts'
import { type ContainerType, Inside, ZIP } from '../inside.ts'
import { type MadeFile, zipFile } from '../testing/archive-file.ts'
import { emlFile, msgFile } from '../testing/message-file.ts'

const [EML, MSG] = ['message/rfc822', 'application/vnd.ms-outlook'] as const
/** By the name alone: what a file is by its bytes is for whoever uses this. */
const kindOf = async (_: Uint8Array, name: string) => ({ zip: ZIP, eml: EML, msg: MSG })[/\.(\w+)$/.exec(name)?.[1] ?? ''] ?? 'text/plain'
const inside = (bytes: Uint8Array, type: ContainerType = ZIP) => new Inside(bytes, type, kindOf)
const text = (bytes: Uint8Array): string => new TextDecoder().decode(bytes)
const refusal = (list: Promise<unknown>) => list.then(() => null, (error: unknown) => (error instanceof ArchiveRefused ? error.code : 'damaged'))
const zip = (...files: MadeFile[]) => zipFile(files)
const mail = (name: string, attachments: Array<{ name: string; bytes: Uint8Array | string }>) => emlFile({ from: ['Ann', 'ann@nordwerk.test'], subject: name, text: 'Hello', attachments })

describe('the files inside', () => {
  test('in folders, in an archive in it, on an email, and on an email on that one', async () => {
    const inner = mail('inner', [{ name: 'photo.txt', bytes: 'a photo' }])
    const file = zip(
      { name: 'letter.txt', bytes: 'Dear all' },
      { name: 'papers/old.zip', bytes: zip({ name: '2025/offer.txt', bytes: 'An offer' }, { name: 'locked.txt', bytes: 'x', hasPassword: true }) },
      { name: 'mail.eml', bytes: mail('outer', [{ name: 'note.txt', bytes: 'A note' }, { name: 'inner.eml', bytes: inner }, { name: 'more.zip', bytes: zip({ name: 'deep.txt', bytes: 'Deep' }) }]) },
    )
    const opener = inside(file)
    const files = await opener.list()
    expect(files.map(({ name, at, type, why }) => [name, at.join('.'), type, why])).toEqual([
      ['letter.txt', '0', 'text/plain', null],
      ['papers/old.zip/2025/offer.txt', '1.0', 'text/plain', null],
      ['papers/old.zip/locked.txt', '1.1', '', 'password'],
      ['mail.eml', '2', EML, null],
      ['mail.eml/note.txt', '2.0', 'text/plain', null],
      ['mail.eml/inner.eml', '2.1', EML, null],
      ['mail.eml/inner.eml/photo.txt', '2.1.0', 'text/plain', null],
      ['mail.eml/more.zip/deep.txt', '2.2.0', 'text/plain', null],
    ])
    const texts: Array<[string, string]> = []
    for (const { at, type, why } of [...files].reverse()) if (why === null && type === 'text/plain') texts.push([at.join('.'), text((await opener.open(at)).bytes)])
    expect(texts).toEqual([['2.2.0', 'Deep'], ['2.1.0', 'a photo'], ['2.0', 'A note'], ['1.0', 'An offer'], ['0', 'Dear all']])
    expect(await opener.open([])).toEqual({ bytes: file, type: ZIP })
    await expect(opener.open([0, 0])).rejects.toThrow('no file lies in this one')
  })

  test('of an email of Outlook, and of one without files', async () => {
    const files = [{ name: 'order.csv', bytes: 'a;b' }, { name: 'order.csv', bytes: 'c;d' }]
    const opener = inside(msgFile({ subject: 'Order', from: ['Ann', 'ann@nordwerk.test'], text: 'See the files', attachments: files }), MSG)
    expect((await opener.list()).map(({ name }) => name)).toEqual(['order.csv', 'order (2).csv'])
    expect(text((await opener.open([1])).bytes)).toBe('c;d')
    expect(await inside(mail('alone', []), EML).list()).toEqual([])
  })

  test('whoever looks gets each file that can be opened, once', async () => {
    const seen: Array<[string, string]> = []
    await inside(zip({ name: 'a.txt', bytes: 'one' }, { name: 'b.txt', bytes: 'two', says: { crc: 1 } }, { name: 'c.zip', bytes: zip({ name: 'd.txt', bytes: 'three' }) })).list(async ({ name }, bytes) => void seen.push([name, text(bytes)]))
    expect(seen).toEqual([['a.txt', 'one'], ['c.zip/d.txt', 'three']])
  })

  test('a broken file in the middle, and an archive in it that is none', async () => {
    const files = await inside(zip({ name: 'a.txt', bytes: 'one' }, { name: 'b.txt', bytes: 'two', says: { size: 9 } }, { name: 'c.zip', bytes: 'no archive' }, { name: 'd.eml', bytes: 'no email' }, { name: 'e.txt', bytes: 'five' })).list()
    expect(files.map(({ name, why }) => [name, why])).toEqual([['a.txt', null], ['b.txt', 'damaged'], ['c.zip', 'damaged'], ['d.eml', null], ['e.txt', null]])
    expect(await refusal(inside(new TextEncoder().encode('no archive')).list())).toBe('damaged')
  })
})

describe('how deep, and how much', () => {
  const nested = (depth: number): Uint8Array => (depth === 1 ? zip({ name: 'a.txt', bytes: 'x' }) : zip({ name: 'inner.zip', bytes: nested(depth - 1) }))
  test('an archive in an archive is opened, and a third one refuses all, also when an email lies between them', async () => {
    expect(await refusal(inside(nested(ARCHIVE_LIMITS.depth)).list())).toBeNull()
    expect(await refusal(inside(nested(ARCHIVE_LIMITS.depth + 1)).list())).toBe('archive_depth')
    expect(await refusal(inside(zip({ name: 'mail.eml', bytes: mail('m', [{ name: 'a.zip', bytes: nested(2) }]) })).list())).toBe('archive_depth')
    expect(await refusal(inside(mail('m', [{ name: 'a.zip', bytes: nested(2) }]), EML).list())).toBeNull()
    expect(await refusal(inside(zip({ name: 'inner.zip', bytes: zip({ name: '../a.txt' }) })).list())).toBe('archive_names')
  })

  test('an archive that is attached to an email is refused by itself, and the email and its other files are read', async () => {
    const [out, deep, good] = [zip({ name: 'a.txt', bytes: 'x' }, { name: '../b.txt', bytes: 'x' }), nested(3), zip({ name: 'good.txt', bytes: 'fine' })]
    const many = zipFile(Array.from({ length: ARCHIVE_LIMITS.lines + 1 }, (_, index) => ({ name: `${index}`, method: 0 })))
    const seen: string[] = []
    const files = await inside(mail('m', [{ name: 'one.txt', bytes: 'one' }, { name: 'out.zip', bytes: out }, { name: 'deep.zip', bytes: deep }, { name: 'many.zip', bytes: many }, { name: 'good.zip', bytes: good }]), EML).list(async ({ name }) => void seen.push(name))
    // of a refused one nothing is listed, also not what was seen before the bad file
    expect(files.map(({ name, why }) => [name, why])).toEqual([['one.txt', null], ['out.zip', 'archive_names'], ['deep.zip', 'archive_depth'], ['many.zip', 'archive_size'], ['good.zip/good.txt', null]])
    expect(seen).toEqual(['one.txt', 'good.zip/good.txt'])
    // the same for an email that is attached to it, and not for one that lies in an archive
    const inner = mail('inner', [{ name: 'out.zip', bytes: out }, { name: 'two.txt', bytes: 'two' }])
    expect((await inside(mail('m', [{ name: 'inner.eml', bytes: inner }]), EML).list()).map(({ name, why }) => [name, why])).toEqual([['inner.eml', null], ['inner.eml/out.zip', 'archive_names'], ['inner.eml/two.txt', null]])
    expect(await refusal(inside(zip({ name: 'inner.eml', bytes: inner })).list())).toBe('archive_names')
  })

  test('all archives in it together have one limit, and so have their files', async () => {
    // 200 MB each, of which nothing is unpacked: a file has at most 100 MB
    const large = (name: string) => zip({ name, says: { size: ARCHIVE_LIMITS.allBytes * 0.4 } })
    expect((await inside(zip({ name: '1.zip', bytes: large('a') }, { name: '2.zip', bytes: large('b') })).list()).map(({ name, why }) => [name, why])).toEqual([['1.zip/a', 'too_large'], ['2.zip/b', 'too_large']])
    expect(await refusal(inside(zip(...['1', '2', '3'].map((name) => ({ name: `${name}.zip`, bytes: large(name) })))).list())).toBe('archive_size')
    const many = zipFile(Array.from({ length: ARCHIVE_LIMITS.lines / 2 }, (_, index) => ({ name: `${index}`, method: 0 })))
    expect(await refusal(inside(zip({ name: '1.zip', bytes: many }, { name: '2.zip', bytes: many })).list())).toBe('archive_size')
  }, 20_000)

  test('a file that is too large alone is named, and exactly the limit is read', async () => {
    const files = await inside(zip({ name: 'limit.txt', bytes: 'x', says: { size: ARCHIVE_LIMITS.fileBytes } }, { name: 'more.txt', bytes: 'x', says: { size: ARCHIVE_LIMITS.fileBytes + 1 } })).list()
    // the first one is opened, and is not as large as the list says
    expect(files.map(({ why }) => why)).toEqual(['damaged', 'too_large'])
  })

  test('an email on an email on an email ends somewhere', async () => {
    let one = mail('0', [])
    for (let step = 1; step <= 9; step++) one = mail(`${step}`, [{ name: `mail-${step}.eml`, bytes: one }])
    const files = await inside(one, EML).list()
    expect(files.map(({ why }) => why)).toEqual([null, null, null, null, null, null, 'too_deep'])
  })
})
