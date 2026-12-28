/** The documents of a package in place of a knowledge base, for a draft that somebody tries (KBS-2). */
import { describe, expect, test } from 'bun:test'
import type { PackageDocument } from '@nexgile/agent-spec/schema'
import type { ToolCall } from '../../../contracts/index.ts'
import { approvedOn } from '../../../knowledge-bases/index.ts'
import { baseAccount, baseOfAccount, numberOfDocument } from '../index.ts'
import { createStandIn } from '../stand-in.ts'

const document = (id: string, body: string): PackageDocument => ({ id, title: `The ${id}`, body }) as PackageDocument
const documents = [document('limits', '# Limits\n\nWe refund 80 euros for a night.\n\n# Time\n\nThe money is there after 14 days.'), document('empty', '<!-- nothing -->')]
const standIn = createStandIn({ base: 'refund-rules', documents, owner: 'finance-head' })
const call = (question: string, more: Partial<ToolCall> = {}): ToolCall => ({
  areaId: 'finance', connection: baseAccount('refund-rules'), operation: { search: '${input.question}', limit: 5 }, input: { question }, outputSchema: { type: 'array', items: { type: 'string' } },
  forPerson: null, attemptId: null, key: null, expectVersion: null, timeoutMs: 5_000, ...more,
})

describe('A stand-in', () => {
  test('answers like the base that it stands for, and says that it is none', async () => {
    const answer = await standIn.read(call('refund for a night'))
    expect(answer).toMatchObject({
      kind: 'done', output: [expect.stringContaining('We refund 80 euros for a night.')],
      notes: expect.arrayContaining(['Read in the documents that stand in for the knowledge base "refund-rules" in a try.']),
      documents: [{ page: 'knowledge/refund-rules/limits', title: 'The limits', why: null, approved: { owner: 'finance-head', until: '9999-12-31' } }],
    })
  })

  test('says that nothing was found, and refuses a question without a word', async () => {
    expect(await standIn.read(call('zebra'))).toMatchObject({ kind: 'done', output: [], documents: [], notes: expect.arrayContaining([expect.stringContaining('Nothing was found in the documents that stand in')]) })
    expect(await standIn.read(call('?!'))).toMatchObject({ kind: 'refused', code: 'bad_input' })
  })

  test('opens a document as it was found, and none that is not among them', async () => {
    const open = (page: string, withText = true) => standIn.document!({ areaId: 'finance', connection: baseAccount('refund-rules'), forPerson: null, timeoutMs: 5_000, page, withText })
    expect(await open('knowledge/refund-rules/limits')).toMatchObject({ kind: 'done', document: { title: 'The limits', parts: [{ text: expect.stringContaining('80 euros') }, { text: expect.stringContaining('14 days') }] } })
    expect(await open('knowledge/refund-rules/limits', false)).toMatchObject({ document: { parts: [] } })
    expect(await open('knowledge/refund-rules/other')).toMatchObject({ kind: 'done', document: null })
    expect(await open('knowledge/other-rules/limits')).toMatchObject({ document: null })
  })

  test('is ended by whoever waits for it', async () => {
    expect(await standIn.read(call('refund'), AbortSignal.abort())).toMatchObject({ kind: 'not_known', code: 'canceled' })
  })

  test('changes nothing', async () => {
    expect(await standIn.write({} as never)).toMatchObject({ kind: 'refused', code: 'read_only' })
  })
})

describe('The name of a base in place of an account', () => {
  test('is never one of a connection, and goes both ways', () => {
    expect(baseAccount('refund-rules')).toBe('knowledge/refund-rules')
    expect(baseOfAccount('knowledge/refund-rules')).toBe('refund-rules')
    expect(baseOfAccount('service-desk')).toBeNull()
    // the name of a document can have any sign
    expect(numberOfDocument('rules', 'a/b/c d.pdf')).toBe('knowledge/rules/a/b/c d.pdf')
  })
})

describe('An approval', () => {
  const version = (approvedUntil: string | null) => ({ approvedUntil }) as never
  test.each([
    ['holds to the end of its last day', { needsApproval: true }, '2027-03-01', '2027-03-01', '2027-03-01'],
    ['is over on the next one', { needsApproval: true }, '2027-03-01', '2027-03-02', null],
    ['is not there', { needsApproval: true }, null, '2027-03-01', null],
    ['counts for nothing in a base that asks for none', { needsApproval: false }, '2027-03-01', '2027-02-01', null],
  ] as const)('%s', (_, base, until, day, answer) => {
    expect(approvedOn(base, version(until), day)).toBe(answer)
  })
})
