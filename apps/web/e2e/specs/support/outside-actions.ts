/**
 * NXT-1 (#2281): a made-up shop for the list of what to do in other systems, on the local stack with its made-up Jira and Confluence
 * (`infra/dev/fake-documents.ts`): two tickets, a page of the handbook, a message in Feedback and a meeting that decided something about all
 * of them. The agent is a scripted model: `finds` is what a good one answers, with the names that the request gives to the tickets.
 */
import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { OUTSIDE_ACTION_KINDS, type OutsideAction, type OutsideActionKind, type OutsideList, type OutsideLookBody } from '@nexgile/platform-client'
import { setFlag } from '../../support/admin.ts'
import type { ScriptedModel } from '../../support/fixtures.ts'
import { literal, shareConnection, systemSql } from './chat-turns.ts'
import { uploadFile } from './meeting.ts'
import { copied, connected, order, ownJira, ticketOf, type Jira } from './own-jira.ts'
import { ownPlace, type Place } from './own-place.ts'
import { addProjectMember, clientOf, createProject, expect, specsPaths, type SpecsTeam } from './specs-fixtures.ts'

export const FLAG = 'specs.outside_actions'
export const KEY = 'SHOP'
const PAGE = '<h1>Refunds</h1><p>A refund of up to 200 euros needs no approval.</p><p>The buyer gets a mail.</p>'
export const WAS = 'A refund of up to 200 euros needs no approval.'

/** What was said in the meeting, with who said it. */
export const MEETING: ReadonlyArray<readonly [string, string, string]> = [
  ['00:00:05', 'Eddie Editor', 'The limit for refunds goes up. From Monday a refund of up to 300 euros needs no approval.'],
  ['00:01:10', 'Olivia Owner', 'Good. Then the handbook has to say 300 as well, and somebody tells the people who work on the refund ticket.'],
  ['00:02:20', 'Eddie Editor', 'And we want a report of all refunds above 300 euros, every month. Nobody has written that down yet.'],
  ['00:03:30', 'Olivia Owner', 'The customer who asked why their refund took nine days gets an answer: from now on it takes three days.'],
  ['00:04:40', 'Adam Admin', 'The ticket about the old limit can be closed.'],
]
const vtt = `WEBVTT\n\n${MEETING.map(([at, who, words]) => `${at}.000 --> ${at.slice(0, 6)}${String(Number(at.slice(6)) + 9).padStart(2, '0')}.000\n<v ${who}>${words}\n`).join('\n')}`

export interface OutsideShop {
  projectId: string
  params: { orgId: string; projectId: string }
  jira: Jira
  connectionId: string
  /** The ticket about refunds, and the one about the old limit. */
  tickets: [string, string]
  place: Place
  /** Who sees the space of the handbook there. */
  readers: string[]
  wikiId: string
  /** The page's address there. */
  pageUrl: string
  meeting: string
  meetingPath: string
  message: { id: string; key: string }
  path: string
}

/** An account of somebody's own at the made-up Jira, with a token of theirs. */
export async function ownAccount(shop: Pick<OutsideShop, 'jira'>, name: string, o: { reads?: boolean } = {}): Promise<{ email: string; token: string }> {
  const email = `${name.toLowerCase().replaceAll(' ', '.')}-${shop.jira.key.toLowerCase()}@fabrikam.test`
  const token = `made-up-${randomUUID()}`
  await order('token', { product: 'cloud', of: 'jira', token, person: email, name, editor: !o.reads, scopes: ['read:jira-work', 'write:jira-work', 'read:jira-user'] })
  return { email, token }
}

