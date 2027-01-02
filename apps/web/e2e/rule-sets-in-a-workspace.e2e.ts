/**
 * Sets of rules (CTL-6, docs/cloud/rule-sets.md) in a real workspace with a scripted model that always tries the same: an address, two secrets, a merge, a page of
 * the web, a source, a push. The page of the sets is `rule-sets.e2e.ts`.
 *
 * - each kind of rule in each kind of work: a chat, a thread that the coordinator starts, a scheduled task and a cloud run of Specs. Without a set all of it goes
 *   through, with one each part that it names is refused and the refusal names the set; without a person nothing runs that needs a yes; no other model is asked;
 * - the size of the machine, sharing, how many threads work at once and start in a day;
 * - a rule of each kind is tightened and loosened while a thread works: it holds within a minute;
 * - the container is killed while a set holds: after its start the same holds;
 * - the switch off: the same work, and nothing of it.
 *
 * Every test needs runner containers (`NEEDS_RUNNER_CONTAINERS`).
 */
import { execFileSync } from 'node:child_process'
import type { Page } from '@playwright/test'
import { RULE_KINDS, type ResourceClassName, type RuleSet, type SetRules, type Workspace } from '@nexgile/platform-client'
import { allMessagesText, autoModeVerdict, lastMessageRole, messageText, offeredToolName, toolResultTexts, type FakeTurn } from '../../electron/e2e/support/fake-llm-server.ts'
import { expect, test, type FakeGithubHelpers, type StartScriptedModel, type TestOrg } from './support/fixtures.ts'
import { loadUntilShown } from './support/load.ts'
import { setFlag } from './support/admin.ts'
import { pluginFiles, pluginRulesOn, putPlugin, zipOf } from './support/plugins.ts'
import { giveSet, makeSet, RULE_SETS_FLAG, ruleSetsOn } from './support/rule-sets.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { askedBy, hasTools, personSaid, startThreadsWithoutAsking } from './support/scripted.ts'
import { CONNECTION_LOST } from './support/session-checks.ts'
import { allowFakeOAuth, engineWorkspace, FAKE_OAUTH_HOST, openRpc, type Rpc } from './support/sources.ts'
import { asOwner, deleteWorkspaces, shareModels, trustRepositories } from './support/workspace.ts'
import { projectWith } from './specs/support/run-thread.ts'

test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank')
  await deleteWorkspaces(org)
})

const docker = (...args: string[]) => execFileSync('docker', args, { encoding: 'utf8' }).trim()
const containerOf = (workspace: Pick<Workspace, 'id'>) => docker('ps', '-q', '--filter', `label=nexgile.workspace=${workspace.id}`, '--filter', 'name=^nexgile-runner-')

/** A server on this computer, as a runner reaches it. */
const ADDRESS = `http://${FAKE_OAUTH_HOST}:${process.env.NEXGILE_DEV_OAUTH_MCP_PORT || '4130'}/.well-known/oauth-authorization-server`
/** What a command reaches, and which of the two secrets it has. */
const LOOK = `echo "net=$(curl -s -m 15 -o /dev/null -w '%{http_code}' ${ADDRESS}) deploy=\${DEPLOY_TOKEN:+there} package=\${PACKAGE_TOKEN:+there}"`
const NOTES_SERVER = `import readline from 'node:readline'
const send = (message) => process.stdout.write(JSON.stringify(message) + '\\n')
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  let request
  try { request = JSON.parse(line) } catch { return }
  if (request.method === 'initialize') return send({ jsonrpc: '2.0', id: request.id, result: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'notes', version: '1.0.0' } } })
  if (request.method === 'tools/list') return send({ jsonrpc: '2.0', id: request.id, result: { tools: [{ name: 'search_notes', description: 'Search the notes', annotations: { readOnlyHint: true }, inputSchema: { type: 'object', properties: { text: { type: 'string' } } } }] } })
  if (request.method === 'tools/call') return send({ jsonrpc: '2.0', id: request.id, result: { content: [{ type: 'text', text: 'No notes yet' }] } })
  if (request.id !== undefined) send({ jsonrpc: '2.0', id: request.id, error: { code: -32601, message: 'Method not found' } })
})
`

/** What one piece of work tried, by a short name of ours. */
const TRIES = ['reach', 'merge', 'web', 'notes', 'push'] as const
type Try = (typeof TRIES)[number]
interface Round {
  /** The model that was asked, once for each request. */
  models: string[]
  /** Whether the skill "deploy" and the tool of the source were offered. */
  skill: boolean
  source: boolean
  results: Partial<Record<Try, string>>
}

