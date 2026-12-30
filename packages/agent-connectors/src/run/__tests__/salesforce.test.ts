/** What Salesforce is asked: a question in which every value stays a value, whatever somebody writes, and how a change is found again. */
import { describe, expect, test } from 'bun:test'
import { BadInput } from '../../calls/fill.ts'
import type { Json, JsonObject } from '../../json.ts'
import { attemptOf } from '../../testing/index.ts'
import type { RecordKind } from '../fields.ts'
import type { FunctionParts } from '../index.ts'
import { FIELDS, PREPARE, RUN } from '../salesforce.ts'
import { quoted } from '../salesforce/records.ts'
import { NO_FILES } from './no-files.ts'

const AT = '2027-03-30T10:00:00.123Z'
const HOUR = 3_600_000
const ID = '500000000000001AAA'
const names = (kind: string, ...all: Array<[string, RecordKind['fields'][number]['type']]>): RecordKind => ({ kind, title: kind, fields: all.map(([name, type]) => ({ name, title: name, type, ...(type === 'choices' && { choices: [{ value: 'A', title: 'A' }, { value: 'B', title: 'B' }] }) })) })
const KINDS: Record<string, RecordKind> = {
  Case: names('Case', ['Id', 'record'], ['Subject', 'text'], ['Description', 'text'], ['Status', 'text'], ['ContactId', 'record'], ['OwnerId', 'record'], ['CreatedDate', 'date-time'], ['LastModifiedDate', 'date-time'], ['Refund__c', 'decimal'], ['Parts__c', 'choices']),
  Contact: names('Contact', ['Id', 'record'], ['Name', 'text'], ['Email', 'text']),
  CaseComment: names('CaseComment', ['Id', 'record'], ['CommentBody', 'text'], ['IsPublished', 'boolean'], ['CreatedDate', 'date-time']),
  EmailMessage: names('EmailMessage', ['Id', 'record'], ['TextBody', 'text'], ['FromAddress', 'text'], ['ToAddress', 'text'], ['Incoming', 'boolean'], ['CreatedDate', 'date-time']),
}
function parts(input: JsonObject, { answers = [], late = HOUR, own = [] }: { answers?: Json[]; late?: number; own?: string[] } = {}): FunctionParts & { asked: Array<{ path: string; q?: string }>; notes: string[] } {
  const asked: Array<{ path: string; q?: string }> = []
  const notes: string[] = []
  return {
    asked, notes, input, own, run: { attempt: attemptOf(1, AT), since: '2027-03-30T10:00:00Z' }, now: () => new Date(Date.parse(AT) + late), ...NO_FILES, note: (text) => void notes.push(text),
    fields: async (kind) => KINDS[kind] ?? (() => { throw new BadInput(`no ${kind}`) })(),
    ask: async ({ path }, values = {}) => {
      asked.push({ path, ...(typeof values.question === 'string' && { q: values.question }) })
      const value = answers[asked.length - 1]
      if (value === undefined) throw new Error(`nobody answers ${path}`)
      return { status: 200, value, version: null, headerOf: () => null, file: null }
    },
  }
}
const questionOf = async (name: string, input: JsonObject): Promise<string> => ((await PREPARE[name]!(parts(input))) as { question: string }).question
const records = (...all: JsonObject[]): Json => ({ totalSize: all.length, done: true, records: all })

/** The texts of a question, read as Salesforce reads them, and what stands between them. */
function read(question: string): { texts: string[]; rest: string } {
  const texts: string[] = []
  let rest = ''
  for (let at = 0; at < question.length; at++) {
    if (question[at] !== "'") {
      rest += question[at]
      continue
    }
    let text = ''
    for (at++; question[at] !== "'"; at++) {
      if (at >= question.length) throw new Error('a text without an end')
      if (question[at] === '\\') text += `\\${question[++at]}`
      else text += question[at]
    }
    texts.push(text)
    rest += '?'
  }
  return { texts, rest }
}

