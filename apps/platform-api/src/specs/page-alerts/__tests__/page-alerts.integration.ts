/**
 * PGE-6 on PostgreSQL, through the real routes: what is open on a page, said beside it.
 *
 * - Each of the nine kinds of a spec's pages is there with its cause and gone without it, on 54 pages; the heaviest first, five at most.
 *   The ninth, of the rules of a feature, is in value-elsewhere.integration.ts.
 * - "Not now": for the person, for 14 days, or for everybody when an editor says that it is no problem; again when something new comes.
 * - Who sees what: roles, a part of the project, a guest, another organisation. An alert never holds a word of a page that somebody may
 *   not open.
 * - Whoever may do nothing about it tells the person who looks after the page, once.
 * - One kind that cannot be read is named; wrong input is refused and nothing is kept; the time that it takes.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { OrgTx } from '@nexgile/db'
import { PAGE_ALERT_LIMITS, PageAlerts, PageAlertTold, ProjectWaitList, type PageAlert, type PageAlertKind } from '@nexgile/platform-client'
import { guestRows } from '../../../../test/helpers/guests.ts'
import { addMember, orgsWorld, twoOrgs, uniqueEmail, type OrgsWorld, type Person, type TwoOrgContext } from '../../../../test/helpers/two-orgs.ts'
import { changeFlag } from '../../../flags/store.ts'
import { materializeInTx } from '../../collab/materialize.ts'
import { catchUpDocumentFacts } from '../../document-facts.ts'
import { aComment, aDifference, aSuggestion, type WaitsFor } from '../../home-waits/__tests__/world.ts'
import { writeQueued } from '../../feature-designs/store.ts'
import { createProjectDoc } from '../../project-docs.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import { forgetNameInAlerts } from '../privacy.ts'
import { alertsReader, findAlerts } from '../read.ts'
import { agreed, aChangedSource, aTestCase, cause, DESIGN, leftAlone, pageOfKind, PLAN, REQUIREMENTS, SPEC_PAGE_KINDS, written, type AlertPage, type SpecPageKind } from './world.ts'

setDefaultTimeout(120_000)

const MINUTE = 60_000
const DAY = 86_400_000

let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let sctx: SpecsContext
const P = {} as Record<'owner' | 'admin' | 'editor' | 'mia' | 'commenter' | 'viewer' | 'part' | 'guest' | 'stranger' | 'outsider', Person>

const by = (who: Person = P.owner) => ({ userId: who.userId, source: 'person' as const })
const inA = <T>(fn: (tx: OrgTx) => Promise<T>, who: Person = P.owner) => w.t.db.withOrg(A, fn, { userId: who.userId })
const flag = async (key: string, on: boolean) => {
  await changeFlag(w.t.db, key, () => (on ? { enabled: true, percent: 100 } : { enabled: false }), { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: `PGE-6 test: ${key}` })
  await w.deps.flags.refresh()
}

beforeAll(async () => {
  w = await orgsWorld({ config: { rateLimitFactor: 1000 } })
  c = await twoOrgs(w, 'alerts')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.admin = c.members.A.admin
  P.outsider = c.members.B.owner
  for (const [who, name] of [['editor', 'Eddie Editor'], ['mia', 'Mia Member'], ['commenter', 'Cory Comment'], ['viewer', 'Vic View'], ['part', 'Pat Part'], ['stranger', 'Sam Stranger']] as const) {
    P[who] = await w.signIn(uniqueEmail(who))
    await addMember(w, A, P[who], 'editor')
    await w.t.admin`update users set display_name = ${name} where id = ${P[who].userId}`
  }
  await w.t.admin`update users set display_name = 'Olivia Owner' where id = ${P.owner.userId}`
  P.guest = await w.signIn(uniqueEmail('gail', 'partner.test'))
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 1000, maxSpecsPerProject: 1000, maxDocumentsPerProject: 5000 }, now: () => w.clock.now }
}, 120_000)

afterAll(async () => {
  const logs = (w?.lines ?? []).join('\n')
  await w?.close()
  // ids, kinds and numbers: never what a page or a comment says
  for (const said of ['How long is a basket kept', 'How long is that', 'The basket is one row']) expect(logs.includes(said)).toBe(false)
}, 60_000)

beforeEach(() => {
  w.clock.now += 61_000
})

// ── helpers ─────────────────────────────────────────────────────────────────

let keys = 0
async function newProject(): Promise<string> {
  const key = `PA${(++keys).toString(36).toUpperCase().padStart(2, '0')}`
  return inA(async (tx) => {
    const project = await createProject(tx, sctx, by(), { name: `Alerts ${key}`, key, visibility: 'private' })
    for (const [who, role] of [['editor', 'editor'], ['mia', 'editor'], ['commenter', 'commenter'], ['viewer', 'viewer']] as const) await putMember(tx, sctx, by(), project.id, P[who].userId, role)
    return project.id
  })
}

/** A spec that nobody touched for a year, so that nothing of it is ready because a test takes long; its text is what an approval wants. */
async function newPage(projectId: string, name = 'Saved basket', of: { by?: Person } = {}): Promise<AlertPage> {
  const page = await inA(async (tx) => {
    const { spec, documents } = await createSpec(tx, sctx, by(of.by ?? P.mia), projectId, { name, type: 'feature', flow: 'requirements-first', markdown: { requirements: REQUIREMENTS, design: DESIGN, tasks: PLAN } })
    const doc = (kind: string) => documents.find((d) => d.kind === kind)!.id
    return { projectId, specId: spec.id, slug: spec.slug, requirements: doc('requirements'), design: doc('design'), tasks: doc('tasks') }
  }, of.by ?? P.mia)
  await w.t.admin`update spec_documents set updated_at = ${new Date(w.clock.now + 365 * DAY)} where spec_id = ${page.specId}`
  return page
}
const forMia = (page: { projectId: string }): WaitsFor => ({ orgId: A, projectId: page.projectId, person: P.mia.userId, other: P.owner.userId, now: w.clock.now })

const path = (documentId: string, rest = '', orgId = A) => `/api/v1/orgs/${orgId}/documents/${documentId}/alerts${rest}`
const good = async (call: ReturnType<OrgsWorld['call']>): Promise<PageAlerts> => {
  const res = await call
  if (res.status !== 200) throw new Error(`answered ${res.status} ${res.text.slice(0, 400)}`)
  return PageAlerts.parse(res.body)
}
const alertsOf = (documentId: string, who: Person = P.mia) => good(w.call(who, 'GET', path(documentId)))
const answer = (documentId: string, kind: PageAlertKind, said: string, who: Person = P.mia) => good(w.call(who, 'PUT', path(documentId, `/${kind}`), { answer: said }))
const kindsOf = (list: PageAlerts) => list.items.map((a) => a.kind)
const one = <K extends PageAlertKind>(list: PageAlerts, kind: K) => list.items.find((a) => a.kind === kind) as Extract<PageAlert, { kind: K }>
const NOTHING: PageAlerts = { items: [], total: 0, hidden: [], missing: [] }
const failsWith = async (call: ReturnType<OrgsWorld['call']>) => {
  const res = await call
  return [res.status, res.body?.error?.code, res.body?.error?.details?.reason]
}

