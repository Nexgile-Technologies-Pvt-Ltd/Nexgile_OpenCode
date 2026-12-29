/**
 * Two packages in the running program (FLW-5, #2066), over HTTP: the record of a flow that calls one of another package, from both sides, what the cost
 * page says of it, and what somebody hears who changes a release that others use. What the calls do is tested in packages/agent-runtime/src/others.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'
import { beginOffer, FOR_EMPLOYEES, installOffice, OfficesWorld, officesIn, type Office } from './two-packages.ts'

setDefaultTimeout(60_000)

const world = new OfficesWorld()
let t: TestInstallation
let program: Program
let ids: Record<Office, string>
let olga: TestCaller
let bob: TestCaller
let mia: TestCaller
let sven: TestCaller
/** A run that called the other package and is over, and the run that it called. */
let offer: any
let check: any

const at = (path: string, area = 'finance') => `/api/v1/areas/${area}${path}`
const get = (who: TestCaller, path: string, area?: string) => call(program, who, 'GET', at(path, area))
async function ended(runId: string): Promise<any> {
  let run: any
  await until(`the run ${runId} is over`, async () => ['done', 'failed', 'cancelled', 'rejected'].includes((run = (await get(olga, `/runs/${runId}`)).body).state))
  return run
}

beforeAll(async () => {
  t = await createInstallation(world.settings)
  program = await t.start({ fetch: world.fetch })
  ids = await officesIn(program, FOR_EMPLOYEES)
  olga = await addPerson(program, 'Olga', { finance: ['operator'] })
  bob = await addPerson(program, 'Bob', { finance: ['builder'] })
  mia = await addPerson(program, 'Mia', { finance: ['employee'] })
  sven = await addPerson(program, 'Sven', { sales: ['administrator', 'operator', 'builder', 'auditor'] })
  offer = await ended(await beginOffer(program, bob, 'E-1'))
  check = await ended(offer.children.find(({ workflow }: { workflow: string }) => workflow === 'check-customer').id)
})
afterAll(async () => {
  await t?.drop()
  await world.stop()
})

describe('the record', () => {
  test('of the run that calls says which releases it uses, and leads to the runs of the other package', () => {
    expect(offer).toMatchObject({
      state: 'done', package: 'new-offer', parentRunId: null,
      others: { uses: [{ package: 'credit-check', range: '^3.2', version: '3.2.0', problem: null }], calledBy: null },
      children: [
        { package: 'credit-check', workflow: 'check-customer', state: 'done', step: 'check-customer', subject: 'C-1' },
        { package: 'credit-check', workflow: 'ask:credit-expert', state: 'done', step: 'write/credit-check.credit-expert/1' },
      ],
      names: { others: { 'credit-check': { title: 'Credit check', workflows: { 'check-customer': 'Check the customer' }, agents: { 'credit-expert': 'Knows how a customer pays' } } } },
    })
  })

  test('of the run that was called says who has started it, in the same case and with its own release', async () => {
    expect(check).toMatchObject({
      state: 'done', package: 'credit-check', parentRunId: offer.id, caseKey: offer.caseKey, release: { version: '3.2.0' },
      others: { uses: [], calledBy: { package: 'new-offer', version: '1.0.0', agent: null } }, names: { others: { 'new-offer': { title: 'An offer for an enquiry', workflows: { 'new-offer': 'Write an offer' } } } },
    })
    const answer = await ended(offer.children[1].id)
    expect(answer.others.calledBy).toEqual({ package: 'new-offer', version: '1.0.0', agent: 'writer' })
  })

  test('says nothing of others for a run of a package that works alone', async () => {
    const { body } = await call(program, olga, 'POST', at('/workflows/check-customer/runs'), { input: { customerId: 'C-2', amount: '10.00' } })
    const alone = await ended(body.runId)
    expect(alone.state).toBe('done')
    expect(alone).not.toHaveProperty('others')
    expect(alone.names).not.toHaveProperty('others')
  })

  test('has the agents of both packages in one tree, each with its own cost', async () => {
    const { asked } = (await get(bob, `/runs/${offer.id}/agents`)).body
    const names = new Map(asked.map((one: any) => [one.id, `${one.package} ${one.agent ?? one.workflow}`]))
    expect(asked.map((one: any) => [names.get(one.askedBy) ?? null, names.get(one.id), one.kind, one.calls])).toEqual([
      [null, 'new-offer new-offer', 'workflow', 0],
      ['new-offer new-offer', 'credit-check check-customer', 'workflow', 0],
      ['credit-check check-customer', 'credit-check credit-expert', 'agent', 2],
      ['credit-check credit-expert', 'credit-check payment-reader', 'helper', 2],
      ['new-offer new-offer', 'new-offer writer', 'agent', 2],
      ['new-offer writer', 'credit-check credit-expert', 'helper', 2],
      ['credit-check credit-expert', 'credit-check payment-reader', 'helper', 2],
    ])
  })
})

