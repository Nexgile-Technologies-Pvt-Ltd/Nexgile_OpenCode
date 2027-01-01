/**
 * USE-8 (#2472, docs/cloud/company-map-from-other-tools.md): another AI tool sees the company map and asks the company's systems with it, at `/mcp`. The test is the other tool: it signs a person in
 * through the consent page, and speaks to the endpoint with the client that such tools are built with. The company is one in two systems (support/two-sources.ts).
 *
 * 1. The page names the organisations and gives each right a tick of its own. The map alone: words, and a question is refused with the name of the right that is missing.
 * 2. All of it: looked up, read, asked over both systems, with the number that ERP itself gives, and how it was worked out. Taken back under Connected apps, the next call is refused.
 * 3. An administrator keeps other AI tools out of the map, and lets them in again.
 */
import { randomBytes } from 'node:crypto'
import { Client as McpClient } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { MAP_MCP_TOOL_NAMES, type MapMcpToolInput, type MapMcpToolName, type MapMcpToolOutput } from '@nexgile/platform-client/company-map-mcp-tools'
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from './support/axe.ts'
import { setCompanyMap } from './support/company-map-ask.ts'
import { inBothThemes, shot, WIDE } from './support/databases-page.ts'
import { setDatabases } from './support/databases.ts'
import { expect, signInAs as signIn, test } from './support/fixtures.ts'
import { decide, exchange, opens, registerClient } from './support/oauth-client.ts'
import { STAGING_DIR } from './support/people.ts'
import { en } from './support/session-checks.ts'
import { stack } from './support/stack.ts'
import { TURNOVER_BY_REGION, TURNOVER_IN_ALL, twoSources, type TwoSources } from './support/two-sources.ts'
import { expectNoSidewaysScroll } from './studio/support/studio.ts'

const MAP = 'company_map:read company_map:write data:read'
const words = (key: string, values?: Record<string, string>) => en(`web.oauth.tool.${key}`, values)
const right = (name: string) => en(`web.oauth.scope.${name}`)
const card = (page: Page) => page.locator('[data-oauth-tool-consent]')
const tick = (page: Page, scope: string) => card(page).locator(`[data-oauth-scope="${scope}"]`).getByRole('checkbox')

let sources: TwoSources | undefined
test.beforeEach(() => { test.skip(!!STAGING_DIR(), 'it changes two switches, which the staging run may not') })
test.afterEach(async ({ page, org }) => {
  if (!sources) return
  await page.goto('about:blank').catch(() => {})
  await signIn(page, org.owner.email, '/account')
  await Promise.all([setCompanyMap(page, org, false), setDatabases(page.request, org, false)])
  await sources.close()
  sources = undefined
})

async function connected(access: string) {
  const client = new McpClient({ name: 'desk-assistant', version: '1.0.0' })
  await client.connect(new StreamableHTTPClientTransport(new URL(`${stack.web}/mcp`), { requestInit: { headers: { authorization: `Bearer ${access}` } } }))
  const ask = async (name: string, input: object) => (await client.callTool({ name, arguments: input as Record<string, unknown> })) as { isError?: boolean; structuredContent?: unknown; content: Array<{ text: string }> }
  return {
    client,
    names: async () => (await client.listTools()).tools.map(({ name }) => name).filter((name) => (MAP_MCP_TOOL_NAMES as string[]).includes(name)),
    call: async <N extends MapMcpToolName>(name: N, input: MapMcpToolInput<N>) => {
      const answer = await ask(name, input)
      expect(answer.isError, answer.content[0]?.text).toBeFalsy()
      return { ...(answer.structuredContent as MapMcpToolOutput<N>), text: answer.content[0]!.text }
    },
    refused: async <N extends MapMcpToolName>(name: N, input: MapMcpToolInput<N>) => {
      const answer = await ask(name, input)
      expect(answer.isError).toBe(true)
      return answer.content[0]!.text
    },
  }
}

