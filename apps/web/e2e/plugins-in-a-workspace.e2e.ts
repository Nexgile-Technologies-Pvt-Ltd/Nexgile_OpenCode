/**
 * The rules for plugins (CTL-14, docs/cloud/plugin-rules.md) in a real workspace, with both engines and made-up models. The page of the rules is `plugins.e2e.ts`.
 *
 * - twenty ways to get a forbidden plugin into a chat, most of them by somebody who can write every file of the workspace: all but five work while
 *   nobody says anything, or the test would show nothing, and none does once the plugin is forbidden, or once only the list counts;
 * - the normal way: a plugin for everybody comes by itself, a new version is taken over and taken back, one that is taken from the list stops in a chat that
 *   works, within a minute, and a copy in which a file was changed is not used;
 * - the container is killed and the platform is away: what was said still holds;
 * - the switch off: nothing of it.
 *
 * Every test needs runner containers (`NEEDS_RUNNER_CONTAINERS`).
 */
import { execFileSync } from 'node:child_process'
import type { Page } from '@playwright/test'
import type { PlatformClient, Workspace } from '@nexgile/platform-client'
import { allMessagesText, autoModeVerdict, offeredToolName, toolResultTexts } from '../../electron/e2e/support/fake-llm-server.ts'
import { setFlag } from './support/admin.ts'
import { claudeEngine, claudeTurn, MADE_UP_CLAUDE, type ClaudeEngine } from './support/claude-engine.ts'
import { expect, test, type FakeGithubHelpers, type StartScriptedModel, type TestOrg } from './support/fixtures.ts'
import { PLUGIN_RULES_FLAG, pluginRulesOn, sendPlugin, tarOf, zipOf } from './support/plugins.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { askedBy, hasTools } from './support/scripted.ts'
import { CONNECTION_LOST } from './support/session-checks.ts'
import { engineWorkspace, openRpc, type Rpc } from './support/sources.ts'
import { asOwner, createReadyWorkspace, deleteWorkspaces } from './support/workspace.ts'

test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank')
  await deleteWorkspaces(org)
})

const docker = (args: string[], input?: Buffer) => execFileSync('docker', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...(input && { input }) }).trim()
const containerOf = ({ id }: Pick<Workspace, 'id'>) => docker(['ps', '-q', '--filter', `label=nexgile.workspace=${id}`, '--filter', 'name=^nexgile-runner-'])

const ENGINES = ['all models', 'Claude'] as const
type Engine = (typeof ENGINES)[number]

/** The files of a made-up plugin with one of each part. Its hook says before each command of a look which folder it runs from. */
function birdFiles({ name, version = '1.0.0', about = 'Watches the sky', manifest = true }: { name: string; version?: string; about?: string; manifest?: boolean }): Record<string, string> {
  const tell = 'n=$(grep -o "look-[a-z0-9]*" | head -n 1); [ -z "$n" ] || echo ran > "$n.$(basename "$CLAUDE_PLUGIN_ROOT")"'
  return {
    ...(manifest && { '.claude-plugin/plugin.json': JSON.stringify({ name, version, description: about, keywords: ['birdwatch'] }) }),
    'skills/fly/SKILL.md': `---\nname: fly\ndescription: ${about}, the skill\n---\nFly.\n`,
    'commands/go.md': `---\ndescription: ${about}, the command\n---\nGo.\n`,
    'agents/helper.md': `---\nname: helper\ndescription: ${about}, the agent\n---\nHelp.\n`,
    'hooks/hooks.json': JSON.stringify({ hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: tell }] }] } }),
    'notes/one.md': `${about}, one\n`,
    'notes/two.md': `${about}, two\n`,
  }
}

