/**
 * DPH-7 on PostgreSQL, through the agent's tools and HTTP: which page the one card of a new change offers where a feature has one page.
 *
 * - the page of a feature of which nothing is built; the button opens it and makes nothing;
 * - a new feature, whose name nobody takes for a page that is there; the button makes its page, under the name that the person gave it;
 * - a change of a feature that is built or approved, which stands under it;
 * - a feature of an older project, whose requirements stand in a spec of the same name;
 * - the rights, and the switch.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { AgentChatProposal } from '@nexgile/platform-client'
import { onePageFacts } from '../agent.ts'
import { pairsOf } from '../pairs.ts'
import { errorOf, good, onePageWorld, pageOf, PAY, requirementsOf, SHIP, type OnePageWorld, type Turn } from './one-page-world.ts'

setDefaultTimeout(60_000)

let o: OnePageWorld
beforeAll(async () => {
  o = await onePageWorld('onepagechange')
}, 120_000)
afterAll(async () => {
  await o?.close()
}, 60_000)
beforeEach(async () => {
  o.nextHour()
  await o.flip(true)
})

const WHY = 'You say what buyers should find.'
type Args = Record<string, unknown>
const card = (type: 'feature' | 'spec', title: string, more: Args = {}, change: Args = {}): Args => ({ type, title, markdown: '', summary: `A page for ${title}`, change: { why: WHY, ...change }, ...more })
const offer = (turn: Turn, args: Args) => o.tool(turn, 'propose_document', args)
type Card = Extract<AgentChatProposal, { kind: 'document' }>
const first = async (turn: Turn) => (await o.proposals(turn)).at(-1) as Card
const count = async (projectId: string) => (await o.w.t.admin`select (select count(*)::int from specs where project_id = ${projectId}) as specs, (select count(*)::int from spec_documents where project_id = ${projectId} and kind = 'feature') as features`)[0]
const approve = (id: string) => o.w.t.admin`update spec_documents set lock = 'approved' where id = ${id}`

describe('the page of a feature of which nothing is built', () => {
  test('is offered by its name or its id, and the button only opens it', async () => {
    const projectId = await o.project()
    const checkout = await o.feature(projectId, 'Checkout', pageOf('Checkout', 'CHK', [PAY]), 'checkout')
    const before = await count(projectId)
    for (const existing of ['checkout', checkout, checkout.toUpperCase()]) {
      const turn = await o.turn(projectId)
      o.made(await offer(turn, card('feature', 'whatever it is called', {}, { existing })))
      expect(await first(turn)).toMatchObject({ documentType: 'feature', title: 'Checkout', name: 'checkout', specType: null, flow: null, change: { why: WHY, template: null, existing: null, page: { documentId: checkout, name: 'checkout' } } })
      const { created } = good(await o.apply(turn)).body.proposal.applied
      expect(created).toEqual({ type: 'feature', id: checkout, specId: null, specSlug: null, name: 'checkout' })
    }
    expect(await count(projectId)).toEqual(before)
  })

  test('a spec about it is refused with the page to offer, under its name and under another one', async () => {
    const projectId = await o.project()
    await o.feature(projectId, 'Checkout', pageOf('Checkout', 'CHK', [PAY]), 'checkout')
    const turn = await o.turn(projectId)
    for (const title of ['Checkout', 'The checkouts']) expect(o.refused(await offer(turn, card('spec', title)))).toContain('the feature "Checkout" (checkout) already. When it is about the same, offer to change that one: type "feature" and change.existing "checkout"')
    expect(o.refused(await offer(turn, card('spec', 'Pay by invoice', { parent: 'checkout' })))).toContain('offer its page: type "feature" and change.existing "checkout"')
    // a bug was seen, whatever the page knows of what is built
    o.made(await offer(turn, card('spec', 'Card is charged twice', { specType: 'bugfix', parent: 'checkout' })))
    expect(await first(turn)).toMatchObject({ specType: 'bugfix', feature: { name: 'checkout', title: 'Checkout' } })
  })

  test('the card of a page has nothing to change, and one that was deleted meanwhile is refused', async () => {
    const projectId = await o.project()
    const checkout = await o.feature(projectId, 'Checkout', undefined, 'checkout')
    const turn = await o.turn(projectId)
    o.made(await offer(turn, card('feature', 'x', {}, { existing: 'checkout' })))
    expect(errorOf(await o.apply(turn, 'p1', { change: { title: 'Paying', specType: 'feature', flow: null, folder: null, template: null } }))).toEqual([400, 'validation_failed'])
    good(await o.call(o.P.owner, 'DELETE', `/documents/${checkout}`))
    const gone = await o.apply(turn)
    expect([gone.status, gone.body.error.details]).toEqual([409, { reason: 'spec_gone' }])
    expect((await first(turn)).applied).toBeNull()
  })
})

describe('a new feature', () => {
  test('gets a page with the name that the person gave it, under the bigger feature, and no spec', async () => {
    const projectId = await o.project()
    const checkout = await o.feature(projectId, 'Checkout', undefined, 'checkout')
    const turn = await o.turn(projectId)
    o.made(await offer(turn, card('feature', 'Saved basket', { parent: 'checkout' })))
    expect(await first(turn)).toMatchObject({ documentType: 'feature', title: 'Saved basket', name: 'saved-basket', parent: 'checkout', change: { existing: null } })
    const { created } = good(await o.apply(turn, 'p1', { change: { title: 'Basket on every device', specType: 'feature', flow: null, folder: null, template: null } })).body.proposal.applied
    expect(created).toMatchObject({ type: 'feature', name: 'basket-on-every-device' })
    expect(await o.w.t.admin`select title, parent_id as "parentId" from spec_documents where id = ${created.id}`).toEqual([{ title: 'Basket on every device', parentId: checkout }] as never)
    expect(await count(projectId)).toEqual({ specs: 0, features: 2 } as never)
    // its title stands there, and the agent writes the rest once it was asked
    expect((await o.markdownOf(created.id)).trim()).toBe('# Basket on every device')
  })

  test('its first text brings the section of its requirements along: without it nothing would count them, and the agent hears that', async () => {
    const projectId = await o.project()
    const turn = await o.turn(projectId)
    o.made(await offer(turn, card('feature', 'Saved basket')))
    const { created } = good(await o.apply(turn)).body.proposal.applied
    const writer = await o.turn(projectId)
    await o.reads(writer, 'requirements-writing-rules')
    const requirement = pageOf('x', 'BSK', [PAY]).split('## Requirements\n\n')[1]!
    const add = (text: string) => o.tool(writer, 'suggest_spec_change', { document: created.id, kind: 'insert', at: 'end', text, note: 'The first draft.' })
    expect(o.refused(await add(requirement))).toContain('text: "REQ-BSK-001: Pay by card" would stand outside the section of the page that holds requirements')
    expect(await o.w.t.admin`select count(*)::int as count from spec_suggestions where document_id = ${created.id}`).toEqual([{ count: 0 }] as never)
    // the number that the refused call took is free again
    o.made(await add(`## Requirements\n\n${requirement}`))
    // as before while the switch is off
    await o.flip(false)
    o.made(await add('### REQ-BSK-002: Another one\n\nIt stands wherever it stands.\n'))
  })

  test('a name without Latin letters, and one whose file name is taken, get a file name of their own', async () => {
    const projectId = await o.project()
    const old = await o.feature(projectId, 'Old', undefined, 'gift-cards')
    good(await o.call(o.P.owner, 'DELETE', `/documents/${old}`))
    for (const [title, name] of [['登录', 'feature'], ['結帳', 'feature-2'], ['Gift cards', 'gift-cards-2']] as const) {
      const turn = await o.turn(projectId)
      o.made(await offer(turn, card('feature', title)))
      expect([title, good(await o.apply(turn)).body.proposal.applied.created.name]).toEqual([title, name])
    }
  })

  test('is refused where a page has nearly the same name, a spec or a feature; two people at once make one', async () => {
    const projectId = await o.project()
    await o.spec(projectId, 'Order history', requirementsOf('Order history', [PAY]))
    const turn = await o.turn(projectId)
    expect(o.refused(await offer(turn, card('feature', 'The history of orders')))).toContain('the spec "Order history" (order-history) already. When it is about the same, offer to change that one: type "spec" and change.existing "order-history"')
    const [one, two] = [await o.turn(projectId), await o.turn(projectId)]
    for (const each of [one, two]) o.made(await offer(each, card('feature', 'Wish list')))
    const answers = await Promise.all([o.apply(one), o.apply(two)])
    expect(answers.map((a) => a.status).toSorted()).toEqual([200, 409])
    expect(await o.w.t.admin`select title from spec_documents where project_id = ${projectId} and kind = 'feature'`).toEqual([{ title: 'Wish list' }] as never)
    // and once more after the first was made
    const late = await o.apply(answers[0]!.status === 200 ? two : one)
    expect(late.body.error.details).toEqual({ reason: 'spec_exists', slug: 'wish-list', title: 'Wish list', feature: true })
  })
})

describe('a feature that is built or approved', () => {
  test('is changed by a page of its own, which stands under it; its own page is not offered', async () => {
    const projectId = await o.project()
    const checkout = await o.feature(projectId, 'Checkout', pageOf('Checkout', 'CHK', [PAY, SHIP]), 'checkout')
    await approve(checkout)
    const turn = await o.turn(projectId)
    expect(o.refused(await offer(turn, card('feature', 'x', {}, { existing: 'checkout' })))).toContain('type "spec", a title that says the difference, and parent: "checkout"')
    o.made(await offer(turn, card('spec', 'Pay by invoice', { parent: 'checkout' })))
    expect(await first(turn)).toMatchObject({ documentType: 'spec', feature: { id: checkout, name: 'checkout', title: 'Checkout' }, change: { existing: null } })
    const { created } = good(await o.apply(turn, 'p1', { change: { title: 'Pay by bill', specType: 'feature', flow: 'quick', folder: null, template: null } })).body.proposal.applied
    expect(await o.w.t.admin`select l.document_id as feature, s.title from specs s join spec_feature_links l on l.spec_id = s.id where s.id = ${created.specId}`).toEqual([{ feature: checkout, title: 'Pay by bill' }] as never)
  })
})

describe('a project from before', () => {
  test('a feature with a second page of the same name: the agent is told to write in that spec, and the card offers it', async () => {
    const projectId = await o.project()
    const [checkout, basket, other] = [await o.feature(projectId, 'Checkout', undefined, 'checkout'), await o.feature(projectId, 'Basket', undefined, 'basket'), await o.feature(projectId, 'Vouchers', undefined, 'vouchers')]
    const pair = await o.spec(projectId, 'CHECKOUT', requirementsOf('Checkout', [PAY]), [checkout])
    // linked to nothing: the one feature of this name is meant. One that changes two features is a change
    const loose = await o.spec(projectId, 'Basket', requirementsOf('Basket', [SHIP]))
    const both = await o.spec(projectId, 'Vouchers', requirementsOf('Vouchers', [SHIP]), [other, checkout])
    const inA = <T>(fn: Parameters<typeof o.inA<T>>[0]) => o.inA(fn, o.P.editor.userId)
    expect((await inA((tx) => pairsOf(tx, projectId))).map((p) => [p.featureId, p.specId, p.specTitle])).toEqual([[basket, loose.id, 'Basket'], [checkout, pair.id, 'CHECKOUT']])
    const facts = await inA((tx) => onePageFacts(tx, projectId))
    expect(facts).toMatchObject({ features: 3, drafts: [{ title: 'Vouchers' }] })
    expect(facts.paired.toSorted((a, b) => (a.title < b.title ? -1 : 1))).toEqual([{ title: 'Basket', spec: loose.slug }, { title: 'Checkout', spec: pair.slug }])
    const turn = await o.turn(projectId)
    for (const args of [card('feature', 'x', {}, { existing: 'checkout' }), card('spec', 'Pay by invoice', { parent: 'checkout' })]) expect(o.refused(await offer(turn, args))).toContain(`type "spec" and change.existing "${pair.slug}"`)
    o.made(await offer(turn, card('spec', 'x', {}, { existing: pair.slug })))
    expect(await first(turn)).toMatchObject({ documentType: 'spec', change: { existing: { specId: pair.id } } })
    // and a spec that is no card leads there too
    await o.reads(turn, 'requirements-writing-rules')
    expect(o.refused(await offer(turn, { type: 'spec', title: 'Pay by invoice', summary: 'x', markdown: requirementsOf('Pay by invoice', [PAY]), parent: 'checkout' }))).toContain(`suggest_spec_change with spec "${pair.slug}"`)
    // finished: what it said stands on the page of the feature, so nothing of it is a pair any more
    await o.w.t.admin`update specs set workflow = jsonb_set(workflow, '{approvals}', '{"requirements":{"by":"x"},"design":{"by":"x"},"tasks":{"by":"x"}}') where id = ${pair.id}`
    await o.w.t.admin`insert into work_items (id, org_id, project_id, spec_id, number, title, status, created_by) values (gen_random_uuid(), ${o.A}, ${projectId}, ${pair.id}, 901, 'Build it', 'done', ${o.P.owner.userId})`
    expect((await inA((tx) => pairsOf(tx, projectId))).map((p) => p.specId)).toEqual([loose.id])
    expect(both.id).toBeDefined()
  })

  test('two features of one title, and a spec linked to neither: nobody guesses', async () => {
    const projectId = await o.project()
    await o.feature(projectId, 'Search', undefined, 'search')
    await o.feature(projectId, 'Search', undefined, 'search-2')
    await o.spec(projectId, 'Search', requirementsOf('Search', [PAY]))
    expect(await o.inA((tx) => pairsOf(tx, projectId))).toEqual([])
  })
})

describe('rights and the switch', () => {
  test('a Viewer is offered nothing; a Commenter may suggest in a page and makes none; nobody of another organisation presses', async () => {
    const projectId = await o.project()
    await o.feature(projectId, 'Checkout', undefined, 'checkout')
    for (const [who, there, made] of [[o.P.viewer, true, true], [o.P.commenter, false, true]] as const) {
      const turn = await o.turn(projectId, { who })
      const refusedAs = async (args: Args) => {
        const out = await offer(turn, args)
        return out.isError ? out.structuredContent.code : null
      }
      expect(await refusedAs(card('feature', 'x', {}, { existing: 'checkout' }))).toBe(there ? 'forbidden' : null)
      expect(await refusedAs(card('feature', 'Gift wrap'))).toBe(made ? 'forbidden' : null)
    }
    const turn = await o.turn(projectId)
    o.made(await offer(turn, card('feature', 'Gift wrap')))
    await o.w.t.admin`update spec_agent_chat_messages set status = 'done', text = 'x' where id = ${turn.messageId}`
    for (const orgId of [o.A, o.B]) expect((await o.w.call(o.P.outsider, 'POST', `${o.org(orgId)}/agent-chats/${turn.chatId}/messages/${turn.messageId}/apply`, { proposalId: 'p1' })).status).toBe(404)
  })

  test('while the switch is off a new change is a spec, as before; a card from before the switch was turned off still does what it says', async () => {
    const projectId = await o.project()
    await o.feature(projectId, 'Checkout', undefined, 'checkout')
    const early = await o.turn(projectId)
    o.made(await offer(early, card('feature', 'Gift wrap')))
    await o.flip(false)
    const turn = await o.turn(projectId)
    expect(o.refused(await offer(turn, card('feature', 'Gift cards')))).toBe('type: a new change is a spec.')
    o.made(await offer(turn, card('spec', 'Checkout')))
    good(await o.apply(turn))
    expect(good(await o.apply(early)).body.proposal.applied.created).toMatchObject({ type: 'feature', name: 'gift-wrap' })
  })
})
