/**
 * JSY-1.2 (#1088) against PostgreSQL and the made-up Jiras: what the tickets of a copied project become.
 *
 * - The first proposal, with the tickets of each type and status; a German Jira too.
 * - Who may see it, keep it, and use, replace and remove the organisation's sets.
 * - The groups by epic and by component, with sub-tasks, old names and tickets in none; the numbers add up, whatever the
 *   mapping; a ticket that a work item links counts as imported, under its former key too.
 * - Last: no name of the Jira and no set's name is in a log line or an audit row.
 * The rules themselves are in mapping.test.ts. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { TRACKER_LIMITS, TrackerMappingResult, type TrackerMapping, type TrackerMappingView, type TrackerNumbers } from '@nexgile/platform-client'
import { FlagService, staticFlagSource } from '../../flags/flags.ts'
import type { Person } from '../../../test/helpers/two-orgs.ts'
import { addLink, createWorkItem, updateWorkItem } from '../../specs/work-items/service.ts'
import { groupsOf, groupTickets, ticketCounts, UNGROUPED, type GroupTicket, type Show } from '../groups.ts'
import { importQuery } from '../mappings.ts'
import { findTracker } from '../store.ts'
import { A, add, answers, apps, c, call, capture, clear, closed, closeWorld, cloud, connect, connections, drain, items, one, openWorld, own, P, project, rateLimitStore, w } from './trackers-world.ts'

setDefaultTimeout(60_000)
beforeAll(() => openWorld('kmap'), 120_000)
afterAll(closeWorld)
beforeEach(async () => {
  await clear()
  await w.t.admin`delete from tracker_mappings`
  await w.t.admin`delete from work_items`
})

const DAY = 86_400_000
const at = (id: string, orgId = A) => `${one(id, orgId)}/mapping`
const setAt = (id: string, orgId = A) => `/api/v1/orgs/${orgId}/tracker-mapping-sets/${id}`
async function view(id: string, who: Person = P.owner, set?: string): Promise<TrackerMappingView> {
  const a = await call(who, 'GET', at(id) + (set ? `?set=${set}` : ''))
  if (a.status !== 200) throw new Error(`the mapping answered ${a.status} ${a.text}`)
  return TrackerMappingResult.parse(a.body).mapping
}
const keep = (v: TrackerMappingView, over: Partial<TrackerMapping> = {}): TrackerMapping => ({
  types: v.types.map(({ id, name, to }) => ({ id, name, to })),
  statuses: v.statuses.map(({ id, name, to }) => ({ id, name, to })),
  resolutions: v.resolutions.map(({ name, dropped }) => ({ name, dropped })),
  fields: v.fields,
  notChangedSince: v.notChangedSince,
  groupBy: v.groupBy,
  ...over,
})
const put = (id: string, mapping: TrackerMapping, who: Person = P.owner, more: object = {}) => call(who, 'PUT', at(id), { mapping, ...more })
async function kept(id: string, over: (v: TrackerMappingView) => Partial<TrackerMapping>): Promise<TrackerMappingView> {
  const a = await put(id, keep(await view(id), over(await view(id))))
  if (a.status !== 200) throw new Error(`keeping answered ${a.status} ${a.text}`)
  return TrackerMappingResult.parse(a.body).mapping
}
const to = (v: TrackerMappingView) => Object.fromEntries([...v.types, ...v.statuses].map((x) => [x.name, x.to]))
const sum = (n: TrackerNumbers) => n.propose + n.imported + n.done + n.features + n.leftOut.type + n.leftOut.old + n.leftOut.dropped

/** The groups with their numbers, and the tickets of one, as the import sees them. */
async function groups(trackerId: string, by?: 'epic' | 'component') {
  return w.t.db.withOrg(A, async (tx) => {
    const query = await importQuery(tx, (await findTracker(tx, trackerId))!)
    return groupsOf(await ticketCounts(tx, query, by ?? query.mapping.groupBy), query.mapping)
  }, { userId: P.owner.userId })
}
async function ticketsOf(trackerId: string, of: { group: string } | { key: string }, o: { show?: Show; by?: 'epic' | 'component'; limit?: number } = {}): Promise<GroupTicket[]> {
  const out: GroupTicket[] = []
  let [after, total]: [string | null, number] = [null, 0]
  do {
    const page = await w.t.db.withOrg(A, async (tx) => {
      const query = await importQuery(tx, (await findTracker(tx, trackerId))!)
      return groupTickets(tx, query, o.by ?? query.mapping.groupBy, of, { show: o.show ?? 'all', after, limit: o.limit ?? 50 })
    }, { userId: P.owner.userId })
    out.push(...page.tickets)
    ;({ next: after, total } = page)
  } while (after !== null)
  expect(out).toHaveLength(total)
  return out
}
const wctx = () => ({ audit: w.deps.auditSink, now: () => w.clock.now })
/** A work item of the project that links the ticket, as Create of the agent's proposal makes it. */
async function importTicket(url: string, status?: 'backlog'): Promise<string> {
  const actor = { userId: P.owner.userId, source: 'person' as const }
  return w.t.db.withOrg(A, async (tx) => {
    const item = await createWorkItem(tx, wctx(), actor, project, { title: `From ${url.split('/').at(-1)}`, ...(status ? { status } : {}) })
    await addLink(tx, wctx(), actor, item.id, { kind: 'external', url })
    return item.id
  }, { userId: P.owner.userId })
}