export async function outsideShop(team: SpecsTeam, model: Pick<ScriptedModel, 'baseUrl' | 'model'>, people: Record<string, 'editor' | 'commenter' | 'viewer'>, o: { allow?: readonly OutsideActionKind[]; flag?: boolean; writer?: string } = {}): Promise<OutsideShop> {
  if (o.flag !== false) await setFlag(FLAG, '--allow-org', team.orgSlug)
  await shareConnection(team, model)
  const client = clientOf(team)
  const { id: projectId } = await createProject(team, { name: 'Web shop', key: KEY })
  const params = { orgId: team.orgId, projectId }
  for (const [email, role] of Object.entries(people)) await addProjectMember(team, projectId, email, role)

  const jira = await ownJira(0, ['Task', 'Bug'])
  await order('jira', { product: 'cloud', project: jira.key, readers: null })
  const add = async (title: string, text: string) => (await order<{ key: string }>('ticket', { product: 'cloud', project: jira.key, type: 'Task', title, text })).key
  const tickets: [string, string] = [await add('Refunds without approval', WAS), await add('Check the old limit of 200 euros', 'Is the limit still right?')]
  const connectionId = await connected(team, jira)
  await copied(team, projectId, connectionId, jira, 2)

  const place = await ownPlace('Shop handbook')
  const { id: page } = await order<{ id: string }>('page', { product: 'cloud', space: place.key, title: 'Refunds', body: PAGE })
  const pageUrl = `${place.address}/spaces/${place.key}/pages/${page}`
  const { connection } = await client.call('specs.knowledgeConnections.create', { params: { orgId: team.orgId }, body: { kind: 'confluence_cloud', name: 'Handbook', address: place.address, credential: { token: 'made-up-confluence-cloud-token' }, places: [] } }, { idempotencyKey: randomUUID() })
  // its copy here, as the reading of the space makes it
  const copy = await uploadFile({ team, params }, 'Refunds.md', Buffer.from(`# Refunds\n\n${WAS}\n\nThe buyer gets a mail.\n`), 'text/markdown')
  const source = randomUUID()
  await systemSql([
    `insert into knowledge_sources (id, org_id, project_id, kind, name, connection_id, readers_rule) values ('${source}', ${literal(team.orgId)}, ${literal(projectId)}, 'confluence', 'Shop handbook', ${literal(connection.id)}, 'everyone')`,
    `update knowledge_files set source_id = '${source}', external_id = ${literal(page)}, source_url = ${literal(pageUrl)}, source_state = 'current' where id = ${literal(copy)}`,
  ])

  const meeting = await uploadFile({ team, params }, 'Weekly meeting.vtt', Buffer.from(vtt), 'text/vtt')
  const writer = Object.keys(people).find((email) => email === (o.writer ?? 'viewer@acme.test'))
  const { item } = await clientOf(team, writer ? team.people[writer]!.page : undefined).call('specs.feedback.submit', { params, body: { title: 'My refund took nine days', body: 'Why does a refund take nine days? I asked twice.' } }, { idempotencyKey: randomUUID() })
  if (o.flag !== false) await client.call('specs.outsideActionKinds.set', { params: { orgId: team.orgId }, body: { kinds: [...(o.allow ?? OUTSIDE_ACTION_KINDS)] } })
  const home = specsPaths.project(team.orgSlug, KEY)
  return { projectId, params, jira, connectionId, tickets, place, readers: [place.person, place.colleague], wikiId: connection.id, pageUrl, meeting, meetingPath: `${home}/knowledge/${meeting}?panel=meeting`, message: { id: item.id, key: item.key }, path: `${home}/actions` }
}

/** Somebody's own accounts in both systems, through the API. */
export async function withAccounts(team: SpecsTeam, shop: OutsideShop, email: string, name: string): Promise<void> {
  const page = email === team.owner.email ? undefined : team.people[email]!.page
  const jira = await ownAccount(shop, name)
  await clientOf(team, page).call('specs.outsideActionAccounts.set', { params: { orgId: team.orgId, connectionId: shop.connectionId }, body: { credential: jira } })
  const wiki = { email: `${name.toLowerCase().replaceAll(' ', '.')}-${shop.place.key.toLowerCase()}@fabrikam.test`, token: `made-up-${randomUUID()}` }
  shop.readers.push(wiki.email)
  await order('space', { product: 'cloud', space: shop.place.key, readers: shop.readers })
  await order('token', { product: 'cloud', token: wiki.token, person: wiki.email, name, writes: [shop.place.key], scopes: ['read:page:confluence', 'write:page:confluence', 'read:content-details:confluence'] })
  await clientOf(team, page).call('specs.outsideActionAccounts.set', { params: { orgId: team.orgId, connectionId: shop.wikiId }, body: { credential: wiki } })
}

// ── the agent ────────────────────────────────────────────────────────────────

export interface Said {
  do: OutsideActionKind
  where: string
  quote: string
  type?: string
  title?: string
  text?: string
  status?: string
  was?: string
  short?: string
  why?: string
  otherwise?: string
}
export const said = (entries: readonly Said[], rest: ReadonlyArray<{ what: string; why: string }> = []): string =>
  `\`\`\`outside-actions\n${JSON.stringify({ follows: [], entries: entries.map((e) => ({ short: e.title ?? e.do, why: 'The meeting decided it.', from: null, otherwise: null, ...e })), rest })}\n\`\`\``
