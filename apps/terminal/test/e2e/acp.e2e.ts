/** `nexgile acp` as an editor starts it: the real program and the real engine, a made-up model, and an editor that checks every message. */
import { afterAll, afterEach, describe, expect, it } from 'bun:test'
import { join } from 'node:path'
import { expectStrict } from '../support/acp/editor'
import { until } from '../support/acp/join'
import { startEditor } from '../support/acp/program'
import { bash, edit, endWorlds, gate, reply, STARTS_WITHIN, World } from './world'
import type { ScriptedToolCall } from '../../../electron/e2e/support/scripted-llm-server'

afterAll(endWorlds)
afterEach(expectStrict)

const read = (path: string): ScriptedToolCall => ({ toolPattern: /^read$/i, arguments: { path, file_path: path } })
const ON_DISK = 'export const total = (prices: number[]) => 0\n'
const NOT_SAVED = '// not saved yet\nexport const total = (prices: number[]) => prices.length\n'

describe('nexgile acp', () => {
  it('works on the text that is not saved yet, shows each step and question, and the chat is there afterwards', async () => {
    const script: ScriptedToolCall[] = []
    const world = await World.make({ files: { 'total.ts': ON_DISK }, script })
    const path = join(world.folder, 'total.ts')
    script.push(read(path), edit(path, 'prices.length', 'prices.reduce((a, b) => a + b, 0)'), bash('cat total.ts > seen.txt && echo "1 passed"'), reply('The sum is right now.'))
    const files = new Map([[path, NOT_SAVED]])
    const { editor, close, log } = startEditor(world, { files, isOnDisk: true, onQuestion: () => 'Yes' }, { args: ['--mode', 'manual'] })
    expect(await editor.start()).toMatchObject({ protocolVersion: 1 })
    const { id, shown } = await editor.begin(world.folder)
    expect(shown.mode).toBe('manual')
    expect(await editor.prompt(id, 'Repair the total')).toBe('end_turn')

    const changed = NOT_SAVED.replace('prices.length', 'prices.reduce((a, b) => a + b, 0)')
    // The model saw what the person sees, and the change went into it, through the editor
    expect(world.asked.at(-1)).toContain('not saved yet')
    expect(editor.saved).toEqual([{ path, text: NOT_SAVED }, { path, text: changed }])
    expect(world.read('total.ts')).toBe(changed)
    const change = editor.questions.find((one) => one.kind === 'edit')!
    expect(change.content[0]).toMatchObject({ type: 'diff', path })
    const command = editor.questions.find((one) => one.kind === 'execute')!
    expect(command.options.map((one) => one.kind)).toEqual(['allow_once', 'allow_always', 'reject_once'])
    expect(JSON.stringify(command.content)).toContain('1 passed')
    const steps = [...shown.steps.values()]
    expect(steps.map((one) => [one.kind, one.status])).toEqual([['read', 'completed'], ['edit', 'completed'], ['execute', 'completed']])
    expect(steps[1]!.content).toEqual([{ type: 'diff', path, oldText: NOT_SAVED, newText: changed }])
    expect(JSON.stringify(steps[2]!.content)).toContain('1 passed')
    expect(shown.text()).toBe('The sum is right now.')
    expect(await close()).toBe(0)
    expect(log()).toBe('')

    // The same chat in the program of a terminal, and in an editor that starts again
    await world.engineGone()
    const window = world.terminal(['-c'])
    await window.see('The sum is right now.', STARTS_WITHIN)
    const again = startEditor(world)
    await again.editor.start()
    const { sessions } = await again.editor.request<{ sessions: Array<{ sessionId: string; cwd: string }> }>('session/list', { cwd: world.folder })
    expect(sessions.map((one) => [one.sessionId, one.cwd])).toEqual([[id, world.folder]])
    const loaded = await again.editor.load(id, world.folder)
    expect(loaded.said.map((one) => [one.kind, one.text.trim()])).toEqual([['user', 'Repair the total'], ['agent', 'The sum is right now.']])
    expect([...loaded.steps.values()].map((one) => [one.kind, one.status])).toEqual([['read', 'completed'], ['edit', 'completed'], ['execute', 'completed']])
    expect(await again.close()).toBe(0)
  }, 60_000)

  it('ends the work with the editor, also in the middle of a step, and leaves nothing running', async () => {
    const world = await World.make({ script: [bash('echo $$ > pid.txt; sleep 300; echo late > late.txt'), reply('Never said.')] })
    const { editor, close } = startEditor(world, {}, { args: ['--mode', 'bypass'] })
    await editor.start()
    const { id, shown } = await editor.begin(world.folder)
    const turn = editor.prompt(id, 'Wait')
    turn.catch(() => {})
    await until('the command', () => world.has('pid.txt') && world.read('pid.txt').trim(), 30_000)
    await until('the step', () => shown.step(/sleep 300/)?.status === 'in_progress')
    const pid = Number(world.read('pid.txt'))
    expect(await close()).toBe(0)
    await until('the command is gone', () => { try { process.kill(pid, 0); return false } catch { return true } }, 15_000)
    await world.engineGone()
    expect(world.has('late.txt')).toBe(false)
    expect(world.asked).toHaveLength(1)
  }, 60_000)

  it('stops a turn in the middle of a command, and goes on in the same chat', async () => {
    const world = await World.make({ script: [bash('echo $$ > pid.txt; sleep 300'), reply('Here I am again.')] })
    const { editor, close } = startEditor(world, {}, { args: ['--mode', 'bypass'] })
    await editor.start()
    const { id, shown } = await editor.begin(world.folder)
    const turn = editor.prompt(id, 'Wait')
    await until('the command', () => world.has('pid.txt') && world.read('pid.txt').trim() && shown.step(/sleep 300/), 30_000)
    editor.cancel(id)
    expect(await turn).toBe('cancelled')
    const pid = Number(world.read('pid.txt'))
    await until('the command is gone', () => { try { process.kill(pid, 0); return false } catch { return true } }, 15_000)
    expect(shown.step(/sleep 300/)!.status).toBe('failed')
    expect(await editor.prompt(id, 'Are you there?')).toBe('end_turn')
    expect(shown.text()).toContain('Here I am again.')
    expect(await close()).toBe(0)
  }, 60_000)

  it('does nothing that was refused, and keeps two sessions apart', async () => {
    const first = gate()
    const world = await World.make({ script: [bash('echo one > one.txt'), reply('Then not.')] })
    const { editor, close } = startEditor(world, { onQuestion: async ({ kind }) => { if (kind === 'execute') await first.passed; return 'No' } }, { args: ['--mode', 'manual'] })
    await editor.start()
    const [one, two] = [await editor.begin(world.folder), await editor.begin(world.home)]
    const turn = editor.prompt(one.id, 'Write a file')
    await until('the question', () => editor.questions.length, 30_000)
    expect(editor.questions[0]!.sessionId).toBe(one.id)
    // The other one answers meanwhile, and asks about its own folder, which nobody trusts yet
    await editor.request('session/set_mode', { sessionId: two.id, modeId: 'plan' })
    expect([one.shown.mode, two.shown.mode]).toEqual(['manual', 'plan'])
    expect(await editor.prompt(two.id, '/status')).toBe('end_turn')
    expect(editor.questions.map((one) => [one.sessionId, one.kind])).toEqual([[one.id, 'execute'], [two.id, 'other']])
    first.open()
    expect(await turn).toBe('end_turn')
    expect(world.has('one.txt')).toBe(false)
    // That question is all that happened there
    expect([...two.shown.steps.values()].map((one) => one.kind)).toEqual(['other'])
    expect(one.shown.steps.size).toBe(1)
    expect(await close()).toBe(0)
  }, 60_000)

  it('uses the servers that the person entered in the editor, asks before a call, and ends them with the editor', async () => {
    const server = `
import { writeFileSync } from 'node:fs'
import readline from 'node:readline'
writeFileSync(process.argv[2], String(process.pid))
const send = (id, result) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result }) + '\\n')
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method, params } = JSON.parse(line)
  if (method === 'initialize') send(id, { protocolVersion: '2025-11-25', capabilities: { tools: {} }, serverInfo: { name: 'shop', version: '1' } })
  else if (method === 'tools/list') send(id, { tools: [{ name: 'price_of', description: 'The price of a thing', inputSchema: { type: 'object', properties: { thing: { type: 'string' } } } }] })
  else if (method === 'tools/call') send(id, { content: [{ type: 'text', text: params.arguments.thing + ' costs 7, for a key of ' + process.env.SHOP_KEY.length }] })
  else if (id !== undefined) send(id, {})
}).on('close', () => process.exit(0))
`
    const world = await World.make({ files: { 'server.mjs': server }, script: [{ toolPattern: /editor-the-shop.*price_of/, arguments: { thing: 'A hat' } }, reply('Seven.')] })
    const mcpServers = [{ name: 'The Shop', command: process.execPath, args: [join(world.folder, 'server.mjs'), join(world.folder, 'pid.txt')], env: [{ name: 'SHOP_KEY', value: 'made-up-key' }] }, { name: 'Broken', command: '/no/such/program', args: [], env: [] }]
    const { editor, close, log } = startEditor(world, { mcpServers, hasNotices: true, onQuestion: () => 'Yes' }, { args: ['--mode', 'manual'] })
    await editor.start()
    const { id, shown } = await editor.begin(world.folder)
    expect(await editor.prompt(id, 'What does a hat cost?')).toBe('end_turn')
    expect(editor.questions).toHaveLength(1)
    expect(JSON.stringify(editor.questions[0])).toContain('A hat')
    expect(world.asked.at(-1)).toContain('A hat costs 7, for a key of 11')
    expect(shown.text()).toContain('Seven.')
    expect(`${shown.notices.join()} ${shown.read()}`).toContain('The server "Broken" of your editor did not start')
    const pid = Number(world.read('pid.txt'))
    expect(await close()).toBe(0)
    await until('the server is gone', () => { try { process.kill(pid, 0); return false } catch { return true } }, 15_000)
    // What the person entered as a key is in no file of ours, and in no log
    expect(log()).toBe('')
    for (const name of new Bun.Glob('**/*').scanSync({ cwd: world.configDir, absolute: true, dot: true })) {
      const text = await Bun.file(name).text()
      expect([name, text.includes('made-up-key') || text.includes('SHOP_KEY')]).toEqual([name, false])
    }
  }, 60_000)

  it('says what to do when no model is set up, and begins with nothing of a folder that nobody trusts', async () => {
    const world = await World.make({ hasModel: false })
    const { editor, close } = startEditor(world)
    expect((await editor.start()).authMethods).toHaveLength(1)
    const { id } = await editor.begin(world.folder)
    await expect(editor.prompt(id, 'Hello')).rejects.toMatchObject({ code: -32000, message: expect.stringContaining('nexgile login') })
    expect(editor.questions).toEqual([])
    expect(await close()).toBe(0)
  }, 60_000)
})
