import { describe, expect, it } from 'bun:test'
import { drawnLine, lookAt, plainCommand, readRecord } from '../record.ts'
import { saysNo } from '../says-no.ts'
import { STRETCH_KINDS, type RecordMessage, type Stretch } from '../types.ts'
import { Chat, OUT_OF_REACH, voucherChat } from './chat.ts'

const look = (chat: Chat, more = {}) => lookAt(chat.messages, { ...chat.around, ...more })
const minutes = (ms: number) => Math.round(ms / 60_000)

describe('the line of time', () => {
  it('says what the time went to, and its parts are the whole', () => {
    const seen = look(voucherChat())
    expect(minutes(seen.ms)).toBe(15)
    expect(Object.fromEntries(STRETCH_KINDS.map(kind => [kind, minutes(seen.sums[kind])]))).toEqual({ read: 3, write: 6, run: 1, answer: 0, again: 3, wait: 2 })
    expect(seen.line.map(({ kind }) => kind)).toEqual(['read', 'write', 'again', 'read', 'run', 'wait', 'run', 'write', 'run', 'answer'])
    expect(seen.line.reduce((sum, { ms }) => sum + ms, 0)).toBe(seen.ms)
    expect(seen.workedMs + seen.waitedMs).toBe(seen.ms)
    // From the first word to the last one: there was no break
    const chat = voucherChat()
    expect(seen.ms).toBe(chat.now - chat.messages[0]!.timestamp)
  })

  it('leaves out breaks, and counts a short wait for the next message', () => {
    const chat = new Chat().says('Add a filter').run('ls', {}).answers('Done.').wait(120).says('And one for the date').run('ls', {}).answers('Done.')
      .wait(3 * 3600).says('Now the tests').run('npm test', { result: '5 passed' }).answers('They pass.')
    const seen = look(chat)
    expect(seen.waitedMs).toBe(120_000)
    expect(seen.breaks).toEqual({ times: 1, ms: 3 * 3600_000 })
    expect(seen.ms).toBe(120_000 + 3 * 15_000)
    expect(seen.turns).toBe(3)
  })

  it('does not call it waiting when no person was asked: news of a pull request came', () => {
    const chat = new Chat().says('Open the pull request').run('gh pr create', {}).answers('It is open.').wait(300).says('A check failed', { sender: 'github' }).run('npm test', {}).answers('Repaired.')
    expect(look(chat)).toMatchObject({ waitedMs: 0, breaks: { times: 1, ms: 300_000 } })
  })

  it('reads a chat of before, whose steps kept no times', () => {
    const chat = voucherChat(false)
    const seen = lookAt(chat.messages, { usd: 1.27, isWorking: false, now: chat.now })
    expect(seen.ms).toBe(look(voucherChat()).ms)
    expect(seen.waitedMs).toBe(0)
    expect(seen).toMatchObject({ usd: 1.27, restUsd: 1.27, steps: 13 })
    expect(seen.detours).toHaveLength(1)
  })

  it('goes on while the chat works, up to now', () => {
    const chat = new Chat().says('Build it').run('make', { runs: 30 })
    chat.messages.push({ id: 'last', role: 'tool', content: 'Running Bash...', timestamp: chat.now + 5_000, toolName: 'Bash', toolInput: { command: 'make test' }, toolStatus: 'executing' } as RecordMessage)
    const seen = lookAt(chat.messages, { usd: 0.01, openUsd: 0.01, isWorking: true, now: chat.now + 65_000 })
    expect(seen.ms).toBe(35_000 + 65_000)
    expect(seen.sums.run).toBe(seen.ms)
    expect(seen.restUsd).toBeCloseTo(0, 10)
  })

  it('draws at most so many parts, and each kind keeps its share and its place', () => {
    const line: Stretch[] = Array.from({ length: 4_000 }, (_, index) => ({ kind: index > 2_000 && index < 2_100 ? 'again' : (['read', 'write', 'run'] as const)[index % 3]!, ms: 1 + (index * 7919) % 997, from: index + 1, to: index + 1 }))
    const drawn = drawnLine(line, 48)
    expect(drawn.length).toBeLessThanOrEqual(48)
    const sums = (parts: readonly Stretch[]) => Object.fromEntries(STRETCH_KINDS.map(kind => [kind, parts.reduce((sum, part) => (part.kind === kind ? sum + part.ms : sum), 0)]))
    expect(sums(drawn)).toEqual(sums(line))
    expect(drawn.every((part, index) => index === 0 || drawn[index - 1]!.kind !== part.kind)).toBe(true)
    expect(drawn.filter(({ kind }) => kind === 'again')).toMatchObject([{ from: 2_002, to: 2_100 }])
    const before = drawn.slice(0, drawn.findIndex(({ kind }) => kind === 'again')).reduce((sum, { ms }) => sum + ms, 0)
    expect(Math.abs(before / sums(line).read! / 3 - 0.5)).toBeLessThan(0.15)
    expect(drawnLine(line.slice(0, 48), 48)).toEqual(line.slice(0, 48))
  })

  it('two tools that ran at the same time took the time once', () => {
    const chat = new Chat().says('Look').run('make a', { runs: 20 })
    const [, one] = chat.messages
    chat.messages.push({ ...one!, id: 'm3', timestamp: one!.timestamp + 1_000, took: { ...one!.took!, ms: 25_000 } })
    const { steps, parts } = readRecord(chat.messages, { isWorking: false, now: chat.now })
    expect(parts.reduce((sum, { ms }) => sum + ms, 0)).toBe(31_000)
    expect(steps.slice(1).map(({ ms }) => ms)).toEqual([25_000, 6_000])
  })
})

