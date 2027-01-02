/**
 * Two people save the same thing. Whoever saves second and says what they began from (`basedOn`) writes over nobody:
 * the workspace refuses, and what is stored stays. Without `basedOn` (an older page, a program) it is as before.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { CONFIG_DIR } from '@nexgile/shared/config/paths'
import { appendProjectMemoryEntry, createProject, loadProject, type LoadedProject } from '@nexgile/shared/projects'
import { addProjectMemoryEntry, listProjectMemoryEntries } from '@nexgile/shared/memory'
import type { SteeringFile, SteeringFileInput } from '@nexgile/shared/steering'
import type { LoadedHook } from '@nexgile/shared/hooks/types'
import type { RpcServer, HandlerFn, RequestContext } from '@nexgile/server-core/transport'
import type { HandlerDeps } from '../handler-deps'
import { registerAutomationsHandlers } from './automations'
import { registerHooksHandlers } from './hooks'
import { registerProjectsHandlers } from './projects'
import { registerSettingsHandlers } from './settings'
import { registerSteeringHandlers } from './steering'

const WORKSPACE_ID = 'ws-two-people'
const configFile = join(CONFIG_DIR, 'config.json')
let savedConfig: string | null = null
let root: string
let slug: string

const handlers = new Map<string, HandlerFn>()
const pushed: unknown[][] = []
const server: RpcServer = {
  handle(channel, handler) { handlers.set(channel, handler) },
  push(channel, target, ...args) { pushed.push([channel, target, args[0]]) },
  async invokeClient() { return undefined },
  hasClientCapability() { return false },
  findClientsWithCapability() { return [] },
}
const noop = () => {}
const deps = {
  sessionManager: {} as HandlerDeps['sessionManager'],
  oauthFlowStore: {} as HandlerDeps['oauthFlowStore'],
  platform: {
    appRootPath: '/', resourcesPath: '/', isPackaged: false, appVersion: '0.0.0-test', isDebugMode: true,
    logger: { info: noop, warn: noop, error: noop, debug: noop },
    imageProcessor: { getMetadata: async () => null, process: async () => Buffer.from('') },
  },
} as HandlerDeps
const ctx: RequestContext = { clientId: 'c1', workspaceId: WORKSPACE_ID, webContentsId: 1 }
/** As over the wire: a field that is undefined does not arrive. */
const call = async <T>(channel: string, ...args: unknown[]): Promise<T> =>
  await handlers.get(channel)!(ctx, ...args.map(arg => (arg === undefined ? undefined : JSON.parse(JSON.stringify(arg))))) as T
const refused = (call: Promise<unknown>) => expect(call).rejects.toMatchObject({ code: 'CHANGED_MEANWHILE' })

beforeAll(() => {
  savedConfig = existsSync(configFile) ? readFileSync(configFile, 'utf-8') : null
  registerProjectsHandlers(server, deps)
  registerSteeringHandlers(server, deps)
  registerHooksHandlers(server, deps)
  registerAutomationsHandlers(server, deps)
  registerSettingsHandlers(server, deps)
})
afterAll(() => {
  if (savedConfig === null) rmSync(configFile, { force: true })
  else writeFileSync(configFile, savedConfig)
})
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'two-people-'))
  mkdirSync(CONFIG_DIR, { recursive: true })
  writeFileSync(configFile, JSON.stringify({
    workspaces: [{ id: WORKSPACE_ID, name: 'Two people', slug: 'two-people', rootPath: root, createdAt: 1 }],
    activeWorkspaceId: WORKSPACE_ID,
  }))
  slug = createProject(root, { name: 'Shop' }).slug
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

const shop = (): LoadedProject => loadProject(root, slug)!

describe('the instructions of a workstream', () => {
  const save = (details: string, basedOn?: { details: string }) => call(RPC_CHANNELS.projects.UPDATE, WORKSPACE_ID, slug, { details }, basedOn)

  it('the second of two who began from the same is refused, and the first one\'s words stay', async () => {
    await save('Write tests.', { details: '' })
    await refused(save('Write in German.', { details: '' }))
    expect(shop().config.details).toBe('Write tests.')
    await save('Write tests.\nWrite in German.', { details: 'Write tests.' })
    expect(shop().config.details).toBe('Write tests.\nWrite in German.')
  })

  it('a colleague emptied them meanwhile: that counts as a change', async () => {
    await save('Write tests.')
    await save('', { details: 'Write tests.' })
    expect(shop().config).not.toHaveProperty('details')
    await refused(save('Write tests!', { details: 'Write tests.' }))
    expect(shop().config).not.toHaveProperty('details')
  })

  it('without a word of what they began from it is saved, as by an older page', async () => {
    await save('one')
    await save('two')
    expect(shop().config.details).toBe('two')
  })

  it('another setting that somebody changed meanwhile is no reason to refuse', async () => {
    await save('one')
    await call(RPC_CHANNELS.projects.UPDATE, WORKSPACE_ID, slug, { name: 'Lamp shop' })
    await save('two', { details: 'one' })
    expect(shop().config).toMatchObject({ name: 'Lamp shop', details: 'two' })
  })

  it('two at the very same moment: one is saved, one is told', async () => {
    const answers = await Promise.allSettled([save('mine', { details: '' }), save('theirs', { details: '' })])
    expect(answers.map(answer => answer.status).sort()).toEqual(['fulfilled', 'rejected'])
  })
})

