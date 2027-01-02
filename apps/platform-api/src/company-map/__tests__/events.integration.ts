/** What an open page hears of the company map (CMP-1, docs/security/company-map.md: S1): what somebody sees, soon after it was written, and not one word of the rest. */
import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'
import { COMPANY_MAP_LIMITS, CompanyMapEvent } from '@nexgile/platform-client'
import { addMember, BASE, uniqueEmail, type Person } from '../../../test/helpers/two-orgs.ts'
import { outdate } from '../service.ts'
import { companyWorld, from, type CompanyWorld } from './company-world.ts'

let m: CompanyWorld
beforeAll(async () => {
  m = await companyWorld('events')
  await m.source('CRM')
  await m.source('ERP', [])
}, 120_000)
afterAll(async () => { await m?.w.close() }, 60_000)
const open: Array<() => Promise<void>> = []
afterEach(async () => { for (const close of open.splice(0)) await close() })

interface Page { status: number; events: CompanyMapEvent[]; text: string; isOver: boolean }
async function listen(who: Person, { headers = {}, query = '', orgId = m.c.orgA.id }: { headers?: Record<string, string>; query?: string; orgId?: string } = {}): Promise<Page> {
  const answer = await m.w.fetch(`${BASE}${m.url('/events', orgId)}${query}`, { headers: { cookie: who.cookie, accept: 'text/event-stream', ...headers } })
  const page: Page = { status: answer.status, events: [], text: '', isOver: false }
  if (answer.status !== 200) return { ...page, text: await answer.text(), isOver: true }
  const reader = (answer.body as ReadableStream<Uint8Array>).getReader()
  open.push(async () => { await reader.cancel().catch(() => undefined) })
  const decoder = new TextDecoder()
  void (async () => {
    let waiting = ''
    for (;;) {
      const { value, done } = await reader.read().catch(() => ({ value: undefined, done: true }))
      if (done) break
      const text = decoder.decode(value, { stream: true })
      page.text += text
      const parts = (waiting + text).split('\n\n')
      waiting = parts.pop()!
      for (const part of parts) { const data = part.split('\n').find((line) => line.startsWith('data: ')); if (data) page.events.push(CompanyMapEvent.parse(JSON.parse(data.slice(6)))) }
    }
    page.isOver = true
  })()
  await until(() => page.text.includes(': connected'))
  return page
}
async function until(is: () => boolean, ms = 3_000): Promise<void> {
  for (const end = Date.now() + ms; !is(); await Bun.sleep(10)) if (Date.now() > end) throw new Error('it did not happen in time')
}
/** After this everybody has heard of everything that was written before. */
async function marked(pages: readonly Page[]): Promise<void> {
  const before = pages.map(({ events }) => events.length)
  const mark = `mark-${crypto.randomUUID().slice(0, 8)}`
  await m.addApproved(`object/${mark}`, { source: from('crm', mark) })
  await until(() => pages.every((page, index) => page.isOver || page.events.slice(before[index]).some((event) => event.type === 'map' || (event.type === 'entry' && event.id === mark && event.change === 'decided'))))
  for (const page of pages) page.events = page.events.filter((event) => event.type !== 'entry' || event.id !== mark)
}
const names = (page: Page) => page.events.map((event) => (event.type !== 'entry' ? event.type : `${event.change} ${event.kind}/${event.id}`))

test('each page hears in under a second what its person sees, and by whom', async () => {
  const [admin, editor, viewer] = [await listen(m.admin), await listen(m.editor), await listen(m.viewer)]
  const at = performance.now()
  await m.add('object/order', { source: from('crm', 'order') })
  await until(() => admin.events.length > 0 && editor.events.length > 0)
  expect(performance.now() - at).toBeLessThan(1_000)
  expect(admin.events[0]).toEqual({ type: 'entry', kind: 'object', id: 'order', change: 'written', revision: 1, by: m.editor.userId } as CompanyMapEvent)
  await marked([admin, editor, viewer])
  // a draft is nothing for somebody who only reads
  expect(names(viewer)).toEqual([])
  const now = await m.approve('object/order')
  await until(() => viewer.events.length > 0)
  expect([names(viewer), viewer.events[0]]).toEqual([['decided object/order'], expect.objectContaining({ by: m.admin.userId, revision: now.entry.revision })])
  await marked([admin, editor, viewer])
  await m.decide('object/order', { decision: 'take_out', revision: now.entry.revision, note: '' })
  await until(() => viewer.events.length > 1)
  await marked([viewer, admin, editor])
  // for a reader it is gone: an entry that they saw
  expect(names(viewer).slice(1)).toEqual(['hidden object/order'])
  expect(names(admin).at(-1)).toBe('decided object/order')
})

