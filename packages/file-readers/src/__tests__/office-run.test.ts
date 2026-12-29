/** What comes of a file when the disk for temporary files is full. LibreOffice says nothing about it: it leaves out what had no room, and ends well. */
import { afterAll, afterEach, describe, expect, spyOn, test } from 'bun:test'
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { strToU8, zipSync } from 'fflate'
import { hasAllParts } from '../office-package.ts'
import { disk, hasNoRoom, officeHadNoRoom, runOffice } from '../office-run.ts'

const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const rels = (...links: string[]) => strToU8(`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${links.join('')}</Relationships>`)
const link = (id: string, kind: string, target: string, more = '') => `<Relationship Id="${id}" Type="${REL}/${kind}" Target="${target}"${more}/>`
const PARTS = {
  '_rels/.rels': rels(link('rId1', 'officeDocument', 'word/document.xml')),
  'word/_rels/document.xml.rels': rels(link('rId1', 'image', 'media/Picture.png'), link('rId2', 'footer', '/word/footer1.xml'), link('rId3', 'hyperlink', 'https://acme.test/terms', ' TargetMode="External"')),
  'word/document.xml': strToU8('<w/>'), 'word/footer1.xml': strToU8('<w/>'), 'word/media/picture.PNG': strToU8('png'),
}
const without = (...names: string[]) => zipSync(Object.fromEntries(Object.entries(PARTS).filter(([name]) => !names.includes(name))))

test('a file is whole when each part that another one names is there, however it is spelled', () => {
  expect(hasAllParts(without())).toBe(true)
  for (const name of ['word/document.xml', 'word/footer1.xml', 'word/media/picture.PNG', '_rels/.rels']) expect([name, hasAllParts(without(name))]).toEqual([name, name === '_rels/.rels'])
  expect(hasAllParts(zipSync({ 'word/document.xml': strToU8('<w/>') }))).toBe(false)
})

// a program in the place of LibreOffice is a script of the shell
describe.skipIf(process.platform === 'win32')('a program that writes what it can', () => {
  const folder = mkdtempSync(join(tmpdir(), 'office-run-'))
  const path = process.env.PATH
  const free = spyOn(disk, 'free')
  afterEach(() => void (process.env.PATH = path))
  afterAll(() => {
    free.mockRestore()
    rmSync(folder, { recursive: true, force: true })
  })
  /** LibreOffice in this test writes these bytes, or nothing, and says that all is well. */
  function office(made: Uint8Array | null, form = 'docx'): void {
    const [program, file] = [join(folder, 'soffice'), join(folder, 'made')]
    if (made) writeFileSync(file, made)
    writeFileSync(program, `#!/bin/sh\n${made ? `mkdir -p "$TMPDIR/out" && cat '${file}' > "$TMPDIR/out/file.${form}"` : ''}\nexit 0\n`)
    chmodSync(program, 0o755)
    process.env.PATH = `${folder}:${path}`
  }
  const GIVEN = new Uint8Array(200_000)
  const run = (form = 'docx') => runOffice(GIVEN, 'doc', form).then((bytes) => bytes.byteLength, (error: Error) => error.message)

  // the last one: a process that had no room once says so until it ends
  test('with room, one that makes nothing of the file could not read it, and what it made is given as it is. Without room, neither says anything about the file', async () => {
    const [half, pdf] = [without('word/document.xml'), strToU8('%PDF-1.7\n%%EOF\n')]
    free.mockResolvedValue(3_000_001)
    office(null)
    expect(await run()).toBe('LibreOffice could not read the file')
    office(half)
    expect(await run()).toBe(half.byteLength)
    free.mockResolvedValue(2_999_999)
    office(without())
    expect(await run()).toBe(without().byteLength)
    office(pdf, 'pdf')
    expect(await run('pdf')).toBe(pdf.byteLength)
    expect(officeHadNoRoom()).toBe(false)

    office(half)
    expect(await run()).toBe('LibreOffice left out a part of the file')
    expect(officeHadNoRoom()).toBe(true)
    office(pdf.subarray(0, 9), 'pdf')
    expect(await run('pdf')).toBe('LibreOffice left out a part of the file')
    expect([await hasNoRoom(0), await hasNoRoom(200_000)]).toEqual([false, true])
  })
})
