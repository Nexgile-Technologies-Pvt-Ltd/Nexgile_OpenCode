/**
 * ONT-6 on PostgreSQL through platform-api: the list of a project's business map, one entry of it, and each decision, for each role and for
 * people of another organisation. The files of the package are read again after each decision, because they are what a release takes.
 * Run by `bun run test:platform studio` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { entryDigest } from '@nexgile/agent-ontology/entry'
import { ORG_ROLES, STUDIO_MAP_LIMITS as L, STUDIO_MAP_ROUTES, StudioMapHistory, StudioMapReviewers, StudioVersionList, type StudioFileInput } from '@nexgile/platform-client'
import { parse } from 'yaml'
import { auditRows, type AuditRow } from '../../../../test/helpers/audit-rows.ts'
import { addKnowledgeFile } from '../../../../test/helpers/knowledge-file.ts'
import { addMember, uniqueEmail } from '../../../../test/helpers/two-orgs.ts'
import type { ExportPartContext } from '../../../privacy/index.ts'
import { STUDIO_TABLE_FILES } from '../../../privacy/export-studio-tables.ts'
import { studioPersonalPart } from '../../privacy.ts'
import { findProject } from '../../projects/store.ts'
import { approvedHere, currentMap } from '../catch-up.ts'
import { readEntry, writeEntries } from '../store.ts'
import { DRAFTS, keyOf, LAST_DAY, mapWorld, REFUND, type MapWorld } from './map-world.ts'

setDefaultTimeout(120_000)

let m: MapWorld
beforeAll(async () => {
  m = await mapWorld('ont6')
}, 120_000)
// a person may decide 120 times in a minute, and these tests are faster than a person
beforeEach(() => {
  m.w.clock.now += 130_000
})
afterAll(() => m?.w.close(), 60_000)

const RULE = 'rule/refund-allowed'
const RULE_FILE = 'ontology/rules/refund-allowed.yaml'
const ACTION = 'action/book-refund'
const ACTION_FILE = 'ontology/actions/book-refund.yaml'
const OBJECT = 'object/invoice'
const ruleFile = DRAFTS.find((file) => file.path === RULE_FILE)!
const changed = (content: string): StudioFileInput => ({ path: RULE_FILE, content })
const versionsOf = async (id: string) => StudioVersionList.parse((await m.w.call(m.c.members.A.viewer, 'GET', `/api/v1/orgs/${m.c.orgA.id}/studio/projects/${id}/versions`)).body).versions
const ACTIONS = ['approved', 'rejected', 'changed', 'given', 'proposal_turned_down', 'brought_back', 'stopped'].map((name) => `studio.entry.${name}`).concat('studio.map.approved_fast', 'studio.map.settings_changed')
/** What the audit log says about a project's map: how often each action, and its rows. */
async function auditOf(id: string): Promise<Record<string, AuditRow[]>> {
  const found = await Promise.all(ACTIONS.map(async (action) => [action, (await auditRows(m.w.t.admin, m.c.orgA.id, action)).filter((row) => row.target_id === id)] as const))
  return Object.fromEntries(found.filter(([, rows]) => rows.length > 0))
}
const countsOf = async (id: string) => Object.fromEntries(Object.entries(await auditOf(id)).map(([action, rows]) => [action, rows.length]))

describe('who may do what', () => {
  type Call = { method: string; rest: string; body?: (id: string) => Promise<unknown>; decides?: true; writes?: true }
  const CALLS: Record<keyof typeof STUDIO_MAP_ROUTES, Call> = {
    'studio.map.list': { method: 'GET', rest: '' },
    'studio.map.settings': { method: 'PATCH', rest: '', body: async () => ({ peopleForFinal: 1 }), decides: true },
    'studio.map.reviewers': { method: 'GET', rest: '/reviewers' },
    'studio.map.get': { method: 'GET', rest: `/entries/${RULE}` },
    'studio.map.history': { method: 'GET', rest: `/entries/${RULE}/history?before=${Bun.randomUUIDv7()}` },
    'studio.map.decide': { method: 'POST', rest: `/entries/${RULE}`, body: async (id) => { const now = await m.entry(id, RULE); return { decision: 'approve', seen: now.digest, revision: now.revision } }, decides: true },
    'studio.map.approve': { method: 'POST', rest: '/approvals', body: async (id) => { const now = await m.entry(id, OBJECT); return { entries: [{ ...keyOf(OBJECT), seen: now.digest, revision: now.revision }] } }, decides: true },
    'studio.map.drafts': { method: 'POST', rest: '/drafts', body: async () => ({ from: 'from-sql', entries: [{ kind: 'object', content: { title: 'Found', source: { kind: 'database', ref: 'orders', place: 'public.found' } } }] }), writes: true },
    'studio.map.compare': { method: 'POST', rest: '/drafts/compare', body: async () => ({ from: 'from-openapi', entries: [{ kind: 'object', content: { title: 'Found', source: { kind: 'service', ref: 'ledgerly', place: 'GET /found' } } }] }), writes: true },
    'studio.map.source': { method: 'GET', rest: '/source?ref=ledgerly' },
    'studio.map.serviceFile': { method: 'POST', rest: '/service-file', body: async () => ({ address: 'https://files.ledgerly.test/ledgerly.json' }), writes: true },
    'studio.map.checks': { method: 'POST', rest: '/checks', body: async (id) => ({ from: 'map-check', at: new Date(m.w.clock.now).toISOString(), entries: [{ ...keyOf(OBJECT), digest: (await m.entry(id, OBJECT)).digest, results: [{ name: 'key', outcome: 'passed' }] }] }), writes: true },
  }
  for (const [route, call] of Object.entries(CALLS) as Array<[keyof typeof CALLS, Call]>) {
    test(`${route}: each role, another organisation 404, signed out 401`, async () => {
      for (const role of ORG_ROLES) {
        const id = await m.project()
        const body = await call.body?.(id)
        const before = await versionsOf(id)
        for (const orgId of [m.c.orgA.id, m.c.orgB.id]) {
          const foreign = await m.w.call(m.c.members.B[role], call.method, m.url(id, call.rest, orgId), body)
          // everybody who reads can be the one who approves a variant (STP-2), so these two look for the project first, and it is not there
          const asksRight = call.decides && !['studio.map.decide', 'studio.map.approve'].includes(route)
          expect([role, orgId === m.c.orgA.id ? 404 : foreign.status, foreign.status]).toEqual([role, foreign.status, orgId === m.c.orgB.id && ((asksRight && !['owner', 'admin'].includes(role)) || (call.writes && role === 'viewer')) ? 403 : 404])
        }
        expect((await m.w.call(null, call.method, m.url(id, call.rest), body)).status).toBe(401)
        expect(await versionsOf(id)).toEqual(before)
        const mayNot = (call.decides === true && (role === 'editor' || role === 'viewer')) || (call.writes === true && role === 'viewer')
        const answer = await m.w.call(m.c.members.A[role], call.method, m.url(id, call.rest), body)
        expect([role, answer.status]).toEqual([role, mayNot ? 403 : 200])
        if (mayNot) expect(await versionsOf(id)).toEqual(before)
        else STUDIO_MAP_ROUTES[route].response.parse(answer.body)
      }
    })
  }

  test('who may not approve sees the entry with every word, and why there is nothing to press', async () => {
    const id = await m.project()
    for (const who of [m.c.members.A.viewer, m.c.members.A.editor]) {
      expect(await m.map(id, '', who)).toMatchObject({ mayDecide: false, total: 5 })
      const entry = await m.entry(id, RULE, who)
      expect(entry).toMatchObject({ title: 'When a refund is allowed', blocks: ['no_right'], origins: [{ ref: 'refund-policy.pdf', quote: 'Only paid invoices can be refunded.' }] })
    }
    expect((await m.entry(id, RULE)).blocks).toEqual([])
  })
})

