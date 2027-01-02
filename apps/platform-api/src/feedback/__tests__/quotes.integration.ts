/**
 * FB-1 on PostgreSQL through platform-api's routes: quoting the words that matter in a feedback item into a theme.
 * A quote shows on the theme's page with a link back to its item and on the item with its theme; the themes list sorts
 * by quotes or by items; an item may have quotes in several themes; deleting the item (or the theme) removes its quotes.
 * Also: who may do what, the checks on the words and their place (UTF-16 offsets, emoji, spaces, another project's
 * item), the same quote twice, the 100 quotes of an item (also when two arrive at once), removing a quote, audit rows
 * without the words, and the organisation export. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { FEEDBACK_QUOTE_LIMITS } from '@nexgile/platform-client'
import { answeredOrWaiting } from '../../../test/helpers/at-once.ts'
import { auditRows } from '../../../test/helpers/audit-rows.ts'
import { addMember, orgsWorld, twoOrgs, uniqueEmail, type OrgsWorld, type Person, type TwoOrgContext } from '../../../test/helpers/two-orgs.ts'
import { createCapturingLogger } from '../../observability/logger.ts'
import type { ExportPartContext } from '../../privacy/export-job.ts'
import { createProject, DEFAULT_SPECS_LIMITS, getProject, putMember, removeMember, type SpecsContext } from '../../specs/store.ts'
import { mergeThemes } from '../agent-changes.ts'
import { feedbackOrgPart } from '../privacy.ts'
import { unassignThemesUnlessTriager } from '../service.ts'
import { readItem, readTheme } from '../store.ts'

setDefaultTimeout(60_000)

let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let sctx: SpecsContext
const P = {} as Record<'owner' | 'admin' | 'editor' | 'viewer' | 'stranger' | 'outsider', Person>
const log = createCapturingLogger({ env: 'test', version: 'test' })
let keys = 0

const org = (orgId = A) => `/api/v1/orgs/${orgId}`
const call = (who: Person | null, method: string, path: string, body?: unknown, headers?: Record<string, string>) => w.call(who, method, path, body, headers)

interface Project {
  id: string
  key: string
}

/** A private project of A with the editor and the viewer in their roles (`orgId` B: B's owner's project). */
async function project(orgId = A): Promise<Project> {
  const owner = orgId === A ? P.owner : P.outsider
  const key = `QT${String.fromCharCode(65 + (keys % 26))}${String.fromCharCode(65 + (Math.floor(keys / 26) % 26))}`
  keys++
  const id = await w.t.db.withOrg(
    orgId,
    async (tx) => {
      const actor = { userId: owner.userId, source: 'person' as const }
      const p = await createProject(tx, sctx, actor, { name: `Quotes ${key}`, key, description: 'FB-1', visibility: 'private' })
      if (orgId === A) {
        await putMember(tx, sctx, actor, p.id, P.editor.userId, 'editor')
        await putMember(tx, sctx, actor, p.id, P.viewer.userId, 'viewer')
      }
      return p.id
    },
    { userId: owner.userId },
  )
  return { id, key }
}

async function newItem(p: Project, title: string, body: string, who: Person = P.editor, orgId = A): Promise<{ id: string; key: string }> {
  const answer = await call(who, 'POST', `${org(orgId)}/spec-projects/${p.id}/feedback`, { title, body })
  expect(answer.status).toBe(201)
  return answer.body.item
}

async function newTheme(p: Project, title: string, who: Person = P.editor, orgId = A): Promise<{ id: string; key: string; number: number }> {
  const answer = await call(who, 'POST', `${org(orgId)}/spec-projects/${p.id}/themes`, { title })
  expect(answer.status).toBe(201)
  return answer.body.theme
}

/** `words` where they first are in `body`, as the browser would send them. */
const at = (body: string, words: string, from = 0) => {
  const start = body.indexOf(words, from)
  if (start < 0) throw new Error(`"${words}" is not in the body`)
  return { text: words, start, end: start + words.length }
}