// ── the kinds ───────────────────────────────────────────────────────────────

describe('the nine kinds of a spec', () => {
  test('on 54 pages each is there with its cause and gone without it: no alert is wrong, and none is on another page', async () => {
    const p = await newProject()
    const pages: Array<{ page: AlertPage; kinds: SpecPageKind[]; settle: Array<() => Promise<void>> }> = []
    const together: readonly SpecPageKind[] = SPEC_PAGE_KINDS.filter((kind) => kind !== 'ready' && kind !== 'design_behind')
    for (let i = 0; i < 54; i++) {
      const page = await newPage(p, `Page ${i}`)
      // one kind for each of the first 36, two that can be together for the others
      const first = SPEC_PAGE_KINDS[i % SPEC_PAGE_KINDS.length]!
      const second = together[(i + 1 + (i % 3)) % together.length]!
      const kinds = i < 36 || !together.includes(first) || second === first ? [first] : [first, second]
      const settle: Array<() => Promise<void>> = []
      for (const kind of kinds) settle.push(await cause(w.t.admin, forMia(page), page, kind))
      pages.push({ page, kinds, settle })
    }
    const wrong: string[] = []
    const seen = new Map<PageAlertKind, number>()
    const check = async (when: string, { page, kinds }: (typeof pages)[number], left: readonly SpecPageKind[]) => {
      for (const documentId of [page.requirements, page.design, page.tasks]) {
        const is = await alertsOf(documentId)
        // a contradiction is beside both of its pages
        const wanted = SPEC_PAGE_KINDS.filter((kind) => left.includes(kind) && (pageOfKind(page, kind) === documentId || (kind === 'contradiction' && documentId === page.design)))
        if (is.missing.length > 0 || kindsOf(is).join() !== wanted.join()) wrong.push(`${when} ${kinds.join('+')} on ${documentId === page.requirements ? 'requirements' : documentId === page.design ? 'design' : 'tasks'}: ${kindsOf(is).join() || 'none'}, not ${wanted.join() || 'none'}`)
        for (const kind of kindsOf(is)) seen.set(kind, (seen.get(kind) ?? 0) + 1)
      }
    }
    for (const it of pages) await check('with', it, it.kinds)
    expect(wrong).toEqual([])
    expect([...seen.keys()].toSorted()).toEqual([...SPEC_PAGE_KINDS].toSorted())
    for (const it of pages) {
      for (const [i, settle] of it.settle.entries()) {
        await settle()
        await check('without', it, it.kinds.slice(i + 1))
      }
    }
    expect(wrong).toEqual([])
  }, 300_000)

  test('what each of them says: which difference, which flags, how many criteria, which version to read from, which phase', async () => {
    const p = await newProject()
    const page = await newPage(p)
    const o = forMia(page)
    const [difference] = [await aDifference(w.t.admin, o, { requirement: page.requirements }, { at: new Date(o.now - 40 * MINUTE), question: 'Is it 30 days, or 90?' }), await aDifference(w.t.admin, o, { requirement: page.requirements })]
    const thread = await aComment(w.t.admin, o, page.requirements, { at: new Date(o.now - 20 * MINUTE), kind: 'missing', source: 'agent' })
    await aComment(w.t.admin, o, page.requirements, { kind: 'contradicts', source: 'agent' })
    await aComment(w.t.admin, o, page.requirements, { kind: 'missing', source: 'agent' })
    await agreed(w.t.admin, page.specId, ['requirements'], new Date(o.now - 10 * MINUTE))
    await aTestCase(w.t.admin, o, page.specId, ['1.2'])
    await aTestCase(w.t.admin, o, page.specId, ['1.1'], 'draft')
    const [{ number }] = (await w.t.admin`select number from drift_differences where id = ${difference!}`) as [{ number: number }]
    const list = await alertsOf(page.requirements)
    expect(list.items).toEqual([
      { kind: 'difference', count: 2, since: new Date(o.now - 40 * MINUTE).toISOString(), mayAct: true, told: null, number, question: 'Is it 30 days, or 90?' },
      { kind: 'flags', count: 3, since: new Date(o.now - 20 * MINUTE).toISOString(), mayAct: true, told: null, threadId: thread, kinds: [{ kind: 'contradicts', count: 1 }, { kind: 'missing', count: 2 }] },
      // the draft of a test checks nothing yet
      { kind: 'untested', count: 2, since: new Date(o.now - 10 * MINUTE).toISOString(), mayAct: true, told: null, criteria: ['1.1', '2.1'], of: 3 },
    ])
    expect([list.total, list.hidden, list.missing]).toEqual([3, [], []])

    // the design: written after version 1 of the requirements, which are another text now
    const behind = await newPage(p, 'Behind')
    const write = (documentId: string, markdown: string) => inA((tx) => materializeInTx(tx, { audit: w.deps.auditSink } as never, { documentId, markdown, actorUserId: P.mia.userId, maxBytes: 1_000_000 }), P.mia)
    expect((await write(behind.design, `${DESIGN}\nOne more line.\n`)).status).toBe('changed')
    expect(await alertsOf(behind.design)).toEqual(NOTHING)
    const version = Bun.randomUUIDv7()
    await w.t.admin`insert into spec_document_versions (id, org_id, document_id, project_id, kind, markdown, markdown_sha256, created_by, created_at)
      select ${version}, org_id, id, project_id, 'auto', markdown, markdown_sha256, ${P.mia.userId}, now() - interval '1 minute' from spec_documents where id = ${behind.requirements}`
    expect((await write(behind.requirements, REQUIREMENTS.replace('90 days', '60 days'))).status).toBe('changed')
    expect(one(await alertsOf(behind.design), 'design_behind')).toMatchObject({ because: 'requirements', count: 1, source: { documentId: behind.requirements, kind: 'requirements', versionId: version }, spec: null })
    // the same words again: it says what it said when the design was written
    expect((await write(behind.requirements, REQUIREMENTS)).status).toBe('changed')
    expect(await alertsOf(behind.design)).toEqual(NOTHING)
  })

  test('#2231: the version of the requirements that the design was written from was saved only after it: it is still that one', async () => {
    const p = await newProject()
    const page = await newPage(p, 'One after the other')
    const write = (documentId: string, markdown: string) => inA((tx) => materializeInTx(tx, { audit: w.deps.auditSink } as never, { documentId, markdown, actorUserId: P.mia.userId, maxBytes: 1_000_000 }), P.mia)
    const save = async (documentId: string) => {
      const id = Bun.randomUUIDv7()
      await w.t.admin`insert into spec_document_versions (id, org_id, document_id, project_id, kind, markdown, markdown_sha256, created_by, text_at)
        select ${id}, org_id, id, project_id, 'auto', markdown, markdown_sha256, ${P.mia.userId}, text_changed_at from spec_documents where id = ${documentId}`
      return id
    }
    const old = REQUIREMENTS.replace('90 days', '120 days')
    await write(page.requirements, old)
    await save(page.requirements)
    await write(page.requirements, REQUIREMENTS)
    await write(page.design, `${DESIGN}\nIt waits for 90 days.\n`)
    const from = await save(page.requirements)
    expect(await alertsOf(page.design)).toEqual(NOTHING)
    await write(page.requirements, REQUIREMENTS.replace('90 days', '60 days'))
    await save(page.requirements)
    // it reads from what the design knew, not from the 120 days of before
    expect(one(await alertsOf(page.design), 'design_behind')).toMatchObject({ because: 'requirements', source: { documentId: page.requirements, versionId: from } })
    // taken back: nothing is out of date
    await write(page.requirements, REQUIREMENTS)
    expect(await alertsOf(page.design)).toEqual(NOTHING)
    // and what stood there before the design is something else for it
    await write(page.requirements, old)
    expect(kindsOf(await alertsOf(page.design))).toEqual(['design_behind'])
  })

  test('a design from before the moment of a text was kept, or that came with its text: it is behind the requirements that are written after it', async () => {
    const p = await newProject()
    const page = await newPage(p, 'From last month')
    const write = (documentId: string, markdown: string) => inA((tx) => materializeInTx(tx, { audit: w.deps.auditSink } as never, { documentId, markdown, actorUserId: P.mia.userId, maxBytes: 1_000_000 }), P.mia)
    const kept = async (documentId: string, days: number) => {
      const id = Bun.randomUUIDv7()
      await w.t.admin`insert into spec_document_versions (id, org_id, document_id, project_id, kind, markdown, markdown_sha256, created_by, created_at)
        select ${id}, org_id, id, project_id, 'auto', markdown, markdown_sha256, ${P.mia.userId}, now() - ${days} * interval '1 day' from spec_documents where id = ${documentId}`
      return id
    }
    await w.t.admin`update spec_documents set text_changed_at = null, created_at = now() - interval '40 days' where id = any(${`{${page.requirements},${page.design}}`}::uuid[])`
    expect(await alertsOf(page.design)).toEqual(NOTHING)
    await kept(page.requirements, 39)
    // what the design was written from, and what the requirements said later, before anything changed today
    const from = await kept(page.requirements, 31)
    await kept(page.design, 30)
    await kept(page.design, 2)
    expect((await write(page.requirements, REQUIREMENTS.replace('90 days', '60 days'))).status).toBe('changed')
    expect(one(await alertsOf(page.design), 'design_behind')).toMatchObject({ because: 'requirements', source: { documentId: page.requirements, versionId: from } })
    // somebody writes the design again: it is of today
    expect((await write(page.design, `${DESIGN}\nAfter 60 days nobody pays.\n`)).status).toBe('changed')
    expect(await alertsOf(page.design)).toEqual(NOTHING)
  })

  test('the heaviest first, five at most and the number of all; one that is settled gives its place to the next', async () => {
    const p = await newProject()
    const page = await newPage(p)
    expect(await alertsOf(page.requirements)).toEqual(NOTHING)
    const settle = new Map<PageAlertKind, () => Promise<void>>()
    const kinds = ['source_changed', 'untested', 'flags', 'contradiction', 'difference'] as const
    for (const [i, kind] of kinds.entries()) {
      settle.set(kind, await cause(w.t.admin, forMia(page), page, kind))
      const list = await alertsOf(page.requirements)
      expect([list.items.length, list.total]).toEqual([i + 1, i + 1])
    }
    expect(kindsOf(await alertsOf(page.requirements))).toEqual(kinds.toReversed())
    // the scenario of the issue: two flags and one difference; the difference is decided, and the flags remain
    await aComment(w.t.admin, forMia(page), page.requirements, { kind: 'missing', source: 'agent' })
    await settle.get('difference')!()
    const left = await alertsOf(page.requirements)
    expect([kindsOf(left)[0], one(left, 'flags').count, left.total]).toEqual(['contradiction', 2, 4])
    expect(PAGE_ALERT_LIMITS.items).toBe(5)
  })

  test('tests are asked for only when it is time: not while the text is written; not for what is "not now", a deleted test, or the switch off', async () => {
    const p = await newProject()
    const page = await newPage(p)
    const o = forMia(page)
    expect(kindsOf(await alertsOf(page.requirements))).toEqual([])
    // somebody writes the first test: from then on the others are missing
    const test = await aTestCase(w.t.admin, o, page.specId, ['1.1'])
    expect(one(await alertsOf(page.requirements), 'untested')).toMatchObject({ count: 2, of: 3, criteria: ['1.2', '2.1'] })
    await w.t.admin`update test_cases set deleted_at = now() where id = ${test}`
    expect(kindsOf(await alertsOf(page.requirements))).toEqual([])
    // it is being built
    const item = Bun.randomUUIDv7()
    await w.t.admin`insert into work_items (id, org_id, project_id, number, title, spec_id, status) values (${item}, ${A}, ${p}, 900, 'Build it', ${page.specId}, 'in_progress')`
    expect(one(await alertsOf(page.requirements), 'untested').count).toBe(3)
    await w.t.admin`insert into requirement_scope (id, org_id, project_id, document_id, anchor, importance) values (${Bun.randomUUIDv7()}, ${A}, ${p}, ${page.requirements}, '1', 'not_now')`
    expect(one(await alertsOf(page.requirements), 'untested')).toMatchObject({ count: 1, of: 1, criteria: ['2.1'] })
    await flag('specs.tests', false)
    try {
      expect(await alertsOf(page.requirements)).toEqual(NOTHING)
    } finally {
      await flag('specs.tests', true)
    }
    expect(kindsOf(await alertsOf(page.requirements))).toEqual(['untested'])
  })

  test('ready is said only of a page that is: written, left alone for ten minutes, nothing open on it, in its turn, and nobody asked', async () => {
    const p = await newProject()
    const page = await newPage(p)
    const o = forMia(page)
    const isReady = async (documentId = page.requirements) => kindsOf(await alertsOf(documentId)).includes('ready')
    await leftAlone(w.t.admin, page.requirements, new Date(o.now - 9 * MINUTE))
    expect(await isReady()).toBe(false)
    await leftAlone(w.t.admin, page.requirements, new Date(o.now - 11 * MINUTE))
    expect(one(await alertsOf(page.requirements), 'ready')).toMatchObject({ phase: 'requirements', count: 1, mayAct: true })
    // the design has its turn only after the requirements
    await leftAlone(w.t.admin, page.design, new Date(o.now - 60 * MINUTE))
    expect(await isReady(page.design)).toBe(false)
    // whatever is heavier speaks against it, and a suggestion that waits too
    const flags = await cause(w.t.admin, o, page, 'flags')
    expect(kindsOf(await alertsOf(page.requirements))).toEqual(['flags'])
    await flags()
    const suggestion = await aSuggestion(w.t.admin, o, page.requirements)
    expect(await isReady()).toBe(false)
    await w.t.admin`update spec_suggestions set status = 'rejected', decided_at = now(), decided_by = ${P.editor.userId} where id = ${suggestion}`
    expect(await isReady()).toBe(true)
    // it waits for its approval already; then it has it, and the design is next
    const asked = await w.call(P.mia, 'POST', `/api/v1/orgs/${A}/specs/${page.specId}/phases/requirements/review-requests`, { userIds: [P.owner.userId] })
    expect([asked.status, asked.body?.error?.code]).toEqual([201, undefined])
    expect(await isReady()).toBe(false)
    const approve = (revision: number) => w.call(P.owner, 'POST', `/api/v1/orgs/${A}/specs/${page.specId}/phases/requirements/approve`, { revision })
    const wrong = await approve(99)
    expect((await approve(wrong.body.error.details.revision)).status).toBe(200)
    expect([await isReady(), await isReady(page.design)]).toEqual([false, true])
    // a text that is only the template is nothing to approve
    const empty = await inA(async (tx) => (await createSpec(tx, sctx, by(P.mia), p, { name: 'Only begun', type: 'feature', flow: 'requirements-first' })).documents.find((d) => d.kind === 'requirements')!.id, P.mia)
    await leftAlone(w.t.admin, empty, new Date(o.now - 60 * MINUTE))
    expect(await alertsOf(empty)).toEqual(NOTHING)
  })

  test('on the home a page is ready only when nothing speaks against it, also what waits there as a line of its own', async () => {
    const p = await newProject()
    const page = await newPage(p)
    const quiet = await newPage(p, 'Gift cards')
    const o = forMia(page)
    await cause(w.t.admin, o, page, 'ready')
    await cause(w.t.admin, o, quiet, 'ready')
    // what is known of a text that was written past the editor, as these were
    await catchUpDocumentFacts(w.t.db, A, { projectId: p }, 100)
    const onHome = async () => {
      const res = await w.call(P.mia, 'GET', `/api/v1/orgs/${A}/spec-projects/${p}/waits`)
      const { items, missing } = ProjectWaitList.parse(res.body)
      return [items.flatMap((x) => (x.kind === 'page_alert' ? [`${x.document.specSlug} ${x.alert}`] : [])).sort(), missing]
    }
    const both = [`${page.slug} ready`, `${quiet.slug} ready`].sort()
    expect(await onHome()).toEqual([both, []])
    for (const kind of ['difference', 'contradiction', 'flags'] as const) {
      const settle = await cause(w.t.admin, o, page, kind)
      expect([kind, await onHome()]).toEqual([kind, [[`${quiet.slug} ready`], []]])
      await settle()
    }
    expect(await onHome()).toEqual([both, []])
    // while nobody knows whether a page has a difference, none is called ready
    await w.t.admin`revoke select on drift_differences from nexgile_app`
    try {
      // nor whether a source that changed waits still, or somebody answered a difference about it, or decided that the code is wrong (QAL-2)
      expect(await onHome()).toEqual([[], ['difference', 'wrong_code', 'page_alert']])
    } finally {
      await w.t.admin`grant select on drift_differences to nexgile_app`
    }
  })

  test('the design of a feature that a finished spec changed since says which one, on its own page', async () => {
    const p = await newProject()
    const page = await newPage(p, 'Checkout by card')
    const [feature, design] = await inA(async (tx) => {
      const f = await createProjectDoc(tx, sctx, by(P.mia), p, { kind: 'feature', name: 'checkout', title: 'Checkout' } as never)
      const d = await createProjectDoc(tx, sctx, by(P.mia), p, { kind: 'system_design', name: 'checkout-inside', title: 'Checkout: how it works inside', scope: 'feature', featureId: f.id } as never)
      return [f.id, d.id]
    }, P.mia)
    await w.t.admin`insert into spec_feature_links (org_id, project_id, spec_id, document_id) values (${A}, ${p}, ${page.specId}, ${feature!})`
    await agreed(w.t.admin, page.specId, ['requirements', 'design'], new Date(w.clock.now))
    await w.t.admin`update specs set finished_at = ${new Date(w.clock.now)}, finish_count = 1 where id = ${page.specId}`
    // nobody wrote it yet: that is a first text to write, and no alert
    expect(await alertsOf(design!)).toEqual(NOTHING)
    await inA((tx) => materializeInTx(tx, { audit: w.deps.auditSink } as never, { documentId: design!, markdown: '# Checkout: how it works inside\n\n## Overview\n\nOne page takes the card.\n', actorUserId: P.mia.userId, maxBytes: 1_000_000 }), P.mia)
    expect(one(await alertsOf(design!), 'design_behind')).toMatchObject({ because: 'finished_specs', count: 1, spec: { title: 'Checkout by card', slug: expect.any(String) }, source: null })
  })

  test('60 parts of a system, read at once: each says the specs that were finished for it, and no other one', async () => {
    const p = await newProject()
    const [card, voucher] = [await newPage(p, 'Checkout by card'), await newPage(p, 'Voucher')]
    const [first, second] = [new Date(w.clock.now + DAY), new Date(w.clock.now + 2 * DAY)]
    for (const [page, at] of [[card, first], [voucher, second]] as const) {
      await agreed(w.t.admin, page.specId, ['requirements', 'design'], at)
      await w.t.admin`update specs set finished_at = ${at}, finish_count = 1 where id = ${page.specId}`
    }
    const parts = await inA(async (tx) => {
      const ids: string[] = []
      for (let i = 0; i < 60; i++) {
        const { id } = await createProjectDoc(tx, sctx, by(P.mia), p, { kind: 'system_design', name: `part-${i}`, title: `Part ${i}`, scope: 'service' } as never)
        await materializeInTx(tx, { audit: w.deps.auditSink } as never, { documentId: id, markdown: `# Part ${i}\n\n## Overview\n\nDoes its part.\n`, actorUserId: P.mia.userId, maxBytes: 1_000_000 } as never)
        ids.push(id)
      }
      return ids
    }, P.mia)
    // the first ten are of nothing, the next ten of both, the others of one
    const of = (i: number) => (i < 10 ? [] : i < 20 ? [voucher, card] : [i % 2 === 0 ? card : voucher])
    for (const page of [card, voucher]) await inA((tx) => writeQueued(tx, { projectId: p, specId: page.specId, finish: 1, designIds: parts.filter((_, i) => of(i).includes(page)), at: second }))
    // no agent wrote them in
    await w.t.admin`update spec_design_updates set state = 'not_updated', reason = 'agent_unavailable' where project_id = ${p}`
    const statements: string[] = []
    const { items, missing } = await inA((tx) => {
      const counting = new Proxy(tx, { get: (t, key) => (key === 'named' ? (name: string) => (statements.push(name), t.named(name)) : Reflect.get(t, key)) })
      return findAlerts({ logger: w.deps.logger }, counting, p, parts, alertsReader(w.deps, A, { userId: P.mia.userId, seesPart: false }), new Set(['design_behind']))
    }, P.mia)
    expect(missing).toEqual([])
    const said = new Map(items.map((a) => [a.documentId, a]))
    expect(parts.map((id) => said.get(id)?.causes ?? [])).toEqual(parts.map((_, i) => of(i).map((page) => `${page.specId}:1`)))
    expect(said.get(parts[10]!)).toMatchObject({ since: first, spec: { title: 'Voucher' } })
    expect(statements.filter((name) => name === 'specs.feature_designs.finished_specs')).toHaveLength(1)
  })
})