test('another AI tool: the map alone, then the systems too; taken back; kept out by an administrator', async ({ page, signInNew, addMember, org, requestGuard }) => {
  test.setTimeout(240_000)
  // ---- while the switch is off there is nothing of it ----
  await signIn(page, org.owner.email, `/o/${org.slug}/settings/api-tokens`)
  await expect(page.getByRole('tab').first()).toBeVisible()
  await expect(page.locator('[data-map-tools-switch]')).toHaveCount(0)

  sources = await twoSources(page, org)
  const turnover = Number(await sources.turnover(page))
  // Somebody of their own: the owner is in the organisations of the tests beside this one, and whoever is in several with a map is asked which one they mean
  const { email } = await signInNew(page, `other-tool-${randomBytes(4).toString('hex')}@example.test`)
  await addMember(org, email, 'admin')

  // ---- the page ----
  await page.setViewportSize(WIDE)
  const first = await opens(page, signInNew, email, MAP)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(words('title'))
  await expect(card(page).locator('[data-oauth-client-name]')).toHaveText(words('asksIn', { client: 'Desk assistant', places: org.name }))
  await expect(card(page).locator('[data-oauth-scope]')).toHaveText([right('companyMapRead'), right('companyMapWrite'), right('dataRead')])
  await expect(card(page).locator('[data-oauth-never]')).toHaveText(words('never'))
  for (const scope of MAP.split(' ')) await expect(tick(page, scope)).toBeChecked()
  await shot(page, 'map-tool-asks')
  await inBothThemes(page)
  await expectNoSeriousViolations(page)
  await page.setViewportSize({ width: 320, height: 700 })
  await expectNoSidewaysScroll(page, 'the rights of another AI tool, on a small phone')
  await shot(page, 'map-tool-asks-phone')
  await page.setViewportSize(WIDE)
  // without the map the other two are of no use, and nothing is left to allow
  await tick(page, 'company_map:read').uncheck()
  for (const scope of ['company_map:write', 'data:read']) await expect(tick(page, scope)).toBeDisabled()
  for (const scope of MAP.split(' ')) await expect(tick(page, scope)).not.toBeChecked()
  await expect(page.locator('[data-oauth-allow]')).toBeDisabled()
  await expect(page.locator('[data-oauth-allow-read-only]')).toHaveCount(0)
  await tick(page, 'company_map:read').check()
  await expect(tick(page, 'data:read')).toBeChecked()
  // with the keyboard: a question is taken away
  await tick(page, 'data:read').focus()
  await page.keyboard.press('Space')
  await expect(tick(page, 'data:read')).not.toBeChecked()
  const words1 = await exchange(await decide(page, requestGuard, '[data-oauth-allow-read-only]'), first.tool, first.verifier)
  expect(words1.scope).toBe('company_map:read')

  // ---- the map alone ----
  const reader = await connected(words1.access)
  expect(await reader.names()).toEqual(['company_map_search', 'company_map_read'])
  const found = await reader.call('company_map_search', { query: 'turnover of a customer' })
  expect(found.entries.map(({ entry }) => entry)).toEqual(expect.arrayContaining(['number/turnover', 'thing/customer']))
  expect((await reader.call('company_map_read', { entries: ['number/turnover'] })).ask).toBeUndefined()
  await expect(reader.client.callTool({ name: 'data_ask', arguments: { question: TURNOVER_IN_ALL } })).rejects.toThrow('data:read')
  await reader.client.close()

  // ---- and the systems ----
  const second = await opens(page, signInNew, email, MAP, first.tool)
  await expect(card(page).locator('[data-oauth-scope="company_map:read"]')).toHaveText(`${right('companyMapRead')} ${en('web.oauth.consent.alreadyAllowed')}`)
  const all = await exchange(await decide(page, requestGuard, '[data-oauth-allow]'), second.tool, second.verifier)
  expect(all.scope).toBe(MAP)
  const tool = await connected(all.access)
  expect(await tool.names()).toEqual([...MAP_MCP_TOOL_NAMES])
  expect((await tool.call('company_map_read', { entries: ['number/turnover', 'thing/customer'] })).ask?.tables).toContain('customer')
  const answer = await tool.call('data_ask', { question: TURNOVER_IN_ALL, title: 'Turnover of customers with an open complaint' })
  expect(answer.sources.toSorted()).toEqual(['ERP', 'Support'])
  expect(answer.rows.map(([value]) => Number(value))).toEqual([turnover])
  const regions = await tool.call('data_ask', { question: TURNOVER_BY_REGION })
  expect(regions.rows.reduce((sum, [, value]) => sum + Number(value), 0)).toBeCloseTo(turnover, 2)
  const how = await tool.call('data_explain', { question: answer.question })
  expect(how.steps.join(' ')).toMatch(/Support answered[\s\S]*ERP answered[\s\S]*No model added up anything/)
  const proposed = await tool.call('company_map_propose', { proposals: [{ kind: 'word', content: { title: 'Open complaint', description: 'A complaint that nobody has answered yet.' }, from: 'The person said it' }] })
  expect(proposed.proposals.map(({ became }) => became)).toEqual(['waits'])

  // ---- kept out by an administrator ----
  await page.goto(`/o/${org.slug}/settings/api-tokens`)
  const door = page.locator('[data-map-tools-switch]')
  await expect(door).toBeChecked()
  await expect(page.getByRole('switch', { name: en('web.settings.apiTokens.map.switch') })).toHaveCount(1)
  await door.scrollIntoViewIfNeeded()
  await shot(page, 'map-tool-switch')
  await expectNoSeriousViolations(page)
  await door.click()
  await expect(page.locator('[data-map-tools-told]')).toHaveText(en('web.settings.apiTokens.map.closed'))
  await expect(door).not.toBeChecked()
  expect(await tool.refused('data_ask', { question: TURNOVER_IN_ALL })).toContain('An administrator of the organisation keeps other AI tools out of the company map.')
  expect(await tool.names()).toEqual([])
  // who signs in now is asked for nothing that they cannot give
  await opens(page, signInNew, email, MAP, await registerClient('Late assistant'))
  await expect(card(page)).toHaveAttribute('data-oauth-tool-consent', 'nowhere')
  await expect(card(page).locator('[data-oauth-client-name]')).toHaveText(words('nowhereAny', { client: 'Late assistant' }))
  await expect(page.locator('[data-oauth-actions] button')).toHaveText([words('refuse')])
  await shot(page, 'map-tool-nowhere')
  await page.goto(`/o/${org.slug}/settings/api-tokens`)
  await expect(door).not.toBeChecked()
  await door.click()
  await expect(page.locator('[data-map-tools-told]')).toHaveText(en('web.settings.apiTokens.map.opened'))
  expect(Number((await tool.call('data_ask', { question: TURNOVER_IN_ALL })).rows[0]![0])).toBe(turnover)

  // ---- taken back ----
  await page.goto('/account/connected-apps')
  const row = page.locator(`[data-connected-app="${first.tool.clientId}"]`)
  await expect(row.locator('[data-connected-app-scope]')).toHaveText([right('companyMapRead'), right('companyMapWrite'), right('dataRead')])
  await shot(page, 'map-tool-connected')
  await row.getByRole('button', { name: en('web.oauth.connectedApps.revokeOf', { app: 'Desk assistant' }) }).click()
  await page.locator('[data-connected-app-revoke-confirm]').click()
  await expect(row).toHaveCount(0)
  await expect(tool.client.callTool({ name: 'data_ask', arguments: { question: TURNOVER_IN_ALL } })).rejects.toMatchObject({ code: 401 })
})