const quote = (who: Person | null, themeId: string, body: Record<string, unknown>, headers?: Record<string, string>) => call(who, 'POST', `${org()}/themes/${themeId}/quotes`, body, headers)
const quotesOf = (who: Person | null, themeId: string) => call(who, 'GET', `${org()}/themes/${themeId}/quotes`)
const itemOf = (who: Person | null, itemId: string) => call(who, 'GET', `${org()}/feedback/${itemId}`)
const themeOf = (who: Person | null, themeId: string) => call(who, 'GET', `${org()}/themes/${themeId}`)
const themesOf = (who: Person | null, p: Project, query = '') => call(who, 'GET', `${org()}/spec-projects/${p.id}/themes${query}`)
const unquote = (who: Person | null, quoteId: string) => call(who, 'DELETE', `${org()}/feedback-quotes/${quoteId}`)
const rowsOf = async (projectId: string) =>
  (await w.t.admin`select id, theme_id, item_id, text, start_offset, end_offset, created_by from feedback_quotes where project_id = ${projectId} order by created_at, id`) as Array<{
    id: string
    theme_id: string
    item_id: string
    text: string
    start_offset: number
    end_offset: number
    created_by: string | null
  }>

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'qts')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.admin = c.members.A.admin
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.outsider = c.members.B.owner
  P.stranger = await w.signIn(uniqueEmail('qts-stranger'))
  await addMember(w, A, P.stranger, 'editor')
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 1_000_000 }, now: () => w.clock.now }
})

afterAll(async () => {
  await w?.close()
})

const BODY = 'Exports time out on big projects. We need bulk export to CSV every Friday.\nAlso the button is hard to find.'

