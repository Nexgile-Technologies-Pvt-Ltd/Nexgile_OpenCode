import { describe, expect, test } from 'bun:test'
import type { FileAttachment } from '../../../../../shared/types'
import { fitsInMessage, kindOfPicked, takeFile } from '../take-file'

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

describe('a file that is too large for the message', () => {
  const sized = (name: string, size: number, type = '') => ({ name, size, type }) as File
  const LIMIT = 16 * 1024 * 1024
  const there = (size: number, more: Partial<FileAttachment>): FileAttachment => ({ type: 'text', path: 'a.log', name: 'a.log', mimeType: 'text/plain', size, ...more })

  test('goes by what is in the message already; one that was uploaded only has its name there', () => {
    expect(fitsInMessage(sized('b.log', 11_000_000), [], LIMIT)).toBe(true)
    expect(fitsInMessage(sized('b.log', 12_000_000), [], LIMIT)).toBe(false)
    expect(fitsInMessage(sized('b.log', 6_000_000), [there(6_000_000, { base64: 'YQ==' })], LIMIT)).toBe(false)
    expect(fitsInMessage(sized('b.log', 6_000_000), [there(600_000_000, { path: '/work/.nexgile/uploads/u1/a.log' })], LIMIT)).toBe(true)
    // an empty file is refused with words of its own
    expect(fitsInMessage(sized('b.log', 0), [], LIMIT)).toBe(true)
  })

  test('has the kind that its bytes would give it', () => {
    expect(kindOfPicked(sized('scan.tif', 1, 'image/tiff'), 'scan.tif')).toEqual({ type: 'image', mimeType: 'image/tiff' })
    expect(kindOfPicked(sized('a.pdf', 1, 'application/pdf'), 'a.pdf').type).toBe('pdf')
    expect(kindOfPicked(sized('shop.log', 1, 'text/plain'), 'shop.log').type).toBe('text')
    expect(kindOfPicked(sized('plan.xlsx', 1), 'plan.xlsx')).toEqual({ type: 'office', mimeType: 'application/octet-stream' })
    expect(kindOfPicked(sized('data.parquet', 1), 'data.parquet').type).toBe('unknown')
  })
})