describe('the cost', () => {
  it('is what the chat cost, and the steps together are the same', () => {
    const chat = voucherChat()
    const seen = look(chat)
    expect(seen.usd).toBe(chat.total)
    expect(seen.restUsd).toBeCloseTo(0, 12)
    expect(seen.dearest.reduce((sum, { usd }) => sum + usd, 0) + seen.others.usd).toBeCloseTo(chat.total, 12)
    expect(seen.dearest[0]).toMatchObject({ step: 11, does: 'write', text: 'src/cart.ts' })
    expect(seen.dearest[0]!.usd).toBeCloseTo(0.5, 12)
  })

  it('follows the price that counted at the end, not the estimate on the way', () => {
    const chat = new Chat().says('Do it').run('a', { usd: 0.1 }).run('b', { usd: 0.3 }).answers('Done', { usd: 0.1, priced: 0.25 })
    const { steps } = readRecord(chat.messages, { isWorking: false, now: chat.now })
    expect(steps.map(({ usd }) => Number(usd.toFixed(6)))).toEqual([0, 0.05, 0.15, 0.05])
  })

  it('shares what one request cost between the tools that it called at once', () => {
    const chat = new Chat().says('Do it').run('a', { usd: 0.3 }).run('b', { usd: 0 }).run('c', { usd: 0 }).answers('Done', { usd: 0.1 })
    expect(readRecord(chat.messages, { isWorking: false, now: chat.now }).steps.map(({ usd }) => Number(usd.toFixed(6)))).toEqual([0, 0.1, 0.1, 0.1, 0.1])
  })

  it('names what no step is known of: turns that were taken back, and the time before this was kept', () => {
    const chat = voucherChat()
    const seen = lookAt(chat.messages, { ...chat.around, usd: chat.total + 0.4 })
    expect(seen.restUsd).toBeCloseTo(0.4, 12)
    // A turn of which nothing is left in the chat but its cost: its message is no step
    const empty = new Chat().says('Hello').answers('')
    expect(empty.messages.push({ id: 'x', role: 'assistant', content: '', timestamp: empty.now, took: { turn: { costUsd: 0.2, toldUsd: 0.2, endedAt: empty.now } } })).toBe(3)
    expect(lookAt(empty.messages, { usd: 0.21, isWorking: false, now: empty.now })).toMatchObject({ steps: 1, restUsd: 0 })
  })

  it('counts nothing of the chat that it was branched from, and keeps the numbers of the steps', () => {
    const chat = voucherChat()
    const branch = chat.messages.map(message => ({ ...message, took: { elsewhere: 'chat' as const } }))
    const own = new Chat(true, chat.now + 3600_000).says('Now for two vouchers').tool('Edit', { file_path: 'src/cart.ts', old_string: 'a', new_string: 'b' }).answers('Done')
    const seen = lookAt([...branch, ...own.messages], own.around)
    expect(seen).toMatchObject({ steps: 3, turns: 1, ms: 15_000, detours: [], breaks: { times: 0, ms: 0 } })
    expect(seen.dearest.map(({ step }) => step).sort()).toEqual([14, 15, 16])
    expect(seen.restUsd).toBeCloseTo(0, 12)
  })

  it('knows only the time of what went on at another place', () => {
    const chat = voucherChat()
    const there = chat.messages.map(({ took, ...message }) => ({ ...message, ...(took?.ms ? { took: { ms: took.ms, elsewhere: 'place' as const } } : took ? { took: { elsewhere: 'place' as const } } : {}) }))
    const seen = lookAt(there, { usd: 0, isWorking: false, now: chat.now })
    expect(seen.ms).toBe(look(chat).ms)
    expect(seen).toMatchObject({ usd: 0, restUsd: 0 })
  })
})