describe('the list', () => {
  test('has every entry of the package, those that can do the most harm first', async () => {
    const id = await m.project()
    const map = await m.map(id)
    expect(map.entries.map(({ kind, id: name, risk, alone, state }) => `${kind}/${name} ${risk} ${alone} ${state}`)).toEqual([
      'action/book-refund high action draft', 'rule/refund-allowed high money draft', 'read/get-invoice low null draft', 'read/get-refund low null draft', 'object/invoice low null draft',
    ])
    expect(map).toMatchObject({
      version: 1, total: 5, next: null, mayDecide: true, states: { draft: 5, tested: 0, approved: 0, outdated: 0, removed: 0 }, settings: { peopleForFinal: 2, approvers: 2 },
      facets: { risks: expect.arrayContaining([{ value: 'high', count: 2 }]), owners: expect.arrayContaining([{ value: 'role:finance-head', count: expect.any(Number) }]) },
    })
    // an entry that nobody is responsible for has a filter of its own
    await m.save(id, [{ path: 'ontology/objects/nobody.yaml', content: 'id: nobody\ntitle: Nobody\n' }])
    expect((await m.map(id, '?owner=none')).entries.map((entry) => entry.id)).toEqual(['nobody'])
    expect((await m.map(id)).facets.owners).toContainEqual({ value: null, count: 1 })
    await m.save(id, [], ['ontology/objects/nobody.yaml'])
    const all = async (query: string) => (await m.map(id, query)).entries.map((entry) => `${entry.kind}/${entry.id}`)
    expect(await all('?kind=read')).toEqual(['read/get-invoice', 'read/get-refund'])
    expect(await all('?risk=high&kind=rule')).toEqual([RULE])
    expect(await all('?search=REFUND%20is')).toEqual([RULE])
    expect(await all('?search=100%25')).toEqual([])
    expect(await all(`?source=${encodeURIComponent('document refund-policy.pdf')}`)).toEqual([ACTION, RULE])
    expect(await all('?owner=role:finance-head')).toEqual(expect.arrayContaining([ACTION, RULE]))
    expect(await all('?owner=none')).toEqual([])
    expect(await all('?state=approved')).toEqual([])
    // page by page: each entry once
    const seen: string[] = []
    for (let after = ''; ; ) {
      const page = await m.map(id, `?limit=2${after}`)
      seen.push(...page.entries.map((entry) => `${entry.kind}/${entry.id}`))
      if (!page.next) break
      after = `&after=${encodeURIComponent(page.next)}`
    }
    expect(seen).toEqual(await all(''))
    for (const odd of ['?limit=0', '?limit=101', '?state=x', '?kind=x', '?after=x', '?after=WzEsMl0', '?unknown=1']) expect([odd, (await m.w.call(m.c.members.A.admin, 'GET', m.url(id, odd))).status]).toEqual([odd, 400])
  })

  test('a project without a map, one that was deleted, and entries that nobody could finish', async () => {
    const empty = await m.project([])
    expect(await m.map(empty)).toMatchObject({ entries: [], total: 0, next: null, facets: { kinds: [], risks: [], owners: [], sources: [] } })
    expect((await m.w.call(m.c.members.A.admin, 'GET', m.url(empty, `/entries/${RULE}`))).status).toBe(404)
    expect((await m.w.call(m.c.members.A.admin, 'GET', m.url(empty, '/entries/story/x'))).status).toBe(400)
    await m.save(empty, [
      { path: 'ontology/objects/nothing.yaml', content: 'key: [id]\n' },
      { path: 'ontology/objects/list.yaml', content: '- a\n- b\n' },
      { path: 'ontology/rules/half.yaml', content: 'id: half\ntitle: Half a rule\nowner: 5\nsource: here\nvalid: soon\nshare: 0.5\n' },
      { path: 'ontology/links/other-name.yaml', content: 'id: another\ntitle: "  "\n' },
    ])
    const map = await m.map(empty)
    expect(map.entries.map((entry) => [`${entry.kind}/${entry.id}`, entry.title, entry.digest === null, entry.owner])).toEqual([
      ['rule/half', 'Half a rule', true, null], ['link/other-name', 'other-name', false, null], ['object/list', 'list', false, null], ['object/nothing', 'nothing', false, null],
    ])
    for (const { kind, id } of map.entries) {
      const entry = await m.entry(empty, `${kind}/${id}`)
      expect([id, entry.blocks[0], entry.problems.length > 0]).toEqual([id, 'no_owner', true])
      expect(entry.blocks).toContain('not_complete')
      expect((await m.refused(empty, `${kind}/${id}`, { decision: 'approve', seen: entry.digest ?? `sha256:${'0'.repeat(64)}`, revision: entry.revision })).reason).toBe('no_owner')
    }
    await m.w.call(m.c.members.A.editor, 'DELETE', `/api/v1/orgs/${m.c.orgA.id}/studio/projects/${empty}`)
    expect((await m.w.call(m.c.members.A.admin, 'GET', m.url(empty))).body.error.details.reason).toBe('project_deleted')
  })

  test('a file with anything in any of its fields is a draft that says what is wrong, and never an error', async () => {
    const odd = ['~', '""', '5', '0.5', '-1', 'true', '[]', '{}', '[~]', '[[a]]', '{ kind: 5 }', '{ kind: document, ref: 7, place: [a], quote: 5, read_at: 3, found_by: match }', '[{ kind: database, ref: shop, found_by: { method: 5, share: many, model: [] } }]', '{ kind: database, ref: shop, found_by: { method: dream, share: 40, model: 5 } }', '{ by: ~, at: 5, digest: x, tested: maybe }', '{ at: 5, reason: ~ }', '2027-01-01', '"größe 退款 \\u202e 🙂"']
    const fields = ['title', 'owner', 'source', 'valid', 'state', 'approved', 'outdated', 'object', 'from', 'to', 'something_new']
    const files = odd.flatMap((value, at) => fields.map((field) => ({ path: `ontology/links/odd-${at}-${field.replace('_', '-')}.yaml`, content: `title: A link\nsource: { kind: database, ref: shop }\n`.replace(field === 'title' ? /^title.*$/m : field === 'source' ? /^source.*$/m : /$^/, '') + `${field}: ${value}\n` })))
    const project = await m.project(files)
    const keys: string[] = []
    for (let after: string | null = ''; after !== null;) {
      const page: Awaited<ReturnType<typeof m.map>> = await m.map(project, `?limit=100${after && `&after=${encodeURIComponent(after)}`}`)
      keys.push(...page.entries.map(({ kind, id }) => `${kind}/${id}`))
      after = page.next
    }
    expect(keys.length).toBe(odd.length * fields.length)
    for (const key of keys) {
      const entry = await m.entry(project, key)
      expect([key, entry.blocks.includes('not_complete'), entry.state === 'approved']).toEqual([key, true, false])
    }
    const [found] = (await m.entry(project, `link/odd-${odd.findIndex((value) => value.includes('dream'))}-source`)).origins
    expect(found).toMatchObject({ kind: 'database', ref: 'shop', foundBy: { method: 'dream', share: 40, model: null } })
  }, 60_000)
})

