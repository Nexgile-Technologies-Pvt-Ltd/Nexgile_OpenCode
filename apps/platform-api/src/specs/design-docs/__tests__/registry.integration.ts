/**
 * DOC-3 through HTTP on PostgreSQL: the component registry, `#Name` mentions of it, design categories and the
 * decision log. A ```component or ```model block that parses is in the registry after the revision that wrote it (a
 * malformed one is not, and its text stays as typed); a name defined twice is listed twice, both marked; `#Name` links
 * to the component's page, which lists its definitions and the documents that mention it, in any case. Categories:
 * a project's admins add, change and delete them; a document of a category starts with its starting text. Decisions
 * are listed in date order. DSI-3: a ```integration block, the sheet of an outside system, is in the registry with the
 * questions it leaves open and the components that depend on it; one that holds what looks like a key is not; with
 * `specs.integration_sheets` off the sheets stay stored and none is answered. Rights: a Viewer reads them all; another organisation gets 404.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 *
 * The permission matrix of these routes is in api.integration.ts (its MATRIX), the isolation in test/isolation.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import {
  BacklinkList,
  DESIGN_BLOCK_NAME_PATTERN,
  DesignCategory,
  DesignCategoryList,
  DesignComponentDetail,
  DesignComponentList,
  DesignDocumentList,
  DocumentMentionList,
  INTEGRATION_QUESTIONS,
  MentionTargetList,
  type DesignDocumentSummary,
} from '@nexgile/platform-client'
import { DESIGN_BLOCK_NAME_PATTERN as MODEL_NAME_PATTERN, INTEGRATION_QUESTIONS as MODEL_QUESTIONS } from '@nexgile/spec-model/design-blocks'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../../test/helpers/two-orgs.ts'
import { changeFlag } from '../../../flags/store.ts'
import { createLogger } from '../../../observability/logger.ts'
import { materializeInTx, runMaterializedHandlers } from '../../collab/materialize.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import { startDesignDocs } from '../index.ts'
import { registryBlocksOfMarkdown } from '../registry.ts'

setDefaultTimeout(30_000)

let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let slugA = ''
let sctx: SpecsContext
let stopLinks: () => void
const P = {} as Record<'owner' | 'admin' | 'editor' | 'viewer' | 'outsider', Person>
const org = (orgId = A) => `/api/v1/orgs/${orgId}`
const quiet = createLogger({ env: 'test', version: 'test', level: 'fatal', format: 'json', write: () => {} })
const HOST = 'https://app.example.test'

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'dreg')
  A = c.orgA.id
  slugA = c.orgA.slug
  P.owner = c.members.A.owner
  P.outsider = c.members.B.owner
  for (const who of ['admin', 'editor', 'viewer'] as const) {
    P[who] = await w.signIn(`dreg-${who}-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, P[who], 'editor')
  }
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  stopLinks = startDesignDocs({ db: w.t.db, logger: quiet })
}, 120_000)

afterAll(async () => {
  stopLinks?.()
  await w?.close()
})

beforeEach(() => {
  w.clock.now += 3_601_000
})

let n = 0

interface Made {
  projectId: string
  key: string
  requirementsId: string
}

/** A private project of A (an admin, an editor and a viewer member) with a spec `checkout`. */
async function aProject(): Promise<Made> {
  const owner = { userId: P.owner.userId, source: 'person' as const }
  const key = `DR${++n}`
  return w.t.db.withOrg(
    A,
    async (tx) => {
      const project = await createProject(tx, sctx, owner, { name: 'Registry', key, description: 'DOC-3', visibility: 'private' })
      await putMember(tx, sctx, owner, project.id, P.admin.userId, 'admin')
      await putMember(tx, sctx, owner, project.id, P.editor.userId, 'editor')
      await putMember(tx, sctx, owner, project.id, P.viewer.userId, 'viewer')
      const { documents } = await createSpec(tx, sctx, owner, project.id, { name: 'Checkout', type: 'feature', flow: 'requirements-first' })
      return { projectId: project.id, key, requirementsId: documents.find((d) => d.kind === 'requirements')!.id }
    },
    { userId: P.owner.userId },
  )
}

