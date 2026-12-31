/**
 * WHL-5: what a long run leaves behind when it ended, as rows of the database: an agent that reads and writes a whole product would take an
 * hour and money. The shop, its handbook and the people are made up.
 */
import { createHash, randomUUID } from 'node:crypto'
import type { AgentChatQuestion } from '@nexgile/platform-client'
import { literal, systemSql } from './chat-turns.ts'
import { uploadFile } from './meeting.ts'
import { seedDocument } from './spec-editor.ts'
import { addProjectMember, clientOf, createProject, specsPaths, type SpecsTeam } from './specs-fixtures.ts'
import { chatWithPages } from './written-pages.ts'

export const KEY = 'SHOP'
export const HANDBOOK = 'Handbook of the shop.md'

export interface Promised {
  /** The rule in one line. */
  says: string
  /** The words of the handbook. */
  quote: string
  under: string
}
export interface Left {
  promises?: readonly Promised[]
  questions?: ReadonlyArray<{ id: string; text: string; options?: readonly string[] }>
  /** Pages, the first ones taken over by somebody. */
  pages?: ReadonlyArray<{ title: string; markdown: string; isTaken?: boolean }>
  /** What the reading of the product found and nobody wrote on. */
  leftOut?: ReadonlyArray<{ why: string; text: string; files: number }>
  state?: 'done' | 'stopped' | 'paused'
  pause?: 'budget' | 'person'
  /** Areas that the run did not come to. */
  waiting?: readonly string[]
  daysAgo?: number
}

export const REFUND: Promised = { says: 'The money for something that came back is paid within 14 days', quote: 'A customer has the money back within 14 days.', under: 'Sending something back' }
export const FINGERPRINT: Promised = { says: 'A fingerprint of a customer is never kept', quote: 'We never store a fingerprint of a customer.', under: 'What we keep' }
export const GIFT: Promised = { says: 'A gift card can be bought in every shop', quote: 'Customers can buy a gift card in every shop.', under: 'Paying' }
export const CANCEL = { id: 'q1', text: 'Who may cancel an order after it was sent?', options: ['Only the support team', 'Nobody'] }
export const INVOICES = { id: 'q2', text: 'How long is an invoice kept?' }
export const BASKET = {
  title: 'Fill the basket',
  isTaken: true,
  markdown: `## Overview

Keeps what somebody wants to buy.

## Requirements

### REQ-BSK-001: Basket

**User story:** As a shopper, I want to keep things, so that I buy them later.

#### Acceptance criteria

1. WHEN a shopper adds a product THEN the shop SHALL keep it for 30 days
2. IF the product is sold out THEN the shop SHALL say so
3. IF the basket holds 100 products THEN the shop SHALL refuse another one
`,
}
export const RETURNS = {
  title: 'Send something back',
  markdown: `## Overview

The money goes back the way it came.

## Requirements

### REQ-RET-001: Sending back

**User story:** As a shopper, I want to send something back, so that I do not pay for it.

#### Acceptance criteria

1. WHEN a parcel comes back THEN the shop SHALL pay the money back
2. IF the parcel is empty THEN the shop SHALL tell the support team
`,
}
export const SHOP: Left = {
  pages: [BASKET, RETURNS],
  promises: [REFUND, FINGERPRINT, GIFT],
  questions: [CANCEL, INVOICES],
  leftOut: [{ why: 'tools', text: 'Scripts that build the shop', files: 7 }],
}

export interface FinishedRun {
  runId: string
  documents: Record<string, string>
}
export interface ReportShop {
  team: SpecsTeam
  projectId: string
  params: { orgId: string; projectId: string }
  handbook: string
  /** The address of the report, of the newest run or of one. */
  page(runId?: string): string
}

export async function reportShop(team: SpecsTeam, people: Record<string, 'editor' | 'commenter' | 'viewer'>): Promise<ReportShop> {
  const project = await createProject(team, { name: 'Outdoor shop', key: KEY, visibility: 'private' })
  for (const [email, role] of Object.entries(people)) await addProjectMember(team, project.id, email, role)
  const params = { orgId: team.orgId, projectId: project.id }
  const text = ['# The shop', ...[REFUND, FINGERPRINT, GIFT].map((p) => `## ${p.under}\n\n${p.quote}`)].join('\n\n')
  const handbook = await uploadFile({ team, params }, HANDBOOK, Buffer.from(`${text}\n`), 'text/markdown')
  return { team, projectId: project.id, params, handbook, page: (runId) => `${specsPaths.project(team.orgSlug, KEY)}/recovery/report${runId ? `?run=${runId}` : ''}` }
}

const slug = (title: string) => title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
/** One statement stays shorter than what a command line may hold. */
const AT_ONCE = 100

