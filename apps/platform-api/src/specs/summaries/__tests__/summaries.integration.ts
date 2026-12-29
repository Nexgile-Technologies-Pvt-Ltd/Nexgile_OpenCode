/**
 * PGE-7 on PostgreSQL, through the real routes: what the bar of a one-page summary shows, "This is right", and the alert beside it.
 *
 * - It holds for the text and the sources that the person saw; with the next change of the text the page is a draft again, and a source
 *   that changed or is gone is named. Two people at once, two presses, a page that changed meanwhile.
 * - Who sees and who may do what: roles, a part of the project, a guest, another organisation, a token; and a source that not everybody
 *   may open is a number.
 * - With the kill switch off the pages stay, and nobody makes or confirms one.
 *
 * Run by `bun run test:platform summaries`. The tool of the agent has tests of its own (test/mcp-summary.integration.ts).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { GuestDocumentDetail, ONE_PAGE_LIMITS, ONE_PAGE_PARTS, PageAlerts, ProjectWaitList, SharedDocumentDetail } from '@nexgile/platform-client'
import { SUMMARY_LIMITS, SUMMARY_PARTS } from '@nexgile/spec-model/one-page-summary'
import { guestRows } from '../../../../test/helpers/guests.ts'
import { uniqueEmail, type Person } from '../../../../test/helpers/two-orgs.ts'
import { deleteProjectDoc } from '../../project-docs.ts'
import { deleteSpec } from '../../store.ts'
import { A, aPage, aProject, aShop, aSummary, BASKET, by, closeSummaryWorld, ctx, flag, inA, later, list, listPath, look, openSummaryWorld, OVERVIEW, P, pathOf, PAYMENT, say, textOf, w, write, type Shop } from './world.ts'

setDefaultTimeout(120_000)
beforeAll(() => openSummaryWorld('summary-routes'), 120_000)
afterAll(closeSummaryWorld, 60_000)
beforeEach(() => later())

const fails = async (call: ReturnType<typeof say>) => {
  const res = await call
  return [res.status, res.body.error?.code]
}
const alertsOf = async (documentId: string, who: Person = P.editor) => {
  const res = await w.call(who, 'GET', `/api/v1/orgs/${A}/documents/${documentId}/alerts`)
  expect(res.status).toBe(200)
  return PageAlerts.parse(res.body).items.filter((a) => a.kind === 'summary_behind')
}
const said = async (documentId: string) =>
  ((await w.t.admin`select verb from spec_activity where object_id = ${documentId} and verb like 'specs.summary.%' order by id`) as Array<{ verb: string }>).map((r) => r.verb)
const moved = (s: Shop, target = '2027-04-01') => w.t.admin`update spec_project_phases set target_date = ${target}, updated_at = ${new Date(w.clock.now)} where id = ${s.phase}`

test('the contract and the rules of the page name the same parts and the same limits', () => {
  expect([...ONE_PAGE_PARTS]).toEqual([...SUMMARY_PARTS])
  expect([ONE_PAGE_LIMITS.words, ONE_PAGE_LIMITS.statementChars, ONE_PAGE_LIMITS.sourcesPerStatement, ONE_PAGE_LIMITS.sources]).toEqual([SUMMARY_LIMITS.words, SUMMARY_LIMITS.statementChars, SUMMARY_LIMITS.sourcesPerStatement, SUMMARY_LIMITS.sources])
})

describe('This is right', () => {
  test('is said by an editor, holds until somebody changes the text, and can be taken back; each once in the activity', async () => {
    const s = await aShop()
    const id = await aSummary(s)
    const draft = await look(id)
    expect(draft.right).toBeNull()
    const res = await say(id, { right: true, seen: draft.seen }, P.mia)
    expect([res.status, res.body.right]).toEqual([200, { by: 'Mia Member', at: new Date(w.clock.now).toISOString() }])
    // everybody sees it, and pressing once more changes nothing
    const seen = await look(id, P.viewer)
    expect(seen.right?.by).toBe('Mia Member')
    later()
    const again = await say(id, { right: true, seen: seen.seen })
    expect([again.status, again.body.right]).toEqual([200, seen.right])
    expect(await said(id)).toEqual(['specs.summary.confirmed'])

    await write(id, (await textOf(id)).replace('Shoppers on the phone pay', 'People on the phone pay'))
    const changed = await look(id)
    expect(changed.right).toBeNull()
    expect((await say(id, { right: true, seen: changed.seen })).body.right.by).toBe('Eddie Editor')
    const back = await say(id, { right: false, seen: changed.seen })
    expect([back.status, back.body.right]).toEqual([200, null])
    expect((await say(id, { right: false, seen: changed.seen })).status).toBe(200)
    expect(await said(id)).toEqual(['specs.summary.confirmed', 'specs.summary.confirmed', 'specs.summary.taken_back'])
    const audits = (await w.t.admin`select action, details from audit_events where org_id = ${A} and action like 'specs.summary.%' and details->>'document_id' = ${id} order by id`) as Array<{ action: string; details: Record<string, unknown> }>
    expect(audits.map((a) => a.action)).toEqual(['specs.summary.confirmed', 'specs.summary.confirmed', 'specs.summary.taken_back'])
  })

  test('of a page or a source that changed meanwhile is refused: the person looks once more', async () => {
    const s = await aShop()
    const id = await aSummary(s)
    const before = await look(id)
    await write(id, (await textOf(id)).replace('for 30 days', 'for about 30 days'))
    expect(await fails(say(id, { right: true, seen: before.seen }))).toEqual([409, 'stale'])
    const now = await look(id)
    await moved(s)
    expect(await fails(say(id, { right: true, seen: now.seen }))).toEqual([409, 'stale'])
    expect((await look(id)).right).toBeNull()
    expect(await fails(say(id, { right: true, seen: 'nonsense' }))).toEqual([409, 'stale'])
    // what somebody typed a moment ago is in the document, and not yet in the text that is read
    await w.t.admin`update spec_documents set markdown_sha256 = ${'0'.repeat(64)} where id = ${id}`
    expect(await fails(say(id, { right: true, seen: (await look(id)).seen }))).toEqual([409, 'stale'])
    for (const body of [{}, { right: true }, { right: 'yes', seen: now.seen }, { right: true, seen: '' }, { right: true, seen: 'x'.repeat(65) }, { right: true, seen: now.seen, more: 1 }])
      expect(await fails(say(id, body as never))).toEqual([400, 'validation_failed'])
  })

  test('two people at once: both are answered, and it is said once', async () => {
    const id = await aSummary(await aShop())
    const { seen } = await look(id)
    const both = await Promise.all([say(id, { right: true, seen }, P.editor), say(id, { right: true, seen }, P.mia)])
    expect(both.map((r) => r.status)).toEqual([200, 200])
    expect(both[0]!.body.right).toEqual(both[1]!.body.right)
    expect(await said(id)).toEqual(['specs.summary.confirmed'])
  })

  test('although a source changed: the page is held against it as it is now, and the alert goes', async () => {
    const s = await aShop()
    const id = await aSummary(s)
    await say(id, { right: true, seen: (await look(id)).seen })
    later()
    await moved(s)
    expect(await alertsOf(id)).toHaveLength(1)
    const behind = await look(id)
    // still right, as a person said, with a source that is newer
    expect([behind.right?.by, behind.sources.filter((x) => x.state === 'changed').map((x) => x.title)]).toEqual(['Eddie Editor', ['Payments']])
    expect((await say(id, { right: true, seen: behind.seen }, P.mia)).body.right.by).toBe('Mia Member')
    expect([(await look(id)).sources.filter((x) => x.state !== 'same'), await alertsOf(id)]).toEqual([[], []])
    expect(await said(id)).toEqual(['specs.summary.confirmed', 'specs.summary.confirmed'])
  })
})

describe('its sources', () => {
  test('are named with their page and the version of then; changed or gone since', async () => {
    const s = await aShop()
    const id = await aSummary(s)
    const base = `/o/${encodeURIComponent(((await w.t.admin`select slug from organizations where id = ${A}`) as Array<{ slug: string }>)[0]!.slug)}/specs/${s.key}`
    const of = async () => new Map((await look(id)).sources.map((x) => [x.id, x]))
    const now = await of()
    expect(now.get(s.overview)).toMatchObject({ kind: 'document', title: 'Product overview', path: `${base}/product/product`, state: 'same', versionId: expect.any(String) })
    expect(now.get(s.basket.requirements)).toMatchObject({ title: 'Saved basket', path: `${base}/s/${s.basket.slug}/requirements` })
    expect(now.get(s.phase)).toMatchObject({ kind: 'phase', title: 'Payments', path: `${base}/items/roadmap#phase-${s.phase}`, versionId: null })
    expect(now.get(s.point)).toMatchObject({ kind: 'point', path: `${base}/open-points/OP-1` })
    const then = now.get(s.basket.requirements)!.versionId!
    await write(s.basket.requirements, BASKET.replace('30 days', '45 days'))
    const changed = (await of()).get(s.basket.requirements)!
    expect([changed.state, changed.versionId]).toEqual(['changed', then])
    const [version] = (await w.t.admin`select markdown from spec_document_versions where id = ${then}`) as Array<{ markdown: string }>
    expect(version!.markdown).toContain('30 days')
    // the version with the words that the page was made from, also when a later one with other words is as old as the page
    await w.t.admin`insert into spec_document_versions (id, org_id, project_id, document_id, kind, markdown, markdown_sha256, created_at)
      select ${Bun.randomUUIDv7()}, org_id, project_id, document_id, 'auto', 'Tried out.', ${'1'.repeat(64)}, (select compared_at from document_summaries where document_id = ${id}) from spec_document_versions where id = ${then}`
    expect((await of()).get(s.basket.requirements)!.versionId).toBe(then)
    // back as it was: nothing changed
    await write(s.basket.requirements, BASKET)
    expect((await of()).get(s.basket.requirements)!.state).toBe('same')
    await inA((tx) => deleteSpec(tx, ctx, by(), s.payment.id))
    expect((await of()).get(s.payment.requirements)).toEqual({ kind: 'document', id: s.payment.requirements, title: '', path: null, state: 'gone', versionId: null })
  })

  test('that say nothing new do not count: who is at work, or a word that a person decided nothing about', async () => {
    const s = await aShop()
    const id = await aSummary(s)
    await w.t.admin`update open_points set updated_at = ${new Date(w.clock.now)}, note = 'Asked again.' where id = ${s.point}`
    await w.t.admin`update spec_project_phases set updated_at = ${new Date(w.clock.now)}, position = 7 where id = ${s.phase}`
    expect((await look(id)).sources.filter((x) => x.state !== 'same')).toEqual([])
    await w.t.admin`update open_points set state = 'decided', decision = 'The shop carries it.', decided_at = ${new Date(w.clock.now)} where id = ${s.point}`
    expect((await look(id)).sources.filter((x) => x.state !== 'same').map((x) => x.title)).toEqual(['OP-1 Who carries the fee when a payment is taken back?'])
  })
})

describe('the alert beside it', () => {
  test('names what changed; it is gone for who said "Not now", and there again when something else changes', async () => {
    const s = await aShop()
    const id = await aSummary(s)
    expect(await alertsOf(id)).toEqual([])
    later()
    await write(s.basket.requirements, BASKET.replace('30 days', '45 days'))
    await moved(s)
    const [alert] = await alertsOf(id)
    expect(alert).toMatchObject({ kind: 'summary_behind', count: 2 })
    expect(JSON.stringify(alert)).toContain('Saved basket')
    expect(JSON.stringify(alert)).toContain('Payments')
    // on the pages that it was made from there is none
    expect(await alertsOf(s.basket.requirements)).toEqual([])
    const later14 = await w.call(P.editor, 'PUT', `/api/v1/orgs/${A}/documents/${id}/alerts/summary_behind`, { answer: 'later' })
    expect(later14.status).toBe(200)
    expect([await alertsOf(id), (await alertsOf(id, P.mia)).length]).toEqual([[], 1])
    await write(s.payment.requirements, PAYMENT.replace('5 seconds', '9 seconds'))
    expect(await alertsOf(id)).toMatchObject([{ count: 3 }])
    await inA((tx) => deleteSpec(tx, ctx, by(), s.payment.id))
    expect(await alertsOf(id)).toMatchObject([{ count: 3 }])
  })

  test('is at Home among what waits, in the same words', async () => {
    const s = await aShop()
    const id = await aSummary(s)
    later()
    await moved(s)
    const [alert] = await alertsOf(id)
    expect(alert?.count).toBe(1)
    const waiting = async (who: Person) => ProjectWaitList.parse((await w.call(who, 'GET', `/api/v1/orgs/${A}/spec-projects/${s.id}/waits`)).body).items.filter((x) => x.kind === 'page_alert').map((x) => [x.alert, x.document.documentId])
    expect(await waiting(P.editor)).toEqual([['summary_behind', id]])
    expect(await waiting(P.viewer)).toEqual([])
  })
})

describe('who sees it, and who may what', () => {
  test('everybody in the project reads it; an editor confirms, a commenter may have it brought up to date, a viewer neither', async () => {
    const s = await aShop()
    const id = await aSummary(s)
    const { seen } = await look(id)
    const rights = async (who: Person) => {
      const one = await look(id, who)
      return [one.mayConfirm, one.mayMake, (await list(s.id, who)).mayMake]
    }
    expect({ owner: await rights(P.owner), editor: await rights(P.editor), commenter: await rights(P.commenter), viewer: await rights(P.viewer) }).toEqual({ owner: [true, true, true], editor: [true, true, true], commenter: [false, true, false], viewer: [false, false, false] })
    for (const who of [P.commenter, P.viewer]) expect(await fails(say(id, { right: true, seen }, who))).toEqual([403, 'forbidden'])
    expect((await look(id)).right).toBeNull()
  })

  test('nobody from outside: another organisation, somebody without the project, no session, a token', async () => {
    const s = await aShop()
    const id = await aSummary(s)
    const { seen } = await look(id)
    for (const who of [P.outsider, P.stranger])
      expect([(await w.call(who, 'GET', pathOf(id))).status, (await say(id, { right: true, seen }, who)).status, (await w.call(who, 'GET', listPath(s.id))).status]).toEqual([404, 404, 404])
    expect((await w.call(null, 'GET', pathOf(id))).status).toBe(401)
    expect((await w.call(null, 'GET', listPath(s.id))).status).toBe(401)
    // through their own organisation it is not there either
    expect((await w.call(P.outsider, 'GET', pathOf(id, (await otherOrg())))).status).toBe(404)
    expect((await w.fetch(`http://localhost:8080${pathOf(id)}`, { headers: { Authorization: 'Bearer ngp_madeup' } })).status).toBe(401)
  })

  test('somebody with a part of the project and a guest: no list of what they do not see, and none of the buttons', async () => {
    const s = await aShop()
    const id = await aSummary(s)
    const theirs = await aPage(s.id, 'paying', 'Paying', '# Paying\n\nPeople pay.\n', 'feature')
    expect((await w.call(P.owner, 'PUT', `/api/v1/orgs/${A}/spec-projects/${s.id}/area-members/${P.part.userId}`, { role: 'editor', documentIds: [theirs] })).status).toBe(200)
    expect((await w.call(P.part, 'GET', pathOf(id))).status).toBe(404)
    const names = await w.call(P.part, 'GET', listPath(s.id))
    expect(names.status).toBe(404)
    await guestRows(w.t.admin, { orgId: A, projectId: s.id, by: P.owner.userId, userId: P.guest.userId, email: P.guest.email, role: 'editor', now: w.clock.now })
    const seen = await w.call(P.guest, 'GET', pathOf(id))
    expect([seen.status, seen.body.mayConfirm, seen.body.mayMake]).toEqual([200, false, false])
    const all = await w.call(P.guest, 'GET', listPath(s.id))
    expect([all.status, all.body.items.length, all.body.overviewId, all.body.mayMake]).toEqual([200, 1, s.overview, false])
    expect([403, 404]).toContain((await say(id, { right: true, seen: seen.body.seen }, P.guest)).status)
    // what is not there for a guest may well be there: it is a number, and nobody tells them that it is gone
    await w.t.admin`delete from spec_project_phases where id = ${s.phase}`
    const [theirView, ourView] = [await look(id, P.guest), await look(id)]
    expect([theirView.sources.some((x) => x.state === 'gone'), ourView.sources.filter((x) => x.state === 'gone').map((x) => x.id)]).toEqual([false, [s.phase]])
    expect(theirView.hidden).toBeGreaterThan(0)
  })

  // #1954: a guest who was asked to read a summary saw the names of its sources as words of its sentences
  test('whom only the page was given to, a guest or a colleague, is told that it is a summary, and nothing of what it was made from', async () => {
    const s = await aShop()
    const id = await aSummary(s)
    const guest = await w.signIn(uniqueEmail('reader', 'client.test'))
    await guestRows(w.t.admin, { orgId: A, projectId: s.id, by: P.owner.userId, userId: guest.userId, email: guest.email, documentId: id, role: 'viewer', now: w.clock.now })
    const given = await w.call(guest, 'GET', `/api/v1/orgs/${A}/guest/documents/${id}`)
    expect([given.status, GuestDocumentDetail.parse(given.body).onePage]).toEqual([200, true])
    expect(given.text).not.toContain('Saved basket')
    expect((await w.call(guest, 'GET', pathOf(id))).status).toBe(404)

    expect((await w.call(P.owner, 'PUT', `/api/v1/orgs/${A}/documents/${id}/shares/${P.stranger.userId}`, { role: 'viewer' })).status).toBe(200)
    expect((await w.call(P.owner, 'PUT', `/api/v1/orgs/${A}/documents/${s.overview}/shares/${P.stranger.userId}`, { role: 'viewer' })).status).toBe(200)
    const shared = async (documentId: string) => SharedDocumentDetail.parse((await w.call(P.stranger, 'GET', `/api/v1/orgs/${A}/shared-documents/${documentId}`)).body)
    expect([(await shared(id)).onePage, 'onePage' in (await shared(s.overview))]).toEqual([true, false])
  })

  test('a page that is no summary, one that is deleted, and one that is not there: not found', async () => {
    const s = await aShop()
    const id = await aSummary(s)
    const { seen } = await look(id)
    expect(await fails(w.call(P.editor, 'GET', pathOf(s.overview)))).toEqual([404, 'not_found'])
    expect(await fails(say(s.overview, { right: true, seen }))).toEqual([404, 'not_found'])
    expect(await fails(w.call(P.editor, 'GET', pathOf(Bun.randomUUIDv7())))).toEqual([404, 'not_found'])
    await inA((tx) => deleteProjectDoc(tx, ctx, by(), id))
    expect(await fails(w.call(P.editor, 'GET', pathOf(id)))).toEqual([404, 'not_found'])
    expect((await list(s.id)).items).toEqual([])
    const { id: quiet } = await aProject('Quiet shop')
    const quietOverview = await aPage(quiet, 'product', 'Product overview', OVERVIEW)
    expect(await list(quiet)).toEqual({ items: [], overviewId: quietOverview, mayMake: true })
    const { id: empty } = await aProject('Empty shop')
    expect(await list(empty)).toEqual({ items: [], overviewId: null, mayMake: true })
  })
})

test('with the kill switch off, or without the new screens, the pages stay and are read; nobody makes or confirms one', async () => {
  const s = await aShop()
  const id = await aSummary(s)
  const { seen } = await look(id)
  for (const key of ['specs.one_page_summaries', 'specs.new_screens']) {
    await flag(key, false)
    try {
      const one = await look(id)
      expect([key, one.mayConfirm, one.mayMake, (await list(s.id)).mayMake, (await list(s.id)).items.length]).toEqual([key, false, false, false, 1])
      expect([key, ...(await fails(say(id, { right: true, seen })))]).toEqual([key, 403, 'feature_disabled'])
    } finally {
      await flag(key, true)
    }
  }
  expect((await say(id, { right: true, seen })).status).toBe(200)
})

async function otherOrg(): Promise<string> {
  const [row] = (await w.t.admin`select org_id as id from memberships where user_id = ${P.outsider.userId} limit 1`) as Array<{ id: string }>
  return row!.id
}
