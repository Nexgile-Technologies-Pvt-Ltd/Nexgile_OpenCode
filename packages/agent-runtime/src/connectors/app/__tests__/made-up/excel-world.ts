/** Workbooks at the made-up Microsoft 365 for the tests of the actions for Excel (ACT-1): what a colleague puts there, what Excel holds then, and a session that ends. */
import { expect, test } from 'bun:test'
import { readWorkbook, type Chart } from '../../../../../../../infra/dev/fake-apps/microsoft/xlsx.ts'
import type { Json, JsonObject } from '../../../../contracts/index.ts'
import { microsoftWorld } from './microsoft-world.ts'

export function excelWorld() {
  const w = microsoftWorld()
  const FILE = 'Budget.xlsx'
  const callAt = async (method: string, path: string, body?: Json, file = FILE) => w.graph.call(await w.graph.asPerson('mia', 'Files.ReadWrite'), method, `/me/drive/root:/${file}:/workbook/${path}`, body as never)
  const world = Object.assign(w, {
    FILE,
    /** A colleague puts a workbook there. */
    book: (sheets: JsonObject, more: JsonObject = {}): Promise<any> => w.tell('workbook', { in: 'mia', path: FILE, sheets, ...more }),
    /** What Excel holds over there, with a person's own right. */
    async raw(sheet: string, cells: string, what = 'values', file = FILE): Promise<any[][]> {
      const answer = await callAt('GET', `worksheets/${encodeURIComponent(sheet)}/range(address='${cells}')`, undefined, file)
      if (answer.status !== 200) throw new Error(JSON.stringify(answer.body))
      return answer.body[what]
    },
    /** A colleague works in it. */
    async theirs(method: string, path: string, body?: JsonObject): Promise<any> {
      const answer = await callAt(method, path, body)
      expect({ path, isDone: answer.status < 300, said: answer.status < 300 ? null : answer.body }).toEqual({ path, isDone: true, said: null })
      return answer.body
    },
    get: async (path: string, file = FILE): Promise<any> => (await callAt('GET', path, undefined, file)).body,
    /** The charts as they stand in the file: Excel tells neither the kind nor the cells of one. */
    async charts(): Promise<Record<string, Omit<Chart, 'id' | 'names'> & { series: Record<number, string> }>> {
      const answer = await w.graph.call(await w.graph.asPerson('mia', 'Files.ReadWrite'), 'GET', `/me/drive/root:/${FILE}:/content`)
      const bytes = new Uint8Array(await (await fetch(answer.headers.get('location')!)).arrayBuffer())
      return Object.fromEntries((readWorkbook(bytes)?.sheets ?? []).flatMap((sheet) => (sheet.charts ?? []).map(({ id: _, names, ...chart }) => [`${sheet.name}, ${chart.name}`, { ...chart, series: Object.fromEntries(names) }])))
    },
    writes: (sheet: string, cell: string, value: Json) => world.theirs('PATCH', `worksheets/${encodeURIComponent(sheet)}/range(address='${cell}')`, { values: [[value]] }),
    /** Takes an action back as the gateway does it: each field of the undo from the answer, and else from the input. */
    async undone(action: string, input: JsonObject, given: Json, how: 'done' | 'ask' = 'done'): Promise<any> {
      const undo = w.app.actions[action]!.undo!
      const [names, output] = [Object.keys((w.app.actions[undo]!.input as any).properties), given as JsonObject]
      return w[how](undo, Object.fromEntries(names.flatMap((name) => { const value = Object.hasOwn(output, name) ? output[name] : input[name]; return value === undefined ? [] : [[name, value]] })))
    },
    /** What an agent reads: `C5: number 1200`. */
    async cells(range: string, more: JsonObject = {}): Promise<string[]> {
      return (await w.out('read-cells', { file: FILE, range, ...more })).flatMap(({ cells }: any) => cells.map(({ cell, ...rest }: any) => `${cell}: ${Object.entries(rest).map(([kind, value]) => `${kind} ${value}`).join(', ')}`))
    },
    /** Does it once for each request of it, and each time the session ends before that one: with what it had changed, or without. */
    async inLostSessions(action: string, setUp: () => Promise<JsonObject>, check: (output: any, where: string) => Promise<void> | void): Promise<number> {
      let runs = 0
      for (const keep of [true, false]) {
        for (let after = 0; ; after++) {
          const input = await setUp()
          await w.tell('excel', { end_sessions: after, keep })
          w.asked.length = 0
          const { output } = await w.done(action, input)
          const isLost = w.asked.filter((one) => one.endsWith('/createSession')).length > 1
          if (!isLost && after > 1) break
          runs++
          await check(output, `${action}, the session ends after ${after} requests, ${keep ? 'its changes stay' : 'its changes are lost too'}`)
        }
      }
      return runs
    },
    /** Each case gives the same answer and leaves the same behind (`looks`), wherever its line breaks and wherever the session of Excel ends. */
    everywhere(cases: ReadonlyArray<readonly [action: string, input: JsonObject, sheets: JsonObject]>, looks: () => Promise<Json>, least: readonly [broken: number, lost: number] = [6, 4]): void {
      for (const [at, [action, input, sheets]] of cases.entries()) {
        test(`${action} (${at + 1}): wherever the line breaks, and wherever the session ends`, async () => {
          await world.book(sheets)
          const { output } = await w.done(action, input)
          const right = await looks()
          const setUp = async () => { await world.book(sheets); return input }
          const check = async (its: JsonObject, where: string) => { expect({ where, output: its, looks: await looks() }).toEqual({ where, output: output as JsonObject, looks: right }) }
          const [broken, lost] = [await w.broken(action, setUp, check), await world.inLostSessions(action, setUp, check)]
          expect([broken >= least[0], lost >= least[1]]).toEqual([true, true])
        }, 60_000)
      }
    },
    /** What a person sees before they say yes. */
    shown: async (action: string, input: JsonObject): Promise<any> => ((await w.connector.shows!(w.callOf(action, input).call)) as any).output,
    says: async (action: string, input: JsonObject, words: string, kind = 'not_sent') => {
      const outcome = (await w.ask(action, { file: FILE, ...input })) as any
      expect({ action, input, kind: outcome.kind, message: outcome.message }).toEqual({ action, input, kind, message: expect.stringContaining(words) })
    },
    changes: () => w.asked.filter((one) => !one.startsWith('GET') && !/\/(create|close)Session$/.test(one)),
  })
  return world
}
