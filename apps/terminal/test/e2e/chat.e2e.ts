/** The chat in a terminal: a person who asks, allows, stops, goes on later, and opens a second window. */
import { afterEach, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { SETTLES_MS } from '../../src/screen/app'
import { KEY, type MadeUpTerminal } from '../support/terminal'
import { bash, edit, endWorlds, gate, reply, STARTS_WITHIN, World } from './world'

setDefaultTimeout(120_000)
afterEach(endWorlds)

const SHOP = {
  'src/voucher.js': 'exports.priceWith = (sum, voucher) => sum - voucher.percent\n',
  'test.js': "const { priceWith } = require('./src/voucher.js')\nif (priceWith(200, { percent: 10 }) !== 180) { console.error('voucher: expected 180'); process.exit(1) }\nconsole.log('1 passed')\n",
}
const READY = 'Write a message'

/** An answer counts only when the question stood there long enough to be read. */
async function choose(terminal: MadeUpTerminal, question: string | RegExp, ...keys: string[]): Promise<string> {
  const text = await terminal.see(question)
  await Bun.sleep(SETTLES_MS + 50)
  terminal.send(...keys)
  return text
}

describe('the chat in a terminal', () => {
  it('repairs a failing test with the person\'s yes to each step, and the commit is there', async () => {
    const world = await World.make({ files: SHOP, script: [
      bash('node test.js'),
      edit('src/voucher.js', 'sum - voucher.percent', 'sum * (1 - voucher.percent / 100)'),
      bash('node test.js'),
      bash("git commit -qam 'A voucher takes percent off'"),
      reply('The voucher took its number off instead of its percent. It is repaired and committed.'),
    ] })
    const terminal = world.terminal(['--mode', 'manual'], { columns: 90, rows: 26 })
    await terminal.see(READY, STARTS_WITHIN)
    await terminal.say('The voucher takes too much. Find the reason and repair it.')
    await choose(terminal, 'Allow this command?  node test.js', KEY.down, KEY.enter)
    const change = await choose(terminal, 'Allow this change?  src/voucher.js', KEY.enter)
    expect(change).toContain('1 - exports.priceWith = (sum, voucher) => sum - voucher.percent')
    expect(change).toContain('1 + exports.priceWith = (sum, voucher) => sum * (1 - voucher.percent / 100)')
    expect(world.read('src/voucher.js')).toBe(SHOP['src/voucher.js'])
    // The second `node test.js` does not ask: it was allowed for this chat
    await choose(terminal, 'Allow this command?  git commit', KEY.enter)
    const end = await terminal.see('It is repaired and committed.')
    expect(end).toContain('> The voucher takes too much.')
    expect(end).toMatch(/1 failed|voucher: expected 180|▸ Ran/)
    expect(world.git('log --format=%s -1').trim()).toBe('A voucher takes percent off')
    expect(world.shell('node test.js')).toContain('1 passed')
    terminal.send(KEY.ctrl('d'))
    expect(await terminal.exited).toBe(0)
    expect(await terminal.text()).toMatch(/nexgile resume \S+/)
  })

  it('stops the agent and its command with Escape, and goes on with the next message', async () => {
    const world = await World.make({ script: [bash('echo $$ > pid.txt; sleep 300'), reply('Then I leave it.')] })
    const terminal = world.terminal(['--mode', 'bypass'])
    await terminal.see(READY, STARTS_WITHIN)
    await terminal.say('Wait')
    for (const until = Date.now() + 20_000; !world.has('pid.txt') && Date.now() < until;) await Bun.sleep(50)
    const pid = Number(world.read('pid.txt'))
    await terminal.see('Esc stop')
    terminal.send(KEY.escape)
    await terminal.seeNoMore('Esc stop', 10_000)
    for (const until = Date.now() + 5_000; alive(pid) && Date.now() < until;) await Bun.sleep(50)
    expect(alive(pid)).toBe(false)
    await terminal.say('Leave it')
    await terminal.see('Then I leave it.')
  })

  it('goes on in the engine when the window is closed, and shows the end when the person is back', async () => {
    const door = gate()
    const world = await World.make({ script: [bash('echo one >> work.txt'), bash('echo two >> work.txt', () => door.passed), reply('Both are written.')] })
    const terminal = world.terminal(['--mode', 'bypass'])
    await terminal.see(READY, STARTS_WITHIN)
    await terminal.say('Write both')
    for (const until = Date.now() + 20_000; !world.has('work.txt') && Date.now() < until;) await Bun.sleep(50)
    terminal.signal('SIGHUP')
    await terminal.exited
    door.open()
    for (const until = Date.now() + 20_000; world.read('work.txt') !== 'one\ntwo\n' && Date.now() < until;) await Bun.sleep(50)
    expect(world.read('work.txt')).toBe('one\ntwo\n')
    await world.engineGone()
    const back = world.terminal(['-c'])
    const text = await back.see('Both are written.', STARTS_WITHIN)
    expect(text).toContain('> Write both')
  })

  it('goes on with a chat in the mode, the effort and the limit that the call says, from the first message on', async () => {
    const world = await World.make({ script: [bash('touch one'), reply('One is there.'), bash('touch two'), reply('Two would come next.')] })
    const first = world.terminal(['--mode', 'bypass', 'Make one'])
    expect(await first.see('One is there.', STARTS_WITHIN)).toContain('Bypass')
    first.send(KEY.ctrl('d'))
    await first.exited
    expect(world.has('one')).toBe(true)

    const second = world.terminal(['--continue', '--mode', 'plan', '--effort', 'high', '--max-cost', '2', 'Make two'])
    // Whatever the chat was allowed before: with the mode of the call the agent has to ask
    const text = await second.see('Allow this command?  touch two', STARTS_WITHIN)
    expect(text.split('\n')[0]).toMatch(/, high · Plan .*of 2\.00 US dollars/)
    expect(world.has('two')).toBe(false)

    // What changes in a chat that is there shows at the head of each of its windows
    const beside = world.terminal(['--continue'])
    await beside.see(/, high · Plan .*of 2\.00 US dollars/, STARTS_WITHIN)
    await Bun.sleep(SETTLES_MS + 50)
    beside.send(KEY.backtab)
    for (const one of [beside, second]) await one.see(/, high · Auto /)
    await beside.say('/effort low')
    await beside.say('/limit 3')
    for (const one of [beside, second]) await one.see(/, low · Auto .*of 3\.00 US dollars/)
  })

  it('has one engine for two windows, and each sees what the other does', async () => {
    const world = await World.make({ script: [reply('First answer.'), reply('Second answer.')] })
    const one = world.terminal()
    await one.see(READY, STARTS_WITHIN)
    await one.say('Begin')
    await one.see('First answer.')
    const pid = world.enginePid()
    const two = world.terminal(['-c'])
    await two.see('First answer.', STARTS_WITHIN)
    expect(world.enginePid()).toBe(pid)
    await two.say('Go on')
    await two.see('Second answer.')
    const text = await one.see('Second answer.')
    expect(text).toContain('> Go on')
    one.send(KEY.ctrl('d'))
    expect(await one.exited).toBe(0)
    // The other window still works
    await two.say('/help')
    await two.see('Commands')
    expect(world.enginePid()).toBe(pid)
  })

  it('asks for trust in a new folder, and runs none of its hooks before that', async () => {
    const hooks = { hooks: { SessionStart: [{ hooks: [{ type: 'command', command: 'touch hook-ran' }] }], UserPromptSubmit: [{ hooks: [{ type: 'command', command: 'touch hook-ran' }] }] } }
    const world = await World.make({ isTrusted: false, files: { '.claude/settings.json': JSON.stringify(hooks) }, script: [reply('Hello.'), reply('Hello to you.')] })
    const terminal = world.terminal()
    await terminal.see('Do you trust the files in this folder?', STARTS_WITHIN)
    await Bun.sleep(SETTLES_MS + 100)
    expect(world.has('hook-ran')).toBe(false)
    terminal.send(KEY.down, KEY.enter)
    await terminal.see('This folder is not trusted')
    await terminal.say('Hello')
    await terminal.see('Hello.')
    expect(world.has('hook-ran')).toBe(false)
    // The trust is one question, and what runs because of it the next one
    await terminal.say('/trust')
    await terminal.see('Do you trust the files in this folder?')
    await Bun.sleep(SETTLES_MS + 50)
    terminal.send(KEY.enter)
    await terminal.see('touch hook-ran')
    expect(world.has('hook-ran')).toBe(false)
    await Bun.sleep(SETTLES_MS + 50)
    terminal.send(KEY.enter)
    await terminal.see('from now on')
    await terminal.say('Hello again')
    await terminal.see('Hello to you.')
    expect(world.has('hook-ran')).toBe(true)
  })

  it('keeps every sign in a window of 60 columns without colours, and after it was made larger', async () => {
    const answer = 'مرحبا بالعالم and 漢字 and 👨‍👩‍👧‍👦 and a word that is longer than the window: '.concat('x'.repeat(140), '.')
    const world = await World.make({ script: [reply(answer)] })
    const terminal = world.terminal([], { columns: 60, rows: 20, env: { NO_COLOR: '1' } })
    await terminal.see(READY, STARTS_WITHIN)
    await terminal.say('Say something')
    await terminal.see(/^x{20}\.$/m)
    // eslint-disable-next-line no-control-regex
    expect(terminal.raw).not.toMatch(/\x1b\[[0-9;]*(3|4|9|10)[0-7][;m]|\x1b\[[34]8;/)
    expect((await terminal.text()).replaceAll('\n', '').match(/x+\./)![0].length).toBe(141)
    terminal.resize(120, 30)
    await terminal.see(/x{118,}/)
    expect(await terminal.text()).toContain('漢字')
  })

  it('reads out line by line on a terminal that places no cursor, with numbers as answers', async () => {
    const world = await World.make({ script: [bash('echo made > made.txt'), reply('The file is there.')] })
    const terminal = world.terminal(['--mode', 'manual'], { env: { TERM: 'dumb' } })
    await terminal.see('line by line', STARTS_WITHIN)
    await terminal.see('shop')
    await terminal.say('Make the file')
    await terminal.see('Allow this command?  echo made > made.txt')
    expect(await terminal.text()).toMatch(/1\. Yes\n/)
    await Bun.sleep(SETTLES_MS + 50)
    await terminal.say('1')
    await terminal.see('The file is there.')
    await terminal.see('The agent is done.')
    expect(world.read('made.txt')).toBe('made\n')
    // eslint-disable-next-line no-control-regex
    expect(terminal.raw).not.toMatch(/\x1b\[\?1049h|\x1b\[[0-9;]*m/)
    await terminal.say('/quit')
    expect(await terminal.exited).toBe(0)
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
