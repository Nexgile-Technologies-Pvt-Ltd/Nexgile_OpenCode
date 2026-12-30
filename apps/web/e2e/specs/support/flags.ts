/**
 * SOU-2: a made-up shop whose pages an agent wrote with flags: the handbook and the code say different things about when an order can still be
 * cancelled. The agent is played by the test, which calls the real tools with the token of an answer.
 */
import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import type { SpecCommentThread } from '@nexgile/platform-client'
import { uploadFile } from './meeting.ts'
import { finishWith } from './chat-turns.ts'
import { seedDocument } from './spec-editor.ts'
import { addProjectMember, clientOf, createProject, expect, specsPaths, userIdOf, type SpecsTeam } from './specs-fixtures.ts'
import { askedChat, callTool, turnClient, turnToken } from './turn-tools.ts'

export const KEY = 'FLG'
export const HANDBOOK = 'Handbook.md'
export const UNTIL_SHIPPED = 'A customer may cancel an order until it is shipped.'
const HANDBOOK_TEXT = `# Orders\n\n## Cancelling\n\n${UNTIL_SHIPPED}\n\n## Refunds\n\nThe money is back within 14 days.\n`

export const REFUSED = 'IF the order is paid, THEN the shop SHALL refuse and say why.'
export const PAGE = `## Overview

A customer who changed their mind stops an order before it is on its way.

## Requirements

- REQ-CAN-001: WHEN the customer cancels an order that waits for stock, THE shop SHALL set it to Cancelled.
- REQ-CAN-002: ${REFUSED}
- REQ-CAN-003: WHEN an order is cancelled, THE shop SHALL tell each partner who asked for it.
- REQ-CAN-004: THE shop SHALL keep the reason of the customer.
`

export interface Flag {
  at: string
  kind: string
  says: string
  question: string
  quote?: string
  wrote?: string
  other?: Record<string, unknown>
  answers?: ReadonlyArray<Record<string, unknown>>
  recommended?: number
}
/** The handbook against the page, with the answers of the two sides. */
export const handbookFlag = (fileId: string, at = 'REQ-CAN-002', quote = 'paid'): Flag => ({
  at,
  kind: 'contradicts',
  quote,
  says: 'The handbook allows it "until it is shipped".',
  wrote: 'What the code does today.',
  question: 'Is "refused after payment" what you want, or a bug that customers complain about?',
  other: { fileId, quote: UNTIL_SHIPPED },
  answers: [
    { title: 'The code is right', change: 'keep', pro: 'Nothing changes' },
    { title: 'The handbook is right', change: 'replace', text: 'shipped', con: 'The shop has to change' },
  ],
  recommended: 1,
})
export const REASON_FLAG: Flag = {
  at: 'REQ-CAN-004',
  kind: 'unclear',
  quote: 'keep the reason of the customer',
  says: 'Nobody says for how long.',
  question: 'For how long is the reason kept?',
  answers: [
    { title: 'For two years', change: 'replace', text: 'keep the reason of the customer for two years' },
    { title: 'As long as the order', change: 'replace', text: 'keep the reason of the customer as long as the order' },
  ],
}
export const PARTNER_FLAG: Flag = { at: 'REQ-CAN-003', kind: 'missing', says: 'Nothing says what happens when a partner cannot be told.', question: 'What happens when the message to a partner fails?' }

export interface FlagsShop {
  team: SpecsTeam
  projectId: string
  params: { orgId: string; projectId: string }
  handbook: string
  /** Where the page of a feature is. */
  pageOf(name: string): string
}

export async function flagsShop(team: SpecsTeam, people: Record<string, 'editor' | 'commenter' | 'viewer'>): Promise<FlagsShop> {
  const project = await createProject(team, { name: 'The shop', key: KEY, visibility: 'private' })
  for (const [email, role] of Object.entries(people)) await addProjectMember(team, project.id, email, role)
  const params = { orgId: team.orgId, projectId: project.id }
  const handbook = await uploadFile({ team, params }, HANDBOOK, Buffer.from(HANDBOOK_TEXT), 'text/markdown')
  return { team, projectId: project.id, params, handbook, pageOf: (name) => `${specsPaths.project(team.orgSlug, KEY)}/features/${name}` }
}

/** An answer of `email`'s chat that read the writing rules and the handbook; `write` calls the tools, and the answer ends. */
export async function answered({ team, projectId, handbook }: FlagsShop, email: string, write: (call: (name: string, args: Record<string, unknown>) => Promise<string>) => Promise<void>): Promise<string> {
  const turn = await askedChat(team, email, projectId, 'Write the page')
  const mcp = await turnClient(await turnToken({ userId: userIdOf(team, email), orgId: team.orgId, projectId, ...turn }))
  try {
    for (const skill of ['requirements-writing-rules', 'design-writing-rules']) expect((await callTool(mcp, 'read_skill', { project: KEY, skill })).isError).toBeFalsy()
    expect((await callTool(mcp, 'read_knowledge_file', { fileId: handbook })).isError).toBeFalsy()
    await write(async (name, args) => {
      const answer = (await callTool(mcp, name, args)) as { isError?: boolean; content?: Array<{ text?: string }> }
      expect(answer.isError, answer.content?.[0]?.text).toBeFalsy()
      return answer.content?.[0]?.text ?? ''
    })
  } finally {
    await mcp.close()
  }
  await finishWith(turn.chatId, 'I wrote the page.', {})
  return turn.chatId
}

export const propose = (shop: FlagsShop, email: string, title: string, markdown: string, flags: readonly Flag[]): Promise<string> =>
  answered(shop, email, async (call) => void (await call('propose_document', { type: 'feature', title, summary: 'From the code', markdown, flags })))

export const chatPath = (shop: FlagsShop, chatId: string) => `${specsPaths.project(shop.team.orgSlug, KEY)}/ask?chat=${chatId}`

/** A feature page with `flags`, made as the person's press on Create makes it. */
export async function flaggedPage(shop: FlagsShop, email: string, title: string, markdown: string, flags: readonly Flag[]): Promise<{ documentId: string; name: string }> {
  const chatId = await propose(shop, email, title, markdown, flags)
  const client = clientOf(shop.team, shop.team.people[email]!)
  const { messages } = await client.call('specs.agentChats.get', { params: { orgId: shop.team.orgId, chatId } })
  const answer = messages.findLast((m) => m.role === 'agent')!
  const { message } = await client.call('specs.agentChats.apply', { params: { orgId: shop.team.orgId, chatId, messageId: answer.id }, body: { proposalId: answer.proposals[0]!.id } }, { idempotencyKey: randomUUID() })
  const made = message.proposals[0]!.applied!
  expect(made.flags).toEqual({ made: flags.length, known: 0, waiting: 0 })
  return { documentId: made.created!.id, name: made.created!.name! }
}

/** A page that a person wrote. */
export async function ownPage(shop: FlagsShop, title: string, name: string, markdown: string): Promise<string> {
  const { id } = await clientOf(shop.team).call('specs.projectDocs.create', { params: shop.params, body: { kind: 'feature', name, title } })
  await seedDocument(shop.team, id, `# ${title}\n\n${markdown}`)
  return id
}

export const threadsOf = async (shop: FlagsShop, documentId: string): Promise<SpecCommentThread[]> =>
  (await clientOf(shop.team).call('specs.comments.listThreads', { params: { orgId: shop.team.orgId, documentId }, query: { status: 'all' } })).items

export const rows = (page: Page) => page.locator('[data-spec-editor-content] [data-flag-row]')