describe('quoting words of an item in a theme', () => {
  test('a quoted sentence shows on the theme with a link back to its item, and on the item with its theme; the audit row has no words', async () => {
    const p = await project()
    const item = await newItem(p, 'Bulk export', BODY)
    const theme = await newTheme(p, 'Bulk export')
    const words = at(BODY, 'We need bulk export to CSV every Friday.')

    const made = await quote(P.editor, theme.id, { itemId: item.id, ...words })
    expect(made.status).toBe(201)
    expect(made.body.quote).toMatchObject({
      projectId: p.id,
      theme: { id: theme.id, key: theme.key, title: 'Bulk export' },
      item: { id: item.id, key: item.key, title: 'Bulk export' },
      text: words.text,
      start: words.start,
      end: words.end,
      createdBy: P.editor.userId,
    })

    // the theme's page: its quotes with the item they come from, and its count
    const list = await quotesOf(P.editor, theme.id)
    expect(list.status).toBe(200)
    expect(list.body.total).toBe(1)
    expect(list.body.quotes.map((q: { id: string; text: string; item: { key: string } }) => [q.id, q.text, q.item.key])).toEqual([[made.body.quote.id, words.text, item.key]])
    expect((await themeOf(P.editor, theme.id)).body.theme.quoteCount).toBe(1)
    // the item: its quotes with their themes; quoting does not give the item a theme or change its status
    const got = (await itemOf(P.editor, item.id)).body.item
    expect(got.quotes.map((q: { theme: { key: string }; text: string }) => [q.theme.key, q.text])).toEqual([[theme.key, words.text]])
    expect([got.theme, got.status]).toEqual([null, 'new'])
    expect(got.body.slice(got.quotes[0].start, got.quotes[0].end)).toBe(words.text)

    // the audit row: ids and offsets, never the words
    const audit = (await auditRows(w.t.admin, A, 'feedback.quote_added')).filter((r) => r.details.project_id === p.id)
    expect(audit.map((r) => [r.actor_type, r.actor_id, r.target_type, r.target_id, r.details])).toEqual([
      ['user', P.editor.userId, 'feedback_quote', made.body.quote.id, { project_id: p.id, theme_id: theme.id, item_id: item.id, start: words.start, end: words.end }],
    ])
    expect(JSON.stringify(audit)).not.toContain('Friday')
    // the module's log lines: ids only
    const lines = w.logs().filter((e) => String((e as { event?: string }).event ?? '').startsWith('feedback.quote'))
    expect(lines.length).toBeGreaterThan(0)
    expect(JSON.stringify(lines)).not.toContain('Friday')
  })

  test('the same words twice in a theme are one quote (also with an Idempotency-Key); the same words in another place or theme are another', async () => {
    const p = await project()
    const body = 'Slow. Slow. Slow everywhere.'
    const item = await newItem(p, 'Speed', body)
    const speed = await newTheme(p, 'Speed')
    const perf = await newTheme(p, 'Performance')
    const first = await quote(P.editor, speed.id, { itemId: item.id, ...at(body, 'Slow.') })
    const again = await quote(P.admin, speed.id, { itemId: item.id, ...at(body, 'Slow.') })
    expect([first.status, again.status]).toEqual([201, 201])
    expect(again.body.quote.id).toBe(first.body.quote.id)
    expect(again.body.quote.createdBy).toBe(P.editor.userId)
    // the second "Slow." is another place; the same place in another theme is another quote
    const second = await quote(P.editor, speed.id, { itemId: item.id, ...at(body, 'Slow.', 1) })
    expect(second.body.quote.start).toBe(6)
    expect(second.body.quote.id).not.toBe(first.body.quote.id)
    const headers = { 'idempotency-key': `qt-${Bun.randomUUIDv7()}` }
    const inPerf = await quote(P.editor, perf.id, { itemId: item.id, ...at(body, 'Slow everywhere.') }, headers)
    const replay = await quote(P.editor, perf.id, { itemId: item.id, ...at(body, 'Slow everywhere.') }, headers)
    expect([inPerf.status, replay.status, replay.body.quote.id]).toEqual([201, 201, inPerf.body.quote.id])
    expect((await rowsOf(p.id)).length).toBe(3)
    expect((await auditRows(w.t.admin, A, 'feedback.quote_added')).filter((r) => r.details.project_id === p.id).length).toBe(3)

    // the item: quotes in two themes, in the order they are in the body
    const got = (await itemOf(P.viewer, item.id)).body.item
    expect(got.quotes.map((q: { theme: { key: string }; start: number }) => [q.start, q.theme.key])).toEqual([
      [0, speed.key],
      [6, speed.key],
      [12, perf.key],
    ])
  })

  test('two people quote the same words at the same time: one quote', async () => {
    const p = await project()
    const item = await newItem(p, 'Race', BODY)
    const theme = await newTheme(p, 'Race')
    const words = at(BODY, 'the button is hard to find.')
    const answers = await Promise.all([quote(P.editor, theme.id, { itemId: item.id, ...words }), quote(P.admin, theme.id, { itemId: item.id, ...words }), quote(P.owner, theme.id, { itemId: item.id, ...words })])
    expect(answers.map((a) => a.status)).toEqual([201, 201, 201])
    expect(new Set(answers.map((a) => a.body.quote.id)).size).toBe(1)
    expect((await rowsOf(p.id)).length).toBe(1)
  })

  test('the words must be what the item holds at that place: 422 invalid_feedback naming body.text, nothing stored', async () => {
    const p = await project()
    const item = await newItem(p, 'Checks', BODY)
    const theme = await newTheme(p, 'Checks')
    const good = at(BODY, 'bulk export')
    const refused = async (body: Record<string, unknown>, rule: string) => {
      const answer = await quote(P.editor, theme.id, { itemId: item.id, ...body })
      expect({ body, status: answer.status, code: answer.body.error?.code, field: answer.body.error?.details?.field, rule: answer.body.error?.details?.rule }).toEqual({ body, status: 422, code: 'invalid_feedback', field: 'body.text', rule })
    }
    await refused({ ...good, text: 'bulk exports' }, 'not_in_item') // other words
    await refused({ ...good, start: good.start + 1, end: good.end + 1 }, 'not_in_item') // the right words, the wrong place
    await refused({ text: 'Exports', start: 0, end: 6 }, 'not_in_item') // end - start is not the length
    await refused({ text: ' bulk export', start: good.start - 1, end: good.end }, 'not_in_item') // a leading space
    await refused({ text: '   ', start: 0, end: 3 }, 'required')
    await refused({ text: 'x'.repeat(1001), start: 0, end: 1001 }, 'max_chars')
    await refused({ text: 'find.', start: BODY.length, end: BODY.length + 5 }, 'not_in_item') // past the end
    await refused({ ...good, start: good.end, end: good.start }, 'not_in_item') // backwards
    // the binder's own checks (400): a negative, fractional or too large offset, a missing or unknown field, text over four times the limit
    expect((await quote(P.editor, theme.id, { itemId: item.id, ...good, start: -1 })).status).toBe(400)
    expect((await quote(P.editor, theme.id, { itemId: item.id, ...good, start: 1.5 })).status).toBe(400)
    expect((await quote(P.editor, theme.id, { itemId: item.id, ...good, end: 20_001 })).status).toBe(400)
    expect((await quote(P.editor, theme.id, { itemId: item.id, text: good.text })).status).toBe(400)
    expect((await quote(P.editor, theme.id, { itemId: item.id, ...good, extra: true })).status).toBe(400)
    expect((await quote(P.editor, theme.id, { itemId: item.id, text: 'x'.repeat(4001), start: 0, end: 4001 })).status).toBe(400)
    expect((await quote(P.editor, theme.id, { itemId: 'not-an-id', ...good })).status).toBe(400)
    expect(await rowsOf(p.id)).toEqual([])
    // and right, it is stored
    expect((await quote(P.editor, theme.id, { itemId: item.id, ...good })).status).toBe(201)
  })

  test('offsets count UTF-16 code units, as the browser does: emoji, accents and line breaks quote exactly', async () => {
    const p = await project()
    const body = 'Café crashes 💥 when I paste 👩‍💻 code.\r\nPlease fix — it’s urgent!'
    const item = await newItem(p, 'Unicode', body)
    const theme = await newTheme(p, 'Unicode')
    for (const words of ['💥 when I paste 👩‍💻 code.', 'Please fix — it’s urgent!', 'Café', 'code.\r\nPlease']) {
      const answer = await quote(P.editor, theme.id, { itemId: item.id, ...at(body, words) })
      expect({ words, status: answer.status, text: answer.body.quote?.text }).toEqual({ words, status: 201, text: words })
    }
    // half an emoji is not the item's text, alone or before its next word
    const emoji = body.indexOf('💥')
    const half = await quote(P.editor, theme.id, { itemId: item.id, text: body.slice(emoji, emoji + 1), start: emoji, end: emoji + 1 })
    expect([half.status, half.body.error?.details?.rule]).toEqual([422, 'not_in_item'])
    const otherHalf = await quote(P.editor, theme.id, { itemId: item.id, text: body.slice(emoji + 1, emoji + 7), start: emoji + 1, end: emoji + 7 })
    expect([otherHalf.status, otherHalf.body.error?.details?.rule]).toEqual([422, 'not_in_item'])
    const got = (await itemOf(P.editor, item.id)).body.item as { body: string; quotes: Array<{ text: string; start: number; end: number }> }
    for (const q of got.quotes) expect(got.body.slice(q.start, q.end)).toBe(q.text)
  })

  test('an item of another project, or of another organisation, or that is not there: 400 naming body.itemId, as for a theme in triage', async () => {
    const p = await project()
    const other = await project()
    const theme = await newTheme(p, 'Mine')
    const elsewhere = await newItem(other, 'Elsewhere', BODY)
    const bProject = await project(c.orgB.id)
    const bItem = await newItem(bProject, 'B item', BODY, P.outsider, c.orgB.id)
    for (const itemId of [elsewhere.id, bItem.id, Bun.randomUUIDv7()]) {
      const answer = await quote(P.editor, theme.id, { itemId, ...at(BODY, 'bulk export') })
      expect([answer.status, answer.body.error?.code, answer.body.error?.details?.[0]?.path]).toEqual([400, 'validation_failed', 'body.itemId'])
    }
    expect(await rowsOf(p.id)).toEqual([])
  })
})

