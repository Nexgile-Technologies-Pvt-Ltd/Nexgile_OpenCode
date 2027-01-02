/**
 * CTL-6: the Pi agent's commands and fetched pages start in a process of its own, which knows of the sets of rules only what it is told. A set that this
 * process never heard of held nothing for them: a command still reached every address of the workspace.
 */
import { afterEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setRulesOfSessions } from '../../rule-sets/in-force.ts'
import type { HeldRules } from '../../rule-sets/join.ts'
import { onRefusedWork, type RefusedWork } from '../../rule-sets/refused-work.ts'
import { runPreToolUseChecks } from '../core/pre-tool-use.ts'
import { setExtraCommandEnv } from '../extra-env.ts'
import { PiAgent } from '../pi-agent.ts'

const folder = mkdtempSync(join(tmpdir(), 'pi-rules-'))
afterEach(() => {
  setRulesOfSessions(null)
  setExtraCommandEnv(null)
})

let rules: HeldRules = {}
const say = (next: HeldRules) => {
  rules = next
  setRulesOfSessions((sessionId) => (sessionId === 'one' ? { rules, saidBy: rules.network ? { network: ['Strict'] } : {} } : null))
}
const agentOf = (paths?: { piServer: string; node: string }) => new PiAgent({
  provider: 'pi', isHeadless: true, workspace: { id: 'ws', name: 'Workspace', rootPath: folder }, session: { id: 'one', workspaceRootPath: folder, createdAt: 1, lastUsedAt: 1 }, ...(paths && { runtime: { paths } }),
} as never)

/** An agent whose process is there; what it is told goes in the list. */
function running() {
  const agent = agentOf()
  const sent: Array<Record<string, unknown>> = []
  Object.assign(agent, { subprocess: {}, send: (message: Record<string, unknown>) => { sent.push(message) }, emitAutomationEvent: async () => {} })
  return { agent, sent }
}

describe('what the process of the agent hears of the rules', () => {
  it('is each change once, and always before the answer to a call', async () => {
    const { agent, sent } = running()
    agent.secretsGiven = ['DEPLOY_TOKEN', 'PACKAGE_TOKEN']
    say({ network: ['registry.example.com'] })
    agent.rulesChanged()
    agent.rulesChanged()
    const told = { type: 'set_rules', rules: { rules: { network: ['registry.example.com'] }, saidBy: { network: ['Strict'] }, without: [] } }
    expect(sent).toEqual([told])
    // Nobody said that something is another way: the next call finds out
    say({ secrets: ['PACKAGE_*'] })
    await agent.handlePreToolUseRequest({ requestId: 'r', toolName: 'Bash', input: { command: 'ls' } })
    expect(sent.slice(1).map(({ type, rules: of }) => [type, of])).toEqual([['set_rules', { rules: {}, saidBy: {}, without: ['DEPLOY_TOKEN'] }], ['pre_tool_use_response', undefined]])
    say({})
    agent.rulesChanged()
    expect(sent.at(-1)).toEqual({ type: 'set_rules', rules: { rules: {}, saidBy: {}, without: [] } })
    Object.assign(agent, { subprocess: null })
    say({ network: [] })
    agent.rulesChanged()
    expect(sent).toHaveLength(4)
  })

  it('comes with its start, before it can be asked for anything', async () => {
    const heard = join(folder, 'heard.txt')
    const program = join(folder, 'process.cjs')
    writeFileSync(program, `
      const fs = require('node:fs')
      let text = ''
      process.stdin.on('data', (data) => {
        text += data
        fs.writeFileSync(${JSON.stringify(heard)}, JSON.stringify({ text, env: Object.keys(process.env) }))
        if (text.includes('set_rules')) process.exit(7)
      })
    `)
    setExtraCommandEnv(() => ({ DEPLOY_TOKEN: 'made-up', PACKAGE_TOKEN: 'made-up' }))
    say({ network: ['registry.example.com'], secrets: ['PACKAGE_*'] })
    const agent = agentOf({ piServer: program, node: process.execPath })
    Object.assign(agent, { getPiAuth: async () => null, getApiKey: async () => undefined })
    await expect(agent.startAhead()).rejects.toThrow()
    const { text, env } = JSON.parse(readFileSync(heard, 'utf8')) as { text: string; env: string[] }
    const lines = text.trim().split('\n').map((line) => JSON.parse(line) as { type: string; rules?: unknown })
    expect(lines.map(({ type }) => type)).toEqual(['init', 'set_rules'])
    expect(lines[1]!.rules).toEqual({ rules: { network: ['registry.example.com'] }, saidBy: { network: ['Strict'] }, without: [] })
    expect(env.filter((name) => name === 'DEPLOY_TOKEN' || name === 'PACKAGE_TOKEN')).toEqual(['PACKAGE_TOKEN'])
    expect(agent.secretsGiven).toEqual(['PACKAGE_TOKEN'])
    rmSync(folder, { recursive: true, force: true })
  })
})

it('what the rules kept from its commands and fetched pages is told on for its chat (LST-3)', () => {
  const { agent } = running()
  const told: RefusedWork[] = []
  onRefusedWork((one) => { told.push(one) })
  agent.handleLine(JSON.stringify({ type: 'address_refused', host: 'evil.example.test' }))
  agent.handleLine(JSON.stringify({ type: 'address_refused' }))
  onRefusedWork(null)
  expect(told).toEqual([{ by: 'rules', what: 'network', sessionId: 'one', host: 'evil.example.test' }])
})

it('a turn with a model that the rules leave out does not begin, and is told on (LST-3)', async () => {
  const told: RefusedWork[] = []
  onRefusedWork((one) => { told.push(one) })
  setRulesOfSessions(() => ({ rules: { models: ['made-up-allowed'] }, saidBy: { models: ['Strict'] } }))
  const events: Array<{ type: string; message?: string }> = []
  for await (const event of agentOf().chat('hello')) events.push(event as never)
  onRefusedWork(null)
  expect(events.map(({ type }) => type)).toEqual(['error', 'complete'])
  expect(events[0]!.message).toContain('(set of rules: Strict)')
  expect(told).toEqual([{ by: 'rules', what: 'models', sessionId: 'one' }])
})

it('an agent that starts its commands itself gets them without the secrets that were taken away', () => {
  const check = (toolName: string, input: Record<string, unknown>, variablesTakenAway: string[]) => runPreToolUseChecks({
    toolName, input, sessionId: 'two', workspaceRootPath: folder, workspaceId: 'ws', permissionMode: 'allow-all', activeSourceSlugs: [], allSourceSlugs: [], hasSourceActivation: false, permissionManager: { isCommandWhitelisted: () => true, getBaseCommand: (command: string) => command, isDomainWhitelisted: () => true }, variablesTakenAway,
  } as never)
  expect(check('Bash', { command: 'ls' }, ['DEPLOY_TOKEN', 'OTHER_1'])).toMatchObject({ type: 'modify', input: { command: 'unset -v DEPLOY_TOKEN OTHER_1; ls' } })
  expect(check('Bash', { command: 'ls' }, ['a; rm -rf .'])).toMatchObject({ input: { command: 'ls' } })
  expect(check('Bash', { command: 'ls' }, []).type).toBe('allow')
  expect(check('Read', { file_path: join(folder, 'a.txt') }, ['DEPLOY_TOKEN']).type).toBe('allow')
})