/** Writes a document's Markdown as the co-editing service does, then runs the materialization handlers (links, registry). */
async function write(documentId: string, markdown: string): Promise<void> {
  const out = await w.t.db.withOrg(A, (tx) => materializeInTx(tx, { audit: w.deps.auditSink }, { documentId, markdown, actorUserId: P.editor.userId, maxBytes: DEFAULT_SPECS_LIMITS.maxDocumentBytes }), {
    userId: P.editor.userId,
  })
  if (out.status !== 'changed') throw new Error(`not written: ${out.status}`)
  await runMaterializedHandlers(out.event, quiet)
}

/** A system design document made through the API (201), its id. */
async function designDoc(m: Made, name: string, body: Record<string, unknown> = {}, who: Person = P.editor): Promise<{ id: string; design: { scope: string; categoryId: string | null } }> {
  const out = await w.call(who, 'POST', `${org()}/spec-projects/${m.projectId}/documents`, { kind: 'system_design', name, title: name, scope: 'service', ...body })
  expect(out.status).toBe(201)
  return out.body as { id: string; design: { scope: string; categoryId: string | null } }
}

const markdownOf = async (documentId: string) => ((await w.t.admin`select markdown from spec_documents where id = ${documentId}`) as Array<{ markdown: string }>)[0]!.markdown

const components = async (m: Made, who: Person = P.viewer) => {
  const out = await w.call(who, 'GET', `${org()}/spec-projects/${m.projectId}/design-components`)
  expect(out.status).toBe(200)
  expect(DesignComponentList.safeParse(out.body).success).toBe(true)
  return (out.body as DesignComponentList).items
}

const component = async (m: Made, name: string, who: Person = P.viewer) => {
  const out = await w.call(who, 'GET', `${org()}/spec-projects/${m.projectId}/design-components/${encodeURIComponent(name)}`)
  expect(out.status).toBe(200)
  expect(DesignComponentDetail.safeParse(out.body).success).toBe(true)
  return out.body as DesignComponentDetail
}

const designList = async (m: Made, who: Person = P.viewer): Promise<DesignDocumentSummary[]> => {
  const out = await w.call(who, 'GET', `${org()}/spec-projects/${m.projectId}/design-documents`)
  expect(out.status).toBe(200)
  expect(DesignDocumentList.safeParse(out.body).success).toBe(true)
  return (out.body as DesignDocumentList).items
}

const BILLING = ['```component', 'name: BillingService', 'responsibility: Charges cards', 'interfaces:', '  - POST /charges', 'depends_on: [Ledger]', 'owner: Payments team', '```'].join('\n')
const INVOICE = ['```model', 'name: Invoice', 'fields:', '  - name: id', '    type: uuid', '  - name: total', '    type: money', '    note: in cents', '```'].join('\n')
const componentHref = (m: Made, name: string) => `${HOST}/o/${slugA}/specs/${m.key}/design/components/${encodeURIComponent(name)}`

