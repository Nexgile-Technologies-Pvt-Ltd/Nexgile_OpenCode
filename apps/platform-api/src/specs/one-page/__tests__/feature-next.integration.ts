/**
 * DPH-7 on PostgreSQL, through HTTP: from the page of a feature to work and to what is built, without a spec beside it.
 *
 * - what comes next for a feature (`specs.features.next`), from its first requirement until it is built, and with a change after that;
 * - the items of a page among what is connected to it;
 * - the first steps of a project, whose next step leads to a page;
 * - the numbers of the home, with the criteria of the pages and the tests that check them;
 * - roles, another organisation, and the switch: while it is off nothing of this is there.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { FEATURE_NEXT_ITEMS, FeatureConnected, FeatureNext, ProjectFirstSteps, ProjectHome, ProjectStageRows, type WorkItemDetail } from '@nexgile/platform-client'
import { errorOf, good, onePageWorld, pageOf, PAY, requirementsOf, SHIP, type OnePageWorld } from './one-page-world.ts'

setDefaultTimeout(60_000)

let o: OnePageWorld
beforeAll(async () => {
  o = await onePageWorld('onepagenext')
}, 120_000)
afterAll(async () => {
  await o?.close()
}, 60_000)
beforeEach(async () => {
  o.nextHour()
  await o.flip(true)
})

const nextOf = async (documentId: string, who = o.P.viewer): Promise<FeatureNext> => FeatureNext.parse(good(await o.call(who, 'GET', `/documents/${documentId}/next`)).body)
/** An item that is made from the page of a feature. */
const anItem = async (projectId: string, contextDocumentId: string, title: string, more: Record<string, unknown> = {}): Promise<WorkItemDetail> =>
  good(await o.call(o.P.editor, 'POST', `/spec-projects/${projectId}/work-items`, { title, contextDocumentId, description: { purpose: 'So that it is there.' }, ...more }), 201).body
const setStatus = async (item: Pick<WorkItemDetail, 'id' | 'key'>, status: string): Promise<void> => {
  const { version } = await o.item(item.key)
  good(await o.call(o.P.editor, 'PATCH', `/work-items/${item.key}`, { status, version, ...(status === 'blocked' ? { blockedReason: 'It waits for the contract.' } : {}) }))
}