describe('approving', () => {
  test('writes the approval into the file, in a version of its own, and keeps every comment', async () => {
    const id = await m.project()
    const before = await m.entry(id, RULE)
    const { entry, version } = await m.decide(id, RULE, { decision: 'approve', seen: before.digest!, revision: before.revision, note: 'As in the policy of 2027.' })
    expect(version).toBe(2)
    expect(entry).toMatchObject({ state: 'approved', digest: before.digest, inPackage: true, blocks: ['nothing_to_approve'], approved: { by: { id: m.c.members.A.admin.userId }, tested: false, note: 'As in the policy of 2027.', changes: [] } })
    const text = (await m.file(id, RULE_FILE))!
    const file = parse(text) as Record<string, any>
    expect(file).toMatchObject({ state: 'approved', approved: { by: `person:${m.c.members.A.admin.email}`, digest: before.digest, tested: false, note: 'As in the policy of 2027.' } })
    // everything that was there is there, line by line
    const kept = ruleFile.content.split('\n').filter((line) => line !== '' && line !== 'state: draft')
    expect(kept.filter((line) => !text.split('\n').includes(line))).toEqual([])
    // the digest is that of what the file says, whoever counts it
    const { state: _state, approved: _approved, ...content } = file
    expect(await entryDigest({ kind: 'rule', content: content as never })).toBe(before.digest!)
    expect((await versionsOf(id))[0]).toMatchObject({ version: 2, madeBy: 'review', message: 'Approved "When a refund is allowed"', author: { id: m.c.members.A.admin.userId }, changedFiles: 1 })
    expect(await auditOf(id)).toEqual({ 'studio.entry.approved': [expect.objectContaining({ actor_id: m.c.members.A.admin.userId, details: { entry: RULE, digest: before.digest, version: 2, people: 1, needed: 1, together: 1 } })] })
    expect(entry.history).toEqual([expect.objectContaining({ decision: 'approve', digest: before.digest, version: 2, note: 'As in the policy of 2027.', person: { id: m.c.members.A.admin.userId, name: expect.any(String) } })])
    expect((await m.map(id)).states).toEqual({ draft: 4, tested: 0, approved: 1, outdated: 0, removed: 0 })
    // the next look takes nothing over, because the change came from the map
    expect((await m.entry(id, RULE)).revision).toBe(entry.revision)
    expect(await m.refused(id, RULE, { decision: 'approve', seen: before.digest!, revision: entry.revision })).toMatchObject({ reason: 'nothing_to_approve' })
  })

  test('what somebody typed into a file is no approval', async () => {
    const id = await m.project(REFUND)
    const entry = await m.entry(id, RULE)
    expect(entry).toMatchObject({ state: 'draft', approvalNotKnown: true, approved: null })
    const mine = { by: `person:${m.c.members.A.owner.email}`, at: '2027-01-01T00:00:00Z', digest: entry.digest!, tested: true }
    await m.save(id, [changed(`${ruleFile.content.replace('state: draft', 'state: approved')}approved: ${JSON.stringify(mine)}\n`)])
    expect(await m.entry(id, RULE)).toMatchObject({ state: 'draft', approvalNotKnown: true, digest: entry.digest })
    const project = () => m.inA(async (tx) => approvedHere(tx, (await findProject(tx, id))!))
    expect(await project()).toMatchObject({ approved: [], notApproved: expect.arrayContaining([RULE_FILE, ACTION_FILE]) })
    await m.approve(id, RULE)
    expect(await project()).toMatchObject({ approved: [RULE_FILE], notApproved: expect.not.arrayContaining([RULE_FILE]) })
    expect(await m.entry(id, RULE)).toMatchObject({ state: 'approved', approvalNotKnown: false })
  })

  test('an entry that changed while the page was open is not approved, and the page can say what changed', async () => {
    const id = await m.project()
    const page = await m.entry(id, RULE)
    await m.save(id, [changed(ruleFile.content.replace('at_most: "5000.00"', 'at_most: "50000.00"'))])
    expect(await m.refused(id, RULE, { decision: 'approve', seen: page.digest!, revision: page.revision })).toEqual({ reason: 'changed', last: null })
    const now = await m.entry(id, RULE)
    expect(now.digest).not.toBe(page.digest)
    // also not with the new revision and the old digest
    expect((await m.refused(id, RULE, { decision: 'approve', seen: page.digest!, revision: now.revision })).reason).toBe('changed')
    expect((await versionsOf(id)).length).toBe(2)
    // a change that only touches the form is none: a comment, another order
    await m.save(id, [changed(`# looked at in May\n${ruleFile.content.replace('at_most: "5000.00"', 'at_most: "50000.00"')}`)])
    expect(await m.decide(id, RULE, { decision: 'approve', seen: now.digest!, revision: now.revision })).toMatchObject({ entry: { state: 'approved' } })
    expect(await m.file(id, RULE_FILE)).toStartWith('# looked at in May\n')
  })

  test('two people at the same moment: one decides, and the other one is told who and what', async () => {
    const { admin, owner } = m.c.members.A
    for (const second of ['approve', 'reject'] as const) {
      const id = await m.project()
      const page = await m.entry(id, RULE)
      const other = second === 'approve' ? ({ decision: 'approve', seen: page.digest!, revision: page.revision } as const) : ({ decision: 'reject', revision: page.revision, note: 'No.', means: 'out' } as const)
      const answers = await Promise.all([m.send(id, RULE, { decision: 'approve', seen: page.digest!, revision: page.revision }, admin), m.send(id, RULE, other, owner)])
      expect(answers.map((answer) => answer.status).sort()).toEqual([200, 409])
      const winner = answers[0]!.status === 200 ? admin : owner
      const lost = answers.find((answer) => answer.status === 409)!
      expect(lost.body.error.details).toMatchObject({ reason: 'decided', last: { person: { id: winner.userId } } })
      const { history, state } = await m.entry(id, RULE)
      expect([history.length, state]).toEqual([1, winner === owner && second === 'reject' ? 'removed' : 'approved'])
      expect((await versionsOf(id)).length).toBe(2)
    }
  })

  test('a change after the approval is a draft, what was approved stays beside it, and an old version brings the approval back', async () => {
    const id = await m.project()
    await m.approve(id, RULE)
    const approvedText = (await m.file(id, RULE_FILE))!
    // on the canvas: the file still says approved, with the digest of before
    await m.save(id, [changed(approvedText.replace('at_most: "5000.00"', 'at_most: "9000.00"'))])
    const draft = await m.entry(id, RULE)
    expect(draft).toMatchObject({ state: 'draft', approvalNotKnown: false, rejectMeans: 'back', approved: { by: { id: m.c.members.A.admin.userId }, changes: [{ path: ['table', 'rows'] }] } })
    expect((await m.map(id, '?state=approved')).entries).toEqual([])
    const restored = await m.w.call(m.c.members.A.editor, 'POST', `/api/v1/orgs/${m.c.orgA.id}/studio/projects/${id}/versions/2/restore`, { base: 3 })
    expect(restored.status).toBe(200)
    expect(await m.entry(id, RULE)).toMatchObject({ state: 'approved', digest: draft.approved && (await m.entry(id, RULE)).digest, approved: { changes: [] } })
    // before the approval: a draft again with the approved words, because a Runtime reads the file, which does not say that they are approved
    await m.w.call(m.c.members.A.editor, 'POST', `/api/v1/orgs/${m.c.orgA.id}/studio/projects/${id}/versions/1/restore`, { base: 4 })
    const again = await m.entry(id, RULE)
    expect(again).toMatchObject({ state: 'draft', digest: draft.approved && (await m.entry(id, RULE)).digest, approvalNotKnown: false, rejectMeans: 'back', blocks: [], approved: { by: { id: m.c.members.A.admin.userId }, changes: [] } })
    // either decision writes the approval into the file
    const back = await m.decide(id, RULE, { decision: 'reject', revision: again.revision, note: 'It was approved.', means: 'back' }, m.c.members.A.owner)
    expect(back).toMatchObject({ version: 6, entry: { state: 'approved', approved: { by: { id: m.c.members.A.admin.userId } } } })
    expect(await m.file(id, RULE_FILE)).toBe(approvedText)
    await m.save(id, [ruleFile])
    expect((await m.entry(id, RULE)).state).toBe('draft')
    expect((await m.approve(id, RULE, m.c.members.A.owner)).entry).toMatchObject({ state: 'approved', approved: { by: { id: m.c.members.A.owner.userId } } })
    expect(await m.file(id, RULE_FILE)).toContain('state: approved')
  })

  test('a file that was deleted and comes back: with the approved words it is approved, whether somebody looked in between or not', async () => {
    const { editor, owner } = m.c.members.A
    for (const isLookedAt of [false, true]) {
      const look = async (state: string) => { if (isLookedAt) expect((await m.entry(id, RULE)).state).toBe(state as never) }
      const id = await m.project()
      await m.approve(id, RULE)
      const text = (await m.file(id, RULE_FILE))!
      await m.save(id, [], [RULE_FILE])
      await look('removed')
      await m.save(id, [changed(text)])
      expect(await m.entry(id, RULE)).toMatchObject({ state: 'approved', approvalNotKnown: false, approved: { changes: [] } })
      // with other words it is a draft beside what was approved
      await m.save(id, [], [RULE_FILE])
      await look('removed')
      await m.save(id, [changed(text.replace('at_most: "5000.00"', 'at_most: "9000.00"'))])
      expect(await m.entry(id, RULE)).toMatchObject({ state: 'draft', rejectMeans: 'back', approved: { changes: [{ path: ['table', 'rows'] }] } })
      await m.save(id, [changed(text)])
      expect((await m.entry(id, RULE)).state).toBe('approved')

      // somebody who may approve took it out: whoever may only edit does not bring the approval back
      await m.decide(id, RULE, { decision: 'reject', revision: (await m.entry(id, RULE)).revision, note: 'We never do this.', means: 'out' }, owner)
      await look('removed')
      await m.save(id, [changed(text)], [], editor)
      expect(await m.entry(id, RULE)).toMatchObject({ state: 'draft', approvalNotKnown: true, approved: null })
    }
  })

  test('nobody approves without an owner, without a source, with something missing, or after the last day', async () => {
    const id = await m.project()
    const cases: Array<[string, (text: string) => string]> = [
      ['no_owner', (text) => text.replace(/^owner: .*\n/m, '')],
      ['no_source', (text) => text.replace(/^source: .*\n/m, '')],
      ['not_complete', (text) => text.replace('  required: [allowed, reason]', '  required: [allowed, why]')],
      ['last_day_is_over', (text) => text.replace(LAST_DAY, 'until: 2020-12-31').replace('from: 2027-01-01', 'from: 2020-01-01')],
    ]
    for (const [reason, change] of cases) {
      await m.save(id, [changed(change(ruleFile.content))])
      const entry = await m.entry(id, RULE)
      expect({ reason, blocks: entry.blocks as string[] }).toEqual({ reason, blocks: [reason] })
      expect([reason, (await m.refused(id, RULE, { decision: 'approve', seen: entry.digest!, revision: entry.revision })).reason]).toEqual([reason, reason])
    }
    expect((await m.entry(id, RULE)).state).toBe('draft')
  })

  test('the last day of an entry is over when it is over everywhere on earth', async () => {
    const id = await m.project()
    // five in the morning in Greenwich: the day before is not over in Hawaii
    m.w.clock.now = Date.parse(`${new Date(m.w.clock.now + 86_400_000).toISOString().slice(0, 10)}T05:00:00Z`)
    const day = (before: number) => new Date(m.w.clock.now - before * 86_400_000).toISOString().slice(0, 10)
    for (const [before, blocks] of [[2, ['last_day_is_over']], [1, []], [0, []]] as const) {
      await m.save(id, [changed(ruleFile.content.replace(LAST_DAY, `until: ${day(before)}`).replace('from: 2027-01-01', 'from: 2020-01-01'))])
      expect({ before, blocks: (await m.entry(id, RULE)).blocks as string[] }).toEqual({ before, blocks: [...blocks] })
    }
  })
})

