/**
 * SOU-3 on PostgreSQL: who sees what of a changed value, and who may do what about it.
 *
 * - Each role, somebody with a part of the project only, somebody without a role, another organisation, nobody; with a session and with a token.
 * - What a person may not open: counted without its name, and for somebody with a part of the project not even that.
 * - Requests that are wrong: nothing is stored.
 * - A project of 1,000 pages: the first list, the whole one, and what the page asks for when it opens.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { VALUE_CHANGE_LIMITS, type ValueChange, type ValueChanges } from '@nexgile/platform-client'
import { withCode } from '../service.ts'
import { manyLike } from '../../../../test/helpers/many-rows.ts'
import { addMember, type Person } from '../../../../test/helpers/two-orgs.ts'
import { valueWorld, type Page, type Scene, type World } from './world.ts'

setDefaultTimeout(120_000)

let x: World
let supplier: Person
let stranger: Person
beforeAll(async () => {
  x = await valueWorld('value-people')
  supplier = await x.w.signIn(`value-supplier-${Date.now().toString(36)}@a.test`)
  stranger = await x.w.signIn(`value-stranger-${Date.now().toString(36)}@a.test`)
  for (const p of [supplier, stranger]) await addMember(x.w, x.A, p, 'editor')
}, 120_000)
afterAll(async () => x?.close(), 60_000)
beforeEach(async () => x.reset())

const FEATURE = '# About\n\nInvoices are approved.\n\n## Behaviour and rules\n\n- REQ-PAY-001: The system shall ask a second person to approve an invoice over 5,000 euros.\n'

interface Set {
  s: Scene
  feature: Page
  open: Page
  secret: Page
  c: ValueChange
}
async function set(): Promise<Set> {
  const s = await x.scene({ code: true })
  const feature = await x.page(s, 'feature', 'Approval', FEATURE)
  const open = await x.page(s, 'feature', 'Payment', '# About\n\n## Behaviour and rules\n\n- REQ-PAY-009: Over 5,000 euros a payment waits for a day.\n')
  const secret = await x.page(s, 'feature', 'Margins', '# About\n\n## Behaviour and rules\n\n- REQ-MAR-001: Above 5,000 euros the margin is smaller.\n')
  x.agent.code = () => [{ path: 'src/rules/limits.ts', line: 12, text: '\nconst APPROVAL_LIMIT = 5000\n' }]
  await x.edit(feature.id, '5,000 euros', '10,000 euros')
  await x.settle()
  return { s, feature, open, secret, c: await x.only(s) }
}
const ROUTES = ['change', 'flag', 'other', 'back', 'item'] as const
/** What every route answers this person. */
async function answersTo(who: Person | null, s: Scene, c: ValueChange, via = x.app, url = s.url): Promise<number[]> {
  const out = [(await via.call(who, 'GET', url)).status, (await via.call(who, 'GET', `${url}/${c.id}`)).status]
  for (const what of ROUTES) out.push((await via.call(who, 'POST', `${url}/${c.id}/${what}`, what === 'back' || what === 'item' ? undefined : { placeIds: [c.places[0]!.id] })).status)
  return out
}
const untouched = async (s: Scene) =>
  ((await x.w.t.admin`select (select jsonb_agg(jsonb_build_array(c.state, c.put_by, c.item_id)) from value_changes c where c.project_id = ${s.projectId}) as changes, (select count(*)::int from value_change_places p where p.project_id = ${s.projectId} and (p.state <> 'open' or p.wanted is not null or p.judged_by = 'person')) as places, (select count(*)::int from work_items w where w.project_id = ${s.projectId}) as items`) as unknown[])[0]