describe('what comes next for a feature', () => {
  test('from its first requirement to what is built, and to more after that', async () => {
    const projectId = await o.project()
    const checkout = await o.feature(projectId, 'Checkout', undefined, 'checkout')
    const nothing: FeatureNext = { documentId: checkout, isDraft: true, work: 'not_built', requirements: 0, items: [], counts: { items: 0, done: 0 }, toBuild: null, pair: null }
    expect(await nextOf(checkout)).toEqual(nothing)
    await o.write(checkout, pageOf('Checkout', 'CHK', [PAY, SHIP]))
    expect(await nextOf(checkout)).toEqual({ ...nothing, requirements: 2 })

    // one that says nothing, one that waits for something, and one to build
    const empty = await anItem(projectId, checkout, 'Think about it', { description: { purpose: '' } })
    const blocked = await anItem(projectId, checkout, 'Refunds')
    await setStatus(blocked, 'blocked')
    const card = await anItem(projectId, checkout, 'Take a card')
    const canceled = await anItem(projectId, checkout, 'Take cash')
    await setStatus(canceled, 'canceled')
    const planned = await nextOf(checkout)
    expect(planned).toMatchObject({ isDraft: true, work: 'planned', counts: { items: 3, done: 0 }, toBuild: card.key })
    expect(planned.items.map((i) => [i.key, i.status])).toEqual([[empty.key, 'backlog'], [blocked.key, 'blocked'], [card.key, 'backlog']])

    await setStatus(card, 'in_progress')
    expect(await nextOf(checkout)).toMatchObject({ work: 'doing' })
    await setStatus(card, 'done')
    // the one that is done is not offered again; one that says nothing comes before one that waits, as in the first steps of a project
    expect(await nextOf(checkout)).toMatchObject({ counts: { items: 3, done: 1 }, toBuild: empty.key })
    for (const item of [empty, blocked]) await setStatus(item, 'done')
    expect(await nextOf(checkout)).toMatchObject({ isDraft: false, work: 'built', counts: { items: 3, done: 3 }, toBuild: null })

    // what is planned after that is a round of its own: what was built stays built
    o.nextHour()
    const wallet = await anItem(projectId, checkout, 'Take a wallet')
    expect(await nextOf(checkout)).toMatchObject({ isDraft: false, work: 'planned', counts: { items: 4, done: 3 }, toBuild: wallet.key })
    await setStatus(wallet, 'in_progress')
    expect(await nextOf(checkout)).toMatchObject({ isDraft: false, work: 'doing' })
    await setStatus(wallet, 'canceled')
    expect(await nextOf(checkout)).toMatchObject({ isDraft: false, work: 'built', counts: { items: 3, done: 3 }, toBuild: null })
  })

  test('the items of another feature are not those of the page', async () => {
    const projectId = await o.project()
    const [checkout, accounts] = [await o.feature(projectId, 'Checkout', pageOf('Checkout', 'CHK', [PAY]), 'checkout'), await o.feature(projectId, 'Accounts', pageOf('Accounts', 'ACC', [SHIP]), 'accounts')]
    const mine = await anItem(projectId, checkout, 'Take a card')
    const theirs = await anItem(projectId, accounts, 'Sign in')
    for (const [page, item] of [[checkout, mine], [accounts, theirs]] as const) expect(await nextOf(page)).toMatchObject({ items: [{ key: item.key }], counts: { items: 1, done: 0 }, toBuild: item.key })
  })

  test('code at a rule of the page: the feature is built, without a work item; a place that turned out wrong says nothing', async () => {
    const projectId = await o.project()
    const checkout = await o.feature(projectId, 'Checkout', pageOf('Checkout', 'CHK', [PAY]), 'checkout')
    expect(await nextOf(checkout)).toMatchObject({ isDraft: true, work: 'not_built' })
    const [source, at] = [Bun.randomUUIDv7(), new Date(o.w.clock.now)]
    await o.w.t.admin`insert into requirement_sources (id, org_id, project_id, document_id, anchor, anchor_text, kind, label, source, created_at, activated_at)
      values (${source}, ${o.A}, ${projectId}, ${checkout}, 'AC-CHK-001.1', 'x', 'code', 'pay', 'person', ${at}, ${at})`
    await o.w.t.admin`insert into requirement_source_code (source_id, org_id, project_id, repository, path, line_from, line_to, commit_sha, lines, state, checked_at)
      values (${source}, ${o.A}, ${projectId}, 'acme/shop', 'src/pay.ts', 1, 1, ${'a'.repeat(40)}, 'charge()', 'checked', ${at})`
    expect(await nextOf(checkout)).toMatchObject({ isDraft: false, work: 'built' })
    await o.w.t.admin`update requirement_source_code set state = 'wrong' where source_id = ${source}`
    expect(await nextOf(checkout)).toMatchObject({ isDraft: true, work: 'not_built' })
  })

  test('an item of a change is not one of the page; a page that was approved is no draft', async () => {
    const projectId = await o.project()
    const checkout = await o.feature(projectId, 'Checkout', pageOf('Checkout', 'CHK', [PAY]), 'checkout')
    const spec = await o.spec(projectId, 'Pay by invoice', requirementsOf('Pay by invoice', [SHIP]), [checkout])
    good(await o.call(o.P.editor, 'POST', `/spec-projects/${projectId}/work-items`, { title: 'Ask for the address', specId: spec.id }), 201)
    expect(await nextOf(checkout)).toMatchObject({ isDraft: true, work: 'planned', items: [], counts: { items: 0, done: 0 }, toBuild: null, pair: null })
    await o.w.t.admin`update spec_documents set lock = 'approved' where id = ${checkout}`
    expect(await nextOf(checkout)).toMatchObject({ isDraft: false, work: 'planned' })
  })

  test('a project from before: the spec of the same name is named, until it is finished or deleted', async () => {
    const projectId = await o.project()
    const checkout = await o.feature(projectId, 'Checkout', undefined, 'checkout')
    const spec = await o.spec(projectId, 'checkout', requirementsOf('Checkout', [PAY]), [checkout])
    expect((await nextOf(checkout)).pair).toEqual({ specId: spec.id, slug: spec.slug, title: 'checkout' })
    good(await o.call(o.P.owner, 'DELETE', `/specs/${spec.id}`))
    expect((await nextOf(checkout)).pair).toBeNull()

    // one that is finished is a change that was made: its words stand on the page already
    const accounts = await o.feature(projectId, 'Accounts', undefined, 'accounts')
    const done = await o.spec(projectId, 'accounts', requirementsOf('Accounts', [SHIP]), [accounts])
    const item = good(await o.call(o.P.editor, 'POST', `/spec-projects/${projectId}/work-items`, { title: 'Ask for the address', specId: done.id }), 201).body as WorkItemDetail
    const at = new Date(o.w.clock.now).toISOString()
    await o.w.t.admin`update specs set workflow = jsonb_set(workflow, '{approvals}', ${{ requirements: { at }, design: { at }, tasks: { at } }}::jsonb) where id = ${done.id}`
    expect((await nextOf(accounts)).pair).toMatchObject({ specId: done.id })
    await setStatus(item, 'done')
    expect(await nextOf(accounts)).toMatchObject({ pair: null, work: 'built' })
  })

  test('more items than a page lists: all of them are counted, and the first to build is among them', async () => {
    const projectId = await o.project()
    const checkout = await o.feature(projectId, 'Checkout', pageOf('Checkout', 'CHK', [PAY]), 'checkout')
    const first = await anItem(projectId, checkout, '<b>Kasse</b> für 日本語 🧾')
    for (let n = 1; n < FEATURE_NEXT_ITEMS + 2; n++) await anItem(projectId, checkout, `Part ${n}`)
    const next = await nextOf(checkout)
    expect(next.items).toHaveLength(FEATURE_NEXT_ITEMS)
    expect([next.items[0]!.title, next.toBuild, next.counts.items]).toEqual(['<b>Kasse</b> für 日本語 🧾', first.key, FEATURE_NEXT_ITEMS + 2])
  })

  test('only the page of a feature, for whoever may read it, and only with the switch on', async () => {
    const projectId = await o.project()
    const checkout = await o.feature(projectId, 'Checkout', pageOf('Checkout', 'CHK', [PAY]), 'checkout')
    const spec = await o.spec(projectId, 'Pay by invoice', requirementsOf('Pay by invoice', [SHIP]))
    const at = (id: string, orgId = o.A) => `/api/v1/orgs/${orgId}/documents/${id}/next`
    expect(errorOf(await o.w.call(o.P.viewer, 'GET', at(spec.requirementsId)))).toEqual([409, 'conflict'])
    expect(errorOf(await o.w.call(o.P.viewer, 'GET', at(Bun.randomUUIDv7())))).toEqual([404, 'not_found'])
    for (const [who, orgId] of [[o.P.nobody, o.A], [o.P.outsider, o.A], [o.P.outsider, o.B]] as const) expect(errorOf(await o.w.call(who, 'GET', at(checkout, orgId)))).toEqual([404, 'not_found'])
    expect((await o.w.call(null, 'GET', at(checkout))).status).toBe(401)
    await o.flip(false)
    expect(errorOf(await o.w.call(o.P.viewer, 'GET', at(checkout)))).toEqual([403, 'feature_disabled'])
  })
})

