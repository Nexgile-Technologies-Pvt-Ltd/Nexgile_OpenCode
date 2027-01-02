/**
 * A file in a test that somebody still writes (END-5, #2215): on a server it is there with a part of its bytes, and SharePoint does not show it. And one that
 * somebody replaces as soon as it was fetched.
 */
import { expect, test } from 'bun:test'
import type { JsonObject, ToolCall, ToolConnector } from '@nexgile/agent-runtime/contracts'
import { TestStoredFileSchema } from '@nexgile/agent-spec/schema'
import { FaultLine } from '../faults.ts'
import { StoredFiles } from '../stored-files.ts'

const nobody = { kind: 'made-up', read: () => Promise.reject(new Error('no file')), write: () => Promise.reject(new Error('no file')), findWrite: async () => null } as unknown as ToolConnector
const text = { type: 'string' }
const call = (operation: JsonObject, outputSchema: JsonObject | null, more: Partial<ToolCall> = {}): ToolCall => ({
  areaId: 'bank', connection: 'bank', operation, input: {}, outputSchema, forPerson: 'mia', attemptId: null, key: null, expectVersion: null, timeoutMs: 20_000, ...more,
})
const list = (properties: JsonObject) => ({ type: 'array', items: { type: 'object', properties, required: Object.keys(properties) } })
const FILE = { type: 'object', properties: { file: { type: 'string', format: 'file' }, size: { type: 'integer' } }, required: ['file'] }

for (const kind of ['sftp', 'sharepoint'] as const) {
  test(`over ${kind}: it is whole from its time on, and not before`, async () => {
    let now = new Date('2027-01-04T08:00:00Z')
    const files = [{ name: 'payments.csv', folder: 'in', text: 'P-1;10.00\nP-2;20.00\n', whole_from: '2027-01-04T08:05:00Z' }, { name: 'old.csv', folder: 'in', text: 'P-0;1.00\n' }]
    for (const one of files) expect(TestStoredFileSchema.safeParse(one).error).toBeUndefined()
    const system = new StoredFiles({ kind, connection: 'bank', files, at: null, faults: new FaultLine(), now: () => now }).around(nobody)
    const names = async (properties: JsonObject) => {
      const outcome = await system.read(call({ files_in: 'in', limit: 10 }, list(properties)))
      if (outcome.kind !== 'done') throw new Error(JSON.stringify(outcome))
      return [(outcome.output as JsonObject[]).map(({ name, whole, size }) => [name, whole, size].filter((one) => one !== undefined).join(' ')).toSorted(), outcome.notes]
    }
    const fetched = () => system.read(call({ fetch: 'in/payments.csv' }, FILE))
    const isServer = kind === 'sftp'
    expect(await names({ name: text })).toEqual([['old.csv'], isServer ? ['Left out: "payments.csv" is still being written.'] : []])
    expect(await names({ name: text, whole: { type: 'boolean' }, size: { type: 'integer' } })).toEqual([isServer ? ['old.csv true 9', 'payments.csv false 10'] : ['old.csv true 9'], []])
    expect(await fetched()).toMatchObject(isServer ? { kind: 'refused', code: 'still_at_work', message: '"payments.csv" is still being written.' } : { kind: 'refused', code: 'not_found' })
    now = new Date('2027-01-04T08:05:00Z')
    expect(await names({ name: text })).toEqual([['old.csv', 'payments.csv'], []])
    expect(await fetched()).toMatchObject({ kind: 'done', output: { size: 20 } })
  })
  test(`over ${kind}: another one stands in its place as soon as it was fetched, once`, async () => {
    const file = { name: 'payments.csv', text: 'the first ones', replaced_by: 'the next ones' }
    expect(TestStoredFileSchema.safeParse(file).error).toBeUndefined()
    const system = new StoredFiles({ kind, connection: 'bank', files: [file], at: null, faults: new FaultLine(), now: () => new Date('2027-01-04T08:00:00Z') }).around(nobody)
    const size = async () => {
      const outcome = await system.read(call({ fetch: 'payments.csv' }, FILE))
      return outcome.kind === 'done' ? [(outcome.output as JsonObject).size, outcome.met?.map(({ mark }) => mark)] : outcome
    }
    const listed = await system.read(call({ files_in: '/', limit: 10 }, list({ size: { type: 'integer' } })))
    const [first, second, third] = [await size(), await size(), await size()] as Array<[number, string[]]>
    expect([listed.kind === 'done' && listed.output, first![0], second![0], third![0]]).toEqual([[{ size: 14 }], 14, 13, 13])
    expect([first![1].length, first![1][0] === second![1][0], second![1]]).toEqual([1, false, third![1]])
  })
}
