/** A plan stops the work until the person decides, in the window and in an editor, although no desktop app with a browser is connected to this engine. */
import { afterEach, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { SETTLES_MS } from '../../src/screen/app'
import { expectStrict } from '../support/acp/editor'
import { startEditor } from '../support/acp/program'
import { KEY } from '../support/terminal'
import { edit, endWorlds, reply, STARTS_WITHIN, World } from './world'
import type { ScriptedToolCall } from '../../../electron/e2e/support/scripted-llm-server'

setDefaultTimeout(120_000)
afterEach(endWorlds)
afterEach(expectStrict)

/** The agent's next steps are written once the plan is asked about: a request that the plan cuts off would use one of them up. */
async function planning() {
  const script: ScriptedToolCall[] = []
  const world = await World.make({ files: { 'total.ts': 'export const total = 0\n' }, script })
  const plan = (text: string) => {
    const planPath = join(world.home, `plan-${script.length}.md`)
    writeFileSync(planPath, text)
    script.push({ toolPattern: /SubmitPlan$/, arguments: { planPath } })
  }
  return { world, plan, work: () => { script.push(edit('total.ts', '= 0', '= 180'), reply('It is done as planned.')) } }
}

describe('a plan', () => {
  it('waits in the window for a yes, and a no goes back to the agent with the words of the person', async () => {
    const { world, plan, work } = await planning()
    plan('# Repair the sum\n\n1. Change the sum\n')
    const terminal = world.terminal(['--mode', 'plan'])
    await terminal.see('Write a message', STARTS_WITHIN)
    await terminal.say('Plan the repair')
    expect(await terminal.see('Go on with this plan?')).toContain('Change the sum')
    await Bun.sleep(SETTLES_MS + 50)
    terminal.send(KEY.up, KEY.enter)
    await terminal.see('What should change in the plan?')
    plan('# Repair the sum\n\n1. Change the sum to 180\n')
    await terminal.say('Say to which number')
    await terminal.see('Change the sum to 180')
    await terminal.see('Go on with this plan?')
    expect(world.asked.at(-1)).toContain('Say to which number')
    expect(world.read('total.ts')).toBe('export const total = 0\n')
    work()
    await Bun.sleep(SETTLES_MS + 50)
    terminal.send(KEY.enter)
    await terminal.see('It is done as planned.')
    expect(world.read('total.ts')).toBe('export const total = 180\n')
  })

  it('waits in an editor too, and the work goes on with the yes', async () => {
    const { world, plan, work } = await planning()
    plan('# Repair the sum\n\n1. Change the sum to 180\n')
    const { editor, close } = startEditor(world, { onQuestion: () => { work(); return 'Yes, and use Auto' } }, { args: ['--mode', 'plan'] })
    await editor.start()
    const { id, shown } = await editor.begin(world.folder)
    expect(await editor.prompt(id, 'Plan the repair')).toBe('end_turn')
    expect(editor.questions).toHaveLength(1)
    expect(shown.text()).toContain('Change the sum to 180')
    expect(shown.text()).toEndWith('It is done as planned.')
    expect(shown.mode).toBe('auto')
    expect(world.read('total.ts')).toBe('export const total = 180\n')
    expect(await close()).toBe(0)
  })
})
