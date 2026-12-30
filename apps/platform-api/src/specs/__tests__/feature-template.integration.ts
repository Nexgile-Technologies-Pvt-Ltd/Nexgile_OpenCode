/**
 * DPH-2 through HTTP, the agent's tools and the co-editing service on PostgreSQL: the template of a feature's page.
 *
 * - while `specs.full_depth` is off, nothing of it is there, and a new feature starts with the sections of before;
 * - whose text a new page starts with: the project's, else the organisation's, else ours in the project's language;
 *   what was made stays as it is when a template changes;
 * - who may change it (every role, tokens, another organisation), two people at once, what is too large;
 * - `propose_document`: the agent's page under the template's headings and in their order, with its evidence ids, and
 *   what Create and accepting make of it.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { FEATURE_TEMPLATE_MAX_BYTES, TemplateDetail, TemplateList } from '@nexgile/platform-client'
import { builtInFeatureTemplate, featurePageHeadings, renderFeatureTemplate, sectionHeadings } from '@nexgile/spec-model/feature-template'
import { newFeatureMarkdown } from '@nexgile/spec-model/features'
import { addMember, BASE, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../test/helpers/two-orgs.ts'
import { changeFlag } from '../../flags/store.ts'
import { insertToken } from '../../modules/api-tokens/store.ts'
import { ensureInternalAgentClient, issueInternalAgentToken } from '../../modules/oauth/internal-agent.ts'
import { startCollab, type CollabService } from '../collab/index.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../store.ts'
import { FULL_DEPTH_FLAG } from '../full-depth.ts'

setDefaultTimeout(60_000)

let w: OrgsWorld
let c: TwoOrgContext
let collab: CollabService
let sctx: SpecsContext
let A = ''
const P = {} as Record<'owner' | 'admin' | 'editor' | 'viewer' | 'orgAdmin' | 'outsider', Person>
const org = (orgId = A) => `/api/v1/orgs/${orgId}`
const templates = (projectId: string) => `${org()}/spec-projects/${projectId}/templates`
const orgTemplate = () => `${org()}/spec-templates/feature`
let n = 0

async function fullDepth(on: boolean): Promise<void> {
  await changeFlag(w.t.db, FULL_DEPTH_FLAG, () => ({ enabled: true, allowOrgs: on ? [A] : [] }), { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: `DPH-2 test: ${on ? 'on' : 'off'}` })
  await w.deps.flags.refresh()
}

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'ftpl')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.orgAdmin = c.members.A.admin
  P.outsider = c.members.B.owner
  for (const who of ['admin', 'editor', 'viewer'] as const) {
    P[who] = await w.signIn(`ftpl-${who}-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, P[who], 'editor')
  }
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 10_000 }, now: () => w.clock.now }
  collab = await startCollab({ db: w.t.db, config: w.config.specsCollab, logger: w.deps.logger, authenticator: w.deps.authenticator, audit: w.deps.auditSink, now: () => w.clock.now })
  await ensureInternalAgentClient(w.t.db)
}, 120_000)

/** Words of the templates and pages of these tests: in no audit entry, activity row or log line. */
const SECRET = 'Zitronenfalter'

afterAll(async () => {
  await collab?.close()
  const kept = ((await w.t.admin`select details::text as t from audit_events union all select data::text from spec_activity`) as Array<{ t: string }>).map((r) => r.t).join('\n')
  const lines = w.lines.join('\n')
  await w.close()
  for (const place of [kept, lines]) expect(place).not.toContain(SECRET)
}, 60_000)

beforeEach(async () => {
  // a person makes at most 30 documents an hour
  w.clock.now += 3_601_000
  await w.t.admin`delete from spec_templates where template_type = 'feature' and project_id is null`
  await fullDepth(true)
})

async function aProject(): Promise<string> {
  const owner = { userId: P.owner.userId, source: 'person' as const }
  return w.t.db.withOrg(
    A,
    async (tx) => {
      const project = await createProject(tx, sctx, owner, { name: 'Shop', key: `FT${(++n).toString(36).toUpperCase()}`, description: 'DPH-2', visibility: 'private' })
      for (const who of ['admin', 'editor', 'viewer'] as const) await putMember(tx, sctx, owner, project.id, P[who].userId, who)
      return project.id
    },
    { userId: P.owner.userId },
  )
}