describe('the registry', () => {
  test('a component and a model block are in the registry after the revision, with what they say', async () => {
    const m = await aProject()
    const d = await designDoc(m, 'billing')
    await write(d.id, `# Billing\n\n${BILLING}\n\n${INVOICE}\n`)
    const items = await components(m)
    expect(items.map((e) => [e.name, e.kind, e.documentId, e.position, e.duplicate])).toEqual([
      ['BillingService', 'component', d.id, 0, false],
      ['Invoice', 'model', d.id, 1, false],
    ])
    expect(items[0]!.line).toBe(3)
    const detail = await component(m, 'BillingService')
    expect(detail.definitions).toHaveLength(1)
    expect(detail.definitions[0]!.details).toEqual({ kind: 'component', responsibility: 'Charges cards', interfaces: ['POST /charges'], dependsOn: ['Ledger'], owner: 'Payments team' })
    expect((await component(m, 'invoice')).definitions[0]!.details).toEqual({ kind: 'model', fields: [{ name: 'id', type: 'uuid', note: null }, { name: 'total', type: 'money', note: 'in cents' }] })
    // a revision that changes nothing in the blocks writes nothing; one that drops a block drops it
    await write(d.id, `# Billing\n\nMore text.\n\n${BILLING}\n`)
    expect((await components(m)).map((e) => [e.name, e.line])).toEqual([['BillingService', 5]])
  })

  test('a malformed block is not in the registry and its text is stored exactly as typed', async () => {
    const m = await aProject()
    const d = await designDoc(m, 'broken')
    const broken = '```component\nname: [unclosed\nowner: x\n```'
    const unknown = '```model\nname: Thing\ncolour: red\n```'
    const md = `# Broken\n\n${broken}\n\n${unknown}\n\n${BILLING}\n`
    await write(d.id, md)
    expect(await markdownOf(d.id)).toBe(md)
    // only the valid block, at its place among the document's three blocks
    expect((await components(m)).map((e) => [e.name, e.position])).toEqual([['BillingService', 2]])
  })

  test('a name defined twice (in any case) is listed twice, both marked; deleting one document clears the mark', async () => {
    const m = await aProject()
    const one = await designDoc(m, 'one')
    const two = await designDoc(m, 'two')
    await write(one.id, `# One\n\n${BILLING}\n`)
    await write(two.id, '# Two\n\n```component\nname: billingservice\n```\n')
    const items = await components(m)
    expect(items.map((e) => [e.name, e.documentId, e.duplicate])).toEqual([
      ['BillingService', one.id, true],
      ['billingservice', two.id, true],
    ])
    expect((await component(m, 'BILLINGSERVICE')).definitions.map((x) => x.documentId)).toEqual([one.id, two.id])
    expect((await w.call(P.admin, 'DELETE', `${org()}/documents/${two.id}`)).status).toBe(204)
    expect((await components(m)).map((e) => [e.name, e.duplicate])).toEqual([['BillingService', false]])
  })

  test('other scripts and emoji: a name in another script is a name; an emoji is not (an error under the card)', async () => {
    const m = await aProject()
    const d = await designDoc(m, 'scripts')
    await write(d.id, '# Scripts\n\n```component\nname: Größe\n```\n\n```component\nname: 支払い\n```\n\n```component\nname: 💳Pay\n```\n')
    expect((await components(m)).map((e) => e.name)).toEqual(['Größe', '支払い'])
    expect((await component(m, 'GRÖSSE')).definitions).toHaveLength(0)
    expect((await component(m, 'größe')).definitions).toHaveLength(1)
    expect((await w.call(P.viewer, 'GET', `${org()}/spec-projects/${m.projectId}/design-components/${encodeURIComponent('💳Pay')}`)).status).toBe(400)
  })

  test('the name patterns of the client and the model are the same', () => {
    expect(DESIGN_BLOCK_NAME_PATTERN.source).toBe(MODEL_NAME_PATTERN.source)
    expect(registryBlocksOfMarkdown(`${BILLING}\n`).map((b) => b.nameKey)).toEqual(['billingservice'])
  })

  test('rights: a Viewer reads the registry; another organisation gets 404', async () => {
    const m = await aProject()
    expect((await w.call(P.outsider, 'GET', `${org()}/spec-projects/${m.projectId}/design-components`)).status).toBe(404)
    expect((await w.call(P.outsider, 'GET', `${org()}/spec-projects/${m.projectId}/design-components/BillingService`)).status).toBe(404)
    expect((await w.call(null, 'GET', `${org()}/spec-projects/${m.projectId}/design-components`)).status).toBe(401)
    expect(await components(m, P.viewer)).toEqual([])
  })
})

const CARDWAY = [
  '```integration',
  'name: Cardway',
  'purpose: Card payments',
  'owner: Payments team',
  'contact: Partner support',
  'contract: https://docs.cardway.test/v2',
  'sign_in: OAuth client credentials',
  'limits: [100 calls a minute]',
  'personal_data: [name on the card]',
  'when_down: The order waits and is charged later',
  'found:',
  '  - {date: 2026-12-01, note: A refund shows after two minutes}',
  '```',
].join('\n')