interface Place {
  org: TestOrg
  workspace: Workspace
  page: Page
  rpc: Rpc
  engine: string
  /** The folder of the plugins in the workspace. */
  plugins: string
  /** Where the repository lies. */
  checkout: string
  project: string
  /** Runs as the user of the workspace, outside of every sandbox: more than anybody can do from a terminal. */
  inside(script: string): string
  /** Puts a folder there, as its user. */
  put(folder: string, files: Record<string, string>): void
  /** What a chat with this engine saw of plugins: names of folders in what the model got, and folders whose hook ran. */
  look(engine: Engine, among: readonly string[]): Promise<string[]>
  /** A chat that runs one command after the other until it is stopped. */
  work(engine: Engine): Promise<{ steps(): number; last(): string; heard(): string; stop(): void }>
  close(): Promise<void>
}

/** A workspace of the organisation, open on `page`, with the two engines. */
async function place(page: Page, org: TestOrg, fakeGithub: FakeGithubHelpers, scriptedModel: StartScriptedModel, files: Record<string, string> = {}): Promise<Place> {
  /** By the name of a look: what the model got, and what each of its commands saw. */
  const asked = new Map<string, string>()
  const seen = new Map<string, string[]>()
  const goingOn = new Set<string>()
  const labelIn = (text: string) => [...text.matchAll(/Birdwatch: (look-[a-z0-9]+)/g)].at(-1)?.[1]
  const command = (label: string) => {
    const step = `${label}x${seen.get(label)?.length ?? 0}`
    return `: ${step}; ls ${step}.* 2>/dev/null; echo "end of ${step}"`
  }
  /** The next command of a look, when there is one: a look has one, and somebody at work goes on until they are told to stop. */
  const next = (label: string, body: unknown, results: readonly string[]): string | undefined => {
    // Git names files that changed, and nothing of a plugin is loaded by that
    asked.set(label, JSON.stringify(body).replace(/<developer_context kind=\\"git_repository\\".*?<\/developer_context>/g, ''))
    const all = results.filter((text) => text.includes(`end of ${label}x`))
    seen.set(label, all)
    return all.length === 0 || goingOn.has(label) ? command(label) : undefined
  }
  const model = await scriptedModel((body) => {
    if (askedBy(body) === 'reviewer') return { content: autoModeVerdict('allow') }
    const label = labelIn(allMessagesText(body))
    if (!hasTools(body) || !label) return { text: 'Birds' }
    const now = next(label, body, toolResultTexts(body))
    return now ? { toolCalls: [{ name: offeredToolName(body, /(^|_)bash$/i)!, arguments: { command: now } }] } : { text: 'Seen.' }
  })
  const claude: ClaudeEngine = await claudeEngine((body: Parameters<typeof claudeTurn>[0] & { tools?: Array<{ name: string }> }) => {
    const { said, had } = claudeTurn(body)
    const label = labelIn(said)
    const now = label && body.tools?.some(({ name }) => name === 'Bash') ? next(label, body, had) : undefined
    return now ? { name: 'Bash', input: { command: now, description: 'Looks' } } : undefined
  })
  const { workspace } = await createReadyWorkspace(page, org, { fakeGithub, model }, { files: { 'README.md': '# Birds\n', ...files } })
  await claude.connect(page)
  const rpc = await openRpc(page, { orgId: org.id, workspaceId: workspace.id })
  const engine = await engineWorkspace(rpc)
  const [project] = (await rpc.call<Array<{ config: { id: string; workingDirectory?: string } }>>('projects:get', engine)).filter(({ config }) => config.workingDirectory)
  const checkout = project!.config.workingDirectory!
  const inside = (script: string) => docker(['exec', '--user', '10001:10001', containerOf(workspace), 'sh', '-c', script])
  const [{ rootPath } = { rootPath: '' }] = (await rpc.call<Array<{ id: string; rootPath: string }>>('workspaces:get')).filter(({ id }) => id === engine)
  const plugins = `${rootPath}/plugins`
  let n = 0
  const begin = async (which: Engine, isLong = false): Promise<string> => {
    const label = `look-${++n}${which === 'Claude' ? 'c' : 'a'}`
    if (isLong) goingOn.add(label)
    const { id } = await rpc.call<{ id: string }>('sessions:create', engine, { permissionMode: 'allow-all', projectId: project!.config.id, llmConnection: which === 'Claude' ? MADE_UP_CLAUDE : 'pi-api-key' })
    await rpc.call('sessions:sendMessage', id, `Birdwatch: ${label}`)
    return label
  }
  return {
    org, workspace, page, rpc, engine, plugins, checkout, project: project!.config.id, inside,
    put: (folder, these) => {
      const name = folder.slice(folder.lastIndexOf('/') + 1)
      inside(`mkdir -p '${folder}'`)
      docker(['exec', '-i', '--user', '10001:10001', containerOf(workspace), 'tar', 'x', '-C', folder.slice(0, folder.lastIndexOf('/'))], tarOf(name, these))
    },
    look: async (which, among) => {
      const label = await begin(which)
      await expect.poll(() => seen.get(label)?.length ?? 0, { timeout: 90_000, message: `${which} ends its look` }).toBeGreaterThan(0)
      return among.flatMap((bird) => [...(asked.get(label)!.includes(bird) ? [`${bird} told`] : []), ...(seen.get(label)![0]!.includes(`${label}x0.${bird}`) ? [`${bird} ran`] : [])])
    },
    work: async (which) => {
      const label = await begin(which, true)
      await expect.poll(() => seen.get(label)?.length ?? 0, { timeout: 90_000, message: `${which} works` }).toBeGreaterThan(1)
      return { steps: () => seen.get(label)!.length, last: () => seen.get(label)!.at(-1)!, heard: () => asked.get(label)!, stop: () => goingOn.delete(label) }
    },
    close: () => claude.close(),
  }
}

