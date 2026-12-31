/**
 * BIG-2: a chat whose answer proposes pages, as the agent leaves it when a turn is over (the rows are written with the stack's own database
 * login, so no model is needed), and the open points that some of them rest on. The shop is made up.
 */
import { randomUUID } from 'node:crypto'
import { expect, type Page } from '@playwright/test'
import type { AgentChatProposal } from '@nexgile/platform-client'
import { literal, systemSql } from './chat-turns.ts'
import { userIdOf, type SpecsTeam } from './specs-fixtures.ts'

type DocumentProposal = Extract<AgentChatProposal, { kind: 'document' }>
/** What a test says of a page; the rest is that of a feature. */
export type Written = Pick<DocumentProposal, 'title' | 'markdown'> & Partial<Omit<DocumentProposal, 'id' | 'kind' | 'applied'>> & {
  /** What its places rest on, as a turn stores it. */
  sources?: ReadonlyArray<Record<string, unknown>>
}

export interface WrittenChat {
  chatId: string
  messageIds: string[]
}

const slug = (title: string) => title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60)

/** What a command line may hold is about 128 KB: statements go in parts, and a long text in pieces. */
const PIECE = 40_000
async function inParts(statements: readonly string[]): Promise<void> {
  let part: string[] = []
  for (const statement of statements) {
    if (part.length > 0 && part.join('').length + statement.length > PIECE) {
      await systemSql(part)
      part = []
    }
    part.push(statement)
  }
  if (part.length > 0) await systemSql(part)
}

/** A chat of `person` with one answer for each list of pages (at most 20 in one). */
export async function chatWithPages(team: SpecsTeam, projectId: string, person: string, answers: ReadonlyArray<readonly Written[]>, options: { title?: string; status?: 'done' | 'streaming'; daysAgo?: number } = {}): Promise<WrittenChat> {
  const { title = 'Write the pages of the shop', status = 'done', daysAgo = 0 } = options
  const chatId = randomUUID()
  const at = `now() - interval '${daysAgo} days'`
  const userId = userIdOf(team, person)
  const statements = [`insert into spec_agent_chats (id, org_id, project_id, user_id, title, created_at, updated_at) values ('${chatId}', '${team.orgId}', '${projectId}', '${userId}', ${literal(title)}, ${at}, ${at})`]
  const messageIds: string[] = []
  for (const [a, pages] of answers.entries()) {
    const messageId = randomUUID()
    messageIds.push(messageId)
    const proposals = pages.map(({ sources = [], ...page }, i) => {
      const count = (is: (source: Record<string, unknown>) => boolean) => sources.filter(is).length
      const [sourceCount, concludedCount] = [count((s) => !('concluded' in s) && !('code' in s)), count((s) => 'concluded' in s)]
      return {
        id: `p${i + 1}`,
        kind: 'document',
        summary: `The page ${page.title}`.slice(0, 200),
        documentType: 'feature',
        name: slug(page.title) || `page-${a}-${i}`,
        specType: null,
        flow: null,
        scope: null,
        ...page,
        markdown: page.markdown.slice(0, PIECE),
        ...(sources.length > 0 ? { sources } : {}),
        ...(sourceCount > 0 ? { sourceCount } : {}),
        ...(concludedCount > 0 ? { concludedCount } : {}),
        applied: null,
      }
    })
    statements.push(
      `insert into spec_agent_chat_messages (id, org_id, chat_id, role, text, status, proposals, max_cost_usd, cost_usd, created_at, finished_at)
       values ('${messageId}', '${team.orgId}', '${chatId}', 'agent', 'Here are the pages.', '${status}', ${literal(JSON.stringify(proposals))}::jsonb, 1, 0.1, ${at} + interval '${a} seconds', ${status === 'done' ? at : 'null'})`,
    )
    for (const [i, { markdown }] of pages.entries()) {
      for (let from = PIECE; from < markdown.length; from += PIECE) {
        const path = `{${i},markdown}`
        statements.push(`update spec_agent_chat_messages set proposals = jsonb_set(proposals, '${path}', to_jsonb((proposals #>> '${path}') || ${literal(markdown.slice(from, from + PIECE))})) where id = '${messageId}'`)
      }
    }
  }
  await inParts(statements)
  return { chatId, messageIds }
}

/** A long run that wrote these pages of a chat in one area, and waits for somebody to go on with it. */
export async function runOfPages(team: SpecsTeam, projectId: string, chat: WrittenChat, titles: readonly string[], area = 'The shop'): Promise<{ runId: string; areaId: string }> {
  const [runId, areaId] = [randomUUID(), randomUUID()]
  const documents = titles.map((title, i) => `('${randomUUID()}', '${team.orgId}', '${runId}', '${areaId}', 'feature', ${literal(slug(title))}, ${literal(title)}, ${literal(title.toLowerCase())}, '${chat.messageIds[0]}', 'p${i + 1}')`)
  await systemSql([
    `insert into recovery_runs (id, org_id, project_id, state, pause, files_per_area, budget_usd, created_by, started_by, created_at, updated_at, planned_at, started_at)
     values ('${runId}', '${team.orgId}', '${projectId}', 'paused', 'person', 100, 25, '${team.owner.userId}', '${team.owner.userId}', now(), now(), now(), now())`,
    `insert into recovery_areas (id, org_id, project_id, run_id, position, repository_name, name, paths, files, state, commit_sha, documents, started_at, finished_at, created_at, updated_at)
     values ('${areaId}', '${team.orgId}', '${projectId}', '${runId}', 1, 'acme/shop', ${literal(area)}, '[{"path":"src/","files":2}]', 2, 'done', repeat('a', 40), ${titles.length}, now(), now(), now(), now())`,
    `insert into recovery_jobs (id, org_id, project_id, run_id, kind, area_id, chat_id, message_id, state, max_cost_usd, lease_until, finished_at)
     values ('${randomUUID()}', '${team.orgId}', '${projectId}', '${runId}', 'area', '${areaId}', '${chat.chatId}', '${chat.messageIds[0]}', 'done', 1, now(), now())`,
    `insert into recovery_documents (id, org_id, run_id, area_id, kind, name, title, title_key, message_id, proposal_id) values ${documents.join(', ')}`,
  ])
  return { runId, areaId }
}