describe('a question', () => {
  test('is the same but for its texts, whatever somebody writes', async () => {
    const signs = ["'", '"', '\\', '%', '_', '\n', '\r', '\t', '\b', '\f', '\u0000', '\u2028', 'ä', '🙂', ' OR ', ')', '--', 'a']
    let seed = 7
    const next = (most: number) => (seed = (seed * 48_271) % 2_147_483_647) % most
    const { rest } = read(await questionOf('find-case', { conditions: [{ field: 'Subject', is: 'same', value: 'a' }, { field: 'Subject', is: 'contains', value: 'b' }] }))
    for (let round = 0; round < 2_000; round++) {
      const made = () => Array.from({ length: 1 + next(8) }, () => signs[next(signs.length)]).join('')
      const question = await questionOf('find-case', { conditions: [{ field: 'Subject', is: 'same', value: made() }, { field: 'Subject', is: 'contains', value: made() }] })
      expect(read(question).rest).toBe(rest)
      expect(question).not.toMatch(/[\p{Cc}]/u)
    }
  })
  test('has each sign escaped once, and in a search also those that mean any sign', async () => {
    expect(quoted('O\'Neill \\ "x"\n')).toBe("'O\\'Neill \\\\ \"x\"\\n'")
    expect(await questionOf('find-case', { words: "100% a_b'c\\" })).toContain("WHERE Subject LIKE '%100\\%%' AND Subject LIKE '%a\\_b\\'c\\\\%' ORDER BY CreatedDate DESC NULLS LAST")
  })
  test('names only fields that are there for the account, and says which are not', async () => {
    const mine = parts({ words: 'x' }, { own: ['Refund__c', 'Nope__c'] })
    const { question } = (await PREPARE['find-case']!(mine)) as { question: string }
    expect(question.slice(0, question.indexOf(' FROM'))).toBe('SELECT Id, Subject, Description, Status, ContactId, OwnerId, CreatedDate, LastModifiedDate, Contact.Name, Contact.Email, Owner.Name, Refund__c')
    expect(mine.notes.join()).toContain('"priority"')
    expect(mine.notes.join()).toContain('This does not mean that they are empty.')
  })
  test('for what is new begins two minutes earlier', async () => {
    expect(await questionOf('case-made', {})).toEndWith('FROM Case WHERE CreatedDate >= 2027-03-30T09:58:00Z ORDER BY CreatedDate ASC')
    expect(await questionOf('case-changed', { status: "N'ew" })).toEndWith("WHERE LastModifiedDate >= 2027-03-30T09:58:00Z AND Status = 'N\\'ew' ORDER BY LastModifiedDate ASC")
  })
})

describe('a change is found again', () => {
  const found = async (name: string, input: JsonObject, more: Parameters<typeof parts>[1]) => ((await RUN[name]!(parts(input, more))) as { found: Json[] }).found
  const changed = (there: JsonObject, more: JsonObject) => found('changed-case', { case: ID, ...more }, { answers: [there] })
  test('when the record stands as it was wanted, in any of its spellings', async () => {
    expect(await changed({ ContactId: '003000000000001AAA' }, { customer: '003000000000001' })).toEqual([{ Id: ID }])
    expect(await changed({ Refund__c: 12.5 }, { more: { Refund__c: '12.50' } })).toEqual([{ Id: ID }])
    expect(await changed({ Parts__c: 'B;A' }, { more: { Parts__c: ['A', 'B'] } })).toEqual([{ Id: ID }])
    expect(await changed({ Subject: null }, { subject: null })).toEqual([{ Id: ID }])
    for (const [there, more] of [[{ Refund__c: 12.6 }, { more: { Refund__c: '12.50' } }], [{ Parts__c: 'A' }, { more: { Parts__c: ['A', 'B'] } }], [{ Subject: 'old' }, { subject: 'new' }], [{ Subject: null }, { subject: 'new' }], [{ ContactId: null }, { customer: '003000000000001' }]] as Array<[JsonObject, JsonObject]>) {
      expect({ there, found: await changed(there, more) }).toEqual({ there, found: [] })
    }
    // an answer without the field says nothing
    await expect(changed({}, { subject: 'new' })).rejects.toThrow(TypeError)
  })
  test('by its text, and nobody says too early that there is none', async () => {
    const note = { case: ID, text: 'She said\n"no".' }
    const there = { Id: '00a000000000001AAA', CommentBody: 'She said\r\n"no".', IsPublished: false }
    expect(await found('noted', note, { answers: [records(there)] })).toEqual([there])
    expect(await found('noted', note, { answers: [records({ ...there, CommentBody: 'She said "nothing".' })] })).toEqual([])
    await expect(found('noted', note, { answers: [records()], late: 30_000 })).rejects.toThrow(BadInput)
    // a mail can have more below it, such as a footer
    expect(await found('answered', note, { answers: [records({ Id: '02s1', TextBody: 'She said\n"no".\n\nACME, Berlin', ToAddress: 'kim@kunde.test' })] })).toEqual([{ to: 'kim@kunde.test' }])
    const mine = parts(note, { answers: [records()] })
    await RUN.answered!(mine)
    expect(mine.asked[0]!.q).toContain(`(ParentId = '${ID}' OR RelatedToId = '${ID}') AND Incoming = false AND CreatedDate >= 2027-03-30T09:59:00Z`)
  })
})