describe('detours', () => {
  it('finds the command that failed four times, in whatever way it was called', () => {
    const [detour, ...more] = look(voucherChat()).detours
    expect(more).toEqual([])
    expect(detour).toMatchObject({ kind: 'command', text: 'npm test', times: 4, step: 8, why: 'Error: connect ECONNREFUSED 127.0.0.1:5432' })
    expect(minutes(detour!.ms)).toBe(3)
    expect(detour!.usd).toBeCloseTo(0.2, 10)
  })

  it('takes writing a test first, and repairing one failure after the other, for work', () => {
    const chat = new Chat().says('Add it')
    for (const [index, name] of ['adds', 'removes', 'counts'].entries()) {
      chat.tool('Edit', { file_path: 'src/list.ts', old_string: 'a', new_string: String(index) }).run('bun test', { failed: true, result: `error: ${name} expected true\n 1 fail\n 2 pass\nRan 3 tests across 1 files.` })
    }
    chat.tool('Edit', { file_path: 'src/list.ts', old_string: 'a', new_string: 'b' }).run('bun test', { result: ' 0 fail\n 3 pass\nRan 3 tests across 1 files.' }).answers('Done')
    expect(look(chat).detours).toEqual([])
  })

  it('a second try without any change is one, and so is the same failure after a change', () => {
    const twice = new Chat().says('Go').run('make', { failed: true, result: 'cc: not found' }).run('make', { failed: true, result: 'cc: not found' }).answers('No compiler')
    expect(look(twice).detours).toMatchObject([{ text: 'make', times: 2, why: 'cc: not found' }])
    const changed = new Chat().says('Go').run('make', { failed: true, result: 'error 12 in line 3' }).tool('Edit', { file_path: 'a.c', old_string: 'a', new_string: 'b' }).run('make', { failed: true, result: 'error 13 in line 4' }).answers('Hm')
    expect(look(changed).detours).toMatchObject([{ times: 2 }])
    const once = new Chat().says('Go').run('make', { failed: true, result: 'cc: not found' }).run('make', { result: 'ok' }).run('make', { failed: true, result: 'cc: not found' }).answers('Hm')
    expect(look(once).detours).toEqual([])
  })

  it('knows a tool that is no command, and leaves out what a person refused', () => {
    const chat = new Chat().says('Go')
    for (let index = 0; index < 3; index++) chat.tool('mcp__crm__get_customer', { id: 7 }, { failed: true, result: 'Error: no such customer', more: { toolDisplayName: 'get_customer' } })
    expect(look(chat.answers('It is not there')).detours).toMatchObject([{ kind: 'call', tool: 'get_customer', text: '', times: 3 }])
    const refused = new Chat().says('Go').run('rm -rf build', { refused: true }).run('rm -rf build', { refused: true }).answers('I leave it')
    expect(look(refused)).toMatchObject({ detours: [], corrections: [{ kind: 'refused', text: 'rm -rf build', step: 2 }, { kind: 'refused', step: 3 }] })
  })

  it('reads a command without what does not matter', () => {
    for (const command of ['npm test', 'cd /workspace/shop && npm test', 'npm   test 2>&1 | tail -20', 'cd a; cd b && npm test 2>/dev/null | head']) expect(plainCommand(command)).toBe('npm test')
    expect(plainCommand('npm test && npm run lint')).toBe('npm test && npm run lint')
  })
})