describe('the owner', () => {
  test('a person: only this one approves. Somebody who left: another owner first', async () => {
    const id = await m.project()
    const { owner, admin } = m.c.members.A
    const leaver = await m.w.signIn(uniqueEmail('leaver'))
    await addMember(m.w, m.c.orgA.id, leaver, 'admin')
    let entry = await m.entry(id, RULE)
    for (const [to, reason] of [['role:finance-head', 'same_owner'], ['finance', 'no_such_owner'], ['person:nobody@acme.test', 'no_such_owner'], [`person:${m.c.members.A.editor.email}`, 'owner_may_not'], [`person:${m.c.members.B.owner.email}`, 'no_such_owner']] as const) {
      expect([to, (await m.refused(id, RULE, { decision: 'give', revision: entry.revision, owner: to })).reason]).toEqual([to, reason])
    }
    entry = (await m.decide(id, RULE, { decision: 'give', revision: entry.revision, owner: `person:${leaver.email}` })).entry
    expect(entry).toMatchObject({ owner: `person:${leaver.email}`, ownerPerson: { id: leaver.userId }, blocks: ['other_owner'] })
    expect(parse((await m.file(id, RULE_FILE))!)).toMatchObject({ owner: `person:${leaver.email}`, state: 'draft' })
    expect((await m.refused(id, RULE, { decision: 'approve', seen: entry.digest!, revision: entry.revision })).reason).toBe('other_owner')
    expect((await m.approve(id, RULE, leaver)).entry.state).toBe('approved')
    // the approval holds after the person has left, because they had the right when they signed
    await m.w.t.admin`delete from memberships where org_id = ${m.c.orgA.id} and user_id = ${leaver.userId}`
    expect(await m.entry(id, RULE)).toMatchObject({ state: 'approved', ownerPerson: null })
    await m.save(id, [changed((await m.file(id, RULE_FILE))!.replace('at_most: "5000.00"', 'at_most: "4000.00"'))])
    entry = await m.entry(id, RULE)
    expect(entry).toMatchObject({ state: 'draft', blocks: ['owner_left'] })
    for (const who of [owner, admin]) expect((await m.refused(id, RULE, { decision: 'approve', seen: entry.digest!, revision: entry.revision }, who)).reason).toBe('owner_left')
    const { entry: given } = await m.decide(id, RULE, { decision: 'give', revision: entry.revision, owner: `person:${admin.email.toUpperCase()}` })
    expect(given.blocks).toEqual([])
    expect((await m.approve(id, RULE)).entry.state).toBe('approved')
    expect(await countsOf(id)).toEqual({ 'studio.entry.given': 2, 'studio.entry.approved': 2 })
    // no address stands in the audit log
    expect(JSON.stringify(await auditOf(id))).not.toContain('@')
  })
})

describe('a member whom an administrator lets approve', () => {
  test('answers for an entry as a Viewer, approves it, and may not once the right is taken away', async () => {
    const id = await m.project()
    const lead = await m.w.signIn(uniqueEmail('finance-lead'))
    await addMember(m.w, m.c.orgA.id, lead, 'viewer')
    const let_ = async (studioApprover: boolean) => expect((await m.w.call(m.c.members.A.admin, 'PATCH', `/api/v1/orgs/${m.c.orgA.id}/members/${lead.userId}`, { studioApprover })).status).toBe(200)
    const theirs = `person:${lead.email}`
    const { approvers } = (await m.map(id)).settings
    expect((await m.refused(id, RULE, { decision: 'give', revision: (await m.entry(id, RULE)).revision, owner: theirs })).reason).toBe('owner_may_not')

    await let_(true)
    expect(await m.map(id, '', lead)).toMatchObject({ mayDecide: true, settings: { approvers: approvers + 1 } })
    const { entry } = await m.decide(id, RULE, { decision: 'give', revision: (await m.entry(id, RULE)).revision, owner: theirs })
    expect([entry.blocks, (await m.entry(id, RULE, lead)).blocks]).toEqual([['other_owner'], []])
    expect((await m.approve(id, RULE, lead)).entry).toMatchObject({ state: 'approved', approved: { by: { id: lead.userId } } })

    await let_(false)
    // as when an Admin leaves: the approval holds, and the next one needs another owner
    expect(await m.entry(id, RULE)).toMatchObject({ state: 'approved' })
    expect((await m.entry(id, RULE, lead)).blocks).toContain('no_right')
    await m.save(id, [changed((await m.file(id, RULE_FILE))!.replace('at_most: "5000.00"', 'at_most: "4000.00"'))])
    expect((await m.entry(id, RULE)).blocks).toEqual(['owner_may_not'])
    await m.w.t.admin`delete from memberships where org_id = ${m.c.orgA.id} and user_id = ${lead.userId}`
  })
})

