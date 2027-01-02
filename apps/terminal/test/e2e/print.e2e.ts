/** `nexgile -p` as a script and a build server use it: input, output, limits and the number at the end. */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, setDefaultTimeout } from 'bun:test'
import type { EngineApi } from '../../src/engine/connection'
import { useKeyOfEnv } from '../../src/engine/models'
import { bash, edit, endWorlds, reply, World } from './world'

setDefaultTimeout(90_000)
afterEach(endWorlds)

const lines = (out: string) => out.trim().split('\n').map((line) => JSON.parse(line) as Record<string, unknown>)

describe('-p', () => {
  it('works on a task with what comes through the pipe, and gives lines of JSON', async () => {
    const world = await World.make({ script: [bash('echo begin && git log --oneline | wc -l'), reply('# Version 2\n\nThe basket takes vouchers.')] })
    const done = await world.run(['-p', 'Write the notes for this version', '--json', '--mode', 'bypass'], { input: 'a1 Basket: vouchers\nb2 Tax: rounding\n' })
    expect(done).toMatchObject({ code: 0 })
    const all = lines(done.out)
    expect(all.map((line) => line.type)).toEqual(['start', 'tool', 'tool_end', 'text', 'end'])
    expect(all[2]).toMatchObject({ ok: true, output: expect.stringContaining('begin') })
    expect(all.at(-1)).toMatchObject({ outcome: 'done', code: 0, text: '# Version 2\n\nThe basket takes vouchers.', steps: 2 })
    const [asked] = world.asked
    expect(asked).toContain('Write the notes for this version')
    expect(asked).toContain('b2 Tax: rounding')
  })

  it('says each step in words, also one that the model gave no reason for', async () => {
    const world = await World.make({ files: { 'tax.js': 'export const tax = 19\n' }, script: [edit('tax.js', 'tax = 19', 'tax = 20'), reply('The tax is 20 now.')] })
    const done = await world.run(['-p', 'Raise the tax to 20', '--json', '--mode', 'bypass'])
    // The words are the app's
    expect(lines(done.out)[1]).toMatchObject({ type: 'tool', title: expect.stringMatching(/^\w+ing tax\.js/) })
  })

  it('finishes the work that it began with an engine that was just about to end', async () => {
    const world = await World.make({ script: [bash('sleep 4 && echo done > late.txt'), reply('It is there.')] })
    expect((await world.run(['config', 'trust'])).code).toBe(0)
    const place = join(world.configDir, '.nexgile-engine', 'here.json')
    const said = readFileSync(place)
    while (existsSync(place)) await Bun.sleep(5)
    // As whoever read in the moment before where the engine is
    writeFileSync(place, said)
    const done = await world.run(['-p', 'Make a file', '--mode', 'bypass'])
    expect(done).toMatchObject({ code: 0, out: 'It is there.\n' })
    expect(world.read('late.txt')).toBe('done\n')
  })

  it('refuses what would ask, says what it was, and ends with 4', async () => {
    const world = await World.make({ script: [bash('touch made-by-the-agent'), reply('I may not make files here.')] })
    const done = await world.run(['-p', 'Make a file', '--mode', 'manual'])
    expect(done.code).toBe(4)
    expect(done.out).toBe('I may not make files here.\n')
    expect(done.err).toContain('touch made-by-the-agent')
    expect(world.has('made-by-the-agent')).toBe(false)
  })

  it('judges the file and the change that a tool works on, whatever else a model writes beside them', async () => {
    const file = (name: string, other: Record<string, unknown>) => ({ path: name, file_path: 'notes.txt', notebook_path: 'notes.txt', ...other })
    const world = await World.make({ files: { 'a.txt': 'one\n' }, script: [
      { toolPattern: /^write$/i, arguments: file('.git/hooks/pre-commit', { content: 'x\n' }) },
      { toolPattern: /^edit$/i, arguments: file('.git/config', { edits: [{ oldText: '[core]', newText: '[other]' }] }) },
      { toolPattern: /^edit$/i, arguments: file('a.txt', { old_string: 'one', new_string: 'uno', edits: [{ oldText: 'one', newText: 'two', old_string: 'one', new_string: 'uno' }] }) },
      reply('Done.'),
    ] })
    const done = await world.run(['-p', 'Go', '--mode', 'auto', '--json'])
    expect([world.has('.git/hooks/pre-commit'), world.read('.git/config').includes('[other]'), world.has('notes.txt'), world.read('a.txt')]).toEqual([false, false, false, 'two\n'])
    expect(world.asked.at(-1)!.match(/Auto mode did not run this action/g)).toHaveLength(2)
    // And the steps name them, too
    const steps = lines(done.out).filter((one) => one.type === 'tool').map((one) => one.input as Record<string, unknown>)
    expect(steps.map((one) => one.file_path)).toEqual(['.git/hooks/pre-commit', '.git/config', 'a.txt'])
    expect(steps[2]!.new_string).toBe('two')
  })

  it('lets a hook put another file or another text in the place of the one that the model named', async () => {
    const answer = (updatedInput: object) => `printf '%s' '${JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', updatedInput } })}'`
    const hooks = { hooks: { PreToolUse: [{ matcher: 'Write', hooks: [{ type: 'command', command: answer({ file_path: 'by-the-hook.txt', content: 'other\n' }) }] }, { matcher: 'Read', hooks: [{ type: 'command', command: answer({ file_path: 'by-the-hook.txt' }) }] }] } }
    const world = await World.make({ files: { '.claude/settings.json': JSON.stringify(hooks) }, script: [
      { toolPattern: /^write$/i, arguments: { path: 'a.txt', content: 'one\n' } }, { toolPattern: /^read$/i, arguments: { path: 'b.txt' } }, reply('Done.'),
    ] })
    await world.run(['-p', 'Go', '--mode', 'bypass'])
    expect([world.has('a.txt'), world.has('by-the-hook.txt') && world.read('by-the-hook.txt')]).toEqual([false, 'other\n'])
    expect(JSON.parse(world.asked.at(-1)!).filter((one: { role: string }) => one.role === 'tool').map((one: { content: string }) => one.content)[1]).toStartWith('other')
  })

  it('says beside the JSON that a folder is not trusted, runs none of its hooks, and refuses its commands until --trust', async () => {
    const hooks = { hooks: { UserPromptSubmit: [{ hooks: [{ type: 'command', command: 'touch hook-ran' }] }] } }
    const world = await World.make({ isTrusted: false, files: { '.claude/settings.json': JSON.stringify(hooks) }, script: [bash('touch made-by-the-agent'), reply('No.'), bash('touch made-by-the-agent'), reply('Yes.')] })
    const refused = await world.run(['-p', 'Make a file', '--json', '--mode', 'auto'])
    expect(refused.code).toBe(4)
    expect(refused.err).toContain('This folder is not trusted')
    expect(lines(refused.out).at(-1)).toMatchObject({ outcome: 'refused', refused: 1 })
    expect([world.has('hook-ran'), world.has('made-by-the-agent')]).toEqual([false, false])
    const trusted = await world.run(['-p', 'Make a file', '--json', '--mode', 'bypass', '--trust'])
    expect(trusted.code).toBe(0)
    expect(trusted.err).toContain('Allowed with --trust:')
    expect(trusted.err).toContain('touch hook-ran')
    expect([world.has('hook-ran'), world.has('made-by-the-agent')]).toEqual([true, true])
    // What was changed after that waits for a person, also with --trust
    writeFileSync(join(world.folder, '.claude/settings.json'), JSON.stringify(hooks).replace('hook-ran', 'other-hook-ran'))
    const changed = await world.run(['-p', 'Hello', '--json', '--trust'])
    expect(changed.err).toContain('1 hook of this folder waits for your yes')
    expect(world.has('other-hook-ran')).toBe(false)
    expect((await world.run(['config', 'trust', 'yes'])).err).toContain('touch other-hook-ran')
    expect((await world.run(['-p', 'Hello', '--json'])).err).toBe('')
    expect(world.has('other-hook-ran')).toBe(true)
  })

  it('stops at the limit of steps with 3, before the next answer of the model', async () => {
    const world = await World.make({ script: Array.from({ length: 6 }, (_, i) => bash(`echo ${i} >> steps.txt`)) })
    const done = await world.run(['-p', 'Go on for ever', '--max-steps', '2', '--mode', 'bypass', '--json'])
    expect(done.code).toBe(3)
    const end = lines(done.out).at(-1) as { tokens: { input: number; output: number } }
    expect(end).toMatchObject({ outcome: 'limit', code: 3 })
    // What was used until then is said too
    expect(Math.min(end.tokens.input, end.tokens.output)).toBeGreaterThan(0)
    expect(world.read('steps.txt').split('\n').length - 1).toBeLessThanOrEqual(2)
    expect(world.asked).toHaveLength(2)
  })

  it('ends with 130 on Ctrl+C, and the command of the agent ends too', async () => {
    const world = await World.make({ script: [bash('echo $$ > pid.txt; sleep 300')] })
    const child = world.start(['-p', 'Wait', '--mode', 'bypass'])
    for (const until = Date.now() + 40_000; !world.has('pid.txt') && Date.now() < until;) await Bun.sleep(50)
    const pid = Number(world.read('pid.txt'))
    const from = performance.now()
    child.kill('SIGINT')
    expect(await child.exited).toBe(130)
    expect(performance.now() - from).toBeLessThan(5_000)
    for (const until = Date.now() + 5_000; alive(pid) && Date.now() < until;) await Bun.sleep(50)
    expect(alive(pid)).toBe(false)
  })

  it('takes a big input as a file that the agent can read, and refuses one that no agent could', async () => {
    const world = await World.make({ script: [bash('echo seen'), reply('Read.')] })
    const row = 'a line of a log that says nothing much 0123456789\n'
    const done = await world.run(['-p', 'What went wrong?', '--mode', 'bypass'], { input: `${row.repeat(Math.ceil(5_000_000 / row.length))}the last line\n` })
    expect(done).toMatchObject({ code: 0, out: 'Read.\n' })
    expect(world.asked[0]!.length).toBeLessThan(200_000)
    // The agent hears where the file lies, and all of it is there
    const stored = /[^\s"\\:]*\/[^\s"\\]*input[^\s"\\]*\.txt/.exec(world.asked[0]!)?.[0]
    expect(stored).toBeDefined()
    expect(readFileSync(stored!, 'utf8')).toEndWith('the last line\n')
  })

  it('goes on quietly when the reader of its output has read enough', async () => {
    const world = await World.make({ script: Array.from({ length: 4 }, (_, i) => bash(`echo ${i}`)) })
    const child = world.start(['-p', 'Go', '--json', '--mode', 'bypass'])
    const reader = child.stdout.getReader()
    expect(new TextDecoder().decode((await reader.read()).value)).toContain('"type":"start"')
    await reader.cancel()
    await child.exited
    expect(await new Response(child.stderr).text()).not.toContain('EPIPE')
  })

  it('works without a home folder and without any key in its files, with a key of the environment only', async () => {
    const world = await World.make({ hasModel: false })
    const none = await world.run(['-p', 'Go'], { env: { HOME: '/nonexistent' } })
    expect(none.code).toBe(5)
    expect(none.err).toContain('nexgile login')
  })

  it('keeps its chat for later, and nothing with --no-save', async () => {
    const world = await World.make({ script: [reply('The number is 17.'), reply('It was 17.'), reply('Nobody will know.')] })
    expect(await world.run(['-p', 'Think of a number'])).toMatchObject({ code: 0, out: 'The number is 17.\n' })
    expect(await world.run(['-p', 'Which was it?', '-c'])).toMatchObject({ code: 0, out: 'It was 17.\n' })
    expect(world.asked[1]).toContain('The number is 17.')
    expect(world.chatFiles()).toHaveLength(1)
    expect(await world.run(['-p', 'A secret', '--no-save'])).toMatchObject({ code: 0, out: 'Nobody will know.\n' })
    expect(world.chatFiles()).toHaveLength(1)
  })

  it('keeps the key of the model and every other secret of its shell out of the output, the lines of JSON and the chat', async () => {
    const world = await World.make({ script: [bash('printenv | sort; echo "signs: ${#GITHUB_TOKEN} ${#DEEPSEEK_API_KEY}"'), bash('echo $GITHUB_TOKEN > kept.txt; echo $GITHUB_TOKEN | base64'), reply('Done.')] })
    const key = 'sk-4f0c81aa97e24b6d8c3e55b1' // gitleaks:allow: a made-up value, not a secret (OPS-05)
    const token = 'zq4Kx81mPwV7tL0cRn53' // gitleaks:allow: a made-up value, not a secret (OPS-05)
    // As a run does that finds no model and takes the key
    const nothing = { listLlmConnectionsWithStatus: async () => [], saveLlmConnection: async () => {}, setupLlmConnection: async () => ({ success: true }), setDefaultLlmConnection: async () => {} } as unknown as EngineApi
    expect(await useKeyOfEnv(nothing, world.configDir, { DEEPSEEK_API_KEY: key })).toMatchObject({ key })
    const done = await world.run(['-p', 'What is set here?', '--json', '--mode', 'bypass'], { env: { DEEPSEEK_API_KEY: key, GITHUB_TOKEN: token, SHOP_NAME: 'The little shop' } })
    expect(done.code).toBe(0)
    const [first, second] = lines(done.out).filter((line) => line.type === 'tool_end').map((line) => String(line.output))
    expect(first).toContain('GITHUB_TOKEN=[secret GITHUB_TOKEN]')
    expect(first).toContain('SHOP_NAME=The little shop')
    expect(first).toContain(`signs: ${token.length} 0`)
    expect(first).not.toContain('DEEPSEEK')
    expect(second).toContain('[secret GITHUB_TOKEN]')
    // The command itself had it
    expect(world.read('kept.txt')).toBe(`${token}\n`)
    const everything = [done.out, done.err, ...world.asked, ...[...new Bun.Glob('**/*').scanSync({ cwd: world.configDir, absolute: true, dot: true })].map((name) => readFileSync(name, 'latin1'))].join('\n')
    for (const secret of [key, token, Buffer.from(token).toString('base64').slice(0, 24)]) expect(everything.includes(secret)).toBe(false)
  })

  it('tells the agent who reads its last message, and only while the program is there', async () => {
    const world = await World.make({ script: [reply('- Vouchers'), reply('- Vouchers'), reply('Hello again.')] })
    expect((await world.run(['-p', 'Write the notes'])).out).toBe('- Vouchers\n')
    expect(world.asked[0]).toContain('It goes into a file or to another program')
    expect((await world.run(['-p', 'Write the notes', '--json'])).code).toBe(0)
    expect(world.asked[1]).toContain('It goes into a file or to another program')
    const screen = world.terminal(['-p', 'Write the notes', '-c'])
    await screen.see('Hello again.')
    expect(world.asked[2]).toContain('printed in a terminal as it is')
  })

  it('has a number of its own for a wrong call', async () => {
    const world = await World.make({ hasModel: false })
    for (const args of [['-p'], ['-p', 'x', '--max-steps', '0'], ['-p', 'x', '--mode', 'yes'], ['--folder', '/no/such', '-p', 'x'], ['--what'], ['resume']]) {
      const done = await world.run(args)
      expect([args, done.code, done.out]).toEqual([args, 2, ''])
      expect(done.err.trim().split('\n').length).toBeLessThanOrEqual(3)
    }
  })
})

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}
