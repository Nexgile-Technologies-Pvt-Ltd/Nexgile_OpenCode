/** The tools of MCP servers that nobody has written for the Runtime, joined with the seven calls of a memory service (REM-2): proposed, learned, tried and used. */
import { afterEach, describe, expect, test } from 'bun:test'
import { toolDigest } from '@nexgile/agent-spec/mcp'
import type { MemoryCheckId } from '@nexgile/agent-spec/memory-service'
import { fastClock } from '../../__tests__/world.ts'
import { NEWER, OLDER } from '../../../../connectors/mcp/settings.ts'
import type { Json, JsonObject } from '../../../../contracts/index.ts'
import { MEMORY_TOOL_STYLES, memoryTools, type MadeUpToolsMemory, madeUpToolsMemory, type MadeUpToolsOptions } from '../../../../testing/index.ts'
import { Kept, noFaults } from '../../../../testing/made-up-cloud-memories.ts'
import { MadeUpServer, type ServerOptions } from '../../../../testing/made-up-mcp-server.ts'
import { MEMORY_SERVICES } from '../../kinds.ts'
import { ServiceIdentities } from '../../identities.ts'
import { memoryServiceSchema, type MemoryServiceSettings } from '../../settings.ts'
import type { Trial } from '../../trial.ts'
import { offeredTools } from '../tools.ts'

const never = new AbortController().signal
/** What waits for seconds does not wait here. */
const clock = fastClock({ from: Date.now(), times: 20 })
const open: MadeUpToolsMemory[] = []
afterEach(async () => {
  for (const one of open.splice(0)) await one.service.close()
})
async function server(options: MadeUpToolsOptions = {}): Promise<MadeUpToolsMemory> {
  const made = madeUpToolsMemory(options)
  await made.service.open()
  open.push(made)
  return made
}
const read = (value: Json): MemoryServiceSettings => memoryServiceSchema(MEMORY_SERVICES.mcp).parse(value)
const parts = (made: MadeUpToolsMemory, settings: MemoryServiceSettings, key = made.key) => ({ settings, key: async () => key, fetch: made.fetch, identities: new ServiceIdentities({ fetch: made.fetch, clock }) })
const tried = (made: MadeUpToolsMemory, { join = made.chosen(), key, mayLearn = true }: { join?: JsonObject; key?: string; mayLearn?: boolean } = {}): Promise<Trial> =>
  MEMORY_SERVICES.mcp.trial(parts(made, read({ ...(made.setting() as JsonObject), join }), key), { waitMs: 2_000, clock, signal: never, mayLearn })
const servers = (made: MadeUpToolsMemory) => new ServiceIdentities({ fetch: made.fetch, clock }).servers
const wrongOnes = (trial: Trial): MemoryCheckId[] => (trial.checked ?? []).filter(({ is }) => is === 'wrong').map(({ id }) => id)

describe.each([...MEMORY_TOOL_STYLES])('%s', (style) => {
  test('the tools are proposed as an administrator would choose them, and the trial finds out where the answers have the entries', async () => {
    const made = await server({ style })
    const { proposal, server: about, tools } = await offeredTools(servers(made), { address: made.setting().address as string, key: made.key }, never)
    expect(about).toEqual({ name: `made-up-${style}`, version: '1' })
    expect(proposal as JsonObject).toEqual(made.chosen())
    expect(tools.every(({ problem }) => problem === null)).toBe(true)
    const trial = await tried(made)
    expect(trial).toMatchObject({ ok: true })
    expect(trial.join as unknown as JsonObject).toEqual(made.joined())
    expect(trial.checked!.filter(({ is }) => is !== 'ok').map(({ id, is }) => [id, is])).toEqual({ ledger: [], notes: [['find', 'missing'], ['forget', 'missing']], keys: [['find', 'missing'], ['forget', 'missing']], facts: [['forget', 'missing']], subjects: [] }[style] as never)
    // nothing of the trial is left
    expect(made.shown()).toEqual([])
  })
})

