/**
 * CTL-7 (#2387): the made-up ticket desk (`infra/dev/fake-oauth-mcp/tickets.ts`) where each person sees their own tickets, as a source that people sign in to
 * with their own account. One desk answers every test that runs, so a test asks with a word of its own (`cueOf`) and finds its calls by that word.
 */
import { expect, type BrowserContext, type Page } from '@playwright/test'
import { randomBytes } from 'node:crypto'
import type { PersonSourceMode, Workspace } from '@nexgile/platform-client'
import { autoModeVerdict, lastMessageRole, lastUserText, messageText, offeredToolName } from '../../../electron/e2e/support/fake-llm-server.ts'
import type { DeskEntry, DeskPerson } from '../../../../infra/dev/fake-oauth-mcp/tickets.ts'
import { setFlag } from './admin.ts'
import type { StartScriptedModel, TestOrg } from './fixtures.ts'
import { rescueCutLoads } from './load.ts'
import { signInAs } from './people.ts'
import { askedBy, hasTools } from './scripted.ts'
import { FAKE_OAUTH_HOST, type Rpc } from './sources.ts'
import { stack } from './stack.ts'
import { asOwner } from './workspace.ts'

const PORT = process.env.NEXGILE_DEV_OAUTH_MCP_PORT || '4130'
export const DESK_MCP = `http://${FAKE_OAUTH_HOST}:${PORT}/tickets/mcp`
export const DESK_API = `http://${FAKE_OAUTH_HOST}:${PORT}/tickets/api/`
/** The desk's page to sign in, as a browser on this machine knows it. */
export const DESK_PAGE = `http://localhost:${PORT}`
export const OWN_SIGN_INS = 'cloud.personal_sign_ins'
export const DESK_NAME = 'Ticket desk'

export async function turnOwnSignInsOn(org: Pick<TestOrg, 'id' | 'slug'> & Partial<TestOrg>, isOn = true): Promise<void> {
  await setFlag(OWN_SIGN_INS, isOn ? '--allow-org' : '--remove-allow-org', org.slug)
  await expect.poll(async () => (await asOwner(org as TestOrg, (c) => c.call('flags.org', { params: { orgId: org.id } }))).flags[OWN_SIGN_INS], { timeout: 30_000 }).toBe(isOn)
}

/** What the desk's own record says about the calls with this word: who asked, and how. */
export async function deskRecord(word: string): Promise<DeskEntry[]> {
  const { record } = await (await fetch(`${stack.fakeOauthMcp}/tickets/record`)).json() as { record: DeskEntry[] }
  return record.filter(({ input }) => JSON.stringify(input).includes(word))
}
export const askedAs = async (word: string): Promise<DeskPerson[]> => (await deskRecord(word)).map(({ person }) => person)

export const cueOf = (): string => `lamp${randomBytes(5).toString('hex')}`

/** The desk as a source of the workspace; resolves to its slug. */
export async function addDesk(rpc: Rpc, engine: string, options: { name?: string; kind?: 'mcp' | 'api' } = {}): Promise<string> {
  const name = options.name ?? DESK_NAME
  const of = options.kind === 'api'
    ? { type: 'api', provider: 'made-up-desk', api: { baseUrl: DESK_API, authType: 'bearer', testEndpoint: { method: 'GET', path: 'me' } } }
    : { type: 'mcp', provider: 'made-up-desk', mcp: { transport: 'http', url: DESK_MCP, authType: 'oauth' } }
  return (await rpc.call<{ slug: string }>('sources:create', engine, { name, ...of })).slug
}

/** As the owner does on the page of the source, without the page: tests of the page press its buttons. Resolves to the id of what was chosen. */
export async function chooseWhose(org: TestOrg, workspace: Pick<Workspace, 'id'>, slug: string, mode: PersonSourceMode, unattended = false): Promise<string> {
  return asOwner(org, async (c) => {
    const params = { orgId: org.id, workspaceId: workspace.id, slug }
    // a source that was made just now: its workspace tells the platform of it within a moment
    await expect.poll(async () => (await c.call('personSources.ofWorkspace', { params })).source?.slug, { timeout: 60_000 }).toBe(slug)
    const { source } = await c.call('personSources.ofWorkspace', { params })
    return (await c.call('personSources.choose', { params, body: { mode, unattended, version: source!.source?.version ?? null } })).source.source!.id
  })
}

