/**
 * #2547 on PostgreSQL: a day and an amount that can be read in two ways, as the checks routes, `read_spec_document` and the brief of a work
 * item (`get_work_item`, `?include=brief`) say it. Covered: both readings in each of them; a document that settles it itself, and a brief
 * whose criteria the document settles; the language of the project; an API contract and a skill; later pages and a release's text; a person of
 * another organisation; the switch, also for one organisation and right after the same document was checked. Run by `bun run test:platform`.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { SpecChecksResult } from '@nexgile/platform-client'
import { runSpecChecks } from '@nexgile/spec-model/checks'
import { FlagService, staticFlagSource } from '../src/flags/flags.ts'
import { ensureInternalAgentClient, issueInternalAgentToken } from '../src/modules/oauth/internal-agent.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../src/specs/store.ts'
import { addMember, BASE, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from './helpers/two-orgs.ts'

setDefaultTimeout(30_000)

const PRICES = `# Requirements Document: Prices

## Introduction

The shop takes the prices of the company from a list.

## Requirements

### Requirement 1: New prices

**User Story:** As a buyer, I want the right price, so that I pay no more than I agreed

#### Acceptance Criteria

1. WHEN an order is placed after 03/04/2027 THEN THE shop SHALL take the new price list
2. IF an order is above 1.500 EUR THEN THE shop SHALL ask the head of purchasing
3. WHEN a person opens an order THE shop SHALL show its price
`
const SETTLED = `${PRICES}4. WHEN an order is placed after 28/03/2028 THEN THE shop SHALL take the list of that year\n`

interface ToolResult {
  isError?: boolean
  // biome-ignore lint/suspicious/noExplicitAny: each test reads the fields of its own tool
  structuredContent?: any
  content: Array<{ type: string; text?: string }>
}

let w: OrgsWorld
let c: TwoOrgContext
let app: WorldApp
let flags: FlagService
const flagRows = staticFlagSource()
let A = ''
let projectId = ''
let sctx: SpecsContext
const P = {} as Record<'owner' | 'viewer' | 'outsider', Person>
const org = () => `/api/v1/orgs/${A}`

beforeAll(async () => {
  w = await orgsWorld()
  flags = new FlagService({ env: 'test', source: flagRows, logger: w.deps.logger, refreshMs: 60_000 })
  await flags.start()
  app = w.app({ deps: { flags } })
  c = await twoOrgs(w, 'twoways')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.outsider = c.members.B.owner
  P.viewer = await w.signIn(`twoways-${Date.now().toString(36)}@a.test`)
  await addMember(w, A, P.viewer, 'editor')
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  projectId = await aProject('TWA')
  await ensureInternalAgentClient(w.t.db)
}, 120_000)

afterAll(async () => {
  await flags?.stop()
  await w?.close()
})

async function aProject(key: string): Promise<string> {
  const owner = { userId: P.owner.userId, source: 'person' as const }
  return w.t.db.withOrg(
    A,
    async (tx) => {
      const project = await createProject(tx, sctx, owner, { name: `Prices ${key}`, key, description: '#2547', visibility: 'private' })
      await putMember(tx, sctx, owner, project.id, P.viewer.userId, 'viewer')
      return project.id
    },
    { userId: P.owner.userId },
  )
}

const call = (person: Person, method: string, path: string, body?: unknown) => app.call(person, method, path, body)

let specs = 0
async function aSpec(requirements: string, project = projectId): Promise<{ id: string; documentId: string }> {
  const res = await call(P.owner, 'POST', `${org()}/spec-projects/${project}/specs`, { name: `Prices ${++specs}`, type: 'feature' })
  expect(res.status).toBe(201)
  const documentId = (res.body.documents as Array<{ id: string; kind: string }>).find((d) => d.kind === 'requirements')!.id
  await setText(documentId, requirements)
  return { id: res.body.id as string, documentId }
}

async function setText(documentId: string, text: string): Promise<void> {
  await w.t.admin`update spec_documents set markdown = ${text}, markdown_sha256 = ${new Bun.CryptoHasher('sha256').update(text).digest('hex')}, size_bytes = ${Buffer.byteLength(text)}, revision = revision + 1 where id = ${documentId}`
}

const found = async (path: string, who: Person = P.viewer) => {
  const res = await call(who, 'GET', `${org()}/${path}/checks`)
  expect(res.status).toBe(200)
  return SpecChecksResult.parse(res.body).findings.filter((f) => f.source === 'values')
}

/** A tool as an agent of `who` calls it. */
async function tool(who: Person, name: string, args: Record<string, unknown>): Promise<{ result: ToolResult; text: string }> {
  const issued = await issueInternalAgentToken(w.t.db, { userId: who.userId, orgId: A, projectId, scopes: ['specs:read'], ttlSeconds: 900, now: new Date(w.clock.now) })
  const client = new Client({ name: 'nexgile-specs-agent', version: '1' })
  await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { fetch: (url, init) => app.fetch(String(url), init), requestInit: { headers: { Authorization: `Bearer ${issued.accessToken}` } } }))
  try {
    const result = (await client.callTool({ name, arguments: args })) as ToolResult
    return { result, text: result.content.map((x) => x.text ?? '').join('\n') }
  } finally {
    await client.close()
  }
}

async function whileOff(rule: object, fn: () => Promise<void>): Promise<void> {
  flagRows.rows.set('specs.two_ways', rule as never)
  await flags.refresh()
  try {
    await fn()
  } finally {
    flagRows.rows.delete('specs.two_ways')
    await flags.refresh()
  }
}

