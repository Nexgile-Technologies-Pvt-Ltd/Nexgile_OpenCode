/** Documents in a folder: which file is meant, and what is no change of a document but a folder that cannot be read. */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, rm, symlink, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { lookAtDocument } from '../documents.ts'

let folder: string
beforeEach(async () => { folder = await mkdtemp(join(tmpdir(), 'nexgile-documents-')) })
afterEach(() => rm(folder, { recursive: true, force: true }))
const put = (name: string, content: string | Uint8Array) => writeFile(join(folder, name), content)
const isThere = async (name: string, sentence: string) => {
  const seen = await lookAtDocument(folder, name)
  if (!seen.ok) return seen.code
  return seen.now === null ? 'gone' : typeof seen.now.book.find(sentence) === 'object'
}

describe('the file of a document', () => {
  test('is the text beside it, or the document itself', async () => {
    await put('policy.pdf', '%PDF-1.7 …')
    await put('policy.pdf.md', 'Refunds are paid within 14 days.')
    await put('notes.txt', 'Nobody approves an own refund.')
    await put('rules', 'A rule without an ending.')
    await put('other.docx.txt', 'A text without its document.')
    expect(await isThere('policy.pdf', 'Refunds are paid within 14 days.')).toBe(true)
    expect(await isThere('notes.txt', 'Nobody approves an own refund.')).toBe(true)
    expect(await isThere('rules', 'A rule without an ending.')).toBe(true)
    expect(await isThere('other.docx', 'A text without its document.')).toBe(true)
    expect(await isThere('notes.txt', 'Something else.')).toBe(false)
  })
  test('can lie in a folder of the folder, and have a name in any language', async () => {
    await mkdir(join(folder, 'finance'))
    await put('finance/Größen.md', 'Eine Größe.')
    expect(await isThere('finance/Größen.md', 'Eine Größe.')).toBe(true)
    // the same name, with the dots as signs of their own
    expect(await isThere('finance/Größen.md'.normalize('NFD'), 'Eine Größe.')).toBe(true)
    await put('finance/Mäuse.md'.normalize('NFD'), 'Eine Maus in der Kasse.')
    expect(await isThere('finance/Mäuse.md'.normalize('NFC'), 'Eine Maus in der Kasse.')).toBe(true)
    expect(await isThere('hr/Größen.md', 'x')).toBe('gone')
  })
  test('that is not there is gone', async () => {
    await put('policy.md', 'x')
    expect(await isThere('policy.pdf', 'x')).toBe('gone')
  })
  test('has the same sum as long as its text is the same', async () => {
    await put('a.md', 'One.')
    const digest = async () => { const seen = await lookAtDocument(folder, 'a.md'); return seen.ok ? seen.now?.digest : seen.code }
    const first = await digest()
    expect(first).toMatch(/^sha256:/)
    await put('a.md', 'One.')
    expect(await digest()).toBe(first!)
    await put('a.md', 'Two.')
    expect(await digest()).not.toBe(first!)
  })
})

describe('nobody can tell', () => {
  test('a folder that is empty or not there, as when a disk is not connected', async () => {
    expect(await isThere('a.md', 'x')).toBe('empty_folder')
    expect(await lookAtDocument(join(folder, 'nothing'), 'a.md')).toEqual({ ok: false, code: 'no_folder', message: 'The folder for documents cannot be read (ENOENT).' })
    await put('file', 'x')
    expect(await isThere('file/a.md', 'x')).toBe('no_folder')
  })
  test('a document without its text, and a text that is older than its document', async () => {
    for (const [name, start] of [['a.pdf', '%PDF-1.7'], ['a.docx', 'PK\u0003\u0004'], ['zero.bin', 'a\u0000b']] as const) {
      await put(name, start)
      expect(await isThere(name, 'x')).toBe('no_text')
    }
    await put('old.doc', Uint8Array.of(0xd0, 0xcf, 0x11, 0xe0, 0xa1))
    expect(await lookAtDocument(folder, 'old.doc')).toEqual({ ok: false, code: 'no_text', message: '"old.doc" is a Word file or an archive, which is not read here. Put its text beside it, as "old.doc.md".' })
    await put('a.pdf.md', 'This is the text of it.')
    expect(await isThere('a.pdf', 'This is the text of it.')).toBe(true)
    await utimes(join(folder, 'a.pdf.md'), new Date('2026-01-01'), new Date('2026-01-01'))
    expect(await isThere('a.pdf', 'This is the text of it.')).toBe('older_text')
  })
  test('a text that is not UTF-8, a folder in the place of a file, or too much of it', async () => {
    await put('latin.txt', Uint8Array.of(0x47, 0x72, 0xf6, 0xdf, 0x65))
    expect(await lookAtDocument(folder, 'latin.txt')).toEqual({ ok: false, code: 'not_read', message: '"latin.txt" is no text in UTF-8.' })
    await mkdir(join(folder, 'folder.md'))
    expect(await lookAtDocument(folder, 'folder.md')).toEqual({ ok: false, code: 'not_read', message: '"folder.md" cannot be read (EISDIR).' })
    await put('large.md', new Uint8Array(20_000_001).fill(0x61))
    expect(await isThere('large.md', 'x')).toBe('too_large')
  })
  test('a name that leads out of the folder', async () => {
    await put('a.md', 'x')
    for (const name of ['../a.md', 'x/../../a.md', '/etc/passwd', 'C:\\a.md', '..\\a.md', '', 'a\0.md', 'x//a.md']) expect({ name, found: await isThere(name, 'x') }).toEqual({ name, found: 'bad_name' })
  })
})

test('a link in the folder is followed only when it stays there', async () => {
  const outside = await mkdtemp(join(tmpdir(), 'nexgile-outside-'))
  try {
    await writeFile(join(outside, 'secret.md'), 'This is a secret of it.')
    await put('a.md', 'This is the text of it.')
    await symlink(join(folder, 'a.md'), join(folder, 'b.md'))
    await symlink(join(outside, 'secret.md'), join(folder, 'c.md'))
    await symlink(outside, join(folder, 'd'))
    expect(await isThere('b.md', 'This is the text of it.')).toBe(true)
    expect(await isThere('c.md', 'This is a secret of it.')).toBe('bad_name')
    expect(await isThere('d/secret.md', 'This is a secret of it.')).toBe('bad_name')
  } finally {
    await rm(outside, { recursive: true })
  }
})
