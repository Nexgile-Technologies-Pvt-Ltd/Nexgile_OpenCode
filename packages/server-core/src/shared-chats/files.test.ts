import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileIn, filesOfChat, filesShownIn, pathsToWrite, typeByBytes, writtenBy } from './files'

const step = (toolName: string, toolInput: Record<string, unknown>, more: Record<string, unknown> = {}) => ({ role: 'tool' as const, toolName, toolInput, toolStatus: 'completed' as const, ...more })

describe('the files that a chat changed', () => {
  it('are those of its steps that worked, once each', () => {
    const steps = [
      step('Write', { file_path: '/w/a.ts' }), step('Edit', { file_path: 'b.ts' }), step('Edit', { path: '/w/./a.ts' }), step('NotebookEdit', { notebook_path: '/w/n.ipynb' }),
      step('Edit', { changes: [{ path: '/w/c.ts' }, { path: 7 }, null] }), step('Read', { file_path: '/w/.env' }), step('Bash', { command: 'echo > /w/x' }),
      step('Write', { file_path: '/w/failed.ts' }, { isError: true }), step('Write', { file_path: '/w/going.ts' }, { toolStatus: 'executing' }), step('Write', {}), { role: 'assistant' as const },
    ]
    const whole = (...paths: string[]) => paths.map(path => resolve(path))
    expect([...filesOfChat(steps, '/w')]).toEqual(whole('/w/a.ts', '/w/b.ts', '/w/n.ipynb', '/w/c.ts'))
    // Nobody knows where it works: only what was named whole
    expect([...filesOfChat(steps)]).toEqual(whole('/w/a.ts', '/w/n.ipynb', '/w/c.ts'))
    expect(pathsToWrite(steps[7]!)).toEqual(['/w/failed.ts'])
    expect(writtenBy(steps[7]!)).toEqual([])
  })
})

describe('the files that a text shows', () => {
  it('are pictures of its Markdown, picture blocks and films, not addresses', () => {
    const block = (value: unknown) => `\`\`\`image-preview\n${JSON.stringify(value, null, 2)}\n\`\`\``
    const film = `\`\`\`screen-film\n${JSON.stringify({ video: '/s/film.webm', seconds: 3, steps: [{ did: 'click', picture: '/s/1.png' }, { did: 'type' }] })}\n\`\`\``
    const text = [
      '![one](/w/one.png) ![two](<two words.png> "Two") ![three](three%20words.png)', '![far](https://example.com/x.png) ![data](data:image/png;base64,AA) ![](//cdn/x.png) [no picture](/w/no.png)',
      block({ src: '/s/shot.png', title: 'Shot' }), block({ items: [{ src: '/s/a.png' }, { src: 7 }, null] }), '```image-preview\nnot json\n```', film,
    ].join('\n\n')
    expect(filesShownIn(text)).toEqual([
      { path: '/s/shot.png', kind: 'picture' }, { path: '/s/a.png', kind: 'picture' }, { path: '/w/one.png', kind: 'picture' }, { path: 'two words.png', kind: 'picture' },
      { path: 'three words.png', kind: 'picture' }, { path: '/s/film.webm', kind: 'film' }, { path: '/s/1.png', kind: 'picture' },
    ])
    expect(filesShownIn('no files here')).toEqual([])
    expect(filesShownIn('![bad](%E0%A4%A.png)')).toEqual([{ path: '%E0%A4%A.png', kind: 'picture' }])
  })
})

describe('where a file lies', () => {
  let root: string
  let [own, work, secret] = ['', '', '']
  beforeEach(() => {
    root = realpathSync.native(mkdtempSync(join(tmpdir(), 'shared-files-')))
    ;[own, work, secret] = [join(root, 'sessions', 'one'), join(root, 'work'), join(root, 'sessions', 'two', 'shot.png')]
    for (const folder of [own, work, join(root, 'sessions', 'two')]) mkdirSync(folder, { recursive: true })
    for (const file of [join(own, 'a.png'), join(work, 'b.png'), secret]) writeFileSync(file, 'x')
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  it('is in one of the folders, and no link leads out of them', async () => {
    symlinkSync(secret, join(work, 'link.png'))
    symlinkSync(join(root, 'sessions', 'two'), join(own, 'two'))
    symlinkSync(join(work, 'b.png'), join(own, 'b.png'))
    const at = async (path: string) => {
      const file = await fileIn(path, [own, work], work)
      await file?.close()
      return file?.path ?? null
    }
    expect(await at(join(own, 'a.png'))).toBe(join(own, 'a.png'))
    expect(await at('b.png')).toBe(join(work, 'b.png'))
    expect(await at(join(own, 'b.png'))).toBe(join(work, 'b.png'))
    for (const path of [secret, 'link.png', join(own, 'two', 'shot.png'), join(own, '..', 'two', 'shot.png'), '../sessions/two/shot.png', work, 'missing.png', `${own}-other/a.png`, '/etc/passwd', 'a\0b']) expect([path, await at(path)]).toEqual([path, null])
    expect(await fileIn('b.png', [work])).toBeNull()
  })

  const ofA = '2d711642b726b04401627ca9fbac32f5c8530fb1903cc4db02258717921a4881'
  const sumOf = async (path: string) => {
    const file = await fileIn(path, [own])
    const sum = await file?.sha256()
    await file?.close()
    return sum
  }

  it('has a name of its own by what is in it', async () => {
    expect(await sumOf(join(own, 'a.png'))).toBe(ofA)
    const large = Buffer.alloc(2_500_000, 'ab')
    writeFileSync(join(own, 'large.png'), large)
    expect(await sumOf(join(own, 'large.png'))).toBe(createHash('sha256').update(large).digest('hex'))
    writeFileSync(join(own, 'empty.png'), '')
    expect(await sumOf(join(own, 'empty.png'))).toBe(createHash('sha256').digest('hex'))
  })

  it.skipIf(process.platform === 'win32')('stays the one that was found, when a command puts a link to another file in its place', async () => {
    writeFileSync(secret, 'of another chat')
    const file = await fileIn(join(own, 'a.png'), [own])
    rmSync(join(own, 'a.png'))
    symlinkSync(secret, join(own, 'a.png'))
    const seen = [await file!.sha256(), Buffer.from(await file!.first(100)).toString()]
    await file!.close()
    expect(seen).toEqual([ofA, 'x'])
  })
})

describe('what a file is', () => {
  it('say its first bytes, and a program is no picture', () => {
    const bytes = (text: string) => Uint8Array.from(text, sign => sign.charCodeAt(0))
    expect(typeByBytes(bytes('\x89PNG\r\n\x1a\n0000'))).toEqual({ type: 'image/png', kind: 'picture' })
    expect(typeByBytes(bytes('\xff\xd8\xff\xe0'))?.type).toBe('image/jpeg')
    expect(typeByBytes(bytes('GIF89a'))?.type).toBe('image/gif')
    expect(typeByBytes(bytes('RIFF0000WEBPVP8 '))?.type).toBe('image/webp')
    expect(typeByBytes(bytes('0000ftypavif'))?.type).toBe('image/avif')
    expect(typeByBytes(bytes('\x1a\x45\xdf\xa3'))).toEqual({ type: 'video/webm', kind: 'film' })
    for (const text of ['<svg xmlns="http://www.w3.org/2000/svg">', '<html>', '', 'PK\x03\x04', 'RIFF0000WAVE', '%PDF-1.7']) expect(typeByBytes(bytes(text))).toBeNull()
  })
})