const markdownOf = async (documentId: string) => ((await w.t.admin`select markdown from spec_documents where id = ${documentId}`) as Array<{ markdown: string }>)[0]!.markdown
const post = (projectId: string, title: string, who = P.editor) => w.call(who, 'POST', `${org()}/spec-projects/${projectId}/documents`, { kind: 'feature', name: `feature-${++n}`, title })
async function newFeature(projectId: string, title: string): Promise<{ id: string; markdown: string }> {
  const res = await post(projectId, title)
  expect([res.status, res.body?.error ?? null]).toEqual([201, null])
  return { id: res.body.id, markdown: await markdownOf(res.body.id) }
}
const read = async (projectId: string, who = P.viewer) => {
  const res = await w.call(who, 'GET', `${templates(projectId)}/feature`)
  expect(res.status).toBe(200)
  return TemplateDetail.parse(res.body)
}
const save = (projectId: string, markdown: string, who = P.admin, more: Record<string, unknown> = {}) => w.call(who, 'PUT', `${templates(projectId)}/feature`, { markdown, ...more })
const german = (projectId: string) => w.call(P.admin, 'PUT', `${org()}/spec-projects/${projectId}/writing-standard`, { requirementIds: 'numbered', terminology: false, behaviourRules: false, language: 'de' })

const TEAM = `# {{title}}\n\n## Owner\n\n_Who answers questions: ${SECRET}._\n\n## Overview\n\n_What it is for._\n\n## Requirements\n\n### REQ-{{prefix}}-001: <title>\n\n**User Story:** As a <role>, I want <capability>, so that <benefit>\n\n## Rules\n\n_Limits._\n`

describe('while the switch is off', () => {
  test('no template of a feature is there, and a new feature starts with the sections of before', async () => {
    const projectId = await aProject()
    expect((await save(projectId, TEAM)).status).toBe(200)
    await fullDepth(false)
    for (const path of [templates(projectId), `${org()}/spec-templates`]) {
      const list = TemplateList.parse((await w.call(P.owner, 'GET', path)).body).items.map((t) => t.type)
      expect([list.length, list.includes('feature')]).toEqual([25, false])
    }
    for (const path of [`${templates(projectId)}/feature`, orgTemplate()]) {
      for (const [method, body] of [['GET'], ['PUT', { markdown: 'x' }], ['DELETE']] as const) {
        const res = await w.call(P.owner, method, path, body)
        expect([method, res.status, res.body.error.code, res.body.error.details]).toEqual([method, 403, 'feature_disabled', { flag: 'specs.full_depth' }])
      }
    }
    expect((await newFeature(projectId, 'Return an order')).markdown).toBe(newFeatureMarkdown('Return an order', 'en'))
    // what was saved is there again with the switch
    await fullDepth(true)
    expect((await read(projectId)).markdown).toBe(TEAM)
  })
})