/** On the desk's page, says who one is there; null: does not allow it. */
export async function saysWho(desk: Page, person: string | null): Promise<void> {
  await desk.waitForURL((url) => url.pathname === '/tickets/login/authorize', { timeout: 60_000 })
  await desk.getByRole('link', { name: person === null ? 'Do not allow it' : `(${person})` }).click()
}

/** Presses the button and signs in there in the window that opens. */
export async function signInThere(page: Page, press: () => Promise<unknown>, person: string | null): Promise<void> {
  const opens = page.waitForEvent('popup')
  await press()
  await saysWho(await opens, person)
}

/** A person in a browser of their own. */
export async function openAs(newContext: () => Promise<BrowserContext>, email: string, at: string): Promise<{ context: BrowserContext; page: Page; userId: string }> {
  const context = await newContext()
  const page = await context.newPage()
  rescueCutLoads(page)
  await page.setViewportSize({ width: 1280, height: 900 })
  const { id } = await signInAs(page, email, at)
  return { context, page, userId: id }
}

/**
 * The model of a chat: on `DESK <word>` it asks the desk with that word, as a model does that reads what the app tells it. Without the tools of the desk
 * it asks for the sign-in; when it hears that the person signed in, it asks the desk; when it hears that it goes on without, it says so.
 */
export function deskModel(scriptedModel: StartScriptedModel, options: { tool?: RegExp; args?(word: string): Record<string, unknown>; slug?(): string } = {}) {
  const { tool = /find_tickets$/, args = (words) => ({ words }), slug = () => 'ticket-desk' } = options
  return scriptedModel((body) => {
    const who = askedBy(body)
    if (who === 'reviewer') return { content: autoModeVerdict('allow') }
    if (who === 'coordinator') return { content: 'NO_REPLY' }
    if (!hasTools(body)) return undefined
    const texts = (body.messages as Array<{ role?: string }>).filter(({ role }) => role === 'user').map(messageText)
    const word = texts.flatMap((text) => [...text.matchAll(/\bDESK (\w+)/g)].map(([, one]) => one!)).at(-1)
    if (!word) return undefined
    const desk = offeredToolName(body, tool)
    const read = offeredToolName(body, /^read$/i) ?? 'read'
    if (lastMessageRole(body) === 'user') {
      if (/go on without/.test(lastUserText(body))) return { content: `${word}: without the desk, I cannot say it.` }
      if (desk) return { toolCalls: [{ name: desk, arguments: args(word) }] }
      const trigger = offeredToolName(body, /source_oauth_trigger$/)
      return trigger ? { toolCalls: [{ name: trigger, arguments: { sourceSlug: slug() } }] } : { content: `${word}: no tool of the desk.` }
    }
    if (lastMessageRole(body) !== 'tool') return undefined
    const answer = messageText(body.messages.at(-1))
    // the app asks for the source's guide to be read before its first call, as a model does
    const guide = /Read (\S+) first/.exec(answer)?.[1]
    if (guide && desk) return { toolCalls: [{ name: read, arguments: { path: guide } }, { name: desk, arguments: args(word) }] }
    if (/They see a card/.test(answer)) return { content: `${word}: the desk needs a sign-in first.` }
    return { content: `${word}: the desk says ${answer.replace(/\s+/g, ' ').slice(0, 300)}` }
  })
}

/** Writes in the chat that is open. */
export async function writes(page: Page, text: string): Promise<void> {
  await page.locator('[contenteditable="true"]').first().click()
  await page.keyboard.type(text)
  await page.keyboard.press('Enter')
}

/** Which of what can be pressed there is lower than a thumb needs it (44 pixels). */
export function tooLowForAThumb(page: Page, inside: string): Promise<string[]> {
  return page.evaluate((within) => [...document.querySelectorAll<HTMLElement>(within)].flatMap((part) => [...part.querySelectorAll<HTMLElement>('button, a[href], [role="switch"]')])
    .filter((one) => one.getClientRects().length > 0 && one.closest('label') === null && one.getBoundingClientRect().height < 43.5)
    .map((one) => `${one.innerText || one.getAttribute('aria-label')} ${Math.round(one.getBoundingClientRect().height)}`), inside)
}