describe('who may do what', () => {
  test('Viewers read quotes and are 403 on quoting and removing; people without a role and other organisations 404; signed out 401', async () => {
    const p = await project()
    const item = await newItem(p, 'Roles', BODY, P.viewer)
    const theme = await newTheme(p, 'Roles')
    const words = { itemId: item.id, ...at(BODY, 'Exports time out on big projects.') }
    const made = (await quote(P.editor, theme.id, words)).body.quote
    expect((await quotesOf(P.viewer, theme.id)).status).toBe(200)
    expect((await itemOf(P.viewer, item.id)).body.item.quotes.length).toBe(1)
    expect((await quote(P.viewer, theme.id, { itemId: item.id, ...at(BODY, 'every Friday.') })).status).toBe(403)
    expect((await unquote(P.viewer, made.id)).status).toBe(403)
    for (const who of [P.stranger, P.outsider]) {
      expect((await quotesOf(who, theme.id)).status).toBe(404)
      expect((await quote(who, theme.id, { itemId: item.id, ...at(BODY, 'every Friday.') })).status).toBe(404)
      expect((await unquote(who, made.id)).status).toBe(404)
    }
    // B's owner, with B's orgId in the path and A's ids: 404
    expect((await call(P.outsider, 'GET', `${org(c.orgB.id)}/themes/${theme.id}/quotes`)).status).toBe(404)
    expect((await call(P.outsider, 'DELETE', `${org(c.orgB.id)}/feedback-quotes/${made.id}`)).status).toBe(404)
    for (const [method, path] of [
      ['GET', `${org()}/themes/${theme.id}/quotes`],
      ['POST', `${org()}/themes/${theme.id}/quotes`],
      ['DELETE', `${org()}/feedback-quotes/${made.id}`],
    ] as const) {
      expect((await call(null, method, path, method === 'POST' ? words : undefined)).status).toBe(401)
    }
    // organisation owners and admins are the project's admins
    expect((await quote(P.admin, theme.id, { itemId: item.id, ...at(BODY, 'every Friday.') })).status).toBe(201)
    expect((await rowsOf(p.id)).length).toBe(2)
  })

  test('removing a quote: gone from the theme and the item, the count drops, an audit row; again 404', async () => {
    const p = await project()
    const item = await newItem(p, 'Remove', BODY)
    const theme = await newTheme(p, 'Remove')
    const a = (await quote(P.editor, theme.id, { itemId: item.id, ...at(BODY, 'bulk export') })).body.quote
    const b = (await quote(P.editor, theme.id, { itemId: item.id, ...at(BODY, 'every Friday') })).body.quote
    expect((await themeOf(P.editor, theme.id)).body.theme.quoteCount).toBe(2)
    expect((await unquote(P.owner, a.id)).body).toEqual({ deleted: true })
    expect((await quotesOf(P.editor, theme.id)).body.quotes.map((q: { id: string }) => q.id)).toEqual([b.id])
    expect((await itemOf(P.editor, item.id)).body.item.quotes.map((q: { id: string }) => q.id)).toEqual([b.id])
    expect((await themeOf(P.editor, theme.id)).body.theme.quoteCount).toBe(1)
    expect((await unquote(P.owner, a.id)).status).toBe(404)
    expect((await unquote(P.owner, Bun.randomUUIDv7())).status).toBe(404)
    const removed = (await auditRows(w.t.admin, A, 'feedback.quote_removed')).filter((r) => r.details.project_id === p.id)
    expect(removed.map((r) => [r.actor_id, r.target_id, r.details])).toEqual([[P.owner.userId, a.id, { project_id: p.id, theme_id: theme.id, item_id: item.id, start: a.start, end: a.end }]])
    // the words can be quoted again
    expect((await quote(P.editor, theme.id, { itemId: item.id, ...at(BODY, 'bulk export') })).status).toBe(201)
  })
})