test('of an entry from a closed source its people hear, and nobody else: not its name, not that something is there', async () => {
  const [owner, editor, viewer] = [await listen(m.owner), await listen(m.editor), await listen(m.viewer)]
  await m.addApproved('object/salaries', { source: from('erp', 'hr.salaries') }, m.owner)
  const now = await m.entry('object/salaries')
  await m.decide('object/salaries', { decision: 'stop', revision: now.revision, note: 'Secret reason' })
  await until(() => owner.events.length > 1)
  await marked([owner, editor, viewer])
  for (const page of [editor, viewer]) {
    expect(names(page)).toEqual([])
    expect(page.text).not.toMatch(/salar|erp|secret/i)
  }
  expect(owner.text).not.toMatch(/Secret reason|hr\.salaries/)
})

test('an entry that goes to a source which somebody may not ask: they read the map again, and hear no name', async () => {
  await m.addApproved('object/moves', { source: from('crm', 'moves') })
  const [owner, viewer] = [await listen(m.owner), await listen(m.viewer)]
  const now = await m.entry('object/moves')
  await m.decide('object/moves', { decision: 'change', revision: now.revision, content: { ...now.content, source: from('erp', 'moves'), questions: { connection: 'erp', rows: [{ who: 'role:sales', all: true }] } }, note: '' }, m.admin)
  await m.approve('object/moves', m.owner)
  await until(() => viewer.events.length > 0 && owner.events.length > 1)
  expect([names(viewer), viewer.text.includes('moves')]).toEqual([['map'], false])
  expect(names(owner)).toEqual(['written object/moves', 'decided object/moves'])
})

test('to go back to an earlier state is a decision', async () => {
  const before = await m.list()
  await m.addApproved('object/gone-again', { source: from('crm', 'gone-again') })
  const [admin, viewer] = [await listen(m.admin), await listen(m.viewer)]
  const back = await m.w.call(m.admin, 'POST', m.url('/versions/back'), { to: before.version!.at, seen: (await m.list()).version!.at, note: 'Too early' })
  expect([back.status, back.text.slice(0, 200)]).toEqual([200, expect.any(String)])
  await until(() => admin.events.length > 0 && viewer.events.length > 0)
  expect([names(admin), names(viewer)]).toEqual([['decided object/gone-again'], ['hidden object/gone-again']])
})

test('whoever leaves the organisation hears nothing more, whatever they have open', async () => {
  const guest = await m.w.signIn(uniqueEmail('leaves'))
  await addMember(m.w, m.c.orgA.id, guest, 'viewer')
  await m.give(guest, ['data.ask'])
  const page = await listen(guest)
  expect((await m.w.call(m.owner, 'DELETE', `/api/v1/orgs/${m.c.orgA.id}/members/${guest.userId}`)).status).toBeLessThan(300)
  await until(() => page.isOver)
  await m.addApproved('object/after', { source: from('crm', 'after') })
  expect([page.events, page.text.includes('after')]).toEqual([[], false])
})

test('whoever may ask another source from now on reads the map again, and whoever lost the right to read hears nothing more', async () => {
  const [editor, viewer] = [await listen(m.editor), await listen(m.viewer)]
  await m.openFor('erp', [m.editor])
  await marked([editor, viewer])
  expect([names(editor)[0], names(viewer)]).toEqual(['map', []])
  await m.openFor('erp', [])
  // no source at all from now on
  await m.takeRights(m.viewer)
  await m.addApproved('object/later', { source: from('crm', 'later') })
  await until(() => viewer.events.length > 0)
  expect(viewer.events).toEqual([{ type: 'map' }])
  await m.give(m.viewer, ['data.ask'])

  await m.w.t.admin`update feature_flags set rules = ${{ enabled: false }} where key = 'cloud.company_map'`
  await m.w.deps.flags.refresh()
  await m.w.t.admin`select pg_notify('company_map_changed', ${m.c.orgA.id})`
  await until(() => editor.isOver && viewer.isOver)
  expect((await listen(m.editor)).status).toBe(403)
  await m.w.t.admin`update feature_flags set rules = ${{ enabled: true, percent: 100 }} where key = 'cloud.company_map'`
  await m.w.deps.flags.refresh()
})