export async function putFinishedRun({ team, projectId, params, handbook }: ReportShop, left: Left = SHOP): Promise<FinishedRun> {
  const { pages = [], promises = [], questions = [], leftOut = [], waiting = [], state = 'done', pause, daysAgo = 0 } = left
  const [runId, areaId] = [randomUUID(), randomUUID()]
  const documents: Record<string, string> = {}
  for (const page of pages.filter((p) => p.isTaken)) {
    const { id } = await clientOf(team).call('specs.projectDocs.create', { params, body: { kind: 'feature', name: slug(page.title), title: page.title } })
    await seedDocument(team, id, `# ${page.title}\n\n${page.markdown}`)
    documents[page.title] = id
  }
  const chat = await chatWithPages(team, projectId, team.owner.email, [pages.map(({ title, markdown }) => ({ title, markdown }))], { daysAgo })
  const [org, project, run, area, owner, message] = [team.orgId, projectId, runId, areaId, team.owner.userId, chat.messageIds[0]!].map(literal) as [string, string, string, string, string, string]
  const [at, end] = [`now() - interval '${daysAgo} days' - interval '52 minutes'`, `now() - interval '${daysAgo} days'`]
  const tree = { read: [], leftOut: leftOut.map((l) => ({ ...l, places: [] })), shared: [] }
  const asked = questions.map((q): AgentChatQuestion => (q.options ? { id: q.id, kind: 'choice', text: q.text, options: q.options.map((label, i) => ({ id: 'abcdef'[i]!, label })), recommended: 'a' } : { id: q.id, kind: 'text', text: q.text }) as AgentChatQuestion)
  const isOver = state !== 'paused'
  await systemSql([
    `insert into recovery_runs (id, org_id, project_id, state, pause, files_per_area, budget_usd, spent_usd, created_by, started_by, created_at, updated_at, planned_at, started_at, ended_at, tree, tree_version)
     values (${run}, ${org}, ${project}, '${state}', ${pause ? literal(pause) : 'null'}, 100, 25, 7.8, ${owner}, ${owner}, ${at}, ${end}, ${at}, ${at}, ${isOver ? end : 'null'}, ${literal(JSON.stringify(tree))}::jsonb, 1)`,
    `insert into recovery_areas (id, org_id, project_id, run_id, position, repository_name, name, paths, files, state, commit_sha, documents, started_at, finished_at, created_at, updated_at)
     values (${area}, ${org}, ${project}, ${run}, 1, 'acme/shop', 'The shop', '[{"path":"src/","files":2}]', 2, 'done', repeat('a', 40), ${pages.length}, ${at}, ${end}, ${at}, ${end})`,
    ...waiting.map((name, i) => `insert into recovery_areas (id, org_id, project_id, run_id, position, repository_name, name, paths, files, state, created_at, updated_at)
     values ('${randomUUID()}', ${org}, ${project}, ${run}, ${i + 2}, 'acme/shop', ${literal(name)}, '[{"path":"src/b${i}/","files":3}]', 3, 'waiting', ${at}, ${end})`),
    `insert into recovery_jobs (id, org_id, project_id, run_id, kind, area_id, chat_id, message_id, state, max_cost_usd, lease_until, started_at, finished_at)
     values ('${randomUUID()}', ${org}, ${project}, ${run}, 'area', ${area}, ${literal(chat.chatId)}, ${message}, 'done', 1, ${end}, ${at}, ${end})`,
    `update spec_agent_chat_messages set questions = ${literal(JSON.stringify(asked))}::jsonb where id = ${message}`,
    ...pages.map((p, i) => `insert into recovery_documents (id, org_id, run_id, area_id, kind, name, title, title_key, message_id, proposal_id, document_id)
     values ('${randomUUID()}', ${org}, ${run}, ${area}, 'feature', ${literal(slug(p.title))}, ${literal(p.title)}, ${literal(p.title.toLowerCase())}, ${message}, 'p${i + 1}', ${documents[p.title] ? literal(documents[p.title]!) : 'null'})`),
  ])
  for (let from = 0; from < promises.length; from += AT_ONCE) {
    const rows = promises.slice(from, from + AT_ONCE).map((p, i) => `('${randomUUID()}', ${org}, ${run}, ${area}, ${message}, ${literal(p.says)}, ${literal(handbook)}, 1, ${literal(HANDBOOK)}, array['The shop', ${literal(p.under)}], ${literal(p.quote)}, '${createHash('sha256').update(`${handbook} ${p.quote}`).digest('hex')}', ${at} + interval '${from + i} milliseconds')`)
    await systemSql([`insert into recovery_promises (id, org_id, run_id, area_id, message_id, says, file_id, file_version, label, heading_path, quote, quote_key, created_at) values ${rows.join(', ')}`])
  }
  return { runId, documents }
}