/** A German Jira: an epic with three tickets, one of them with a sub-task, and four tickets in none. */
async function laden() {
  for (const type of ['Anforderung', 'Fehler', 'Aufgabe']) cloud.type(type)
  cloud.type('Unteraufgabe', -1)
  cloud.status('Offen', 'new')
  cloud.status('In Arbeit', 'indeterminate')
  cloud.status('Erledigt', 'done')
  const p = cloud.project('LADEN', 'Laden')
  const now = w.clock.now
  const epic = p.addTicket({ title: 'Zahlung', type: 'Epic', status: 'Offen', at: now - 900 * DAY })
  const card = p.addTicket({ title: 'Karte', type: 'Anforderung', status: 'Offen', parent: epic, components: ['Kasse', 'Web'], at: now - 30 * DAY })
  const part = p.addTicket({ title: 'Maske', type: 'Unteraufgabe', status: 'In Arbeit', parent: card, at: now - 20 * DAY })
  const built = p.addTicket({ title: 'Rechnung', type: 'Anforderung', status: 'Erledigt', resolution: 'Fertig', parent: epic, components: ['Kasse'], at: now - 800 * DAY })
  const twice = p.addTicket({ title: 'Karte noch einmal', type: 'Anforderung', status: 'Erledigt', resolution: 'Duplikat', parent: epic, at: now - 700 * DAY })
  const bug = p.addTicket({ title: 'Absturz', type: 'Fehler', status: 'In Arbeit', components: ['Web'], at: now - 10 * DAY })
  const old = p.addTicket({ title: 'Alt', type: 'Aufgabe', status: 'Offen', at: now - 600 * DAY })
  const connectionId = await connect()
  const t = await add(connectionId, p.id)
  await drain(t.id)
  return { id: t.id, p, connectionId, epic, card, part, built, twice, bug, old }
}
const day = (ago: number) => new Date(w.clock.now - ago * DAY).toISOString().slice(0, 10)