describe('the sheets of outside systems (DSI-3)', () => {
  const list = async (m: Made, who: Person = P.viewer) => {
    const out = await w.call(who, 'GET', `${org()}/spec-projects/${m.projectId}/design-components`)
    expect(out.status).toBe(200)
    return DesignComponentList.parse(out.body)
  }

  test('a sheet is in the registry with what it says, what it leaves open, and the components that depend on it', async () => {
    const m = await aProject()
    const d = await designDoc(m, 'payments')
    await write(d.id, `# Payments\n\n${CARDWAY}\n`)
    // two components depend on it, in another case and in another document; one names itself; one is a model's field
    const other = await designDoc(m, 'checkout')
    await write(other.id, '# Checkout\n\n```component\nname: Refunds\ndepends_on: [cardWAY, Cardway, Ledger]\n```\n\n```component\nname: Checkout\ndepends_on: [Cardway, Checkout]\n```\n')
    const { items, integrations } = await list(m)
    expect(integrations).toBe(true)
    expect(items.map((e) => [e.name, e.kind, e.usedBy, e.missing])).toEqual([
      ['Cardway', 'integration', ['Checkout', 'Refunds'], ['test_system', 'test_data', 'when_slow', 'when_wrong', 'costs', 'contract_end']],
      ['Checkout', 'component', [], []],
      ['Refunds', 'component', [], []],
    ])
    const definition = (await component(m, 'CARDWAY')).definitions[0]!
    expect(definition).toMatchObject({ documentId: d.id, line: 3, usedBy: ['Checkout', 'Refunds'] })
    expect(definition.details).toEqual({
      kind: 'integration',
      purpose: 'Card payments',
      owner: 'Payments team',
      contact: 'Partner support',
      contract: 'https://docs.cardway.test/v2',
      signIn: 'OAuth client credentials',
      testSystem: null,
      testData: null,
      limits: ['100 calls a minute'],
      personalData: ['name on the card'],
      whenSlow: null,
      whenWrong: null,
      whenDown: 'The order waits and is charged later',
      costs: null,
      contractEnd: null,
      found: [{ date: '2026-12-01', note: 'A refund shows after two minutes' }],
    })
    // the component links to it too: its page's definition names what it depends on
    expect((await component(m, 'Checkout')).definitions[0]!.details).toMatchObject({ dependsOn: ['Cardway', 'Checkout'] })
    // the document that used it is deleted: nobody uses it any more
    expect((await w.call(P.admin, 'DELETE', `${org()}/documents/${other.id}`)).status).toBe(204)
    expect((await list(m)).items.map((e) => [e.name, e.usedBy])).toEqual([['Cardway', []]])
  })

  test('a sheet with what looks like a key, or an unknown key, is not in the registry; its text is stored as typed', async () => {
    const m = await aProject()
    const d = await designDoc(m, 'keys')
    // made up, and put together here so that no scan of this file takes it for a key
    const key = ['AKIA', 'QWERTYUIOPASDFGH'].join('')
    const md = `# Keys\n\n\`\`\`integration\nname: Postlane\nsign_in: ${key}\n\`\`\`\n\n\`\`\`integration\nname: Maply\ncolour: red\n\`\`\`\n\n\`\`\`integration\nname: Portly\nsign_in: coral, password: ${['Sup3r', 'Guess9x'].join('')}\n\`\`\`\n\n${CARDWAY}\n`
    await write(d.id, md)
    expect(await markdownOf(d.id)).toBe(md)
    expect((await list(m)).items.map((e) => [e.name, e.position])).toEqual([['Cardway', 3]])
    const stored = (await w.t.admin`select details::text as details from spec_design_components where document_id = ${d.id}`) as Array<{ details: string }>
    expect(stored.map((r) => r.details.includes(key))).toEqual([false])
  })

  test('a mention of a sheet: the picker offers it, the chip says its kind', async () => {
    const m = await aProject()
    const d = await designDoc(m, 'payments', { title: 'Payments' })
    await write(d.id, `# Payments\n\n${CARDWAY}\n`)
    await write(m.requirementsId, `# Requirements\n\nCards go through [#Cardway](${componentHref(m, 'Cardway')}).\n`)
    const chips = (await w.call(P.viewer, 'GET', `${org()}/documents/${m.requirementsId}/mentions`)).body as DocumentMentionList
    expect(chips.items.map((x) => [x.ref, x.title, x.status, x.found])).toEqual([['cardway', 'Payments', 'integration', true]])
  })

  test('the kill switch off: the sheets stay stored and are not answered; on again, they are back', async () => {
    const m = await aProject()
    const d = await designDoc(m, 'payments')
    await write(d.id, `# Payments\n\n${BILLING}\n\n${CARDWAY}\n`)
    const setFlag = async (on: boolean) => {
      await changeFlag(w.t.db, 'specs.integration_sheets', () => ({ enabled: true, ...(on ? {} : { denyOrgs: [A] }) }), { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: 'DSI-3 test' })
      await w.deps.flags.refresh()
    }
    await setFlag(false)
    try {
      expect(await list(m)).toMatchObject({ integrations: false, items: [{ name: 'BillingService' }] })
      expect((await list(m)).items).toHaveLength(1)
      expect((await component(m, 'Cardway')).definitions).toEqual([])
      expect(await markdownOf(d.id)).toContain('name: Cardway')
    } finally {
      await setFlag(true)
    }
    expect((await list(m)).items.map((e) => e.name)).toEqual(['BillingService', 'Cardway'])
  })

  test('the questions of the client and the model are the same; another organisation reads no sheet', async () => {
    expect([...INTEGRATION_QUESTIONS]).toEqual([...MODEL_QUESTIONS])
    const m = await aProject()
    const d = await designDoc(m, 'payments')
    await write(d.id, `# Payments\n\n${CARDWAY}\n`)
    expect((await w.call(P.outsider, 'GET', `${org()}/spec-projects/${m.projectId}/design-components/Cardway`)).status).toBe(404)
    expect((await w.call(null, 'GET', `${org()}/spec-projects/${m.projectId}/design-components/Cardway`)).status).toBe(401)
  })
})