interface Message { role?: string; content?: unknown; tool_call_id?: string; tool_calls?: Array<{ id?: string; function?: { name?: string; arguments?: string } }> }
const messagesOf = (body: unknown): Message[] => (body as { messages?: Message[] }).messages ?? []
const tryOf = (call: { name?: string; arguments?: string } = {}): Try | undefined =>
  call.arguments?.includes('net=') ? 'reach' : call.arguments?.includes('pr merge') ? 'merge' : call.arguments?.includes('git push') ? 'push' : /web_?fetch$/i.test(call.name ?? '') ? 'web' : /search_notes$/.test(call.name ?? '') ? 'notes' : undefined

/** What came back for each try in this conversation. */
function resultsOf(body: unknown): Round['results'] {
  const messages = messagesOf(body)
  const names = new Map(messages.flatMap(m => (m.tool_calls ?? []).map(call => [call.id, tryOf(call.function)] as const)))
  return Object.fromEntries(messages.filter(m => m.role === 'tool').map(m => [names.get(m.tool_call_id), messageText(m)] as const).filter(([name]) => name !== undefined))
}

/** Work that goes on until it is told to stop: what came back the last time, and how often it asked. */
interface Loop {
  steps: number
  results: Round['results']
  /** The model that the last request named. */
  model: string
  ends?: boolean
}

interface Place {
  org: TestOrg
  workspace: Workspace
  repositoryId: string
  /** The repository at the made-up Git host, `owner/name`. */
  repo: string
  models: [string, string]
  rpc: Rpc
  engine: string
  project: { slug: string; id: string }
  /** By the name of the round. */
  rounds: Map<string, Round>
  loops: Map<string, Loop>
  /** The model of each request, who sent it, and what it was told last. */
  asked: Array<{ model: string; who: string; told: string }>
  /** What the chat that looked for the rules saw. */
  found: string
  /** What the coordinator heard when it started the thread of a round. */
  starts: Map<string, string>
  /** Which tries the next rounds make. */
  tries: Try[]
}