describe('sorting themes by quotes or by items', () => {
  test('sort=quotes puts the theme with most quotes first, sort=items the one with most items; ties by number; the default is by number', async () => {
    const p = await project()
    const one = await newTheme(p, 'One quote, three items')
    const three = await newTheme(p, 'Three quotes, one item')
    const none = await newTheme(p, 'Nothing')
    const two = await newTheme(p, 'Two quotes, two items')
    const items = []
    for (let i = 0; i < 4; i++) items.push(await newItem(p, `Item ${i}`, `${BODY} (${i})`))
    const give = async (themeId: string, itemIds: string[]) => {
      for (const id of itemIds) {
        const fresh = (await itemOf(P.editor, id)).body.item
        expect((await call(P.editor, 'PATCH', `${org()}/feedback/${id}`, { themeId, updatedAt: fresh.updatedAt })).status).toBe(200)
      }
    }
    await give(one.id, [items[0]!.id, items[1]!.id, items[2]!.id])
    await give(two.id, [items[3]!.id])
    // the quotes come from any item: an item may back several themes
    for (const words of ['Exports time out', 'bulk export', 'every Friday']) expect((await quote(P.editor, three.id, { itemId: items[0]!.id, ...at(BODY, words) })).status).toBe(201)
    for (const words of ['hard to find', 'to CSV']) expect((await quote(P.editor, two.id, { itemId: items[1]!.id, ...at(BODY, words) })).status).toBe(201)
    expect((await quote(P.editor, one.id, { itemId: items[3]!.id, ...at(BODY, 'button') })).status).toBe(201)
    await give(three.id, [])

    const keys = async (query: string) => (await themesOf(P.viewer, p, query)).body.items.map((t: { key: string }) => t.key)
    expect(await keys('')).toEqual([one.key, three.key, none.key, two.key])
    expect(await keys('?sort=number')).toEqual([one.key, three.key, none.key, two.key])
    expect(await keys('?sort=quotes')).toEqual([three.key, two.key, one.key, none.key])
    expect(await keys('?sort=items')).toEqual([one.key, two.key, three.key, none.key])
    const listed = (await themesOf(P.viewer, p, '?sort=quotes')).body.items as Array<{ key: string; quoteCount: number; counts: { total: number } }>
    expect(listed.map((t) => [t.key, t.quoteCount, t.counts.total])).toEqual([
      [three.key, 3, 0],
      [two.key, 2, 1],
      [one.key, 1, 3],
      [none.key, 0, 0],
    ])
    // with a status filter, and an unknown sort is refused
    expect((await call(P.editor, 'PATCH', `${org()}/themes/${three.id}`, { status: 'planned' })).status).toBe(200)
    expect(await keys('?status=open&sort=quotes')).toEqual([two.key, one.key, none.key])
    expect((await themesOf(P.viewer, p, '?sort=newest')).status).toBe(400)
  })
})