describe('#Name mentions', () => {
  test('#BillingService in another document links to the block; the component page lists both documents', async () => {
    const m = await aProject()
    const d = await designDoc(m, 'billing', { title: 'Billing design' })
    await write(d.id, `# Billing\n\n${BILLING}\n`)
    // written in another case: the same component
    const href = componentHref(m, 'billingService')
    await write(m.requirementsId, `# Requirements\n\nCharges go through [#billingService](${href}).\n`)

    const chips = await w.call(P.viewer, 'GET', `${org()}/documents/${m.requirementsId}/mentions`)
    expect(DocumentMentionList.safeParse(chips.body).success).toBe(true)
    expect((chips.body as DocumentMentionList).items.map((x) => [x.target, x.ref, x.title, x.status, x.found])).toEqual([['component', 'billingservice', 'Billing design', 'component', true]])

    const where = await w.call(P.viewer, 'GET', `${org()}/spec-projects/${m.projectId}/mentions?kind=component&ref=BillingService`)
    expect(BacklinkList.safeParse(where.body).success).toBe(true)
    expect((where.body as BacklinkList).items.map((x) => [x.documentId, x.links[0]!.href])).toEqual([[m.requirementsId, href]])
    expect((await component(m, 'BillingService')).definitions.map((x) => x.documentId)).toEqual([d.id])

    // the defining document is deleted: the mention is not found, its page has no definition and still the mention
    expect((await w.call(P.admin, 'DELETE', `${org()}/documents/${d.id}`)).status).toBe(204)
    const after = await w.call(P.viewer, 'GET', `${org()}/documents/${m.requirementsId}/mentions`)
    expect((after.body as DocumentMentionList).items.map((x) => x.found)).toEqual([false])
    expect((await component(m, 'BillingService')).definitions).toEqual([])
  })

  test('# offers the registry by name (each name once); @ alone does not', async () => {
    const m = await aProject()
    const one = await designDoc(m, 'one')
    const two = await designDoc(m, 'two')
    await write(one.id, `# One\n\n${BILLING}\n\n${INVOICE}\n`)
    await write(two.id, '# Two\n\n```component\nname: BILLINGSERVICE\n```\n')
    const hash = await w.call(P.viewer, 'GET', `${org()}/spec-projects/${m.projectId}/mention-targets?q=bill&kind=component`)
    expect(MentionTargetList.safeParse(hash.body).success).toBe(true)
    expect((hash.body as MentionTargetList).items.map((t) => [t.kind, t.ref, t.title, t.status, t.specTitle])).toEqual([['component', 'BillingService', 'BillingService', 'component', 'one']])
    const at = await w.call(P.viewer, 'GET', `${org()}/spec-projects/${m.projectId}/mention-targets?q=bill`)
    expect((at.body as MentionTargetList).items.filter((t) => t.kind === 'component')).toEqual([])
    // `%` and `_` are literal
    const percent = await w.call(P.viewer, 'GET', `${org()}/spec-projects/${m.projectId}/mention-targets?q=%25&kind=component`)
    expect((percent.body as MentionTargetList).items).toEqual([])
  })

  test("another project's component of the same name is not a mention of this project", async () => {
    const m = await aProject()
    const other = await aProject()
    await write(m.requirementsId, `# Requirements\n\n[#BillingService](${componentHref(other, 'BillingService')})\n`)
    expect((await w.t.admin`select count(*)::int as n from spec_document_mentions where document_id = ${m.requirementsId}`)[0]).toEqual({ n: 0 })
  })
})

