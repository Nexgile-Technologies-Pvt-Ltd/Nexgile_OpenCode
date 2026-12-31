/** What stands in a file before anybody knows its class (GRD-3). Nobody can read it: `null`, and then it counts as the highest class. So a page that was not read never passes as an empty one. */
import type { Part } from '@nexgile/agent-spec/documents'
import { describe, expect, test } from 'bun:test'
import type { WholeFile } from '../../documents/index.ts'
import { type PageReader, textsOfFile } from '../index.ts'
import { pageOf } from './support.ts'

const PDF = 'application/pdf'
const LANGUAGES = { codes: ['eng'], folder: '/languages' }
const bytes = new Uint8Array([1, 2, 3])
const parts = (...texts: string[]) => texts.map((text, i) => ({ text, page: i + 1 }) as unknown as Part)
const scans = (of: number, ...pages: number[]) => ({ scans: { of, pages } }) as unknown as WholeFile

interface World { whole?: WholeFile; edges?: string[] | null; pages?: Record<number, ReturnType<typeof pageOf> | null> }
async function read({ whole = { kind: 'empty' } as unknown as WholeFile, edges = null, pages = {} }: World, file: { name?: string; type?: string; hasPassword?: boolean } = {}) {
  const asked: number[] = []
  const reader: PageReader = {
    read: async (_, order) => {
      asked.push(order.page)
      const page = pages[order.page]
      return page ? { ok: true, read: page as never } : { ok: false, why: 'failed' as never }
    },
  }
  const documents = { readWhole: async () => whole, edges: async () => edges }
  return { texts: await textsOfFile({ documents, reader }, { name: 'letter.pdf', type: PDF, bytes, hasPassword: false, ...file }, LANGUAGES, AbortSignal.timeout(5_000)), asked }
}

test('its name, what stands around its text, and its text', async () => {
  const whole = { kind: 'text', parts: parts('The convoy leaves at six.', 'It comes back at nine.') } as unknown as WholeFile
  expect(await read({ whole, edges: ['PROTECTED'] })).toEqual({ texts: ['letter.pdf', 'PROTECTED', 'The convoy leaves at six.', 'It comes back at nine.'], asked: [] })
  expect((await read({ whole }, { name: 'SECRET plan.pdf' })).texts![0]).toBe('SECRET plan.pdf')
})

describe('nobody can read it', () => {
  test('with a password or of a kind that no reader knows: only what stands around it, and nothing when there is none', async () => {
    const whole = { kind: 'text', parts: parts('It is not read.') } as unknown as WholeFile
    expect((await read({ whole, edges: ['PROTECTED'] }, { hasPassword: true })).texts).toBeNull()
    expect((await read({ whole }, { name: 'letter.bin', type: 'application/octet-stream' })).texts).toBeNull()
    expect((await read({ whole, edges: ['PROTECTED'] }, { name: 'letter.bin', type: 'application/octet-stream' })).texts).toEqual(['PROTECTED'])
  })
  test('empty, or with signs alone', async () => {
    expect((await read({})).texts).toBeNull()
    expect((await read({ whole: { kind: 'text', parts: parts(' - ', '…') } as unknown as WholeFile })).texts).toBeNull()
  })
  test('a scan on which nothing is sure, or that the reader could not read', async () => {
    expect(await read({ whole: scans(2, 1, 2), pages: { 1: null, 2: pageOf('Xq? | rr? ll? oo?') } })).toEqual({ texts: null, asked: [1, 2] })
  })
})

test('of a scan the first three pages are read, and what one of them says is enough', async () => {
  const clear = pageOf('PROTECTED', 'The convoy leaves at six in the morning')
  expect(await read({ whole: scans(9, 1, 2, 4, 5, 6), pages: { 1: null, 2: clear, 4: pageOf('Page four has a table | 640.00') } })).toEqual({
    texts: ['letter.pdf', 'PROTECTED\nThe convoy leaves at six in the morning', 'Page four has a table  640.00'], asked: [1, 2, 4],
  })
})
