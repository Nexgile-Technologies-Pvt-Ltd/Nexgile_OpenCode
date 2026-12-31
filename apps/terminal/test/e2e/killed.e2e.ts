/**
 * The window, the engine, or both are killed at a random moment, thirty times: nothing is done twice, nothing that was written is lost,
 * and the chat goes on. `NEXGILE_KILL_SEED` repeats a run.
 */
import { afterAll, expect, it } from 'bun:test'
import { KEY } from '../support/terminal'
import { endWorlds, bash, reply, STARTS_WITHIN, World } from './world'

const RUNS = 30
const SIDE_BY_SIDE = 5
const STEPS = 4
const seed = Number(process.env.NEXGILE_KILL_SEED ?? Date.now() % 1_000_000)

function numbers(from: number): () => number {
  let state = from + 1
  return () => { state = (state * 1_103_515_245 + 12_345) % 2_147_483_648; return state / 2_147_483_648 }
}

afterAll(endWorlds)

type Who = 'window' | 'engine' | 'both'

async function run(n: number): Promise<{ who: Who; after: number; atKill: number; isSentAgain: boolean; faults: string[] }> {
  const next = numbers(seed + n * 7919)
  const who = (['window', 'engine', 'both'] as const)[n % 3]!
  const world = await World.make({ script: [...Array.from({ length: STEPS }, (_, i) => bash(`echo step-${i + 1} >> work.txt`, () => Bun.sleep(100 + next() * 200))), reply('All four are written.')] })
  const faults: string[] = []
  const lines = () => (world.has('work.txt') ? world.read('work.txt').trim().split('\n') : [])
  const twice = (list: string[]) => list.filter((one, i) => list.indexOf(one) !== i)
  const window = world.terminal(['--mode', 'bypass'])
  await window.see('Write a message', STARTS_WITHIN)
  await window.see('Made up', STARTS_WITHIN)
  const engine = world.enginePid()!
  // From the moment of Enter on: before the engine has the message, in the middle of a step, after the end
  const after = Math.round(next() * 4_000)
  void window.say('Write the four steps')
  await Bun.sleep(30 + after)
  const done = await window.text()
  if (who !== 'window') process.kill(engine, 'SIGKILL')
  if (who !== 'engine') window.signal('SIGKILL')
  const atKill = lines().length
  let last = window
  if (who !== 'engine') {
    if (who === 'window') await world.engineGone(30_000)
    last = world.terminal(['-c'])
  }
  await last.see('Write a message', STARTS_WITHIN)
  // Killed in the first moment after Enter: the engine never had the message. A window that is still there sends it by itself; in a new one
  // it is what Up brings back
  if (who === 'engine') await last.seeNoMore('What should be done here', STARTS_WITHIN)
  const wasSent = who === 'engine' || (await last.see(/> Write the four steps|What should be done here/, STARTS_WITHIN)).includes('> Write the four steps')
  if (!wasSent) {
    if (world.asked.length) faults.push('the model has a message that the chat does not have')
    last.send(KEY.up)
    await last.see('> Write the four steps')
    last.send(KEY.enter)
    await last.see('All four are written.', 30_000)
  }
  await last.seeNoMore(/The engine ended|Getting ready/, STARTS_WITHIN)
  await last.seeNoMore('Esc stop', STARTS_WITHIN)
  if (who === 'window' && lines().length !== STEPS && world.asked.length) faults.push(`the engine did not go on: ${lines().join(' ')}`)
  if (twice(lines()).length) faults.push(`done twice: ${lines().join(' ')}`)
  // What the person writes next is worked on, and the model knows what was done before
  if (!(await last.text()).includes('All four are written.')) {
    const before = lines()
    await last.say('Go on')
    // A window that sent the first message again only now lets this one wait its turn: the model has it when the first is done
    const withGoOn = () => world.asked.find((request) => request.includes('Go on'))
    for (const until = Date.now() + 30_000; !withGoOn() && Date.now() < until;) await Bun.sleep(50)
    await last.see(/All four are written\.|All done\./, 30_000)
    if (twice(lines()).length) faults.push(`done twice after going on: ${lines().join(' ')}`)
    const asked = withGoOn() ?? ''
    if (wasSent && !asked.includes('Write the four steps')) faults.push('the first message is lost for the model')
    // The one that ran when it was cut is not known to be done; those before it are
    for (const one of before.slice(0, -1)) if (!asked.includes(`echo ${one} `)) faults.push(`the model does not know ${one}`)
  }
  const saved = world.chatFiles()
  if (saved.length !== 1 && wasSent) faults.push(`${saved.length} chats`)
  const text = (await Promise.all(saved.map((name) => Bun.file(name).text()))).join('')
  const mine = text.trim().split('\n').filter((line) => (JSON.parse(line) as { content?: string; type?: string; role?: string }).content === 'Write the four steps')
  if (mine.length !== 1) faults.push(`the message stands ${mine.length} times in the chat`)
  if (faults.length) faults.push(`at the kill:\n${done}\nnow:\n${await last.text()}\n${text.slice(0, 6_000)}`)
  await world.end()
  return { who, after, atKill, isSentAgain: !wasSent, faults }
}

it(`goes through ${RUNS} kills without work that is lost or done twice`, async () => {
  const results: Awaited<ReturnType<typeof run>>[] = []
  await World.make().then((world) => world.end())
  let at = 0
  await Promise.all(Array.from({ length: SIDE_BY_SIDE }, async () => {
    while (at < RUNS) {
      const n = at++
      results.push(await run(n).catch((error: unknown) => ({ who: 'both' as const, after: -1, atKill: -1, isSentAgain: false, faults: [`run ${n}: ${String(error)}`] })))
    }
  }))
  console.log(`seed ${seed}: ${results.map((one) => `${one.who} after ${one.after} ms, ${one.atKill} steps${one.isSentAgain ? ', sent again' : ''}`).join('; ')}`)
  expect(results.flatMap((one) => one.faults)).toEqual([])
}, 600_000)
