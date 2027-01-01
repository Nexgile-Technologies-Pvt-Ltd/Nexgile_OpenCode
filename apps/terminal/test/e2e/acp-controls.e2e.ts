/**
 * An editor is no way around anything: the sign-in, the rules of the organisation, the modes, the approvals, the limits and the record for the
 * audit hold in it as in the app and in the terminal. The real program and engine; each test fails when its control is left out.
 */
import { afterAll, afterEach, describe, expect, it } from 'bun:test'
import { collectAuditRecords, verifyAuditFile, writeAuditExport } from '@nexgile/shared/audit'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expectStrict } from '../support/acp/editor'
import { startEditor } from '../support/acp/program'
import { bash, endWorlds, reply, World } from './world'

afterAll(endWorlds)
afterEach(expectStrict)

type Settings = { workspaces: Array<{ id: string; name: string; rootPath: string }>; llmConnections: Array<Record<string, unknown>> }
const settingsOf = (world: World): Settings => JSON.parse(readFileSync(join(world.configDir, 'config.json'), 'utf8')) as Settings
/** An engine that still runs has read the settings before. */
async function setUp(world: World, connection: Record<string, unknown>): Promise<void> {
  await world.engineGone()
  const settings = settingsOf(world)
  for (const one of settings.llmConnections) Object.assign(one, connection)
  writeFileSync(join(world.configDir, 'config.json'), JSON.stringify(settings))
}