// ── "Not now" ───────────────────────────────────────────────────────────────

describe('"Not now"', () => {
  test('later and not my part hide it for the person and for 14 days; not a problem of an editor for everybody, with the name and the reason in the history', async () => {
    const page = await newPage(await newProject())
    const o = forMia(page)
    for (const kind of ['difference', 'flags', 'source_changed'] as const) await cause(w.t.admin, o, page, kind)
    const at = new Date(w.clock.now).toISOString()
    const until = new Date(w.clock.now + 14 * DAY).toISOString()
    expect(kindsOf(await answer(page.requirements, 'difference', 'later'))).toEqual(['flags', 'source_changed'])
    const mine = await answer(page.requirements, 'flags', 'not_my_part')
    expect(kindsOf(mine)).toEqual(['source_changed'])
    expect(mine.hidden).toEqual([
      { id: expect.any(String), kind: 'flags', reason: 'not_my_part', forAll: false, by: { name: 'Mia Member', isMe: true }, at, until, count: 1, shownAgain: null, mayShowAgain: true },
      { id: expect.any(String), kind: 'difference', reason: 'later', forAll: false, by: { name: 'Mia Member', isMe: true }, at, until, count: 1, shownAgain: null, mayShowAgain: true },
    ])
    // nobody else has it hidden, or learns of it
    expect(await alertsOf(page.requirements, P.editor)).toMatchObject({ total: 3, hidden: [] })

    const all = await answer(page.requirements, 'source_changed', 'not_a_problem', P.editor)
    const entry = { id: expect.any(String), kind: 'source_changed', reason: 'not_a_problem', forAll: true, at, until: null, count: 1, shownAgain: null } as const
    expect(all.hidden).toEqual([{ ...entry, by: { name: 'Eddie Editor', isMe: true }, mayShowAgain: true }])
    for (const who of [P.owner, P.commenter, P.viewer]) {
      const list = await alertsOf(page.requirements, who)
      expect([kindsOf(list), list.hidden]).toEqual([['difference', 'flags'], [{ ...entry, by: { name: 'Eddie Editor', isMe: false }, mayShowAgain: who === P.owner }]])
    }
    // it is in the log of the organisation and in the activity of the project, with its kind and number only
    const audited = (await w.t.admin`select action, actor_id as actor, details from audit_events where org_id = ${A} and action = 'specs.alert.hidden' and target_id = ${page.requirements}`) as Array<{ action: string; actor: string; details: Record<string, unknown> }>
    expect(audited.map((e) => ({ ...e }))).toEqual([{ action: 'specs.alert.hidden', actor: P.editor.userId, details: { project_id: page.projectId, document_id: page.requirements, kind: 'source_changed', count: 1 } }])

    // 14 days later the person's own are over, that of everybody is not
    const left = (ms: number) => w.t.admin`update spec_alert_answers set until = ${new Date(w.clock.now + ms)} where document_id = ${page.requirements} and until is not null`
    await left(1_000)
    expect((await alertsOf(page.requirements)).total).toBe(0)
    await left(0)
    const later = await alertsOf(page.requirements)
    expect([kindsOf(later), later.hidden.map((h) => h.kind)]).toEqual([['difference', 'flags'], ['source_changed']])
  })

  test('something new shows it again, for whoever hid it and for everybody; something that went away does not', async () => {
    const page = await newPage(await newProject())
    const o = forMia(page)
    const first = await cause(w.t.admin, o, page, 'difference')
    await cause(w.t.admin, o, page, 'difference')
    await answer(page.requirements, 'difference', 'later')
    await answer(page.requirements, 'difference', 'not_a_problem', P.editor)
    await first()
    for (const who of [P.mia, P.editor, P.viewer]) expect((await alertsOf(page.requirements, who)).total).toBe(0)
    w.clock.now += MINUTE
    const at = new Date(w.clock.now - 5_000)
    await aDifference(w.t.admin, forMia(page), { requirement: page.requirements }, { at })
    for (const who of [P.mia, P.editor, P.viewer]) expect(one(await alertsOf(page.requirements, who), 'difference').count).toBe(2)
    // what an editor said stays in the history: since when it does not count any more
    expect((await alertsOf(page.requirements, P.viewer)).hidden).toMatchObject([{ kind: 'difference', forAll: true, by: { name: 'Eddie Editor' }, count: 2, shownAgain: { by: null }, mayShowAgain: false }])
    // and it can be said again, of all that is there now
    await answer(page.requirements, 'difference', 'not_a_problem', P.owner)
    const again = await alertsOf(page.requirements, P.viewer)
    expect([again.total, again.hidden.map((h) => [h.by.name, h.count, h.shownAgain])]).toEqual([0, [['Olivia Owner', 2, null]]])
  })

  test('a source that changed once more, and requirements that were written once more, are something new', async () => {
    const page = await newPage(await newProject())
    const o = forMia(page)
    const source = await aChangedSource(w.t.admin, o, page.requirements)
    await cause(w.t.admin, o, page, 'design_behind')
    for (const [documentId, kind] of [[page.requirements, 'source_changed'], [page.design, 'design_behind']] as const) expect((await answer(documentId, kind, 'not_a_problem', P.editor)).total).toBe(0)
    await w.t.admin`update requirement_source_code set changed_at = ${new Date(w.clock.now)} where source_id = ${source}`
    await w.t.admin`update spec_documents set revision = revision + 1 where id = ${page.requirements}`
    expect([kindsOf(await alertsOf(page.requirements)), kindsOf(await alertsOf(page.design))]).toEqual([['source_changed'], ['design_behind']])
  })

  test('Show again: a person for themselves, an editor for everybody, whose name the history keeps', async () => {
    const page = await newPage(await newProject())
    await cause(w.t.admin, forMia(page), page, 'flags')
    await answer(page.requirements, 'flags', 'later', P.viewer)
    expect((await answer(page.requirements, 'flags', 'show', P.viewer)).total).toBe(1)
    await answer(page.requirements, 'flags', 'not_a_problem', P.editor)
    // a Viewer cannot take back what counts for everybody
    expect((await answer(page.requirements, 'flags', 'show', P.viewer)).total).toBe(0)
    w.clock.now += MINUTE
    const back = await answer(page.requirements, 'flags', 'show', P.owner)
    expect([back.total, back.hidden]).toEqual([1, [expect.objectContaining({ forAll: true, by: { name: 'Eddie Editor', isMe: false }, shownAgain: { by: 'Olivia Owner', at: new Date(w.clock.now).toISOString() }, mayShowAgain: false })]])
    expect((await alertsOf(page.requirements)).total).toBe(1)
    const audited = (await w.t.admin`select action from audit_events where org_id = ${A} and action like 'specs.alert.%' and target_id = ${page.requirements} order by occurred_at`) as Array<{ action: string }>
    expect(audited.map((e) => e.action)).toEqual(['specs.alert.hidden', 'specs.alert.shown'])
  })

  test('"not a problem" of a Commenter or a Viewer is theirs alone', async () => {
    const page = await newPage(await newProject())
    await cause(w.t.admin, forMia(page), page, 'flags')
    for (const who of [P.commenter, P.viewer]) {
      const list = await answer(page.requirements, 'flags', 'not_a_problem', who)
      expect([list.total, list.hidden]).toEqual([0, [expect.objectContaining({ reason: 'not_a_problem', forAll: false, until: expect.any(String) })]])
    }
    expect((await alertsOf(page.requirements)).total).toBe(1)
  })

  test('the same twice, two tabs and two people at one moment: one answer each and no error; another reason takes the place of the first', async () => {
    const page = await newPage(await newProject())
    await cause(w.t.admin, forMia(page), page, 'flags')
    const all = await Promise.all([P.mia, P.mia, P.mia, P.editor, P.owner, P.viewer, P.viewer].map((who) => w.call(who, 'PUT', path(page.requirements, '/flags'), { answer: who === P.editor || who === P.owner ? 'not_a_problem' : 'later' })))
    expect(all.map((r) => r.status)).toEqual(all.map(() => 200))
    const rows = async () => ((await w.t.admin`select user_id, answer from spec_alert_answers where document_id = ${page.requirements} and ended_at is null order by user_id nulls first, answer`) as Array<{ user_id: string | null; answer: string }>).map((r) => [r.user_id, r.answer])
    const live = await rows()
    expect([live.filter((r) => r[0] === null).length, live.filter((r) => r[0] === P.mia.userId).length]).toEqual([1, live.some((r) => r[0] === P.mia.userId) ? 1 : 0])
    await answer(page.requirements, 'flags', 'show', P.owner)
    await answer(page.requirements, 'flags', 'later')
    await answer(page.requirements, 'flags', 'not_my_part')
    expect((await rows()).filter((r) => r[0] === P.mia.userId)).toEqual([[P.mia.userId, 'not_my_part']])
  })

  test('of an alert that is gone by now nothing is kept, and the answer has what is there', async () => {
    const page = await newPage(await newProject())
    expect(await answer(page.requirements, 'flags', 'later')).toEqual(NOTHING)
    expect(await answer(page.requirements, 'flags', 'show')).toEqual(NOTHING)
    expect(((await w.t.admin`select count(*)::int as n from spec_alert_answers where document_id = ${page.requirements}`) as Array<{ n: number }>)[0]!.n).toBe(0)
  })
})