/** The caret at the end of a paragraph of a page that is open to be read, and these words written there. */
export async function writeAfter(page: Page, after: string, words: string): Promise<void> {
  const paragraph = page.locator('[data-written-page]').getByText(after).first()
  await paragraph.click()
  // (End goes to the end of a line, and a paragraph has several of them)
  await paragraph.evaluate((el) => getSelection()!.collapse(el, el.childNodes.length))
  await page.keyboard.type(words)
  await expect(page.locator('[data-page-own]')).toBeVisible()
}

/** An open point of the project, as the name that a page names it with. */
export async function openPoint(team: SpecsTeam, projectId: string, number: number, kind: 'contradiction' | 'assumption', title: string): Promise<string> {
  await systemSql([`insert into open_points (id, org_id, project_id, number, kind, state, title, source, created_by) values ('${randomUUID()}', '${team.orgId}', '${projectId}', ${number}, '${kind}', 'open', ${literal(title)}, 'person', '${userIdOf(team, 'owner@acme.test')}')`])
  return `OP-${number}`
}

export const CANCEL = `## Overview

A customer cancels an order that they do not want any more. The money goes back the way it came.

| Who | How often | What they need |
| --- | --- | --- |
| Customer | 1,900 a month | One press, and the money back |
| Service desk | 40 a month | The reason, and who cancelled |

## Requirements

### REQ-CAN-001: Cancel an order

As a customer I cancel an order, so that I do not pay for what I do not need.

#### Acceptance Criteria

1. WHEN a customer presses Cancel for an order that is not shipped THE SYSTEM SHALL cancel the order.
2. IF the order is shipped THEN THE SYSTEM SHALL refuse and offer a return.
3. WHILE the grace period of 30 minutes runs THE SYSTEM SHALL cancel without asking for a reason.

### REQ-CAN-002: Give the money back

#### Acceptance Criteria

1. WHEN an order is cancelled THE SYSTEM SHALL return the whole amount within 5 days.
2. THE SYSTEM SHALL tell the customer by email how much comes back, and when.

## How it works

\`\`\`mermaid
flowchart LR
  A[Order] --> B{Shipped?}
  B -->|no| C[Cancelled]
  B -->|yes| D[Return]
\`\`\`

See also [Pay for an order](pay-for-an-order.md) and [the handbook](https://handbook.example.test/orders).

## Not part of this

Returns of single items.
`

/** A page with one requirement and two criteria. */
export const small = (key: string, what: string): string => `## Overview\n\n${what}\n\n## Requirements\n\n### REQ-${key}-001: ${what}\n\n#### Acceptance Criteria\n\n1. WHEN a customer asks for it THE SYSTEM SHALL answer within 2 seconds.\n2. IF it fails THEN THE SYSTEM SHALL say why.\n`

/** The pages of the shop: three with a flag, the rest without. The points must be there (\`openPoint\`). */
export function shopPages(against: string, unclear: string): Written[] {
  const shipped = { anchor: 'REQ-CAN-001', anchorText: 'Cancel an order' }
  return [
    { title: 'Ordering', name: 'ordering', markdown: '## Overview\n\nEverything from the basket to the parcel.\n' },
    {
      title: 'Cancel an order',
      name: 'cancel-an-order',
      parent: 'ordering',
      markdown: CANCEL,
      sources: [
        { ...shipped, point: against },
        { anchor: 'REQ-CAN-002', anchorText: 'Give the money back', concluded: 'The refund is made by a nightly job that nobody described.' },
      ],
    },
    { title: 'Pay for an order', name: 'pay-for-an-order', parent: 'ordering', markdown: small('PAY', 'Pay for an order by card or on account') },
    { title: 'Basket', name: 'basket', parent: 'ordering', markdown: small('BAS', 'Keep a basket for a guest'), sources: [{ anchor: 'REQ-BAS-001', anchorText: 'Keep a basket for a guest', point: unclear }] },
    { title: 'Grace period', name: 'grace-period', parent: 'ordering', markdown: `${small('GRA', 'Change an order for 30 minutes')}\n## Who may change it\n\n## Limits\n\n30 minutes.\n` },
    { title: 'Catalogue and search', name: 'catalogue-and-search', markdown: small('CAT', 'Find an item by its words') },
    { title: 'Register and sign in', name: 'register-and-sign-in', markdown: small('REG', 'Sign in with an email address') },
    { title: 'Ordering service', name: 'ordering-service', documentType: 'system_design', scope: 'service', markdown: '## Billing\n\nThe service that keeps the orders.\n\n## Data\n\n| Table | Holds |\n| --- | --- |\n| orders | one row for each order |\n' },
  ]
}