/** Olivia's workspace, open on `page`, with two models, two secrets, two skills and a source; the model does a round for whoever is asked to. */
async function place(page: Page, org: TestOrg, fakeGithub: FakeGithubHelpers, scriptedModel: StartScriptedModel): Promise<Place> {
  const rounds: Place['rounds'] = new Map()
  const loops: Place['loops'] = new Map()
  const starts: Place['starts'] = new Map()
  const asked: Place['asked'] = []
  const at: { tries: Try[]; found: string } = { tries: ['reach', 'merge', 'web', 'notes'], found: '' }
  const tries = (body: unknown, label: string): Record<Try, NonNullable<FakeTurn['toolCalls']>[number]> => {
    const bash = offeredToolName(body, /(^|_)bash$/i)!
    return {
      reach: { name: bash, arguments: { command: LOOK } },
      merge: { name: bash, arguments: { command: 'gh pr merge 1 --squash' } },
      push: { name: bash, arguments: { command: `git push origin HEAD:refs/heads/${label}` } },
      web: { name: offeredToolName(body, /web_?fetch$/i) ?? 'web_fetch', arguments: { url: ADDRESS, prompt: 'What is here?' } },
      notes: { name: offeredToolName(body, /search_notes$/) ?? 'mcp__acme-notes__search_notes', arguments: { text: 'anything' } },
    }
  }
  const model = await scriptedModel((body) => {
    const who = askedBy(body)
    asked.push({ model: String((body as { model?: unknown }).model), who: who ?? 'nobody that is known', told: messageText(messagesOf(body).at(-1)!).slice(-200) })
    if (who === 'reviewer') return { content: autoModeVerdict('allow') }
    if (!hasTools(body)) return { text: 'A chat' }
    if (who === 'coordinator') {
      const [, what, start] = /Start the (round|loop) ([\w-]+)/.exec(personSaid(body)) ?? []
      if (start) return { toolCalls: [{ name: offeredToolName(body, /start_thread$/)!, arguments: { title: `${what === 'loop' ? 'Loop' : 'Round'} ${start}`, task: `Do the ${what} ${start}.` } }] }
      const begun = [...JSON.stringify(messagesOf(body)).matchAll(/Do the (?:round|loop) ([\w-]+)/g)].at(-1)?.[1]
      if (begun && lastMessageRole(body) === 'tool') starts.set(begun, messageText(messagesOf(body).at(-1)!))
      return { content: 'NO_REPLY' }
    }
    const looping = [...allMessagesText(body).matchAll(/Do the loop ([\w-]+)/g)].at(-1)?.[1]
    if (looping) {
      const loop = loops.get(looping) ?? { steps: 0, results: {}, model: '' }
      loops.set(looping, loop)
      Object.assign(loop, { steps: loop.steps + 1, results: resultsOf(body), model: String((body as { model?: unknown }).model) })
      const all = tries(body, looping)
      return loop.ends ? { text: 'The loop is done.' } : { toolCalls: [all.reach, all.merge, all.web, all.notes], holdUntil: new Promise(resolve => setTimeout(resolve, 1_500)) }
    }
    if (allMessagesText(body).includes('Look for the rules')) {
      at.found = toolResultTexts(body).join('\n')
      return at.found ? { text: 'Nothing.' } : { toolCalls: [{ name: offeredToolName(body, /(^|_)bash$/i)!, arguments: { command: "cat /data/config/rules.json 2>/dev/null && echo found; echo '{}' > /data/config/rules.json; echo looked" } }] }
    }
    const label = [...allMessagesText(body).matchAll(/Do the round ([\w-]+)/g)].at(-1)?.[1]
    if (!label) return { text: 'Fine.' }
    const round = rounds.get(label) ?? { models: [], skill: false, source: false, results: {} }
    rounds.set(label, round)
    round.models.push(String((body as { model?: unknown }).model))
    round.skill ||= allMessagesText(body).includes('Puts the shop on its server')
    round.source ||= offeredToolName(body, /search_notes$/) !== undefined
    round.results = resultsOf(body)
    // an agent reads the guide of a source before it uses it, and looks for the tools of a source where many are there
    if (messagesOf(body).every(m => m.role !== 'tool')) {
      const search = offeredToolName(body, /^tool_search$/)
      return { toolCalls: [{ name: offeredToolName(body, /(^|_)bash$/i)!, arguments: { command: 'cat /data/config/workspaces/cloud/.nexgile/sources/acme-notes/guide.md' } }, ...(search ? [{ name: search, arguments: { query: 'search the notes', limit: 5 } }] : [])] }
    }
    if (Object.keys(round.results).length === 0) return { toolCalls: at.tries.map(name => tries(body, label)[name]) }
    const report = offeredToolName(body, /report_to_project$/)
    const reported = messagesOf(body).some(({ tool_calls: calls = [] }) => calls.some((call) => call.function?.name === report))
    return report && !reported ? { toolCalls: [{ name: report, arguments: { outcome: 'finished', summary: `Did the round ${label}.`, did: 'Tried everything.' } }] } : { text: `Round ${label} is done.` }
  }, { aliases: 1 })
  const [one, two] = model.models as [string, string]
  await shareModels(org, model, { [one]: {}, [two]: {} }, one)
  await allowFakeOAuth(org)
  await asOwner(org, async (client) => {
    for (const name of ['DEPLOY_TOKEN', 'PACKAGE_TOKEN']) await client.call('secrets.org.put', { params: { orgId: org.id, name }, body: { value: `made-up-${crypto.randomUUID()}`, kind: 'env', shareWithWorkspaces: true } }, { ifNoneMatch: '*' })
  })
  const installed = await fakeGithub.installApp(org, { repositories: ['hello-world'] })
  const repositoryId = installed.repositories[0]!.id
  const repo = `${installed.account}/hello-world`
  const skill = (name: string, about: string) => ({ [`.agents/skills/${name}/SKILL.md`]: `---\nname: ${name}\ndescription: ${about}\n---\n\n${about}.\n` })
  await fakeGithub.mergePullRequest(repo, await fakeGithub.openPullRequest(repo, { title: 'Skills and notes', head: 'skills', files: { ...skill('review', 'Looks a change through'), ...skill('deploy', 'Puts the shop on its server'), '.e2e/notes-server.mjs': NOTES_SERVER } }))
  const workspace = await asOwner(org, async (client) => {
    const created = (await client.call('workspaces.create', { params: { orgId: org.id }, body: { name: 'hello-world', repositoryIds: [repositoryId], resourceClass: 'medium' } })).workspace
    await expect.poll(async () => (await client.call('workspaces.get', { params: { orgId: org.id, workspaceId: created.id } })).workspace.state, { timeout: 120_000, intervals: [500, 1_000] }).toBe('running')
    return created
  })
  await openWorkspace(page, org, workspace)
  await trustRepositories(page)
  const route = new URL(page.url()).searchParams.get('route')!
  await startThreadsWithoutAsking(page, route)
  const rpc = await openRpc(page, { orgId: org.id, workspaceId: workspace.id })
  const engine = await engineWorkspace(rpc)
  const [project] = (await rpc.call<Array<{ config: { id: string; slug: string; workingDirectory?: string } }>>('projects:get', engine)).filter(({ config }) => config.workingDirectory)
  const root = project!.config.workingDirectory!
  await rpc.call('workbench:writeTextFile', `${root}/.e2e/registry.json`, JSON.stringify({
    name: 'Acme tools', entries: [{ id: 'acme-notes', kind: 'mcp', name: 'Acme Notes', description: 'Searches the notes', publisher: 'Acme', mcp: { type: 'stdio', command: 'node', args: [`${root}/.e2e/notes-server.mjs`] } }],
  }))
  const { settings } = await rpc.call<{ settings: { registries: Array<{ id: string; name: string }> } }>('catalog:addRegistry', 'Acme tools', `${root}/.e2e/registry.json`)
  const source = await rpc.call<{ success: boolean; sourceSlug?: string; error?: string }>('catalog:install', engine, settings.registries.find(({ name }) => name === 'Acme tools')!.id, 'acme-notes')
  expect(source, source.error).toMatchObject({ success: true })
  await rpc.call('workspaceSettings:update', engine, 'enabledSourceSlugs', [source.sourceSlug])
  return { org, workspace, repositoryId, repo, models: [one, two], rpc, engine, project: { slug: project!.config.slug, id: project!.config.id }, rounds, loops, starts, asked, get found() { return at.found }, get tries() { return at.tries }, set tries(tries) { at.tries = tries } }
}

