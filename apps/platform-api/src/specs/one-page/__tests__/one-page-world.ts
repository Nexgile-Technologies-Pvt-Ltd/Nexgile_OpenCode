/**
 * The company of the tests of DPH-7: a project with the pages of features, the changes beside them, and the agent in a chat of its Editor.
 * `specs.full_depth` is on for organisation A until a test says otherwise.
 */
import { expect } from 'bun:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { AgentChatProposal, WorkItemDetail } from '@nexgile/platform-client'
import { addMember, BASE, orgsWorld, twoOrgs, type Answer, type OrgsWorld, type Person, type TwoOrgContext } from '../../../../test/helpers/two-orgs.ts'
import { changeFlag } from '../../../flags/store.ts'
import { ensureInternalAgentClient, issueInternalAgentToken } from '../../../modules/oauth/internal-agent.ts'
import { applyServerChange, startCollab } from '../../collab/index.ts'
import { FULL_DEPTH_FLAG } from '../../full-depth.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'

export interface Req {
  title: string
  criteria: string[]
}
export const PAY: Req = { title: 'Pay by card', criteria: ['WHEN a buyer pays THE SYSTEM SHALL charge the card once.', 'IF the card is refused THEN THE SYSTEM SHALL say so.'] }
export const SHIP: Req = { title: 'Choose an address', criteria: ['WHEN a buyer picks an address THE SYSTEM SHALL keep it for the order.'] }

