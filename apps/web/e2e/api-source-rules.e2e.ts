/**
 * The rules for an API source (packages/agent-resources/resources/docs/permissions.md) in a real workspace: its agent knows the one tool of
 * the source by another name than the rules, which speak of a method and a path.
 *
 * - a path that the source's file allows runs without a question, in Manual too;
 * - one that it denies is not sent, however it is written and whatever the chat may do;
 * - any other change asks: the card says the method and the path, a No holds, and "don't ask again" counts for this path only.
 *
 * The API is the made-up sign-in server of the local stack: its public document answers a GET, and everything else with 404.
 */
import { lastMessageRole, lastUserText, messageText, offeredToolName } from '../../electron/e2e/support/fake-llm-server.ts'
import { inContainer } from './support/door.ts'
import { expect, test } from './support/fixtures.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { allowFakeOAuth, engineWorkspace, MCP_FOR_RUNNER, openRpc } from './support/sources.ts'
import { createReadyWorkspace, deleteWorkspaces } from './support/workspace.ts'

test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
test.afterEach(async ({ org }) => deleteWorkspaces(org))

const DOCUMENT = '/.well-known/oauth-authorization-server'

test('the rules of an API source hold for the calls of an agent in a real workspace', async ({ page, org, fakeGithub, scriptedModel }) => {
  test.setTimeout(300_000)
  /** One call for each message: "CALL POST /refunds"; then what came back. */
  const model = await scriptedModel((body) => {
    const [, method, path] = /CALL ([A-Z]+) (\S+)/.exec(lastUserText(body)) ?? []
    const tool = offeredToolName(body, /api_shop$/)
    if (!method || !path) return undefined
    if (lastMessageRole(body) === 'user') return tool ? { toolCalls: [{ name: tool, arguments: { method, path, _intent: 'Try it.' } }] } : { content: 'NO TOOL of the shop.' }
    const answer = messageText(body.messages.at(-1))
    const guide = /Read (\S+) first/.exec(answer)?.[1]
    if (guide) return { toolCalls: [{ name: offeredToolName(body, /^read$/i) ?? 'read', arguments: { path: guide } }, { name: tool!, arguments: { method, path, _intent: 'Try it.' } }] }
    return { content: `For ${method} ${path}: ${answer.slice(0, 160)}` }
  })
  await allowFakeOAuth(org)
  const { workspace } = await createReadyWorkspace(page, org, { fakeGithub, model })
  const rpc = await openRpc(page, { orgId: org.id, workspaceId: workspace.id })
  const engine = await engineWorkspace(rpc)
  const { slug } = await rpc.call<{ slug: string }>('sources:create', engine, { name: 'Shop', provider: 'custom', type: 'api', api: { baseUrl: new URL('/', MCP_FOR_RUNNER).href, authType: 'none' } })
  expect(slug).toBe('shop')
  const rules = { rules: [{ capability: 'api', match: 'POST /refunds*', effect: 'deny' }], allowedApiEndpoints: [{ method: 'GET', path: '^/\\.well-known/' }] }
  inContainer(workspace.id, `cat > "$(dirname "$(find /data -path '*/sources/shop/config.json' | head -1)")/permissions.json" <<'RULES'\n${JSON.stringify(rules)}\nRULES`)

  const create = (permissionMode: string) => rpc.call<{ id: string }>('sessions:create', engine, { permissionMode, llmConnection: 'pi-api-key', workingDirectory: 'none', enabledSourceSlugs: [slug] })
  const chats = { asks: await create('ask'), free: await create('allow-all') }
  const open = ({ id }: { id: string }) => page.goto(`/o/${org.slug}/agents/w/${workspace.id}?route=${encodeURIComponent(`allSessions/session/${id}`)}`)
  const say = async (words: string) => {
    await page.locator('[contenteditable="true"]').first().fill(words, { timeout: 60_000 })
    await page.keyboard.press('Enter')
  }
  const answerFor = (call: string) => page.getByText(new RegExp(`^For ${call.replace(/[.%/]/g, '\\$&')}: `)).last()
  // While the card comes, the place of the message holds both for a moment
  const no = page.getByTestId('permission-deny').last()
  const asked = page.locator('[data-tutorial="permission-banner"]').last()

  await open(chats.asks)
  await say(`CALL GET ${DOCUMENT}`)
  await expect(answerFor(`GET ${DOCUMENT}`)).toContainText('issuer', { timeout: 120_000 })

  // A change that no rule names asks, with what it is
  await say('CALL POST /orders/7')
  await expect(no).toBeVisible({ timeout: 60_000 })
  await expect(asked).toContainText('api_shop (shop)')
  await expect(asked).toContainText('POST /orders/7')
  await page.screenshot({ path: test.info().outputPath('1-asks.png') })
  await no.click()
  await expect(answerFor('POST /orders/7')).toBeVisible({ timeout: 60_000 })
  await expect(answerFor('POST /orders/7')).not.toContainText('404')
  // "Don't ask again" is for this one, and it is sent
  await say('CALL POST /orders/8')
  await page.getByTestId('permission-always-allow').last().click({ timeout: 60_000 })
  await expect(answerFor('POST /orders/8')).toContainText('404', { timeout: 60_000 })
  await say('CALL POST /orders/9')
  await expect(no).toBeVisible({ timeout: 60_000 })
  await no.click()
  await expect(answerFor('POST /orders/9')).toBeVisible({ timeout: 60_000 })

  // What the file denies is not sent, also in a chat that asks about nothing
  await open(chats.free)
  await say('CALL POST /orders/10')
  await expect(answerFor('POST /orders/10')).toContainText('404', { timeout: 120_000 })
  for (const path of ['/refunds', '/re%66unds/1', '//refunds', '/Refunds']) {
    await say(`CALL POST ${path}`)
    await expect(answerFor(`POST ${path}`), path).toContainText('Blocked by a permission rule', { timeout: 60_000 })
  }
  await say(`CALL GET ${DOCUMENT}/../../refunds`)
  await expect(answerFor(`GET ${DOCUMENT}/../../refunds`)).toContainText('written as it is meant', { timeout: 60_000 })
  await page.screenshot({ path: test.info().outputPath('2-denied.png') })
})