describe('what a new page starts with', () => {
  test("ours while nobody saved one: in the project's language, its ids with letters that no other feature has", async () => {
    const projectId = await aProject()
    const list = TemplateList.parse((await w.call(P.viewer, 'GET', templates(projectId))).body).items
    expect(list.at(-1)).toEqual({ type: 'feature', group: 'feature', customised: false, updatedAt: null, updatedBy: null })
    expect(await read(projectId)).toEqual({ type: 'feature', group: 'feature', customised: false, updatedAt: null, updatedBy: null, markdown: builtInFeatureTemplate('en'), builtIn: builtInFeatureTemplate('en') })
    const first = await newFeature(projectId, 'Return an order')
    expect(first.markdown).toBe(renderFeatureTemplate(builtInFeatureTemplate('en'), { title: 'Return an order', prefix: 'RO' }))
    expect(first.markdown).toContain('### REQ-RO-001: <requirement title>')
    expect((await newFeature(projectId, 'Refund orders')).markdown).toContain('### REQ-RO2-001: ')
    expect((await german(projectId)).status).toBe(200)
    expect((await read(projectId)).markdown).toBe(builtInFeatureTemplate('de'))
    expect(sectionHeadings((await newFeature(projectId, 'Bestellung zurückgeben')).markdown)).toEqual(featurePageHeadings('de'))
    // a template that somebody wrote is used as it is, whatever the language of the project
    expect((await save(projectId, TEAM)).status).toBe(200)
    expect(sectionHeadings((await newFeature(projectId, 'Gutschein einlösen')).markdown)).toEqual(['Owner', 'Overview', 'Requirements', 'Rules'])
  })

  test("the organisation's before ours, the project's before that, and back; also for a project from before, and no page changes", async () => {
    const projectId = await aProject()
    const ours = await newFeature(projectId, 'One')
    expect((await w.call(P.orgAdmin, 'PUT', orgTemplate(), { markdown: '# {{title}}\n\n## Of the organisation\n' })).status).toBe(200)
    expect(await read(projectId)).toMatchObject({ customised: false, markdown: '# {{title}}\n\n## Of the organisation\n', builtIn: '# {{title}}\n\n## Of the organisation\n', fromOrganisation: true })
    const second = await newFeature(projectId, 'Two')
    expect(second.markdown).toBe('# Two\n\n## Of the organisation\n')

    const saved = await save(projectId, TEAM)
    expect(saved.body).toMatchObject({ customised: true, markdown: TEAM, builtIn: '# {{title}}\n\n## Of the organisation\n', fromOrganisation: true })
    const third = await newFeature(projectId, 'Three')
    expect(sectionHeadings(third.markdown)).toEqual(['Owner', 'Overview', 'Requirements', 'Rules'])
    // a new project gets no copy of it: the organisation's next change reaches it too
    const later = await aProject()
    expect((await read(later)).customised).toBe(false)

    expect((await w.call(P.admin, 'DELETE', `${templates(projectId)}/feature`)).status).toBe(204)
    expect((await newFeature(projectId, 'Four')).markdown).toBe('# Four\n\n## Of the organisation\n')
    expect((await w.call(P.orgAdmin, 'DELETE', orgTemplate())).status).toBe(204)
    expect(sectionHeadings((await newFeature(projectId, 'Five')).markdown)).toEqual(featurePageHeadings('en'))
    for (const made of [ours, second, third]) expect(await markdownOf(made.id)).toBe(made.markdown)
  })

  test('odd titles, an empty template, only a heading, and two people who make a feature at the same moment', async () => {
    const projectId = await aProject()
    expect((await save(projectId, '# {{title}}\n\nAbout {{title}} by {{owner}}: {{description}}\n')).status).toBe(200)
    for (const title of ['"Quick" $& pay \\1', '🎁 Gift cards', 'إرجاع الطلب', '<b>Bold</b>', 'L'.repeat(200)]) {
      expect((await newFeature(projectId, title)).markdown).toBe(`# ${title}\n\nAbout ${title} by {{owner}}: {{description}}\n`)
    }
    expect((await save(projectId, ' \n')).status).toBe(200)
    expect((await newFeature(projectId, 'Nothing')).markdown).toBe('# Nothing\n')
    expect((await save(projectId, '## Alone')).status).toBe(200)
    expect((await newFeature(projectId, 'Heading')).markdown).toBe('## Alone')
    expect((await w.call(P.admin, 'DELETE', `${templates(projectId)}/feature`)).status).toBe(204)
    const both = await Promise.all([post(projectId, 'Pay later', P.editor), post(projectId, 'Pay less', P.admin)])
    const ids = await Promise.all(both.map(async (r) => /### (REQ-[A-Z0-9]+-001)/.exec(await markdownOf(r.body.id))![1]))
    expect(ids.sort()).toEqual(['REQ-PL-001', 'REQ-PL2-001'])
  })
})

describe('who changes it, and what is refused', () => {
  test('admins and owners save; an editor and a viewer read; another organisation sees nothing; a token changes nothing', async () => {
    const projectId = await aProject()
    for (const who of [P.editor, P.viewer]) {
      expect((await read(projectId, who)).markdown).toBe(builtInFeatureTemplate('en'))
      expect((await save(projectId, TEAM, who)).status).toBe(403)
      expect((await w.call(who, 'DELETE', `${templates(projectId)}/feature`)).status).toBe(403)
      expect((await w.call(who, 'PUT', orgTemplate(), { markdown: TEAM })).status).toBe(403)
    }
    for (const who of [P.admin, P.owner, P.orgAdmin]) expect((await save(projectId, TEAM, who)).status).toBe(200)
    for (const orgId of [A, c.orgB.id]) {
      const path = `${org(orgId)}/spec-projects/${projectId}/templates/feature`
      for (const [method, body] of [['GET'], ['PUT', { markdown: TEAM }], ['DELETE']] as const) expect([orgId, method, (await w.call(P.outsider, method, path, body)).status]).toEqual([orgId, method, 404])
    }
    expect((await w.call(null, 'GET', `${templates(projectId)}/feature`)).status).toBe(401)

    const tokenOf = (who: Person) =>
      w.t.db.withOrg(A, async (tx) => (await insertToken(tx, { kind: 'personal', userId: who.userId, name: `t${++n}`, scopes: ['specs:read', 'specs:write', 'specs:admin'], serviceRole: null, createdBy: who.userId, createdAt: new Date(w.clock.now), expiresAt: new Date(w.clock.now + 86_400_000) } as Parameters<typeof insertToken>[1])).token, { userId: who.userId })
    const byToken = async (who: Person, method: string, body?: unknown) => (await w.call(null, method, `${templates(projectId)}/feature`, body, { authorization: `Bearer ${await tokenOf(who)}` })).status
    // the routes of the settings take a signed-in person only, as those of every template
    for (const who of [P.viewer, P.admin]) for (const [method, body] of [['GET'], ['PUT', { markdown: 'x' }], ['DELETE']] as const) expect([method, await byToken(who, method, body)]).toEqual([method, 401])
    expect((await read(projectId)).markdown).toBe(TEAM)
  })

  test('two admins at once: the second one is told, and nothing is lost', async () => {
    const projectId = await aProject()
    const both = await Promise.all([save(projectId, '# A {{title}}\n', P.admin, { updatedAt: null }), save(projectId, '# B {{title}}\n', P.owner, { updatedAt: null })])
    expect(both.map((r) => r.status).sort()).toEqual([200, 409])
    const won = both.find((r) => r.status === 200)!
    expect((await read(projectId)).markdown).toBe(won.body.markdown)
    expect((await save(projectId, '# C {{title}}\n', P.admin, { updatedAt: won.body.updatedAt })).status).toBe(200)
  })

  test('too large, and bodies that are none', async () => {
    const projectId = await aProject()
    expect((await save(projectId, 'a'.repeat(FEATURE_TEMPLATE_MAX_BYTES - 2) + 'é')).status).toBe(200)
    for (const markdown of ['a'.repeat(FEATURE_TEMPLATE_MAX_BYTES - 1) + 'é', 'a'.repeat(60_000)]) {
      const over = await save(projectId, markdown)
      expect([over.status, over.body.error.code, over.body.error.details]).toEqual([422, 'limit_reached', { limit: 'template_bytes', max: FEATURE_TEMPLATE_MAX_BYTES }])
    }
    for (const body of [undefined, {}, { markdown: 1 }, { markdown: 'x', more: true }, []]) {
      const res = await w.call(P.admin, 'PUT', `${templates(projectId)}/feature`, body)
      expect([JSON.stringify(body), res.status]).toEqual([JSON.stringify(body), 400])
    }
    // a page that would be too large is refused in words, and nothing is made
    expect((await save(projectId, '{{title}}'.repeat(3_640))).status).toBe(200)
    const page = await post(projectId, 'L'.repeat(200))
    expect([page.status, page.body.error.code, page.body.error.details.limit]).toEqual([422, 'limit_reached', 'document_bytes'])
    expect(await w.t.admin`select 1 from spec_documents where project_id = ${projectId} and kind = 'feature'`).toHaveLength(0)
  })
})

interface ToolAnswer {
  isError?: boolean
  structuredContent?: { code?: string; message?: string }
  content: Array<{ type: string; text?: string }>
}
interface Turn {
  chatId: string
  messageId: string
  token: string
}

/** A streaming answer of the editor's chat, with the project's skills read. */
async function aTurn(projectId: string): Promise<Turn> {
  const [chatId, messageId] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
  await w.t.admin`insert into spec_agent_chats (id, org_id, project_id, user_id) values (${chatId}, ${A}, ${projectId}, ${P.editor.userId})`
  await w.t.admin`
    insert into spec_agent_chat_messages (id, org_id, chat_id, role, status, max_cost_usd, skill_reads) values (${messageId}, ${A}, ${chatId}, 'agent', 'streaming', 0.5,
      (select coalesce(jsonb_object_agg(d.id, d.revision), '{}'::jsonb) from spec_documents d where d.project_id = ${projectId} and d.kind = 'skill' and d.deleted_at is null))`
  const issued = await issueInternalAgentToken(w.t.db, { userId: P.editor.userId, orgId: A, projectId, scopes: ['specs:read', 'specs:write'], ttlSeconds: 900, now: new Date(w.clock.now), turn: { chatId, messageId } })
  return { chatId, messageId, token: issued.accessToken }
}
async function proposeFeature(turn: Turn, title: string, markdown: string): Promise<ToolAnswer> {
  const client = new Client({ name: 'nexgile-specs-agent', version: '1' })
  await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { fetch: (url, init) => w.fetch(String(url), init), requestInit: { headers: { Authorization: `Bearer ${turn.token}` } } }))
  try {
    return (await client.callTool({ name: 'propose_document', arguments: { type: 'feature', title, summary: 'What it does', markdown } })) as ToolAnswer
  } finally {
    await client.close()
  }
}
const proposed = async (turn: Turn) => ((await w.t.admin`select proposals from spec_agent_chat_messages where id = ${turn.messageId}`) as Array<{ proposals: Array<{ id: string; markdown: string }> }>)[0]!.proposals
/** The answer ends, the person presses Create and accepts each suggestion. */
async function createAndAccept(turn: Turn): Promise<string> {
  await w.t.admin`update spec_agent_chat_messages set status = 'done', text = 'Here it is.' where id = ${turn.messageId}`
  const res = await w.call(P.editor, 'POST', `${org()}/agent-chats/${turn.chatId}/messages/${turn.messageId}/apply`, { proposalId: 'p1' })
  expect([res.status, res.body?.error ?? null]).toEqual([200, null])
  // BIG-2: with specs.full_depth the page has its text at once
  const { created, withText, suggestionIds } = res.body.proposal.applied
  expect([withText, suggestionIds]).toEqual([true, undefined])
  return (await w.call(P.editor, 'GET', `${org()}/documents/${created.id}/markdown`)).text
}