describe('the environment of a workstream', () => {
  const save = (input: unknown, basedOn?: unknown) => call(RPC_CHANNELS.projects.SAVE_ENVIRONMENT, WORKSPACE_ID, slug, input, basedOn)
  const region = { variables: [{ name: 'REGION', value: 'eu' }] }

  it('the first variable of a colleague is not taken away by somebody who began from an empty one', async () => {
    await save(region, {})
    await refused(save({ runCommand: 'bun run dev' }, {}))
    await save({ ...region, runCommand: 'bun run dev' }, region)
    expect(shop().config.environment).toMatchObject({ ...region, runCommand: 'bun run dev' })
  })

  it('the names of secrets are not part of the form: a new one is no reason to refuse', async () => {
    await save(region, {})
    const { updateProject } = await import('@nexgile/shared/projects')
    updateProject(root, slug, { environment: { ...region, secretNames: ['TOKEN'] } })
    await save({ ...region, setupCommand: 'bun install' }, region)
    expect(shop().config.environment).toMatchObject({ secretNames: ['TOKEN'], setupCommand: 'bun install' })
  })
})

describe('a rule', () => {
  const input = (body: string, more: Partial<SteeringFileInput> = {}): SteeringFileInput => ({ name: 'style', inclusion: 'always', body, ...more })
  const create = () => call<SteeringFile>(RPC_CHANNELS.steering.CREATE, WORKSPACE_ID, null, 'workspace', input('Short sentences.'))
  const save = (next: SteeringFileInput, basedOn?: Partial<SteeringFileInput>) => call<SteeringFile>(RPC_CHANNELS.steering.SAVE, WORKSPACE_ID, null, 'workspace', 'style', next, basedOn)

  it('the second one is refused, for its text and for when it holds', async () => {
    const { inclusion, body } = await create()
    await save(input('Short sentences.\nNo slang.'), { inclusion, body })
    await refused(save(input('Long sentences.'), { inclusion, body }))
    const now = await save(input('Short sentences.\nNo slang.', { inclusion: 'manual', description: 'For letters' }))
    await refused(save(input(now.body, { inclusion: 'always' }), { inclusion: 'manual', body: now.body }))
    await save(input('Short.', { inclusion: 'manual' }), { inclusion: 'manual', description: 'For letters', body: now.body })
  })

  it('an agent or a pull writes the file: that is a change too', async () => {
    const { inclusion, body, path } = await create()
    writeFileSync(path, 'From the repository.\n')
    await refused(save(input('Mine.'), { inclusion, body }))
    expect(readFileSync(path, 'utf-8')).toBe('From the repository.\n')
  })
})

describe('a hook', () => {
  const hook = (command: string, more = {}) => ({ name: 'Lint', trigger: 'manual', action: { type: 'shell', command }, ...more })
  const save = (payload: object) => call<LoadedHook>(RPC_CHANNELS.hooks.SAVE, WORKSPACE_ID, { scope: 'project', ...payload })

  it('the second one is refused, and the command of the first stays', async () => {
    const made = await save({ hook: hook('bun run lint'), createOnly: true })
    await save({ id: made.id, hook: hook('bun run lint --fix'), basedOn: made.hook })
    await refused(save({ id: made.id, hook: hook('bun run check'), basedOn: made.hook }))
    const now = await call<{ hook: LoadedHook }>(RPC_CHANNELS.hooks.GET, WORKSPACE_ID, 'project', made.id)
    expect(now.hook.hook.action).toEqual({ type: 'shell', command: 'bun run lint --fix' })
    await save({ id: made.id, hook: hook('bun run check'), basedOn: now.hook.hook })
  })

  it('… also when it was only switched off', async () => {
    const made = await save({ hook: hook('bun run lint'), createOnly: true })
    await call(RPC_CHANNELS.hooks.SET_ENABLED, WORKSPACE_ID, 'project', made.id, false)
    await refused(save({ id: made.id, hook: hook('bun run check', { enabled: true }), basedOn: made.hook }))
  })
})