// ── whoever may do nothing about it ─────────────────────────────────────────

describe('telling the person who looks after the page', () => {
  const told = (page: AlertPage) => w.t.admin`select n.user_id as "to", n.payload from notifications n where n.org_id = ${A} and n.type = 'specs.alert.told' and n.payload ->> 'documentId' = ${page.requirements} order by n.created_at, n.id` as unknown as Promise<Array<{ to: string; payload: Record<string, unknown> }>>

  test('once: they get a message with the kind and the number, and the card says so; for something new again', async () => {
    const page = await newPage(await newProject())
    await cause(w.t.admin, forMia(page), page, 'difference')
    expect(one(await alertsOf(page.requirements, P.viewer), 'difference')).toMatchObject({ mayAct: false, told: null })
    const tell = async (who: Person) => PageAlertTold.parse((await w.call(who, 'POST', path(page.requirements, '/difference/tell'))).body)
    const [first, second] = await Promise.all([tell(P.viewer), tell(P.viewer)])
    expect([first.already, second.already].toSorted()).toEqual([false, true])
    expect([first.name, second.name]).toEqual(['Mia Member', 'Mia Member'])
    expect(one(first.alerts, 'difference').told).toEqual({ name: 'Mia Member', at: new Date(w.clock.now).toISOString() })
    const sent = await told(page)
    expect(sent.map((s) => ({ ...s }))).toEqual([{ to: P.mia.userId, payload: expect.objectContaining({ documentId: page.requirements, documentKind: 'requirements', specSlug: page.slug, kind: 'difference', count: 1, actorName: 'Vic View' }) }])
    expect(JSON.stringify(sent)).not.toContain('How long is a basket')
    // a Commenter tells for themselves; and once a second difference is there, the Viewer can again
    expect((await tell(P.commenter)).already).toBe(false)
    w.clock.now += MINUTE
    await aDifference(w.t.admin, forMia(page), { requirement: page.requirements })
    expect(one(await alertsOf(page.requirements, P.viewer), 'difference').told).toBeNull()
    expect((await tell(P.viewer)).already).toBe(false)
    expect((await told(page)).map((s) => s.payload.count)).toEqual([1, 1, 2])
    // it hides nothing
    expect((await alertsOf(page.requirements, P.viewer)).total).toBe(1)
  })

  test('when whom they told has another name from today, the card says that one; when their account is deleted, it says so without the name', async () => {
    const [kept, many] = [await newPage(await newProject()), await newPage(await newProject())]
    const kim = await w.signIn(uniqueEmail('kim'))
    await w.t.admin`update users set display_name = 'Kim Example' where id = ${kim.userId}`
    await w.t.admin`insert into memberships (org_id, user_id, role) values (${A}, ${kim.userId}, 'editor')`
    for (const page of [kept, many]) {
      await cause(w.t.admin, forMia(page), page, 'difference')
      expect((await w.call(P.viewer, 'POST', path(page.requirements, '/difference/tell'))).status).toBe(200)
    }
    await w.t.admin`update spec_alert_answers set told_name = 'Kim Example' where document_id = ${kept.requirements} and answer = 'told'`
    await w.t.admin`update spec_alert_answers set told_name = 'Mia Member, Kim Example' where document_id = ${many.requirements} and answer = 'told'`
    const names = async () => Promise.all([kept, many].map(async (page) => one(await alertsOf(page.requirements, P.viewer), 'difference').told?.name))
    // somebody else is called the same: the card does not say whom of the two it means
    const twin = await w.signIn(uniqueEmail('twin'))
    await w.t.admin`update users set display_name = 'Kim Example' where id = ${twin.userId}`
    await w.t.admin`insert into memberships (org_id, user_id, role) values (${A}, ${twin.userId}, 'viewer')`
    expect(await forgetNameInAlerts(w.t.db, kim.userId)).toBe(0)
    expect(await names()).toEqual(['Kim Example', 'Mia Member, Kim Example'])
    const renamed = { was: ['Kim Example'], now: 'Kim $& Roe' }
    await w.t.admin`update users set display_name = ${renamed.now} where id = ${kim.userId}`
    expect(await forgetNameInAlerts(w.t.db, kim.userId, renamed)).toBe(0)
    await w.t.admin`update users set display_name = 'Tom Twin' where id = ${twin.userId}`
    expect(await forgetNameInAlerts(w.t.db, kim.userId, renamed)).toBe(2)
    expect(await names()).toEqual(['Kim $& Roe', 'Mia Member, Kim $& Roe'])
    expect(await forgetNameInAlerts(w.t.db, kim.userId, renamed)).toBe(0)
    expect(await forgetNameInAlerts(w.t.db, kim.userId)).toBe(2)
    expect(await names()).toEqual([null, 'Mia Member'])
    expect(await forgetNameInAlerts(w.t.db, kim.userId)).toBe(0)
  })

  test('without somebody who looks after it the Owners and Admins of the project; nobody is told of what is gone', async () => {
    const p = await newProject()
    const page = await newPage(p)
    await w.t.admin`update specs set created_by = null where id = ${page.specId}`
    await w.t.admin`update spec_document_versions set created_by = null where document_id = ${page.requirements}`
    expect(await failsWith(w.call(P.viewer, 'POST', path(page.requirements, '/flags/tell')))).toEqual([409, 'conflict', 'alert_gone'])
    await cause(w.t.admin, forMia(page), page, 'flags')
    expect((await w.call(P.viewer, 'POST', path(page.requirements, '/flags/tell'))).status).toBe(200)
    const to = (await told(page)).map((s) => s.to)
    expect(to).toContain(P.owner.userId)
    for (const who of [P.mia, P.editor, P.commenter, P.viewer]) expect(to).not.toContain(who.userId)
  })

  test('what each role may do about each kind', async () => {
    const p = await newProject()
    const page = await newPage(p)
    for (const kind of ['difference', 'contradiction', 'flags', 'untested', 'source_changed'] as const) await cause(w.t.admin, forMia(page), page, kind)
    const other = await newPage(p, 'Other')
    for (const kind of ['design_behind', 'ready'] as const) await cause(w.t.admin, forMia(other), other, kind)
    const summary = await newPage(p, 'On one page')
    for (const kind of ['summary_behind', 'work_behind'] as const) await cause(w.t.admin, forMia(summary), summary, kind)
    const may = async (who: Person) => {
      const lists = await Promise.all([page.requirements, other.requirements, other.design, summary.requirements].map((d) => alertsOf(d, who)))
      return Object.fromEntries(lists.flatMap((l) => l.items.map((a) => [a.kind, a.mayAct])))
    }
    const everything = Object.fromEntries(SPEC_PAGE_KINDS.map((kind) => [kind, true]))
    for (const who of [P.owner, P.mia]) expect(await may(who)).toEqual(everything)
    expect(await may(P.commenter)).toEqual({ ...everything, difference: false, contradiction: false, untested: false, work_behind: false, ready: false })
    expect(await may(P.viewer)).toEqual(Object.fromEntries(SPEC_PAGE_KINDS.map((kind) => [kind, false])))
  })
})