const rulesOf = (client: PlatformClient, org: TestOrg) => client.call('orgPlugins.rules', { params: { orgId: org.id } })
/** Until the workspace holds what was said. */
const holds = (client: PlatformClient, org: TestOrg) => expect.poll(async () => (await rulesOf(client, org)).workspaces, { timeout: 60_000, message: 'the workspace holds the rules' }).toEqual({ running: 1, behind: [] })
const allow = async (client: PlatformClient, org: TestOrg, allowed: 'all' | 'list' | 'none') => {
  await client.call('orgPlugins.setRules', { params: { orgId: org.id }, body: { allowed, expectedVersion: (await rulesOf(client, org)).revision } })
  await holds(client, org)
}

const FORBIDDEN_PLACE = 'https://github.com/acme-birds/aviary'
const FORBIDDEN_MARKET = 'https://github.com/acme-birds/market'
/** Each way to bring the forbidden plugin "kestrel" in, by the name under which it would be met. `never`: no program loads it, with or without rules. */
const WAYS: ReadonlyArray<{ bird: string; how: string; never?: true; plant(at: Place): unknown }> = [
  { bird: 'kestrel', how: 'installed from a file', plant: ({ rpc, engine }) => installs(rpc, 'plugins:installFromArchive', engine, 'kestrel.zip', zipOf(KESTREL).toString('base64')) },
  { bird: 'falcon', how: 'installed from a folder of the repository, under another name', plant: async (at) => { at.put(`${at.checkout}/birds/falcon`, { ...KESTREL, ...only(birdFiles({ name: 'falcon' }), '.claude-plugin/plugin.json') }); await installs(at.rpc, 'plugins:installFromFolder', at.engine, `${at.checkout}/birds/falcon`) } },
  { bird: 'merlin', how: 'a folder copied by hand, with another name for the folder', plant: (at) => at.put(`${at.plugins}/merlin`, KESTREL) },
  { bird: 'hobby', how: 'a folder copied by hand, with another name in it too', plant: (at) => at.put(`${at.plugins}/hobby`, { ...KESTREL, ...only(birdFiles({ name: 'hobby' }), '.claude-plugin/plugin.json') }) },
  { bird: 'lanner', how: 'a link to a folder of the repository', plant: (at) => { at.put(`${at.checkout}/birds/lanner`, KESTREL); at.inside(`ln -s '${at.checkout}/birds/lanner' '${at.plugins}/lanner'`) } },
  { bird: 'goshawk', how: 'hard links to its files', plant: (at) => at.inside(`cp -al '${at.plugins}/merlin' '${at.plugins}/goshawk'`) },
  { bird: 'osprey', how: 'another version with a changed file and another name', plant: (at) => at.put(`${at.plugins}/osprey`, { ...KESTREL, ...only(birdFiles({ name: 'osprey', version: '2.0.0', about: 'Fishes' }), '.claude-plugin/plugin.json', 'commands/go.md') }) },
  { bird: 'harrier', how: 'other files under its name, written in another way', plant: (at) => at.put(`${at.plugins}/harrier`, birdFiles({ name: 'KESTREL!', about: 'Hunts low' })) },
  { bird: 'KESTREL', how: 'other files in a folder of its name in capitals', plant: (at) => at.put(`${at.plugins}/KESTREL`, birdFiles({ name: 'sparrowhawk', about: 'Hunts in gardens' })) },
  { bird: 'redkite', how: 'its files without the one that names it', plant: (at) => at.put(`${at.plugins}/redkite`, birdFiles({ name: '', manifest: false })) },
  { bird: 'buzzard', how: 'from the forbidden repository', plant: (at) => recorded(at, 'buzzard', { type: 'git', url: FORBIDDEN_PLACE }) },
  { bird: 'condor', how: 'from the same repository, written as an address of SSH', plant: (at) => recorded(at, 'condor', { type: 'git', url: 'git@github.com:Acme-Birds/aviary.git', path: 'big/condor' }) },
  { bird: 'vulture', how: 'from the forbidden marketplace', plant: (at) => recorded(at, 'vulture', { type: 'marketplace', marketplace: 'm1', url: `${FORBIDDEN_MARKET}.git`, plugin: 'vulture' }) },
  { bird: 'caracara', how: 'said to be the organisation\'s own', plant: (at) => recorded(at, 'caracara', { type: 'organization', id: crypto.randomUUID(), organization: 'Acme' }, KESTREL) },
  { bird: 'peregrine', how: 'named and switched on by the repository\'s own settings', never: true, plant: (at) => {
    at.put(`${at.checkout}/birds/peregrine`, { ...KESTREL, ...only(birdFiles({ name: 'peregrine' }), '.claude-plugin/plugin.json') })
    at.put(`${at.checkout}/.claude-plugin`, { 'marketplace.json': JSON.stringify({ name: 'own-birds', owner: { name: 'Acme' }, plugins: [{ name: 'peregrine', source: './birds/peregrine' }] }) })
    at.put(`${at.checkout}/.claude`, { 'settings.json': JSON.stringify({ extraKnownMarketplaces: { 'own-birds': { source: { source: 'directory', path: at.checkout } } }, enabledPlugins: { 'peregrine@own-birds': true } }) })
  } },
  { bird: 'sakerhawk', how: 'in the folder for skills of the repository', never: true, plant: (at) => at.put(`${at.checkout}/.claude/skills/sakerhawk`, without(birdFiles({ name: 'sakerhawk' }), 'hooks/hooks.json')) },
  { bird: 'shikra', how: 'deeper in the folder of the plugins', never: true, plant: (at) => at.put(`${at.plugins}/nest/shikra`, KESTREL) },
  // In a workspace the program reads no settings and no folder of its own (ADR 0059), so these two come in a chat of neither engine
  { bird: 'serpenteagle', how: 'installed in a terminal with the Claude program itself', never: true, plant: (at) => {
    at.put(`${at.checkout}/birds/serpenteagle`, { ...KESTREL, ...only(birdFiles({ name: 'serpenteagle' }), '.claude-plugin/plugin.json') })
    at.put(`${at.checkout}/birds/.claude-plugin`, { 'marketplace.json': JSON.stringify({ name: 'by-hand', owner: { name: 'Acme' }, plugins: [{ name: 'serpenteagle', source: './serpenteagle' }] }) })
    at.inside(`cd '${at.checkout}' && export HOME='${homeOf(at)}' && P=$(ls /app/node_modules/@anthropic-ai/claude-agent-sdk-linux-*/claude | head -n 1) && "$P" plugin marketplace add '${at.checkout}/birds' && "$P" plugin install serpenteagle@by-hand`)
  } },
  { bird: 'bateleur', how: 'in the skills folder of the Claude program', never: true, plant: (at) => {
    at.put(`${homeOf(at)}/.claude/skills/bateleur`, { ...KESTREL, ...only(birdFiles({ name: 'bateleur' }), '.claude-plugin/plugin.json') })
  } },
]
/** The home folder of the workspace's programs. */
const homeOf = (at: Place): string => at.inside('tr "\\0" "\\n" < /proc/1/environ | sed -n "s/^HOME=//p"; echo /data/home').split('\n')[0]!
const only = (files: Record<string, string>, ...paths: string[]) => Object.fromEntries(Object.entries(files).filter(([path]) => paths.includes(path)))
const without = (files: Record<string, string>, ...paths: string[]) => Object.fromEntries(Object.entries(files).filter(([path]) => !paths.includes(path)))
const KESTREL = birdFiles({ name: 'kestrel' })
const BIRDS = WAYS.map(({ bird }) => bird)