describe('a scheduled task', () => {
  const task = { workspaceId: WORKSPACE_ID, name: 'Report', prompt: 'Write the report.', cron: '0 9 * * *', timezone: 'UTC' }
  const began = { name: task.name, prompt: task.prompt, cron: task.cron, timezone: task.timezone }
  const save = (id: string, more: object, basedOn?: object) => call(RPC_CHANNELS.automations.UPDATE_SCHEDULE, { ...task, id, ...more, ...(basedOn ? { basedOn } : {}) })
  const stored = () => JSON.parse(readFileSync(join(root, 'automations.json'), 'utf-8')).automations.SchedulerTick[0]

  it('the second one is refused, for its words and for its times', async () => {
    const { id } = await call<{ id: string }>(RPC_CHANNELS.automations.CREATE_SCHEDULE, task)
    await save(id, { prompt: 'Write a short report.' }, began)
    await refused(save(id, { cron: '0 8 * * *' }, began))
    expect(stored()).toMatchObject({ cron: '0 9 * * *', actions: [{ prompt: 'Write a short report.' }] })
    await save(id, { prompt: 'Write a short report.', cron: '0 8 * * *' }, { ...began, prompt: 'Write a short report.' })
    await refused(save(id, {}, { ...began, prompt: 'Write a short report.' }))
  })

  it('switched off meanwhile, or run: no reason to refuse', async () => {
    const { id } = await call<{ id: string }>(RPC_CHANNELS.automations.CREATE_SCHEDULE, task)
    const file = join(root, 'automations.json')
    const config = JSON.parse(readFileSync(file, 'utf-8'))
    config.automations.SchedulerTick[0].enabled = false
    writeFileSync(file, JSON.stringify(config))
    await save(id, { prompt: 'Write two reports.' }, began)
    expect(stored()).toMatchObject({ enabled: false, actions: [{ prompt: 'Write two reports.' }] })
  })

  it('a task without a name has none, also where the page calls it by its first words', async () => {
    const { id } = await call<{ id: string }>(RPC_CHANNELS.automations.CREATE_SCHEDULE, { ...task, name: undefined })
    await save(id, { name: 'Report' }, { ...began, name: undefined })
    await refused(save(id, { name: 'Another' }, { ...began, name: undefined }))
  })
})

describe('a note of the memory', () => {
  const update = (input: object) => call<{ id: string } | null>(RPC_CHANNELS.memory.UPDATE_ENTRY, WORKSPACE_ID, { projectId: shop().config.id, ...input })
  const notes = () => listProjectMemoryEntries(root, slug).map(note => note.content)

  it('one that somebody changed or deleted is not found, and nothing is written over', async () => {
    const note = addProjectMemoryEntry(root, slug, 'We ship on Fridays.')!
    await update({ id: note.id, content: 'We ship on Mondays.' })
    expect(await update({ id: note.id, content: 'We ship daily.' })).toBeNull()
    expect(notes()).toEqual(['We ship on Mondays.'])
  })

  it('the words for a deleted one become a note of their own, below the others', async () => {
    addProjectMemoryEntry(root, slug, 'We ship on Fridays.')
    const back = await update({ id: '', content: 'The shop closes at six.', putBack: true })
    expect(back?.id).toBeString()
    expect(notes()).toEqual(['We ship on Fridays.', 'The shop closes at six.'])
    expect(await update({ id: '', content: '  ', putBack: true })).toBeNull()
  })

  it('the windows of the workspace hear of every note that a person or an agent writes, changes or deletes, once for several in a row', async () => {
    const told = async (what: () => unknown) => {
      pushed.length = 0
      await what()
      await Bun.sleep(80)
      return pushed.filter(([channel]) => channel === RPC_CHANNELS.projects.CHANGED)
    }
    const once = [[RPC_CHANNELS.projects.CHANGED, { to: 'workspace', workspaceId: WORKSPACE_ID }, WORKSPACE_ID]]
    expect(await told(() => { for (const note of ['One', 'Two', 'Three']) appendProjectMemoryEntry(root, slug, '2026-12-31T09:00:00Z, A chat', note) })).toEqual(once)
    const [first] = listProjectMemoryEntries(root, slug)
    expect(await told(() => update({ id: first!.id, content: 'One, changed.' }))).toEqual(once)
    const second = listProjectMemoryEntries(root, slug)[1]!
    expect(await told(() => call(RPC_CHANNELS.memory.DELETE_ENTRY, WORKSPACE_ID, { scope: 'project', id: second.id, projectId: shop().config.id }))).toEqual(once)
    expect(await told(() => call(RPC_CHANNELS.memory.CLEAR_PROJECT, WORKSPACE_ID, shop().config.id))).toEqual(once)
    // nothing was there to change, and a project outside of every workspace has no window
    expect(await told(() => update({ id: first!.id, content: 'Gone' }))).toEqual([])
    const elsewhere = mkdtempSync(join(tmpdir(), 'two-people-elsewhere-'))
    expect(await told(() => appendProjectMemoryEntry(elsewhere, 'shop', 'A chat', 'Note'))).toEqual([])
    rmSync(elsewhere, { recursive: true, force: true })
  })
})