describe('the first proposal', () => {
  test('a type "Anforderung" and a status "Erledigt" are mapped, with the tickets of each', async () => {
    const t = await laden()
    const v = await view(t.id)
    expect(to(v)).toMatchObject({ Epic: 'feature', Anforderung: 'story', Fehler: 'bug', Aufgabe: 'task', Unteraufgabe: 'task', Offen: 'backlog', 'In Arbeit': 'in_progress', Erledigt: 'done' })
    // #1714: the page's Import with the agent names the address, and wrote "SHOP ()" without it
    expect(v).toMatchObject({ savedAt: null, notChangedSince: null, groupBy: 'epic', sets: [], canManage: true, tracker: { id: t.id, projectId: project, key: 'LADEN', name: 'Laden', address: cloud.address, state: 'active', tickets: 7 } })
    expect([...v.types, ...v.statuses, ...v.resolutions].some((x) => x.decided)).toBe(false)
    expect(Object.fromEntries([...v.types, ...v.statuses].filter((x) => x.tickets > 0).map((x) => [x.name, x.tickets]))).toEqual({ Epic: 1, Anforderung: 3, Fehler: 1, Aufgabe: 1, Unteraufgabe: 1, Offen: 3, 'In Arbeit': 2, Erledigt: 2 })
    expect(v.resolutions).toEqual([{ name: 'Duplikat', tickets: 1, dropped: true, decided: false }, { name: 'Fertig', tickets: 1, dropped: false, decided: false }])
    expect(v.numbers).toEqual({ read: 7, propose: 4, imported: 0, done: 1, features: 1, leftOut: { type: 0, old: 0, dropped: 1 } })
  })

  test('before the first reading: nothing, and no error', async () => {
    const p = cloud.project('EMPTY', 'Empty')
    const t = await add(await connect(), p.id)
    expect(await view(t.id)).toMatchObject({ types: [], statuses: [], numbers: { read: 0 }, tracker: { tickets: 0 } })
  })

  test('own fields: those that are copied are proposed by their names; another one is refused', async () => {
    cloud.field({ id: 'customfield_20001', name: 'Akzeptanzkriterien', type: 'string', custom: 'com.atlassian.jira.plugin.system.customfieldtypes:textarea' })
    const t = await laden()
    expect((await view(t.id)).fields).toEqual({ acceptance: null, estimate: null, requirement: null })
    expect((await call(P.owner, 'PATCH', one(t.id), { fields: ['customfield_20001'] })).status).toBe(200)
    const v = await view(t.id)
    expect(v).toMatchObject({ fields: { acceptance: { id: 'customfield_20001', name: 'Akzeptanzkriterien' }, estimate: null, requirement: null }, copiedFields: [{ id: 'customfield_20001', name: 'Akzeptanzkriterien', kind: 'text' }] })
    const strange = await put(t.id, keep(v, { fields: { acceptance: null, estimate: { id: 'customfield_9', name: 'Points' }, requirement: null } }))
    expect([strange.status, strange.body.error.code, strange.body.error.details[0].path]).toEqual([400, 'validation_failed', 'mapping.fields.estimate'])
    expect((await view(t.id)).savedAt).toBeNull()
  })
})