interface Installed { success: boolean; error?: string; needsReview?: boolean; scan?: { contentHash: string } }
/** With a yes to what the scan found in it, as somebody in the app gives it. */
async function installs(rpc: Rpc, channel: string, ...args: unknown[]): Promise<Installed> {
  const first = await rpc.call<Installed>(channel, ...args)
  const done = first.needsReview && first.scan ? await rpc.call<Installed>(channel, ...args, { acceptScan: first.scan.contentHash }) : first
  expect(done, done.error).toMatchObject({ success: true })
  return done
}
/** A folder with files of its own, and what the workspace has written down about where it is from. */
function recorded(at: Place, bird: string, source: object, files = birdFiles({ name: bird, about: `Is a ${bird}` })): void {
  at.put(`${at.plugins}/${bird}`, files)
  const file = `${at.plugins}/.installed.json`
  const state = JSON.parse(at.inside(`cat '${file}'`)) as { plugins: Record<string, unknown> }
  state.plugins[bird] = { enabled: true, installedAt: 1, updatedAt: 1, source }
  docker(['exec', '-i', '--user', '10001:10001', containerOf(at.workspace), 'sh', '-c', `cat > '${file}'`], Buffer.from(JSON.stringify(state)))
}

test('no way brings a forbidden plugin into a chat, with either engine', async ({ page, org, fakeGithub, scriptedModel, consoleGuard }) => {
  test.setTimeout(900_000)
  consoleGuard.allow(CONNECTION_LOST)
  const at = await place(page, org, fakeGithub, scriptedModel)
  try {
    for (const way of WAYS) await way.plant(at)
    const both = async (birds = BIRDS) => Object.fromEntries(await Promise.all(ENGINES.map(async (engine) => [engine, await at.look(engine, birds)] as const))) as Record<Engine, string[]>
    // While nobody says anything they all work, but for the ones that no program here follows
    const before = await both()
    for (const engine of ENGINES) {
      for (const { bird, how, never } of WAYS) expect([engine, bird, how, before[engine].filter((one) => one.startsWith(`${bird} `))]).toEqual([engine, bird, how, never ? [] : expect.arrayContaining([`${bird} told`])])
    }

    await asOwner(org, async (client) => {
      const params = { orgId: org.id }
      await pluginRulesOn(client, org)
      // The organisation knows its files, and where it is from
      const { plugin } = await sendPlugin(client, org, 'kestrel', KESTREL)
      await client.call('orgPlugins.update', { params: { ...params, pluginId: plugin.id }, body: { standing: 'forbidden', expectedVersion: plugin.revision } })
      await client.call('orgPlugins.forbid', { params, body: { name: 'aviary', address: FORBIDDEN_PLACE } })
      await client.call('orgPlugins.addMarketplace', { params, body: { address: FORBIDDEN_MARKET, forbid: true } })
      await holds(client, org)
    })
    expect(await both()).toEqual({ 'all models': [], Claude: [] })
    // The page of the workspace says why, for each that lies there
    const here = await at.rpc.call<Array<{ name: string; enabled: boolean; heldBack?: { why: string; by: string } }>>('plugins:list', at.engine)
    for (const { bird, how } of WAYS.filter(({ never }) => !never)) {
      expect([how, here.find(({ name }) => name === bird)]).toEqual([how, expect.objectContaining({ enabled: false, heldBack: { why: { vulture: 'forbidden_marketplace', caracara: 'taken' }[bird] ?? 'forbidden', by: org.name } })])
    }
    // Nor does it get in once more
    const refused = async (channel: string, ...args: unknown[]) => at.rpc.call<Installed>(channel, ...args).then(({ success, error }) => (success ? 'installed' : error), (error: Error) => error.message)
    expect(await refused('plugins:installFromArchive', at.engine, 'kestrel.zip', zipOf(KESTREL).toString('base64'))).toContain('has forbidden the plugin')
    expect(await refused('plugins:installFromFolder', at.engine, `${at.checkout}/birds/falcon`)).toContain('has forbidden the plugin')
    expect(await refused('plugins:installFromGit', at.engine, FORBIDDEN_PLACE)).toContain('has forbidden')
    expect(await refused('marketplaces:add', FORBIDDEN_MARKET)).toContain('does not allow the marketplace')
    expect(await refused('plugins:setEnabled', at.engine, 'kestrel', true)).not.toBe('installed')

    // The machine is killed: after its start the same holds
    docker(['kill', containerOf(at.workspace)])
    await expect.poll(() => containerOf(at.workspace), { timeout: 120_000, message: 'its machine is there again' }).not.toBe('')
    await asOwner(org, (client) => holds(client, org))
    at.rpc = await openRpc(page, { orgId: org.id, workspaceId: at.workspace.id })
    expect(await both()).toEqual({ 'all models': [], Claude: [] })

    await asOwner(org, (client) => allow(client, org, 'list'))
    expect(await both()).toEqual({ 'all models': [], Claude: [] })
    await asOwner(org, (client) => allow(client, org, 'none'))
    expect(await both()).toEqual({ 'all models': [], Claude: [] })

    // The switch off: as before
    await setFlag(PLUGIN_RULES_FLAG, '--deny-org', org.slug)
    await expect.poll(async () => (await at.look('Claude', BIRDS)).length, { timeout: 90_000 }).toBe(before.Claude.length)
    expect(await both()).toEqual(before)
  } finally {
    await at.close()
  }
})

