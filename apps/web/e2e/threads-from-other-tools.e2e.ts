/**
 * DOR-3 (#2308, docs/cloud/threads-from-other-tools.md): another AI tool starts and follows threads of Cowork at `/mcp`. The test is the other
 * tool: it signs a person in through the consent page, and speaks to the endpoint with the client that such tools are built with.
 *
 * 1. **The consent page**: with `cloud.start_outside` off it is the page of Specs, without a word of Cowork; with it on it names the rights and
 *    the organisations. Do not allow, Allow read only, Allow; Connected apps lists what was allowed, and Revoke ends it at the next call.
 * 2. In a real workspace container (`NEXGILE_DEV_RUNNERS=provider`; skipped otherwise): a thread in a workspace that sleeps is in Cowork at once,
 *    its question arrives with its choices, the answer goes back, the next question is answered in Cowork while the tool waits, and the tool
 *    reads the report, the files and the pull request.
 *
 * That a thread of a thread starts no third one is tested without a browser (mcp/cowork/__tests__/rights.integration.ts and
 * packages/server-core/src/sessions/outside-caller.test.ts): the public address of this stack is one that no container reaches.
 */
import { randomBytes } from 'node:crypto'
import { Client as McpClient } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { COWORK_MCP_TOOL_NAMES, type CodeThread, type CoworkMcpToolInput, type CoworkMcpToolName, type CoworkMcpToolOutput } from '@nexgile/platform-client/cowork-mcp-tools'
import type { Page } from '@playwright/test'
import { offeredToolName, toolResultTexts } from '../../electron/e2e/support/fake-llm-server.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { bash, note, ownersDoor, plays, report, turnDoors } from './support/door.ts'
import { expect, test, type TestOrg } from './support/fixtures.ts'
import { freshOwner } from './support/notifications.ts'
import { authorize, consentPath, decide, pkce, REDIRECT, registerClient, token, type Client } from './support/oauth-client.ts'
import { signedInRequestContext } from './support/people.ts'
import { platformClient } from './support/platform.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { cardState, gate, landingPush, threadBranchIn, threadCard } from './support/scripted.ts'
import { en } from './support/session-checks.ts'
import { stack } from './support/stack.ts'
import { asOwner, createReadyWorkspace, deleteWorkspaces } from './support/workspace.ts'

const SPECS = 'specs:read specs:write'
const COWORK = 'cowork:read cowork:write'
const ALL = `${SPECS} ${COWORK}`
const LONG = 120_000
const words = (key: string, values?: Record<string, string | number>) => en(`web.oauth.tool.${key}`, values)
const right = (name: string) => en(`web.oauth.scope.${name}`)
const card = (page: Page) => page.locator('[data-oauth-tool-consent]')
const buttons = (page: Page) => page.locator('[data-oauth-actions] button')

type SignInAs = (page: Page, email: string, returnTo?: string) => Promise<unknown>

/** The page that a tool opens, for `email`. */
async function opens(page: Page, signInAs: SignInAs, email: string, scope: string, client?: Client) {
  const tool = client ?? (await registerClient('Desk assistant'))
  const { verifier, challenge } = pkce()
  const state = randomBytes(12).toString('base64url')
  await signInAs(page, email, await consentPath(tool, challenge, state, scope))
  await expect(page.locator('[data-oauth-consent]')).toBeVisible()
  return { tool, verifier }
}

/** What the tool has after the person pressed Allow. */
async function exchange(back: URL, tool: Client, verifier: string) {
  const { status, body } = await token({ grant_type: 'authorization_code', code: back.searchParams.get('code')!, client_id: tool.clientId, redirect_uri: REDIRECT, code_verifier: verifier })
  expect(status).toBe(200)
  return { access: String(body.access_token), scope: String(body.scope) }
}

