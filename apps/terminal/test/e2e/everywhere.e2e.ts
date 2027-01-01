/** What has to work on every system that a release has a program for: start, ask, `-p`, `doctor`. It uses nothing that only one of them has. */
import { afterEach, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { SETTLES_MS } from '../../src/screen/app'
import { KEY } from '../support/terminal'
import { bash, edit, endWorlds, reply, STARTS_WITHIN, World } from './world'

setDefaultTimeout(120_000)
afterEach(endWorlds)

describe('on this system', () => {
  it('asks and answers in a terminal, waits for a yes, and changes the file after it', async () => {
    const world = await World.make({ files: { 'tax.js': 'export const tax = 19\n' }, script: [edit('tax.js', 'tax = 19', 'tax = 20'), reply('The tax is 20 now.')] })
    const window = world.terminal(['--mode', 'manual'])
    await window.see('Write a message', STARTS_WITHIN)
    await window.say('Raise the tax to 20')
    await window.see('Allow this change?  tax.js', 30_000)
    // An answer counts only when the question stood there long enough to be read
    await Bun.sleep(SETTLES_MS + 50)
    expect(world.read('tax.js')).toBe('export const tax = 19\n')
    window.send(KEY.enter)
    await window.see('The tax is 20 now.', 30_000)
    expect(world.read('tax.js')).toBe('export const tax = 20\n')
    window.send(KEY.ctrl('d'))
    expect(await window.exited).toBe(0)
  })

  it('works on a task without a terminal, with what comes through the pipe, and gives lines of JSON', async () => {
    const world = await World.make({ script: [bash('echo begin'), reply('# Version 2\n\nThe basket takes vouchers.')] })
    const done = await world.run(['-p', 'Write the notes for this version', '--json', '--mode', 'bypass'], { input: 'a1 Basket: vouchers\n' })
    expect(done).toMatchObject({ code: 0 })
    const all = done.out.trim().split('\n').map((line) => JSON.parse(line) as Record<string, unknown>)
    expect(all.at(0)).toMatchObject({ type: 'start' })
    expect(all.find((line) => line.type === 'tool_end')).toMatchObject({ ok: true, output: expect.stringContaining('begin') })
    expect(all.at(-1)).toMatchObject({ type: 'end', outcome: 'done', code: 0, text: '# Version 2\n\nThe basket takes vouchers.' })
    expect(world.asked[0]).toContain('a1 Basket: vouchers')
  })

  it('finds nothing wrong with doctor', async () => {
    const world = await World.make()
    const done = await world.run(['doctor', '--json'])
    const states = Object.fromEntries((JSON.parse(done.out) as { id: string; state: string }[]).map(({ id, state }) => [id, state]))
    expect(states).toMatchObject({ program: 'good', files: 'good', engine: 'good', keys: 'good', model: 'good', git: 'good', folder: 'good', trust: 'good' })
    expect(done.code).toBe(0)
  })
})
