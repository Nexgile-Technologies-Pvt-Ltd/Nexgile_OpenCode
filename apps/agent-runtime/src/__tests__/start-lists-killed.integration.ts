/**
 * For each line of a table a run begins (#2215), while three programs on one database are killed again and again at places that nobody chose: each line has one run, in the
 * order that somebody gave, and a list that somebody stops in the middle of it begins nothing any more. docs/agents/start-lists.md is the page.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { type AskedShop, askedShop, DONE, flow, ORDER, PAYS } from './asked-shop.ts'
import { call } from './callers.ts'
import { FallingPrograms, untilSame } from './falling-programs.ts'
import { killAll } from './own-process.ts'

setDefaultTimeout(600_000)

const FALLS = Number(process.env.FALLS ?? 20)
const LISTS = 3
const LINES = 60

let w: AskedShop
let settings = ''
const falls = new FallingPrograms(() => w.t, () => settings)

beforeAll(async () => {
  w = await askedShop({ ...PAYS, ...flow('takes', { input: ORDER, steps: DONE }) }, { features: ['start_lists', 'runs'] })
  const { port } = new URL(w.program.url)
  settings = w.settingsText.replace(`listen: 127.0.0.1:${port}`, 'listen: 127.0.0.1:0')
  await w.program.stop()
}, 120_000)
afterAll(async () => {
  killAll()
  await w?.drop()
})

const api = async (what: string, method: string, path: string, body?: unknown): Promise<any> => {
  let found: any
  await falls.again(what, async (url) => {
    const answer = await call({ url } as AskedShop['program'], w.olga, method, `/api/v1/areas/finance/${path}`, body)
    found = answer.body
    return answer
  })
  return found
}
const rows = async (sql: string): Promise<unknown[]> => [...(await w.t.owner.unsafe(sql).values())]
/** Nobody waits a minute in a test until another program may take the list that a killed one has held. */
const soon = async (done: () => boolean): Promise<void> => {
  for (; !done(); await Bun.sleep(1_500)) await w.t.owner`update start_lists set taken_until = now(), next_at = least(next_at, now()) where taken_until is not null`
}

test(`${LISTS} lists of ${LINES} lines: each line has one run, whoever is killed where`, async () => {
  const lists = Array.from({ length: LISTS }, (_, n) => ({
    id: crypto.randomUUID(), name: `List ${n}`, start: 'orders.takes.by-hand', columns: ['order'], lines: Array.from({ length: LINES }, (_, line) => ({ line: line + 2, cells: [`L${n}-${String(line).padStart(3, '0')}`] })),
  }))
  let isDone = false
  const count = await falls.while([(async () => {
    await Promise.all(lists.map((list) => api('a list', 'POST', 'start-lists', list)))
    await untilSame('each list is through', () => rows(`select state, why, count(*)::int from start_lists group by 1, 2`), [['over', null, LISTS]], 240_000)
    isDone = true
  })(), soon(() => isDone)], FALLS, () => 300 + Math.random() * 1_500)
  console.log(`[start lists] ${count} falls`)
  expect(await rows(`select state, count(*)::int, count(distinct run_id)::int, count(input)::int from start_list_lines group by 1`)).toEqual([['begun', LISTS * LINES, LISTS * LINES, 0]])
  await untilSame('each run is done', () => rows(`select r.state, count(*)::int, count(distinct c.key)::int from runs r join cases c on c.area_id = r.area_id and c.id = r.case_id where r.workflow = 'takes' group by 1`), [['done', LISTS * LINES, LISTS * LINES]])
  // no run that no line knows, and each case has the value of its own line
  expect(await rows(`select count(*)::int from runs r where r.workflow = 'takes' and not exists (select 1 from start_list_lines l where l.area_id = r.area_id and l.run_id = r.id)`)).toEqual([[0]])
  expect(await rows(`
    select count(*)::int from start_list_lines l join start_lists k on k.area_id = l.area_id and k.id = l.list_id join runs r on r.area_id = l.area_id and r.id = l.run_id join cases c on c.area_id = r.area_id and c.id = r.case_id
    where c.key <> 'L' || substring(k.name from 6) || '-' || lpad((l.line - 2)::text, 3, '0')`)).toEqual([[0]])
  // begun and ended once each, however often somebody asked
  expect(await rows(`select type, count(*)::int from area_events where type like 'start_list.%' group by 1 order by 1`)).toEqual([['start_list.begun', LISTS], ['start_list.ended', LISTS]])
})

test('a list that somebody stops while it begins: its lines are begun or left out, and nothing begins after it', async () => {
  const id = crypto.randomUUID()
  let isDone = false
  await falls.while([(async () => {
    await api('a list', 'POST', 'start-lists', { id, name: 'Stopped', start: 'orders.takes.by-hand', columns: ['order'], lines: Array.from({ length: 200 }, (_, line) => ({ line: line + 2, cells: [`S-${line}`] })) })
    while (((await rows(`select count(*)::int from start_list_lines where list_id = '${id}' and state = 'begun'`)) as number[][])[0]![0]! < 20) await Bun.sleep(200)
    expect(await api('the stop', 'POST', `start-lists/${id}/stop`)).toMatchObject({ state: 'over', why: 'stopped' })
    isDone = true
  })(), soon(() => isDone)], 6, () => 500 + Math.random() * 2_000)
  const states = (await rows(`select state, count(*)::int from start_list_lines where list_id = '${id}' group by 1 order by 1`)) as Array<[string, number]>
  expect(states.map(([state]) => state)).toEqual(['begun', 'left_out'])
  expect(states.reduce((sum, [, n]) => sum + n, 0)).toBe(200)
  expect(await rows(`select count(*)::int from cases where key like 'S-%'`)).toEqual([[states[0]![1]]])
})
