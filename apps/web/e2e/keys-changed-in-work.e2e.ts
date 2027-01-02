/**
 * A key changes while two agents work with it, one on each engine, in a real runner container (LST, #2305).
 *
 * A secret of the workspace (docs/cloud/organisation-settings.md#when-a-workspace-gets-a-change):
 * - In one turn that goes on: it is added, replaced and deleted, and the next commands have what is there now within a minute.
 * - Between two messages: the chat's program, which is still open, begins anew with what is there then.
 * - No model and no reader ever gets a value, the old one neither.
 *
 * The key of a model, one of the organisation (docs/cloud/organisation-ai.md#shared-connections) and one of the workspace itself: somebody replaces it, the provider
 * refuses the old one from that moment, and the turns that are going on never hear of it.
 *
 * The key of a source, and the sign-in to one that lives a minute (docs/cloud/sources.md#when-the-key-changes-while-an-agent-works): an answer that goes on for longer calls its tools with what is
 * there now.
 *
 * The token of a Git server (docs/cloud/git-hosts.md#where-the-token-is-kept), which the server takes no more before somebody replaces it: the agents' next pushes have the new one.
 *
 * Skipped without runner containers.
 */
import { createHash, randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { allMessagesText, autoModeVerdict, offeredToolName, toolResultTexts } from '../../electron/e2e/support/fake-llm-server.ts'
import { claudeEngine, claudeTurn, MADE_UP_CLAUDE, type ClaudeEngine } from './support/claude-engine.ts'
import { expect, test } from './support/fixtures.ts'
import { fakeGitlabAnswers, fakeGitlabRequest, NEEDS_FAKE_GITLAB, ownGitlabProject } from './support/gitlab.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { askedBy, hasTools } from './support/scripted.ts'
import { allowFakeOAuth, CALLBACK, connectionOf, createOAuthSource, decide, engineWorkspace, fakeSignIn, openRpc, shortenFakeTokens, type Started } from './support/sources.ts'
import { stack } from './support/stack.ts'
import { asOwner, createAndOpen, createReadyWorkspace, deleteWorkspaces } from './support/workspace.ts'

test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
test.afterEach(async ({ org }) => deleteWorkspaces(org))

/** A minute for what changed, and the time of the command that looks. */
const SOON = { timeout: 75_000, intervals: [1_000] }
const ENGINES = { 'the engine of all models': 'pi-api-key', 'the Claude engine': MADE_UP_CLAUDE }
/** What a result hides, its hash says. */
const hashOf = (value: string) => createHash('sha256').update(value).digest('hex').slice(0, 16)
const LOOK = 'if [ -n "${PAY_KEY+x}" ]; then echo "PAY_KEY=$(printf %s "$PAY_KEY" | sha256sum | cut -c1-16)"; else echo "PAY_KEY is not there"; fi; echo "It says $PAY_KEY."'

test('a secret is added, replaced and deleted while an agent works: its next commands follow, its next message too, and no value is ever shown', async ({ page, org, fakeGithub, scriptedModel, consoleGuard }) => {
  test.setTimeout(600_000)
  /** What the commands of each piece of work said, in order. */
  const said = new Map<string, string[]>()
  let isGoingOn = true
  const workIn = (text: string) => [...text.matchAll(/Watch-\d+/g)].at(-1)?.[0]
  const next = (work: string, results: readonly string[]) => {
    const all = results.filter((text) => text.includes(`end of ${work}`))
    said.set(work, all)
    return all.length === 0 || (isGoingOn && work.endsWith('0')) ? `${LOOK}; sleep 2; echo "end of ${work}, look ${all.length}"` : undefined
  }
  const model = await scriptedModel((body) => {
    if (askedBy(body) === 'reviewer') return { content: autoModeVerdict('allow') }
    const work = workIn(allMessagesText(body))
    const command = work && hasTools(body) ? next(work, toolResultTexts(body)) : undefined
    return command ? { toolCalls: [{ name: offeredToolName(body, /(^|_)bash$/i)!, arguments: { command } }] } : { text: 'I have looked.' }
  })
  const claude = await claudeEngine((body: Parameters<typeof claudeTurn>[0] & { tools?: Array<{ name: string }> }) => {
    const turn = claudeTurn(body)
    const work = body.tools?.some(({ name }) => name === 'Bash') ? workIn(turn.said) : undefined
    const command = work ? next(work, turn.had) : undefined
    return command ? { name: 'Bash', input: { command, description: 'Looks' } } : undefined
  })
  try {
    const { workspace } = await createReadyWorkspace(page, org, { fakeGithub, model, guard: consoleGuard })
    await claude.connect(page)
    const params = { orgId: org.id, workspaceId: workspace.id, name: 'PAY_KEY' }
    const values: string[] = []
    const put = async () => {
      const value = `made-up-key-${randomBytes(9).toString('hex')}`
      values.push(value)
      await asOwner(org, (c) => c.call('secrets.workspace.put', { params, body: { kind: 'env', value } }))
      return `PAY_KEY=${hashOf(value)}`
    }
    const remove = async () => {
      await asOwner(org, (c) => c.call('secrets.workspace.delete', { params }))
      return 'PAY_KEY is not there'
    }

    const rpc = await openRpc(page, { orgId: org.id, workspaceId: workspace.id })
    const engine = await engineWorkspace(rpc)
    const chats = await Promise.all(Object.values(ENGINES).map(async (llmConnection, at) => {
      const { id } = await rpc.call<{ id: string }>('sessions:create', engine, { permissionMode: 'allow-all', workingDirectory: 'none', llmConnection })
      await rpc.call('sessions:sendMessage', id, `Watch-${at + 1}0`)
      return { id, at, messages: 0 }
    }))
    const inTheTurn = () => Object.fromEntries(Object.keys(ENGINES).map((name, at) => [name, said.get(`Watch-${at + 1}0`)?.at(-1)?.split('\n')[0]]))
    const both = (line: string) => Object.fromEntries(Object.keys(ENGINES).map((name) => [name, line]))

    await expect.poll(inTheTurn, SOON).toEqual(both('PAY_KEY is not there'))
    for (const change of [put, put, remove, put]) await expect.poll(inTheTurn, SOON).toEqual(both(await change()))

    // the turns end, and it changes before the next message of each chat
    isGoingOn = false
    for (const { id } of chats) await expect.poll(async () => (await rpc.call<{ isProcessing?: boolean }>('sessions:getMessages', id)).isProcessing ?? false, SOON).toBe(false)
    const atNextMessage = async (chat: (typeof chats)[number]) => {
      const work = `Watch-${chat.at + 1}${(chat.messages += 1)}`
      await rpc.call('sessions:sendMessage', chat.id, work)
      await expect.poll(() => said.get(work)?.length ?? 0, { timeout: 60_000 }).toBe(1)
      return said.get(work)![0]!.split('\n')[0]
    }
    for (const change of [put, remove]) {
      const line = await change()
      for (const chat of chats) await expect.poll(() => atNextMessage(chat), SOON).toBe(line)
    }

    const everything = JSON.stringify([claude.server.requests, model.requests, await Promise.all(chats.map(({ id }) => rpc.call('sessions:getMessages', id)))])
    expect(everything).toContain('It says [secret PAY_KEY].')
    expect(values.filter((value) => everything.includes(value))).toEqual([])
    await page.goto(`/o/${org.slug}/agents/w/${workspace.id}?route=${encodeURIComponent(`allSessions/session/${chats[1]!.id}`)}`)
    await expect(page.getByText('I have looked.').first()).toBeVisible({ timeout: 60_000 })
    const shown = await page.locator('body').innerText()
    expect(values.filter((value) => shown.includes(value))).toEqual([])
  } finally {
    await claude.close()
  }
})

test('the key of a model is replaced while agents work with it, the organisation\'s and the workspace\'s own, and the old one is refused from then on: the work goes on, and nobody sees an error', async ({ page, org, fakeGithub, fakeModel, scriptedModel, consoleGuard }) => {
  test.setTimeout(600_000)
  const keys = ['old', 'new'].map((which) => `sk-made-up-${which}-${randomBytes(9).toString('hex')}`)
  let isRevoked = false
  const refusals: string[] = []
  const withNew = new Set<string>()
  const refuses = (from: string, key: string) => {
    if (key === keys[1]) withNew.add(from)
    if (!isRevoked || key !== keys[0]) return false
    refusals.push(from)
    return true
  }
  const looks: Record<string, number> = {}
  let isGoingOn = true
  const next = (from: string, results: readonly string[]) => {
    looks[from] = results.length
    return isGoingOn ? `sleep 1; echo "look ${results.length}"` : undefined
  }
  const model = await scriptedModel((body) => {
    if (askedBy(body) === 'reviewer') return { content: autoModeVerdict('allow') }
    if (refuses('org-openai', model.requests.at(-1)!.headers.authorization?.slice('Bearer '.length) ?? '')) return { error: { status: 401, message: 'Incorrect API key provided' } }
    const command = hasTools(body) ? next('org-openai', toolResultTexts(body)) : undefined
    return command ? { toolCalls: [{ name: offeredToolName(body, /(^|_)bash$/i)!, arguments: { command } }] } : { text: 'I have looked.' }
  })
  const [anthropic, claude] = await Promise.all(['org-anthropic', MADE_UP_CLAUDE].map((from) => claudeEngine((body: Parameters<typeof claudeTurn>[0] & { tools?: Array<{ name: string }> }) => {
    const shell = body.tools?.find(({ name }) => /^bash$/i.test(name))?.name
    const command = shell ? next(from, claudeTurn(body).had) : undefined
    return command ? { name: shell!, input: { command, description: 'Looks' } } : undefined
  }, () => 'I have looked.', (key) => refuses(from, key)))) as [ClaudeEngine, ClaudeEngine]
  try {
    const { workspace } = await createReadyWorkspace(page, org, { fakeGithub, model: fakeModel, guard: consoleGuard })
    const shared = await asOwner(org, (c) => Promise.all([
      { slug: 'openai', name: 'As OpenAI', providerType: 'pi_compat' as const, baseUrl: model.baseUrl, models: [model.model] },
      { slug: 'anthropic', name: 'As Anthropic', providerType: 'anthropic' as const, baseUrl: anthropic.baseUrl, models: [anthropic.model] },
    ].map((one) => c.call('ai.connections.create', { params: { orgId: org.id }, body: { ...one, presetId: 'custom', apiKey: keys[0]!, workspaceScope: 'all' } }))))
    await claude.connect(page, keys[0])

    const rpc = await openRpc(page, { orgId: org.id, workspaceId: workspace.id })
    const engine = await engineWorkspace(rpc)
    const connections = ['org-openai', 'org-anthropic', MADE_UP_CLAUDE]
    await expect.poll(async () => (await rpc.call<Array<{ slug: string }>>('LLM_Connection:list')).map(({ slug }) => slug), SOON).toEqual(expect.arrayContaining(connections))
    const chats = await Promise.all(connections.map(async (llmConnection) => {
      const { id } = await rpc.call<{ id: string }>('sessions:create', engine, { permissionMode: 'allow-all', workingDirectory: 'none', llmConnection })
      await rpc.call('sessions:sendMessage', id, 'Look again and again')
      return id
    }))
    const wait = (who: (from: string) => boolean, message: string) => expect.poll(() => connections.filter((from) => !who(from)), { ...SOON, message }).toEqual([])
    await wait((from) => looks[from]! > 1, 'who has not looked yet')

    isRevoked = true
    await asOwner(org, (c) => Promise.all(shared.map(({ connection }) => c.call('ai.connections.rotateKey', { params: { orgId: org.id, connectionId: connection.id }, body: { apiKey: keys[1]! } }))))
    await claude.connect(page, keys[1])
    const then = { ...looks }
    await wait((from) => withNew.has(from) && looks[from]! > then[from]! + 5, 'who does not go on with the new key')
    test.info().annotations.push({ type: 'requests that the provider refused', description: refusals.join(', ') })

    isGoingOn = false
    for (const id of chats) {
      await expect.poll(async () => (await rpc.call<{ isProcessing?: boolean }>('sessions:getMessages', id)).isProcessing ?? false, SOON).toBe(false)
      const { messages } = await rpc.call<{ messages: Array<{ role: string; content: string }> }>('sessions:getMessages', id)
      expect(messages.at(-1)?.content).toBe('I have looked.')
      expect(messages.filter(({ role }) => role === 'error' || role === 'warning')).toEqual([])
      expect(keys.filter((key) => JSON.stringify(messages).includes(key))).toEqual([])
    }
  } finally {
    await Promise.all([anthropic.close(), claude.close()])
  }
})

/** An MCP server of the company with one tool, which takes one key at a time and answers after a second. */
async function ledger() {
  const state = { takes: '', calls: [] as string[], refused: 0 }
  const server = createServer((req, res) => {
    let raw = ''
    req.on('data', (chunk) => { raw += chunk })
    req.on('end', async () => {
      if (req.method !== 'POST') return void res.writeHead(405).end()
      const { id, method, params } = JSON.parse(raw) as { id?: number; method: string; params?: { protocolVersion?: string } }
      const key = req.headers.authorization?.slice('Bearer '.length) ?? ''
      if (key !== state.takes) {
        if (method === 'tools/call') state.refused++
        return void res.writeHead(401).end('That key is not known here')
      }
      if (id === undefined) return void res.writeHead(202).end()
      if (method === 'tools/call') {
        state.calls.push(key)
        await new Promise((resolve) => setTimeout(resolve, 1_000))
      }
      const result = method === 'initialize' ? { protocolVersion: params!.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'ledger', version: '1.0.0' } }
        : method === 'tools/list' ? { tools: [{ name: 'balance', description: 'The balance of the account', inputSchema: { type: 'object', properties: {} } }] }
          : { content: [{ type: 'text', text: 'The balance is 12' }] }
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id, result }))
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const site = `site-${randomBytes(4).toString('hex')}`
  const registered = await fetch(`${stack.fakeLlm}/_dev/sites`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ site, origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}` }) })
  expect(registered.ok).toBe(true)
  return {
    state,
    url: `${new URL(stack.fakeLlmForRunner).origin}/_dev/sites/${site}/mcp`,
    close: async () => {
      await fetch(`${stack.fakeLlm}/_dev/sites/${site}`, { method: 'DELETE' }).catch(() => {})
      server.closeAllConnections()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    },
  }
}

test('the key of a source is replaced, and the sign-in to another one runs out again and again, while agents use both: each call is answered', async ({ page, context, org, fakeGithub, scriptedModel, consoleGuard, requestGuard }) => {
  test.setTimeout(600_000)
  // The made-up provider's own pages
  requestGuard.allow(new URL(stack.fakeOauthMcp).origin.replace('127.0.0.1', 'localhost'))
  const keys = ['old', 'new'].map((which) => `made-up-${which}-${randomBytes(9).toString('hex')}`)
  const answers: Record<string, readonly string[]> = {}
  let isGoingOn = true
  /** The two sources by turns; first the guide that the app wants to be read before the first call. */
  const next = (from: string, names: readonly string[], results: readonly string[]): { name: string; input: Record<string, unknown> } | undefined => {
    answers[from] = results
    const called = (pattern: RegExp) => names.find((name) => pattern.test(name))
    const guide = /Read (\S+) first/.exec(results.at(-1) ?? '')?.[1]
    if (guide) return { name: called(/^bash$/i)!, input: { command: `cat ${guide}`, description: 'Reads the guide' } }
    const [balance, search] = [called(/ledger.*balance$/i), called(/handbook.*search$/i)]
    if (!isGoingOn || !balance || !search) return undefined
    return results.length % 2 ? { name: search, input: { query: 'terms', _intent: 'Looks for the terms' } } : { name: balance, input: { _intent: 'Looks at the balance' } }
  }
  const model = await scriptedModel((body) => {
    if (askedBy(body) === 'reviewer') return { content: autoModeVerdict('allow') }
    const use = hasTools(body) ? next('pi', (body.tools as Array<{ function: { name: string } }>).map((tool) => tool.function.name), toolResultTexts(body)) : undefined
    return use ? { toolCalls: [{ name: use.name, arguments: use.input }] } : { text: 'I have looked.' }
  })
  const [claude, books] = await Promise.all([claudeEngine((body: Parameters<typeof claudeTurn>[0] & { tools?: Array<{ name: string }> }) =>
    body.tools?.length ? next('claude', body.tools.map(({ name }) => name), claudeTurn(body).had) : undefined, () => 'I have looked.'), ledger()])
  books.state.takes = keys[0]!
  try {
    await allowFakeOAuth(org)
    const { workspace } = await createReadyWorkspace(page, org, { fakeGithub, model, guard: consoleGuard })
    await claude.connect(page)
    const rpc = await openRpc(page, { orgId: org.id, workspaceId: workspace.id })
    const engine = await engineWorkspace(rpc)
    const { slug } = await rpc.call<{ slug: string }>('sources:create', engine, { name: 'Ledger', provider: 'ledger', type: 'mcp', mcp: { transport: 'http', url: books.url, authType: 'bearer' } })
    await rpc.call('sources:saveCredentials', engine, slug, keys[0])
    const handbook = await createOAuthSource(rpc, engine, 'Handbook', { provider: 'fake-handbook' })
    const { authUrl, state } = await rpc.call<Started>('oauth:start', { sourceSlug: handbook, callbackUrl: CALLBACK, joinLive: true })
    await shortenFakeTokens(state, 30)
    await decide(context, authUrl)
    await expect.poll(() => connectionOf(rpc, handbook), SOON).toBe('connected')

    const chats = await Promise.all(Object.values(ENGINES).map(async (llmConnection) => {
      const { id } = await rpc.call<{ id: string }>('sessions:create', engine, { permissionMode: 'allow-all', workingDirectory: 'none', llmConnection, enabledSourceSlugs: [slug, handbook] })
      await rpc.call('sessions:sendMessage', id, 'Look at the ledger and the handbook')
      return id
    }))
    const callsOf = (from: string) => (answers[from] ?? []).filter((text) => text.includes('The balance is 12')).length
    const wait = async (more: Record<string, number>) => {
      const behind = () => Object.entries(more).filter(([from, count]) => callsOf(from) < count).map(([from]) => from)
      await expect.poll(behind, { timeout: 120_000, intervals: [1_000] }).toEqual([]).catch(() => {
        throw new Error(`Not answered: ${behind().map((from) => `${from}: ${JSON.stringify(answers[from]?.slice(-3))}`).join('; ')}`)
      })
    }
    await wait({ pi: 2, claude: 2 })

    books.state.takes = keys[1]!
    await rpc.call('sources:saveCredentials', engine, slug, keys[1])
    const before = { ...await fakeSignIn(state) }
    // Longer than a sign-in lives, in the same answer
    await wait({ pi: callsOf('pi') + 20, claude: callsOf('claude') + 20 })
    const after = await fakeSignIn(state)
    expect(after.refreshes).toBeGreaterThan(before.refreshes)
    expect(after.toolCalls).toBeGreaterThan(before.toolCalls + 20)
    expect(books.state.calls.at(-1)).toBe(keys[1])
    for (const from of ['pi', 'claude']) expect(answers[from]!.filter((text) => !/The balance is 12|No documents match|Read \S+ first|guide/i.test(text))).toEqual([])

    isGoingOn = false
    for (const id of chats) {
      await expect.poll(async () => (await rpc.call<{ isProcessing?: boolean }>('sessions:getMessages', id)).isProcessing ?? false, SOON).toBe(false)
      const { messages } = await rpc.call<{ messages: unknown[] }>('sessions:getMessages', id)
      expect(keys.filter((key) => JSON.stringify(messages).includes(key))).toEqual([])
    }
  } finally {
    await Promise.all([claude.close(), books.close()])
  }
})

test('the token of a Git server is replaced after the server took the old one no more, while agents push: they go on within a minute', async ({ page, org, fakeGithub, scriptedModel, consoleGuard }) => {
  test.skip(!(await fakeGitlabAnswers()), NEEDS_FAKE_GITLAB)
  test.setTimeout(600_000)
  const project = await ownGitlabProject('token')
  const tokens = ['old', 'new'].map((which) => `glpat-made-up-${which}-${randomBytes(9).toString('hex')}`)
  const order = async (body: object) => expect((await fakeGitlabRequest('POST', '/_dev/token', { body })).status).toBe(200)
  for (const token of tokens) await order({ token, project: project.path })
  const said: Record<string, readonly string[]> = { pi: [], claude: [] }
  let isGoingOn = true
  const next = (from: string, results: readonly string[]) => {
    said[from] = results
    return isGoingOn ? `cd /data/workspace/${project.path} && git push -q origin HEAD:refs/heads/${from}-${results.length} && echo "Pushed."; sleep 2` : undefined
  }
  const model = await scriptedModel((body) => {
    if (askedBy(body) === 'reviewer') return { content: autoModeVerdict('allow') }
    const command = hasTools(body) ? next('pi', toolResultTexts(body)) : undefined
    return command ? { toolCalls: [{ name: offeredToolName(body, /^bash$/i)!, arguments: { command } }] } : { text: 'I have pushed.' }
  })
  const claude = await claudeEngine((body: Parameters<typeof claudeTurn>[0] & { tools?: unknown[] }) => {
    const command = body.tools?.length ? next('claude', claudeTurn(body).had) : undefined
    return command ? { name: 'Bash', input: { command, description: 'Pushes' } } : undefined
  }, () => 'I have pushed.')
  try {
    const { installation, repositories } = await asOwner(org, (c) => c.call('git.connections.create', { params: { orgId: org.id }, body: { provider: 'gitlab', baseUrl: stack.fakeGitlab, token: tokens[0]!, label: 'Made-up GitLab' } }))
    // beside a repository of GitHub, whose token is good for an hour: nothing else asks for tokens anew
    const shop = await fakeGithub.installApp(org, { repositories: ['hello-world'] })
    const { workspace } = await createAndOpen(page, org, { model, guard: consoleGuard }, { name: 'api', repositoryIds: [shop.repositories[0]!.id, repositories[0]!.id] })
    await claude.connect(page)
    const rpc = await openRpc(page, { orgId: org.id, workspaceId: workspace.id })
    const engine = await engineWorkspace(rpc)
    const chats = await Promise.all(Object.values(ENGINES).map(async (llmConnection) => {
      const { id } = await rpc.call<{ id: string }>('sessions:create', engine, { permissionMode: 'allow-all', workingDirectory: 'none', llmConnection })
      await rpc.call('sessions:sendMessage', id, 'Push again and again')
      return id
    }))
    const agents = Object.keys(said)
    const pushes = (from: string) => said[from]!.filter((text) => text.includes('Pushed.')).length
    const wait = (who: (from: string) => boolean, message: string) => expect.poll(() => agents.filter((from) => !who(from)).map((from) => [from, said[from]!.at(-1)]), { ...SOON, message }).toEqual([])
    await wait((from) => pushes(from) > 1, 'who has not pushed yet')

    await order({ token: tokens[0], revoke: true })
    await wait((from) => pushes(from) < said[from]!.length, 'who still pushes with the old token')
    await asOwner(org, (c) => c.call('git.connections.rotate', { params: { orgId: org.id, installationId: installation.id }, body: { token: tokens[1]! } }))
    const before = Object.fromEntries(agents.map((from) => [from, pushes(from)]))
    await wait((from) => pushes(from) > before[from]! + 2, 'who does not push with the new token')
    test.info().annotations.push({ type: 'pushes that GitLab refused', description: agents.map((from) => `${from}: ${said[from]!.length - pushes(from)}`).join(', ') })

    isGoingOn = false
    for (const id of chats) {
      await expect.poll(async () => (await rpc.call<{ isProcessing?: boolean }>('sessions:getMessages', id)).isProcessing ?? false, SOON).toBe(false)
      const { messages } = await rpc.call<{ messages: unknown[] }>('sessions:getMessages', id)
      expect(tokens.filter((token) => JSON.stringify(messages).includes(token))).toEqual([])
    }
  } finally {
    await claude.close()
  }
})
