/**
 * Back to an earlier version of the company map (CMP-7, docs/security/company-map.md: C1, C2, S1). It is an approval like any other, and after it every answer rests on the same words as then.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { from } from '../../__tests__/company-world.ts'
import { outdate } from '../../service.ts'
import { versionsWorld, type VersionsWorld } from './versions-world.ts'

const worlds: VersionsWorld[] = []
const world = async (tag: string) => { const m = await versionsWorld(tag); worlds.push(m); return m }
afterAll(async () => { for (const m of worlds) await m.w.close() }, 60_000)

describe('going back', () => {
  let m: VersionsWorld
  let then: string
  let counted: string[]
  beforeAll(async () => {
    m = await world('back')
    await m.source('CRM')
    await m.addApproved('object/invoice', { source: from('crm', 'crm.invoices') })
    await m.addApproved('object/customer', { source: from('crm', 'crm.customers') })
    await m.addApproved('number/turnover', { title: 'Turnover', source: from('crm') })
    await m.addApproved('number/orders', { title: 'Orders', formula: 'count()', unit: undefined, source: from('crm') })
    await m.addApproved('link/buyer', { source: from('crm') })
    then = await m.now()
    counted = await m.counting()
  }, 60_000)

  test('what changed, was stopped, was taken out or came since: after it, everything that counts says what it said then', async () => {
    await m.alter('number/turnover', { formula: 'sum(amount) * 2' })
    await m.addApproved('number/average', { title: 'Average', formula: 'average(amount)', source: from('crm') })
    const orders = await m.entry('number/orders')
    await m.decide('number/orders', { decision: 'stop', revision: orders.revision, note: 'Nobody needs it' })
    const buyer = await m.entry('link/buyer')
    await m.decide('link/buyer', { decision: 'take_out', revision: buyer.revision })
    // a change that waits goes on waiting
    const customer = await m.entry('object/customer')
    await m.w.call(m.editor, 'PUT', m.url('/entries/object/customer'), { revision: customer.revision, content: { ...customer.content, description: 'A new idea.' } })
    expect(await m.counting()).not.toEqual(counted)

    const seen = await m.now()
    const went = await m.back({ to: then, seen, note: 'October was right' })
    expect(went.total).toEqual({ new: 1, changed: 2, outdated: 0, gone: 1 })
    expect(await m.counting()).toEqual(counted)
    expect((await m.changes(`?from=${then}`)).entries).toEqual([])

    const [last] = (await m.versions('?limit=1')).versions
    expect([last!.version, last!.made, last!.by?.id, last!.note, last!.total]).toEqual([went.version!, 'back', m.owner.userId, 'October was right', 4])
    const [turnover, average, again, link, waiting] = await Promise.all(['number/turnover', 'number/average', 'number/orders', 'link/buyer', 'object/customer'].map((key) => m.entry(key)))
    expect([turnover!.state, turnover!.content.formula, turnover!.approved?.by?.id, turnover!.approved?.note]).toEqual(['approved', 'sum(amount)', m.owner.userId, 'October was right'])
    expect([average!.state, average!.counts, average!.content.formula]).toEqual(['draft', false, 'average(amount)'])
    expect([again!.state, link!.state]).toEqual(['approved', 'approved'])
    expect([waiting!.state, waiting!.counts, waiting!.content.description]).toEqual(['draft', true, 'A new idea.'])
    expect(turnover!.history[0]).toMatchObject({ decision: 'back', person: { id: m.owner.userId }, note: 'October was right', version: went.version! })
  })

  test('nothing is overwritten: what counted in between can be read and counts again, and it stands once in the audit log', async () => {
    const versions = (await m.versions()).versions
    expect(versions.map(({ version }) => version.number)).toEqual([...versions.keys()].map((index) => versions.length - index))
    const between = versions.find(({ made }) => made === 'take_out' || made === 'stop')!
    expect((await m.entryThen('number/turnover', between.version.at)).content.formula).toBe('sum(amount) * 2')
    const rows = (await m.w.t.admin`select actor_id, details from audit_events where org_id = ${m.c.orgA.id} and action = 'company_map.went_back'`) as unknown as Array<{ actor_id: string; details: Record<string, unknown> }>
    expect(rows.map(({ actor_id, details }) => [actor_id, details])).toEqual([[m.owner.userId, { to: 5, version: versions[0]!.version.number, chosen: false, entries: 4, new: 1, changed: 2, outdated: 0, gone: 1 }]])
    // and forward again to what was in between
    await m.back({ to: between.version.at, seen: await m.now() })
    expect((await m.entry('number/turnover')).content.formula).toBe('sum(amount) * 2')
    await m.back({ to: then, seen: await m.now() })
    expect(await m.counting()).toEqual(counted)
  })

  test('when everything is as it was then, nothing happens', async () => {
    const before = (await m.versions()).versions.length
    expect(await m.back({ to: then, seen: await m.now() })).toEqual({ version: null, waits: false, total: { new: 0, changed: 0, outdated: 0, gone: 0 } })
    expect((await m.versions()).versions.length).toBe(before)
  })

  test('only some of them: the rest stays, and one that would name what does not count is refused', async () => {
    const now = await m.alter('number/turnover', { formula: 'sum(amount) * 3' })
    await m.alter('number/orders', { formula: 'count() + 1' })
    const went = await m.back({ to: then, seen: await m.now(), entries: [{ kind: 'number', id: 'turnover' }] })
    expect([went.total.changed, (await m.entry('number/turnover')).content.formula, (await m.entry('number/orders')).content.formula]).toEqual([1, 'sum(amount)', 'count() + 1'])
    await m.back({ to: now, seen: await m.now(), entries: [{ kind: 'number', id: 'turnover' }] })
    // the table that it is counted over goes first
    for (const key of ['number/turnover', 'number/orders', 'number/average', 'link/buyer', 'object/invoice']) {
      const { revision, state } = await m.entry(key)
      if (state !== 'removed') await m.decide(key, { decision: 'take_out', revision })
    }
    const no = await m.notBack(m.sendBack({ to: then, seen: await m.now(), entries: [{ kind: 'number', id: 'turnover' }] }))
    expect(no).toEqual({ reason: 'some', entries: [{ kind: 'number', id: 'turnover', title: 'Turnover', reason: 'not_complete' }], total: 1 })
    await m.back({ to: then, seen: await m.now(), entries: [{ kind: 'number', id: 'turnover' }, { kind: 'object', id: 'invoice' }] })
    await m.back({ to: then, seen: await m.now() })
    expect(await m.counting()).toEqual(counted)
  })

  test('what was outdated by its source since then stays so, because that source is another one now', async () => {
    const seen = async () => (await m.entry('object/customer'))
    const { digest } = await seen()
    const act = { audit: { type: 'system' as const, id: null }, meta: { requestId: 'test', ip: null, userAgent: null } }
    await m.inA((tx) => outdate({ audit: m.w.deps.auditSink, now: m.w.deps.now }, tx, act, { from: 'watch', entries: [{ key: { kind: 'object', id: 'customer' }, digest: (counted.find((one) => one.startsWith('object/customer '))!).split(' ')[1]!, reason: 'The table crm.customers is gone.' }] }))
    await m.alter('number/turnover', { formula: 'sum(amount) * 4' })
    const went = await m.back({ to: then, seen: await m.now() })
    expect(went.total).toEqual({ new: 0, changed: 1, outdated: 0, gone: 0 })
    expect(await m.counting()).toEqual(counted.filter((one) => !one.startsWith('object/customer ')))
    // the draft that waited is still the one that is written
    expect((await seen()).digest).toBe(digest)
  })

  test('to a time before the first version nobody goes back, and wrong words are said by the name of the field', async () => {
    const seen = await m.now()
    for (const [body, field] of [
      [{ to: '2020-01-01T00:00:00.000Z', seen }, 'body.to'], [{ seen }, 'body.to'], [{ to: then }, 'body.seen'], [{ to: '31', seen }, 'body.to'], [{ to: then, seen, entries: [] }, 'body.entries'], [{ to: then, seen, entries: [{ kind: 'report', id: 'x' }] }, 'body.entries'],
      [{ to: then, seen, note: 7 }, 'body.note'], [{ to: then, seen, force: true }, 'force'],
    ] as const) {
      const answer = await m.sendBack(body as never)
      expect([body, answer.status, JSON.stringify(answer.body.error?.details ?? '').includes(field)]).toEqual([body, 400, true])
    }
  })
})

describe('who goes back', () => {
  let m: VersionsWorld
  let then: string
  beforeAll(async () => {
    m = await world('backwho')
    await m.source('CRM')
    await m.source('ERP', [])
    await m.addApproved('object/invoice', { source: from('crm', 'crm.invoices') })
    await m.addApproved('number/turnover', { title: 'Turnover', source: from('crm') })
    await m.addApproved('object/wages', { title: 'Wages of the board', source: from('erp', 'erp.wages') }, m.owner)
    then = await m.now()
    await m.alter('number/turnover', { formula: 'sum(amount) * 2' })
  }, 60_000)

  test('only a person who may approve: nobody else, no token, and nobody from another organisation', async () => {
    const body = { to: then, seen: await m.now() }
    for (const [who, status] of [[m.editor, 403], [m.viewer, 403], [null, 401], [m.c.members.B.owner, 404]] as const) expect([who?.email, (await m.w.call(who, 'POST', m.url('/versions/back'), body)).status]).toEqual([who?.email, status])
    expect((await m.entry('number/turnover')).content.formula).toBe('sum(amount) * 2')
    // in their own organisation there is nothing at this moment
    expect((await m.w.call(m.c.members.B.owner, 'POST', m.url('/versions/back', m.c.orgB.id), body)).status).toBe(400)
  })

  test('not whoever wrote the text that would count again', async () => {
    await m.give(m.editor, ['company_map.approve', 'data.manage'])
    const no = await m.notBack(m.sendBack({ to: then, seen: await m.now() }, m.editor))
    expect(no).toEqual({ reason: 'some', entries: [{ kind: 'number', id: 'turnover', title: 'Turnover', reason: 'you_wrote' }], total: 1 })
    await m.takeRights(m.editor)
  })

  test('not without looking again when something else counts by now', async () => {
    const seen = await m.now()
    await m.alter('object/invoice', { description: 'All that we sent.' })
    expect(await m.notBack(m.sendBack({ to: then, seen }))).toEqual({ reason: 'changed' })
  })

  test('two at the same moment: one of them goes back, and the other one is told', async () => {
    const seen = await m.now()
    const answers = await Promise.all([m.owner, m.admin].map((who) => m.sendBack({ to: then, seen }, who)))
    expect(answers.map(({ status }) => status).sort()).toEqual([200, 409])
    expect((await m.entry('number/turnover')).content.formula).toBe('sum(amount)')
    // the same request with the same key is one, however often it comes
    await m.alter('number/turnover', { formula: 'sum(amount) * 2' })
    const body = { to: then, seen: await m.now() }
    const twice = []
    for (let time = 0; time < 2; time++) twice.push(await m.w.call(m.owner, 'POST', m.url('/versions/back'), body, { 'idempotency-key': 'back-once' }))
    expect([twice.map(({ status }) => status), twice[0]!.body]).toEqual([[200, 200], twice[1]!.body])
  })

  test('an action that cannot be taken back needs as many people as an approval of it', async () => {
    await m.w.call(m.admin, 'PATCH', m.url(), { peopleForFinal: 1 })
    await m.addApproved('read/get-invoice', { source: { kind: 'service', ref: 'crm.yaml' } })
    await m.addApproved('action/refund', { source: { kind: 'service', ref: 'crm.yaml' } })
    const one = await m.now()
    await m.alter('action/refund', { description: 'Pays money back.' }, { approver: m.owner })
    await m.w.call(m.admin, 'PATCH', m.url(), { peopleForFinal: 2 })
    // the admin approved it then, so the admin alone is one person, and with the owner they are two
    expect((await m.notBack(m.sendBack({ to: one, seen: await m.now() }, m.admin))).entries).toEqual([{ kind: 'action', id: 'refund', title: 'Action refund', reason: 'more_people' }])
    await m.back({ to: one, seen: await m.now() }, m.owner)
    const { approved, state } = await m.entry('action/refund')
    expect([state, approved?.by?.id, approved?.others.map((other) => other?.id)]).toEqual(['approved', m.owner.userId, [m.admin.userId]])
  })

  test('somebody who may approve, but not ask every source, is told when there is more, and goes back with what they see', async () => {
    await m.give(m.editor, ['company_map.approve'])
    await m.alter('object/wages', { description: 'Of all boards.' }, { by: m.owner })
    const three = await m.alter('number/turnover', { formula: 'sum(amount) * 3' }, { by: m.owner })
    const beforeLast = async () => three
    await m.alter('number/turnover', { formula: 'sum(amount) * 2' }, { by: m.owner })
    const mine = async () => (await m.versions('?limit=1', m.editor)).versions[0]!.version.at
    const whole = await m.sendBack({ to: then, seen: await mine() }, m.editor)
    expect([await m.notBack(Promise.resolve(whole)), whole.text.match(/wages|erp/i)]).toEqual([{ reason: 'more' }, null])
    for (const id of ['wages', 'wagon']) {
      const no = await m.sendBack({ to: then, seen: await mine(), entries: [{ kind: 'object', id }] }, m.editor)
      expect([id, no.status, no.text.match(/wages|erp/i)]).toEqual([id, 404, null])
    }
    // the editor did not write it: the owner did, the second time
    const went = await m.back({ to: await beforeLast(), seen: await mine(), entries: [{ kind: 'number', id: 'turnover' }] }, m.editor)
    expect([went.version?.number, went.total.changed, (await m.entry('number/turnover')).content.formula]).toEqual([null, 1, 'sum(amount) * 3'])
  })

  test('going back opens no way to approve alone: who wrote what waits, or what counted until now, is still known', async () => {
    const before = await m.now()
    const { formula } = (await m.entry('number/turnover')).content
    await m.addApproved('number/margin', { title: 'Margin', formula: 'average(amount)', source: from('crm') })
    const invoice = await m.entry('object/invoice')
    await m.w.call(m.editor, 'PUT', m.url('/entries/object/invoice'), { revision: invoice.revision, content: { ...invoice.content, description: 'What waits.' } })
    await m.back({ to: before, seen: await m.now() }, m.admin)
    // one that counts again as it was, while a change of it goes on waiting
    await m.alter('number/turnover', { formula: 'sum(amount) * 7' }, { by: m.owner })
    const turnover = await m.entry('number/turnover')
    await m.w.call(m.editor, 'PUT', m.url('/entries/number/turnover'), { revision: turnover.revision, content: { ...turnover.content, formula: 'sum(amount) * 8' } })
    await m.back({ to: before, seen: await m.now() }, m.admin)
    expect([(await m.entry('number/turnover')).content.formula, (await m.entry('number/turnover', m.viewer)).content.formula]).toEqual(['sum(amount) * 8', formula])
    await m.give(m.editor, ['company_map.approve', 'data.manage'])
    for (const [key, state] of [['number/margin', 'draft'], ['object/invoice', 'draft'], ['number/turnover', 'draft']] as const) {
      const { digest: seen, revision, state: is } = await m.entry(key)
      const alone = await m.w.call(m.editor, 'POST', m.url(`/entries/${key}`), { decision: 'approve', seen, revision })
      expect([key, is, alone.status, alone.body.error?.details?.reason]).toEqual([key, state, 409, 'you_wrote'])
    }
    await m.takeRights(m.editor)
  })

  test('what gave no answer then is brought back without an answer, also by whoever wrote it: nothing is approved by that', async () => {
    await m.addApproved('number/stopped', { title: 'Stopped', formula: 'max(amount)', source: from('crm') })
    const { revision } = await m.entry('number/stopped')
    await m.decide('number/stopped', { decision: 'stop', revision, note: 'Wrong' })
    const stopped = await m.now()
    await m.alter('number/stopped', { formula: 'min(amount)' }, { by: m.owner })
    await m.back({ to: stopped, seen: await m.now() }, m.owner)
    await m.alter('number/stopped', { formula: 'min(amount)' }, { by: m.owner })
    await m.give(m.editor, ['company_map.approve', 'data.manage'])
    const seen = (await m.versions('?limit=1', m.editor)).versions[0]!.version.at
    await m.back({ to: stopped, seen, entries: [{ kind: 'number', id: 'stopped' }] }, m.editor)
    const { state, counts, approved } = await m.entry('number/stopped')
    expect([state, counts, approved?.by?.id]).toEqual(['outdated', false, m.admin.userId])
    await m.takeRights(m.editor)
  })
})