describe('an action that cannot be taken back', () => {
  test('needs two people, and the same person does not count twice', async () => {
    const id = await m.project()
    const { admin, owner } = m.c.members.A
    const first = await m.approve(id, ACTION)
    expect(first).toMatchObject({ version: null, entry: { state: 'draft', approvals: { needed: 2, given: [{ person: { id: admin.userId } }] }, blocks: ['you_did'] } })
    expect((await versionsOf(id)).length).toBe(1)
    expect((await m.refused(id, ACTION, { decision: 'approve', seen: first.entry.digest!, revision: first.entry.revision })).reason).toBe('you_did')
    // a change in between: the first one counts no more
    await m.save(id, [{ path: ACTION_FILE, content: DRAFTS.find((file) => file.path === ACTION_FILE)!.content.replace('"5000.00"', '"6000.00"') }])
    expect((await m.entry(id, ACTION)).approvals).toEqual({ needed: 2, given: [] })
    // and none the less when somebody sets it back to what it was
    await m.save(id, [DRAFTS.find((file) => file.path === ACTION_FILE)!])
    expect((await m.entry(id, ACTION)).approvals.given).toEqual([])
    await m.approve(id, ACTION, owner)
    const last = await m.approve(id, ACTION, admin)
    expect(last).toMatchObject({ version: 4, entry: { state: 'approved' } })
    expect(parse((await m.file(id, ACTION_FILE))!).approved).toMatchObject({ by: `person:${admin.email}`, note: `Also approved by person:${owner.email}.` })
    // the file has addresses, for programs; the page has people, and only those whose approval counted
    expect(last.entry.approved).toMatchObject({ by: { id: admin.userId }, others: [{ id: owner.userId, name: expect.any(String) }], note: null })
    expect((await auditOf(id))['studio.entry.approved']!.map((row) => [row.actor_id, row.details.people])).toEqual([[admin.userId, 1], [owner.userId, 1], [admin.userId, 2]])
  })

  test('the list says which entries have the approval of whoever asks and wait for somebody else (#2087)', async () => {
    const id = await m.project()
    const { admin, owner } = m.c.members.A
    const one = { total: 1, keys: [{ kind: 'action' as const, id: 'book-refund' }] }
    const mine = async (who = admin, query = '') => (await m.map(id, query, who)).approvedByYou
    expect(await mine()).toEqual({ total: 0, keys: [] })
    await m.approve(id, ACTION)
    expect(await mine()).toEqual(one)
    // whatever the list shows, and to nobody else
    expect(await mine(admin, '?state=approved&limit=1')).toEqual(one)
    expect(await mine(owner)).toEqual({ total: 0, keys: [] })
    // a change in between: the approval counts no more, also when somebody sets it back
    await m.save(id, [{ path: ACTION_FILE, content: DRAFTS.find((file) => file.path === ACTION_FILE)!.content.replace('"5000.00"', '"6000.00"') }])
    expect(await mine()).toEqual({ total: 0, keys: [] })
    await m.save(id, [DRAFTS.find((file) => file.path === ACTION_FILE)!])
    expect(await mine()).toEqual({ total: 0, keys: [] })
    await m.approve(id, ACTION, owner)
    expect([await mine(owner), await mine()]).toEqual([one, { total: 0, keys: [] }])
    await m.approve(id, ACTION, admin)
    expect([await mine(owner), await mine()]).toEqual([{ total: 0, keys: [] }, { total: 0, keys: [] }])
  })

  test('that belongs to a person: this one, and anybody else with the right, in either order', async () => {
    const { admin, owner } = m.c.members.A
    const third = await m.w.signIn(uniqueEmail('third'))
    await addMember(m.w, m.c.orgA.id, third, 'admin')
    const given = async (people = 2) => {
      const id = await m.project()
      if (people !== 2) expect((await m.w.call(owner, 'PATCH', m.url(id), { peopleForFinal: people })).status).toBe(200)
      const { entry } = await m.decide(id, ACTION, { decision: 'give', revision: (await m.entry(id, ACTION)).revision, owner: `person:${admin.email}` })
      return { id, entry }
    }
    const approvedIn = async (id: string) => parse((await m.file(id, ACTION_FILE))!).approved as { by: string; note?: string }
    for (const [first, second] of [[admin, owner], [owner, admin]] as const) {
      const { id } = await given()
      expect((await m.approve(id, ACTION, first)).entry).toMatchObject({ state: 'draft', approvals: { needed: 2, given: [{ person: { id: first.userId } }] } })
      expect((await m.approve(id, ACTION, second)).entry).toMatchObject({ state: 'approved', approved: { by: { id: second.userId }, others: [{ id: first.userId }], note: null } })
      // the file names the owner, and beside them who approved it too, whoever was the last
      expect(await approvedIn(id)).toMatchObject({ by: `person:${admin.email}`, note: `Also approved by person:${owner.email}.` })
    }
    // two others are not enough: the last place is the owner's
    const { id } = await given()
    const { entry } = await m.approve(id, ACTION, owner)
    expect((await m.entry(id, ACTION, third)).blocks).toEqual(['other_owner'])
    expect((await m.refused(id, ACTION, { decision: 'approve', seen: entry.digest!, revision: entry.revision }, third)).reason).toBe('other_owner')
    expect((await m.entry(id, ACTION, admin)).blocks).toEqual([])
    // three people, the owner in the middle
    const { id: three } = await given(3)
    await m.approve(three, ACTION, owner)
    await m.approve(three, ACTION, admin)
    expect((await m.approve(three, ACTION, third)).entry).toMatchObject({ state: 'approved', approved: { by: { id: third.userId }, others: [{ id: owner.userId }, { id: admin.userId }], note: null } })
    expect(await approvedIn(three)).toMatchObject({ by: `person:${admin.email}`, note: `Also approved by person:${owner.email} and person:${third.email}.` })
    // where one is enough, it is the owner
    expect((await m.entry((await given(1)).id, ACTION, owner)).blocks).toEqual(['other_owner'])
  })

  test('what somebody writes beside an approval stays theirs, also when it sounds like the line about the others', async () => {
    const { admin, owner } = m.c.members.A
    const id = await m.project()
    const approve = async (key: string, note: string, who: typeof owner) => {
      const now = await m.entry(id, key, who)
      return (await m.decide(id, key, { decision: 'approve', seen: now.digest!, revision: now.revision, note }, who)).entry.approved
    }
    await approve(ACTION, 'I asked the shop.', owner)
    expect(await approve(ACTION, 'I read the contract.', admin)).toMatchObject({ others: [{ id: owner.userId }], note: 'I read the contract.' })
    // nobody else approved the rule, whatever this says
    const claim = `Also approved by person:${owner.email}.`
    expect(await approve(RULE, claim, admin)).toMatchObject({ by: { id: admin.userId }, others: [], note: claim })
  })

  test('the page names those whose approval counted: not who approved before the content was another, and not who decided something else in between', async () => {
    const { admin, owner } = m.c.members.A
    const third = await m.w.signIn(uniqueEmail('third'))
    await addMember(m.w, m.c.orgA.id, third, 'admin')
    const id = await m.project()
    const { content } = (await m.approve(id, ACTION, third)).entry
    for (const next of [{ ...content, title: 'Another title' }, content]) await m.decide(id, ACTION, { decision: 'change', revision: (await m.entry(id, ACTION)).revision, content: next }, admin)
    await m.approve(id, ACTION, owner)
    // a proposal of a machine is turned down, and what the owner approved stays approved
    const row = (await m.inA((tx) => readEntry(tx, id, keyOf(ACTION))))!
    const proposal = { content: { ...row.entry.content, title: 'Found' }, digest: `sha256:${'a'.repeat(64)}`, at: new Date(m.w.clock.now).toISOString(), open: [] }
    await m.inA((tx) => writeEntries(tx, id, [{ ...row, entry: { ...row.entry, proposals: [proposal] } }], new Date(m.w.clock.now)))
    const { entry } = await m.decide(id, ACTION, { decision: 'turn_down', revision: (await m.entry(id, ACTION)).revision, proposal: proposal.digest }, third)
    expect(entry.approvals.given.map((one) => one.person?.id)).toEqual([owner.userId])
    expect((await m.approve(id, ACTION, admin)).entry).toMatchObject({ state: 'approved', approved: { by: { id: admin.userId }, others: [{ id: owner.userId }], note: null } })
  })

  test('two people at the same moment: both count', async () => {
    const id = await m.project()
    const page = await m.entry(id, ACTION)
    const answers = await Promise.all([m.c.members.A.admin, m.c.members.A.owner].map((who) => m.send(id, ACTION, { decision: 'approve', seen: page.digest!, revision: page.revision }, who)))
    // the second one saw an entry that nobody had approved yet, and looks again
    expect(answers.map((answer) => answer.status).sort()).toEqual([200, 409])
    const later = answers[0]!.status === 200 ? m.c.members.A.owner : m.c.members.A.admin
    expect((await m.approve(id, ACTION, later)).entry.state).toBe('approved')
  })

  test('in a personal space one is enough, because nobody else is there', async () => {
    const { w } = m
    const ada = await w.signIn(uniqueEmail('ada'))
    const space = (await w.call(ada, 'POST', '/api/v1/me/personal-space')).body.org.id as string
    const { id } = (await w.call(ada, 'POST', `/api/v1/orgs/${space}/studio/projects`, { title: 'Mine', files: DRAFTS })).body as { id: string }
    const url = m.url(id, `/entries/${ACTION}`, space)
    const entry = (await w.call(ada, 'GET', url)).body
    expect(entry.approvals.needed).toBe(1)
    expect((await w.call(ada, 'POST', url, { decision: 'approve', seen: entry.digest, revision: entry.revision })).body.entry.state).toBe('approved')
  })

  test('one is enough when an admin says so', async () => {
    const id = await m.project()
    const answer = await m.w.call(m.c.members.A.owner, 'PATCH', m.url(id), { peopleForFinal: 1 })
    expect(answer.body).toEqual({ peopleForFinal: 1 })
    await m.w.call(m.c.members.A.owner, 'PATCH', m.url(id), { peopleForFinal: 1 })
    for (const odd of [0, 4, 1.5, '1']) expect((await m.w.call(m.c.members.A.owner, 'PATCH', m.url(id), { peopleForFinal: odd })).status).toBe(400)
    expect((await m.approve(id, ACTION)).entry.state).toBe('approved')
    expect(await auditOf(id)).toEqual({ 'studio.map.settings_changed': [expect.objectContaining({ details: { peopleForFinal: { from: 2, to: 1 } } })], 'studio.entry.approved': [expect.objectContaining({ details: expect.objectContaining({ needed: 1 }) })] })
  })

  test('two admins say how many at the same time: the second one is told, and the first one holds', async () => {
    const id = await m.project()
    const set = (who: MapWorld['c']['members']['A']['owner'], peopleForFinal: number, was?: number) => m.w.call(who, 'PATCH', m.url(id), { peopleForFinal, ...(was && { was: { peopleForFinal: was } }) })
    const { owner, admin } = m.c.members.A
    expect((await set(owner, 3, 2)).body).toEqual({ peopleForFinal: 3 })
    const answer = await set(admin, 1, 2)
    expect([answer.status, answer.body.error.details]).toEqual([409, { reason: 'changed_meanwhile', now: { peopleForFinal: 3 } }])
    // the same wish, or the same request twice, is no conflict
    expect((await set(admin, 3, 2)).body).toEqual({ peopleForFinal: 3 })
    // whoever knows it replaces it
    expect((await set(admin, 1, 3)).body).toEqual({ peopleForFinal: 1 })
    expect((await auditOf(id))['studio.map.settings_changed']!.map(({ details }) => details.peopleForFinal as { from: number; to: number }).sort((a, b) => b.from - a.from)).toEqual([{ from: 3, to: 1 }, { from: 2, to: 3 }])
  })
})

