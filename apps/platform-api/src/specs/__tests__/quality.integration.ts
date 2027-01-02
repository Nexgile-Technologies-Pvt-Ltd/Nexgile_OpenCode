/**
 * SCP-5 through HTTP on PostgreSQL: what an organisation changes in the catalogue of quality targets. Who reads and who
 * changes it, another organisation, words that cannot be used (a vague word, a usual value without its source), two
 * people who edit one entry, the limit, the switch, the audit rows (never a word), and what the checks route says about
 * the targets of a document: one that nothing proves is listed, one with a test case or a named measurement is not. Run
 * by `bun run test:platform`.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { SPEC_QUALITY_LIMITS, SpecQualityEntry, SpecQualityEntryList, type SpecChecksResult, type SpecQualityEntryContent } from '@nexgile/platform-client'
import { QUALITY_CATALOGUE } from '@nexgile/spec-model/quality-catalogue'
import { changeFlag } from '../../flags/store.ts'
import { orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../test/helpers/two-orgs.ts'
import { organisationEntries } from '../quality.ts'

setDefaultTimeout(30_000)

let w: OrgsWorld
let c: TwoOrgContext
let A = ''
const P = {} as Record<'owner' | 'admin' | 'editor' | 'viewer' | 'outsider', Person>
const org = (orgId = A) => `/api/v1/orgs/${orgId}`
const entries = (orgId = A) => `${org(orgId)}/quality-entries`

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'quality')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.admin = c.members.A.admin
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.outsider = c.members.B.owner
}, 120_000)

afterAll(async () => {
  await w?.close()
})

const clear = () => w.t.admin`delete from quality_entries where org_id = ${A}`
const OWN = {
  topic: 'cost',
  name: { en: 'Paper', de: 'Papier' },
  systems: ['internal_tool'],
  question: 'How many pages may one order need?',
  sentence: { en: 'WHEN a person prints an order THE {system} SHALL use at most {pages} pages', de: 'WENN eine Person einen Auftrag druckt, MUSS {system} höchstens {pages} Seiten brauchen' },
  blanks: [{ id: 'pages', label: 'Pages', kind: 'number', min: 1, max: 50, example: '2' }],
  usual: [{ text: 'Two pages.', source: { title: 'Handbook, chapter 3', url: 'https://handbook.acme.test/printing', read: '2026-12-22' } }],
  proof: 'Print the largest order of last month.',
} satisfies SpecQualityEntryContent
const contentOf = (id: string): SpecQualityEntryContent => {
  const { id: _id, ...entry } = QUALITY_CATALOGUE.find((e) => e.id === id)!
  return JSON.parse(JSON.stringify(entry)) as SpecQualityEntryContent
}

describe('the entries of an organisation', () => {
  test('owners and admins add, change, hide and take back; editors and viewers read; another organisation sees nothing', async () => {
    await clear()
    const added = await w.call(P.admin, 'POST', entries(), { entry: OWN })
    expect(added.status).toBe(201)
    const own = SpecQualityEntry.parse(added.body)
    expect(own).toMatchObject({ hidden: false, entry: OWN, revision: 1, updatedBy: P.admin.userId })

    const hidden = await w.call(P.owner, 'PUT', `${entries()}/answer-time`, { revision: 0, hidden: true, entry: null })
    expect(hidden.status).toBe(200)
    expect(hidden.body).toMatchObject({ entryId: 'answer-time', hidden: true, entry: null, revision: 1 })
    // A later release that was taken back wrote a field that this one does not know: the entry still holds
    await w.t.admin`update quality_entries set content = content || '{"ofLater": [1]}'::jsonb where entry_id = ${own.entryId}`

    for (const who of ['owner', 'admin', 'editor', 'viewer'] as const) {
      const list = await w.call(P[who], 'GET', entries())
      expect([who, list.status]).toEqual([who, 200])
      const read = SpecQualityEntryList.parse(list.body)
      expect(read.enabled).toBe(true)
      expect(read.items.map((i) => i.entryId).sort()).toEqual([own.entryId, 'answer-time'].sort())
      expect(read.items.find((i) => i.entryId === own.entryId)?.entry).toEqual(OWN)
    }
    for (const who of ['editor', 'viewer'] as const) {
      expect((await w.call(P[who], 'POST', entries(), { entry: OWN })).status).toBe(403)
      expect((await w.call(P[who], 'PUT', `${entries()}/${own.entryId}`, { revision: 1, hidden: true, entry: OWN })).status).toBe(403)
      expect((await w.call(P[who], 'DELETE', `${entries()}/${own.entryId}`)).status).toBe(403)
    }
    // another organisation: A is not there for it, and its own list has nothing of A's
    expect((await w.call(P.outsider, 'GET', entries())).status).toBe(404)
    expect((await w.call(P.outsider, 'DELETE', `${entries()}/${own.entryId}`)).status).toBe(404)
    expect((await w.call(P.outsider, 'PUT', `${entries(c.orgB.id)}/${own.entryId}`, { revision: 1, hidden: true, entry: OWN })).status).toBe(404)
    expect((await w.call(P.outsider, 'GET', entries(c.orgB.id))).body.items).toEqual([])
    expect((await w.call(null, 'GET', entries())).status).toBe(401)

    const joined = await w.t.db.withOrg(A, (tx) => organisationEntries(tx), { userId: P.viewer.userId })
    expect(joined).toHaveLength(QUALITY_CATALOGUE.length + 1)
    expect(joined.filter((e) => e.hidden).map((e) => e.id)).toEqual(['answer-time'])
    expect(joined.find((e) => e.id === own.entryId)).toMatchObject({ origin: 'own', name: OWN.name })

    // shown again keeps the row, so somebody with the old page is told; taking it back removes it
    expect((await w.call(P.owner, 'PUT', `${entries()}/answer-time`, { revision: 1, hidden: false, entry: null })).body).toMatchObject({ hidden: false, entry: null, revision: 2 })
    expect((await w.call(P.owner, 'DELETE', `${entries()}/answer-time`)).status).toBe(204)
    expect((await w.call(P.owner, 'DELETE', `${entries()}/answer-time`)).status).toBe(404)
    expect((await w.call(P.owner, 'DELETE', `${entries()}/${own.entryId}`)).status).toBe(204)
    expect((await w.call(P.owner, 'GET', entries())).body.items).toEqual([])
  })

  test('a product entry gets other words and gets its own back; an unknown entry is 404; an own entry needs words', async () => {
    await clear()
    const words = { ...contentOf('answer-time'), question: 'How fast has our shop to be?' }
    const saved = await w.call(P.admin, 'PUT', `${entries()}/answer-time`, { revision: 0, hidden: false, entry: words })
    expect(saved.status).toBe(200)
    const joined = async () => (await w.t.db.withOrg(A, (tx) => organisationEntries(tx), { userId: P.viewer.userId })).find((e) => e.id === 'answer-time')!
    expect(await joined()).toMatchObject({ origin: 'changed', question: 'How fast has our shop to be?' })
    // the same again writes nothing
    expect((await w.call(P.admin, 'PUT', `${entries()}/answer-time`, { revision: 0, hidden: false, entry: words })).body.revision).toBe(1)
    expect((await w.call(P.admin, 'PUT', `${entries()}/answer-time`, { revision: 1, hidden: false, entry: null })).body).toMatchObject({ entry: null, revision: 2 })
    expect(await joined()).toMatchObject({ origin: 'product', question: contentOf('answer-time').question })

    for (const id of ['no-such-entry', crypto.randomUUID()]) {
      expect((await w.call(P.admin, 'PUT', `${entries()}/${id}`, { revision: 0, hidden: false, entry: OWN })).status).toBe(404)
      expect((await w.call(P.admin, 'DELETE', `${entries()}/${id}`)).status).toBe(404)
    }
    const own = (await w.call(P.admin, 'POST', entries(), { entry: OWN })).body
    const none = await w.call(P.admin, 'PUT', `${entries()}/${own.entryId}`, { revision: 1, hidden: false, entry: null })
    expect([none.status, none.body.error.code]).toEqual([400, 'validation_failed'])
  })

  test('words that cannot be used are refused with what is wrong and where', async () => {
    await clear()
    const refused = async (entry: unknown) => {
      const res = await w.call(P.admin, 'POST', entries(), { entry })
      expect(res.status).toBe(400)
      return (res.body.error.details as Array<{ path: string; code: string }>).map((d) => [d.path, d.code])
    }
    expect(await refused({ ...OWN, sentence: { en: 'WHEN a person prints an order THE {system} SHALL be fast within {pages} pages' } })).toEqual([['entry.sentence.en', 'vague']])
    expect(await refused({ ...OWN, sentence: { en: 'Orders need {pages} pages' } })).toEqual([['entry.sentence.en', 'not_ears']])
    expect(await refused({ ...OWN, sentence: { en: 'THE {system} SHALL use at most {pages} pages of {paper}' } })).toEqual([['entry.sentence.en', 'blank_unknown']])
    expect(await refused({ ...OWN, sentence: { ...OWN.sentence, fr: 'QUAND une personne imprime, {system} DOIT utiliser {pages} pages' } })).toContainEqual(['entry.name.fr', 'name_missing'])
    expect(await refused({ ...OWN, sentence: {} })).toContainEqual(['entry.sentence', 'no_sentence'])
    // the schema's own refusals: a source without its address, or not on https, markup that hides text, too long
    expect((await refused({ ...OWN, usual: [{ text: 'Two pages.', source: { title: 'I remember it', url: '', read: '2026-12-22' } }] }))[0]![0]).toContain('usual')
    expect((await refused({ ...OWN, usual: [{ ...OWN.usual[0], source: { ...OWN.usual[0]!.source, url: 'javascript:alert(1)' } }] }))[0]![0]).toContain('usual')
    expect((await refused({ ...OWN, question: `Pages\u202e?` }))[0]![0]).toContain('question')
    expect((await refused({ ...OWN, question: 'x'.repeat(SPEC_QUALITY_LIMITS.question + 1) }))[0]![0]).toContain('question')
    expect((await w.call(P.owner, 'GET', entries())).body.items).toEqual([])
    // the longest question, other scripts and emoji are fine
    const longest = `${'質'.repeat(SPEC_QUALITY_LIMITS.question - 2)}🖨`
    expect((await w.call(P.admin, 'POST', entries(), { entry: { ...OWN, question: longest } })).body.entry.question).toBe(longest)
  })

  test('two people edit one entry: the second is told, and nothing is overwritten; a repeated create makes one', async () => {
    await clear()
    const own = SpecQualityEntry.parse((await w.call(P.admin, 'POST', entries(), { entry: OWN })).body)
    expect((await w.call(P.owner, 'PUT', `${entries()}/${own.entryId}`, { revision: 1, hidden: false, entry: { ...OWN, question: 'First?' } })).status).toBe(200)
    const second = await w.call(P.admin, 'PUT', `${entries()}/${own.entryId}`, { revision: 1, hidden: false, entry: { ...OWN, question: 'Second?' } })
    expect([second.status, second.body.error.code, second.body.error.details]).toEqual([409, 'stale_revision', { revision: 2 }])
    // two first changes of one product entry: one of them is told too
    const both = await Promise.all([true, false].map((hidden) => w.call(P.owner, 'PUT', `${entries()}/page-load`, { revision: 0, hidden, entry: { ...contentOf('page-load'), question: `Q ${hidden}` } })))
    expect(both.map((r) => r.status).sort()).toEqual([200, 409])

    const headers = { 'Idempotency-Key': `quality-${crypto.randomUUID()}` }
    const twice = [await w.call(P.admin, 'POST', entries(), { entry: OWN }, headers), await w.call(P.admin, 'POST', entries(), { entry: OWN }, headers)]
    expect(twice[1]!.body.entryId).toBe(twice[0]!.body.entryId)
  })

  test('the 101st entry of its own is refused, also when two are added at once; product entries do not count', async () => {
    await clear()
    await w.t.admin`insert into quality_entries (org_id, entry_id, content) select ${A}, gen_random_uuid()::text, '{}'::jsonb from generate_series(1, ${SPEC_QUALITY_LIMITS.ownPerOrg - 1})`
    expect((await w.call(P.admin, 'PUT', `${entries()}/answer-time`, { revision: 0, hidden: true, entry: null })).status).toBe(200)
    const both = await Promise.all([1, 2].map(() => w.call(P.admin, 'POST', entries(), { entry: OWN })))
    expect(both.map((r) => r.status).sort()).toEqual([201, 422])
    expect(both.find((r) => r.status === 422)!.body.error).toMatchObject({ code: 'limit_reached', details: { limit: 'quality_entries_per_org', max: 100 } })
    await clear()
  })

  test('each change is in the audit log with the changed fields, and none of its words', async () => {
    await clear()
    const entry = { ...OWN, question: 'How many zebracorn pages?' }
    const own = (await w.call(P.admin, 'POST', entries(), { entry })).body
    await w.call(P.admin, 'PUT', `${entries()}/${own.entryId}`, { revision: 1, hidden: true, entry: { ...entry, proof: 'Count the zebracorns.' } })
    await w.call(P.admin, 'DELETE', `${entries()}/${own.entryId}`)
    const rows = (await w.t.admin`select action, target_id as target, details from audit_events where org_id = ${A} and target_id = ${own.entryId} order by occurred_at, id`) as Array<{ action: string; target: string; details: unknown }>
    expect(rows.map((r) => [r.action, r.details])).toEqual([
      ['specs.quality_entry.created', { hidden: false }],
      ['specs.quality_entry.updated', { of: 'organisation', hidden: true, fields: ['hidden', 'proof'] }],
      ['specs.quality_entry.reset', { of: 'organisation' }],
    ])
    expect(JSON.stringify(rows)).not.toContain('zebracorn')
    expect(w.lines.join('\n')).not.toContain('zebracorn')
  })
})

const TARGETS = `# Requirements Document: Shop

## Requirements

### Requirement 1: Search

**User Story:** As a customer, I want to search, so that I find a product

#### Acceptance Criteria

1. WHEN a customer searches THE shop SHALL list the products

### Requirement 2: Quality targets

**User Story:** As a person responsible for the system, I want its quality written in numbers, so that a test shows whether it is reached

**Kind of system:** Web shop

#### Acceptance Criteria

1. WHEN 500 people search at the same time THEN THE shop SHALL answer 95 of 100 searches within 800 ms

   _Quality target: Answer time_

2. THE shop SHALL be available for 99.9 % of each month

   _Quality target: Availability. Measured by: the uptime monitor_
`

describe('targets without a proof', () => {
  let keys = 0
  async function aSpec(): Promise<{ projectId: string; specId: string }> {
    const project = await w.call(P.owner, 'POST', `${org()}/spec-projects`, { name: 'Quality', key: `QTA${++keys}`, visibility: 'organisation' })
    expect(project.status).toBe(201)
    const spec = await w.call(P.owner, 'POST', `${org()}/spec-projects/${project.body.id}/specs`, { name: `Shop ${keys}`, type: 'feature' })
    expect(spec.status).toBe(201)
    const documentId = (spec.body.documents as Array<{ id: string; kind: string }>).find((d) => d.kind === 'requirements')!.id
    await w.t.admin`update spec_documents set markdown = ${TARGETS}, markdown_sha256 = ${new Bun.CryptoHasher('sha256').update(TARGETS).digest('hex')}, size_bytes = ${Buffer.byteLength(TARGETS)}, revision = revision + 1 where id = ${documentId}`
    return { projectId: project.body.id as string, specId: spec.body.id as string }
  }
  const unproven = async (specId: string) => {
    const res = await w.call(P.viewer, 'GET', `${org()}/specs/${specId}/checks`)
    expect(res.status).toBe(200)
    return (res.body as SpecChecksResult).findings.filter((f) => f.source === 'quality').map((f) => [f.code, f.severity, f.criterionId, f.values?.name])
  }
  const setFlag = async (key: 'specs.quality_targets' | 'specs.tests', on: boolean) => {
    await changeFlag(w.t.db, key, () => ({ enabled: true, ...(on ? {} : { denyOrgs: [A] }) }), { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: 'SCP-5 test' })
    await w.deps.flags.refresh()
  }

  test('a target is listed until an active test case checks it, and again once the case is gone; one with a measurement never is', async () => {
    const { projectId, specId } = await aSpec()
    const SPEED = [['SPEC_QUALITY_NO_PROOF', 'info', '2.1', 'Answer time']]
    expect(await unproven(specId)).toEqual(SPEED)
    const slug = (await w.call(P.owner, 'GET', `${org()}/specs/${specId}`)).body.slug as string
    const cases = `${org()}/spec-projects/${projectId}/test-cases`
    const made = await w.call(P.owner, 'POST', cases, { title: 'Load test of the search', status: 'draft', criteria: [`${slug}:2.1`], steps: [{ action: 'Run it', expected: 'It answers' }] })
    expect(made.status).toBe(201)
    // a draft proves nothing yet
    expect(await unproven(specId)).toEqual(SPEED)
    const active = await w.call(P.owner, 'PATCH', `${org()}/test-cases/${made.body.testCase.id}`, { version: made.body.testCase.version, status: 'active' })
    expect(active.status).toBe(200)
    expect(await unproven(specId)).toEqual([])
    expect((await w.call(P.owner, 'DELETE', `${org()}/test-cases/${made.body.testCase.id}`)).status).toBeLessThan(300)
    expect(await unproven(specId)).toEqual(SPEED)
  })

  test('with the Tests module off only a named measurement counts; with quality targets off nothing is listed', async () => {
    const { specId } = await aSpec()
    try {
      await setFlag('specs.tests', false)
      expect((await unproven(specId)).map((f) => f[2])).toEqual(['2.1'])
      await setFlag('specs.quality_targets', false)
      expect(await unproven(specId)).toEqual([])
    } finally {
      await setFlag('specs.tests', true)
      await setFlag('specs.quality_targets', true)
    }
    expect((await unproven(specId)).map((f) => f[2])).toEqual(['2.1'])
  })

  test('while the switch is off the list says so and nothing can be changed', async () => {
    await clear()
    const own = (await w.call(P.admin, 'POST', entries(), { entry: OWN })).body
    await setFlag('specs.quality_targets', false)
    try {
      expect((await w.call(P.viewer, 'GET', entries())).body).toMatchObject({ enabled: false, items: [{ entryId: own.entryId }] })
      for (const res of [
        await w.call(P.admin, 'POST', entries(), { entry: OWN }),
        await w.call(P.admin, 'PUT', `${entries()}/${own.entryId}`, { revision: 1, hidden: true, entry: OWN }),
        await w.call(P.admin, 'DELETE', `${entries()}/${own.entryId}`),
      ]) {
        expect([res.status, res.body.error.code]).toEqual([403, 'feature_disabled'])
      }
    } finally {
      await setFlag('specs.quality_targets', true)
    }
  })
})