describe('design categories', () => {
  test('per role: admins and owners manage them, editors and viewers read them, another organisation gets 404', async () => {
    const m = await aProject()
    const path = `${org()}/spec-projects/${m.projectId}/design-categories`
    const body = { name: 'Integrations', startingText: '## Systems\n\nWhat we connect to.' }
    expect((await w.call(P.editor, 'POST', path, body)).status).toBe(403)
    expect((await w.call(P.viewer, 'POST', path, body)).status).toBe(403)
    expect((await w.call(P.outsider, 'POST', path, body)).status).toBe(404)
    expect((await w.call(null, 'POST', path, body)).status).toBe(401)
    const made = await w.call(P.admin, 'POST', path, body)
    expect(made.status).toBe(201)
    expect(DesignCategory.safeParse(made.body).success).toBe(true)
    const cat = made.body as DesignCategory
    expect([cat.name, cat.startingText, cat.documents]).toEqual(['Integrations', '## Systems\n\nWhat we connect to.', 0])

    const list = await w.call(P.viewer, 'GET', path)
    expect(DesignCategoryList.safeParse(list.body).success).toBe(true)
    expect((list.body as DesignCategoryList).items.map((x) => x.id)).toEqual([cat.id])
    expect((await w.call(P.outsider, 'GET', path)).status).toBe(404)

    const one = `${org()}/design-categories/${cat.id}`
    expect((await w.call(P.editor, 'PATCH', one, { name: 'Other' })).status).toBe(403)
    expect((await w.call(P.outsider, 'PATCH', one, { name: 'Other' })).status).toBe(404)
    expect((await w.call(P.outsider, 'PATCH', `${org(c.orgB.id)}/design-categories/${cat.id}`, { name: 'Other' })).status).toBe(404)
    expect((await w.call(P.viewer, 'DELETE', one)).status).toBe(403)
    const renamed = await w.call(P.owner, 'PATCH', one, { name: 'Interfaces 🔌' })
    expect(renamed.status).toBe(200)
    expect((renamed.body as DesignCategory).name).toBe('Interfaces 🔌')
  })

  test('two Admins change one at the same time: each field on its own, and never over what somebody has not seen', async () => {
    const m = await aProject()
    const cat = (await w.call(P.admin, 'POST', `${org()}/spec-projects/${m.projectId}/design-categories`, { name: 'Integrations', startingText: 'What we connect to.' })).body as DesignCategory
    const save = (who: Person, body: object) => w.call(who, 'PATCH', `${org()}/design-categories/${cat.id}`, body)
    w.clock.now += 1_000
    const named = (await save(P.owner, { name: 'Interfaces', expectedUpdatedAt: cat.updatedAt })).body as DesignCategory
    expect(named).toMatchObject({ name: 'Interfaces', startingText: 'What we connect to.' })
    const late = await save(P.admin, { startingText: 'Which systems, and why.', expectedUpdatedAt: cat.updatedAt })
    expect([late.status, (late.body as { error: { code: string } }).error.code]).toEqual([409, 'version_conflict'])
    const both = await save(P.admin, { startingText: 'Which systems, and why.', expectedUpdatedAt: named.updatedAt })
    expect(both.body).toMatchObject({ name: 'Interfaces', startingText: 'Which systems, and why.' })
    // the same words again are no change, whoever wrote them
    expect((await save(P.owner, { name: 'Interfaces', expectedUpdatedAt: cat.updatedAt })).status).toBe(200)
    expect((await save(P.owner, { expectedUpdatedAt: cat.updatedAt })).status).toBe(400)
  })

  test('names: trimmed, unique in any case, 60 characters at most, no control characters; 50 a project', async () => {
    const m = await aProject()
    const path = `${org()}/spec-projects/${m.projectId}/design-categories`
    expect((await w.call(P.owner, 'POST', path, { name: '   ' })).status).toBe(400)
    expect((await w.call(P.owner, 'POST', path, { name: 'x'.repeat(61) })).status).toBe(400)
    expect((await w.call(P.owner, 'POST', path, { name: 'a\u0007b' })).status).toBe(400)
    expect((await w.call(P.owner, 'POST', path, { name: 'ok', startingText: 'x'.repeat(20_001) })).status).toBe(400)
    const long = await w.call(P.owner, 'POST', path, { name: `  ${'é'.repeat(60)}  `, startingText: 'x'.repeat(20_000) })
    expect(long.status).toBe(201)
    expect((long.body as DesignCategory).name).toBe('é'.repeat(60))
    expect((await w.call(P.owner, 'POST', path, { name: 'Integrations' })).status).toBe(201)
    const twice = await w.call(P.owner, 'POST', path, { name: 'INTEGRATIONS' })
    expect([twice.status, (twice.body as { error: { code: string } }).error.code]).toEqual([409, 'name_taken'])
    const other = await w.call(P.owner, 'POST', path, { name: 'Other' })
    const clash = await w.call(P.owner, 'PATCH', `${org()}/design-categories/${(other.body as DesignCategory).id}`, { name: 'integrations' })
    expect(clash.status).toBe(409)
    for (let i = 0; i < 47; i++) expect((await w.call(P.owner, 'POST', path, { name: `C${i}` })).status).toBe(201)
    const over = await w.call(P.owner, 'POST', path, { name: 'One too many' })
    expect([over.status, (over.body as { error: { details: { limit: string } } }).error.details.limit]).toEqual([422, 'design_categories_per_project'])
  })

  test('a document of a category starts with its starting text; its blocks are in the registry at once; deleting the category keeps it', async () => {
    const m = await aProject()
    const made = await w.call(P.admin, 'POST', `${org()}/spec-projects/${m.projectId}/design-categories`, { name: 'Integrations', startingText: `## Systems\n\n${BILLING}` })
    const cat = made.body as DesignCategory
    const d = await designDoc(m, 'stripe', { title: 'Stripe', scope: 'category', categoryId: cat.id })
    expect(d.design).toMatchObject({ scope: 'category', categoryId: cat.id })
    expect(await markdownOf(d.id)).toBe(`---\ninclusion: manual\nkind: system-design\nscope: category\ncategory: "Integrations"\n---\n\n# Stripe\n\n## Systems\n\n${BILLING}\n`)
    expect((await components(m)).map((e) => [e.name, e.documentId])).toEqual([['BillingService', d.id]])
    expect((await designList(m)).map((x) => [x.name, x.scope, x.categoryId, x.categoryName])).toEqual([['stripe', 'category', cat.id, 'Integrations']])
    expect(((await w.call(P.viewer, 'GET', `${org()}/spec-projects/${m.projectId}/design-categories`)).body as DesignCategoryList).items[0]!.documents).toBe(1)

    // changing the starting text never changes a document made from it
    expect((await w.call(P.admin, 'PATCH', `${org()}/design-categories/${cat.id}`, { startingText: 'New text' })).status).toBe(200)
    expect(await markdownOf(d.id)).toContain('## Systems')

    expect((await w.call(P.admin, 'DELETE', `${org()}/design-categories/${cat.id}`)).status).toBe(204)
    expect((await w.call(P.admin, 'DELETE', `${org()}/design-categories/${cat.id}`)).status).toBe(404)
    expect((await designList(m)).map((x) => [x.name, x.scope, x.categoryId, x.categoryName])).toEqual([['stripe', 'category', null, null]])
  })

  test('the scope and the category go together', async () => {
    const m = await aProject()
    const other = await aProject()
    const cat = (await w.call(P.owner, 'POST', `${org()}/spec-projects/${m.projectId}/design-categories`, { name: 'Integrations' })).body as DesignCategory
    const otherCat = (await w.call(P.owner, 'POST', `${org()}/spec-projects/${other.projectId}/design-categories`, { name: 'Integrations' })).body as DesignCategory
    const create = (body: Record<string, unknown>) => w.call(P.editor, 'POST', `${org()}/spec-projects/${m.projectId}/documents`, { kind: 'system_design', name: `x-${++n}`, title: 'X', ...body })
    expect((await create({ scope: 'category' })).status).toBe(400)
    expect((await create({ scope: 'service', categoryId: cat.id })).status).toBe(400)
    expect((await create({ scope: 'category', categoryId: otherCat.id })).status).toBe(404)
    expect((await create({ scope: 'category', categoryId: crypto.randomUUID() })).status).toBe(404)

    const d = await designDoc(m, 'moves')
    const patch = (body: Record<string, unknown>) => w.call(P.editor, 'PATCH', `${org()}/documents/${d.id}`, body)
    expect((await patch({ scope: 'category' })).status).toBe(400)
    expect((await patch({ categoryId: cat.id })).status).toBe(400)
    const into = await patch({ scope: 'category', categoryId: cat.id })
    expect([into.status, (into.body as { design: { categoryId: string } }).design.categoryId]).toEqual([200, cat.id])
    const out = await patch({ scope: 'module' })
    expect([out.status, (out.body as { design: { categoryId: string | null } }).design.categoryId]).toEqual([200, null])
    // a steering document has no scope or category
    const steering = await w.call(P.editor, 'POST', `${org()}/spec-projects/${m.projectId}/documents`, { kind: 'steering', name: 'rules', title: 'Rules' })
    expect((await w.call(P.editor, 'PATCH', `${org()}/documents/${(steering.body as { id: string }).id}`, { categoryId: cat.id })).status).toBe(409)
  })
})