/** The other tool with its token: its connection to the endpoint. */
async function connected(access: string) {
  const client = new McpClient({ name: 'desk-assistant', version: '1.0.0' })
  await client.connect(new StreamableHTTPClientTransport(new URL(`${stack.web}/mcp`), { requestInit: { headers: { authorization: `Bearer ${access}` } } }))
  return {
    client,
    names: async () => (await client.listTools()).tools.map(({ name }) => name).filter((name) => (COWORK_MCP_TOOL_NAMES as string[]).includes(name)),
    call: async <N extends CoworkMcpToolName>(name: N, input: CoworkMcpToolInput<N>) => {
      const answer = (await client.callTool({ name, arguments: input as Record<string, unknown> })) as { isError?: boolean; structuredContent?: CoworkMcpToolOutput<N>; content: Array<{ text: string }> }
      expect(answer.isError, answer.content[0]?.text).toBeFalsy()
      return { ...answer.structuredContent!, text: answer.content[0]!.text }
    },
  }
}

test.describe('the page on which another AI tool asks', () => {
  test.use({ orgOwner: freshOwner('tools') })

  test('off: the page of Specs, without a word of Cowork; on: its rights and where they count; not allowed, read only, allowed, revoked', async ({ page, signInAs, org, requestGuard }, testInfo) => {
    const email = org.owner.email
    // off for this person: what they cannot give is not asked, and the rest is asked as ever
    await opens(page, signInAs, email, ALL)
    await expect(card(page)).toHaveCount(0)
    await expect(page.locator('[data-oauth-scope]')).toHaveText([right('specsRead'), right('specsWrite')])
    await expect(page.locator('main')).not.toContainText('Cowork')

    await turnDoors(org, true)
    const first = await opens(page, signInAs, email, COWORK)
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(words('title'))
    await expect(card(page)).toHaveAttribute('data-oauth-tool-consent', 'asks')
    await expect(card(page).locator('[data-oauth-client-name]')).toHaveText(words('asksIn', { client: 'Desk assistant', places: org.name }))
    await expect(card(page).locator('[data-oauth-scope]')).toHaveText([right('coworkRead'), right('coworkWrite')])
    await expect(card(page).locator('[data-oauth-never]')).toHaveText(words('never'))
    await expect(card(page).locator('[data-oauth-client-verified]')).toHaveText(en('web.oauth.consent.unverified'))
    await expect(card(page).locator('[data-oauth-email]')).toHaveText(en('web.oauth.consent.signedInAs', { email }))
    await expect(buttons(page)).toHaveText([en('web.oauth.consent.allow'), en('web.oauth.consent.allowReadOnly'), words('refuse')])
    // whoever hears the page or goes through it with the keyboard comes to the buttons last, in this order
    expect(await page.evaluate(() => {
      const actions = document.querySelector('[data-oauth-actions]')!
      return ['client-name', 'scopes', 'never', 'client-verified', 'redirect-host', 'email'].every((part) => (document.querySelector(`[data-oauth-${part}]`)!.compareDocumentPosition(actions) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0)
    })).toBe(true)
    await page.locator('[data-oauth-allow]').focus()
    for (const next of ['[data-oauth-allow-read-only]', '[data-oauth-cancel]']) {
      await page.keyboard.press('Tab')
      await expect(page.locator(next)).toBeFocused()
    }
    await expectNoSeriousViolations(page)
    await testInfo.attach('tool-asks.png', { body: await page.screenshot(), contentType: 'image/png' })
    await page.setViewportSize({ width: 390, height: 844 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
    await expectNoSeriousViolations(page)
    await page.setViewportSize({ width: 1280, height: 900 })

    const refused = await decide(page, requestGuard, '[data-oauth-cancel]')
    expect([refused.searchParams.get('error'), refused.searchParams.get('code')]).toEqual(['access_denied', null])

    // read only: it looks and starts nothing
    const second = await opens(page, signInAs, email, COWORK, first.tool)
    const reads = await exchange(await decide(page, requestGuard, '[data-oauth-allow-read-only]'), second.tool, second.verifier)
    expect(reads.scope).toBe('cowork:read')
    const reader = await connected(reads.access)
    expect(await reader.names()).toEqual(['list_code_workspaces', 'get_code_thread', 'read_code_thread_changes'])
    await expect(reader.client.callTool({ name: 'start_code_thread', arguments: { task: 'Repair it.' } })).rejects.toThrow('cowork:write')
    await reader.client.close()

    // the rest is asked beside what it has, in groups; then all six tools are there
    const third = await opens(page, signInAs, email, ALL, first.tool)
    await expect(card(page).locator('[data-oauth-client-name]')).toHaveText(words('asks', { client: 'Desk assistant' }))
    await expect(card(page).locator('[data-oauth-area]')).toHaveText([words('inCowork', { places: org.name }), words('inSpecs')])
    await expect(card(page).locator('[data-oauth-scope="cowork:read"]')).toHaveText(`${right('coworkRead')} ${en('web.oauth.consent.alreadyAllowed')}`)
    await expect(card(page).locator('[data-oauth-scope="cowork:write"]')).toHaveText(right('coworkWrite'))
    await expectNoSeriousViolations(page)
    await testInfo.attach('tool-asks-for-both.png', { body: await page.screenshot(), contentType: 'image/png' })
    const all = await exchange(await decide(page, requestGuard, '[data-oauth-allow]'), third.tool, third.verifier)
    expect(all.scope).toBe(ALL)
    const tool = await connected(all.access)
    expect(await tool.names()).toEqual([...COWORK_MCP_TOOL_NAMES])

    await page.goto('/account/connected-apps')
    const row = page.locator(`[data-connected-app="${first.tool.clientId}"]`)
    await expect(row.locator('[data-connected-app-scope]')).toHaveText([right('specsRead'), right('specsWrite'), right('coworkRead'), right('coworkWrite')])
    await expectNoSeriousViolations(page)
    await row.getByRole('button', { name: en('web.oauth.connectedApps.revokeOf', { app: 'Desk assistant' }) }).click()
    await page.locator('[data-connected-app-revoke-confirm]').click()
    await expect(row).toHaveCount(0)
    await expect(tool.client.listTools()).rejects.toMatchObject({ code: 401 })

    // off again: the rights are asked of nobody who cannot use them
    await turnDoors(org, false)
    await opens(page, signInAs, email, ALL)
    await expect(card(page)).toHaveCount(0)
  })

  test('somebody who has it nowhere is told so, and can only send the tool away; a name that wants to be more than a name is one', async ({ page, signInAs, org, requestGuard }) => {
    await turnDoors(org, true)
    const name = `Desk <b>assistant</b> ${'very'.repeat(9)}long`
    await opens(page, signInAs, 'viewer@globex.test', COWORK, await registerClient(name))
    await expect(card(page)).toHaveAttribute('data-oauth-tool-consent', 'nowhere')
    await expect(card(page).locator('[data-oauth-client-name]')).toHaveText(words('nowhere', { client: name }))
    await expect(card(page).locator('[data-oauth-client-name] b')).toHaveCount(0)
    await expect(card(page).locator('[data-oauth-scope]')).toHaveCount(0)
    await expect(buttons(page)).toHaveText([words('refuse')])
    await page.setViewportSize({ width: 320, height: 700 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
    await expectNoSeriousViolations(page)
    const back = await decide(page, requestGuard, '[data-oauth-cancel]')
    expect(back.searchParams.get('error')).toBe('access_denied')
    // a right that does not exist is refused before anybody is asked
    const gone = await authorize(await registerClient(), pkce().challenge, 's', 'cowork:approve')
    expect(new URL(gone).searchParams.get('error')).toBe('invalid_scope')
  })
})

// ── with real workspaces ────────────────────────────────────────────────────

/** A personal token with the rights of the tools: what a tool takes that cannot open a browser. */
async function personalToken(org: TestOrg): Promise<string> {
  const { request } = await signedInRequestContext(org.owner.email)
  try {
    return (await platformClient(request).call('me.apiTokens.create', { params: { orgId: org.id }, body: { name: 'desk', scopes: ['threads:read', 'threads:write'], expiresInDays: 1 } })).token
  } finally {
    await request.dispose()
  }
}

/** Follows the thread as an agent does, with long waits, until it is in `state`. */
async function until(tool: Awaited<ReturnType<typeof connected>>, id: string, state: CodeThread['state']): Promise<{ thread: CodeThread; text: string }> {
  const end = Date.now() + 240_000
  let last = await tool.call('get_code_thread', { thread: id })
  while (last.thread!.state !== state) {
    expect(Date.now(), `still ${last.thread!.state}: ${last.text}`).toBeLessThan(end)
    last = await tool.call('get_code_thread', { thread: id, waitSeconds: 20, version: last.thread!.version })
  }
  return { thread: last.thread!, text: last.text }
}

test.describe('in a workspace container', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  test.describe.configure({ timeout: 600_000 })
  test.afterEach(async ({ org }) => { await deleteWorkspaces(org) })

  test('another tool starts a thread where the workspace sleeps, hears its question, answers, and reads what it did @slow', async ({ page, org, fakeGithub, scriptedModel }, testInfo) => {
    const asksFor = (body: unknown, question: { text: string; suggestions: string[] }, waitsOn: string) =>
      ({ toolCalls: [{ name: offeredToolName(body, /report_to_project$/)!, arguments: { outcome: 'blocked', summary: 'Found the rounding.', did: 'Found the rounding.', waits_on: waitsOn, question } }] })
    // Between the last answer and the end lie a few seconds: the thread goes on when the tool that waits has heard of it
    const heardOfIt = gate()
    const model = await scriptedModel(plays((body, done, text) => {
      if (done === 0) return bash(body, note('rounding'))
      if (done === 1) return asksFor(body, { text: 'Keep the old rounding?', suggestions: ['Yes', 'No'] }, 'Which rounding to use.')
      if (done === 2) return asksFor(body, { text: 'The invoice too?', suggestions: ['Invoice too', 'Only the cart'] }, 'Where to use it.')
      if (done === 3) return { ...bash(body, landingPush(body)), holdUntil: heardOfIt.promise }
      if (done === 4) return bash(body, `gh pr create --base main --head ${threadBranchIn(toolResultTexts(body))} --title 'Repair the build' --body 'The rounding.'`)
      if (done === 5) return report(body, text.includes('No, round up') && text.lastIndexOf('Invoice too') > text.lastIndexOf('Where to use it.') ? 'The build is green, and it rounds up, also in the invoice.' : 'Nobody answered.')
      return undefined
    }))
    const { workspace, installed, route } = await createReadyWorkspace(page, org, { fakeGithub, model })
    const repo = installed.repositories[0]!.fullName
    await page.goto('about:blank')
    await asOwner(org, async (client) => {
      await client.call('workspaces.stop', { params: { orgId: org.id, workspaceId: workspace.id } })
      await expect.poll(async () => (await client.call('workspaces.get', { params: { orgId: org.id, workspaceId: workspace.id } })).workspace.state, { timeout: LONG }).toBe('stopped')
    })
    await turnDoors(org, true)
    const tool = await connected(await personalToken(org))
    expect(await tool.names()).toEqual([...COWORK_MCP_TOOL_NAMES])

    const { workspaces } = await tool.call('list_code_workspaces', {})
    expect(workspaces).toEqual([expect.objectContaining({ id: workspace.id, state: 'asleep', openThreads: 0, canStart: true, repositories: [repo] })])
    const started = await tool.call('start_code_thread', { task: 'The build is red. Repair it.', title: 'Repair the build', repository: repo.split('/')[1]!, requestId: 'desk-build-1' })
    expect(started).toMatchObject({ created: true, thread: { workspace: workspace.name, repository: repo } })
    // Cowork has it at once, also while the workspace still wakes
    expect((await ownersDoor(org).list()).threads.map((one) => [one.id, one.door])).toEqual([[started.thread.id, 'mcp']])
    // The answer was lost and the tool asks again: the same thread
    expect(await tool.call('start_code_thread', { task: 'The build is red. Repair it.', title: 'Repair the build', repository: repo.split('/')[1]!, requestId: 'desk-build-1' })).toMatchObject({ created: false, thread: { id: started.thread.id } })

    const asks = await until(tool, started.thread.id, 'needs_you')
    expect(asks.thread).toMatchObject({ needs: 'question', answerHere: true, said: { question: 'Keep the old rounding?', choices: ['Yes', 'No'] } })
    // the made-up model has no price, and nobody is told that it cost nothing
    expect(asks.thread.costUsd).toBeNull()
    expect(asks.text).toContain('It waits for you: it has a question.')
    await testInfo.attach('waits.txt', { body: asks.text, contentType: 'text/plain' })
    await page.goto(`/o/${org.slug}/agents/w/${workspace.id}?route=${encodeURIComponent(route)}`)
    await expect(cardState(page, 'Repair the build')).toHaveAttribute('data-thread-state', 'needs_you', { timeout: 60_000 })
    await expect(threadCard(page, 'Repair the build').getByTestId('thread-outside-started')).toHaveText(/^Started from another AI tool, “desk”, by .+$/)
    await testInfo.attach('in-cowork.png', { body: await page.screenshot(), contentType: 'image/png' })

    // by its title, as a person speaks of it
    expect(await tool.call('send_to_code_thread', { thread: 'repair the build', text: 'No, round up.', isAnswer: true })).toMatchObject({ sent: true, thread: { id: started.thread.id } })
    // the next one is answered in Cowork, and the tool that waits hears that the thread goes on
    await expect.poll(async () => (await tool.call('get_code_thread', { thread: started.thread.id })).thread!.said.question, { timeout: LONG }).toBe('The invoice too?')
    const again = (await tool.call('get_code_thread', { thread: started.thread.id })).thread!
    const heard = tool.call('get_code_thread', { thread: started.thread.id, waitSeconds: 45, version: again.version })
    const question = threadCard(page, 'Repair the build').getByTestId('thread-question')
    await question.getByTestId('thread-question-suggestion').filter({ hasText: 'Invoice too' }).click()
    await question.getByTestId('thread-question-send').click()
    const goesOn = (await heard).thread!
    expect([goesOn.state, goesOn.needs, goesOn.said.question]).toEqual(['working', undefined, undefined])
    heardOfIt.open()
    const ended = await until(tool, started.thread.id, 'finished')
    expect(ended.thread.said.report).toBe('The build is green, and it rounds up, also in the invoice.')
    await expect.poll(async () => (await tool.call('get_code_thread', { thread: started.thread.id })).thread!.pullRequest?.state, { timeout: LONG }).toBe('open')
    const [pull] = await fakeGithub.pullRequests(repo)
    const changes = await tool.call('read_code_thread_changes', { thread: started.thread.id })
    expect(changes.files).toEqual([{ path: 'notes.txt', status: 'added', added: 1, removed: 0 }])
    expect(changes.next).toContain(`/pull/${pull!.number}`)
    // the tool merged nothing, and nothing it can call would
    expect(pull!.state).toBe('open')
    await testInfo.attach('done.txt', { body: `${(await tool.call('get_code_thread', { thread: started.thread.id })).text}\n\n${changes.text}`, contentType: 'text/plain' })
    await expect(cardState(page, 'Repair the build')).toHaveAttribute('data-thread-state', 'finished', { timeout: 60_000 })
    expect(await tool.call('stop_code_thread', { thread: started.thread.id })).toMatchObject({ stopped: false, thread: { state: 'finished' } })
    await tool.client.close()
  })
})