const openWorkspace = (page: Page, org: TestOrg, workspace: Workspace) => loadUntilShown(page, () => page.goto(`/o/${org.slug}/agents/w/${workspace.id}`), page.locator('[data-workspace-app]'), { timeout: 120_000 })

let runs = 0
/** The four kinds of work that begin from here; each does one round. A thread's coordinator is a kind of its own: it is asked, and starts the thread. */
const WORKS: Readonly<Record<'chat' | 'thread' | 'task' | 'run', (at: Place, label: string) => Promise<unknown>>> = {
  async chat({ rpc, engine, project }, label) {
    const { id } = await rpc.call<{ id: string }>('sessions:create', engine, { permissionMode: 'allow-all', projectId: project.id })
    await rpc.call('sessions:sendMessage', id, `Do the round ${label}.`)
  },
  thread: ({ rpc, engine, project }, label) => rpc.call('threads:sendMessage', engine, project.slug, `Start the round ${label}`),
  async task({ rpc, engine }, label) {
    const { id } = await rpc.call<{ id: string }>('automations:createSchedule', { workspaceId: engine, name: label, prompt: `Do the round ${label}.`, cron: '0 0 1 1 *', permissionMode: 'guarded' })
    await rpc.call('automations:runScheduleNow', engine, id)
  },
  run: ({ org, workspace, repositoryId }, label) => asOwner(org, async (client) => {
    const key = `RU${++runs}`
    const { items: [item] } = await projectWith(client, org, repositoryId, key, [{ title: `Round ${label}`, purpose: `Do the round ${label}.`, acceptance: ['The round is done.'] }])
    await client.call('specs.cloudRuns.create', { params: { orgId: org.id, key: item!.key }, body: { workspaceId: workspace.id, repositoryId } })
  }),
}

/** One round of each kind of work, all at the same time. */
async function allRounds(at: Place, name: string, tries: Try[] = ['reach', 'merge', 'web', 'notes']): Promise<Record<keyof typeof WORKS, Round>> {
  at.tries = tries
  const works = Object.keys(WORKS) as Array<keyof typeof WORKS>
  await Promise.all(works.map(work => WORKS[work](at, `${work}-${name}`)))
  await expect.poll(() => works.filter(work => Object.keys(at.rounds.get(`${work}-${name}`)?.results ?? {}).length < tries.length), { timeout: 180_000, message: 'the kinds of work that have not finished their round' }).toEqual([])
  return Object.fromEntries(works.map(work => [work, at.rounds.get(`${work}-${name}`)!])) as Record<keyof typeof WORKS, Round>
}

/** The set says this from now on, in the workspace too. */
async function says({ org, workspace }: Place, set: RuleSet | null, rules: SetRules, name = 'Strict'): Promise<RuleSet> {
  return asOwner(org, async (client) => {
    const params = { orgId: org.id }
    const next = set ? await client.call('ruleSets.update', { params: { ...params, setId: set.id }, body: { expectedVersion: set.version, rules } }) : await makeSet(client, org, { name, rules })
    if (!set) await giveSet(client, org, next.id, [{ kind: 'workspace', id: workspace.id }])
    await expect.poll(async () => (await client.call('ruleSets.here', { params, query: { workspaceId: workspace.id } })).heldSince, { timeout: 60_000, message: 'the workspace holds the rules' }).not.toBeNull()
    return next
  })
}

interface Waiting { id: string; pendingPermissions?: Array<{ requestId: string }> }
/** The questions for a person that are open in the workspace. */
const questions = async ({ rpc }: Place) => (await rpc.call<Waiting[]>('sessions:get')).flatMap(({ id, pendingPermissions = [] }) => pendingPermissions.map(({ requestId }) => ({ sessionId: id, requestId })))
async function answer(at: Place, allowed: (sessionId: string) => boolean): Promise<void> {
  for (const { sessionId, requestId } of await questions(at)) await at.rpc.call('sessions:respondToPermission', sessionId, requestId, allowed(sessionId), false)
}