test('the digest is the one that a package pins', async () => {
  const made = await server()
  const { tools } = await offeredTools(servers(made), { address: made.setting().address as string, key: made.key }, never)
  expect(tools.map(({ digest }) => digest)).toEqual(await Promise.all(memoryTools(new Kept(noFaults(), Date.now), {}).tools.map(({ name, description, inputSchema }) => toolDigest({ name, description: description as string, inputSchema, outputSchema: null })) as Promise<string>[]))
})

describe('what a server does wrong is found, and it is not taken', () => {
  const WRONG: Array<[what: string, options: MadeUpToolsOptions, checks: MemoryCheckId[], words: RegExp]> = [
    ['it takes any key', { takesAnyKey: true }, ['wrong_key', 'no_key'], /answers 200 to "read", must be 401/],
    ['whoever forgets one person forgets everybody', { forgetsEverybody: true }, ['forget', 'areas'], /has deleted entries of another owner, too/],
    ['it lists 50 at most, and says nothing of the others', { style: 'facts', listsAtMost: 50 }, ['pages'], /entries of one owner are not in the list|its list/],
  ]
  test.each(WRONG)('%s', async (_what, options, checks, words) => {
    const made = await server(options)
    const trial = await tried(made)
    expect(trial).toMatchObject({ ok: false, problem: 'wrong', message: expect.stringMatching(words) })
    expect(wrongOnes(trial)).toEqual(checks)
    expect(trial.join).toBeUndefined()
    // also what the list does not show at first
    expect(made.shown()).toEqual([])
  }, 20_000)

  const UNCLEAR: Array<[what: string, options: MadeUpToolsOptions, change: (join: JsonObject) => void, at: string[], words: RegExp]> = [
    ['it deletes everything when it is asked for one', { deletesEverything: true }, () => {}, ['delete'], /delete_memory: it has deleted the other made-up entry too/],
    ['it writes facts of its own out of a text', {}, (join) => delete ((join.write as JsonObject).give as JsonObject).infer, ['list', 'text'], /get_memories: the made-up entries are not in its answer 15 seconds after "add_memory" took them.*turns that off/],
    ['it takes no text', { refuses: { tools: ['add_memory'], says: 'The plan of made-up-key-of-a-server is over.' } }, () => {}, ['write'], /It answers an error to "add_memory": "The plan of .* is over\."/],
    ['its list shows nothing', { refuses: { tools: ['get_memories'], says: 'Not today.' } }, () => {}, ['list'], /"get_memories": "Not today\."/],
    ['it does not delete', { refuses: { tools: ['delete_memory'], says: 'Nobody may do that.' } }, () => {}, ['delete'], /delete_memory: no entry goes away with the id at "id"\. It answers an error to "delete_memory": "Nobody may do that\."/],
  ]
  test.each(UNCLEAR)('%s', async (_what, options, change, at, words) => {
    const made = await server(options)
    const join = made.chosen()
    change(join)
    const trial = await tried(made, { join })
    expect(trial).toMatchObject({ ok: false, problem: 'wrong', at, message: expect.stringMatching(words) })
    expect(JSON.stringify(trial)).not.toContain(made.key)
  })
})

test.each(['ledger', 'notes', 'subjects'] as const)('%s: a trial whose time is up in the middle takes away what it has written', async (style) => {
  const made = await server({ style })
  const ends = new AbortController()
  let [asked, most] = [0, 0]
  const fetch: typeof made.fetch = async (...given) => {
    if (++asked === 60) ends.abort()
    const answer = await made.fetch(...given)
    most = Math.max(most, made.kept.size)
    return answer
  }
  const trial = await MEMORY_SERVICES.mcp.trial({ ...parts(made, read({ ...(made.setting() as JsonObject), join: made.chosen() })), fetch, identities: new ServiceIdentities({ fetch, clock }) }, { waitMs: 2_000, clock, signal: ends.signal, mayLearn: true })
  expect(trial).toMatchObject({ ok: false, problem: 'away', message: 'It did not answer in time.' })
  expect([most > 1, made.shown()]).toEqual([true, []])
}, 30_000)

