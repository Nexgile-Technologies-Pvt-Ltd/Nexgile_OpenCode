import { expect, test } from 'bun:test'
import type { ClosedProcess } from '../../match/index.ts'
import { DIFFER_PROCESS, differClosed, Looking, type ToLook, WaitingRows } from '../index.ts'

const heard = { err: '' }
/** The walls are those of `own-process` of the agent Runtime, which this package does not import. Here it is only started. */
const own: ClosedProcess = {
  async run(bytes, { signal } = {}) {
    const child = Bun.spawn([process.execPath, DIFFER_PROCESS.child], { stdin: bytes, stdout: 'pipe', stderr: 'pipe', env: {}, signal })
    const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
    heard.err = err
    return code === 0 ? { ok: true, said: out } : { ok: false, why: 'broken' }
  },
}
const TEXT = { sort: 'text', currency: null, zone: null } as const
const part = (name: string) => ({ name, key: { at: [0], fields: ['no'], rule: { zeros: 'none' as const }, numbers: [] }, fields: [{ at: 1, held: TEXT, currencyAt: null }], changed: null, label: null })
const OF: ToLook = { parts: [part('crm'), part('erp')], fields: [{ name: 'name', leads: { part: 'crm' } }], list: { field: 'name', kinds: ['different'], most: 3 } }
const rows = (of: string, count: number) => Array.from({ length: count }, (_, at) => [String(at), at % 7 === 0 ? `${of} "${at}"\n\u2028'; --` : `Name ${at}`])
const waiting = (all: string[][]): WaitingRows => { const given = new WaitingRows(); for (let at = 0; at < all.length; at += 90) given.add(all.slice(at, at + 90)); return given }

test('the closed process says what the comparison itself says, and the rows are gone here', async () => {
  const [crm, erp] = [rows('crm', 1_000), rows('erp', 800)]
  const given = [waiting(crm), waiting(erp)]
  const answer = await differClosed(own, OF, given)
  const here = new Looking(OF)
  for (const row of crm) here.add(0, row)
  for (const row of erp) here.add(1, row)
  expect(answer).toEqual({ ok: true, looked: here.end() })
  expect(answer.ok && [answer.looked.fields[0]!.differ, answer.looked.list!.all, answer.looked.list!.items.length]).toEqual([115, 115, 3])
  expect(given.map(({ pieces, count, bytes }) => [pieces.length, count, bytes])).toEqual([[0, 0, 0], [0, 0, 0]])
  expect(heard.err).toBe('')
})
test('it is stopped, or breaks: the rows are gone all the same', async () => {
  const given = [waiting(rows('crm', 10)), waiting(rows('erp', 10))]
  expect(await differClosed({ run: async () => ({ ok: false, why: 'no_room' }) }, OF, given)).toEqual({ ok: false, why: 'no_room' })
  expect(given.every(({ pieces }) => pieces.length === 0)).toBe(true)
  const more = [waiting(rows('crm', 10))]
  await expect(differClosed({ run: async () => { throw new Error('stopped') } }, OF, more)).rejects.toThrow('stopped')
  expect(more[0]!.pieces).toEqual([])
})