// ── rights ──────────────────────────────────────────────────────────────────

describe('who gets what', () => {
  test('another organisation, a stranger to a private project, an unknown page, a deleted one and signed out: not found, on every route, and nothing is kept', async () => {
    const page = await newPage(await newProject())
    await cause(w.t.admin, forMia(page), page, 'flags')
    const calls = (documentId: string, orgId = A): Array<[string, string, unknown?]> => [['GET', path(documentId, '', orgId)], ['PUT', path(documentId, '/flags', orgId), { answer: 'later' }], ['POST', path(documentId, '/flags/tell', orgId)]]
    for (const [who, documentId, orgId] of [[P.outsider, page.requirements, A], [P.outsider, page.requirements, c.orgB.id], [P.stranger, page.requirements, A], [P.mia, Bun.randomUUIDv7(), A]] as const) {
      for (const [method, url, body] of calls(documentId, orgId)) {
        const res = await w.call(who, method, url, body)
        expect([method, res.status, res.body.error.code]).toEqual([method, 404, 'not_found'])
        expect(res.text).not.toContain('basket')
      }
    }
    for (const [method, url, body] of calls(page.requirements)) expect((await w.call(null, method, url, body)).status).toBe(401)
    expect((await w.call(P.owner, 'DELETE', `/api/v1/orgs/${A}/specs/${page.specId}`)).status).toBe(204)
    for (const [method, url, body] of calls(page.requirements)) expect((await w.call(P.mia, method, url, body)).status).toBe(404)
    expect(((await w.t.admin`select count(*)::int as n from spec_alert_answers where document_id = ${page.requirements}`) as Array<{ n: number }>)[0]!.n).toBe(0)
  })

  test('a guest gets none, and can hide and tell nothing', async () => {
    const p = await newProject()
    const page = await newPage(p)
    await cause(w.t.admin, forMia(page), page, 'flags')
    await guestRows(w.t.admin, { orgId: A, projectId: p, by: P.owner.userId, userId: P.guest.userId, email: P.guest.email, role: 'editor', now: w.clock.now })
    const res = await w.call(P.guest, 'GET', path(page.requirements))
    if (res.status === 200) expect(res.body).toEqual(NOTHING)
    else expect(res.status).toBe(404)
    expect((await w.call(P.guest, 'PUT', path(page.requirements, '/flags'), { answer: 'not_a_problem' })).status).toBe(404)
    expect((await w.call(P.guest, 'POST', path(page.requirements, '/flags/tell'))).status).toBe(404)
    expect((await alertsOf(page.requirements)).total).toBe(1)
  })

  test('somebody with a part of the project: what is on their pages, without a word that another page may hold, or a name', async () => {
    const p = await newProject()
    const feature = (title: string) => inA(async (tx) => (await createProjectDoc(tx, sctx, by(P.mia), p, { kind: 'feature', name: title.toLowerCase().replaceAll(' ', '-'), title } as never)).id, P.mia)
    const [theirs, hidden] = [await feature('Theirs'), await feature('Secret plan')]
    expect((await w.call(P.owner, 'PUT', `/api/v1/orgs/${A}/spec-projects/${p}/area-members/${P.part.userId}`, { role: 'viewer', documentIds: [theirs] })).status).toBe(200)
    const o = forMia({ projectId: p })
    await aDifference(w.t.admin, o, { requirement: theirs }, { question: 'Is it as in the Secret plan?' })
    await aDifference(w.t.admin, o, { requirement: hidden })
    await aComment(w.t.admin, o, hidden, { kind: 'unclear', source: 'agent' })
    const res = await w.call(P.part, 'GET', path(theirs))
    expect([res.status, res.body?.error?.code]).toEqual([200, undefined])
    const list = PageAlerts.parse(res.body)
    expect(list.items).toMatchObject([{ kind: 'difference', question: null, count: 1 }])
    expect(res.text).not.toContain('Secret')
    expect((await w.call(P.part, 'GET', path(hidden))).status).toBe(404)
    const told = await w.call(P.part, 'POST', path(theirs, '/difference/tell'))
    expect([told.status, told.body.name]).toEqual([200, null])
    expect(told.text).not.toContain('Mia')
    // what an editor hid for everybody on a page of the rest is not in what they can read
    await answer(hidden, 'flags', 'not_a_problem', P.editor)
    const rows = await w.t.db.withOrg(A, (tx) => tx.named('test.alerts.rows')<{ n: number }>`select count(*)::int as n from spec_alert_answers where document_id = ${hidden}`, { userId: P.part.userId })
    expect(rows[0]!.n).toBe(0)
  })

  test('nobody reads the answers that others gave for themselves, not even with the rights of the organisation', async () => {
    const page = await newPage(await newProject())
    await cause(w.t.admin, forMia(page), page, 'flags')
    await answer(page.requirements, 'flags', 'later')
    const seen = (who: Person) => w.t.db.withOrg(A, (tx) => tx.named('test.alerts.rows')<{ n: number }>`select count(*)::int as n from spec_alert_answers where document_id = ${page.requirements}`, { userId: who.userId })
    expect([(await seen(P.mia))[0]!.n, (await seen(P.owner))[0]!.n]).toEqual([1, 0])
  })
})

