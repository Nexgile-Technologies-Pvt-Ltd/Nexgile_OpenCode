/** `nexgile data …` with the real program and a made-up platform: as a build server calls it, with a token, and as a person does, with the sign-in of this computer. */
import { afterEach, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { startMadeUpCloud, USER_CODE, type MadeUpCloud } from '../support/cloud'
import { MadeUpMap, madeUpAnswer, madeUpCard, madeUpNumber, PLACE, PLACE_2 } from '../support/company-map'
import { KEY } from '../support/terminal'
import { endWorlds, PROGRAM, World } from './world'

setDefaultTimeout(120_000)
let cloud: MadeUpCloud | null = null
afterEach(async () => { await endWorlds(); await cloud?.close(); cloud = null })

const TOKEN = 'ngp_made-up-token'
async function shop(): Promise<{ world: World; at: MadeUpCloud; map: MadeUpMap; env: Record<string, string> }> {
  const at = cloud = startMadeUpCloud()
  const map = at.map = new MadeUpMap()
  return { world: await World.make({ hasModel: false }), at, map, env: { NEXGILE_TOKEN: TOKEN, NEXGILE_API: `${at.url}/api/v1` } }
}
async function signIn(world: World, at: MadeUpCloud): Promise<void> {
  const login = world.terminal(['login', 'cloud', at.url])
  await login.see(USER_CODE, 60_000)
  at.answer = 'allowed'
  expect(await login.exited).toBe(0)
}
/** Anything of an answer that the program or its engine wrote down in this home. */
const kept = (world: World): string => world.shell(`grep -rlE "168200|168,200|evil-country|SUM\\(total\\)|${TOKEN}" "${world.home}" || true`)
const QUESTION = 'turnover of December by country'

describe('with a token, as on a build server', () => {
  it('gives the answer as text, as JSON and as a file, and writes nothing down', async () => {
    const { world, map, env } = await shop()
    const run = (...args: string[]) => world.run(['data', ...args], { env })
    const text = await run(QUESTION)
    expect([text.code, text.err, text.out.split('\n')]).toEqual([0, '', [
      '', '  DE   168,200.10   ████████████████████', '  FR   104,900.00   ████████████', '  NL    81,400.00   ██████████', '',
      expect.stringMatching(/^ {2}Turnover in EUR \(checked number\) · December 2026 · ERP, .+ · as Mia Member$/), '', '',
    ]])
    const json = await run(QUESTION, '--json')
    expect([json.code, json.err, json.out.trim().split('\n').length]).toEqual([0, '', 1])
    expect(JSON.parse(json.out)).toMatchObject({ answered: true, organisation: 'acme-dev', lines: [{ of: ['DE'], value: '168200.10' }, { of: ['FR'] }, { of: ['NL'] }], statements: [expect.stringContaining('SELECT')] })
    expect((await run('--csv', QUESTION)).out).toBe(',Turnover (EUR)\r\nDE,168200.10\r\nFR,104900\r\nNL,81400.000\r\n')
    // The mark for Excel at its beginning is taken away by whoever reads it as text here
    expect((await run('--csv', '--semicolon', QUESTION)).out).toBe(';Turnover (EUR)\r\nDE;"168200,10"\r\nFR;104900\r\nNL;"81400,000"\r\n')
    expect((await run('--statement', QUESTION)).out).toContain('  SELECT country, SUM(total) FROM orders GROUP BY country\n')
    // From a pipe, and into one that closes early
    const piped = await world.run(['data', '--json'], { env, input: `${QUESTION}\n` })
    expect([piped.code, map.of('ask').at(-1)!.body!.question]).toEqual([0, QUESTION])
    map.answers = () => [{ answer: madeUpAnswer({ card: madeUpCard({ points: { labels: Array.from({ length: 200 }, (_, at) => `evil-country ${at} ${'x'.repeat(300)}`), series: [{ name: 'x', values: Array.from({ length: 200 }, () => '1') }], isCut: false } }) }) }]
    const head = Bun.spawn(['bash', '-c', '"$@" data x --json | head -c 10; echo "${PIPESTATUS[0]}"', 'bash', ...PROGRAM], { cwd: world.folder, env: { PATH: process.env.PATH!, HOME: world.home, NEXGILE_CREDENTIAL_STORE: 'file', ...env }, stdout: 'pipe', stderr: 'pipe' })
    expect([await new Response(head.stdout).text(), await new Response(head.stderr).text()]).toEqual(['{"answered0\n', ''])
    expect((await run('x')).out).toContain('evil-country 199')
    expect(new Set(map.asked.map(({ authorization }) => authorization))).toEqual(new Set([`Bearer ${TOKEN}`]))
    // No engine was started for it
    expect(world.enginePid()).toBeNull()
    expect(kept(world)).toBe('')
  })

  it('ends with a number for each way to get no answer, and a sentence that is no answer', async () => {
    const { world, at, map, env } = await shop()
    const run = (args: string[], more: Record<string, string> = {}) => world.run(['data', ...args], { env: { ...env, ...more } })
    map.answers = () => [{ answer: madeUpAnswer({ card: null, result: 'which', which: { question: 'Which turnover?', options: ['With tax', 'Without tax'] } }) }]
    const which = await run([QUESTION])
    expect([which.code, which.out, which.err]).toEqual([3, '', 'Which turnover?\n\nAsk one of these:\n  With tax\n  Without tax\n'])
    const json = await run([QUESTION, '--json'])
    expect([json.code, json.err, JSON.parse(json.out)]).toEqual([3, '', { answered: false, question: QUESTION, why: 'which', message: 'Which turnover?', instead: ['With tax', 'Without tax'] }])
    map.answers = () => [{ answer: madeUpAnswer({ card: null, result: 'no', no: { why: 'away', message: 'ERP does not answer.' } }) }]
    expect(await run([QUESTION, '--csv'])).toMatchObject({ code: 5, out: '', err: 'ERP does not answer.\n' })
    map.places.items = [{ ...PLACE, refused: 'off' }]
    expect(await run([QUESTION])).toMatchObject({ code: 4, out: '', err: expect.stringContaining('In Acme (acme-dev) nothing can be asked from here') })
    map.places.items = [PLACE, PLACE_2]
    expect(await run([QUESTION])).toMatchObject({ code: 2, out: '', err: expect.stringContaining('Say in which organisation: --org acme-dev or --org globex-dev') })
    map.answers = () => [{ answer: madeUpAnswer() }]
    expect((await run([QUESTION], { NEXGILE_ORG: 'globex-dev' })).code).toBe(0)
    expect(await run([])).toMatchObject({ code: 2, out: expect.stringContaining('nexgile data "turnover of December by country"') })
    expect(await run(['x'.repeat(4_001)])).toMatchObject({ code: 2, out: '', err: expect.stringContaining('at most 4,000 characters') })
    expect(await run([QUESTION], { NEXGILE_API: '' })).toMatchObject({ code: 2, err: expect.stringContaining('not NEXGILE_API') })
    await at.close()
    expect(await run([QUESTION])).toMatchObject({ code: 5, out: '', err: expect.stringContaining('does not answer.') })
  })

  it('a token that asks numbers asks them by their names', async () => {
    const { world, map, env } = await shop()
    map.places = { as: { kind: 'token', name: 'Build' }, onlyNumbers: true, items: [PLACE] }
    map.numbers = [madeUpNumber()]
    const done = await world.run(['data', 'turnover of 2026-12 by country', '--csv'], { env })
    expect([done.code, done.err, done.out]).toEqual([0, '', 'Country (Customer),Turnover (EUR)\r\nDE,168200.1\r\n,12\r\n'])
    expect(await world.run(['data', 'profit'], { env })).toMatchObject({ code: 3, out: '', err: expect.stringContaining('This token asks:\n  Turnover\n') })
    expect(map.of('ask')).toHaveLength(0)
  })
})

describe('with the sign-in of this computer', () => {
  it('a person asks, says what a word means, and goes away from a question that takes long', async () => {
    const { world, at, map } = await shop()
    const none = await world.run(['data', QUESTION])
    expect([none.code, none.out, none.err]).toEqual([4, '', 'Nobody is signed in to Nexgile Cloud on this computer. nexgile login cloud <address> signs in.\n'])
    await signIn(world, at)
    expect(at.begun[0]!.scope!.split(' ')).toContain('data:read')

    map.answers = (question) => [{ step: { do: 'count', source: 'ERP' } }, { answer: question === QUESTION ? madeUpAnswer({ card: null, result: 'which', which: { question: 'Which turnover?', options: ['With tax', 'Without tax'] } }) : madeUpAnswer({ card: madeUpCard({ points: { labels: ['DE', `evil-country${'\x1b'}[2J${'\x1b'}]0;x${'\x07'} in the north`], series: [{ name: 'x', values: ['168200.10', '-5'] }], isCut: false } }) }) }]
    const screen = world.terminal(['data', QUESTION], { columns: 60, env: { NO_COLOR: '1' } })
    await screen.see('2. Without tax')
    screen.send('2', KEY.enter)
    const seen = await screen.see('--json, --csv, --statement')
    expect(await screen.exited).toBe(0)
    expect(seen).toMatch(/ {2}DE +168,200\.10 +█+/)
    expect(seen).toContain('evil-country')
    for (const line of seen.split('\n')) expect(line.length).toBeLessThanOrEqual(60)
    // The name obeyed nothing, and without colours there are none
    expect(screen.raw).not.toContain('\x1b[2J')
    expect(screen.raw).not.toMatch(/\x1b\[[0-9;]*m/)
    expect(map.of('ask').map(({ body, authorization }) => [body!.question, body!.follows, authorization])).toEqual([[QUESTION, null, 'Bearer ngat_made-up'], ['Without tax', expect.any(String), 'Bearer ngat_made-up']])

    map.answers = () => 'waits'
    const long = world.terminal(['data', QUESTION])
    await long.see('Asking …')
    const until = Date.now() + 10_000
    while (map.of('ask').length < 3 && Date.now() < until) await Bun.sleep(20)
    long.send(KEY.ctrl('c'))
    expect(await long.exited).toBe(130)
    while (map.left === 0 && Date.now() < until) await Bun.sleep(20)
    expect(map.left).toBe(1)
    // Neither the program nor the engine of the computer kept anything of the answer
    expect(kept(world)).toBe('')
  })

  it('a cloud without a map, and a sign-in that did not get it: one sentence, and the next sign-in asks for it', async () => {
    const { world, at, map } = await shop()
    at.map = null
    await signIn(world, at)
    expect(at.begun[0]!.scope!.split(' ')).not.toContain('data:read')
    const host = new URL(at.url).host
    expect(await world.run(['data', QUESTION])).toMatchObject({ code: 4, out: '', err: `${host} has no company map to ask, or nobody switched it on yet.\n` })
    at.map = map
    const again = await world.run(['data', QUESTION, '--json'])
    expect([again.code, JSON.parse(again.out)]).toEqual([4, { answered: false, question: QUESTION, why: 'signed_out', message: expect.stringContaining('nexgile login cloud asks you once more'), instead: [] }])
    await signIn(world, at)
    expect(at.begun[1]!.scope!.split(' ')).toContain('data:read')
    expect((await world.run(['data', QUESTION])).code).toBe(0)
  })
})