describe('the rest of the project counts a page as it counts a spec', () => {
  test('its items are connected to it, beside those of its changes', async () => {
    const projectId = await o.project()
    const checkout = await o.feature(projectId, 'Checkout', pageOf('Checkout', 'CHK', [PAY]), 'checkout')
    const own = await anItem(projectId, checkout, 'Take a card')
    const spec = await o.spec(projectId, 'Pay by invoice', requirementsOf('Pay by invoice', [SHIP]), [checkout])
    const of = good(await o.call(o.P.editor, 'POST', `/spec-projects/${projectId}/work-items`, { title: 'Ask for the address', specId: spec.id }), 201).body as WorkItemDetail
    // it refers to the page and belongs to another change
    const elsewhere = await o.spec(projectId, 'Vouchers', requirementsOf('Vouchers', [SHIP]))
    good(await o.call(o.P.editor, 'POST', `/spec-projects/${projectId}/work-items`, { title: 'Look at the checkout', specId: elsewhere.id }), 201)
    const connected = async () => FeatureConnected.parse(good(await o.call(o.P.viewer, 'GET', `/documents/${checkout}/connected`)).body)
    const on = await connected()
    expect([on.workItems.map((i) => [i.key, i.specId]), on.counts.workItems]).toEqual([[[of.key, spec.id], [own.key, null]], 2])
    await o.flip(false)
    expect((await connected()).workItems.map((i) => i.key)).toEqual([of.key])
  })

  test('a project with a feature is not asked for its first spec, nor to plan the whole product; with the switch off as before', async () => {
    const projectId = await o.project()
    const asked = async () => {
      const home = ProjectHome.parse(good(await o.call(o.P.editor, 'GET', `/spec-projects/${projectId}/home`)).body)
      const { offer } = good(await o.call(o.P.editor, 'GET', `/spec-projects/${projectId}/workflows/get_started`)).body as { offer: boolean }
      return { firstSpec: home.prompts.includes('first_spec'), offer }
    }
    expect(await asked()).toEqual({ firstSpec: true, offer: true })
    const checkout = await o.feature(projectId, 'Checkout', undefined, 'checkout')
    expect(await asked()).toEqual({ firstSpec: false, offer: false })
    await o.flip(false)
    expect(await asked()).toEqual({ firstSpec: true, offer: true })
    await o.flip(true)
    good(await o.call(o.P.owner, 'DELETE', `/documents/${checkout}`))
    expect(await asked()).toEqual({ firstSpec: true, offer: true })
  })

  test('nor is one whose pages a run writes, or wrote to its end: they wait to be taken over (WHL-6)', async () => {
    const projectId = await o.project()
    const asked = async () => [
      ProjectHome.parse(good(await o.call(o.P.editor, 'GET', `/spec-projects/${projectId}/home`)).body).prompts.includes('first_spec'),
      (good(await o.call(o.P.editor, 'GET', `/spec-projects/${projectId}/workflows/get_started`)).body as { offer: boolean }).offer,
    ]
    const id = Bun.randomUUIDv7()
    await o.w.t.admin`insert into recovery_runs (id, org_id, project_id, state, files_per_area, kind, tree_version) values (${id}, ${o.A}, ${projectId}, 'running', 10, 'write', 1)`
    const is = (state: string, treeVersion = 1) => o.w.t.admin`update recovery_runs set state = ${state}, tree_version = ${treeVersion}, ended_at = case when ${state} in ('done', 'stopped', 'failed') then now() end where id = ${id}`
    expect(await asked()).toEqual([false, false])
    await is('done')
    expect(await asked()).toEqual([false, false])
    // one that somebody stopped wrote nothing for certain, and one that went by folders is none of the whole product
    await is('stopped')
    expect(await asked()).toEqual([true, true])
    await is('done', 0)
    expect(await asked()).toEqual([true, true])
    await is('done')
    await o.flip(false)
    expect(await asked()).toEqual([true, true])
  })

  test('the first steps of a new product lead from page to page', async () => {
    const projectId = await o.project()
    const steps = async () => {
      const answer = ProjectFirstSteps.parse(good(await o.call(o.P.editor, 'GET', `/spec-projects/${projectId}/first-steps`)).body)
      return { done: answer.steps.filter((s) => s.done).map((s) => s.step), next: answer.next }
    }
    const page = { slug: 'checkout', title: 'Checkout', isFeature: true as const }
    const checkout = await o.feature(projectId, 'Checkout', undefined, 'checkout')
    expect(await steps()).toEqual({ done: [], next: { requirement: { ...page, begins: 'requirements' }, design: null, workItems: null, build: null } })
    await o.write(checkout, pageOf('Checkout', 'CHK', [PAY, SHIP]))
    expect(await steps()).toEqual({ done: ['requirement'], next: { requirement: null, design: page, workItems: { ...page, hasTasks: false }, build: null } })
    const design = good(await o.call(o.P.editor, 'POST', `/spec-projects/${projectId}/documents`, { kind: 'system_design', scope: 'feature', featureId: checkout, name: 'checkout', title: 'Checkout' }), 201).body
    // its first text is nobody's yet
    expect((await steps()).done).toEqual(['requirement'])
    await o.write(design.id, '# Checkout\n\n## How it works\n\nThe order waits until the bank answered.\n', 'system_design')
    expect(await steps()).toMatchObject({ done: ['requirement', 'design'], next: { design: null, workItems: page } })
    const item = await anItem(projectId, checkout, 'Take a card')
    expect(await steps()).toMatchObject({ done: ['requirement', 'design', 'work_items'], next: { workItems: null, build: item.key } })

    // as it was while the switch is off: the pages of features are none of the steps
    await o.flip(false)
    expect(await steps()).toMatchObject({ done: ['work_items'], next: { requirement: null, design: null, workItems: null } })
  })

  test('neither what is built, nor a page whose spec holds its requirements, is a next step', async () => {
    const projectId = await o.project()
    const next = async () => ProjectFirstSteps.parse(good(await o.call(o.P.editor, 'GET', `/spec-projects/${projectId}/first-steps`)).body).next
    const built = await o.feature(projectId, 'Checkout', pageOf('Checkout', 'CHK', [PAY]), 'checkout')
    await o.w.t.admin`update spec_documents set lock = 'approved' where id = ${built}`
    const basket = await o.feature(projectId, 'Basket', undefined, 'basket')
    const spec = await o.spec(projectId, 'Basket', requirementsOf('Basket', [SHIP]), [basket])
    expect(await next()).toMatchObject({ requirement: null, design: { slug: spec.slug, title: 'Basket' }, workItems: { slug: spec.slug, title: 'Basket' } })
    expect((await next()).design).not.toHaveProperty('isFeature')
  })

  test('the home counts the criteria of the pages, and the list behind the number names them', async () => {
    const projectId = await o.project()
    const checkout = await o.feature(projectId, 'Checkout', pageOf('Checkout', 'CHK', [PAY, SHIP]), 'checkout')
    await o.spec(projectId, 'Vouchers', requirementsOf('Vouchers', [SHIP]))
    // the rules of the page are read
    good(await o.call(o.P.editor, 'GET', `/documents/${checkout}/rules`))
    const [rule] = (await o.w.t.admin`select id from feature_rules where document_id = ${checkout} and ref = 'AC-CHK-001.2'`) as Array<{ id: string }>
    expect(rule).toBeDefined()
    const caseId = good(await o.call(o.P.editor, 'POST', `/spec-projects/${projectId}/test-cases`, { title: 'A card that is refused', steps: [{ action: 'Pay', expected: 'It is refused.' }], status: 'active' }), 201).body.testCase.id
    await o.w.t.admin`insert into test_case_rules (id, org_id, project_id, case_id, rule_id, status, source, created_by, decided_by, decided_at, created_at)
      values (${Bun.randomUUIDv7()}, ${o.A}, ${projectId}, ${caseId}, ${rule!.id}, 'accepted', 'person', ${o.P.editor.userId}, ${o.P.editor.userId}, now(), now())`
    const tests = async () => ProjectHome.parse(good(await o.call(o.P.viewer, 'GET', `/spec-projects/${projectId}/home`)).body).stages?.tests
    expect(await tests()).toEqual({ state: 'counted', total: 4, done: 1, waiting: 3 })
    const list = async (query = '') => ProjectStageRows.parse(good(await o.call(o.P.viewer, 'GET', `/spec-projects/${projectId}/stages/tests${query}`)).body)
    const all = await list()
    expect(all.items.map((r) => [r.kind, r.name, r.criterion?.id, r.done])).toEqual([['feature', 'checkout', 'AC-CHK-001.1', false], ['feature', 'checkout', 'AC-CHK-001.2', true], ['feature', 'checkout', 'AC-CHK-002.1', false], ['requirements', null, '1.1', false]])
    expect(all.items[1]!.criterion!.text).toContain('IF the card is refused')
    expect((await list('?show=done')).items.map((r) => r.criterion?.id)).toEqual(['AC-CHK-001.2'])
    // page by page it is the same list
    const one = await list('?limit=2')
    expect([...one.items, ...(await list(`?limit=2&cursor=${encodeURIComponent(one.nextCursor!)}`)).items]).toEqual(all.items)
    await o.flip(false)
    expect(await tests()).toEqual({ state: 'counted', total: 1, done: 0, waiting: 1 })
  })
})