describe('rejecting', () => {
  test('takes the entry out of the package with a reason, keeps its id, and somebody can bring it back', async () => {
    const id = await m.project()
    const entry = await m.entry(id, OBJECT)
    for (const note of ['', '   ']) expect((await m.send(id, OBJECT, { decision: 'reject', revision: entry.revision, note, means: 'out' })).status).toBe(400)
    const { version, entry: out } = await m.decide(id, OBJECT, { decision: 'reject', revision: entry.revision, note: 'We have no such thing.', means: 'out' })
    expect([version, out.state, out.inPackage, out.history[0]]).toEqual([2, 'removed', false, expect.objectContaining({ decision: 'reject', note: 'We have no such thing.', version: 2 })])
    expect(await m.file(id, 'ontology/objects/invoice.yaml')).toBeUndefined()
    expect((await m.map(id, '?state=removed')).entries.map((one) => one.id)).toEqual(['invoice'])
    expect((await m.map(id, '?state=all')).total).toBe(4)
    // who names it sees that it is out
    expect((await m.entry(id, 'read/get-invoice')).names).toEqual([{ kind: 'object', id: 'invoice', title: entry.title, state: 'removed' }])
    for (const body of [{ decision: 'change', content: {} }, { decision: 'give', owner: 'role:shop-lead' }, { decision: 'stop', note: 'x' }, { decision: 'reject', note: 'x', means: 'out' }, { decision: 'approve', seen: out.digest! }] as const) {
      expect([body.decision, (await m.refused(id, OBJECT, { ...body, revision: out.revision } as never)).reason]).toEqual([body.decision, 'nothing_to_approve'])
    }
    const back = await m.decide(id, OBJECT, { decision: 'bring_back', revision: out.revision })
    expect(back).toMatchObject({ version: null, entry: { state: 'draft', inPackage: false, digest: entry.digest } })
    expect((await m.refused(id, OBJECT, { decision: 'bring_back', revision: back.entry.revision })).reason).toBe('changed')
    // it waits outside the package until somebody approves it
    expect(await m.file(id, 'ontology/objects/invoice.yaml')).toBeUndefined()
    expect(await m.approve(id, OBJECT)).toMatchObject({ version: 3, entry: { state: 'approved', inPackage: true } })
    expect(parse((await m.file(id, 'ontology/objects/invoice.yaml'))!)).toMatchObject({ id: 'invoice', state: 'approved' })
    expect(await countsOf(id)).toEqual({ 'studio.entry.rejected': 1, 'studio.entry.brought_back': 1, 'studio.entry.approved': 1 })
  })

  test('of a change goes back to what was approved', async () => {
    const id = await m.project()
    await m.approve(id, RULE)
    const approvedText = await m.file(id, RULE_FILE)
    await m.save(id, [changed(approvedText!.replace('at_most: "5000.00"', 'at_most: "9000.00"').replace('state: approved', 'state: draft'))])
    const draft = await m.entry(id, RULE)
    // who believes that this takes the entry out is asked again
    expect((await m.refused(id, RULE, { decision: 'reject', revision: draft.revision, note: 'Too much.', means: 'out' })).reason).toBe('changed')
    const { entry, version } = await m.decide(id, RULE, { decision: 'reject', revision: draft.revision, note: 'Too much.', means: 'back' })
    expect([version, entry.state, entry.approved?.changes]).toEqual([4, 'approved', []])
    expect(parse((await m.file(id, RULE_FILE))!)).toEqual(parse(approvedText!))
    // an approved entry is taken out all the same when somebody wants that
    expect(await m.decide(id, RULE, { decision: 'reject', revision: entry.revision, note: 'Not any more.', means: 'out' })).toMatchObject({ entry: { state: 'removed' }, version: 5 })
  })

  test('a file that somebody deletes in the code is out, and one that somebody writes again is approved only with the approved words', async () => {
    const id = await m.project()
    await m.approve(id, RULE)
    const text = (await m.file(id, RULE_FILE))!
    await m.save(id, [], [RULE_FILE])
    expect(await m.entry(id, RULE)).toMatchObject({ state: 'removed', inPackage: false, approved: expect.anything() })
    // the same words that do not say it, and other words that do
    await m.save(id, [ruleFile])
    expect(await m.entry(id, RULE)).toMatchObject({ state: 'draft', approvalNotKnown: false, approved: { changes: [] }, rejectMeans: 'back' })
    await m.save(id, [], [RULE_FILE])
    await m.entry(id, RULE)
    await m.save(id, [changed(text.replace('at_most: "5000.00"', 'at_most: "9000.00"'))])
    expect(await m.entry(id, RULE)).toMatchObject({ state: 'draft', approved: { changes: [{ path: ['table', 'rows'] }] }, rejectMeans: 'back' })
    // also when a newer draft stood beside what was approved
    await m.save(id, [], [RULE_FILE])
    await m.entry(id, RULE)
    await m.save(id, [changed(text)])
    expect(await m.entry(id, RULE)).toMatchObject({ state: 'approved', approvalNotKnown: false })
  })

  test('what was approved once does not come back with an entry that somebody brings back', async () => {
    const id = await m.project()
    const { entry } = await m.approve(id, RULE)
    const out = (await m.decide(id, RULE, { decision: 'reject', revision: entry.revision, note: 'No.', means: 'out' })).entry
    expect(out).toMatchObject({ state: 'removed', approved: { by: { id: m.c.members.A.admin.userId } } })
    const back = (await m.decide(id, RULE, { decision: 'bring_back', revision: out.revision })).entry
    expect(back).toMatchObject({ state: 'draft', approved: null, inPackage: false })
    expect((await m.decide(id, RULE, { decision: 'reject', revision: back.revision, note: 'No, again.', means: 'out' })).entry).toMatchObject({ state: 'removed', approved: null })
  })

  test('a file that came and went before anybody looked takes nothing away from a draft that waits outside the package', async () => {
    const id = await m.project()
    const row = (await m.inA(async (tx) => { await currentMap(tx, (await findProject(tx, id))!); return readEntry(tx, id, keyOf(RULE)) }))!
    await m.inA((tx) => writeEntries(tx, id, [{ entry: { ...row.entry, content: { ...row.entry.content, id: 'waiting', title: 'Waiting' } }, inPackage: false }], new Date(m.w.clock.now)))
    const path = 'ontology/rules/waiting.yaml'
    await m.save(id, [{ path, content: 'id: waiting\ntitle: Mine\n' }])
    await m.save(id, [], [path])
    expect(await m.entry(id, 'rule/waiting')).toMatchObject({ state: 'draft', title: 'Waiting', inPackage: false })
    // and it is no file of the package that a release would have to look at
    expect(await m.inA(async (tx) => approvedHere(tx, (await findProject(tx, id))!))).toEqual({ approved: [], notApproved: expect.not.arrayContaining([path]) })
  })
})

describe('changing', () => {
  test('writes the new words into the file, keeps the source, and asks for an approval', async () => {
    const id = await m.project()
    await m.approve(id, RULE)
    const now = await m.entry(id, RULE)
    const content = { ...now.content, title: 'When money goes back', source: { kind: 'person', ref: 'me' }, approved: { by: 'person:me' }, state: 'approved' }
    const { entry, version } = await m.decide(id, RULE, { decision: 'change', revision: now.revision, content })
    expect(version).toBe(3)
    expect(entry).toMatchObject({ state: 'draft', title: 'When money goes back', origins: [{ kind: 'document', ref: 'refund-policy.pdf' }], approved: { changes: [{ path: ['title'], before: 'When a refund is allowed', after: 'When money goes back' }] } })
    const file = parse((await m.file(id, RULE_FILE))!) as Record<string, unknown>
    expect(file).toMatchObject({ title: 'When money goes back', state: 'draft', source: { ref: 'refund-policy.pdf' } })
    expect(file.approved).toBeUndefined()
    expect((await versionsOf(id))[0]).toMatchObject({ madeBy: 'person', message: 'Changed "When a refund is allowed"' })
    // the same words again: nothing happens
    expect(await m.decide(id, RULE, { decision: 'change', revision: entry.revision, content: entry.content })).toMatchObject({ version: null, entry: { revision: entry.revision } })
    // back to the approved words: approved again, without another click
    expect(await m.decide(id, RULE, { decision: 'change', revision: entry.revision, content: { ...entry.content, title: 'When a refund is allowed' } })).toMatchObject({ entry: { state: 'approved' }, version: 4 })
    expect((parse((await m.file(id, RULE_FILE))!) as any).approved.digest).toBe(now.digest)
    expect((await m.refused(id, RULE, { decision: 'change', revision: (await m.entry(id, RULE)).revision, content: { ...now.content, id: 'other' } })).reason).toBe('changed')
  })

  test('may leave something out: the entry waits as a draft that says what is missing', async () => {
    const id = await m.project()
    const now = await m.entry(id, ACTION)
    const { limit: _limit, ...content } = now.content
    const { entry } = await m.decide(id, ACTION, { decision: 'change', revision: now.revision, content })
    expect(entry).toMatchObject({ blocks: ['not_complete'], problems: [{ path: ['limit'], message: expect.any(String) }] })
    expect(await m.refused(id, ACTION, { decision: 'approve', seen: entry.digest!, revision: entry.revision })).toMatchObject({ reason: 'not_complete', problems: [{ path: ['limit'] }] })
  })
})

describe('taking an approval back', () => {
  test('the entry is outdated until its owner confirms it', async () => {
    const id = await m.project()
    expect((await m.refused(id, RULE, { decision: 'stop', revision: (await m.entry(id, RULE)).revision, note: 'Wrong' })).reason).toBe('nothing_to_stop')
    const { entry } = await m.approve(id, RULE)
    const stopped = await m.decide(id, RULE, { decision: 'stop', revision: entry.revision, note: 'The policy changed in May.' })
    expect(stopped).toMatchObject({ version: 3, entry: { state: 'outdated', outdated: { reason: 'The policy changed in May.' }, blocks: [] } })
    expect(parse((await m.file(id, RULE_FILE))!)).toMatchObject({ state: 'outdated', approved: { digest: entry.digest } })
    expect((await m.map(id)).states).toMatchObject({ outdated: 1, approved: 0 })
    expect(await m.approve(id, RULE)).toMatchObject({ entry: { state: 'approved', outdated: null }, version: 4 })
  })

  test('only its owner does that', async () => {
    const id = await m.project([...DRAFTS.filter((file) => file.path !== RULE_FILE), changed(ruleFile.content.replace('owner: role:finance-head', `owner: person:${m.c.members.A.admin.email}`))])
    const { entry } = await m.approve(id, RULE)
    expect((await m.refused(id, RULE, { decision: 'stop', revision: entry.revision, note: 'I do not like it.' }, m.c.members.A.owner)).reason).toBe('other_owner')
    expect((await m.decide(id, RULE, { decision: 'stop', revision: entry.revision, note: 'It is wrong.' })).entry.state).toBe('outdated')
  })

  test('also when a newer draft stands in the package', async () => {
    const id = await m.project()
    await m.approve(id, RULE)
    await m.save(id, [changed((await m.file(id, RULE_FILE))!.replace('at_most: "5000.00"', 'at_most: "9000.00"'))])
    const stopped = await m.decide(id, RULE, { decision: 'stop', revision: (await m.entry(id, RULE)).revision, note: 'Both are wrong.' })
    expect(stopped).toMatchObject({ version: null, entry: { state: 'draft', approved: null, rejectMeans: 'out', outdated: { reason: 'Both are wrong.' } } })
  })
})