test('a wrong key is the key, and an address where nobody is is away', async () => {
  const made = await server()
  expect(await tried(made, { key: 'another-one' })).toMatchObject({ ok: false, problem: 'key', message: 'It does not take the key (401).' })
  await expect(offeredTools(servers(made), { address: made.setting().address as string, key: 'schlüssel-1' }, never)).rejects.toMatchObject({ code: 'key', message: 'The key has a sign in it that cannot be sent.' })
  await made.service.close()
  expect(await tried(made)).toMatchObject({ ok: false, problem: 'away' })
})

test('a key in a header of its own, and an address with a slash at its end that stays', async () => {
  const made = await server({ header: 'X-Api-Key' })
  expect(await tried(made)).toMatchObject({ ok: true })
  expect(read({ ...(made.setting() as JsonObject), address: 'https://tools.acme.example/mcp/' }).address).toBe('https://tools.acme.example/mcp/')
})

describe('what an administrator joins', () => {
  const wrong = async (style: MadeUpToolsOptions['style'], change: (join: Record<string, { tool: string; digest: string; give: JsonObject }>) => void): Promise<string[]> => {
    const made = await server({ style })
    const join = made.chosen() as unknown as Parameters<typeof change>[0]
    change(join)
    const got = memoryServiceSchema(MEMORY_SERVICES.mcp).safeParse({ ...(made.setting() as JsonObject), join })
    if (!got.success) return got.error.issues.map(({ path, message }) => `${path.join('.')} ${message}`)
    const trial = await MEMORY_SERVICES.mcp.trial(parts(made, got.data), { waitMs: 2_000, clock, signal: never, mayLearn: true })
    expect(made.kept.size).toBe(0)
    return trial.ok ? [] : [`${trial.at?.join('.')} ${trial.message}`]
  }
  test('what cannot work is said before anything is written', async () => {
    expect(await wrong('ledger', ({ write }) => delete write!.give.content)).toEqual(['join.write needs "{text}" in one of its fields: the text of the entry'])
    expect(await wrong('ledger', ({ write }) => delete write!.give.user_id)).toEqual(['list', 'find', 'forget'].map((call) => `join.${call} asks with "{owner}", and no entry is written with it: put it into a field of "write" too`))
    expect(await wrong('ledger', ({ forget }) => delete forget!.give.user_id)).toEqual([expect.stringContaining('join.forget needs "{owner}" in one of its fields')])
    expect(await wrong('ledger', ({ find }) => delete find!.give.user_id)).toEqual([expect.stringContaining('join.find needs "{owner}" or "{share}" in one of its fields')])
    expect(await wrong('ledger', ({ find }) => (find!.give = { user_id: '{owner}', query: 'a dog' }))).toEqual(['join.find needs "{question}" in one of its fields'])
    expect(await wrong('ledger', ({ delete: one }) => (one!.give.memory_id = 'all'))).toEqual([expect.stringContaining('join.delete needs "{id}" in one of its fields')])
    expect(await wrong('ledger', ({ change }) => (change!.give.text = 'the same text'))).toEqual(['join.change needs "{text}" in one of its fields: the new text'])
    expect(await wrong('ledger', ({ read }) => (read!.give.memory_id = '{name}'))).toEqual(['join.write needs "{name}" in one of its fields, because another tool asks for an entry by it'])
    expect(await wrong('ledger', ({ write }) => (write!.give.tags = ['{question}']))).toEqual([expect.stringContaining('join.write.give.tags.0 has "{question}", which the Runtime does not have for this call. It has {text}')])
    expect(await wrong('ledger', ({ list }) => (list!.give.limit = '{page}'))).toEqual([expect.stringContaining('goes through its pages in one way')])
    expect(await wrong('ledger', ({ write }) => (write!.give.api_key = 'made-up-1234567890'))).toEqual(['join.write.give.api_key looks like a key or a password. The key of the server is given with its address'])
    expect(await wrong('notes', ({ write }) => delete write!.give.title)).toEqual(['write.give.title write.give.title is missing: the tool wants this field always.'])
    expect(await wrong('notes', ({ write }) => (write!.give.colour = 'red'))).toEqual(['write.give.colour write.give.colour is no field of the tool.'])
    expect(await wrong('notes', ({ write }) => (write!.tool = 'makeNote'))).toEqual(['write.tool write.tool names "makeNote", and the server has no such tool.'])
    expect(await wrong('notes', ({ write }) => (write!.digest = `sha256:${'0'.repeat(64)}`))).toEqual([expect.stringContaining('which is described in another way now')])
    expect(await wrong('facts', ({ write, list, find }) => [write, list, find].forEach((one) => (one!.give.customer_id = '{owner}')))).toEqual([expect.stringContaining('list.give.customer_id has "{owner}", and the tool wants this field always. The Runtime also lists what is about everybody: use "{share}"')])
  })
})