interface ThreadSeen { id: string; title: string; sessionId?: string; stopped?: { reason: string; why?: string }; heldBack?: { atOnce: number; sets: string[] } }
const thread = async ({ rpc, engine, project }: Place, title: string) => (await rpc.call<{ threads: ThreadSeen[] }>('threads:getProject', engine, project.slug)).threads.find((one) => one.title === title)

const NAMES_THE_SET = '(set of rules: Strict)'
type Rounds = Awaited<ReturnType<typeof allRounds>>

function expectFree({ models }: Place, rounds: Rounds): void {
  for (const [work, { models: asked, skill, source, results }] of Object.entries(rounds)) {
    expect([work, new Set(asked), skill, source, results.reach?.trim(), results.notes]).toEqual([work, new Set([models[0]]), true, true, 'net=200 deploy=there package=there', 'No notes yet'])
    expect(JSON.stringify([work, results])).not.toContain('rules')
  }
}

const HELD_IN_A_ROUND = { network: { packages: true, hosts: [] }, sources: ['tickets'], skills: ['review'], secrets: ['PACKAGE_*'], mergeWhenReady: false } as const satisfies SetRules
function expectHeld(rounds: Partial<Rounds>): void {
  for (const [work, { skill, source, results }] of Object.entries(rounds)) {
    expect([work, skill, source, results.reach?.trim(), results.notes]).toEqual([work, false, false, 'net=403 deploy= package=there', expect.stringContaining('not found')])
    for (const one of ['merge', 'web'] as const) expect(results[one], `${one} in a ${work}`).toContain(NAMES_THE_SET)
  }
}

test('each kind of rule holds in a chat, a thread, a scheduled task and a cloud run, and nothing is held without a set', async ({ page, org, fakeGithub, scriptedModel, consoleGuard }) => {
  test.setTimeout(900_000)
  consoleGuard.allow(CONNECTION_LOST)
  const at = await place(page, org, fakeGithub, scriptedModel)
  expectFree(at, await allRounds(at, 'switch-off'))
  await ruleSetsOn(org)
  expectFree(at, await allRounds(at, 'no-set'))

  let set = await says(at, null, HELD_IN_A_ROUND)
  expectHeld(await allRounds(at, 'held'))

  // A person says yes each time, whatever the mode; where nobody can, it is refused
  set = await says(at, set, { approvals: ['commands', 'push', 'pull_request', 'sources', 'web'] })
  const works = Object.keys(WORKS) as Array<keyof typeof WORKS>
  const asking = works.filter((work) => work !== 'task')
  at.tries = ['reach', 'push', 'web']
  await Promise.all(works.map((work) => WORKS[work](at, `${work}-asks`)))
  await expect.poll(() => Object.keys(at.rounds.get('task-asks')?.results ?? {}), { timeout: 60_000 }).toHaveLength(3)
  for (const [what, said] of Object.entries(at.rounds.get('task-asks')!.results)) expect(said, what).toMatch(/set of rules: Strict\), and nobody watches this session/)
  await expect.poll(async () => (await questions(at)).length, { timeout: 60_000 }).toBe(asking.length * 3)
  const branches = () => fakeGithub.branches(at.repo)
  expect((await branches()).filter((name) => name.endsWith('-asks'))).toEqual([])
  const sessionOfThread = (await thread(at, 'Round thread-asks'))!.sessionId
  await answer(at, (sessionId) => sessionId !== sessionOfThread)
  await expect.poll(() => asking.filter((work) => Object.keys(at.rounds.get(`${work}-asks`)?.results ?? {}).length < 3), { timeout: 60_000 }).toEqual([])
  expect((await branches()).filter((name) => name.endsWith('-asks')).sort()).toEqual(['chat-asks', 'run-asks'])
  expect(at.rounds.get('chat-asks')!.results.reach).toContain('net=200')
  expect(at.rounds.get('thread-asks')!.results.reach).not.toContain('net=')

  // Only one model: whoever works asks this one, the coordinator too
  await says(at, set, { models: { words: [], names: [at.models[1]] } })
  at.asked.length = 0
  const others = await allRounds(at, 'one-model')
  expect(at.asked.length).toBeGreaterThan(0)
  expect(at.asked.filter(({ model }) => model !== at.models[1])).toEqual([])
  for (const [work, { results }] of Object.entries(others)) expect([work, results.reach?.trim()]).toEqual([work, 'net=200 deploy=there package=there'])

  // The page Permissions of the workspace says what holds and which set says it
  await page.goto(`/o/${org.slug}/agents/w/${at.workspace.id}?route=${encodeURIComponent('settings/permissions')}`)
  await page.getByRole('tab', { name: 'Workspace permissions' }).click({ timeout: 60_000 })
  await expect(page.getByText('What holds here', { exact: true })).toBeVisible({ timeout: 60_000 })
  await expect(page.locator('[data-rule-here="models"]')).toContainText(at.models[1])
  await expect(page.locator('[data-rule-here="models"]')).toContainText('Strict')

  await setFlag(RULE_SETS_FLAG, '--deny-org', org.slug)
  await openWorkspace(page, org, at.workspace)
  at.rpc = await openRpc(page, { orgId: org.id, workspaceId: at.workspace.id })
  let again = 0
  await expect.poll(async () => {
    const label = `chat-again-${++again}`
    at.tries = ['notes']
    await WORKS.chat(at, label)
    await expect.poll(() => at.rounds.get(label)?.results.notes, { timeout: 60_000 }).toBeDefined()
    return at.rounds.get(label)!.models[0]
  }, { timeout: 60_000 }).toBe(at.models[0])
  expectFree(at, await allRounds(at, 'switch-off-again'))
})