test('a page that comes back reads everything, a page that is new does not, and nobody listens to another organisation', async () => {
  const back = await listen(m.viewer, { headers: { 'last-event-id': '3' } })
  const asked = await listen(m.viewer, { query: '?lastEventId=3' })
  const fresh = await listen(m.viewer)
  await until(() => back.events.length > 0 && asked.events.length > 0)
  expect([names(back), names(asked), names(fresh)]).toEqual([['map'], ['map'], []])
  for (const who of [m.c.members.B.owner, m.c.members.B.viewer]) expect((await listen(who)).status).toBe(404)
  const other = await listen(m.c.members.B.owner, { orgId: m.c.orgB.id })
  await marked([back])
  expect(names(other)).toEqual([])
})

test('somebody can have only so many windows open, also when they come at once; a closed one makes room', async () => {
  const many = await Promise.all(Array.from({ length: COMPANY_MAP_LIMITS.streams + 5 }, () => listen(m.editor)))
  expect([many.filter(({ status }) => status === 200).length, many.filter(({ status }) => status === 429).length]).toEqual([COMPANY_MAP_LIMITS.streams, 5])
  expect((await listen(m.admin)).status).toBe(200)
  await open.shift()!()
  await until(() => true)
  expect((await listen(m.editor)).status).toBe(200)
})

test('a page that the network left a dozen times has one stream, and takes nobody else a place (#2563)', async () => {
  // people of their own: each may open so many a minute
  const [train, colleague] = await Promise.all(['train', 'colleague'].map(async (name) => {
    const person = await m.w.signIn(uniqueEmail(name))
    await addMember(m.w, m.c.orgA.id, person, 'viewer')
    await m.give(person, ['data.ask'])
    return person
  })) as [Person, Person]
  const on = (who: Person, page: string) => listen(who, { query: `?page=${page}&window=${crypto.randomUUID()}` })
  const page = crypto.randomUUID()
  const other = await on(train, crypto.randomUUID())
  // somebody else who calls their page the same
  const theirs = await on(colleague, page)
  const all: Page[] = []
  for (let drop = 0; drop < COMPANY_MAP_LIMITS.streams + 2; drop++) all.push(await on(train, page))
  expect(all.map(({ status }) => status)).toEqual(all.map(() => 200))
  await until(() => all.slice(0, -1).every(({ isOver }) => isOver))
  const hears = [all.at(-1)!, other, theirs]
  await marked(hears)
  expect(hears.map(({ isOver }) => isOver)).toEqual([false, false, false])
  // it is no way around the limit: each of these is another page
  const more = await Promise.all(Array.from({ length: COMPANY_MAP_LIMITS.streams }, () => on(train, crypto.randomUUID())))
  expect(more.filter(({ status }) => status === 200)).toHaveLength(COMPANY_MAP_LIMITS.streams - 2)
  // with every place taken the page still gets its own again
  expect((await on(train, page)).status).toBe(200)
})

test('the database comes back from a backup under open pages: they read everything again, and hear of what is written from then on', async () => {
  const [admin, editor] = [await listen(m.admin), await listen(m.editor)]
  for (const id of ['late-1', 'late-2', 'late-3']) await m.add(`object/${id}`, { source: from('crm', id) })
  await until(() => admin.events.length === 3 && editor.events.length === 3)
  for (const page of [admin, editor]) page.events.length = 0
  // the map of before these three: its counter has gone back
  await m.w.t.admin`update company_maps set changes = changes - 3 where org_id = ${m.c.orgA.id}`
  await m.w.t.admin`select pg_notify('company_map_changed', ${m.c.orgA.id})`
  await until(() => names(admin).includes('map') && names(editor).includes('map'))
  for (const page of [admin, editor]) { expect(names(page)).toEqual(['map']); page.events.length = 0 }
  await m.add('object/after-the-backup', { source: from('crm', 'after') })
  // (the three stand here still, with the numbers of the time after the backup)
  await until(() => [admin, editor].every((page) => names(page).includes('written object/after-the-backup')))
})

