/** The release that the Runtime makes for a schedule that calls a web address (STP-6, #2174). */
import { describe, expect, test } from 'bun:test'
import { openByDigest } from '../../releases/index.ts'
import { CALL_PACKAGE, CALL_WORKFLOW, type CallWay } from '../call.ts'
import { archiveOfCall, asCalled, releaseOfCall } from '../call-release.ts'

const WRITES: CallWay = { connection: 'stock', changes: true, within: 30, keyHeader: null }

describe('the release of a call', () => {
  for (const way of [WRITES, { ...WRITES, keyHeader: 'Idempotency-Key' }, { ...WRITES, changes: false }, { ...WRITES, within: 300, connection: 'a'.repeat(63) }]) {
    test(`can be opened like every other one: ${JSON.stringify(way).slice(0, 90)}`, async () => {
      const { statement, digest } = releaseOfCall(way)
      const call = archiveOfCall(JSON.parse(JSON.stringify(statement)), digest)!
      expect(call.way).toEqual(way)
      const opened = await openByDigest(call.archive)
      if (!opened.ok) throw new Error(opened.message)
      const model = asCalled(opened.model, call.way)
      expect([model.manifest.name, Object.keys(model.workflows), Object.keys(model.connections!.connections)]).toEqual([CALL_PACKAGE, [CALL_WORKFLOW], [way.connection]])
      expect(way.changes ? model.actions.call : model.reads.call).toMatchObject({ connection: way.connection, call: { plain: { within: way.within } } })
    })
  }

  test('is the same one for all schedules with the same connection, longest time and key, and another one else', () => {
    expect(releaseOfCall({ ...WRITES })).toBe(releaseOfCall(WRITES))
    const others = [{ connection: 'other' }, { changes: false }, { within: 31 }, { keyHeader: 'X-Key' }].map((more) => releaseOfCall({ ...WRITES, ...more }).digest)
    expect(new Set([releaseOfCall(WRITES).digest, ...others]).size).toBe(5)
  })

  test('is not opened when its row was changed', () => {
    const { statement, digest } = releaseOfCall(WRITES)
    const { way, files } = JSON.parse(JSON.stringify(statement)) as { way: CallWay; files: Record<string, string> }
    expect(archiveOfCall({ way: { ...way, connection: 'payroll' }, files }, digest)).toBeNull()
    expect(archiveOfCall({ way, files: { ...files, 'policies/call.cedar': '' } }, digest)).toBeNull()
  })
})
