import { afterAll, describe, expect, it } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { WORKBENCH_MAX_TEXT_BYTES } from '@nexgile/shared/protocol'
import { decodeTextFile, encodeTextForEol, writeWorkbenchTextFile } from '../rpc/workbench'

describe('workbench file decoding', () => {
  it('reads UTF-8 text, strips a BOM and detects CRLF', () => {
    const file = decodeTextFile('/a.txt', Buffer.from('﻿one\r\ntwo\r\n', 'utf-8'), 5)
    expect(file.content).toBe('one\r\ntwo\r\n')
    expect(file.eol).toBe('CRLF')
    expect(file.mtimeMs).toBe(5)
    expect(file.binary).toBeUndefined()
  })

  it('flags binary and oversized files instead of returning their bytes', () => {
    expect(decodeTextFile('/b', Buffer.from([0x50, 0x4b, 0x00, 0x01]), 1).binary).toBe(true)
    const big = decodeTextFile('/c', Buffer.alloc(WORKBENCH_MAX_TEXT_BYTES + 1, 0x61), 1)
    expect(big.tooLarge).toBe(true)
    expect(big.content).toBe('')
  })

  it('takes the line ends of most lines, and names a character set that is not plain UTF-8', () => {
    const read = (bytes: Buffer) => decodeTextFile('/a', bytes, 1)
    expect(read(Buffer.from('a\nb\r\nc\nd\n')).eol).toBe('LF')
    expect(read(Buffer.from('a\r\nb\nc\r\n')).eol).toBe('CRLF')
    expect(read(Buffer.from('ü\n')).charset).toBeUndefined()
    expect(read(Buffer.from([0x67, 0x72, 0xfc, 0x6e, 0x0a]))).toMatchObject({ content: 'grün\n', charset: 'Windows-1252' })
    expect(read(Buffer.from([0x67, 0x72, 0xfc, 0x6e, 0x0a])).readOnly).toBeUndefined()
    expect(read(Buffer.concat([Buffer.from('größer als über '), Buffer.from([0xc3, 0x20])])).readOnly).toBe(true)
  })

  it('writes back with the file\'s line endings', () => {
    expect(encodeTextForEol('a\nb\n', 'CRLF')).toBe('a\r\nb\r\n')
    expect(encodeTextForEol('a\r\nb\n', 'CRLF')).toBe('a\r\nb\r\n')
    expect(encodeTextForEol('a\nb', 'LF')).toBe('a\nb')
  })
})

describe('saving a file from the editor', () => {
  const folder = mkdtempSync(join(tmpdir(), 'workbench-save-'))
  afterAll(() => rmSync(folder, { recursive: true, force: true }))
  const file = (name: string, bytes: Buffer) => {
    const path = join(folder, name)
    writeFileSync(path, bytes)
    return { path, open: () => decodeTextFile(path, readFileSync(path), statSync(path).mtimeMs), bytes: () => readFileSync(path) }
  }

  it('changes only what was edited in a file that is not UTF-8', async () => {
    const latin = file('messages.properties', Buffer.from('title=Pr\xfcfung\r\nok=Ja\r\n', 'latin1'))
    const opened = latin.open()
    const saved = await writeWorkbenchTextFile(latin.path, opened.content.replace(/\r\n/g, '\n').replace('Ja', 'M\u00f6glich'), opened.eol, { expectedMtimeMs: opened.mtimeMs })
    expect(saved.ok).toBe(true)
    expect(latin.bytes()).toEqual(Buffer.from('title=Pr\xfcfung\r\nok=M\xf6glich\r\n', 'latin1'))
  })

  it('writes nothing when the character set does not have a character, or when the file is broken', async () => {
    const bytes = Buffer.from('title=Pr\xfcfung\n', 'latin1')
    const latin = file('labels.properties', bytes)
    expect(await writeWorkbenchTextFile(latin.path, 'title=\u65e5\u672c\n', 'LF')).toEqual({ ok: false, conflict: false, charset: 'Windows-1252', characters: ['\u65e5', '\u672c'] })
    expect(latin.bytes()).toEqual(bytes)
    const broken = file('broken.txt', Buffer.concat([Buffer.from('gr\u00f6\u00dfer als \u00fcber '), Buffer.from([0xc3, 0x20])]))
    expect(await writeWorkbenchTextFile(broken.path, 'x', 'LF')).toMatchObject({ ok: false, conflict: false, characters: [] })
  })

  it('says a file changed on disk before anything else, and overwrites it when asked to', async () => {
    const plain = file('a.txt', Buffer.from('one\n'))
    expect(await writeWorkbenchTextFile(plain.path, 'two\n', 'LF', { expectedMtimeMs: 1 })).toMatchObject({ ok: false, conflict: true })
    expect((await writeWorkbenchTextFile(plain.path, 'two \u65e5\n', 'LF', { expectedMtimeMs: 1, force: true })).ok).toBe(true)
    expect(plain.bytes().toString()).toBe('two \u65e5\n')
    expect((await writeWorkbenchTextFile(join(folder, 'new', 'b.txt'), 'neu \u00fc\n')).ok).toBe(true)
  })
})
