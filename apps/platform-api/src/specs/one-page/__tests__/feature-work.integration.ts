/**
 * DPH-7 on PostgreSQL, through the agent's tools and HTTP: the work on a feature that comes from its page.
 *
 * - no spec is proposed beside the page of a feature, and the refusal says where to write; a change of one that is built stands under it;
 * - work items that are made from the page, or from its design, name its requirements and criteria: the item shows their words, a person
 *   ticks them, test cases check them, and the page shows the same links;
 * - what a card asked for and the page no longer says; what it says in other words;
 * - the rights, another organisation, and the switch.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { ItemLineTests, LineTests } from '@nexgile/platform-client'
import { answeredOrWaiting } from '../../../../test/helpers/at-once.ts'
import { changeFlag } from '../../../flags/store.ts'
import { FOLDERS_FLAG } from '../../folders/service.ts'
import { errorOf, good, onePageWorld, pageOf, PAY, requirementsOf, SHIP, type OnePageWorld } from './one-page-world.ts'

setDefaultTimeout(60_000)

let o: OnePageWorld
beforeAll(async () => {
  o = await onePageWorld('onepage')
}, 120_000)
afterAll(async () => {
  await o?.close()
}, 60_000)
beforeEach(async () => {
  o.nextHour()
  await o.flip(true)
})

const CHECKOUT = pageOf('Checkout', 'CHK', [PAY, SHIP])
const items = (source: string, criteria: string[][], more: Record<string, unknown> = {}) => ({
  summary: 'The first work on it',
  source,
  items: criteria.map((ids, n) => ({ title: `Build part ${n + 1}`, purpose: 'Buyers wait for it.', ...(ids.length > 0 ? { criteria: ids } : {}) })),
  ...more,
})

describe('a spec beside the page of a feature', () => {
  const spec = (title: string, more: Record<string, unknown> = {}) => ({ type: 'spec', title, summary: 'What it does', markdown: requirementsOf(title, [PAY]), ...more })

  test('is refused with the name of a draft, in capital letters and with other spaces too, and the words name its page', async () => {
    const projectId = await o.project()
    const feature = await o.feature(projectId, 'Checkout', CHECKOUT)
    const turn = await o.turn(projectId)
    for (const title of ['Checkout', 'CHECKOUT', ' check​out'.replace('​', ''), 'Checkout ']) {
      const said = o.refused(await o.tool(turn, 'propose_document', spec(title)))
      expect(said).toContain('"Checkout" is the page of a feature, and a feature has one page.')
      expect(said).toContain(`suggest_spec_change with document "${feature}"`)
    }
    expect(await o.proposals(turn)).toEqual([])
    // another name is a spec of its own
    await o.reads(turn, 'requirements-writing-rules')
    o.made(await o.tool(turn, 'propose_document', spec('Pay later')))
  })

  test('of one that waits in the same chat; not of one in another chat, nor of one that was made and deleted', async () => {
    const projectId = await o.project()
    const turn = await o.turn(projectId)
    o.made(await o.tool(turn, 'propose_document', { type: 'feature', title: 'Order status', summary: 'x', markdown: pageOf('Order status', 'OS', [PAY]) }))
    expect(o.refused(await o.tool(turn, 'propose_document', spec('Order status')))).toContain('You proposed it in this chat')
    const next = await o.turn(projectId, { chatId: turn.chatId })
    expect(o.refused(await o.tool(next, 'propose_document', spec('order status')))).toContain('You proposed it in this chat')
    const other = await o.turn(projectId)
    await o.reads(other, 'requirements-writing-rules')
    o.made(await o.tool(other, 'propose_document', spec('Order status')))
    // made: the page is a draft of the project
    const made = good(await o.apply(turn)).body.proposal.applied.created.id as string
    const third = await o.turn(projectId)
    expect(o.refused(await o.tool(third, 'propose_document', spec('Order status')))).toContain(`document "${made}"`)
    good(await o.call(o.P.owner, 'DELETE', `/documents/${made}`))
    await o.reads(third, 'requirements-writing-rules')
    o.made(await o.tool(third, 'propose_document', spec('Order status')))
  })

  test('of a feature that is approved, or built: the change needs a name of its own', async () => {
    const projectId = await o.project()
    const feature = await o.feature(projectId, 'Checkout', CHECKOUT)
    await o.w.t.admin`update spec_documents set lock = 'approved' where id = ${feature}`
    const turn = await o.turn(projectId)
    const said = o.refused(await o.tool(turn, 'propose_document', spec('Checkout')))
    expect(said).toContain('name the spec after that difference')
    expect(said).not.toContain('suggest_spec_change')
    await o.reads(turn, 'requirements-writing-rules')
    o.made(await o.tool(turn, 'propose_document', spec('Checkout without an account')))
  })

  test('a change of something approved names its feature, and Create puts the spec under that page', async () => {
    const projectId = await o.project()
    const [checkout, basket] = [await o.feature(projectId, 'Checkout', CHECKOUT, 'checkout'), await o.feature(projectId, 'Basket', pageOf('Basket', 'BSK', [SHIP]), 'basket')]
    await o.w.t.admin`update spec_documents set lock = 'approved' where id = ${checkout}`
    const turn = await o.turn(projectId)
    await o.reads(turn, 'requirements-writing-rules')
    // of the draft nothing is built: what it should do goes into its page, under any name of a spec
    expect(o.refused(await o.tool(turn, 'propose_document', spec('Save the basket', { parent: 'basket' })))).toContain(`suggest_spec_change with document "${basket}"`)
    expect(o.refused(await o.tool(turn, 'propose_document', spec('Save the basket', { parent: 'no-such' })))).toContain('the project has no feature named "no-such"')
    expect(o.refused(await o.tool(turn, 'propose_document', { type: 'steering', title: 'Rules', summary: 'x', markdown: '# Rules', parent: 'checkout' }))).toContain('parent: only a feature document goes under another feature.')
    o.made(await o.tool(turn, 'propose_document', spec('Pay later', { parent: 'checkout' })))
    // a bug may be seen in what no page knows as built
    o.made(await o.tool(turn, 'propose_document', { type: 'spec', specType: 'bugfix', title: 'Basket forgets', summary: 'x', markdown: '# Basket forgets\n\n## Current Behavior\n\nIt is empty after a reload.\n', parent: 'basket' }))
    const [change, repair] = await o.proposals(turn)
    expect(change).toMatchObject({ documentType: 'spec', feature: { id: checkout, name: 'checkout', title: 'Checkout' } })
    expect(repair).toMatchObject({ specType: 'bugfix', feature: { id: basket } })
    // renamed meanwhile: it is that page all the same
    await o.w.t.admin`update spec_documents set name = 'paying' where id = ${checkout}`
    for (const [id, feature] of [['p1', checkout], ['p2', basket]] as const) {
      const { specId } = good(await o.apply(turn, id)).body.proposal.applied.created
      expect((await o.w.t.admin`select document_id as id from spec_feature_links where spec_id = ${specId}`) as unknown).toEqual([{ id: feature }])
    }
  })

  test('a feature that is gone when Create is pressed: the spec is made without it', async () => {
    const projectId = await o.project()
    const checkout = await o.feature(projectId, 'Checkout', CHECKOUT, 'checkout')
    await o.w.t.admin`update spec_documents set lock = 'approved' where id = ${checkout}`
    const turn = await o.turn(projectId)
    await o.reads(turn, 'requirements-writing-rules')
    o.made(await o.tool(turn, 'propose_document', spec('Pay later', { parent: 'checkout' })))
    await o.w.t.admin`update spec_documents set deleted_at = now() where id = ${checkout}`
    const { specId } = good(await o.apply(turn)).body.proposal.applied.created
    expect(await o.w.t.admin`select 1 from spec_feature_links where spec_id = ${specId}`).toHaveLength(0)
  })

  test('nobody is told to find a folder for a document while the project has none', async () => {
    const projectId = await o.project()
    await changeFlag(o.w.t.db, FOLDERS_FLAG, () => ({ enabled: true, allowOrgs: [o.A] }), { audit: o.w.deps.auditSink, operator: 'ops@nexgile.test', reason: 'DPH-7 test' })
    await o.w.deps.flags.refresh()
    const say = async (title: string) => {
      const turn = await o.turn(projectId)
      const out = await o.tool(turn, 'propose_document', { type: 'product', title, summary: 'x', markdown: `# ${title}\n\nWhat it is for.` })
      o.made(out)
      return out.content.map((c) => c.text).join('')
    }
    expect(await say('Our plan')).not.toContain('It has no folder yet')
    await o.flip(false)
    expect(await say('Our plans')).toContain('It has no folder yet')
    await o.flip(true)
    good(await o.call(o.P.editor, 'POST', `/spec-projects/${projectId}/contents/folders`, { name: 'Shop' }))
    expect(await say('Our prices')).toContain('It has no folder yet')
  })

  test('while the switch is off nothing is refused, as before', async () => {
    const projectId = await o.project()
    await o.feature(projectId, 'Checkout', CHECKOUT)
    await o.flip(false)
    const turn = await o.turn(projectId)
    await o.reads(turn, 'requirements-writing-rules')
    o.made(await o.tool(turn, 'propose_document', spec('Checkout')))
  })
})

describe('work items from the page of a feature', () => {
  test('name its requirements and criteria: the item has their words, says which other item does the rest, and hangs on the page', async () => {
    const projectId = await o.project()
    const feature = await o.feature(projectId, 'Checkout', CHECKOUT)
    const turn = await o.turn(projectId)
    o.made(await o.tool(turn, 'propose_work_items', items(feature, [['ac-chk-001.1', 'AC-CHK-001.1'], ['REQ-CHK-002', 'AC-CHK-001.1'], []])))
    const applied = good(await o.apply(turn)).body.proposal.applied
    expect(applied.workItems).toHaveLength(3)
    const [first, second, third] = await Promise.all(applied.workItems.map((i: { key: string }) => o.item(i.key)))
    expect(first.spec ?? null).toBeNull()
    expect(first.criteria).toEqual([{ id: 'AC-CHK-001.1', text: PAY.criteria[0], alsoOn: [{ key: second.key, done: false }] }])
    expect(second.criteria.map((x: { id: string; text: string }) => [x.id, x.text])).toEqual([
      ['REQ-CHK-002', `Choose an address\nAC-CHK-002.1 ${SHIP.criteria[0]}`],
      ['AC-CHK-001.1', PAY.criteria[0]],
    ])
    expect(third.criteria).toEqual([])
    const linked = (await o.w.t.admin`select item_id::text as id from work_item_context_links where document_id = ${feature}`) as Array<{ id: string }>
    expect(linked.map((l) => l.id).sort()).toEqual(applied.workItems.map((i: { id: string }) => i.id).sort())
  })

  test('from its design: the item hangs on the design and on the page', async () => {
    const projectId = await o.project()
    const feature = await o.feature(projectId, 'Checkout', CHECKOUT, 'checkout')
    const design = good(await o.call(o.P.editor, 'POST', `/spec-projects/${projectId}/documents`, { kind: 'system_design', name: 'checkout-design', title: 'Checkout', scope: 'feature', featureId: feature })).body.id as string
    const turn = await o.turn(projectId)
    o.made(await o.tool(turn, 'propose_work_items', items(design, [['AC-CHK-002.1']])))
    const { workItems } = good(await o.apply(turn)).body.proposal.applied
    expect((await o.item(workItems[0].key)).criteria).toEqual([{ id: 'AC-CHK-002.1', text: SHIP.criteria[0] }])
    const linked = (await o.w.t.admin`select document_id::text as id from work_item_context_links where item_id = ${workItems[0].id}`) as Array<{ id: string }>
    expect(linked.map((l) => l.id).sort()).toEqual([design, feature].sort())
  })

  test('an id that the page does not have is refused with those it has; without a source no criteria are taken', async () => {
    const projectId = await o.project()
    const feature = await o.feature(projectId, 'Checkout', CHECKOUT)
    const empty = await o.feature(projectId, 'Empty', '# Empty\n\n## Overview\n\nNothing yet.\n')
    const turn = await o.turn(projectId)
    const said = o.refused(await o.tool(turn, 'propose_work_items', items(feature, [['1.1'], ['AC-CHK-001.9', 'AC-CHK-001.1']])))
    expect(said).toContain('1.1 (items[0].criteria), AC-CHK-001.9 (items[1].criteria) are no requirements or criteria of the feature\'s page (it has REQ-CHK-001, AC-CHK-001.1, AC-CHK-001.2, REQ-CHK-002, AC-CHK-002.1)')
    expect(o.refused(await o.tool(turn, 'propose_work_items', items(empty, [['AC-CHK-001.1']])))).toContain('it has no requirement with a number yet')
    const { source: _, ...without } = items(feature, [['AC-CHK-001.1']])
    expect(o.refused(await o.tool(turn, 'propose_work_items', without))).toContain('an item of the backlog has no spec whose criteria it could meet')
    expect(await o.proposals(turn)).toEqual([])
  })

  test('what the page says in other words by then is said, and a criterion that is gone refuses the card', async () => {
    const projectId = await o.project()
    const feature = await o.feature(projectId, 'Checkout', CHECKOUT)
    const [reworded, gone] = [await o.turn(projectId), await o.turn(projectId)]
    o.made(await o.tool(reworded, 'propose_work_items', items(feature, [['AC-CHK-001.1'], ['AC-CHK-001.2']])))
    o.made(await o.tool(gone, 'propose_work_items', items(feature, [['AC-CHK-002.1']])))
    await o.write(feature, pageOf('Checkout', 'CHK', [{ ...PAY, criteria: ['WHEN a buyer pays THE SYSTEM SHALL charge the card twice.', PAY.criteria[1]!] }]))
    expect(good(await o.apply(reworded)).body.proposal.applied.reworded).toEqual(['AC-CHK-001.1'])
    const refused = await o.apply(gone)
    expect([...errorOf(refused), refused.body.error.details]).toEqual([409, 'conflict', { reason: 'criterion_gone', criterionId: 'AC-CHK-002.1' }])
  })

  test('made while somebody moves the page, which was written a moment ago: neither waits for the other', async () => {
    const projectId = await o.project()
    const feature = await o.feature(projectId, 'Checkout', CHECKOUT)
    const turn = await o.turn(projectId)
    o.made(await o.tool(turn, 'propose_work_items', items(feature, [['AC-CHK-001.1']])))
    await o.write(feature, pageOf('Checkout', 'CHK', [{ ...PAY, criteria: ['WHEN a buyer pays THE SYSTEM SHALL charge the card twice.', PAY.criteria[1]!] }]))
    let create!: ReturnType<typeof o.apply>
    // whoever moves, renames or deletes a page has the project first, and then the page
    await o.w.t.admin.begin(async (tx) => {
      await tx`select 1 from spec_projects where id = ${projectId} for no key update`
      create = o.apply(turn)
      expect(await answeredOrWaiting(o.w, create)).toBe('waiting')
      await tx`set local lock_timeout = '2s'`
      await tx`select 1 from spec_documents where id = ${feature} for no key update`
    })
    expect(good(await create).body.proposal.applied).toMatchObject({ workItems: [{}], reworded: ['AC-CHK-001.1'] })
  })

  test('while the switch is off an item of the backlog takes no criteria, as before', async () => {
    const projectId = await o.project()
    const feature = await o.feature(projectId, 'Checkout', CHECKOUT)
    await o.flip(false)
    const turn = await o.turn(projectId)
    expect(o.refused(await o.tool(turn, 'propose_work_items', items(feature, [['AC-CHK-001.1']])))).toContain('an item of the backlog has no spec whose criteria it could meet')
    o.made(await o.tool(turn, 'propose_work_items', items(feature, [[]])))
  })
})

describe('the lines of such an item', () => {
  const lineOf = async (projectId: string, key: string, who = o.P.viewer): Promise<LineTests[]> => (good(await o.call(who, 'GET', `/spec-projects/${projectId}/line-tests?item=${key}`)).body.items as ItemLineTests[])[0]!.lines
  const aCase = async (projectId: string, title: string, status = 'active') => good(await o.call(o.P.editor, 'POST', `/spec-projects/${projectId}/test-cases`, { title, steps: [{ action: 'Do it', expected: 'It works' }], status })).body.testCase as { id: string; key: string; version: number }
  const change = (projectId: string, body: Record<string, unknown>, who = o.P.editor) => o.call(who, 'POST', `/spec-projects/${projectId}/line-tests`, body)
  const anItem = async (projectId: string, requirementIds: string[], more: Record<string, unknown> = {}) => good(await o.call(o.P.editor, 'POST', `/spec-projects/${projectId}/work-items`, { title: 'Pay page', requirementIds, ...more })).body as { id: string; key: string }
  const short = (l: LineTests) => [l.criterion, l.state, l.tests.map((t) => t.key)]
  const tick = (key: string, line: { criterion: string | null; text: string }, ticked = true, who = o.P.editor) => o.call(who, 'PUT', `/work-items/${key}/ticks`, { line, ticked })

  test('a person ticks a criterion of the page, and a whole requirement; other words are not ticked any more, and are refused', async () => {
    const projectId = await o.project()
    const feature = await o.feature(projectId, 'Checkout', CHECKOUT)
    const it = await anItem(projectId, ['AC-CHK-001.1', 'REQ-CHK-002'])
    good(await o.call(o.P.viewer, 'GET', `/documents/${feature}/rules`))
    const { criteria } = await o.item(it.key)
    for (const { id, text } of criteria) good(await tick(it.key, { criterion: id, text: text! }))
    expect((await o.item(it.key)).ticks!.map((t) => [t.criterion, t.by?.name])).toEqual([['AC-CHK-001.1', 'Eddie Editor'], ['REQ-CHK-002', 'Eddie Editor']])
    expect((await lineOf(projectId, it.key)).map((l) => l.ticked)).toEqual([true, true])
    const events = (await o.w.t.admin`select new from work_item_events where item_id = ${it.id} and field = 'ticked' order by at, id`) as Array<{ new: string }>
    expect(events.map((e) => e.new)).toEqual(['AC-CHK-001.1', 'REQ-CHK-002'])

    await o.write(feature, CHECKOUT.replace('charge the card once', 'charge the card at the end'))
    good(await o.call(o.P.viewer, 'GET', `/documents/${feature}/rules`))
    expect((await o.item(it.key)).ticks!.map((t) => t.criterion)).toEqual(['REQ-CHK-002'])
    const old = await tick(it.key, { criterion: 'AC-CHK-001.1', text: criteria[0]!.text! })
    expect([...errorOf(old), old.body.error.details.reason]).toEqual([409, 'conflict', 'reworded'])
    // a line that is not the item's, and a reader
    expect(errorOf(await tick(it.key, { criterion: 'AC-CHK-001.2', text: PAY.criteria[1]! }))).toEqual([409, 'conflict'])
    expect(errorOf(await tick(it.key, { criterion: 'REQ-CHK-002', text: criteria[1]!.text! }, false, o.P.viewer))).toEqual([403, 'forbidden'])
    good(await tick(it.key, { criterion: 'REQ-CHK-002', text: criteria[1]!.text! }, false))
    expect((await o.item(it.key)).ticks ?? []).toEqual([])
  })

  test('its tests are those of the page: linked here they are there, changed words are to check, and they come off', async () => {
    const projectId = await o.project()
    const feature = await o.feature(projectId, 'Checkout', CHECKOUT)
    const it = await anItem(projectId, ['AC-CHK-001.1', 'REQ-CHK-001'])
    const [one, two] = [await aCase(projectId, 'Pay once'), await aCase(projectId, 'Refused card')]
    good(await o.call(o.P.viewer, 'GET', `/documents/${feature}/rules`))
    expect((await lineOf(projectId, it.key)).map(short)).toEqual([['AC-CHK-001.1', 'none', []], ['REQ-CHK-001', 'none', []]])
    const line = { criterion: 'AC-CHK-001.1', text: PAY.criteria[0]! }
    good(await change(projectId, { item: it.key, line, add: [one.key] }))
    good(await change(projectId, { item: it.key, line, add: [one.key] }))
    const linked = async () => (good(await o.call(o.P.viewer, 'GET', `/test-cases/${one.id}/rules`)).body.items as Array<{ rule: { ref: string }; status: string }>).map((l) => [l.rule.ref, l.status])
    expect(await linked()).toEqual([['AC-CHK-001.1', 'accepted']])
    expect((await lineOf(projectId, it.key)).map(short)).toEqual([['AC-CHK-001.1', 'not_run', [one.key]], ['REQ-CHK-001', 'not_run', [one.key]]])

    // a run on the product: the criterion holds, the requirement does not yet: nothing checks its other criterion
    const run = good(await o.call(o.P.editor, 'POST', `/spec-projects/${projectId}/test-runs`, { name: 'First', environment: 'staging', caseIds: [one.id] })).body.run
    const [execution] = good(await o.call(o.P.editor, 'GET', `/test-runs/${run.id}/executions`)).body.items
    good(await o.call(o.P.editor, 'PATCH', `/test-executions/${execution.id}`, { version: execution.version, result: 'pass' }))
    expect((await lineOf(projectId, it.key)).map(short)).toEqual([['AC-CHK-001.1', 'passed', [one.key]], ['REQ-CHK-001', 'not_run', [one.key]]])
    // a test of the requirement as a whole checks it as a whole
    const whole = (await o.item(it.key)).criteria[1]!.text!
    good(await change(projectId, { item: it.key, line: { criterion: 'REQ-CHK-001', text: whole }, add: [two.key] }))
    expect(short((await lineOf(projectId, it.key))[1]!)).toEqual(['REQ-CHK-001', 'not_run', [one.key, two.key]])

    await o.write(feature, CHECKOUT.replace('charge the card once', 'charge the card at the end'))
    good(await o.call(o.P.viewer, 'GET', `/documents/${feature}/rules`))
    const changed = (await lineOf(projectId, it.key))[0]!
    expect([changed.state, changed.tests.map((t) => t.changed)]).toEqual(['to_check', [true]])
    expect(errorOf(await change(projectId, { item: it.key, line, add: [one.key] }))).toEqual([409, 'conflict'])
    // a person says that it still fits
    good(await change(projectId, { item: it.key, line: { criterion: 'AC-CHK-001.1', text: changed.text }, add: [one.key] }))
    expect((await lineOf(projectId, it.key))[0]!.state).toBe('passed')
    good(await change(projectId, { item: it.key, line: { criterion: 'AC-CHK-001.1', text: changed.text }, remove: [one.key] }))
    expect(await linked()).toEqual([])
    expect((await lineOf(projectId, it.key)).map(short)[0]).toEqual(['AC-CHK-001.1', 'none', []])
  })

  test('an id on two pages is that of the page the item is about; without one nobody guesses', async () => {
    const projectId = await o.project()
    const one = await o.feature(projectId, 'Checkout', CHECKOUT)
    const two = await o.feature(projectId, 'Checkout again', pageOf('Checkout again', 'CHK', [{ ...PAY, criteria: ['THE SYSTEM SHALL do something else.'] }]))
    for (const id of [one, two]) good(await o.call(o.P.viewer, 'GET', `/documents/${id}/rules`))
    const it = await anItem(projectId, ['AC-CHK-001.1'])
    expect((await o.item(it.key)).criteria).toEqual([{ id: 'AC-CHK-001.1', text: null }])
    expect(errorOf(await tick(it.key, { criterion: 'AC-CHK-001.1', text: PAY.criteria[0]! }))).toEqual([409, 'conflict'])
    good(await o.call(o.P.editor, 'POST', `/work-items/${it.key}/context`, { kind: 'document', targetId: one }))
    expect((await o.item(it.key)).criteria).toEqual([{ id: 'AC-CHK-001.1', text: PAY.criteria[0]! }])
    good(await tick(it.key, { criterion: 'AC-CHK-001.1', text: PAY.criteria[0]! }))
  })

  test('nobody else reaches them: a reader does not link, another organisation finds nothing', async () => {
    const projectId = await o.project()
    const feature = await o.feature(projectId, 'Checkout', CHECKOUT)
    good(await o.call(o.P.viewer, 'GET', `/documents/${feature}/rules`))
    const it = await anItem(projectId, ['AC-CHK-001.1'])
    const tc = await aCase(projectId, 'Pay once')
    const body = { item: it.key, line: { criterion: 'AC-CHK-001.1', text: PAY.criteria[0]! }, add: [tc.key] }
    expect(errorOf(await change(projectId, body, o.P.viewer))).toEqual([403, 'forbidden'])
    for (const who of [o.P.nobody, o.P.outsider]) expect(errorOf(await change(projectId, body, who))[0]).toBe(404)
    expect((await lineOf(projectId, it.key))[0]!.tests).toEqual([])
  })
})