describe('the cost page', () => {
  test('has the use of a call at both packages, and once in the total', async () => {
    let report: any
    // two calls of a model for each agent that was asked: one offer, and the check that somebody began by hand
    await until('the runs are counted', async () => (report = (await get(bob, '/usage?by=package')).body).total?.calls === 14)
    const [credit, sales] = ['credit-check', 'new-offer'].map((name) => report.lines.find((line: any) => line.package === name))
    expect(report.lines).toHaveLength(2)
    expect(credit).toMatchObject({ calls: 12, runs: 3, across: { title: 'Credit check', inOthers: { costUsd: '0', runs: 0 }, others: [], forOthers: { costUsd: '0.03', runs: 2 }, calledBy: [{ package: 'new-offer', title: 'An offer for an enquiry', costUsd: '0.03', runs: 2 }] } })
    expect(sales).toMatchObject({ calls: 2, runs: 1, costUsd: '0.0075', across: { title: 'An offer for an enquiry', inOthers: { costUsd: '0.03', runs: 2 }, others: [{ package: 'credit-check', costUsd: '0.03', runs: 2 }], forOthers: { costUsd: '0', runs: 0 }, calledBy: [] } })
    expect(report.total).toMatchObject({ costUsd: '0.0525', runs: 4 })
  })

  test('says the same in the file for finance', async () => {
    const answer = await fetch(`${program.url}${at('/usage?by=package&format=csv')}`, { headers: bob.headers })
    const [head, ...lines] = (await answer.text()).trim().split('\r\n').map((line) => line.split(','))
    const column = (name: string) => lines.map((line) => line[head!.indexOf(name)])
    expect(column('package')).toEqual(['credit-check', 'new-offer'])
    expect(column('cost_usd_in_others').map(Number)).toEqual([0, 0.03])
    expect(column('cost_usd_for_others').map(Number)).toEqual([0.03, 0])
  })
})

describe('whoever has only a role that a package names', () => {
  test('sees that their case went on in the other package, and nothing that was read or said there', async () => {
    const runId = await beginOffer(program, mia, 'E-2', { total: '2.00' })
    const whole = await ended(runId)
    const mine = (await get(mia, `/runs/${runId}`)).body
    expect(mine).toMatchObject({ state: 'done', values: 'own', others: { uses: [{ version: '3.2.0' }] } })
    for (const { id } of whole.children) {
      expect((await get(mia, `/runs/${id}`)).body).toMatchObject({ state: 'done', package: 'credit-check' })
      const [theirs, hers] = await Promise.all([olga, mia].map(async (who) => JSON.stringify((await get(who, `/runs/${id}/events`)).body)))
      for (const word of ['Nearly all bills were paid in time.', 'P-1', 'One bill of two came late.']) expect([word, theirs!.includes(word), hers!.includes(word)]).toEqual([word, true, false])
    }
  })

  test('sees nothing of the runs of others', async () => {
    for (const path of ['', '/events', '/agents']) {
      for (const id of [offer.id, check.id]) expect((await get(mia, `/runs/${id}${path}`)).status).toBe(404)
    }
  })
})