describe('several people at the same moment', () => {
  test('two themes are merged while somebody sorts a message into one of them and quotes it: nobody gets a deadlock', async () => {
    const p = await project()
    const body = 'The export is slow'
    const item = await newItem(p, 'Export', body)
    const [from, into, third] = [await newTheme(p, 'Export'), await newTheme(p, 'Exports'), await newTheme(p, 'Slow')]
    const sorted = async (themeId: string) => call(P.editor, 'PATCH', `${org()}/feedback/${item.id}`, { themeId, updatedAt: (await itemOf(P.editor, item.id)).body.item.updatedAt })
    expect((await sorted(from.id)).status).toBe(200)
    let sort: ReturnType<typeof call> | undefined
    await w.t.db.withOrg(
      A,
      async (tx) => {
        // the merge has its themes, and comes to their messages a moment later
        for (const theme of [from, into].sort((x, y) => (x.id < y.id ? -1 : 1))) await readTheme(tx, theme.id, { forUpdate: true })
        sort = sorted(into.id)
        await answeredOrWaiting(w, sort)
        await mergeThemes(tx, { audit: w.deps.auditSink, now: () => w.clock.now }, { userId: P.owner.userId }, p.id, into.id, [from.id], { stale: true })
      },
      { userId: P.owner.userId },
    )
    expect((await sort!).status).toBe(200)
    expect((await itemOf(P.editor, item.id)).body.item.theme.id).toBe(into.id)
    // and each name of a theme or a message is free while somebody changes it
    await w.t.db.withOrg(A, async (tx) => {
      await readTheme(tx, third.id, { forUpdate: true })
      const quoted = quote(P.editor, third.id, { itemId: item.id, ...at(body, 'slow') })
      await answeredOrWaiting(w, quoted)
      await readItem(tx, item.id, { forUpdate: true })
    })
    expect((await quotesOf(P.editor, third.id)).body.total).toBe(1)
  })

  test('a spec, or a work item, is made from a theme while its assignee is taken off the project: both go through', async () => {
    for (const what of ['specs', 'work-items']) {
      const p = await project()
      const theme = await newTheme(p, 'Export')
      expect((await call(P.editor, 'PATCH', `${org()}/themes/${theme.id}`, { assigneeId: P.editor.userId })).status).toBe(200)
      let made: ReturnType<typeof call> | undefined
      await w.t.db.withOrg(
        A,
        async (tx) => {
          // whoever changes the members has the project, and comes to their themes a moment later
          await getProject(tx, p.id, { forUpdate: true })
          made = call(P.owner, 'POST', `${org()}/themes/${theme.id}/${what}`, what === 'specs' ? {} : undefined)
          expect(await answeredOrWaiting(w, made)).toBe('waiting')
          await removeMember(tx, sctx, { userId: P.owner.userId, source: 'person' }, p.id, P.editor.userId)
          await unassignThemesUnlessTriager(tx, new Date(w.clock.now), p.id, P.editor.userId)
        },
        { userId: P.owner.userId },
      )
      expect((await made!).status).toBe(201)
      expect((await themeOf(P.owner, theme.id)).body.theme.assignee).toBeNull()
    }
  })
})

