/**
 * What an editor started, the engine, or both are killed at a random moment of a turn, thirty times: nothing is done twice, nothing that was
 * written is lost, and the chat goes on in the editor that starts again. `NEXGILE_KILL_SEED` repeats a run, `NEXGILE_KILL_RUNS` makes it shorter.
 */
import { afterAll, expect, it } from 'bun:test'
import { expectStrict } from '../support/acp/editor'
import { startEditor, type InEditor } from '../support/acp/program'
import { bash, endWorlds, reply, World } from './world'

const RUNS = Number(process.env.NEXGILE_KILL_RUNS ?? 30)
const SIDE_BY_SIDE = 5
const STEPS = 5
const ASKED = 'Write the five steps'
const ANSWER = 'All five are written.'
const seed = Number(process.env.NEXGILE_KILL_SEED ?? Date.now() % 1_000_000)

function numbers(from: number): () => number {
  let state = from + 1
  return () => { state = (state * 1_103_515_245 + 12_345) % 2_147_483_648; return state / 2_147_483_648 }
}

afterAll(endWorlds)

type Who = 'program' | 'engine' | 'both'
interface Run { who: Who; after: number; atKill: number; ended: string; isSentAgain: boolean; faults: string[] }

const isIn = (list: string[], text: string) => list.some((one) => one.includes(text))
const twice = (list: string[]) => list.filter((one, i) => list.indexOf(one) !== i)
const within = <T>(ms: number, what: string, work: Promise<T>): Promise<T> => Promise.race([work, Bun.sleep(ms).then(() => { throw new Error(`It took too long: ${what}`) })])

async function run(n: number): Promise<Run> {
  const next = numbers(seed + n * 7919)
  const who = (['program', 'engine', 'both'] as const)[n % 3]!
  const world = await World.make({ script: [...Array.from({ length: STEPS }, (_, i) => bash(`echo step-${i + 1} >> work.txt; sleep 0.1`, () => Bun.sleep(50 + next() * 150))), reply(ANSWER)] })
  const faults: string[] = []
  const lines = () => (world.has('work.txt') ? world.read('work.txt').trim().split('\n') : [])
  const options = { hasTerminals: n % 2 === 0 }
  const open = async (): Promise<InEditor> => {
    const one = startEditor(world, options, { args: ['--mode', 'bypass'] })
    await within(60_000, 'the program starts', one.editor.start())
    return one
  }

  let place = await open()
  const first = await place.editor.begin(world.folder)
  let { id, shown } = first
  const engine = world.enginePid()!
  const after = Math.round(next() * 4_000)
  const turn = place.editor.prompt(id, ASKED).then((reason) => reason, (error: Error) => error.message)
  // When each step was done: a chat is written down at most half a second after a change
  const doneAt = new Map<string, number>()
  for (const until = Date.now() + after; Date.now() < until; await Bun.sleep(20)) for (const one of lines()) if (!doneAt.has(one)) doneAt.set(one, Date.now())
  const killedAt = Date.now()
  if (who !== 'program') process.kill(engine, 'SIGKILL')
  if (who !== 'engine') await place.kill()
  const atKill = lines().length
  let ended = ''
  if (who === 'engine') {
    // The editor still waits for its answer, and gets one
    ended = await within(90_000, 'the end of the turn', turn)
  } else {
    // The work of an editor ends with it
    if (who === 'program') await world.engineGone(30_000)
    const left = lines()
    await Bun.sleep(400)
    if (lines().length !== left.length) faults.push('the work went on without its editor')
    place = await open()
    const { sessions } = await place.editor.request<{ sessions: Array<{ sessionId: string }> }>('session/list', { cwd: world.folder })
    if (sessions.some((one) => one.sessionId === id)) shown = await place.editor.load(id, world.folder)
    else ({ id, shown } = await place.editor.begin(world.folder))
  }
  const before = lines()
  if (twice(before).length) faults.push(`done twice: ${before.join(' ')}`)
  // The message is in the chat, or the engine never had it: then it is still in the field of the editor, and the person sends it again
  const wasSent = who === 'engine' || isIn(shown.said.filter((one) => one.kind === 'user').map((one) => one.text), ASKED)
  if (!wasSent && isIn(world.asked, ASKED)) faults.push('the model has a message that the chat does not have')
  if (wasSent && who !== 'engine') {
    for (const [one, at] of doneAt) if (at < killedAt - 1_000 && !shown.step(new RegExp(one))) faults.push(`the chat does not show ${one}`)
  }
  if (!shown.text().includes(ANSWER)) {
    const words = wasSent ? 'Go on' : ASKED
    const reason = await within(90_000, 'the next turn', place.editor.prompt(id, words).catch((error: Error) => error.message))
    if (reason !== 'end_turn') faults.push(`the next turn ended with: ${reason}`)
    if (!/All five are written\.|All done\./.test(shown.text())) faults.push('no answer after going on')
    if (twice(lines()).length) faults.push(`done twice after going on: ${lines().join(' ')}`)
    const asked = world.asked.find((request) => request.includes(words)) ?? ''
    if (!asked.includes(ASKED)) faults.push('the first message is lost for the model')
    for (const one of before.slice(0, -1)) if (!asked.includes(`echo ${one} `)) faults.push(`the model does not know ${one}`)
  }
  if (await within(30_000, 'the program ends', place.close()) !== 0) faults.push(`the program ended badly: ${place.log()}`)
  await world.engineGone(30_000)

  const saved = world.chatFiles()
  const text = (await Promise.all(saved.map((name) => Bun.file(name).text()))).join('')
  const mine = text.trim().split('\n').filter((line) => (JSON.parse(line) as { content?: string }).content === ASKED)
  if (mine.length !== 1) faults.push(`the message stands ${mine.length} times in ${saved.length} chats`)
  if (faults.length) faults.push(`${who} after ${after} ms, ${atKill} steps, ended with "${ended}", run ${n}:\n${JSON.stringify(shown.said)}\n${text.slice(0, 6_000)}`)
  await world.end()
  return { who, after, atKill, ended, isSentAgain: !wasSent, faults }
}

it(`goes through ${RUNS} kills in an editor without work that is lost or done twice`, async () => {
  const results: Run[] = []
  await World.make().then((world) => world.end())
  let at = 0
  await Promise.all(Array.from({ length: SIDE_BY_SIDE }, async () => {
    while (at < RUNS) {
      const n = at++
      results.push(await run(n).catch((error: unknown) => ({ who: 'both' as const, after: -1, atKill: -1, ended: '', isSentAgain: false, faults: [`run ${n}: ${String(error)}`] })))
    }
  }))
  console.log(`seed ${seed}: ${results.map((one) => `${one.who} after ${one.after} ms, ${one.atKill} steps${one.ended ? `, ${one.ended}` : ''}${one.isSentAgain ? ', sent again' : ''}`).join('; ')}`)
  expect(results.flatMap((one) => one.faults)).toEqual([])
  expectStrict()
}, 600_000)