describe('what a person corrected, and what was good', () => {
  it('finds where a person stepped in, and not what they asked for next', () => {
    const chat = new Chat().says('Make the button blue').tool('Edit', { file_path: 'a.css', old_string: 'red', new_string: 'blue' }).answers('Done')
      .says('No, the other button').tool('Edit', { file_path: 'b.css', old_string: 'red', new_string: 'blue' }).answers('Done').says('Now add a test for it').answers('Done')
    chat.messages.push({ id: 'stop', role: 'info', content: 'Response interrupted', timestamp: chat.now })
    chat.messages.push({ id: 'plan', role: 'plan', content: 'First …', timestamp: chat.now, planDecision: 'refine' })
    expect(look(chat).corrections.map(({ kind, step }) => [kind, step])).toEqual([['said', 4], ['stopped', 9], ['plan', 10]])
  })

  it('hears no in the languages of the app', () => {
    for (const text of ['No, the other one', 'That is not what I asked for', 'You forgot the test', 'stop, wrong file', 'It still doesn’t work', 'Nein, die andere Datei', 'Das ist falsch', 'Du hast den Test vergessen', 'Non, pas comme ça', 'No es lo que pedí', 'Non è corretto', 'Não é isso', '不对，是另一个', '違います', '아니, 다른 파일']) {
      expect([text, saysNo(text)]).toEqual([text, true])
    }
    for (const text of ['Now add a filter', 'No problem, go on', 'Stop the server and start it again', 'Wait for the checks, then merge', 'Para la página de inicio, un título', 'Notiere das', 'Nonstop flights only', '/undo', 'Thanks!', 'Moments later the page is empty: why?', '']) {
      expect([text, saysNo(text)]).toEqual([text, false])
    }
  })

  it('says what was good from what happened', () => {
    expect(look(voucherChat(), { isMerged: true }).good).toEqual([{ kind: 'merged' }, { kind: 'test_first' }, { kind: 'tests_passed', total: 5 }, { kind: 'small_change', added: 4, removed: 1, files: 2 }])
    const straight = new Chat().says('Rename it').tool('Read', { file_path: 'a.ts' }).tool('Edit', { file_path: 'a.ts', old_string: 'a', new_string: 'b' }).run('npm test', { result: 'Tests:       3 passed, 3 total' }).run('git commit -am x').answers('Done')
    expect(look(straight).good.map(({ kind }) => kind)).toEqual(['tests_passed', 'small_change', 'straight'])
  })

  it('does not praise tests that ran before the last change', () => {
    const chat = new Chat().says('Go').run('npm test', { result: 'Tests:       3 passed, 3 total' }).tool('Edit', { file_path: 'a.ts', old_string: 'a', new_string: 'b' }).answers('Done')
    expect(look(chat).good.map(({ kind }) => kind)).toEqual(['small_change'])
  })

  it('knows files that a command wrote, and says nothing of a change whose lines nobody counted', () => {
    const wrote = "cat > a.ts <<'EOF'\nexport const a = 1\nEOF"
    const chat = new Chat().says('Go').run('npm test', { result: 'Tests:       3 passed, 3 total' }).tool('Edit', { file_path: 'b.ts', old_string: 'a', new_string: 'b' }).run(wrote, { runs: 1, thinks: 9 }).answers('Done')
    expect(look(chat)).toMatchObject({ sums: { write: expect.any(Number) }, good: [] })
    expect(look(chat).sums.write).toBe(20_000)
    // Two failures with a repair between them are work, also when a command made the repair
    const repaired = new Chat().says('Go').run('make', { failed: true, result: 'error in line 3' }).run(`${wrote}\nmake lint`).run('make', { failed: true, result: 'cannot link' }).answers('Done')
    expect(look(repaired).detours).toEqual([])
    const again = new Chat().says('Go').run('make', { failed: true, result: 'error in line 3' }).run('cat a.ts; echo; ls').run('make', { failed: true, result: 'cannot link' }).answers('Done')
    expect(look(again).detours).toHaveLength(1)
  })
})

