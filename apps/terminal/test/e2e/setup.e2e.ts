/** `nexgile setup` with the real program and its engine, on a made-up computer (CLI-9). */
import { afterEach, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { SETUPS, writeFiles } from '../../../../packages/shared/src/setup-import/__tests__/homes.ts'
import { KEY } from '../support/terminal'
import { endWorlds, STARTS_WITHIN, World } from './world'

setDefaultTimeout(120_000)
afterEach(endWorlds)

interface Item { id: string; kind: string; name: string; state: string; ticked: boolean; reasons: Array<{ text: string }> }
interface Look { items: Item[]; waiting: { keys: Array<{ source: string; name: string }>; switched_off: Array<{ name: string }> } }

async function computer(tools: Array<keyof typeof SETUPS> = ['claude', 'cursor']): Promise<World> {
  const world = await World.make({ hasModel: false })
  for (const tool of tools) { writeFiles(world.home, SETUPS[tool].home, world.folder); writeFiles(world.folder, SETUPS[tool].repository, world.folder) }
  return world
}
const look = async (world: World, ...names: string[]): Promise<Look> => JSON.parse((await world.run(['setup', ...names, '--json'])).out) as Look
/** Every file that was written, the program's own state aside */
const written = (world: World): Record<string, string> => Object.fromEntries([
  ...['commands', 'agents', 'skills', 'steering', 'setup-files'].flatMap((folder) => (existsSync(join(world.configDir, folder)) ? [...new Bun.Glob('**/*').scanSync({ cwd: join(world.configDir, folder), dot: true })].map((name) => `${world.configDir}/${folder}/${name}`) : [])),
  ...(existsSync(join(world.folder, '.nexgile')) ? [...new Bun.Glob('**/*').scanSync({ cwd: join(world.folder, '.nexgile'), dot: true })] : []).map((name) => `${world.folder}/.nexgile/${name}`),
  ...['mcp.json', 'hooks.json'].map((name) => `${world.configDir}/${name}`),
  ...new Bun.Glob('workspaces/*/permissions.json').scanSync({ cwd: world.configDir, absolute: true, dot: true }),
].filter((path) => existsSync(path)).sort().map((path) => [path.replace(world.home, '~').replace(/workspaces\/[^/]+/, 'workspaces/one'), readFileSync(path, 'utf8').replaceAll(world.home, '~').replaceAll(world.home.replace(/[^A-Za-z0-9]/g, '-'), '~')]))

describe('without a terminal', () => {
  it('looks and writes nothing, takes over with --yes, and finds nothing new the second time', async () => {
    const world = await computer()
    const before = world.git('status --porcelain')
    const first = await world.run(['setup'])
    expect(first.code).toBe(0)
    expect(first.out).toContain('3 commands: Your own commands')
    // eslint-disable-next-line no-control-regex
    expect(first.out).not.toMatch(/\x1b/)
    expect(first.err).toContain('nexgile setup --yes')
    expect(world.git('status --porcelain')).toBe(before)
    expect(written(world)).toEqual({})

    const found = await look(world)
    const wanted = found.items.filter((item) => item.ticked).map((item) => item.id)
    const done = await world.run(['setup', '--yes', '--json'])
    expect(done.code).toBe(0)
    const answer = JSON.parse(done.out) as { taken: string[]; problems: unknown[]; waiting: Look['waiting'] }
    expect(answer.taken.toSorted()).toEqual(wanted.toSorted())
    expect(answer.problems).toEqual([])
    expect(answer.waiting.switched_off.map((one) => one.name)).toContain('standup')
    expect(world.read('../../.claude/commands/lint-fix.md')).toBe(SETUPS.claude.home['.claude/commands/lint-fix.md']!)

    const files = written(world)
    const again = await world.run(['setup', '--yes'])
    expect(again.code).toBe(0)
    expect(again.err).toContain('Nothing was taken over.')
    expect(written(world)).toEqual(files)
    // One changes: only that one
    writeFileSync(join(world.home, '.claude/commands/lint-fix.md'), 'Repair it gently.\n')
    expect((await look(world)).items.filter((item) => item.ticked)).toMatchObject([{ kind: 'command', name: 'lint-fix', state: 'changed' }])
  })

  it('writes the setup for a cloud workspace without a key, for this person only, and not over a file', async () => {
    const world = await computer()
    const file = join(world.home, 'my setup.json')
    const done = await world.run(['setup', '--out', file])
    expect(done.code).toBe(0)
    expect(done.err).toContain('Your keys are not in it.')
    const text = readFileSync(file, 'utf8')
    expect(text).toContain('lint-fix')
    expect(text).not.toMatch(/made-up-(?:key|token)/)
    if (process.platform !== 'win32') expect(statSync(file).mode & 0o777).toBe(0o600)
    const again = await world.run(['setup', '--out', file])
    expect(again.code).toBe(2)
    expect(again.err).toContain('is there already')
    expect((await world.run(['setup', '--out', file, '--yes'])).code).toBe(0)
    expect((await world.run(['setup', '--out', join(world.home, 'none', 'x.json')])).code).toBe(1)
    const piped = await world.run(['setup', '--out', '-'])
    expect(JSON.parse(piped.out)).toEqual(JSON.parse(text))
  })

  it('takes the keys through the pipe, and never as a word of the command', async () => {
    const world = await computer()
    await world.run(['setup', 'sources', '--yes'])
    const typed = await world.run(['setup', 'keys', 'tracker', 'made-up-secret'])
    expect(typed.code).toBe(2)
    expect(typed.err).toContain('history of the shell')
    expect(typed.err).not.toContain('made-up-secret')
    const wrong = await world.run(['setup', 'keys', 'tracker'], { input: 'NOTHING=x\n' })
    expect(wrong.code).toBe(2)
    expect(wrong.err).toContain('Authorization')
    const done = await world.run(['setup', 'keys', 'tracker'], { input: 'Authorization=Bearer made-up-secret\n' })
    expect(done.code).toBe(0)
    expect((await look(world)).waiting.keys.map((key) => key.source)).not.toContain('tracker')
    expect(Object.values(written(world)).join('')).not.toContain('made-up-secret')
  })

  it('refuses what it does not know, with 2', async () => {
    const world = await computer(['claude'])
    for (const [args, says] of [[['setup', 'comands'], 'commands'], [['setup', '--out', 'x.json', 'hooks'], 'Nothing goes with --out'], [['sessions', '--yes'], '--yes goes with nexgile setup'], [['setup', 'allow', 'nothing'], 'Nothing waits']] as const) {
      const done = await world.run([...args])
      expect(done.err).toContain(says)
      expect(done.code).toBe(args[1] === 'allow' ? 0 : 2)
    }
  })
})

describe('in a terminal of 60 columns', () => {
  it('ticks, reads word for word, takes over, asks for a key and lets commands run', async () => {
    const world = await computer()
    const one = world.terminal(['setup'], { columns: 60, rows: 200, env: { NO_COLOR: '1' } })
    await one.see('y: take over', STARTS_WITHIN)
    const text = await one.text()
    const hooks = /^(\d+) +\[ \] 2 hooks/m.exec(text)![1]!
    await one.say(`?${hooks}`)
    await one.see('│ ./hooks/format.sh')
    await one.say(hooks)
    await one.see(/\[x\] 2 hooks/)
    await one.say('77')
    await one.see('Write y, a number from 1 to')
    await one.say('y')
    expect(await one.exited).toBe(0)
    expect(await one.text()).toContain('nexgile setup allow standup')
    expect((JSON.parse(readFileSync(join(world.configDir, 'hooks.json'), 'utf8')) as { hooks: unknown[] }).hooks).toHaveLength(2)

    const two = world.terminal(['setup', 'allow', 'standup'], { columns: 60 })
    await two.see('Let these commands run?', STARTS_WITHIN)
    expect(await two.text()).toContain('git log --since=yesterday')
    await two.say('y')
    expect(await two.exited).toBe(0)
    expect(readFileSync(join(world.configDir, 'commands/standup.md'), 'utf8')).toContain('!`git log --since=yesterday --oneline`')

    const three = world.terminal(['setup', 'keys', 'tracker'], { columns: 60 })
    await three.see('it is not shown', STARTS_WITHIN)
    await three.say('Bearer made-up-secret')
    expect(await three.exited).toBe(0)
    expect(three.raw).not.toContain('made-up-secret')
    expect(await three.text()).toContain('1 key is saved.')
  })

  it('leaves everything as it is with Enter, and ends with 130 after Ctrl+C', async () => {
    const world = await computer(['cursor'])
    for (const [key, code] of [[KEY.enter, 0], [KEY.ctrl('c'), 130]] as const) {
      const one = world.terminal(['setup'], { columns: 60, rows: 100 })
      await one.see('y: take over', STARTS_WITHIN)
      one.send(key)
      expect(await one.exited).toBe(code)
      expect(written(world)).toEqual({})
    }
  })
})

/**
 * Thirty runs in which the program, its engine or both are killed at a random moment of the taking over. The next one finishes the work: every file is there
 * once and whole, as in a run that nobody killed. `NEXGILE_KILL_SEED` repeats a run.
 */
describe('killed', () => {
  const RUNS = 30
  const SIDE_BY_SIDE = 3
  const seed = Number(process.env.NEXGILE_KILL_SEED ?? Date.now() % 1_000_000)
  const many = (): Record<string, string> => Object.fromEntries([
    ...Array.from({ length: 150 }, (_, i) => [`.claude/commands/many-${i}.md`, `---\ndescription: Number ${i}\n---\nDo ${i}\n`]),
    ...Array.from({ length: 50 }, (_, i) => [`.claude/skills/skill-${i}/SKILL.md`, `---\nname: skill-${i}\ndescription: Number ${i}\n---\nDo ${i}\n`]),
    ...Array.from({ length: 50 }, (_, i) => [`.claude/skills/skill-${i}/more.md`, `more ${i}\n`]),
  ])
  const prepared = async (): Promise<World> => { const world = await computer(); writeFiles(world.home, many()); return world }

  it(`${RUNS} times: nothing is lost, and nothing is there twice`, async () => {
    const env = { NEXGILE_ENGINE_IDLE_MS: '60000' }
    const whole = await prepared()
    await whole.run(['setup', '--json'], { env })
    const from = performance.now()
    expect((await whole.run(['setup', '--yes'], { env })).code).toBe(0)
    const takes = performance.now() - from
    const expected = written(whole)
    expect(Object.keys(expected).length).toBeGreaterThan(250)

    const faults: string[] = []
    const said: string[] = []
    let at = 0
    await Promise.all(Array.from({ length: SIDE_BY_SIDE }, async () => {
      while (at < RUNS) {
        const n = at++
        const who = (['engine', 'window', 'both'] as const)[n % 3]!
        const world = await prepared()
        // The engine is there already: the moments of the kill lie in the work, not in the start
        await world.run(['setup', '--json'], { env })
        const engine = world.enginePid()!
        const child = world.start(['setup', '--yes'], { env })
        const chance = ((((seed + n * 7919) * 48_271) % 2_147_483_647) % 1000) / 1000
        // Most of the time goes by before the first file: two of three wait for a file by chance, and are killed the moment that it is there
        const file = n % 9 < 6 ? Object.keys(expected)[Math.floor(chance * Object.keys(expected).length)]! : null
        if (file) {
          const path = file.replace('~', world.home).replace('workspaces/one', () => new Bun.Glob('workspaces/*').scanSync({ cwd: world.configDir, onlyFiles: false }).next().value as string)
          for (const until = Date.now() + 20_000; !existsSync(path) && Date.now() < until;) await Bun.sleep(0)
        } else await Bun.sleep(Math.round(takes * chance))
        const when = file ? `at ${file}` : `after ${Math.round(takes * chance)} ms`
        if (who !== 'window') process.kill(engine, 'SIGKILL')
        if (who !== 'engine') child.kill('SIGKILL')
        await child.exited
        // Killed alone, the window leaves the engine at work: it ends what it began
        const there = Object.keys(written(world)).length
        const next = await world.run(['setup', '--yes'], { env })
        if (next.code !== 0) faults.push(`run ${n} (${who} ${when}): the next one ended with ${next.code}: ${next.err.slice(0, 300)}`)
        const files = written(world)
        for (const name of new Set([...Object.keys(expected), ...Object.keys(files)])) if (files[name] !== expected[name]) faults.push(`run ${n} (${who} ${when}): ${name} is ${files[name] === undefined ? 'lost' : expected[name] === undefined ? 'there twice' : 'another one'}`)
        const left = (await look(world)).items.filter((item) => item.ticked)
        if (left.length) faults.push(`run ${n}: offered again: ${left.map((item) => item.id).slice(0, 5).join(', ')}`)
        said.push(`${who} ${when}, ${there} files`)
        await world.end()
      }
    }))
    console.log(`seed ${seed}, a whole run takes ${Math.round(takes)} ms: ${said.join('; ')}`)
    expect(faults).toEqual([])
  }, 600_000)
})
