/** MCH-2: files between a workspace and the machine of a thread. */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { randomBytes } from 'crypto'
import { ArrivingPack, partOf, readPack, writePack } from './pack'
import { FILE_PART_BYTES } from './protocol'

let dir: string
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'far-pack-')) })
afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

const put = (name: string, data: string | Buffer) => {
  const file = join(dir, name)
  mkdirSync(join(file, '..'), { recursive: true })
  writeFileSync(file, data)
  return file
}

describe('a pack of files', () => {
  it('brings every file as it was: empty, large, one that runs, and text', async () => {
    const large = randomBytes(700_000)
    const run = put('run.sh', '#!/bin/sh\n')
    chmodSync(run, 0o700)
    const pack = await writePack(join(dir, 'a.pack'), [
      { head: { name: 'empty' }, file: put('empty', '') }, { head: { name: 'large' }, file: put('large', large) }, { head: { name: 'run' }, file: run }, { head: { name: 'words' }, text: 'Grüße 👋\n' },
    ])
    const words: string[] = []
    const count = await readPack<{ name: string }>(pack.file, head => (head.name === 'words' ? 'text' : join(dir, 'out', head.name)), (head, text) => { if (text !== undefined) words.push(`${head.name}:${text}`) })
    expect(count).toBe(4)
    expect(words).toEqual(['words:Grüße 👋\n'])
    expect(readFileSync(join(dir, 'out/empty'), 'utf-8')).toBe('')
    expect(readFileSync(join(dir, 'out/large')).equals(large)).toBe(true)
    if (process.platform !== 'win32') expect(statSync(join(dir, 'out/run')).mode & 0o777).toBe(0o755)
    expect(existsSync(join(dir, 'out/words'))).toBe(false)
  })

  it('passes over what nobody wants, and what is gone by now', async () => {
    const pack = await writePack(join(dir, 'a.pack'), [{ head: { name: 'gone' }, file: join(dir, 'never-was') }, { head: { name: 'no' }, text: 'x'.repeat(600_000) }, { head: { name: 'yes' }, text: 'y' }])
    const seen: string[] = []
    expect(await readPack<{ name: string }>(pack.file, head => (head.name === 'yes' ? 'text' : null), (_head, text) => { seen.push(text!) })).toBe(1)
    expect(seen).toEqual(['y'])
  })

  it('puts nothing half there when it ends too early', async () => {
    const pack = await writePack(join(dir, 'a.pack'), [{ head: { name: 'first' }, file: put('first', 'one') }, { head: { name: 'second' }, file: put('second', randomBytes(900_000)) }])
    writeFileSync(pack.file, readFileSync(pack.file).subarray(0, 400_000))
    await expect(readPack<{ name: string }>(pack.file, head => join(dir, 'out', head.name))).rejects.toThrow()
    expect(readFileSync(join(dir, 'out/first'), 'utf-8')).toBe('one')
    expect([existsSync(join(dir, 'out/second')), existsSync(join(dir, 'out/second.arriving'))]).toEqual([false, false])
    await expect(readPack(put('no.pack', 'no pack at all'), () => null)).rejects.toThrow()
  })

  it('goes in parts: one that comes twice counts once, one that is missing or not whole is refused', async () => {
    const pack = await writePack(join(dir, 'a.pack'), [{ head: { name: 'large' }, file: put('large', randomBytes(FILE_PART_BYTES * 2 + 10)) }])
    expect(pack.parts).toBe(3)
    const part = (n: number) => ({ id: 'abc', part: n, parts: pack.parts, digest: pack.digest, data: partOf(pack.file, n) })
    const arriving = new ArrivingPack(join(dir, 'arriving'))
    await expect(arriving.take(part(1))).rejects.toThrow('missing')
    for (const n of [0, 0, 1, 1]) expect(await arriving.take(part(n))).toBeNull()
    const file = await arriving.take(part(2))
    expect(readFileSync(file!).equals(readFileSync(pack.file))).toBe(true)
    arriving.drop('abc')
    expect(existsSync(file!)).toBe(false)
    // Something was changed on the way
    for (const n of [0, 1]) await arriving.take(part(n))
    await expect(arriving.take({ ...part(2), data: Buffer.from('else').toString('base64') })).rejects.toThrow('whole')
    expect(await arriving.take(part(0))).toBeNull()
    await expect(arriving.take({ ...part(0), id: '../abc' })).rejects.toThrow('name')
  })
})
