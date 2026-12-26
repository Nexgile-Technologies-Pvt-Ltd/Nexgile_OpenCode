/** The files of tests alone: which of them an agent can read, and for which test they are there. */
import { describe, expect, test } from 'bun:test'
import type { CaseFiles } from '@nexgile/agent-runtime/agent-step'
import { formOf } from '@nexgile/agent-runtime/documents'
import { mediaTypeOf, READABLE_ENDINGS } from '@nexgile/agent-spec/schema'
import { bytesOf, TestFiles } from '../files.ts'

const STORED = { name: 'kept.txt', kind: 'no_text', why: 'lost' } as const
const stored: CaseFiles = { read: async () => STORED }
const scope = (areaId: string) => ({ areaId, caseId: 'case-1' })

test('the check knows the same readable files as the reader, and an agent gets the text of each', async () => {
  expect(READABLE_ENDINGS.filter((ending) => formOf(`letter.${ending}`) === null)).toEqual([])
  // the other way round: what the reader knows, a test may write with a text
  for (const ending of ['pdf', 'docx', 'docm', 'dotx', 'html', 'htm', 'md', 'markdown', 'csv', 'tsv', 'txt', 'text', 'log', 'json', 'xml', 'yaml', 'yml']) expect(READABLE_ENDINGS).toContain(ending)
  const files = new TestFiles()
  for (const ending of READABLE_ENDINGS) files.give('a', ending, { name: `letter.${ending}`, text: 'Within 14 days.' })
  const texts = await Promise.all(READABLE_ENDINGS.map(async (ending) => await files.around(stored).read(scope('a'), ending)))
  for (const read of texts) expect(read).toMatchObject({ kind: 'text', parts: [{ text: 'Within 14 days.' }] })
})

describe('without a text', () => {
  test('an agent hears why, as from a real file', async () => {
    const files = new TestFiles()
    const why = async (name: string) => {
      files.give('a', name, { name })
      return await files.around(stored).read(scope('a'), name)
    }
    expect(await why('damage.jpg')).toEqual({ name: 'damage.jpg', kind: 'no_text', why: 'other_kind' })
    expect(await why('Letter.DOC')).toEqual({ name: 'Letter.DOC', kind: 'no_text', why: 'old_word' })
    expect(await why('scan.pdf')).toEqual({ name: 'scan.pdf', kind: 'no_text', why: 'scan' })
    expect(await why('letter.docx')).toEqual({ name: 'letter.docx', kind: 'no_text', why: 'empty' })
    expect(await why('letter.txt')).toEqual({ name: 'letter.txt', kind: 'no_text', why: 'empty' })
    expect(bytesOf({ name: 'damage.jpg' }).length).toBeGreaterThan(0)
  })
})

test('a file belongs to its test, and goes with it', async () => {
  const files = new TestFiles()
  files.give('a', 'one', { name: 'one.txt', text: 'Of the first test.' })
  files.give('b', 'two', { name: 'two.txt', text: 'Of the second test.' })
  const { read } = files.around(stored)
  expect(await read(scope('b'), 'one')).toBe(STORED)
  expect(await read(scope('a'), 'none')).toBe(STORED)
  files.forget('a')
  expect(await read(scope('a'), 'one')).toBe(STORED)
  expect(await read(scope('b'), 'two')).toMatchObject({ kind: 'text' })
})

test('its kind is what a browser says, so that a form can refuse it', () => {
  expect([mediaTypeOf('letter.pdf'), mediaTypeOf('damage.HEIC'), mediaTypeOf('letter')]).toEqual(['application/pdf', 'image/heic', 'application/octet-stream'])
})