const DEEP = [
  '### REQ-RO-001: Ask for a return',
  '',
  '**User Story:** As a buyer, I want to send an order back, so that I get my money',
  '',
  '#### Acceptance Criteria',
  '',
  '1. WHEN a buyer asks within 14 days THEN THE shop SHALL make a label',
  '2. IF 14 days are over THEN THE shop SHALL say so',
].join('\n')

describe('the page that the agent proposes', () => {
  test('gets the headings of the template in their order, keeps every word, and says what it left out', async () => {
    const projectId = await aProject()
    const turn = await aTurn(projectId)
    const out = await proposeFeature(turn, 'Return an order', `## Requirements\n\n${DEEP}\n\n## Terminology\n\n- **Label**: what goes on the parcel\n\n## Overview\n\nBuyers send things back.\n\n## Open questions\n\n- Who pays?\n`)
    expect([out.isError ?? false, out.content[0]?.text]).toEqual([false, expect.stringContaining('The page follows the project\'s template for a feature: headings changed to the words of the project\'s template: "Terminology" is now "Words"')])
    expect(out.content[0]!.text).toContain('now there with only their line of guidance: "Rules", "Not part of this"')
    const [made] = await proposed(turn)
    expect(sectionHeadings(made!.markdown)).toEqual(['Overview', 'Open questions', 'Words', 'Requirements', 'Rules', 'Not part of this'].filter((h) => sectionHeadings(made!.markdown).includes(h)))
    for (const words of [DEEP, 'Buyers send things back.', '- **Label**: what goes on the parcel', '- Who pays?']) expect(made!.markdown).toContain(words)
    const page = await createAndAccept(turn)
    expect(sectionHeadings(page).filter((h) => h !== 'Open questions')).toEqual(featurePageHeadings('en'))
    expect(page).toContain('### REQ-RO-001: Ask for a return')
  })

  test("the project's own template, and the ids that another feature has already", async () => {
    const projectId = await aProject()
    expect((await save(projectId, TEAM)).status).toBe(200)
    await newFeature(projectId, 'Return an order')
    const turn = await aTurn(projectId)
    const out = await proposeFeature(turn, 'Refund an order', `## Overview\n\nMoney goes back.\n\n## Requirements\n\n${DEEP}\n\n## Behaviour and rules\n\n- REQ-RO-002: At most 500 euros.\n`)
    expect(out.isError ?? false).toBe(false)
    const [made] = await proposed(turn)
    expect(sectionHeadings(made!.markdown)).toEqual(['Owner', 'Overview', 'Requirements', 'Rules'])
    expect(made!.markdown).toContain(`_Who answers questions: ${SECRET}._`)
    // one of them was given to the page made before
    expect(made!.markdown).not.toContain('REQ-RO-001')
    expect(out.content[0]!.text).toContain('REQ-RO-001 is now REQ-RO-')
  })

  test('five pages of a scripted agent, each written another way: every section of the template, in its order, each once', async () => {
    const pages: Array<{ language?: 'de'; template?: string; title: string; draft: string }> = [
      { title: 'Track a parcel', draft: 'Buyers see where their parcel is.\n' },
      { title: 'Pay an invoice', draft: `## Not part of this\n\n- Paying in parts.\n\n## Rules\n\n- REQ-PI-009: At most once.\n\n## Requirements\n\n${DEEP.replaceAll('RO-', 'PI-')}\n\n## Words\n\n- **Invoice**: what is owed\n\n## Overview\n\nBuyers pay.\n` },
      { title: 'Rate a seller', draft: `## overview\n\nBuyers rate.\n\n## Screens\n\nOne page.\n\n## REQUIREMENTS\n\n${DEEP.replaceAll('RO-', 'RS-')}\n\n## Data\n\nThe stars.\n` },
      { title: 'Ware zurückgeben', language: 'de', draft: `## Overview\n\nKäufer schicken etwas zurück.\n\n## Requirements\n\n${DEEP.replaceAll('RO-', 'WZ-')}\n` },
      { title: 'Ask a seller', template: TEAM, draft: `## Requirements\n\n${DEEP.replaceAll('RO-', 'AS-')}\n\n## Overview\n\nBuyers ask.\n` },
    ]
    for (const { title, draft, language, template } of pages) {
      const projectId = await aProject()
      if (language) expect((await german(projectId)).status).toBe(200)
      if (template) expect((await save(projectId, template)).status).toBe(200)
      const wanted = template ? ['Owner', 'Overview', 'Requirements', 'Rules'] : [...featurePageHeadings(language ?? 'en')]
      const turn = await aTurn(projectId)
      const out = await proposeFeature(turn, title, draft)
      expect([title, out.isError ?? false, out.isError ? out.content[0]?.text : null]).toEqual([title, false, null])
      const has = sectionHeadings(await createAndAccept(turn))
      expect([title, has.filter((h) => wanted.includes(h))]).toEqual([title, wanted])
      if (title === 'Rate a seller') expect(has).toEqual(expect.arrayContaining(['Screens', 'Data']))
    }
  })

  test('rules without an id are refused in words that fit the form; a story and criteria need none', async () => {
    const projectId = await aProject()
    const turn = await aTurn(projectId)
    const bare = await proposeFeature(turn, 'Return an order', `## Requirements\n\n${DEEP}\n\n## Rules\n\n- One.\n- Two.\n- Three.\n`)
    expect([bare.isError, bare.structuredContent?.code]).toEqual([true, 'invalid_input'])
    expect(bare.structuredContent!.message).toStartWith('markdown: 3 of its rules have no id and stand under no requirement with one')
    expect(bare.structuredContent!.message).toContain('"### REQ-RO-001: …"')
    expect(await proposed(turn)).toEqual([])
  })

  test('too many sections and too many characters with those of the template: refused, nothing is proposed', async () => {
    const projectId = await aProject()
    const turn = await aTurn(projectId)
    const many = await proposeFeature(turn, 'Many', Array.from({ length: 48 }, (_, i) => `## Part ${i}\n\nText.`).join('\n\n'))
    const long = await proposeFeature(turn, 'Long', `## Overview\n\n${'a'.repeat(19_900)}`)
    expect([many.isError, long.isError]).toEqual([true, true])
    expect(long.structuredContent!.message).toContain("with the headings and the missing sections of the project's template for a feature. Shorten it.")
    expect(await proposed(turn)).toEqual([])
  })

  test('while the switch is off the text stays as the agent wrote it, and a story under a heading is refused as before', async () => {
    const projectId = await aProject()
    await fullDepth(false)
    const turn = await aTurn(projectId)
    expect((await proposeFeature(turn, 'Return an order', `## Requirements\n\n${DEEP}\n`)).structuredContent!.message).toContain('Write no user story')
    const text = '## Overview\n\nBuyers send things back.\n\n## Requirements\n\n- REQ-RO-001: A label within a minute.\n'
    const out = await proposeFeature(turn, 'Return an order', text)
    expect(out.content[0]!.text).not.toContain('template')
    expect((await proposed(turn))[0]!.markdown).toBe(text)
  })
})