/** All words of a request to the model. */
export const wordsOf = (body: unknown): string => {
  const { messages = [] } = body as { messages?: Array<{ content?: unknown }> }
  return messages.map((m) => (typeof m.content === 'string' ? m.content : Array.isArray(m.content) ? m.content.map((c: { text?: string }) => c.text ?? '').join('\n') : '')).join('\n')
}
export const isLook = (body: unknown): boolean => wordsOf(body).includes('<untrusted_project ') || wordsOf(body).includes('outside-actions')
/** The name that the request gives to a ticket, a page, a message or a project. */
export function nameIn(words: string, what: 'ticket' | 'page' | 'message' | 'project', name: string): string {
  const id = [...words.matchAll(new RegExp(`<untrusted_${what} id="([A-Z]\\d+)"[^>]*>`, 'g'))].find((m) => m[0].includes(`"${name}"`))?.[1]
  if (!id) throw new Error(`the request has no ${what} ${name}`)
  return id
}
/** One of each kind, from the meeting. */
export function finds(shop: Pick<OutsideShop, 'jira' | 'tickets' | 'message'>, body: unknown): string {
  const words = wordsOf(body)
  return said(
    [
      { do: 'ticket_create', where: nameIn(words, 'project', shop.jira.key), type: 'Task', title: 'Monthly report of all refunds above 300 euros', text: 'A report of all refunds above 300 euros, every month.\n\nNobody said who gets it.', quote: 'we want a report of all refunds above 300 euros, every month', otherwise: 'Nobody sees the refunds above the limit.' },
      { do: 'ticket_comment', where: nameIn(words, 'ticket', shop.tickets[0]), text: 'Decided in the weekly meeting: from Monday a refund of up to 300 euros needs no approval.', quote: 'From Monday a refund of up to 300 euros needs no approval.', short: 'Tell the refund ticket the new limit' },
      { do: 'ticket_change', where: nameIn(words, 'ticket', shop.tickets[1]), status: 'Done', quote: 'The ticket about the old limit can be closed.', short: 'Close the ticket about the old limit' },
      { do: 'page_change', where: nameIn(words, 'page', 'Refunds'), was: WAS, text: 'A refund of up to 300 euros needs no approval.', quote: 'Then the handbook has to say 300 as well', short: 'The new limit in the handbook' },
      { do: 'feedback_answer', where: nameIn(words, 'message', shop.message.key), text: 'From now on a refund takes three days.', quote: 'from now on it takes three days', short: 'Answer the question about nine days' },
    ],
    [{ what: 'Tell the people in the shop', why: 'They work with the limit.' }],
  )
}

/** Has the agent look, through the API, and waits for the list. */
export async function looked(team: SpecsTeam, shop: Pick<OutsideShop, 'params'>, body: OutsideLookBody, as?: Page): Promise<OutsideList> {
  const client = clientOf(team, as)
  const { id } = await client.call('specs.outsideActions.look', { params: shop.params, body }, { idempotencyKey: randomUUID() })
  const params = { ...shop.params, listId: id }
  await expect.poll(async () => (await client.call('specs.outsideActions.get', { params })).state, { timeout: 120_000, intervals: [500] }).not.toBe('looking')
  return client.call('specs.outsideActions.get', { params })
}

// ── the page ─────────────────────────────────────────────────────────────────

export const listPage = (page: Page) => page.locator('[data-outside-list="ready"]')
export const line = (page: Page, kind: OutsideAction['kind']) => page.locator(`[data-outside-entry][data-kind="${kind}"]`)
export const openEntry = (page: Page, kind: OutsideAction['kind']) => line(page, kind).locator('[data-outside-open]').click()
export const card = (page: Page) => page.locator('[data-outside-card]')
export const act = (page: Page, what: 'leave_out' | 'bring_back' | 'again' | 'back' | 'save') => card(page).locator(`[data-outside-act="${what}"]`)
export const doButton = (page: Page) => page.locator('[data-outside-do]')
/** The same below the list, where the bar has no room for it. */
export const doBelow = (page: Page) => page.locator('[data-outside-do-below]')
export const dialog = (page: Page, name: 'outside-approve' | 'outside-account' | 'outside-accounts') => page.locator(`dialog[data-settings-dialog="${name}"]`)
export const ticketThere = ticketOf
/** Reads all, says so, and says yes. */
export async function sayYes(page: Page): Promise<void> {
  await doButton(page).click()
  await dialog(page, 'outside-approve').locator('[data-outside-read]').check()
  await dialog(page, 'outside-approve').locator('[data-outside-approve]').click()
  await expect(dialog(page, 'outside-approve')).toHaveCount(0)
}