test('a hundred entries at once are one word, and the newest state is never missed while it reads', async () => {
  const page = await listen(m.editor)
  const entries = Array.from({ length: 150 }, (_, n) => ({ kind: 'object', content: { id: `bulk-${n}`, title: `Bulk ${n}`, table: 't', key: ['id'], fields: { id: {} }, source: from('crm', `bulk-${n}`) } }))
  expect((await m.w.call(m.editor, 'POST', m.url('/drafts'), { from: 'from-sql', entries })).status).toBe(200)
  await until(() => page.events.length > 0)
  expect(names(page)).toEqual(['map'])
  await Promise.all(Array.from({ length: 20 }, (_, n) => m.add(`object/quick-${n}`, { source: from('crm', `quick-${n}`) })))
  await until(() => Array.from({ length: 20 }, (_, n) => `written object/quick-${n}`).every((name) => names(page).includes(name)))
})

test('the daily look at the sources stops entries, all in one version, and only what it looked at', async () => {
  const env = { audit: m.w.deps.auditSink, now: m.w.deps.now }
  const act = { audit: { type: 'system' as const, id: null }, meta: { requestId: null, ip: null, userAgent: null } }
  const watch = (entries: Array<{ key: { kind: 'object'; id: string }; digest: string; reason: string }>) => m.inA((tx) => outdate(env, tx, act, { from: 'watch', entries }))
  const ids = ['w-1', 'w-2', 'w-3', 'w-4']
  for (const id of ids.slice(0, 3)) await m.addApproved(`object/${id}`, { source: from('crm', id) })
  await m.add('object/w-4', { source: from('crm', 'w-4') })
  const looked = await Promise.all(ids.map((id) => m.entry(`object/${id}`)))
  const all = looked.map(({ id, digest }) => ({ key: { kind: 'object' as const, id }, digest, reason: `The column number of ${id} is gone.` }))
  // the third was changed and approved again after the program had looked
  await m.decide('object/w-3', { decision: 'change', revision: looked[2]!.revision, content: { ...looked[2]!.content, description: 'New' }, note: '' }, m.editor)
  await m.approve('object/w-3')
  const before = (await m.list()).version!.number!
  const page = await listen(m.viewer)

  const { version, stopped } = await watch([...all, all[0]!, { key: { kind: 'object', id: 'nobody' }, digest: all[0]!.digest, reason: '' }])
  expect([version, stopped.map(({ id }) => id)]).toEqual([before + 1, ['w-1', 'w-2']])
  await until(() => page.events.length === 2)
  expect(page.events.map((event) => event.type === 'entry' && [event.change, event.by])).toEqual([['decided', null], ['decided', null]])
  const one = await m.entry('object/w-1')
  expect([one.state, one.counts, one.outdated?.reason, one.history[0]!.decision, one.history[0]!.person, one.history[0]!.version?.number]).toEqual(['outdated', false, 'The column number of w-1 is gone.', 'outdated', null, version!])
  expect((await m.entry('object/w-1', m.viewer)).state).toBe('outdated')
  expect((await m.entry('object/w-3')).state).toBe('approved')
  const rows = (await m.w.t.admin`select actor_type, details from audit_events where org_id = ${m.c.orgA.id} and action = 'company_map.entry_outdated' order by details->>'entry'`) as unknown as Array<{ actor_type: string; details: unknown }>
  expect(rows.map(({ actor_type, details }) => [actor_type, details])).toEqual(['w-1', 'w-2'].map((id, index) => ['system', { entry: `object/${id}`, digest: all[index]!.digest, version, from: 'watch' }]))
  // the same look again stops nothing and makes no version, and a person approves it again
  expect(await watch(all)).toEqual({ version: null, stopped: [] })
  expect((await m.approve('object/w-1')).entry.counts).toBe(true)
})