/** The page of a feature with these requirements: `REQ-ORD-001`, `AC-ORD-001.1`. */
export const pageOf = (title: string, letters: string, requirements: readonly Req[], says = 'What a buyer does with it.') =>
  `# ${title}\n\n## Overview\n\n${says}\n\n## Requirements\n\n${requirements
    .map((r, i) => {
      const no = `${letters}-${String(i + 1).padStart(3, '0')}`
      return `### REQ-${no}: ${r.title}\n\n**User Story:** As a buyer, I want this, so that I get my order.\n\n#### Acceptance Criteria\n\n${r.criteria.map((text, k) => `${k + 1}. **AC-${no}.${k + 1}** ${text}`).join('\n')}\n`
    })
    .join('\n')}`

/** The requirements document of a spec with these requirements: 1, `1.1`. */
export const requirementsOf = (title: string, requirements: readonly Req[]) =>
  `# Requirements: ${title}\n\n${requirements
    .map((r, i) => `## Requirement ${i + 1}: ${r.title}\n\n**User Story:** As a buyer, I want this, so that I get my order.\n\n### Acceptance Criteria\n\n${r.criteria.map((text, k) => `${k + 1}. ${text}`).join('\n')}\n`)
    .join('\n')}`

export interface ToolAnswer {
  isError?: boolean
  // biome-ignore lint/suspicious/noExplicitAny: each test reads the fields of its own tool
  structuredContent?: any
  content: Array<{ type: string; text?: string }>
}
export interface Turn {
  chatId: string
  messageId: string
  token: string
}

export function good<T extends Answer>(res: T, status?: number): T {
  if (res.status >= 300 || (status !== undefined && res.status !== status)) throw new Error(`answered ${res.status} ${res.text}`)
  return res
}
export const errorOf = (res: Answer) => [res.status, res.body?.error?.code]

export async function onePageWorld(name: string) {
  const w: OrgsWorld = await orgsWorld()
  const c: TwoOrgContext = await twoOrgs(w, name)
  const A = c.orgA.id
  const P = { owner: c.members.A.owner, outsider: c.members.B.owner } as Record<'owner' | 'editor' | 'editor2' | 'commenter' | 'viewer' | 'nobody' | 'outsider', Person>
  for (const who of ['editor', 'editor2', 'commenter', 'viewer', 'nobody'] as const) {
    P[who] = await w.signIn(`${name}-${who}-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, P[who], 'editor')
  }
  await w.t.admin`update users set display_name = 'Eddie Editor' where id = ${P.editor.userId}`
  const sctx: SpecsContext = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 1_000_000 }, now: () => w.clock.now }
  const collab = await startCollab({ db: w.t.db, config: w.config.specsCollab, logger: w.deps.logger, authenticator: w.deps.authenticator, audit: w.deps.auditSink, now: () => w.clock.now })
  await ensureInternalAgentClient(w.t.db)

  const org = (orgId = A) => `/api/v1/orgs/${orgId}`
  const call = (who: Person | null, method: string, path: string, body?: unknown) => w.call(who, method, `${org()}${path}`, body)
  const inA = <T>(fn: Parameters<typeof w.t.db.withOrg<T>>[1], userId = P.owner.userId) => w.t.db.withOrg(A, fn, { userId })
  const actor = () => ({ userId: P.owner.userId, source: 'person' as const })
  let keys = 0
  let names = 0

  const flip = async (on: boolean): Promise<void> => {
    await changeFlag(w.t.db, FULL_DEPTH_FLAG, () => ({ enabled: true, allowOrgs: on ? [A] : [] }), { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: `DPH-7 test: ${on ? 'on' : 'off'}` })
    await w.deps.flags.refresh()
  }
  await flip(true)

  const keyOfChat = async (chatId: string) => ((await w.t.admin`select p.key from spec_agent_chats c join spec_projects p on p.id = c.project_id where c.id = ${chatId}`) as Array<{ key: string }>)[0]!.key

  return {
    w,
    c,
    A,
    B: c.orgB.id,
    P,
    sctx,
    org,
    call,
    inA,
    actor,
    flip,
    async close(): Promise<void> {
      await collab.close()
      await w.close()
    },
    /** A person makes at most 30 documents an hour. */
    nextHour() {
      w.clock.now += 3_601_000
    },
    async project(): Promise<string> {
      return inA(async (tx) => {
        const project = await createProject(tx, sctx, actor(), { name: 'Shop', key: `OP${(++keys).toString(36).toUpperCase().padStart(3, 'A')}`, description: 'DPH-7', visibility: 'private' })
        for (const who of ['editor', 'viewer', 'commenter'] as const) await putMember(tx, sctx, actor(), project.id, P[who].userId, who)
        await putMember(tx, sctx, actor(), project.id, P.editor2.userId, 'editor')
        return project.id
      })
    },
    async write(documentId: string, markdown: string, kind = 'feature', ref = 'test'): Promise<void> {
      await applyServerChange(A, documentId, { kind: 'suggestions', actorUserId: P.editor.userId, ref }, ({ doc, adapter }) => adapter.applyMarkdown(doc, markdown, kind as never, ref))
    },
    async feature(projectId: string, title: string, markdown?: string, name = `feature-${++names}`): Promise<string> {
      const { id } = good(await call(P.editor, 'POST', `/spec-projects/${projectId}/documents`, { kind: 'feature', name, title }), 201).body
      if (markdown !== undefined) await this.write(id, markdown)
      return id
    },
    /** A spec with this requirements document, linked to these features. */
    async spec(projectId: string, title: string, requirements: string, features: readonly string[] = []) {
      const { spec, documents } = await inA((tx) => createSpec(tx, sctx, actor(), projectId, { name: title, type: 'feature' }))
      const requirementsId = documents.find((d) => d.kind === 'requirements')!.id
      await this.write(requirementsId, requirements, 'requirements')
      if (features.length > 0) good(await call(P.editor, 'PUT', `/specs/${spec.id}/features`, { documentIds: features }))
      return { id: spec.id, slug: spec.slug, requirementsId }
    },
    markdownOf: async (documentId: string) => ((await w.t.admin`select markdown from spec_documents where id = ${documentId}`) as Array<{ markdown: string }>)[0]!.markdown,
    /** A streaming answer in a chat of the Editor, with the skills of the project read. `chatId`: another answer of that chat. */
    async turn(projectId: string, opts: { chatId?: string; who?: Person } = {}): Promise<Turn> {
      const who = opts.who ?? P.editor
      const [chatId, messageId] = [opts.chatId ?? Bun.randomUUIDv7(), Bun.randomUUIDv7()]
      if (opts.chatId) await w.t.admin`update spec_agent_chat_messages set status = 'done', text = 'Here it is.' where chat_id = ${chatId} and status = 'streaming'`
      else await w.t.admin`insert into spec_agent_chats (id, org_id, project_id, user_id) values (${chatId}, ${A}, ${projectId}, ${who.userId})`
      await w.t.admin`
        insert into spec_agent_chat_messages (id, org_id, chat_id, role, status, max_cost_usd, skill_reads) values (${messageId}, ${A}, ${chatId}, 'agent', 'streaming', 0.5,
          (select coalesce(jsonb_object_agg(d.id, d.revision), '{}'::jsonb) from spec_documents d where d.project_id = ${projectId} and d.kind = 'skill' and d.deleted_at is null))`
      const issued = await issueInternalAgentToken(w.t.db, { userId: who.userId, orgId: A, projectId, scopes: ['specs:read', 'specs:write'], ttlSeconds: 900, now: new Date(w.clock.now), turn: { chatId, messageId } })
      return { chatId, messageId, token: issued.accessToken }
    },
    /** Reads these skills in the answer, as the tools ask for before a text is written. */
    async reads(turn: Turn, ...names: string[]): Promise<void> {
      for (const name of names) this.made(await this.tool(turn, 'read_skill', { project: await keyOfChat(turn.chatId), skill: name }))
    },
    async tool(turn: Turn, name: string, args: Record<string, unknown>): Promise<ToolAnswer> {
      const client = new Client({ name: 'nexgile-specs-agent', version: '1' })
      await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { fetch: (url, init) => w.fetch(String(url), init), requestInit: { headers: { Authorization: `Bearer ${turn.token}` } } }))
      try {
        return (await client.callTool({ name, arguments: args })) as ToolAnswer
      } finally {
        await client.close()
      }
    },
    proposals: async (turn: Turn) => ((await w.t.admin`select proposals from spec_agent_chat_messages where id = ${turn.messageId}`) as Array<{ proposals: AgentChatProposal[] | null }>)[0]!.proposals ?? [],
    /** The answer ends and the person presses the button of its first card. */
    async apply(turn: Turn, proposalId = 'p1', body: Record<string, unknown> = {}): Promise<Answer> {
      await w.t.admin`update spec_agent_chat_messages set status = 'done', text = 'Here it is.' where id = ${turn.messageId}`
      return call(P.editor, 'POST', `/agent-chats/${turn.chatId}/messages/${turn.messageId}/apply`, { proposalId, ...body })
    },
    item: async (key: string, who = P.viewer): Promise<WorkItemDetail> => good(await call(who, 'GET', `/work-items/${key}`)).body,
    refused: (out: ToolAnswer): string => {
      expect(out.isError ?? false).toBe(true)
      return out.structuredContent.message as string
    },
    made: (out: ToolAnswer): void => expect([out.isError ?? false, out.isError ? out.content[0]?.text : null]).toEqual([false, null]),
  }
}
export type OnePageWorld = Awaited<ReturnType<typeof onePageWorld>>