describe('chats of every size', () => {
  it('says a long text in a line, with three dots for the rest', () => {
    const said = `No, ${'not so 😀 '.repeat(60)}`
    const { text } = look(new Chat().says('Go').answers('Done').says(said).answers('Better')).corrections[0]!
    expect(text.length).toBeLessThanOrEqual(160)
    expect(said.startsWith(text.slice(0, -1))).toBe(true)
    expect(text).toEndWith('…')
    expect(text.isWellFormed()).toBe(true)
  })

  it('a chat of two messages has nothing but its numbers', () => {
    const seen = look(new Chat().says('Hello').answers('Hello! What shall we do?'))
    expect(seen).toMatchObject({ steps: 2, turns: 1, ms: 5_000, detours: [], corrections: [], good: [] })
  })

  it('an empty chat is no mistake', () => {
    expect(lookAt([], { usd: 0, isWorking: false, now: 1 })).toMatchObject({ steps: 0, turns: 0, ms: 0, usd: 0, line: [] })
  })

  it('reads 4,000 steps in a moment, and lists the dearest', () => {
    const chat = new Chat().says('Go on')
    for (let index = 0; index < 4_000; index++) {
      if (index % 3) chat.tool('Read', { file_path: `src/${index}.ts` }, { usd: 0.001 * (index % 17), result: 'x'.repeat(2_000) })
      else chat.run(`npm test -- ${index % 40}`, { failed: index % 2 === 0, result: OUT_OF_REACH })
    }
    chat.answers('Done')
    const begun = performance.now()
    const seen = look(chat)
    expect(performance.now() - begun).toBeLessThan(1_000)
    expect(seen).toMatchObject({ steps: 4_002, others: { steps: 3_902 } })
    expect(seen.dearest).toHaveLength(100)
    expect(seen.dearest.reduce((sum, { usd }) => sum + usd, 0) + seen.others.usd).toBeCloseTo(chat.total, 8)
  })

  it('fifty chats that were made at random: steps, time and cost are the whole', () => {
    let seed = 7
    const random = (most: number) => (seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648) % most
    for (let one = 0; one < 50; one++) {
      const chat = new Chat()
      for (let turn = random(6); turn >= 0; turn--) {
        chat.wait(random(1_500)).says(random(3) ? 'Go on' : 'No, not so')
        for (let step = random(30); step > 0; step--) {
          const options = { thinks: random(40), runs: random(90), waits: random(5) ? 0 : random(60), usd: random(500) / 10_000, failed: random(4) === 0, result: random(2) ? OUT_OF_REACH : 'ok' }
          if (random(2)) chat.run(['npm test', 'ls', 'make'][random(3)]!, options)
          else chat.tool(['Read', 'Edit', 'Grep'][random(3)]!, { file_path: 'a.ts', old_string: 'a', new_string: 'b' }, options)
        }
        chat.answers('Done', { usd: random(100) / 1_000, ...(random(3) ? {} : { priced: random(1_000) / 1_000 }) })
      }
      const seen = look(chat)
      const { steps } = readRecord(chat.messages, { isWorking: false, now: chat.now })
      expect(steps.reduce((sum, { usd }) => sum + usd, 0)).toBeCloseTo(chat.total, 9)
      expect(seen.restUsd).toBeCloseTo(0, 9)
      expect(steps.reduce((sum, { ms, waitedMs }) => sum + ms + waitedMs, 0)).toBe(seen.ms)
      expect(seen.line.reduce((sum, { ms }) => sum + ms, 0)).toBe(seen.ms)
      expect(seen.ms + seen.breaks.ms).toBeLessThanOrEqual(chat.now - chat.messages[0]!.timestamp)
      expect(chat.now - chat.messages[0]!.timestamp - seen.ms - seen.breaks.ms).toBeLessThanOrEqual(60_000 * seen.turns)
    }
  })
})