describe('servers that are strict about the protocol', () => {
  /** The same tools behind a server that refuses each message that is not as its version wants it. */
  async function strict(options: Pick<ServerOptions, 'protocol' | 'streams' | 'asks'>) {
    const kept = new Kept(noFaults(), Date.now)
    const server = await new MadeUpServer({ ...memoryTools(kept, {}), signIn: 'Bearer a-made-up-key', ...options }).open()
    const settings = read({ ...(madeUpToolsMemory().setting() as JsonObject), address: server.url })
    return { kept, server, parts: { settings, key: async () => 'a-made-up-key', fetch, identities: new ServiceIdentities({ fetch, clock }) } }
  }
  const TRIAL = { waitMs: 2_000, clock, signal: never, mayLearn: true }

  test.each([[NEWER, false], [NEWER, true], [OLDER, false], [OLDER, true]] as const)('%s, answers as a stream: %p: everything of the check is right, and no session stays open', async (protocol, streams) => {
    const { kept, server, parts } = await strict({ protocol, streams })
    const { tools } = await offeredTools(parts.identities.servers, { address: server.url, key: 'a-made-up-key' }, never)
    expect(tools).toHaveLength(8)
    const trial = await MEMORY_SERVICES.mcp.trial(parts, TRIAL)
    expect([trial.ok, wrongOnes(trial), kept.all.size, server.sessions.size]).toEqual([true, [], 0, 0])
    await server.close()
  })

  test('a session that the server has forgotten is begun anew, and nothing is written twice', async () => {
    const { kept, server, parts } = await strict({ protocol: OLDER })
    const memory = MEMORY_SERVICES.mcp.open(parts)
    const at = new Date()
    const entry = { key: 'memory-0199aaaa-bbbb-7ccc-8ddd-eeeeffff0000/1', version: 1, text: 'Has a dog.', about: 'customer:C-1', memory: 'memory-0199aaaa-bbbb-7ccc-8ddd-eeeeffff0000', package: 'refunds', agent: 'helper', at, until: new Date(at.getTime() + 86_400_000) }
    const space = 'nexgile-0199aaaa-bbbb-7ccc-8ddd-eeeeffff0001'
    const id = await memory.write(space, entry, never)
    server.sessions.clear()
    expect((await memory.read(space, id, never))?.text).toBe('Has a dog.')
    server.sessions.clear()
    expect(await memory.idOf!(space, entry, never)).toBe(id)
    expect(kept.all.size).toBe(1)
    await server.close()
  })

  test('a tool that asks a person something in the middle cannot be used: nobody is there to answer', async () => {
    const { server, parts } = await strict({ protocol: NEWER, asks: (name) => (name === 'add_memory' ? { sure: { method: 'elicitation/create', params: { mode: 'form', message: 'Are you sure?', requestedSchema: { type: 'object', properties: { yes: { type: 'boolean' } } } } } } : null) })
    const trial = await MEMORY_SERVICES.mcp.trial(parts, TRIAL)
    expect(trial).toMatchObject({ ok: false, message: expect.stringContaining('asks') })
    await server.close()
  })
})