describe('in an editor, too', () => {
  it('nothing begins without a sign-in, and no key is asked for', async () => {
    const world = await World.make({ hasModel: false })
    const { editor, close } = startEditor(world, { hasForms: true, hasPages: true })
    await editor.start()
    const { id } = await editor.begin(world.folder)
    await expect(editor.prompt(id, 'Hello')).rejects.toMatchObject({ code: -32000, message: expect.stringContaining('nexgile login') })
    expect(world.model.chatRequests).toEqual([])
    expect([...editor.forms, ...editor.questions]).toEqual([])
    expect(await close()).toBe(0)
  }, 60_000)

  it('the rules of the organisation hold: its highest mode, its models and its servers', async () => {
    const world = await World.make({ files: { 'server.sh': 'touch "$1"; cat > /dev/null' }, script: [bash('echo done > done.txt'), reply('Then not.')] })
    await setUp(world, { models: ['made-up', 'not-allowed'] })
    const policy = join(world.home, 'policy.json')
    writeFileSync(policy, JSON.stringify({ highestPermissionMode: 'ask', allowedModels: ['made-up'], allowedMcpServers: ['name:somebody-elses'] }))
    const mcpServers = [{ name: 'Shop', command: '/bin/sh', args: [join(world.folder, 'server.sh'), join(world.folder, 'started.txt')], env: [] }]
    // Asked for with the call, as a setting of the editor, in both lists, and in the chat
    const { editor, close } = startEditor(world, { mcpServers, onQuestion: () => 'No' }, { args: ['--mode', 'bypass'], env: { NEXGILE_MANAGED_SETTINGS_FILE: policy } })
    await editor.start()
    const { id, shown } = await editor.begin(world.folder)
    for (const modeId of ['bypass', 'auto', 'edits']) {
      await expect(editor.request('session/set_mode', { sessionId: id, modeId })).rejects.toThrow('does not allow more than Manual')
      await expect(editor.request('session/set_config_option', { sessionId: id, configId: 'mode', value: modeId })).rejects.toThrow('does not allow more than Manual')
    }
    await editor.prompt(id, '/mode bypass').catch(() => {})
    expect(JSON.stringify(shown.options.find((one) => one.id === 'model'))).not.toContain('not-allowed')
    await expect(editor.request('session/set_config_option', { sessionId: id, configId: 'model', value: 'own-address/not-allowed' })).rejects.toThrow()

    expect(await editor.prompt(id, 'Do it')).toBe('end_turn')
    expect(shown.mode).toBe('manual')
    // It had to ask, got a no, and did nothing
    expect(editor.questions.filter((one) => one.kind === 'execute').map((one) => one.sessionId)).toEqual([id])
    expect(world.has('done.txt')).toBe(false)
    expect(world.model.chatRequests.map((one) => one.model)).not.toContain('not-allowed')
    expect(world.has('started.txt')).toBe(false)
    expect(shown.read()).toContain('The server "Shop" of your editor')
    expect(await close()).toBe(0)
  }, 60_000)

  it('an approval is one of the answers that were offered, and everything else is a no', async () => {
    const world = await World.make({ script: [bash('echo 1 >> ran.txt'), bash('echo 2 >> ran.txt'), bash('echo 3 >> ran.txt'), reply('That is all.')] })
    const given = ['No', { optionId: 'allow-everything' }, 'Yes']
    const { editor, close } = startEditor(world, {
      onQuestion: () => given[editor.questions.length - 1]!,
    }, { args: ['--mode', 'manual'] })
    await editor.start()
    const { id, shown } = await editor.begin(world.folder)
    expect(await editor.prompt(id, 'Run them')).toBe('end_turn')
    expect(world.read('ran.txt')).toBe('3\n')
    expect([...shown.steps.values()].map((one) => one.status)).toEqual(['failed', 'failed', 'completed'])
    expect(await close()).toBe(0)
  }, 60_000)

  it('the limit for the cost of a chat ends the work, and lets no new one begin', async () => {
    const world = await World.make({ script: [bash('echo 1 >> ran.txt'), bash('echo 2 >> ran.txt'), bash('echo 3 >> ran.txt'), reply('All three.')] })
    // Each answer of the model costs a dollar
    await setUp(world, { models: [{ id: 'made-up', name: 'Made up', shortName: 'Made up', description: '', provider: 'pi', contextWindow: 100_000, pricing: { input: 100_000, output: 0 } }] })
    const { editor, close } = startEditor(world, {}, { args: ['--mode', 'bypass'] })
    await editor.start()
    const { id, shown } = await editor.begin(world.folder)
    await editor.prompt(id, '/limit 1.5')
    await editor.prompt(id, 'Run them').catch(() => {})
    const asked = world.asked.length
    // The second one went over it: what it asked for does not run any more
    expect([asked, world.read('ran.txt')]).toEqual([2, '1\n'])
    expect(shown.read()).toContain('this chat has spent $2.00 of the $1.50 it may cost')
    await expect(editor.prompt(id, 'Go on')).rejects.toThrow('This chat has spent')
    expect(world.asked).toHaveLength(asked)
    expect(await close()).toBe(0)
  }, 60_000)

  it('the record for the audit holds what was asked, done and refused', async () => {
    const world = await World.make({ script: [bash('echo yes > yes.txt'), bash('echo no > no.txt'), reply('One of two.')] })
    const { editor, close } = startEditor(world, { onQuestion: () => (editor.questions.length === 1 ? 'Yes' : 'No') }, { args: ['--mode', 'manual'] })
    await editor.start()
    const { id } = await editor.begin(world.folder)
    expect(await editor.prompt(id, 'Write both')).toBe('end_turn')
    expect(await close()).toBe(0)
    await world.engineGone()

    const sources = { workspaces: settingsOf(world).workspaces.map((one) => ({ ...one, rootPath: one.rootPath.replace('~', world.home) })), app: { name: 'Nexgile', version: '1' } }
    const options = { format: 'jsonl' as const, includeContent: true, includeArchived: true }
    const records = [...collectAuditRecords(sources, options)]
    expect(records.find((one) => one.type === 'session')).toMatchObject({ sessionId: id, permissionMode: 'ask', model: 'made-up', messageCount: 2, toolCallCount: 2 })
    expect(records.flatMap((one) => (one.type === 'message' ? [[one.role, one.content]] : []))).toEqual([['user', 'Write both'], ['assistant', 'One of two.']])
    expect(records.flatMap((one) => (one.type === 'tool_call' ? [[one.toolName, (one.input as { command: string }).command, one.status, one.result]] : []))).toEqual([
      ['Bash', 'echo yes > yes.txt', 'completed', '(no output)'], ['Bash', 'echo no > no.txt', 'error', 'Permission denied by user.'],
    ])
    const file = join(world.home, 'audit.jsonl')
    await writeAuditExport(file, sources, options)
    expect(await verifyAuditFile(file)).toMatchObject({ ok: true, records: records.length })
  }, 60_000)
})
