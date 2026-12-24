import { describe, expect, test } from 'bun:test'
import type { FileAttachment } from '../../../../../shared/types'
import { takeFile } from '../take-file'

const attachment = (name: string) => ({ type: 'text', path: name, name, mimeType: 'text/plain', size: 5 }) as FileAttachment

function box(read: (file: File, name: string) => Promise<FileAttachment | null>, refuse = false) {
  const seen: string[] = []
  return {
    seen,
    to: { refuse: () => refuse, read, add: (a: FileAttachment) => seen.push(`added ${a.name}`), unreadable: (name: string) => seen.push(`unreadable ${name}`) },
  }
}

describe('a file for a message', () => {
  const file = new File(['hello'], '望遠鏡.txt', { type: 'text/plain' })

  test('is added under its name', async () => {
    const { seen, to } = box(async (_file, name) => attachment(name))
    await takeFile(file, file.name, to)
    expect(seen).toEqual(['added 望遠鏡.txt'])
  })

  test('that cannot be read is named, not dropped without a word', async () => {
    for (const read of [async () => null, async () => { throw new Error('NotFoundError') }]) {
      const { seen, to } = box(read)
      await takeFile(file, file.name, to)
      expect(seen).toEqual(['unreadable 望遠鏡.txt'])
    }
  })

  test('that can never be sent is not read; the refusal said so', async () => {
    let reads = 0
    const { seen, to } = box(async () => { reads++; return null }, true)
    await takeFile(file, file.name, to)
    expect([reads, seen]).toEqual([0, []])
  })
})