describe('the document of a source', () => {
  test('that was deleted, or that the reader may not open, shows no word of it', async () => {
    const id = await m.project()
    await m.entry(id, RULE)
    const fileId = await addKnowledgeFile(m.w.t.admin, { orgId: m.c.orgA.id, projectId: null, name: 'refund-policy.pdf', createdBy: m.c.members.A.owner.userId, chunks: [] })
    const [row] = [await m.inA((tx) => readEntry(tx, id, keyOf(RULE)))]
    const proposal = { ...row!.entry.content, source: { kind: 'document' as const, ref: 'refund-policy.pdf', quote: 'A secret of the document.' } }
    await m.inA((tx) => writeEntries(tx, id, [{ ...row!, documents: { 'refund-policy.pdf': fileId }, entry: { ...row!.entry, proposals: [{ content: proposal, digest: `sha256:${'a'.repeat(64)}`, at: new Date(m.w.clock.now).toISOString() }] } }], new Date(m.w.clock.now)))
    expect((await m.entry(id, RULE)).origins).toEqual([expect.objectContaining({ access: 'open', file: fileId, quote: 'Only paid invoices can be refunded.', place: 'page 2' })])
    expect(JSON.stringify(await m.entry(id, RULE))).toContain('A secret of the document.')
    await m.w.t.admin`update knowledge_files set status = 'deleted' where id = ${fileId}`
    const closed = await m.entry(id, RULE)
    expect(closed.origins).toEqual([expect.objectContaining({ access: 'closed', file: null, quote: null, ref: 'refund-policy.pdf', place: 'page 2' })])
    expect(JSON.stringify(closed)).not.toContain('Only paid invoices can be refunded.')
    expect(JSON.stringify(closed)).not.toContain('A secret of the document.')
    // it can still be decided about
    expect((await m.approve(id, RULE)).entry.state).toBe('approved')
  })
})

describe('what a machine found since', () => {
  test('is taken or turned down, and never overwrites a person', async () => {
    const id = await m.project()
    await m.approve(id, RULE)
    const row = (await m.inA((tx) => readEntry(tx, id, keyOf(RULE))))!
    const [one, two] = ['a', 'b'].map((letter) => `sha256:${letter.repeat(64)}`) as [string, string]
    const found = (digest: string, title: string) => ({ content: { ...row.entry.content, title }, digest, at: new Date(m.w.clock.now).toISOString(), open: [{ kind: 'question' as const, code: 'who', risk: 'high' as const, text: 'Who decides?' }] })
    await m.inA((tx) => writeEntries(tx, id, [{ ...row, entry: { ...row.entry, proposals: [found(one, 'First'), found(two, 'Second')] } }], new Date(m.w.clock.now)))
    const now = await m.entry(id, RULE)
    expect(now).toMatchObject({ state: 'approved', proposals: [{ digest: one, changes: [{ path: ['title'], after: 'First' }], open: [{ code: 'who' }] }, { digest: two }] })
    const less = (await m.decide(id, RULE, { decision: 'turn_down', revision: now.revision, proposal: one })).entry
    expect([less.state, less.proposals.map((proposal) => proposal.digest)]).toEqual(['approved', [two]])
    expect((await m.refused(id, RULE, { decision: 'take', revision: less.revision, proposal: one })).reason).toBe('no_such_proposal')
    const taken = await m.decide(id, RULE, { decision: 'take', revision: less.revision, proposal: two })
    expect(taken).toMatchObject({ version: 3, entry: { title: 'Second', state: 'draft', proposals: [], open: [{ code: 'who' }], approved: { changes: [{ path: ['title'] }] } } })
    expect(parse((await m.file(id, RULE_FILE))!)).toMatchObject({ title: 'Second', state: 'draft' })
    expect((await m.approve(id, RULE)).entry.open).toEqual([])
  })
})

describe('many entries', () => {
  const object = (n: number, fields = 60) => ({
    kind: 'object' as const, state: 'draft' as const, writtenBy: { kind: 'program' as const, name: 'from-sql' }, writtenAt: '2027-01-01T00:00:00Z',
    content: { id: `thing-${n}`, title: `Thing ${n}`, table: `sales.thing_${n}`, key: ['id'], fields: Object.fromEntries(Array.from({ length: fields }, (_, field) => [field === 0 ? 'id' : `field_${fields - field}`, { type: 'string', title: `Field ${field} of thing ${n}` }])), source: { kind: 'database' as const, ref: 'orders', place: `sales.thing_${n}`, found_by: { method: 'key' as const } }, owner: 'role:shop-lead', valid: { from: '2027-01-01', until: null } },
  })

  test('5,000 drafts with 60 fields each: a page of the list and one entry are there at once', async () => {
    const id = await m.project()
    await m.map(id)
    const at = new Date(m.w.clock.now)
    await m.inA((tx) => writeEntries(tx, id, Array.from({ length: 5_000 }, (_, n) => ({ entry: object(n), inPackage: false, writers: [m.c.members.A.editor.userId] })), at))
    const times: number[] = []
    for (const query of ['', '?kind=object', '?search=thing%204999', '?source=database%20orders&limit=100']) {
      const start = performance.now()
      const map = await m.map(id, query)
      times.push(performance.now() - start)
      expect(map.total).toBe({ '': 5_005, '?kind=object': 5_001, '?search=thing%204999': 1, '?source=database%20orders&limit=100': 5_000 }[query]!)
    }
    const start = performance.now()
    const entry = await m.entry(id, 'object/thing-77')
    times.push(performance.now() - start)
    console.log(`5,000 entries: ${times.map((ms) => `${Math.round(ms)} ms`).join(', ')}`)
    expect(Math.max(...times)).toBeLessThan(2_000)
    // the fields in the order in which the database has them
    expect(Object.keys(entry.content.fields as object).slice(0, 4)).toEqual(['id', 'field_59', 'field_58', 'field_57'])
    // approving one of them puts it into the package, and only this one
    expect(await m.approve(id, 'object/thing-77')).toMatchObject({ version: 2, entry: { state: 'approved', inPackage: true } })
    const text = (await m.file(id, 'ontology/objects/thing-77.yaml'))!
    expect(Object.keys((parse(text) as { fields: object }).fields).slice(0, 3)).toEqual(['id', 'field_59', 'field_58'])
    expect((await versionsOf(id))[0]).toMatchObject({ madeBy: 'review', files: DRAFTS.length + 1 })
    // the draft that this person changed first is their own, and no review
    const other = await m.entry(id, 'object/thing-78')
    const mine = await m.decide(id, 'object/thing-78', { decision: 'change', revision: other.revision, content: { ...other.content, title: 'A thing of mine' } })
    expect(mine).toMatchObject({ version: null, entry: { inPackage: false, title: 'A thing of mine' } })
    await m.approve(id, 'object/thing-78')
    expect((await versionsOf(id))[0]).toMatchObject({ madeBy: 'person' })
  })

  test('a whole package of entries is taken over at the first look, and a save after that only with what it changed', async () => {
    const files: StudioFileInput[] = Array.from({ length: 900 }, (_, n) => ({ path: `ontology/objects/thing-${n}.yaml`, content: `id: thing-${n}\ntitle: Thing ${n}\nkey: [id]\nfields:\n${Array.from({ length: 30 }, (__, f) => `  ${f === 0 ? 'id' : `f${f}`}: { type: string }\n`).join('')}source: { kind: database, ref: orders }\nowner: role:shop-lead\nvalid: { from: 2027-01-01, until: null }\nstate: draft\n` }))
    const id = await m.project(files)
    const start = performance.now()
    expect((await m.map(id)).total).toBe(900)
    const first = performance.now() - start
    const { revision } = await m.entry(id, 'object/thing-1')
    await m.save(id, [{ ...files[0]!, content: files[0]!.content.replace('Thing 0', 'Another') }])
    const again = performance.now()
    expect((await m.map(id, '?search=another')).total).toBe(1)
    console.log(`900 files: ${Math.round(first)} ms at the first look, ${Math.round(performance.now() - again)} ms after a save`)
    expect((await m.entry(id, 'object/thing-1')).revision).toBe(revision)
  })
})