describe('whoever changes a release that others use', () => {
  const install = (version: string, change: object = {}) => installOffice(program, 'credit-check', version, change)
  const change = (who: TestCaller, release: string, what: string, body: object = {}, area?: string) => call(program, who, 'POST', at(`/releases/${release}/${what}`, area), { reason: 'For a test', ...body })

  test('hears from the page of the release who uses it, and what it uses', async () => {
    const { releases } = (await get(olga, '/releases')).body
    const credit = (await get(olga, `/releases/${ids['credit-check']}`)).body
    expect(releases.find((one: any) => one.id === ids['credit-check'])).toMatchObject({ version: '3.2.0', isActive: true })
    expect(credit).toMatchObject({ usedBy: [{ package: 'new-offer', range: '^3.2' }], uses: [] })
    const offers = (await get(olga, `/releases/${ids['new-offer']}`)).body
    expect(offers).toMatchObject({ usedBy: [], uses: [{ package: 'credit-check', range: '^3.2' }] })
  })

  test('is refused with the names of those who would break, and changes nothing', async () => {
    const broken = await install('3.3.0', { change: { 'workflows/check-customer.yaml': ['  onAccount: ${steps.answer.output.onAccount}\n', ''] } })
    const refused = await change(olga, broken, 'activate')
    expect(refused).toMatchObject({ status: 409, body: { error: { reason: 'breaks_others', fields: [{ field: 'new-offer', message: expect.stringContaining('"onAccount" is needed') }] } } })
    expect((await get(olga, `/releases/${ids['credit-check']}`)).body.isActive).toBe(true)
  })

  test('has to confirm that nobody can call it any more', async () => {
    const refused = await change(olga, ids['credit-check'], 'retire')
    expect(refused).toMatchObject({ status: 409, body: { error: { reason: 'used_by_others', message: expect.stringContaining('new-offer 1.0.0'), fields: [{ field: 'new-offer' }] } } })
    expect(await change(olga, ids['credit-check'], 'retire', { isConfirmed: true })).toMatchObject({ status: 200, body: { release: { state: 'retired' } } })
    // the step that needs it fails, and says why without a word of the case
    const run = await ended(await beginOffer(program, bob, 'E-3'))
    expect(run).toMatchObject({ state: 'failed', error: { code: 'other_missing', step: 'check-customer' }, others: { uses: [{ package: 'credit-check', version: null }] } })
    expect((await change(olga, ids['credit-check'], 'activate')).status).toBe(200)
    expect((await ended(await beginOffer(program, bob, 'E-4'))).state).toBe('done')
  })

  test('needs the role for it in this area, and a body that is right', async () => {
    const key = await addKey(program, 'finance', 'auditor')
    for (const [who, area, status] of [[bob, 'finance', 403], [mia, 'finance', 403], [key, 'finance', 403], [sven, 'finance', 404], [sven, 'sales', 404]] as const) {
      for (const what of ['activate', 'retire']) expect([who.id, area, what, (await change(who, ids['credit-check'], what, { isConfirmed: true }, area)).status]).toEqual([who.id, area, what, status])
    }
    for (const body of [{ isConfirmed: 'yes' }, { isConfirmed: true, others: [] }, { reason: '' }]) expect((await change(olga, ids['credit-check'], 'retire', body)).status).toBe(400)
    expect((await get(olga, `/releases/${ids['credit-check']}`)).body.isActive).toBe(true)
    expect((await get(sven, `/runs/${offer.id}`, 'sales')).status).toBe(404)
    expect((await get(sven, `/runs/${offer.id}`)).status).toBe(404)
  })
})