// ── when something is wrong ─────────────────────────────────────────────────

describe('when something is wrong', () => {
  test('one kind that cannot be read is named, the others are there, and nobody is told that the page is ready', async () => {
    const page = await newPage(await newProject())
    const o = forMia(page)
    await cause(w.t.admin, o, page, 'ready')
    expect(kindsOf(await alertsOf(page.requirements))).toEqual(['ready'])
    for (const [table, kinds] of [['drift_differences', ['difference', 'contradiction', 'source_changed']], ['requirement_source_code', ['source_changed']]] as const) {
      await w.t.admin.unsafe(`revoke select on ${table} from nexgile_app`)
      try {
        const list = await alertsOf(page.requirements)
        expect([table, list.items, list.missing]).toEqual([table, [], [...kinds]])
      } finally {
        await w.t.admin.unsafe(`grant select on ${table} to nexgile_app`)
      }
    }
    await cause(w.t.admin, o, page, 'flags')
    await w.t.admin`revoke select on test_cases from nexgile_app`
    try {
      const list = await alertsOf(page.requirements)
      expect([kindsOf(list), list.missing]).toEqual([['flags'], ['untested']])
      // "Not now" to a kind that cannot be read keeps nothing, and says so
      expect((await w.call(P.mia, 'PUT', path(page.requirements, '/untested'), { answer: 'later' })).status).toBe(503)
    } finally {
      await w.t.admin`grant select on test_cases to nexgile_app`
    }
    expect((await alertsOf(page.requirements)).missing).toEqual([])
  })

  test('wrong, empty and too large input is refused with a sentence, and nothing is kept', async () => {
    const page = await newPage(await newProject())
    await cause(w.t.admin, forMia(page), page, 'flags')
    const put = (rest: string, body: unknown) => w.call(P.mia, 'PUT', path(page.requirements, rest), body)
    for (const [rest, body] of [['/flags', {}], ['/flags', { answer: 'never' }], ['/flags', { answer: 'later', until: '2099-01-01' }], ['/flags', { answer: null }], ['/flags', []], ['/flags', { answer: 'x'.repeat(100_000) }], ['/other', { answer: 'later' }], [`/${encodeURIComponent("flags' or 1=1")}`, { answer: 'later' }]] as const) {
      const res = await put(rest, body)
      expect([rest, res.status]).toEqual([rest, 400])
      expect(res.body.error.message.length).toBeGreaterThan(5)
    }
    expect((await put('/flags', { answer: 'x'.repeat(3_000_000) })).status).toBeOneOf([400, 413])
    expect((await w.call(P.mia, 'GET', path('not-an-id'))).status).toBe(400)
    expect(await alertsOf(page.requirements)).toMatchObject({ total: 1, hidden: [] })
  })

  test('more causes than an answer keeps: their number decides', async () => {
    const page = await newPage(await newProject())
    const o = forMia(page)
    const many = (n: number) => w.t.admin`insert into spec_comment_threads (id, org_id, project_id, document_id, anchor, kind, created_by, created_at, updated_at)
      select gen_random_uuid(), ${A}, ${o.projectId}, ${page.requirements}, '{"type": "document"}'::jsonb, 'unclear', ${P.owner.userId}, ${new Date(o.now - MINUTE)}, now() from generate_series(1, ${n})`
    await many(1_200)
    expect(one(await alertsOf(page.requirements), 'flags').count).toBe(1_200)
    expect((await answer(page.requirements, 'flags', 'not_a_problem', P.editor)).total).toBe(0)
    await many(1)
    expect(one(await alertsOf(page.requirements), 'flags').count).toBe(1_201)
  })
})

