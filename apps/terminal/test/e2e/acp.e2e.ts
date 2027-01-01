/** `nexgile acp` as an editor starts it: the real program and the real engine, a made-up model, and an editor that checks every message. */
import { afterAll, afterEach, describe, expect, it } from 'bun:test'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expectStrict } from '../support/acp/editor'
import { until } from '../support/acp/join'
import { startEditor } from '../support/acp/program'
import { bash, edit, endWorlds, gate, reply, STARTS_WITHIN, World } from './world'
import { startFakeAnthropicServer } from '../../../electron/e2e/support/fake-anthropic-server'
import type { ScriptedToolCall } from '../../../electron/e2e/support/scripted-llm-server'

afterAll(endWorlds)
afterEach(expectStrict)

const read = (path: string): ScriptedToolCall => ({ toolPattern: /^read$/i, arguments: { path, file_path: path } })
/** Claude Code asks for it where the tests run as root, as in a container of their own */
const IN_A_CONTAINER = { IS_SANDBOX: '1' }
type ClaudeCall = { name: string; input: Record<string, unknown> }
/** The same world with the Claude engine, whose made-up model calls these tools one after the other. */
async function withClaude(calls: ClaudeCall[], files: Record<string, string> = {}) {
  const world = await World.make({ files })
  // The requests beside the turn, such as the one for a title, offer no tools
  const next = (body: { tools?: Array<{ name: string }> }) => (body.tools?.some((tool) => tool.name === 'Bash') ? calls.shift() : undefined)
  const model = await startFakeAnthropicServer('true', { toolUse: next, nextToolUse: next })
  const config = join(world.configDir, 'config.json')
  const settings = JSON.parse(readFileSync(config, 'utf8')) as { llmConnections: Array<Record<string, unknown>> }
  for (const connection of settings.llmConnections) {
    Object.assign(connection, { providerType: 'anthropic', authType: 'api_key', defaultModel: 'claude-sonnet-4-5', models: ['claude-sonnet-4-5'], providerOptions: { anthropic: { baseUrl: model.url } } })
    for (const name of ['baseUrl', 'baseUrlEnv', 'piAuthProvider', 'customEndpoint']) delete connection[name]
  }
  writeFileSync(config, JSON.stringify(settings))
  return { world, model }
}
const ON_DISK = 'export const total = (prices: number[]) => 0\n'
const NOT_SAVED = '// not saved yet\nexport const total = (prices: number[]) => prices.length\n'