describe('keeping a mapping', () => {
  test('who sees the project sees it; its managers keep it; everyone else gets 404', async () => {
    const t = await laden()
    const mapping = keep(await view(t.id), { notChangedSince: day(365) })
    for (const who of [P.editor, P.viewer]) {
      expect(await view(t.id, who)).toMatchObject({ canManage: false, sets: [] })
      expect((await put(t.id, mapping, who)).status).toBe(403)
    }
    expect([(await call(P.outsider, 'GET', at(t.id))).status, (await call(null, 'GET', at(t.id))).status, (await put(t.id, mapping, P.outsider)).status]).toEqual([404, 401, 404])
    expect([(await call(P.outsider, 'GET', at(t.id, c.orgB.id))).status, (await call(P.outsider, 'PUT', at(t.id, c.orgB.id), { mapping })).status]).toEqual([404, 404])
    expect((await view(t.id)).savedAt).toBeNull()
    const saved = TrackerMappingResult.parse((await put(t.id, mapping, P.admin)).body).mapping
    expect(saved).toMatchObject({ savedAt: new Date(w.clock.now).toISOString(), notChangedSince: day(365), numbers: { read: 7, propose: 3, leftOut: { old: 3 } } })
    expect(saved.types.every((x) => x.decided)).toBe(true)
    // a private project that the editor is not in
    const hidden = await add(t.connectionId, t.p.id, closed)
    expect([(await call(P.editor, 'GET', at(hidden.id))).status, (await put(hidden.id, mapping, P.editor)).status]).toEqual([404, 404])
    const rows = (await w.t.admin`select details from audit_events where org_id = ${A} and action = 'specs.tracker.mapped' order by occurred_at`) as Array<{ details: unknown }>
    expect(rows.map((r) => r.details)).toEqual([{ project_id: project, types: saved.types.length, statuses: saved.statuses.length, changed: 0, by_age: true, group_by: 'epic' }])
  })

  test('two people save at the same time: the second is told, and saves again when that is meant', async () => {
    const t = await laden()
    const opened = await view(t.id)
    const left = (v: TrackerMappingView, name: string) => keep(v, { types: keep(v).types.map((x) => (x.name === name ? { ...x, to: 'left_out' as const } : x)) })
    // both opened the page before anybody saved
    expect((await put(t.id, left(opened, 'Fehler'), P.owner, { savedAt: opened.savedAt })).status).toBe(200)
    const late = await put(t.id, left(opened, 'Aufgabe'), P.admin, { savedAt: opened.savedAt, saveAs: 'Zu spät' })
    expect([late.status, late.body.error.code]).toEqual([409, 'version_conflict'])
    const theirs = await view(t.id)
    expect([to(theirs).Fehler, to(theirs).Aufgabe, theirs.sets]).toEqual(['left_out', 'task', []])
    // what the first saved is read now, so the second can replace it, and the first is told in turn
    w.clock.now += 1000
    expect((await put(t.id, left(opened, 'Aufgabe'), P.admin, { savedAt: theirs.savedAt })).status).toBe(200)
    expect((await put(t.id, left(theirs, 'Aufgabe'), P.owner, { savedAt: theirs.savedAt })).status).toBe(409)
    expect(to(await view(t.id))).toMatchObject({ Fehler: 'bug', Aufgabe: 'left_out' })
  })

  test('works while the switch is off: nothing calls Jira', async () => {
    const t = await laden()
    const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.trackers', { enabled: false }]])), logger: capture.logger })
    await flags.start()
    const off = w.app({ deps: { flags, rateLimitStore, knowledgeConnections: connections } })
    apps.push(off)
    const v = TrackerMappingResult.parse((await call(P.owner, 'GET', at(t.id), undefined, off)).body).mapping
    expect((await call(P.owner, 'PUT', at(t.id), { mapping: keep(v) }, off)).status).toBe(200)
  })

  test('what Jira got later is proposed beside what was kept, and the mapping goes with the copy', async () => {
    const t = await laden()
    await kept(t.id, (v) => ({ types: v.types.map((x) => ({ id: x.id, name: x.name, to: x.name === 'Fehler' ? 'left_out' : x.to })) }))
    cloud.type('Störung')
    t.p.addTicket({ title: 'Neu', type: 'Störung', status: 'Offen' })
    w.clock.now += 2 * 3_600_000
    expect((await call(P.owner, 'POST', `${one(t.id)}/read`)).status).toBe(200)
    await drain(t.id)
    const v = await view(t.id)
    expect(v.types.find((x) => x.name === 'Störung')).toMatchObject({ to: 'bug', decided: false, tickets: 1 })
    expect(v.types.find((x) => x.name === 'Fehler')).toMatchObject({ to: 'left_out', decided: true })
    expect(v.numbers).toMatchObject({ read: 8, leftOut: { type: 1 } })
    expect((await call(P.owner, 'DELETE', `${one(t.id)}?copy=delete`)).status).toBe(204)
    expect((await call(P.owner, 'GET', at(t.id))).status).toBe(404)
  })

  test('a body with a target there is none for, a day that is none, or an unknown field: 400', async () => {
    const t = await laden()
    const good = keep(await view(t.id))
    for (const bad of [{ ...good, types: [{ id: '1', name: 'Bug', to: 'epic' }] }, { ...good, statuses: [{ id: '1', name: 'Bug', to: 'built' }] }, { ...good, notChangedSince: '2024-02-30' }, { ...good, groupBy: 'sprint' }, { ...good, more: true }, {}]) {
      expect((await call(P.owner, 'PUT', at(t.id), { mapping: bad })).status).toBe(400)
    }
    for (const name of ['', '   ', 'x'.repeat(TRACKER_LIMITS.mappingSetNameChars + 1), 'two\nlines']) expect((await put(t.id, good, P.owner, { saveAs: name })).status).toBe(400)
    expect(await view(t.id)).toMatchObject({ savedAt: null, sets: [] })
    expect([(await call(P.owner, 'GET', at('nothing'))).status, (await call(P.owner, 'GET', at(Bun.randomUUIDv7()))).status, (await call(P.owner, 'GET', `${at(t.id)}?set=${Bun.randomUUIDv7()}`)).status]).toEqual([400, 404, 404])
  })
})