test('a question with many answers is asked until the last page', async () => {
  const mine = parts({ case: ID, text: 'x' }, { answers: [{ records: [{ Id: '1', CommentBody: 'a' }], nextRecordsUrl: '/services/data/v69.0/query/01gX-200' }, records({ Id: '2', CommentBody: 'x' })] })
  expect(await RUN.noted!(mine)).toEqual({ found: [{ Id: '2', CommentBody: 'x' }] })
  expect(mine.asked.map(({ path }) => path)).toEqual(['/query', '/query/{part}'])
})

test('a field has our kind, its length and its choices, and what nobody can write is marked', async () => {
  const of = (name: string, type: string, more: object = {}) => ({ name, label: name, type, length: 0, nillable: true, createable: true, updateable: true, defaultedOnCreate: false, picklistValues: [], ...more })
  const fields = [
    of('Id', 'id', { createable: false, updateable: false }), of('Name', 'string', { nillable: false, length: 80 }), of('OwnerId', 'reference', { nillable: false, defaultedOnCreate: true }), of('Old', 'string', { deprecatedAndHidden: true }), of('Place', 'location'),
    of('Level__c', 'picklist', { picklistValues: [{ value: 'g', label: 'Gold', active: true }, { value: 'x', label: 'Old', active: false }], inlineHelpText: 'Of the contract' }), of('Parts__c', 'multipicklist', { picklistValues: [{ value: 'A', label: null, active: true }] }), of('Free__c', 'picklist'),
    of('Count__c', 'int'), of('Paid__c', 'currency'), of('Yes__c', 'boolean', { nillable: false }), of('Once__c', 'date', { updateable: false }), of('At__c', 'datetime'),
  ]
  const found = await FIELDS.of('Machine__c', parts({}, { answers: [{ label: 'Machine', fields } as unknown as Json] }))
  expect(found).toEqual({
    kind: 'Machine__c', title: 'Machine',
    fields: [
      { name: 'Level__c', title: 'Level__c', type: 'choice', choices: [{ value: 'g', title: 'Gold' }], about: 'Of the contract' }, { name: 'Parts__c', title: 'Parts__c', type: 'choices', choices: [{ value: 'A', title: 'A' }] }, { name: 'Free__c', title: 'Free__c', type: 'text' },
      { name: 'Count__c', title: 'Count__c', type: 'integer' }, { name: 'Paid__c', title: 'Paid__c', type: 'decimal', isAmount: true }, { name: 'Yes__c', title: 'Yes__c', type: 'boolean' }, { name: 'Once__c', title: 'Once__c', type: 'date' }, { name: 'At__c', title: 'At__c', type: 'date-time' },
      { name: 'Id', title: 'Id', type: 'record', isFixed: true }, { name: 'Name', title: 'Name', type: 'text', most: 80, isNeeded: true }, { name: 'OwnerId', title: 'OwnerId', type: 'record' }, { name: 'Place', title: 'Place', type: 'other' },
    ],
  })
  for (const kind of ['../x', 'a b', '', '1x', "x'"]) await expect(FIELDS.of(kind, parts({}))).rejects.toThrow(BadInput)
})
