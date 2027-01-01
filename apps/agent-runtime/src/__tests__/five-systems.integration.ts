/**
 * The walk over the whole of ACT (#2115) as a test: one complaint goes through mail, Excel, Jira, Confluence and Teams, and each step is taken back in the
 * order of the run. Each test looks into the systems themselves afterwards: what is left there is what stood there before.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { type FiveSystems, openFiveSystems, STEPS } from './five-systems.ts'
import { until } from './test-runs.ts'

const AREA = '/api/v1/areas/finance'
let five: FiveSystems
beforeAll(async () => void (five = await openFiveSystems()), 60_000)
afterAll(() => five?.world.drop())

type Attempt = { id: string; action: string; state: string }
const owner = () => five.world.t.owner
const attempts = async (run: string): Promise<Attempt[]> => (await owner()`select id, action, state from action_attempts where run_id = ${run} order by id`) as never
const undo = async (id: string): Promise<any> => (await five.world.ask(five.otto, 'POST', `${AREA}/actions/${id}/undo`)).body

/** The start looks for new mails now, and not only a minute later. Gives the run of the mail. */
async function comes(subject: string, ends: 'done' | 'failed' = 'done', text = 'The parcel is late.'): Promise<string> {
  await until('the start knows which mails were there before', async () => ((await owner()`select 1 from app_starts where remembered is not null or next_at is not null`) as unknown[]).length > 0, 20_000)
  await five.mail(subject, text)
  await owner()`update app_starts set next_at = now()`
  let run: any
  await until(`the run of "${subject}"`, async () => {
    const [found] = (await owner()`select r.id, r.state, r.error from runs r where r.input ->> 'subject' = ${subject}`) as any[]
    return ['done', 'failed'].includes((run = found)?.state)
  }, 60_000)
  expect([run.state, ends === 'done' ? run.error : null]).toEqual([ends, null])
  return run.id
}
/** The next answer of this system to such a call gets lost on its way. Says whether that has happened. */
function loses(service: 'microsoft' | 'jira' | 'confluence', method: string, path?: string): () => boolean {
  const { id } = five.world.apps.fault({ fault: 'lost_answer', service, method, ...(path !== undefined && { path }) })
  return () => !five.world.apps.waitingFaults().some((one) => one.id === id)
}

test('a complaint by mail is in all four systems, each step is taken back in the order of the run, and what stood there before is left', async () => {
  const before = await five.looks()
  const run = await comes('Complaint about parcel 17')
  const there = await five.looks()
  const issue = there.jira.find((one) => one.endsWith('Complaint about parcel 17'))!.split(' ')[0]!
  expect(there).toEqual({
    excel: [...before.excel, 'editor@acme.test', 'Complaint about parcel 17'],
    jira: [...before.jira, `${issue} Complaint about parcel 17`].sort(),
    confluence: [...before.confluence, 'OPS Complaint about parcel 17'].sort(),
    teams: [...before.teams, `${issue} is open for: Complaint about parcel 17`],
  })
  const all = await attempts(run)
  expect(all.map(({ action, state }) => [action, state])).toEqual(STEPS.map((step) => [step, 'done']))
  const systems = ['excel', 'jira', 'confluence', 'teams'] as const
  for (const [n, { id }] of all.entries()) {
    expect(await undo(id)).toMatchObject({ outcome: 'done', problem: null, action: { undone: { state: 'done' } } })
    const left = await five.looks()
    // only this one is as before, and nothing else has moved
    for (const [at, system] of systems.entries()) expect([system, left[system]]).toEqual([system, at <= n ? before[system] : there[system]])
  }
  // a second time takes nothing else away
  for (const { id } of all) expect((await undo(id)).outcome).not.toBe('done')
  expect(await five.looks()).toEqual(before)
}, 120_000)

test('every answer gets lost on its way, of the work and of taking it back: each thing is there once, and gone afterwards', async () => {
  const before = await five.looks()
  const lost = [loses('microsoft', 'POST', '/rows'), loses('jira', 'POST', '/issue'), loses('confluence', 'POST', '/pages'), loses('microsoft', 'POST', '/replies')]
  const run = await comes('Complaint without answers')
  expect(lost.map((isLost) => isLost())).toEqual([true, true, true, true])
  const there = await five.looks()
  for (const [system, times] of Object.entries({ excel: 1, jira: 1, confluence: 1, teams: 1 })) expect([system, there[system as 'excel'].filter((one) => one.includes('without answers')).length]).toEqual([system, times])
  const all = await attempts(run)
  const back = [loses('microsoft', 'DELETE', '/rows'), loses('jira', 'DELETE'), loses('confluence', 'DELETE'), loses('microsoft', 'POST', '/softDelete')]
  // somebody may take them back from the last one to the first one just as well
  for (const { id } of [...all].reverse()) expect((await undo(id)).outcome).toBe('done')
  expect(back.map((isLost) => isLost())).toEqual([true, true, true, true])
  expect(await five.looks()).toEqual(before)
}, 180_000)

test('Confluence is down: the case ends there, nobody in Teams hears of it, and what was done before can be taken back', async () => {
  const before = await five.looks()
  five.world.apps.fault({ fault: 'error_500', service: 'confluence', times: 1_000 })
  const run = await comes('Complaint in the storm', 'failed')
  five.world.apps.clearFaults()
  const there = await five.looks()
  expect(there.confluence).toEqual(before.confluence)
  expect(there.teams).toEqual(before.teams)
  const done = (await attempts(run)).filter(({ state }) => state === 'done')
  expect(done.map(({ action }) => action)).toEqual(['note', 'ticket'])
  for (const { id } of done) expect((await undo(id)).outcome).toBe('done')
  expect(await five.looks()).toEqual(before)
}, 180_000)

test('somebody goes on with the row in Excel: it stays, the answer says why, and the other three can be taken back all the same', async () => {
  const before = await five.looks()
  const run = await comes('Complaint that goes on')
  const [note, ...others] = await attempts(run)
  await five.changes('Complaint that goes on', 'Complaint that goes on, paid on Monday')
  const said = await undo(note!.id)
  expect(said.outcome).not.toBe('done')
  expect(JSON.stringify(said)).toContain('changed')
  for (const { id } of others) expect((await undo(id)).outcome).toBe('done')
  expect(await five.looks()).toEqual({ ...before, excel: [...before.excel, 'editor@acme.test', 'Complaint that goes on, paid on Monday'] })
}, 120_000)

test('whoever may only look, and whoever is of another area, takes nothing back', async () => {
  const run = await comes('Complaint for others')
  const there = await five.looks()
  const { browser: mia } = await five.world.openAs('mia', '/sign-in')
  for (const { id } of await attempts(run)) expect([403, 404]).toContain((await five.world.ask(mia, 'POST', `${AREA}/actions/${id}/undo`)).status)
  expect(await five.looks()).toEqual(there)
}, 120_000)