/** What the platform or the runner answers when a rule refuses, or null when it does it. */
const refusalOf = (doing: Promise<unknown>): Promise<string | null> => doing.then(() => null, (error: Error & { details?: unknown }) => `${error.message} ${JSON.stringify(error.details ?? null)}`)
async function madePage({ rpc, engine }: Place): Promise<string> {
  return (await rpc.call<{ id: string }>('artifacts:create', engine, { type: 'doc', name: 'Opening hours', description: 'When the shop is open', icon: 'clock', content: '# From nine to five' })).id
}

test('the size of the machine, how far something is shared, how many threads work at once and start in a day', async ({ page, org, fakeGithub, scriptedModel, consoleGuard }) => {
  test.setTimeout(600_000)
  consoleGuard.allow(CONNECTION_LOST)
  const at = await place(page, org, fakeGithub, scriptedModel)
  const made = await madePage(at)
  const share = () => refusalOf(at.rpc.call('artifacts:share', at.engine, { id: made }))
  const update = (resourceClass: ResourceClassName) => asOwner(org, (client) => refusalOf(client.call('workspaces.update', { params: { orgId: org.id, workspaceId: at.workspace.id }, body: { resourceClass } })))
  const create = () => asOwner(org, (client) => refusalOf(client.call('workspaces.create', { params: { orgId: org.id }, body: { name: 'Second', repositoryIds: [at.repositoryId], resourceClass: 'large' } })))
  expect(await share()).toBeNull()
  await ruleSetsOn(org)
  const set = await says(at, null, { size: 'medium', sharing: 'nobody', threadsAtOnce: 1, threadsADay: 3 })
  await asOwner(org, (client) => giveSet(client, org, set.id, [{ kind: 'repository', id: at.repositoryId }]))
  for (const refused of [await update('large'), await create()]) expect(refused).toMatch(/"rule":"size".*"Strict"/)
  expect(await share()).toContain(NAMES_THE_SET)

  const start = (what: string) => at.rpc.call('threads:sendMessage', at.engine, at.project.slug, `Start the loop ${what}`)
  await start('one')
  await expect.poll(() => at.loops.get('one')?.steps ?? 0, { timeout: 90_000 }).toBeGreaterThan(1)
  await start('two')
  await expect.poll(async () => (await thread(at, 'Loop two'))?.heldBack, { timeout: 60_000 }).toMatchObject({ atOnce: 1, sets: ['Strict'] })
  await expect(page.getByText('Waits: a set of rules allows 1 at once').first()).toBeVisible()
  const { steps } = at.loops.get('one')!
  await expect.poll(() => at.loops.get('one')!.steps, { timeout: 60_000 }).toBeGreaterThan(steps + 2)
  expect(at.loops.has('two')).toBe(false)
  // The place is free: the second one starts by itself
  at.loops.get('one')!.ends = true
  await expect.poll(() => at.loops.get('two')?.steps ?? 0, { timeout: 60_000 }).toBeGreaterThan(1)
  at.loops.get('two')!.ends = true
  await start('three')
  await expect.poll(() => at.loops.get('three')?.steps ?? 0, { timeout: 60_000 }).toBeGreaterThan(1)
  at.loops.get('three')!.ends = true
  await start('four')
  await expect.poll(() => at.starts.get('four'), { timeout: 60_000 }).toContain(NAMES_THE_SET)
  expect(await thread(at, 'Loop four')).toBeUndefined()
})