describe('who approved how many in which time', () => {
  test('50 approvals within two minutes are marked, once', async () => {
    const id = await m.project()
    await m.map(id)
    const { admin, owner } = m.c.members.A
    const at = new Date(m.w.clock.now)
    await m.inA((tx) => writeEntries(tx, id, Array.from({ length: L.fastApprovals + 3 }, (_, n) => ({
      entry: { kind: 'object' as const, state: 'draft' as const, writtenBy: { kind: 'program' as const, name: 'from-sql' }, writtenAt: '2027-01-01T00:00:00Z', content: { id: `fast-${n}`, title: `Fast ${n}`, key: ['id'], fields: { id: { type: 'integer' } }, source: { kind: 'database' as const, ref: 'orders' }, owner: 'role:shop-lead', valid: { from: '2027-01-01', until: null } } }, inPackage: false,
    })), at))
    const people = async () => StudioMapReviewers.parse((await m.w.call(m.c.members.A.viewer, 'GET', m.url(id, '/reviewers'))).body).people
    await m.approve(id, RULE, owner)
    // what somebody rejects is no approval
    for (const key of ['read/get-invoice', 'read/get-refund']) await m.decide(id, key, { decision: 'reject', revision: (await m.entry(id, key)).revision, note: 'No.', means: 'out' })
    for (let n = 0; n < L.fastApprovals - 1; n++) {
      m.w.clock.now += 1_000
      await m.approve(id, `object/fast-${n}`)
    }
    expect((await people()).map((one) => [one.person?.id, one.approved, one.fast])).toEqual([[admin.userId, L.fastApprovals - 1, []], [owner.userId, 1, []]])
    expect(Object.keys(await countsOf(id))).not.toContain('studio.map.approved_fast')
    for (let n = L.fastApprovals - 1; n < L.fastApprovals + 2; n++) {
      m.w.clock.now += 1_000
      await m.approve(id, `object/fast-${n}`)
    }
    const [fast] = await people()
    // from the first of them to the last, a second apart
    expect(fast).toMatchObject({ approved: L.fastApprovals + 2, rejected: 2, fast: [{ from: new Date(Date.parse(fast!.last) - (L.fastApprovals + 1) * 1_000).toISOString(), to: fast!.last, count: L.fastApprovals + 2 }] })
    expect((await auditOf(id))['studio.map.approved_fast']?.map((row) => [row.actor_id, row.details])).toEqual([[admin.userId, { count: 50, seconds: 120 }]])
    // a quarter of an hour later nothing is fast about one more
    m.w.clock.now += 900_000
    await m.approve(id, `object/fast-${L.fastApprovals + 2}`)
    expect((await people())[0]!.fast.length).toBe(1)

    // an organisation that shows nobody what single people do: everybody reads the sum and themselves
    const read = async (who: typeof admin) => StudioMapReviewers.parse((await m.w.call(who, 'GET', m.url(id, '/reviewers'))).body)
    const show = async (shown: boolean) => expect((await m.w.call(owner, 'PUT', `/api/v1/orgs/${m.c.orgA.id}/studio/builders/people`, { shown })).status).toBe(200)
    const all = { people: 2, approved: L.fastApprovals + 4, rejected: 2, changed: expect.any(Number), fast: 1 }
    expect(await read(m.c.members.A.viewer)).toMatchObject({ shown: true, all, people: [{}, {}] })
    await show(false)
    try {
      expect(await read(m.c.members.A.viewer)).toMatchObject({ shown: false, all, people: [] })
      expect(await read(admin)).toMatchObject({ shown: false, all, people: [{ person: { id: admin.userId }, approved: L.fastApprovals + 3, fast: [{}] }] })
    } finally {
      await show(true)
    }
  })
})

describe('a person and their data', () => {
  test('their own export has what they decided, and nobody else\'s', async () => {
    const id = await m.project()
    const person = await m.w.signIn(uniqueEmail('own-export'))
    await addMember(m.w, m.c.orgA.id, person, 'admin')
    await m.decide(id, RULE, { decision: 'reject', revision: (await m.entry(id, RULE)).revision, note: 'Not ours.', means: 'out' }, person)
    await m.approve(id, OBJECT)
    const parts: Record<string, unknown> = {}
    const counts: Record<string, number> = {}
    await studioPersonalPart({ db: m.w.t.db, userId: person.userId, archive: { addRedactedJson: (name: string, value: unknown) => { parts[name] = value } }, count: (name: string, n: number) => { counts[name] = n } } as unknown as ExportPartContext)
    expect(parts['studio-decisions.json']).toEqual([{ orgId: m.c.orgA.id, projectId: id, project: 'Refunds', entry: RULE, decision: 'reject', decidedAt: new Date(m.w.clock.now).toISOString(), note: 'Not ours.', version: 2 }])
    expect(counts.studioDecisions).toBe(1)
  })

  test('an entry with many decisions: the last 50, every older one in parts, and who approved it long ago (#1663)', async () => {
    const id = await m.project()
    // Two people approve the action, and after that it goes from hand to hand
    await m.approve(id, ACTION)
    const approved = (await m.approve(id, ACTION, m.c.members.A.owner)).entry
    expect(approved.approved).toMatchObject({ by: { id: m.c.members.A.owner.userId }, others: [{ id: m.c.members.A.admin.userId }] })
    let { revision } = approved
    for (let i = 0; i < 103; i++) {
      if (i % 10 === 9) m.w.clock.now += 61_000
      ;({ revision } = (await m.decide(id, ACTION, { decision: 'give', revision, owner: `role:desk-${i % 2}`, note: `Number ${i}` })).entry)
    }
    const all = (await m.w.t.admin<{ id: string }[]>`select id from studio_map_decisions where project_id = ${id} and kind = 'action' order by decided_at desc, id desc`).map((row) => row.id)
    expect(all).toHaveLength(105)

    const entry = await m.entry(id, ACTION, m.c.members.A.viewer)
    expect([entry.history.map((one) => one.id), entry.olderHistory]).toEqual([all.slice(0, 50), true])
    expect(entry.approved).toMatchObject({ by: { id: m.c.members.A.owner.userId }, others: [{ id: m.c.members.A.admin.userId }] })
    const before = async (one: string, key = ACTION, who = m.c.members.A.viewer) => m.w.call(who, 'GET', m.url(id, `/entries/${key}/history?before=${one}`))
    const second = StudioMapHistory.parse((await before(all[49]!)).body)
    expect([second.decisions.map((one) => one.id), second.more]).toEqual([all.slice(50, 100), true])
    const third = StudioMapHistory.parse((await before(all[99]!)).body)
    expect([third.decisions.map((one) => one.id), third.more]).toEqual([all.slice(100), false])
    expect(third.decisions.map(({ decision, note, person }) => [decision, note, person?.id])).toEqual([
      ...[2, 1, 0].map((number) => ['give', `Number ${number}`, m.c.members.A.admin.userId]), ['approve', '', m.c.members.A.owner.userId], ['approve', '', m.c.members.A.admin.userId],
    ])
    // Before the first one, before a decision about another entry, and of an entry that is not there
    expect((await before(all.at(-1)!)).body).toEqual({ decisions: [], more: false })
    await m.approve(id, OBJECT)
    const [other] = (await m.entry(id, OBJECT)).history
    expect((await m.entry(id, OBJECT)).olderHistory).toBe(false)
    expect((await before(other!.id)).body).toEqual({ decisions: [], more: false })
    expect((await before(all[0]!, 'action/nothing')).body).toEqual({ decisions: [], more: false })
    expect([(await before('x')).status, (await m.w.call(m.c.members.A.viewer, 'GET', m.url(id, `/entries/${ACTION}/history`))).status]).toEqual([400, 400])
  }, 60_000)

  test('the decisions of somebody who deleted their account stay, without a name, and do not count for two people', async () => {
    const id = await m.project()
    const person = await m.w.signIn(uniqueEmail('leaves-ont6'))
    await addMember(m.w, m.c.orgA.id, person, 'admin')
    await m.approve(id, RULE, person)
    await m.approve(id, ACTION, person)
    expect((await m.entry(id, ACTION)).approvals.given.length).toBe(1)
    await m.w.t.admin`delete from users where id = ${person.userId}`
    expect(await m.entry(id, RULE)).toMatchObject({ state: 'approved', approved: { by: null }, history: [{ decision: 'approve', person: null }] })
    expect((await m.entry(id, ACTION)).approvals.given).toEqual([])
    expect((await m.approve(id, ACTION)).entry.state).toBe('draft')
    expect(StudioMapReviewers.parse((await m.w.call(m.c.members.A.viewer, 'GET', m.url(id, '/reviewers'))).body).people.map((one) => [one.person?.id ?? null, one.approved])).toEqual([[null, 2], [m.c.members.A.admin.userId, 1]])
  })

  test("the pages of the organisation's export hold every row once", async () => {
    const id = await m.project()
    for (const key of ['read/get-invoice', 'read/get-refund', OBJECT, RULE]) await m.approve(id, key)
    for (const table of ['studio_maps', 'studio_map_entries', 'studio_map_decisions'] as const) {
      const file = STUDIO_TABLE_FILES[table]!
      const seen: string[] = []
      let after: Record<string, unknown> | null = null
      for (;;) {
        const page = await m.inA((tx) => file.page(tx, after, 40))
        seen.push(...page.map((row) => JSON.stringify([row.id, row.project_id, row.kind, row.entry_id])))
        for (const row of page) expect(Object.keys(row).sort()).toEqual([...file.columns].sort())
        if (page.length < 40) break
        after = page.at(-1)!
      }
      const [{ n }] = (await m.w.t.admin`select count(*)::int as n from ${m.w.t.admin(table)} where org_id = ${m.c.orgA.id}`) as [{ n: number }]
      expect([table, new Set(seen).size, seen.length]).toEqual([table, n, n])
    }
  })
})