describe('limits and deletion', () => {
  test('an item holds at most 100 quotes: the 101st is 422 limit_reached, a quote that is there is still answered, and two at once at 99 make one', async () => {
    const p = await project()
    const body = Array.from({ length: 120 }, (_, i) => `w${String(i).padStart(3, '0')}`).join(' ')
    const item = await newItem(p, 'Many quotes', body)
    const theme = await newTheme(p, 'Many quotes')
    // 98 quotes written directly (the API's write limit is 120 a minute per person)
    for (let i = 0; i < FEEDBACK_QUOTE_LIMITS.perItem - 2; i++) {
      const words = at(body, `w${String(i).padStart(3, '0')}`)
      await w.t.admin`insert into feedback_quotes (id, org_id, project_id, theme_id, item_id, text, start_offset, end_offset, created_by)
        values (${Bun.randomUUIDv7()}, ${A}, ${p.id}, ${theme.id}, ${item.id}, ${words.text}, ${words.start}, ${words.end}, ${P.editor.userId})`
    }
    const ninetyNinth = await quote(P.editor, theme.id, { itemId: item.id, ...at(body, 'w098') })
    expect(ninetyNinth.status).toBe(201)
    // two different quotes at once, at 99: the item's row is locked, so exactly one becomes the 100th
    const both = await Promise.all([quote(P.editor, theme.id, { itemId: item.id, ...at(body, 'w099') }), quote(P.admin, theme.id, { itemId: item.id, ...at(body, 'w100') })])
    expect(both.map((a) => a.status).sort()).toEqual([201, 422])
    expect(both.find((a) => a.status === 422)?.body.error?.code).toBe('limit_reached')
    expect((await rowsOf(p.id)).length).toBe(FEEDBACK_QUOTE_LIMITS.perItem)
    const over = await quote(P.editor, theme.id, { itemId: item.id, ...at(body, 'w110') })
    expect([over.status, over.body.error?.code]).toEqual([422, 'limit_reached'])
    // a quote that is there answers itself, at the limit too
    const same = await quote(P.editor, theme.id, { itemId: item.id, ...at(body, 'w098') })
    expect([same.status, same.body.quote.id]).toEqual([201, ninetyNinth.body.quote.id])
    // the item's answer lists all 100, in body order; another item is not affected
    const got = (await itemOf(P.editor, item.id)).body.item.quotes as Array<{ start: number }>
    expect(got.length).toBe(FEEDBACK_QUOTE_LIMITS.perItem)
    expect(got.map((q) => q.start)).toEqual([...got.map((q) => q.start)].sort((x, y) => x - y))
    const another = await newItem(p, 'Another', body)
    expect((await quote(P.editor, theme.id, { itemId: another.id, ...at(body, 'w110') })).status).toBe(201)
  })

  test('deleting the item removes its quotes; deleting a theme removes its quotes; the other item and theme keep theirs', async () => {
    const p = await project()
    const keep = await newItem(p, 'Keep', BODY)
    const gone = await newItem(p, 'Gone', BODY)
    const t1 = await newTheme(p, 'Theme one')
    const t2 = await newTheme(p, 'Theme two')
    for (const [themeId, itemId] of [
      [t1.id, keep.id],
      [t1.id, gone.id],
      [t2.id, keep.id],
      [t2.id, gone.id],
    ] as const) {
      expect((await quote(P.editor, themeId, { itemId, ...at(BODY, 'bulk export') })).status).toBe(201)
    }
    expect((await rowsOf(p.id)).length).toBe(4)
    await w.t.admin`delete from feedback_items where id = ${gone.id}`
    const left = await rowsOf(p.id)
    expect(left.map((r) => [r.theme_id, r.item_id])).toEqual([
      [t1.id, keep.id],
      [t2.id, keep.id],
    ])
    expect((await quotesOf(P.editor, t1.id)).body.quotes.map((q: { item: { id: string } }) => q.item.id)).toEqual([keep.id])
    expect((await themeOf(P.editor, t1.id)).body.theme.quoteCount).toBe(1)
    await w.t.admin`delete from feedback_themes where id = ${t2.id}`
    expect((await rowsOf(p.id)).map((r) => r.theme_id)).toEqual([t1.id])
    expect((await itemOf(P.editor, keep.id)).body.item.quotes.map((q: { theme: { id: string } }) => q.theme.id)).toEqual([t1.id])
  })

  test('a quoter who is deleted leaves the quote with no person; the organisation export holds the quotes', async () => {
    const p = await project()
    const item = await newItem(p, 'Export', BODY)
    const theme = await newTheme(p, 'Export')
    const made = (await quote(P.editor, theme.id, { itemId: item.id, ...at(BODY, 'to CSV every Friday') })).body.quote

    const files = new Map<string, unknown>()
    const ctx = {
      exportId: Bun.randomUUIDv7(),
      kind: 'org',
      orgId: A,
      userId: P.owner.userId,
      db: w.t.db,
      archive: { addJson: (path: string, v: unknown) => files.set(path, v), addRedactedJson: (path: string, v: unknown) => files.set(path, v), addText: (path: string, v: string) => files.set(path, v), addStream: () => undefined },
      count: () => undefined,
      note: () => undefined,
      log: log.logger,
      signal: new AbortController().signal,
      now: new Date(w.clock.now),
      deps: {},
    } as unknown as ExportPartContext
    await feedbackOrgPart(ctx)
    expect(files.get(`specs/${p.key}/feedback-quotes.json`)).toEqual([
      { id: made.id, orgId: A, projectId: p.id, themeId: theme.id, itemId: item.id, text: 'to CSV every Friday', start: made.start, end: made.end, createdBy: P.editor.userId, createdAt: made.createdAt },
    ])

    const leaver = await w.signIn(uniqueEmail('qts-leaver'))
    await addMember(w, A, leaver, 'admin')
    const byLeaver = (await quote(leaver, theme.id, { itemId: item.id, ...at(BODY, 'Exports') })).body.quote
    await w.t.admin`delete from users where id = ${leaver.userId}`
    const row = (await rowsOf(p.id)).find((r) => r.id === byLeaver.id)
    expect(row?.created_by).toBeNull()
    expect((await quotesOf(P.editor, theme.id)).body.quotes.find((q: { id: string }) => q.id === byLeaver.id)?.createdBy).toBeNull()
  })

  test('an archived project: its quotes and quoting answer 404', async () => {
    const p = await project()
    const item = await newItem(p, 'Archived', BODY)
    const theme = await newTheme(p, 'Archived')
    const made = (await quote(P.editor, theme.id, { itemId: item.id, ...at(BODY, 'bulk export') })).body.quote
    await w.t.admin`update spec_projects set archived_at = now() where id = ${p.id}`
    expect((await quotesOf(P.editor, theme.id)).status).toBe(404)
    expect((await quote(P.editor, theme.id, { itemId: item.id, ...at(BODY, 'every Friday') })).status).toBe(404)
    expect((await unquote(P.editor, made.id)).status).toBe(404)
  })
})