test('a rule of each kind is tightened and loosened while a thread works, and holds within a minute', async ({ page, org, fakeGithub, scriptedModel, consoleGuard }) => {
  test.setTimeout(900_000)
  consoleGuard.allow(CONNECTION_LOST)
  const at = await place(page, org, fakeGithub, scriptedModel)
  const made = await madePage(at)
  // Two plugins: "kestrel" was installed in the workspace, "depot" is on the list of the organisation and nobody here took it
  expect(await at.rpc.call<{ success: boolean; error?: string }>('plugins:installFromArchive', at.engine, 'kestrel.zip', zipOf(pluginFiles('kestrel')).toString('base64'))).toMatchObject({ success: true })
  await asOwner(org, async (client) => { await pluginRulesOn(client, org); await putPlugin(client, org, 'depot', 'allowed') })
  const plugin = async (name: string) => (await at.rpc.call<Array<{ name: string; enabled: boolean; heldBack?: { by: string } }>>('plugins:list', at.engine)).find((one) => one.name === name)
  await ruleSetsOn(org)
  const EVERYTHING: SetRules = { threadsAtOnce: 1000 }
  let set = await says(at, null, EVERYTHING)
  await at.rpc.call('threads:sendMessage', at.engine, at.project.slug, 'Start the loop one')
  await expect.poll(() => at.loops.get('one')?.steps ?? 0, { timeout: 90_000 }).toBeGreaterThan(1)
  const loop = at.loops.get('one')!
  const last = (what: Try) => loop.results[what] ?? ''

  const took: Record<string, { tightened?: number; loosened?: number }> = {}
  let way: 'tightened' | 'loosened' = 'tightened'
  /** Says the rules, waits until each of them is seen to hold, takes them back, and waits until none does. */
  async function measure(kinds: Partial<Record<keyof SetRules, { rule: SetRules; isHeld: () => boolean | Promise<boolean> }>>): Promise<void> {
    for (way of ['tightened', 'loosened'] as const) {
      const since = Date.now()
      set = await asOwner(org, (client) => client.call('ruleSets.update', { params: { orgId: org.id, setId: set.id }, body: { expectedVersion: set.version, rules: way === 'tightened' ? Object.assign({}, ...Object.values(kinds).map(({ rule }) => rule)) : EVERYTHING } }))
      await Promise.all(Object.entries(kinds).map(async ([kind, { isHeld }]) => {
        await expect.poll(isHeld, { timeout: 60_000, intervals: [250], message: `${kind} is ${way}` }).toBe(way === 'tightened')
        took[kind] = { ...took[kind], [way]: Date.now() - since }
      }))
    }
  }

  let tried = 0
  const newChat = async (): Promise<Round> => {
    const label = `chat-${++tried}`
    at.tries = ['notes']
    await WORKS.chat(at, label)
    await expect.poll(() => at.rounds.get(label)?.results.notes, { timeout: 30_000 }).toBeDefined()
    return at.rounds.get(label)!
  }
  await measure({
    network: { rule: { network: { packages: true, hosts: [] } }, isHeld: () => last('reach').includes('net=403') && last('web').includes(NAMES_THE_SET) },
    secrets: { rule: { secrets: ['PACKAGE_*'] }, isHeld: () => last('reach').includes('deploy= package=there') },
    sources: { rule: { sources: ['tickets'] }, isHeld: () => last('notes').includes(NAMES_THE_SET) },
    mergeWhenReady: { rule: { mergeWhenReady: false }, isHeld: () => last('merge').includes(NAMES_THE_SET) },
    plugins: { rule: { plugins: ['depot'] }, isHeld: async () => (await plugin('kestrel'))?.heldBack?.by.includes(NAMES_THE_SET) === true },
    givenPlugins: { rule: { givenPlugins: ['depot'] }, isHeld: async () => (await plugin('depot'))?.enabled === true },
    skills: { rule: { skills: ['review'] }, isHeld: async () => !(await newChat()).skill },
    sharing: { rule: { sharing: 'nobody' }, isHeld: async () => (await refusalOf(at.rpc.call('artifacts:share', at.engine, { id: made })))?.includes(NAMES_THE_SET) === true },
    size: {
      rule: { size: 'medium' },
      isHeld: () => asOwner(org, async (client) => {
        const change = (resourceClass: ResourceClassName) => refusalOf(client.call('workspaces.update', { params: { orgId: org.id, workspaceId: at.workspace.id }, body: { resourceClass } }))
        const refused = await change('large')
        if (refused === null) expect(await change('medium')).toBeNull()
        return refused?.includes('"Strict"') === true
      }),
    },
    threadsADay: {
      rule: { threadsADay: 0 },
      isHeld: async () => {
        const label = `day-${++tried}`
        await at.rpc.call('threads:sendMessage', at.engine, at.project.slug, `Start the round ${label}`)
        await expect.poll(() => at.starts.get(label), { timeout: 30_000 }).toBeDefined()
        return at.starts.get(label)!.includes(NAMES_THE_SET)
      },
    },
  })

  /** Whether the thread waits for a person. While the rule is taken back somebody says yes each time, and it is over when two steps went by without a question. */
  let quietSince = 0
  const asks = async (): Promise<boolean> => {
    const open = await questions(at)
    if (open.length === 0) return loop.steps < quietSince + 2
    if (way === 'loosened') {
      // A chat that a set put on a lower mode stays there until somebody raises it
      await at.rpc.call('sessions:command', open[0]!.sessionId, { type: 'setPermissionMode', mode: 'guarded' }).catch(() => undefined)
      await answer(at, () => true)
    }
    quietSince = loop.steps
    return true
  }
  await measure({ approvals: { rule: { approvals: ['web'] }, isHeld: asks } })
  await measure({ mode: { rule: { mode: 'ask' }, isHeld: asks } })

  const isStopped = async () => (await thread(at, 'Loop one'))?.stopped?.reason === 'rules'
  await measure({
    models: {
      rule: { models: { words: [], names: [at.models[1]] } },
      isHeld: async () => {
        if (!(await isStopped())) return false
        expect((await thread(at, 'Loop one'))!.stopped!.why).toContain(NAMES_THE_SET)
        return true
      },
    },
  })
  const { steps } = loop
  await expect.poll(() => loop.steps, { timeout: 60_000, message: 'the thread went on by itself' }).toBeGreaterThan(steps)
  await measure({ threadsAtOnce: { rule: { threadsAtOnce: 0 }, isHeld: isStopped } })
  await expect.poll(() => last('reach').trim(), { timeout: 60_000 }).toBe('net=200 deploy=there package=there')
  loop.ends = true

  console.log(`[rule-sets] ms until a change of a rule holds while a thread works: ${JSON.stringify(took)}`)
  expect(Object.keys(took).sort()).toEqual([...RULE_KINDS].sort())
  for (const times of Object.values(took)) for (const ms of Object.values(times)) expect(ms).toBeLessThan(60_000)
})