// ── time ────────────────────────────────────────────────────────────────────

describe('time', () => {
  test('on a page with everything open, in a project of 200 specs: under 50 ms at the 95th percentile', async () => {
    const p = await newProject()
    const pages: AlertPage[] = []
    for (let i = 0; i < 200; i++) pages.push(await newPage(p, `Spec ${i}`))
    for (const page of pages.slice(0, 40)) for (const kind of ['difference', 'contradiction', 'flags', 'untested', 'source_changed'] as const) await cause(w.t.admin, forMia(page), page, kind)
    await w.t.admin`analyze spec_documents, specs, drift_differences, drift_difference_places, spec_comment_threads, requirement_sources, test_cases, test_case_criteria`
    const took: number[] = []
    for (let i = 0; i < 125; i++) {
      const start = performance.now()
      const list = await alertsOf(pages[i % 20]!.requirements)
      if (i >= 25) took.push(performance.now() - start)
      expect(list.total).toBe(5)
    }
    took.sort((a, b) => a - b)
    const p95 = took[Math.floor(took.length * 0.95)]!
    console.log(`[pge-6] the alerts of a page: median ${took[50]!.toFixed(1)} ms, p95 ${p95.toFixed(1)} ms`)
    expect(p95).toBeLessThan(50)
  }, 300_000)
})
