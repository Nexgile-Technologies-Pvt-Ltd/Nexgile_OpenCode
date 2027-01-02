/** A file that opens only with a password, in the process that takes its lock off. */
import { expect, setDefaultTimeout, test } from 'bun:test'
import { TYPES } from '@nexgile/agent-spec/file-kinds'
import { createDocumentReader } from '../index.ts'
import { lockedFile, LOCKED_WITH } from '../../testing/locked-files.ts'

/** A program of its own opens each file, and the keys of Office files take long on purpose. */
setDefaultTimeout(60_000)

const reader = createDocumentReader()
const readable = (bytes: Uint8Array) => ({ size: bytes.length, read: async (from: number, to: number) => bytes.subarray(from, to) })

test('one of several passwords opens it, and every reader reads what comes out', async () => {
  for (const [name, type] of [['rate-limits.pdf', TYPES.pdf], ['pricing.xlsx', TYPES.xlsx]] as const) {
    const bytes = await lockedFile(name)
    expect(await reader.unlock(type, bytes, [])).toEqual({ is: 'locked' })
    expect(await reader.unlock(type, readable(bytes), ['birch-7', 'Ärger mit "Zeichen"\n'])).toEqual({ is: 'locked' })
    const opened = await reader.unlock(type, readable(bytes), ['birch-7', LOCKED_WITH])
    expect(opened).toMatchObject({ is: 'opened', with: 1 })
    const read = await reader.readWhole(type, (opened as { bytes: Uint8Array }).bytes)
    expect(read.kind).toBe('text')
  }
})

test('a PDF that nobody may change opens without a password, and so does one without a lock', async () => {
  expect(await reader.unlock(TYPES.pdf, await lockedFile('owner-only.pdf'), [])).toEqual({ is: 'open' })
  expect(await reader.unlock(TYPES.pdf, new TextEncoder().encode('%PDF-1.7\nnothing of it is here'), ['maple-42'])).toEqual({ is: 'damaged' })
})