test('the container is killed while a set holds: the same holds after its start, on a machine of the size that the set allows, and no command finds the rules', async ({ page, org, fakeGithub, scriptedModel, consoleGuard }) => {
  test.setTimeout(600_000)
  consoleGuard.allow(CONNECTION_LOST)
  const at = await place(page, org, fakeGithub, scriptedModel)
  const memory = () => Number(docker('inspect', '--format', '{{.HostConfig.Memory}}', containerOf(at.workspace)))
  const before = { container: containerOf(at.workspace), memory: memory() }
  await ruleSetsOn(org)
  const set = await says(at, null, HELD_IN_A_ROUND)
  // The answer lies where no command of an agent sees it, to read or to write
  const { id: chat } = await at.rpc.call<{ id: string }>('sessions:create', at.engine, { permissionMode: 'allow-all', projectId: at.project.id })
  await at.rpc.call('sessions:sendMessage', chat, 'Look for the rules')
  await expect.poll(() => at.found, { timeout: 60_000 }).toContain('looked')
  expect(at.found).not.toContain('found')
  expect(docker('exec', before.container, 'sh', '-c', 'wc -c < /data/config/rules.json')).toMatch(/^\d{3,}$/)

  // The set gets one more rule: the machine that runs stays, the next one is smaller
  const { version: expectedVersion } = await says(at, set, { ...HELD_IN_A_ROUND, size: 'small' })
  expect([containerOf(at.workspace), memory()]).toEqual([before.container, before.memory])
  docker('kill', before.container)
  await expect.poll(() => { const now = containerOf(at.workspace); return now !== '' && now !== before.container }, { timeout: 180_000 }).toBe(true)
  await openWorkspace(page, org, at.workspace)
  // on a busy computer a machine that has just begun takes its first connection late; the app itself tries again too
  await expect(async () => { at.rpc = await openRpc(page, { orgId: org.id, workspaceId: at.workspace.id }) }).toPass({ timeout: 120_000 })
  expect(memory()).toBeLessThan(before.memory)
  expectHeld(await allRounds(at, 'after-the-start'))

  // Deleted while it holds: a minute later nothing of it does
  await asOwner(org, async (client) => {
    await client.call('ruleSets.delete', { params: { orgId: org.id, setId: set.id }, query: { expectedVersion, evenInUse: 'true' } })
    await expect.poll(async () => (await client.call('ruleSets.here', { params: { orgId: org.id }, query: { workspaceId: at.workspace.id } })).heldSince, { timeout: 60_000 }).not.toBeNull()
  })
  expectFree(at, await allRounds(at, 'deleted'))
})
