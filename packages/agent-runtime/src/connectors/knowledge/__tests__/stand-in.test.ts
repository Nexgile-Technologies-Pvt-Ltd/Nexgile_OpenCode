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

  test('counts newer documents more when the search of the package says so, and tells the agent (KNW-9)', async () => {
    const day = (after: number): string => new Date(Date.now() + after * 86_400_000).toISOString().slice(0, 10)
    const lamp = (id: string, euros: number, date: string | undefined, valid?: string) => ({ ...document(id, `The price of a lamp is ${euros} euros.`), ...(date && { date }), ...(valid && { fields: { 'valid from': valid } }) }) as PackageDocument
    const prices = createStandIn({ base: 'prices', documents: [lamp('a', 40, day(-1_800), day(-60)), lamp('b', 45, day(0), day(40)), lamp('c', 42, undefined)], owner: 'finance-head' })
    const asked = async (age?: object) => {
      const answer = await prices.read(call('price of a lamp', { connection: baseAccount('prices'), operation: { search: '${input.question}', limit: 5, ...(age && { age }) } as ToolCall['operation'] }))
      if (answer.kind !== 'done') throw new Error(JSON.stringify(answer))
      return { pages: (answer.output as string[]).map((text) => / (\d\d) euros/.exec(text)![1]), notes: answer.notes!.filter((note) => /newer|New/.test(note)) }
    }
    expect(await asked()).toEqual({ pages: ['40', '45', '42'], notes: [] })
    expect(await asked({ counts: 'not_at_all' })).toEqual({ pages: ['40', '45', '42'], notes: [] })
    expect(await asked({ counts: 'much' })).toEqual({ pages: ['45', '42', '40'], notes: [expect.stringMatching(/newer/i)] })
    // the price that is valid from a day that is still to come is not the newest one
    expect((await asked({ half_after_days: 730, field: 'Valid from' })).pages).toEqual(['40', '42', '45'])
  })

  test('leaves out what does not hold on the day that the read names, and compares its conditions with this day (#2215)', async () => {
    const terms = (id: string, body: string, fields: Record<string, string> = {}) => ({ ...document(id, body), fields }) as PackageDocument
    const shop = createStandIn({ base: 'terms', owner: 'finance-head', documents: [terms('old', 'A lamp comes back within 30 days.', { 'valid until': '2026-12-31' }), terms('new', 'Valid from 1 January 2027. A lamp comes back within 14 days.'), terms('later', 'A lamp comes back within 7 days.', { since: '2027-06-01' })] })
    const ask = async (day: string, more: Partial<ToolCall> = {}, where?: object[]) => {
      const answer = await shop.read(call('lamp comes back', { connection: baseAccount('terms'), input: { question: 'lamp comes back', day }, operation: { search: '${input.question}', holds_on: '${input.day}', limit: 5, ...(where && { where }) } as unknown as ToolCall['operation'], ...more }))
      if (answer.kind !== 'done') throw new Error(JSON.stringify(answer))
      return { days: (answer.output as string[]).map((text) => / (\d+) days/.exec(text)![1]).sort(), left: answer.documents!.filter(({ why }) => why === 'not_now').map(({ page }) => page) }
    }
    expect(await ask('2026-12-28')).toEqual({ days: ['30', '7'], left: ['knowledge/terms/new'] })
    expect(await ask('2027-01-05', { onlyPages: [] })).toEqual({ days: ['14', '7'], left: ['knowledge/terms/old'] })
    const since = [{ field: 'since', is: 'at_most', today: true, or_empty: true }]
    expect(await ask('2027-05-31', {}, since)).toEqual({ days: ['14'], left: ['knowledge/terms/old'] })
    expect(await ask('2027-06-01', {}, since)).toEqual({ days: ['14', '7'], left: ['knowledge/terms/old'] })
  })

  test('knows no customers of the map: it says so, names none, and does not answer for one (USE-11)', async () => {
    const title = { type: 'string' as const }
    const outputSchema = { type: 'array', items: { type: 'object', properties: { text: title, about: { type: 'array', items: { type: 'object', properties: { key: title }, required: ['key'] } } }, required: ['text', 'about'] } } as unknown as ToolCall['outputSchema']
    const operation = { search: '${input.question}', limit: 5, things: ['customer'], across: ['crm'], about: '${input.about}' } as unknown as ToolCall['operation']
    const ask = (about?: string) => standIn.read(call('refund for a night', { operation, outputSchema, input: { question: 'refund for a night', ...(about && { about }) } }))
    const note = 'Whose documents these are cannot be looked up here.'
    expect(await ask()).toMatchObject({ kind: 'done', output: [{ text: expect.stringContaining('80 euros'), about: [] }], notes: expect.arrayContaining([note]) })
    expect(await ask('4711')).toMatchObject({ kind: 'refused', code: 'no_records', message: `${note} Nothing was searched.` })
    expect(((await standIn.read(call('refund for a night'))) as { notes: string[] }).notes).not.toContain(note)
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