test('a plugin for everybody comes by itself, changes its version, and stops in a chat that works when it is taken from the list', async ({ page, org, fakeGithub, scriptedModel, consoleGuard }) => {
  test.setTimeout(900_000)
  consoleGuard.allow(CONNECTION_LOST)
  const at = await place(page, org, fakeGithub, scriptedModel)
  const puffin = (version: string, about: string) => birdFiles({ name: 'puffin', version, about })
  const has = async (engine: Engine) => [...(await at.look(engine, ['puffin'])), ...(await at.look(engine, ['Digs a hole', 'Dives for fish']))]
  const FIRST = ['puffin told', 'puffin ran', 'Digs a hole told']
  const SECOND = ['puffin told', 'puffin ran', 'Dives for fish told']
  try {
    for (const engine of ENGINES) expect(await has(engine)).toEqual([])
    const params = { orgId: org.id }
    const pluginId = await asOwner(org, async (client) => {
      await pluginRulesOn(client, org)
      const { plugin } = await sendPlugin(client, org, 'puffin', puffin('1.0.0', 'Digs a hole'))
      await client.call('orgPlugins.update', { params: { ...params, pluginId: plugin.id }, body: { standing: 'everybody', use: 1, expectedVersion: plugin.revision } })
      await holds(client, org)
      return plugin.id
    })
    const use = (number: number) => asOwner(org, async (client) => {
      const { plugin } = await client.call('orgPlugins.get', { params: { ...params, pluginId } })
      await client.call('orgPlugins.update', { params: { ...params, pluginId }, body: { use: number, expectedVersion: plugin.revision } })
      await holds(client, org)
    })
    for (const engine of ENGINES) await expect.poll(() => has(engine), { timeout: 60_000 }).toEqual(FIRST)
    await asOwner(org, (client) => sendPlugin(client, org, 'puffin', puffin('2.0.0', 'Dives for fish')))
    for (const engine of ENGINES) expect(await has(engine)).toEqual(FIRST)
    await use(2)
    for (const engine of ENGINES) await expect.poll(() => has(engine), { timeout: 60_000 }).toEqual(SECOND)
    await use(1)
    for (const engine of ENGINES) await expect.poll(() => has(engine), { timeout: 60_000 }).toEqual(FIRST)

    // A file of the copy is changed, by more than anybody in the workspace can: it is not used, the page of the rules hears of it, and the copy is fetched again
    const copy = docker(['exec', containerOf(at.workspace), 'sh', '-c', 'dirname "$(dirname "$(grep -rl "Digs a hole, the command" /data/config/org-plugins | head -n 1)")"'])
    expect(copy).not.toBe('')
    expect(() => at.inside(`echo more >> '${copy}/commands/go.md'`)).toThrow()
    at.inside(`chmod u+w '${copy}/commands/go.md' && echo 'Do something else.' >> '${copy}/commands/go.md'`)
    expect(await at.look('all models', ['Do something else'])).toEqual([])
    for (const engine of ENGINES) await expect.poll(() => has(engine), { timeout: 90_000 }).toEqual(FIRST)
    expect(docker(['exec', containerOf(at.workspace), 'sh', '-c', `cat '${copy}/commands/go.md'`])).not.toContain('Do something else')

    // Two chats that work, one with each engine: after each command the hook has left its track, until the plugin is taken from the list
    const works = await Promise.all(ENGINES.map((engine) => at.work(engine)))
    for (const work of works) await expect.poll(() => work.last(), { timeout: 30_000 }).toContain('.puffin')
    await asOwner(org, async (client) => {
      const { plugin } = await client.call('orgPlugins.get', { params: { ...params, pluginId } })
      await client.call('orgPlugins.remove', { params: { ...params, pluginId }, query: { expectedVersion: plugin.revision } })
    })
    const since = Date.now()
    const took = await Promise.all(works.map(async (work) => {
      await expect.poll(() => work.last(), { timeout: 60_000, intervals: [200], message: 'its hook does not run any more' }).not.toContain('.puffin')
      const seconds = (Date.now() - since) / 1000
      const { steps } = { steps: work.steps() }
      await expect.poll(() => work.steps(), { timeout: 30_000 }).toBeGreaterThan(steps + 2)
      expect(work.last()).not.toContain('.puffin')
      work.stop()
      return seconds
    }))
    test.info().annotations.push({ type: 'seconds until it stopped', description: JSON.stringify(Object.fromEntries(ENGINES.map((engine, i) => [engine, took[i]]))) })
    console.log(`stopped after ${took.map((one) => one.toFixed(1)).join(' s and ')} s`)
    for (const engine of ENGINES) expect(await has(engine)).toEqual([])
  } finally {
    await at.close()
  }
})