describe('sets of the organisation', () => {
  test('a mapping kept as a set fills the page of a project in another Jira, by names; nothing is kept until a person does', async () => {
    const t = await laden()
    const mapping = keep(await view(t.id), { notChangedSince: '2024-01-01', groupBy: 'component' })
    mapping.types.find((x) => x.name === 'Anforderung')!.to = 'task'
    const saved = TrackerMappingResult.parse((await put(t.id, mapping, P.owner, { saveAs: '  Unsere Jira-Projekte ✓ ' })).body).mapping
    expect(saved.sets).toEqual([{ id: saved.sets[0]!.id, name: 'Unsere Jira-Projekte ✓', savedAt: new Date(w.clock.now).toISOString(), canChange: true }])

    own.type('Vorab') // other ids there
    own.type('Anforderung')
    const p = own.project('ERP', 'ERP')
    p.addTicket({ title: 'Eins', type: 'Anforderung' })
    const there = await add(await connect('own'), p.id)
    await drain(there.id)
    const before = await view(there.id)
    const filled = await view(there.id, P.owner, saved.sets[0]!.id)
    const requirement = (v: TrackerMappingView) => v.types.find((x) => x.name === 'Anforderung')!
    expect([requirement(before).to, requirement(filled).to, requirement(filled).decided]).toEqual(['story', 'task', true])
    expect(filled).toMatchObject({ notChangedSince: '2024-01-01', groupBy: 'component', savedAt: null })
    expect((await view(there.id)).groupBy).toBe('epic')
    // the set is a copy: what the project keeps does not change it
    await put(there.id, keep(filled, { groupBy: 'epic' }))
    expect((await view(there.id, P.owner, saved.sets[0]!.id)).groupBy).toBe('component')
  })

  test('its maker, an Owner and an Admin replace and remove it; two of one name are one, also at the same time', async () => {
    const t = await laden()
    const mapping = keep(await view(t.id))
    const [a, b] = await Promise.all([put(t.id, mapping, P.owner, { saveAs: 'Team' }), put(t.id, mapping, P.admin, { saveAs: 'TEAM' })])
    expect([a.status, b.status]).toEqual([200, 200])
    const [set, ...more] = (await view(t.id)).sets
    expect(more).toEqual([])
    // somebody who made none: an editor of the organisation who manages a project of their own
    await w.t.admin`update tracker_mappings set saved_by = ${P.owner.userId} where id = ${set!.id}`
    const role = (r: string) => w.t.admin`update spec_project_members set role = ${r} where project_id = ${project} and user_id = ${P.editor.userId}`
    await role('admin')
    try {
      expect((await view(t.id, P.editor)).sets).toEqual([{ ...set!, canChange: false }])
      const taken = await put(t.id, mapping, P.editor, { saveAs: 'team' })
      expect([taken.status, taken.body.error.code, taken.body.error.details.reason]).toEqual([409, 'conflict', 'name_taken'])
      expect((await call(P.editor, 'DELETE', setAt(set!.id))).status).toBe(404)
      // the refused call kept nothing of the project's mapping either
      expect((await w.t.admin`select 1 from tracker_mappings where saved_by = ${P.editor.userId}`)).toHaveLength(0)
      expect((await put(t.id, mapping, P.editor, { saveAs: 'Mine' })).status).toBe(200)
      expect((await view(t.id, P.editor)).sets.map((s) => [s.name, s.canChange])).toEqual([['Mine', true], [set!.name, false]])
    } finally {
      await role('editor')
    }
    for (const [who, status] of [[null, 401], [P.viewer, 403], [P.outsider, 404]] as const) expect((await call(who, 'DELETE', setAt(set!.id))).status).toBe(status)
    expect((await call(P.outsider, 'DELETE', setAt(set!.id, c.orgB.id))).status).toBe(404)
    // the id of a project's own mapping is none of a set
    const [row] = (await w.t.admin`select id from tracker_mappings where tracker_id = ${t.id}`) as Array<{ id: string }>
    expect([(await call(P.owner, 'DELETE', setAt(row!.id))).status, (await call(P.owner, 'DELETE', setAt('nothing'))).status]).toEqual([404, 400])
    expect([(await call(P.admin, 'DELETE', setAt(set!.id))).status, (await call(P.admin, 'DELETE', setAt(set!.id))).status]).toEqual([204, 404])
    expect((await view(t.id)).savedAt).not.toBeNull()
  })

  test(`at most ${TRACKER_LIMITS.mappingSets}; one that is there can still be replaced`, async () => {
    const t = await laden()
    const mapping = keep(await view(t.id))
    await w.t.admin`insert into tracker_mappings (id, org_id, name, mapping, saved_at) select gen_random_uuid(), ${A}, 'Set ' || n, ${JSON.stringify(mapping)}::text::jsonb, now() from generate_series(1, ${TRACKER_LIMITS.mappingSets}) n`
    const over = await put(t.id, mapping, P.owner, { saveAs: 'One more' })
    expect([over.status, over.body.error.code, over.body.error.details.limit]).toEqual([422, 'limit_reached', 'tracker_mapping_sets_per_org'])
    expect((await put(t.id, mapping, P.owner, { saveAs: 'Set 7' })).status).toBe(200)
    expect((await view(t.id)).sets).toHaveLength(TRACKER_LIMITS.mappingSets)
  })
})