describe('the decision log', () => {
  test('a decision starts from its template; decisions are listed last, in date order', async () => {
    const m = await aProject()
    const today = new Date(w.clock.now).toISOString().slice(0, 10)
    const later = await designDoc(m, 'use-postgres', { scope: 'decision', title: 'Use PostgreSQL' })
    const md = await markdownOf(later.id)
    for (const h of ['## Context', '## Decision', '## Consequences', '## Status', '## Date']) expect(md).toContain(h)
    expect(md).toContain(`## Date\n\n${today}\n`)
    const earlier = await designDoc(m, 'use-bun', { scope: 'decision', title: 'Use Bun' })
    const undated = await designDoc(m, 'use-yjs', { scope: 'decision', title: 'Use Yjs' })
    await designDoc(m, 'overview', { scope: 'overview' })
    await write(later.id, '# Use PostgreSQL\n\n## Status\n\nAccepted\n\n## Date\n\n2026-03-01\n')
    await write(earlier.id, '# Use Bun\n\n## Status\n\n**Superseded**\n\n## Date\n\n2025-12-01\n')
    await write(undated.id, '# Use Yjs\n\n## Status\n\n_Proposed, accepted, superseded or rejected._\n\n## Date\n\nsoon\n')
    const list = await designList(m)
    expect(list.map((x) => [x.name, x.scope, x.decision])).toEqual([
      ['overview', 'overview', null],
      ['use-bun', 'decision', { status: 'Superseded', date: '2025-12-01' }],
      ['use-postgres', 'decision', { status: 'Accepted', date: '2026-03-01' }],
      ['use-yjs', 'decision', { status: null, date: null }],
    ])
  })

  test("DOC-5: a project's own Decision template, with {{title}} and {{today}} filled in; a category's document uses its starting text, never a template", async () => {
    const m = await aProject()
    const today = new Date(w.clock.now).toISOString().slice(0, 10)
    const templates = `${org()}/spec-projects/${m.projectId}/templates`
    // the built-in text keeps the day as a placeholder
    const builtIn = await w.call(P.viewer, 'GET', `${templates}/system-design-decision`)
    expect(builtIn.status).toBe(200)
    expect((builtIn.body as { builtIn: string }).builtIn).toContain('## Date\n\n{{today}}\n')
    expect((await w.call(P.admin, 'PUT', `${templates}/system-design-decision`, { markdown: '# ADR: {{title}}\n\nDecided on {{today}}. {{today}}\n' })).status).toBe(200)
    const d = await designDoc(m, 'use-nats', { scope: 'decision', title: 'Use NATS' })
    expect(await markdownOf(d.id)).toBe(`# ADR: Use NATS\n\nDecided on ${today}. ${today}\n`)
    // a service's template leaves a {{today}} as written (only a decision has a day)
    expect((await w.call(P.admin, 'PUT', `${templates}/system-design-service`, { markdown: '# {{title}} {{today}}\n' })).status).toBe(200)
    const s = await designDoc(m, 'billing', { scope: 'service', title: 'Billing' })
    expect(await markdownOf(s.id)).toBe('# Billing {{today}}\n')
    // a category's document: its starting text, whatever the templates
    const cat = await w.call(P.admin, 'POST', `${org()}/spec-projects/${m.projectId}/design-categories`, { name: 'Security', startingText: '## Threats' }, { 'idempotency-key': `dreg-tpl-${m.projectId}` })
    expect(cat.status).toBe(201)
    const c = await designDoc(m, 'auth', { scope: 'category', categoryId: (cat.body as { id: string }).id, title: 'Auth' })
    expect(await markdownOf(c.id)).toBe('---\ninclusion: manual\nkind: system-design\nscope: category\ncategory: "Security"\n---\n\n# Auth\n\n## Threats\n')
    // there is no template of a category
    expect((await w.call(P.viewer, 'GET', `${templates}/system-design-category`)).status).toBe(400)
  })
})