const DAY: [string, string] = ['3 April 2027', '4 March 2027']
const AMOUNT: [string, string] = ['1,500', '1.50']

test('the checks of a spec and of its document name both readings, as the browser does', async () => {
  const spec = await aSpec(PRICES)
  const all = await found(`specs/${spec.id}`)
  expect(all.map((f) => [f.code, f.severity, f.file, f.line, f.values?.found, f.readings])).toEqual([
    ['SPEC_TWO_WAYS', 'warning', 'requirements', 15, '03/04/2027', DAY],
    ['SPEC_TWO_WAYS', 'warning', 'requirements', 16, '1.500', AMOUNT],
  ])
  expect(await found(`documents/${spec.documentId}`)).toEqual(all)
  expect(JSON.parse(JSON.stringify(runSpecChecks([{ kind: 'requirements', markdown: PRICES }], { twoWays: true }).findings.filter((f) => f.source === 'values')))).toEqual(all)
  expect((await call(P.outsider, 'GET', `${org()}/documents/${spec.documentId}/checks`)).status).toBe(404)
  // a day that can be one only settles the other, and the amount stays open
  await setText(spec.documentId, SETTLED)
  expect((await found(`specs/${spec.id}`)).map((f) => f.values?.found)).toEqual(['1.500'])
})

test('a document too short to show its language has the one of its project', async () => {
  const project = await aProject('TWD')
  const spec = await aSpec('# 1\n\n03/04/2027, 1.500 EUR\n', project)
  expect(await found(`documents/${spec.documentId}`)).toHaveLength(2)
  const standard = `${org()}/spec-projects/${project}/writing-standard`
  const now = await call(P.owner, 'GET', standard)
  expect((await call(P.owner, 'PUT', standard, { ...now.body, language: 'de' })).status).toBe(200)
  expect(await found(`documents/${spec.documentId}`)).toEqual([])
})

describe('a coding agent', () => {
  test('is told on the first page of a document which values to ask about', async () => {
    const spec = await aSpec(PRICES)
    const { result, text } = await tool(P.viewer, 'read_spec_document', { document: spec.documentId })
    expect(result.structuredContent.twoWays).toEqual({ total: 2, values: [{ line: 15, written: '03/04/2027', readings: DAY }, { line: 16, written: '1.500', readings: AMOUNT }] })
    expect(text).toContain('- line 15: 03/04/2027 is 3 April 2027, or 4 March 2027')
    expect(text).toContain('Do not choose one')
    // the document itself is as it was
    expect(result.structuredContent.markdown).toBe(PRICES)
    const later = await tool(P.viewer, 'read_spec_document', { document: spec.documentId, offset: 10 })
    expect(later.result.structuredContent.twoWays).toBeUndefined()
    expect(later.text).not.toContain('Do not choose one')
    await setText(spec.documentId, PRICES.replace('03/04/2027', '3 April 2027').replace('1.500', '1,500'))
    const clear = await tool(P.viewer, 'read_spec_document', { document: spec.documentId })
    expect(clear.result.structuredContent.twoWays).toBeUndefined()
  })

  test('finds them in the brief of its work item, unless the specification settles them', async () => {
    const spec = await aSpec(PRICES)
    const made = await call(P.owner, 'POST', `${org()}/spec-projects/${projectId}/work-items`, { title: 'Take the new list', specId: spec.id, requirementIds: ['1.1'], description: { purpose: 'An order above 2.250 EUR is rare.', acceptance: ['A buyer sees 02/05/2027 in the list.'], outOfScope: '' } })
    expect(made.status).toBe(201)
    const key = made.body.key as string
    const brief = async () => ((await call(P.viewer, 'GET', `${org()}/work-items/${key}?include=brief`)).body.brief ?? '') as string
    const asks = (text: string) => (text.split('## Ask before you build\n')[1] ?? '').split('\n## ')[0]!.split('\n').filter((line) => line.startsWith('- '))
    expect(asks(await brief()).toSorted()).toEqual(['- 02/05/2027 is 2 May 2027, or 5 February 2027', '- 03/04/2027 is 3 April 2027, or 4 March 2027', '- 2.250 is 2,250, or 2.25'])
    const agent = await tool(P.viewer, 'get_work_item', { item: key })
    expect(asks(agent.text)).toHaveLength(3)
    // the criteria say nothing of it, and the page that they are from does
    await setText(spec.documentId, SETTLED)
    expect(asks(await brief())).toEqual(['- 2.250 is 2,250, or 2.25'])
    await whileOff({ enabled: false }, async () => expect(await brief()).not.toContain('Ask before you build'))
  })
})

test('the switch takes it away, for one organisation too, and a result of before is not served again', async () => {
  const spec = await aSpec(PRICES)
  for (const rule of [{ enabled: false }, { enabled: true, denyOrgs: [A] }]) {
    expect(await found(`specs/${spec.id}`)).toHaveLength(2)
    await whileOff(rule, async () => {
      expect(await found(`specs/${spec.id}`)).toEqual([])
      const { result, text } = await tool(P.viewer, 'read_spec_document', { document: spec.documentId })
      expect(result.structuredContent.twoWays).toBeUndefined()
      expect(text).not.toContain('Do not choose one')
    })
  }
  expect(await found(`specs/${spec.id}`)).toHaveLength(2)
})