describe('groups and their numbers', () => {
  test('by epic with the sub-tasks of its tickets, by component, and what is in none; every ticket once', async () => {
    const t = await laden()
    const byEpic = await groups(t.id)
    expect(byEpic.groups).toEqual([
      { id: t.epic, numbers: { read: 5, propose: 2, imported: 0, done: 1, features: 1, leftOut: { type: 0, old: 0, dropped: 1 } } },
      { id: UNGROUPED, numbers: { read: 2, propose: 2, imported: 0, done: 0, features: 0, leftOut: { type: 0, old: 0, dropped: 0 } } },
    ])
    const byComponent = await groups(t.id, 'component')
    // the sub-task goes where its ticket is, and a ticket with two components counts for its first
    expect(byComponent.groups.map((g) => [g.id, g.numbers.read])).toEqual([['Kasse', 3], ['Web', 1], [UNGROUPED, 3]])
    for (const { groups, numbers } of [byEpic, byComponent]) {
      for (const g of groups) expect(sum(g.numbers)).toBe(g.numbers.read)
      expect(groups.reduce((n, g) => n + g.numbers.read, 0)).toBe(numbers.read)
      expect(numbers).toEqual((await view(t.id)).numbers)
    }
    expect((await ticketsOf(t.id, { group: t.epic })).map((x) => [x.key, x.outcome.is])).toEqual([[t.epic, 'feature'], [t.card, 'propose'], [t.part, 'propose'], [t.built, 'done'], [t.twice, 'left_out']])
    expect((await ticketsOf(t.id, { group: t.epic }, { show: 'open', limit: 1 })).map((x) => x.key)).toEqual([t.card, t.part])
    expect((await ticketsOf(t.id, { group: t.epic }, { show: 'done' })).map((x) => x.key)).toEqual([t.built])
    expect((await ticketsOf(t.id, { group: 'Kasse' }, { by: 'component' })).map((x) => x.key)).toEqual([t.card, t.part, t.built])
    expect((await ticketsOf(t.id, { group: UNGROUPED })).map((x) => x.key)).toEqual([t.bug, t.old])
    expect(await ticketsOf(t.id, { group: 'LADEN-999' })).toEqual([])
    const [card] = await ticketsOf(t.id, { key: t.card.toLowerCase() })
    expect(card).toMatchObject({ key: t.card, title: 'Karte', type: 'Anforderung', status: 'Offen', parentKey: t.epic, components: ['Kasse', 'Web'], labels: [], workItem: null, outcome: { is: 'propose', type: 'feature', startIn: 'backlog' } })
  })

  test('tickets older than a date are left out, to the day; another mapping moves them between the numbers, never out of them', async () => {
    const t = await laden()
    await kept(t.id, () => ({ notChangedSince: day(600) }))
    expect((await view(t.id)).numbers).toMatchObject({ propose: 4, done: 0, leftOut: { old: 2 } })
    await kept(t.id, () => ({ notChangedSince: day(599) }))
    expect((await view(t.id)).numbers).toMatchObject({ read: 7, propose: 3, features: 1, leftOut: { old: 3 } })
    const strict = await kept(t.id, (v) => ({ notChangedSince: null, types: v.types.map((x) => ({ id: x.id, name: x.name, to: x.name === 'Anforderung' ? 'left_out' : x.to })) }))
    expect(strict.numbers).toEqual({ read: 7, propose: 3, imported: 0, done: 0, features: 1, leftOut: { type: 3, old: 0, dropped: 0 } })
    // with no type that holds others there is no epic to group by
    const flat = await kept(t.id, (v) => ({ types: v.types.map((x) => ({ id: x.id, name: x.name, to: 'story' as const })) }))
    expect([flat.numbers.features, flat.numbers.read]).toEqual([0, 7])
    expect((await groups(t.id)).groups.reduce((n, g) => n + sum(g.numbers), 0)).toBe(7)
  })

  test('a ticket that a work item links is imported, under a former key too, until the item is canceled or unlinked', async () => {
    const t = await laden()
    const url = (key: string) => `${cloud.address}/browse/${key}`
    const card = await importTicket(url(t.card))
    await importTicket(url(t.card)) // a second item for it counts once
    await importTicket('https://jira.other.test/browse/LADEN-6')
    expect((await view(t.id)).numbers).toMatchObject({ read: 7, propose: 3, imported: 1 })
    const [ticket] = await ticketsOf(t.id, { key: t.card })
    expect(ticket).toMatchObject({ outcome: { is: 'imported' }, workItem: expect.stringMatching(/^SHO-\d+$/) })
    // whatever the mapping says now, an accepted item stays one
    expect((await kept(t.id, (v) => ({ notChangedSince: day(0), types: v.types.map((x) => ({ id: x.id, name: x.name, to: 'left_out' as const })) }))).numbers).toMatchObject({ read: 7, propose: 0, imported: 1, leftOut: { type: 6 } })
    await kept(t.id, () => ({}))
    await w.t.db.withOrg(A, async (tx) => {
      for (const { id } of (await w.t.admin`select id from work_items where id <> ${card}`) as Array<{ id: string }>) await updateWorkItem(tx, wctx(), { userId: P.owner.userId, source: 'person' }, id, { status: 'canceled' })
    }, { userId: P.owner.userId })
    expect((await view(t.id)).numbers.imported).toBe(1)
    await w.t.admin`update work_item_links set unlinked_at = now() where item_id = ${card}`
    expect((await view(t.id)).numbers.imported).toBe(0)
  })

  test('a ticket that came from another project keeps the work item of its old key', async () => {
    const before = cloud.project('OLD', 'Old')
    const key = before.addTicket({ title: 'Moved', type: 'Story' })
    const t = await laden()
    await importTicket(`${cloud.address}/browse/${key}`)
    const now = cloud.move(key, 'LADEN')
    w.clock.now += 2 * 3_600_000
    await call(P.owner, 'POST', `${one(t.id)}/read`)
    await drain(t.id)
    expect((await items(t.id)).some((i) => i.key === now)).toBe(true)
    expect(await ticketsOf(t.id, { key: now })).toMatchObject([{ key: now, outcome: { is: 'imported' }, workItem: expect.stringMatching(/^SHO-\d+$/) }])
  })
})

describe('what is told', () => {
  // the last test: it reads what every one before it left
  test('no name of a type, a status, a resolution or a set is in a log line or an audit row', async () => {
    const t = await laden()
    await put(t.id, keep(await view(t.id)), P.owner, { saveAs: 'Streng geheim' })
    const rows = (await w.t.admin`select * from audit_events where org_id = ${A} and action like 'specs.tracker.mapp%'`) as unknown[]
    expect(rows.length).toBeGreaterThan(1)
    const said = [JSON.stringify(rows), ...capture.lines, ...apps.flatMap((a) => a.logs().map((e) => JSON.stringify(e)))].join('\n')
    for (const word of ['Anforderung', 'Erledigt', 'Duplikat', 'Streng geheim', 'Unsere Jira', 'LADEN', 'Zahlung']) expect([word, said.includes(word)]).toEqual([word, false])
    expect(answers.length).toBeGreaterThan(20)
  })
})
