/** A class such as PROTECTED on its whole way through the real program (GRD-3): what a case with it gives to models, to systems and to people. */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { type ClassesWorld, openClassesWorld, protectedLetter, SECRET } from './classes-world.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)
let w: ClassesWorld
beforeAll(async () => void (w = await openClassesWorld()))
afterAll(() => w?.stop())
beforeEach(() => {
  w.ownAsked.length = w.vendorAsked.length = 0
})

const stateOf = async (run: string, who = w.people.cara) => (await w.ask('GET', `/runs/${run}`, undefined, who)).body.state
const waits = (run: string, who = w.people.cara) => until('a person is asked', async () => (await stateOf(run, who)) === 'waiting')
const ends = async (run: string) => {
  await until('the run is over', async () => ['done', 'failed', 'canceled'].includes(await stateOf(run)))
  return (await w.ask('GET', `/runs/${run}`, undefined, w.people.cara)).body
}

test('a text without a class goes on as before', async () => {
  const run = await w.start('C-1', 'Good morning. Where is my parcel? Omar Haddad')
  await waits(run, w.people.otto)
  expect([w.vendorAsked.length > 0, w.ownAsked.length]).toEqual([true, 0])
  expect((await w.ask('GET', `/runs/${run}/class`)).body).toMatchObject({ class: null, why: [], files: [], changes: [], mayChange: true })
  expect((await w.events(run)).map(({ type }) => type)).not.toContain('case.classed')
})

test('a letter with the marking PROTECTED is read by the model of the own machine alone, and a case officer alone sees the case', async () => {
  const run = await w.start('C-2', protectedLetter())
  const end = await ends(run)
  // the letter may not go to the post office, so nobody is asked for a yes to it
  expect(end).toMatchObject({ state: 'failed', error: { code: 'not_for_class', step: 'send' } })
  expect(w.post.times).toBe(0)
  expect(w.vendorAsked).toEqual([])
  expect(JSON.stringify(w.ownAsked)).toContain(SECRET)
  expect((await w.ask('GET', `/runs/${run}/class`, undefined, w.people.cara)).body).toMatchObject({
    class: { id: 'protected', name: 'PROTECTED' }, needs: { connections: ['own-au'], systems: [], roles: ['case-officer'] }, why: [{ class: { id: 'protected' }, because: 'text' }],
  })
  // for everybody else there is no such run, whatever they ask for
  for (const path of ['', '/events', '/class', '/files', '/agents', '/times', '/picture', '/check'])
    for (const who of [w.people.otto, w.people.aida, w.people.ada]) expect([path, (await w.ask('GET', `/runs/${run}${path}`, undefined, who)).status]).toEqual([path, 404])
  expect((await w.ask('GET', '/runs', undefined, w.people.otto)).body.runs.map(({ id }: { id: string }) => id)).not.toContain(run)
  expect((await w.ask('GET', '/runs', undefined, w.people.cara)).body.runs.map(({ id }: { id: string }) => id)).toContain(run)
  const events = await w.events(run)
  expect(events.filter(({ type }) => type === 'case.classed')).toMatchObject([{ class: 'protected', before: null, because: 'text' }])
})
