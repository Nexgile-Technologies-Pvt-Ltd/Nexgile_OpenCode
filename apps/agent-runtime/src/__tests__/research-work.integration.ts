/**
 * arXiv through two copies of the whole program (APP-3, #2148): they are one asker for it, so between two calls lie the three seconds that it asks for, whichever copy asks and
 * for whichever area. `ARXIV_CALLS=50` measures it over fifty calls, which takes three minutes.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { type FakeApps, startFakeApps } from '../../../../infra/dev/fake-apps.ts'
import { allDone, names } from './falling-programs.ts'
import { entry, filesOfOffice } from './google-office.ts'
import { ProgramsWithSystems, type SlowLine, slowLine } from './programs-with-systems.ts'

const CALLS = Number(process.env.ARXIV_CALLS ?? 12)
setDefaultTimeout(120_000 + CALLS * 6_000)
const TEXT = { type: 'string', maxLength: 100 }
const FILES = filesOfOffice(
  { arxiv: { kind: 'app', app: 'arxiv', title: 'arXiv', access: 'itself' } },
  entry('papers', { app: 'arxiv', values: {}, action: 'find-papers', title: 'Papers', takes: ['words'], limit: 5 }),
  ['workflows/look.yaml', JSON.stringify({
    id: 'look', title: 'Look something up', time_zone: 'Europe/Berlin', case: { key: '${input.name}' }, triggers: [{ id: 'by-hand', kind: 'manual' }], input: { type: 'object', properties: { name: TEXT }, required: ['name'] }, deadline: '1d',
    steps: [{ id: 'read', title: 'Ask arXiv', kind: 'read', read: 'papers', with: { words: '${input.name}' }, retry: { attempts: 5, wait: '1s' } }],
  })],
  ['tests/comes-back.yaml', JSON.stringify({ id: 'comes-back', title: 'It asks', workflow: 'look', input: { name: 'agents' }, must: true, expect: { state: 'done' } })],
)

let apps: FakeApps
let line: SlowLine
let programs: ProgramsWithSystems
beforeAll(async () => {
  apps = await startFakeApps({ port: 0 })
  line = slowLine(apps.url, () => false)
  programs = await ProgramsWithSystems.open(line, { arxiv: { settings: { sign_in: 'none' }, workflows: ['look'] } }, FILES)
}, 60_000)
afterAll(async () => {
  await programs?.drop()
  await line?.close()
  await apps?.stop()
})

test(`${CALLS} calls from two copies: never two at once, and never less than three seconds from one to the next`, async () => {
  await Promise.all([programs.start(), programs.start()])
  await apps.do('arxiv', 'begin_to_count', {})
  const began = performance.now()
  const cases = names('agents', CALLS)
  await Promise.all(cases.map((name) => programs.post('/workflows/look/runs', { input: { name } })))
  const states = await programs.whenOver(cases, 60_000 + CALLS * 5_000)
  expect(cases.map((name) => [name, states[name]])).toEqual(allDone(cases))
  const { questions } = apps.state('arxiv') as any
  const copies = (await programs.t.owner`select executor_id, count(*)::int as n from agent_engine_dbos.workflow_status group by executor_id`) as Array<{ executor_id: string; n: number }>
  console.log(`${questions.interface} calls of ${copies.length} copies in ${Math.round((performance.now() - began) / 1_000)} seconds, the shortest pause ${questions.least_pause_ms.interface} ms`)
  expect(questions.interface).toBeGreaterThanOrEqual(CALLS)
  expect(questions.least_pause_ms.interface).toBeGreaterThanOrEqual(3_000)
  // else one of them alone was tried
  expect(copies.length).toBeGreaterThanOrEqual(2)
  await programs.stopAll()
})