describe('nexgile acp', () => {
  it('works on the text that is not saved yet, shows each step and question, and the chat is there afterwards', async () => {
    const script: ScriptedToolCall[] = []
    const world = await World.make({ files: { 'total.ts': ON_DISK }, script })
    const path = join(world.folder, 'total.ts')
    script.push(read(path), edit(path, 'prices.length', 'prices.reduce((a, b) => a + b, 0)'), bash('cat total.ts > seen.txt && echo "1 passed"'), reply('The sum is right now.', 60))
    const files = new Map([[path, NOT_SAVED]])
    const { editor, close, log } = startEditor(world, { files, isOnDisk: true, onQuestion: () => 'Yes' }, { args: ['--mode', 'manual'] })
    expect(await editor.start()).toMatchObject({ protocolVersion: 1 })
    const { id, shown } = await editor.begin(world.folder)
    expect(shown.mode).toBe('manual')
    expect(await editor.prompt(id, 'Repair the total')).toBe('end_turn')

    const changed = NOT_SAVED.replace('prices.length', 'prices.reduce((a, b) => a + b, 0)')
    // The model saw what the person sees, and the change went into it, through the editor
    expect(JSON.parse(world.asked[1]!).at(-1).content).toStartWith(NOT_SAVED)
    expect(editor.saved).toEqual([{ path, text: NOT_SAVED }, { path, text: changed }])
    expect(world.read('total.ts')).toBe(changed)
    expect(editor.surprises).toEqual([])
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

  it('shows its commands in the terminals of the editor while they run, and one that the person closes there is stopped', async () => {
    const script: ScriptedToolCall[] = []
    const world = await World.make({ script })
    script.push(
      bash('echo begun; while [ ! -e go ]; do sleep 0.05; done; echo ended; echo x >> runs.txt; exit 3'),
      bash('echo waiting; echo $$ > pid.txt; sleep 300; echo late > late.txt'),
      reply('You stopped the second one.'),
    )
    const { editor, close, log } = startEditor(world, { hasTerminals: true }, { args: ['--mode', 'bypass'] })
    await editor.start()
    const { id, shown } = await editor.begin(world.folder)
    const turn = editor.prompt(id, 'Run them')
    await until('the first one is seen', () => editor.terminals[0]?.text.endsWith('\nbegun\n'), 30_000)
    await until('it is in its step', () => shown.step(/echo begun/)?.content[0]?.type === 'terminal')
    expect(shown.step(/echo begun/)!.status).toBe('in_progress')
    writeFileSync(join(world.folder, 'go'), '')
    await until('the second one is seen', () => editor.terminals[1]?.text.endsWith('\nwaiting\n') && world.has('pid.txt'), 30_000)
    expect(await editor.terminals[0]!.exit).toEqual({ exitCode: 3, signal: null })
    expect(editor.terminals[0]!.text).toEndWith('\nbegun\nended\n')
    expect(shown.step(/echo begun/)).toMatchObject({ status: 'failed', content: [{ type: 'terminal', terminalId: 'terminal-1' }, { type: 'content' }] })
    editor.terminals[1]!.child.kill('SIGHUP')
    expect(await turn).toBe('end_turn')
    // The agent heard both ends, and each ran once
    expect(world.asked.join('\n')).toContain('exited with code 3')
    expect(world.asked.at(-1)).toContain('The person stopped this command in the editor.')
    expect(shown.text()).toBe('You stopped the second one.')
    expect(world.read('runs.txt')).toBe('x\n')
    expect(world.has('late.txt')).toBe(false)
    await until('the command is gone', () => { try { process.kill(Number(world.read('pid.txt')), 0); return false } catch { return true } })
    await until('both are released', () => editor.terminals.every((one) => one.isReleased))
    expect(await close()).toBe(0)
    expect(log()).toBe('')

    // Afterwards the chat has the words themselves
    const again = startEditor(world, { hasTerminals: true })
    await again.editor.start()
    const loaded = await again.editor.load(id, world.folder)
    expect(JSON.stringify(loaded.step(/echo begun/)!.content)).toContain('begun\\nended')
    expect(again.editor.terminals).toEqual([])
    expect(await again.close()).toBe(0)
  }, 60_000)

  it('stops at once while the editor takes its time to write, and nobody else writes then', async () => {
    const script: ScriptedToolCall[] = []
    const world = await World.make({ files: { 'total.ts': ON_DISK }, script })
    const path = join(world.folder, 'total.ts')
    script.push(read(path), edit(path, '=> 0', '=> 1'), reply('Gone on.'))
    const slow = gate()
    const { editor, close } = startEditor(world, { files: new Map([[path, ON_DISK]]), onRequest: async (method) => { if (method === 'fs/write_text_file') await slow.passed; return undefined } }, { args: ['--mode', 'bypass'] })
    await editor.start()
    const { id } = await editor.begin(world.folder)
    const turn = editor.prompt(id, 'Change it')
    await until('the editor was asked to write', () => editor.saved.length === 1, STARTS_WITHIN)
    const from = Date.now()
    editor.cancel(id)
    expect(await turn).toBe('cancelled')
    expect(Date.now() - from).toBeLessThan(5_000)
    expect(world.read('total.ts')).toBe(ON_DISK)
    slow.open()
    expect(await editor.prompt(id, 'Go on')).toBe('end_turn')
    expect(world.read('total.ts')).toBe(ON_DISK)
    expect(await close()).toBe(0)
  }, 60_000)

  it('does the same with the Claude engine: the texts, and the terminals', async () => {
    const calls: ClaudeCall[] = []
    const { world, model } = await withClaude(calls, { 'total.ts': ON_DISK, 'tax.ts': ON_DISK })
    const [path, other] = ['total.ts', 'tax.ts'].map((name) => join(world.folder, name)) as [string, string]
    const change = { name: 'Edit', input: { file_path: path, old_string: 'prices.length', new_string: '1' } }
    calls.push(
      // What stands in both texts it changes right away; what was only typed it has to save first, as it is told
      { name: 'Read', input: { file_path: other } },
      { name: 'Edit', input: { file_path: other, old_string: 'total', new_string: 'tax' } },
      { name: 'Read', input: { file_path: path } },
      change,
      { name: 'mcp__session__save_in_editor', input: { path } },
      { name: 'Read', input: { file_path: path } },
      change,
      { name: 'Bash', input: { command: `mkdir sub && cd sub && echo "it's begun"; while [ ! -e ../go ]; do sleep 0.05; done; echo ended`, description: 'Waits' } },
      { name: 'Bash', input: { command: 'pwd; echo x >> ../runs.txt; exit 3', description: 'Fails' } },
      { name: 'Bash', input: { command: 'echo waiting; sleep 300; echo late > late.txt', description: 'Takes long' } },
    )
    const { editor, close, log } = startEditor(world, { hasTerminals: true, files: new Map([[path, NOT_SAVED], [other, NOT_SAVED]]), isOnDisk: true, onQuestion: () => 'Yes' }, { args: ['--mode', 'manual'], env: IN_A_CONTAINER })
    await editor.start()
    const { id, shown } = await editor.begin(world.folder)
    const turn = editor.prompt(id, 'Run them')
    turn.catch(() => {})
    await until('the first one is seen', () => editor.terminals[0]?.text.endsWith("\nit's begun\n"), 40_000)
    await until('it is in its step', () => shown.step(/mkdir sub/)?.content[0]?.type === 'terminal')
    expect(shown.step(/mkdir sub/)!.status).toBe('in_progress')
    writeFileSync(join(world.folder, 'go'), '')
    await until('the last one is seen', () => editor.terminals[2]?.text.endsWith('\nwaiting\n'), 30_000)
    expect(editor.terminals[0]!.text).toEndWith("\nit's begun\nended\n")
    expect(await editor.terminals[1]!.exit).toEqual({ exitCode: 3, signal: null })
    expect(editor.terminals[1]!.text).toBe(`$ pwd; echo x >> ../runs.txt; exit 3\n${world.folder}/sub\n`)
    editor.terminals[2]!.child.kill('SIGHUP')
    expect(await turn).toBe('end_turn')

    // The model saw what the person sees, and its changes went into it
    const [readOther, editOther, readTotal, tooEarly, save, readAgain, editTotal, ...commands] = model.results
    expect([readOther, readTotal].every((one) => one!.includes('prices.length') && one!.includes('It is not saved yet'))).toBe(true)
    expect(editOther).toContain('has been updated')
    expect(world.read('tax.ts')).toBe(NOT_SAVED.replace('total', 'tax'))
    expect(tooEarly).toContain('not found')
    expect(save).toContain('is saved')
    expect(readAgain).not.toContain('It is not saved yet')
    expect(editTotal).toContain('has been updated')
    expect(world.read('total.ts')).toBe(NOT_SAVED.replace('prices.length', '1'))
    // It heard of each command what that wrote, and nothing of what we put around it
    expect(commands[0]).toStartWith("it's begun\nended\n")
    expect(commands[1]).toStartWith(`Exit code 3\n${world.folder}/sub\n`)
    expect(commands[2]).toContain('\nwaiting\n')
    expect(commands[2]).toContain('The person stopped this command in the editor.')
    expect(JSON.stringify([...shown.steps.values()])).not.toContain('__nexgile')
    expect(world.read('runs.txt')).toBe('x\n')
    expect(world.has('sub/late.txt')).toBe(false)
    await until('all are released', () => editor.terminals.every((one) => one.isReleased))
    expect(await close()).toBe(0)
    expect(log()).toBe('')
    await model.close()
  }, 90_000)

  it('takes no change of its own back where the editor writes the file and leaves its window as it was, and tells the person', async () => {
    const both = async (isClaude: boolean) => {
      const calls: ClaudeCall[] = []
      const script: ScriptedToolCall[] = []
      const { world, model } = isClaude ? await withClaude(calls, { 'total.ts': ON_DISK }) : { world: await World.make({ script: script as never, files: { 'total.ts': ON_DISK } }), model: null }
      const path = join(world.folder, 'total.ts')
      const window = `${ON_DISK}// typed\n`
      for (const [from, to] of [['=> 0', '=> prices.length'], ['// typed', '// the second change'], ['=> prices.length', '=> 7']] as const) {
        calls.push({ name: 'Read', input: { file_path: path } }, { name: 'Edit', input: { file_path: path, old_string: from, new_string: to } })
        script.push(read(path), { toolPattern: /^edit$/i, arguments: { path, file_path: path, oldText: from, newText: to, old_string: from, new_string: to } })
      }
      script.push(reply('All three.') as never)
      const files = new Map([[path, window]])
      const { editor, close } = startEditor(world, { files, isOnDisk: true, keepsWindow: true, onQuestion: () => 'Yes' }, { args: ['--mode', 'manual'], env: IN_A_CONTAINER })
      await editor.start()
      const { id, shown } = await editor.begin(world.folder)
      expect(await editor.prompt(id, 'Change it')).toBe('end_turn')
      const told = () => shown.text().split('Your editor still shows an older text of total.ts').length - 1
      await until('the person is told', () => told() > 0, 10_000)
      await Bun.sleep(3_000)
      const result = { isClaude, disk: world.read('total.ts'), window: files.get(path), told: told() }
      await close()
      await model?.close()
      return result
    }
    const results = [await both(false), await both(true)]
    expect(results).toEqual([false, true].map((isClaude) => ({
      isClaude, told: 1,
      disk: `${ON_DISK.replace('=> 0', '=> 7')}// the second change\n`, window: `${ON_DISK}// typed\n`,
    })))
  }, 120_000)

  it('stops the work also in its first moments, when the engine only prepares it', async () => {
    const stopped = async (after: number, isClaude: boolean) => {
      const command = 'echo x >> late.txt'
      const { world, model } = isClaude
        ? await withClaude([{ name: 'Bash', input: { command, description: 'Too late' } }])
        : { world: await World.make({ script: [bash(command), reply('Nobody waits for this.')] }), model: null }
      const { editor, close } = startEditor(world, { onQuestion: () => 'Yes' }, { args: ['--mode', 'manual'], env: IN_A_CONTAINER })
      await editor.start()
      const { id, shown } = await editor.begin(world.folder)
      const turn = editor.prompt(id, 'Begin')
      await Bun.sleep(after)
      editor.cancel(id)
      const reason = await turn
      // Longer than any of the two engines takes to get to its first command
      await Bun.sleep(4_000)
      const result = { after, isClaude, reason, hasWorked: world.has('late.txt'), steps: [...shown.steps.values()].filter((one) => one.status === 'in_progress').length }
      await close()
      await model?.close()
      return result
    }
    await World.make().then((world) => world.end())
    for (const isClaude of [false, true]) {
      const results = await Promise.all([0, 60, 200, 450].map((after) => stopped(after, isClaude)))
      expect(results).toEqual(results.map(({ after }) => ({ after, isClaude, reason: 'cancelled', hasWorked: false, steps: 0 })))
    }
  }, 90_000)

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

  it('asks the model nothing more after a stop, also with the Claude engine', async () => {
    const calls: ClaudeCall[] = [{ name: 'Bash', input: { command: 'echo $$ > pid.txt; sleep 300', description: 'Wait' } }]
    const { world, model } = await withClaude(calls)
    const { editor, close } = startEditor(world, {}, { args: ['--mode', 'bypass'], env: IN_A_CONTAINER })
    await editor.start()
    const { id, shown } = await editor.begin(world.folder)
    const turn = editor.prompt(id, 'Wait')
    await until('the command', () => world.has('pid.txt') && world.read('pid.txt').trim() && shown.step(/sleep 300/), 30_000)
    // After three seconds the engine counts a command among its tasks, and tells the end of it after the turn
    await Bun.sleep(4_500)
    editor.cancel(id)
    expect(await turn).toBe('cancelled')
    const pid = Number(world.read('pid.txt'))
    await until('the command is gone', () => { try { process.kill(pid, 0); return false } catch { return true } }, 15_000)
    // The requests beside the turn, such as the one for a title, offer no tools
    const turns = () => model.requests.filter((body: { tools?: unknown[] }) => body.tools?.length).length
    const asked = turns()
    await Bun.sleep(4_000)
    expect(turns()).toBe(asked)
    expect(shown.said.at(-1)).toMatchObject({ text: expect.stringContaining('Response interrupted') })
    expect(await editor.prompt(id, 'Are you there?')).toBe('end_turn')
    expect(turns()).toBeGreaterThan(asked)
    expect(await close()).toBe(0)
    await model.close()
  }, 90_000)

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
import { readFileSync, writeFileSync } from 'node:fs'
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