describe('who may do what', () => {
  test('a viewer reads and does nothing, a commenter leaves flags and suggestions, an editor all of it; strangers and other organisations hear nothing', async () => {
    const { s, c } = await set()
    const before = await untouched(s)
    expect(await answersTo(x.P.viewer, s, c)).toEqual([200, 200, 403, 403, 403, 403, 403])
    expect(await answersTo(stranger, s, c)).toEqual(Array(7).fill(404))
    expect(await answersTo(x.P.outsider, s, c)).toEqual(Array(7).fill(404))
    // their own organisation, with the ids of this one
    expect(await answersTo(x.P.outsider, s, c, x.app, s.url.replace(x.A, x.B))).toEqual(Array(7).fill(404))
    expect(await answersTo(null, s, c)).toEqual(Array(7).fill(401))
    expect(await untouched(s)).toEqual(before)
    const allowed = async (who: Person) => (await x.get(s, c.id, who)).allowed
    expect([await allowed(x.P.viewer), await allowed(x.P.commenter), await allowed(x.P.second), await allowed(x.P.editor)]).toEqual([[], ['change', 'flag', 'other'], ['change', 'flag', 'other', 'item'], ['change', 'flag', 'other', 'item']])
    // what is refused is refused in words that name nothing
    const hidden = await x.app.call(x.P.outsider, 'GET', `${s.url}/${c.id}`)
    expect(JSON.stringify(hidden.body)).not.toContain('Approval')
  })

  test('a token of a person or a program reaches none of it: these are decisions in a browser', async () => {
    const { s, c } = await set()
    const before = await untouched(s)
    const token = async (who: Person, scopes: string[]) => {
      // they signed in a moment ago
      await x.w.t.admin`update user_sessions set authenticated_at = ${new Date(x.w.clock.now)} where user_id = ${who.userId}`
      const res = await x.app.call(who, 'POST', `${x.org()}/me/api-tokens`, { name: 'Test', scopes, expiresInDays: 30 })
      expect([res.status, res.status === 201 ? null : res.body]).toEqual([201, null])
      return res.body.token as string
    }
    const by = async (secret: string, method: string, path: string, body?: object) => (await x.app.request(path, { method, headers: { authorization: `Bearer ${secret}`, ...(body ? { 'content-type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) })).status
    const all = async (secret: string) => [await by(secret, 'GET', s.url), await by(secret, 'GET', `${s.url}/${c.id}`), ...(await Promise.all(ROUTES.map((what) => by(secret, 'POST', `${s.url}/${c.id}/${what}`, what === 'back' || what === 'item' ? undefined : { placeIds: [c.places[0]!.id] }))))]
    expect(await all(await token(x.P.viewer, ['specs:read', 'specs:write']))).toEqual(Array(7).fill(401))
    expect(await all(await token(x.P.editor, ['specs:read', 'specs:write']))).toEqual(Array(7).fill(401))
    expect(await untouched(s)).toEqual(before)
  })

  // SGN-7: they find no trace of the rest. A number of others would answer whoever looks for a value there by changing it on their own page.
  test('who has a part of the project sees the places in it, and nothing of the others', async () => {
    const { s, feature, open, secret, c } = await set()
    const give = async (ids: string[]) => {
      const res = await x.app.call(x.P.owner, 'PUT', `${x.org()}/spec-projects/${s.projectId}/area-members/${supplier.userId}`, { role: 'editor', documentIds: ids })
      expect([res.status, res.status === 200 ? null : res.body]).toEqual([200, null])
    }
    await give([feature.id, open.id])
    const seen = await x.get(s, c.id, supplier)
    expect([seen.places.map((p) => p.name), seen.hidden, seen.counts.places]).toEqual([['Payment'], 0, 1])
    expect(JSON.stringify(seen)).not.toMatch(/Margin|limits\.ts/)
    // what they may not see they cannot name either
    const named = await x.act(s, c.id, 'change', c.places.filter((p) => p.documentId === secret.id), supplier)
    expect([named.status, named.body.error.details]).toEqual([400, [{ path: 'body.placeIds.0', message: 'is not a place of this change' }]])
    const done = await x.done(s, c.id, 'change', seen.places, supplier)
    expect(done.places.map((p) => [p.name, p.state, p.reason, p.way])).toEqual([['Payment', 'changed', null, null]])
    expect([done.counts.changed, await x.markdownOf(open.id).then((t) => t.includes('10,000 euros')), await x.markdownOf(secret.id).then((t) => t.includes('5,000 euros'))]).toEqual([1, true, true])
    // the others still have the rest
    expect((await x.get(s, c.id)).places.filter((p) => p.state === 'open' && p.isWritable).map((p) => p.name)).toEqual(['Margins'])
    // what they decide in their part is looked for in all of it, for the others; no agent reads the rest in their name
    await x.edit(open.id, 'for a day', 'for 3 days', { who: supplier })
    const waits = await x.page(s, 'product', 'Waiting', '# Waiting\n\nA payment waits for 3 days.\n')
    await x.edit(open.id, 'for 3 days', 'for 5 days', { who: supplier })
    await x.settle()
    const theirs = (await x.list(s)).find((l) => l.now === '5 days')!
    const whole = await x.get(s, theirs.id)
    expect([whole.places.map((p) => [p.documentId, p.means]), whole.meaningError, (await x.list(s, supplier)).some((l) => l.id === theirs.id)]).toEqual([[[waits.id, 'unsure']], 'no_role', false])
    // on a page of another part something changed: they hear nothing of it
    await give([open.id])
    expect(await x.list(s, supplier)).toEqual([])
    expect((await x.app.call(supplier, 'GET', `${s.url}/${c.id}`)).status).toBe(404)
  })

  test('lines of a repository that a person may not open at the Git host are left out, and counted', () => {
    const place = (id: string, name: string, foundOn: string) => ({ id, name, foundOn, means: 'same', path: 'a.ts', line: 1, sentence: 'const LIMIT = 5000', state: 'open' })
    const json = { kind: 'value', was: '5,000 euros', now: '10,000 euros', places: [place('1', 'Page', 'page'), place('2', 'org/open', 'code'), place('3', 'org/closed', 'code')], hidden: 1, allowed: ['change', 'item'], item: { title: 'x', lines: [], itemId: null, itemKey: null } } as unknown as ValueChange
    const repositories = new Map([['2', 'R-OPEN'], ['3', 'r-closed']])
    expect(withCode({ json, repositories }, null)).toBe(json)
    const some = withCode({ json, repositories }, new Set(['r-open']))
    expect([some.places.map((p) => p.id), some.hidden, some.item!.lines.map((l) => l.repository), some.allowed]).toEqual([['1', '2'], 2, ['org/open'], ['change', 'item']])
    const none = withCode({ json, repositories }, new Set())
    expect([none.places.map((p) => p.id), none.hidden, none.item, none.allowed]).toEqual([['1'], 3, null, ['change']])
  })
})

describe('what is asked wrongly', () => {
  test('an empty body, an unknown field, a wrong type, too many, places of another change: 400 with the field, and nothing is stored', async () => {
    const { s, c } = await set()
    const other = await set()
    const before = await untouched(s)
    const say = async (body: unknown, what = 'change') => {
      const res = await x.app.call(x.P.editor, 'POST', `${s.url}/${c.id}/${what}`, body)
      return [res.status, (res.body.error.details as Array<{ path: string }>)[0]?.path]
    }
    const id = c.places[0]!.id
    for (const what of ['change', 'flag', 'other']) {
      expect(await say(undefined, what)).toEqual([400, 'body'])
      expect(await say({}, what)).toEqual([400, 'body.placeIds'])
      expect(await say({ placeIds: [] }, what)).toEqual([400, 'body.placeIds'])
      expect(await say({ placeIds: 'all' }, what)).toEqual([400, 'body.placeIds'])
      expect(await say({ placeIds: [id], all: true }, what)).toEqual([400, 'body.all'])
      expect(await say({ placeIds: ['1'] }, what)).toEqual([400, 'body.placeIds.0'])
      expect(await say({ placeIds: Array(501).fill(id) }, what)).toEqual([400, 'body.placeIds'])
      expect(await say({ placeIds: [other.c.places[0]!.id] }, what)).toEqual([400, 'body.placeIds.0'])
    }
    expect((await x.app.call(x.P.editor, 'GET', `${s.url}?documentId=x`)).status).toBe(400)
    expect((await x.app.call(x.P.editor, 'GET', `${s.url}/${Bun.randomUUIDv7()}`)).status).toBe(404)
    // a change of another project
    expect((await x.app.call(x.P.editor, 'GET', `${other.s.url}/${c.id}`)).status).toBe(404)
    expect(await untouched(s)).toEqual(before)
    // the same place named twice is one
    expect((await x.act(s, c.id, 'change', [c.places[0]!, c.places[0]!])).status).toBe(200)
    await x.settle()
    expect((await x.get(s, c.id)).counts.changed).toBe(1)
  })

  test('with the switch off: 403 for every route, no look and no write, and pages are saved as before', async () => {
    const { s, open, c } = await set()
    x.on['specs.full_depth'] = false
    // only going back is there still, and nothing was written that could
    expect(await answersTo(x.P.editor, s, c)).toEqual([403, 403, 403, 403, 403, 409, 403])
    const before = await untouched(s)
    await x.edit(open.id, 'a day', 'two days')
    await x.settle()
    expect([await untouched(s), (await x.w.t.admin`select 1 from value_change_looks`).length]).toEqual([before, 0])
  })
})

test('with more changes that wait than one answer lists, it says how many more there are', async () => {
  const { s, feature, c } = await set()
  const listed = async () => (await x.app.call(x.P.editor, 'GET', `${s.url}?documentId=${feature.id}`)).body as ValueChanges
  const copy = async (count: number, state: string, at: string) => {
    const ids = await manyLike(x.w.t.admin, 'value_changes', c.id, count, { change_key: `'${state} ${at} ' || n`, state: `'${state}'`, created_at: `t.created_at + interval '${at}'` })
    for (const p of c.places) await manyLike(x.w.t.admin, 'value_change_places', p.id, count, { change_id: `('{${ids.join(',')}}'::uuid[])[n]` })
  }
  // those that ended are not counted: they ask for nothing
  await copy(3, 'changed', '1 minute')
  await copy(VALUE_CHANGE_LIMITS.listed - 1, 'open', '1 minute')
  const all = await listed()
  expect([all.changes.map((l) => l.state), all.more]).toEqual([Array(VALUE_CHANGE_LIMITS.listed).fill('open'), undefined])
  await copy(7, 'open', '2 minutes')
  const some = await listed()
  expect([some.changes.length, some.more]).toEqual([VALUE_CHANGE_LIMITS.listed, 7])
})

describe('a project of 1,000 pages', () => {
  test('the first list is there in a second and the whole one in 30; what a page asks for when it opens is quick', async () => {
    const s = await x.scene({ code: true })
    const feature = await x.page(s, 'feature', 'Approval', FEATURE)
    const filler = Array.from({ length: 40 }, (_, i) => `## Part ${i + 1}\n\nThe system keeps ${i + 12} copies for ${i + 3} years, sends 1${String(i).padStart(3, '0')} letters a day and answers within ${i + 1} seconds.\n`).join('\n')
    await x.w.t.admin`
      insert into spec_documents (id, org_id, project_id, kind, name, title, markdown, markdown_sha256, size_bytes, revision, created_at, updated_at)
      select gen_random_uuid(), ${x.A}, ${s.projectId}, 'product', 'filler-' || n, 'Filler ' || n, m.text, encode(sha256(convert_to(m.text, 'UTF8')), 'hex'), octet_length(m.text), 1, now(), now()
      from generate_series(1, 1000) n, lateral (select '# Filler ' || n || E'\n\n' || ${filler} || case when n % 25 = 0 then E'\n\nOver 5,000 euros somebody looks at it.\n' else E'\n' end as text) m`
    x.agent.code = () => [{ path: 'src/rules/limits.ts', line: 12, text: '\nconst APPROVAL_LIMIT = 5000\n' }]
    const { id } = await x.suggestion(feature.id, '5,000 euros', '10,000 euros')
    let at = performance.now()
    expect((await x.app.call(x.P.editor, 'POST', `${x.org()}/suggestions/${id}/accept`, {})).status).toBe(200)
    const accepted = performance.now() - at
    at = performance.now()
    await x.until(async () => (await x.list(s)).length === 1)
    const first = performance.now() - at
    await x.settle()
    const whole = performance.now() - at
    const c = await x.only(s)
    expect([c.counts.places, c.counts.same, c.isWhole, c.item?.lines.length, c.counts.code]).toEqual([40, 40, true, 1, 1])
    // 1,000 changes of the last days, each with places
    await x.w.t.admin`
      insert into value_changes (id, org_id, project_id, kind, was, now, change_key, facts, document_id, origins, how, decided_by, decided_at, state, meaning, created_at, updated_at)
      select gen_random_uuid(), org_id, project_id, kind, was, now, change_key || n, facts, document_id, origins, how, decided_by, decided_at, 'changed', 'said', now() - n * interval '1 minute', now() from value_changes, generate_series(1, 1000) n where id = ${c.id}`
    await x.w.t.admin`
      insert into value_change_places (id, org_id, project_id, change_id, place, found_on, document_id, page_kind, name, sentence, at, written, mark, now_text, is_grammar, fit, means, state)
      select gen_random_uuid(), p.org_id, p.project_id, c.id, p.place, p.found_on, p.document_id, p.page_kind, p.name, p.sentence, p.at, p.written, p.mark, p.now_text, p.is_grammar, p.fit, 'same', 'changed'
      from value_change_places p, value_changes c where p.change_id = ${c.id} and c.project_id = ${s.projectId} and c.id <> ${c.id} and p.place <= 20`
    await x.w.t.admin`analyze value_changes, value_change_places, spec_documents`
    const times = async (path: string) => {
      const all: number[] = []
      for (let i = 0; i < 20; i++) {
        const from = performance.now()
        expect((await x.app.call(x.P.editor, 'GET', path)).status).toBe(200)
        all.push(performance.now() - from)
      }
      return all.sort((a, b) => a - b)[18]!
    }
    const [list, one] = [await times(`${s.url}?documentId=${feature.id}`), await times(`${s.url}/${c.id}`)]
    at = performance.now()
    await x.done(s, c.id, 'change', c.places.filter((p) => p.isWritable).slice(0, 5))
    const put = performance.now() - at
    console.info(`SOU-3 with 1,000 pages: accepting ${accepted.toFixed(0)} ms, the first list ${first.toFixed(0)} ms, the whole one ${whole.toFixed(0)} ms (the scripted agent answers at once), the list p95 ${list.toFixed(0)} ms, one p95 ${one.toFixed(0)} ms, five pages written ${put.toFixed(0)} ms`)
    expect(first).toBeLessThan(1000)
    expect(whole).toBeLessThan(30_000)
    expect(list).toBeLessThan(500)
    expect(one).toBeLessThan(500)
    // accepting waits for nothing of it
    x.on['specs.full_depth'] = false
    const next = await x.suggestion(feature.id, '10,000 euros', '12,000 euros')
    at = performance.now()
    expect((await x.app.call(x.P.editor, 'POST', `${x.org()}/suggestions/${next.id}/accept`, {})).status).toBe(200)
    const without = performance.now() - at
    console.info(`SOU-3: accepting with the switch off ${without.toFixed(0)} ms`)
    expect(accepted).toBeLessThan(without + 250)
  })
})
