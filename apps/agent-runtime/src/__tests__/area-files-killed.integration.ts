/**
 * Files that go because their time is over, and files that a person deletes, in two copies of the real program that are killed again and again
 * (#2028): each file goes once, with one line in the record of its case, its bytes and its text go too, and what is held stays.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { type Proxy, startProxy } from '@nexgile/agent-runtime/testing'
import type { Program } from '../program.ts'
import { readRecordCommand, recordCommand } from '../record-command.ts'
import { call } from './callers.ts'
import { killAll, killProcess, type OwnProcess, startProcess } from './own-process.ts'
import { AREA, openPaperShop, type PaperShop } from './paper-shop.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(900_000)
/** How often a program is killed. The number of the plan is 50 (`KILLS=50`). */
const KILLS = Number(process.env.KILLS ?? 6)
const ROUNDS = Math.ceil(KILLS / 2)
/** How long the database is away. Tried once with 30 seconds too. */
const AWAY_MS = Number(process.env.AWAY_MS ?? 5_000)
const WORD = 'Donauwelle'
type Paper = Awaited<ReturnType<PaperShop['paper']>>

let shop: PaperShop
let line: Proxy
/** Their time is over in the round of this number. */
const old: Paper[][] = []
const byHand: Paper[][] = []
let held: Paper
const copies: OwnProcess[] = []

beforeAll(async () => {
  shop = await openPaperShop({ inArea: '    fileDays: 30\n', daysAgo: 100 })
  await shop.round()
  shop.pass(100)
  held = await shop.paper('held', 'held.txt', `${WORD} within 3 days`)
  for (let round = 0; round <= ROUNDS; round++) {
    const some = (name: string) => Promise.all([1, 2, 3].map((n) => shop.paper(`${name}-${round}-${n}`, `${name} ${n}.txt`, `${WORD} within ${n} days`)))
    old.push(await some('old'))
    byHand.push(await some('hand'))
  }
  expect((await shop.ask('POST', '/holds', { case: held.case, reason: 'Court file 7' })).status).toBe(204)
  await shop.program.stop()
  await itsTimeIsOver([held])
  const database = new URL(shop.t.env.DB_URL!)
  line = await startProxy({ host: database.hostname, port: Number(database.port || 5432) }, Buffer.from('no statement has these words'))
  database.host = `127.0.0.1:${line.port}`
  shop.t.env.DB_URL = database.href
}, 60_000 + KILLS * 5_000)
afterAll(async () => {
  killAll()
  await line?.close()
  await shop?.close()
}, 60_000)

async function itsTimeIsOver(papers: Paper[]): Promise<void> {
  const cases = JSON.stringify(papers.map((paper) => paper.case))
  await shop.t.owner`update runs set started_at = started_at - interval '40 days', ended_at = ended_at - interval '40 days' where case_id = any(array(select jsonb_array_elements_text(${cases}::text::jsonb)))`
  await shop.t.owner`update files set added_at = added_at - interval '40 days' where case_id = any(array(select jsonb_array_elements_text(${cases}::text::jsonb)))`
}
const drop = ({ url }: OwnProcess, papers: Paper[]) => call({ url } as Program, shop.olga, 'POST', `${AREA}/files/deletions`, { files: papers.map(({ file }) => file), reason: 'Nobody needs them.' })
const filesThere = async (): Promise<string[]> => ((await shop.t.owner`select id from files order by id`) as Array<{ id: string }>).map(({ id }) => id)
/** For how many runs, and of how many files, something is still to be cleaned. */
const toDo = async (): Promise<number> => {
  const [row] = (await shop.t.owner`select (select count(*) from files where state = 'gone')::int + (select count(*) from runs where cleanup_due is not null)::int as n`) as [{ n: number }]
  return row.n
}
/** What has to go in these rounds: each paper, and the letter of each case whose time is over. */
const lettersLeft = async (papers: Paper[]): Promise<number> => ((await shop.t.owner`select 1 from files where case_id = any(array(select jsonb_array_elements_text(${JSON.stringify(papers.map((paper) => paper.case))}::text::jsonb)))`) as unknown[]).length

test(`two copies are killed ${KILLS} times while files go by themselves and by hand: each goes once, and what is held stays`, async () => {
  const cut: number[] = []
  const kill = async (copy: OwnProcess): Promise<void> => {
    await killProcess(copy)
    cut.push(await toDo())
  }
  /** Every third time at any moment, which is mostly before something is written. Else soon after the files have lost their names. */
  const inTheMiddle = async (round: number): Promise<void> => {
    if (round % 3 === 2) return Bun.sleep(Math.random() * 80)
    // what was left by the kill before is being cleaned meanwhile
    let least = Infinity
    for (const end = Date.now() + 1_500; Date.now() < end; await Bun.sleep(1)) {
      const now = await toDo()
      if (now > least) break
      least = now
    }
    await Bun.sleep(Math.random() * 25)
  }
  copies.push(await startProcess(shop.t, shop.settings), await startProcess(shop.t, shop.settings))
  for (let round = 0; round < ROUNDS; round++) {
    // while it does what a person has asked for
    const answer = drop(copies[0]!, byHand[round]!).catch(() => null)
    await inTheMiddle(round)
    await kill(copies[0]!)
    await answer
    // while it does the round of an hour, with which each copy begins
    await itsTimeIsOver(old[round]!)
    copies[0] = await startProcess(shop.t, shop.settings)
    await inTheMiddle(round)
    await kill(copies[0]!)
    copies[0] = await startProcess(shop.t, shop.settings)
  }
  const all = old.slice(0, ROUNDS).flat()
  for (const papers of byHand.slice(0, ROUNDS)) {
    // it was killed before anything was written: whoever presses again gets it done, and of what is gone nothing goes twice
    const { body } = await drop(copies[0]!, papers)
    expect(body.left.every(({ why }: { why: string }) => why === 'gone')).toBe(true)
  }
  await until('the old files are gone', async () => (await lettersLeft(all)) === 0, 60_000)
  await until('everything is clean', async () => (await toDo()) === 0, 90_000)
  console.log(`files and runs that waited to be cleaned when a program was killed: ${cut.join(', ')}`)
  expect(cut.some((count) => count > 0)).toBe(true)
  await checkAll(ROUNDS)
}, 120_000 + KILLS * 15_000)

test('the database goes away in the middle: it is over afterwards, once', async () => {
  const [mine, theirs] = [byHand[ROUNDS]!, old[ROUNDS]!]
  await itsTimeIsOver(theirs)
  await killProcess(copies[1]!, 'SIGTERM')
  // one that starts without a database waits for it, and may give up before it is back
  const [answer, starting] = [drop(copies[0]!, mine).catch(() => null), startProcess(shop.t, shop.settings).catch(() => null)]
  await Bun.sleep(40)
  await line.fault('not_reachable')
  await Bun.sleep(AWAY_MS)
  await line.fault('none')
  await answer
  copies[1] = (await starting) ?? (await startProcess(shop.t, shop.settings))
  await until('somebody answers', async () => (await drop(copies[0]!, mine).catch(() => null))?.status === 200, 60_000)
  // the round of an hour comes again when a program starts
  await killProcess(copies[1]!, 'SIGTERM')
  copies[1] = await startProcess(shop.t, shop.settings)
  await until('the old files are gone', async () => (await lettersLeft(theirs)) === 0, 60_000)
  await until('everything is clean', async () => (await toDo()) === 0, 90_000)
  await checkAll(ROUNDS + 1)
}, 300_000)

async function checkAll(rounds: number): Promise<void> {
  const went = [...old.slice(0, rounds).flat(), ...byHand.slice(0, rounds).flat()]
  const told = (await shop.t.owner`select r.case_id as "caseId", e.actor_kind as actor, e.details ->> 'file' as file from run_events e join runs r on r.area_id = e.area_id and r.id = e.run_id where e.type = 'file.deleted'`) as Array<{ caseId: string; actor: string; file: string }>
  // of an old case also its letter
  expect(told).toHaveLength(old.slice(0, rounds).flat().length * 2 + byHand.slice(0, rounds).flat().length)
  expect(new Set(told.map(({ file }) => file)).size).toBe(told.length)
  for (const { file } of went) expect(told.filter((one) => one.file === file)).toHaveLength(1)
  const areas = (await shop.t.owner`select details from area_events where type = 'files.deleted'`) as Array<{ details: { files: number } }>
  expect(areas.reduce((sum, { details }) => sum + details.files, 0)).toBe(told.length)

  const there = await filesThere()
  for (const { file } of told) expect(there).not.toContain(file)
  expect(there).toContain(held.file)
  expect((await call({ url: copies[0]!.url } as Program, shop.olga, 'GET', `${AREA}/files/${held.file}/content`)).body).toBe(`${WORD} within 3 days`)
  // one folder for each file that is there, and none for another one
  const folders = new Set((await shop.objects()).flatMap((key) => /^finance\/files\/([^/]+)\//.exec(key)?.[1] ?? []))
  expect([...folders].sort()).toEqual(there)
  // the text stands in what the engine keeps of the runs whose files are there
  const texts = (await shop.t.owner`select distinct workflow_uuid as run from agent_engine_dbos.operation_outputs where strpos(output, ${WORD}) > 0`) as Array<{ run: string }>
  const rest = [held, ...old.slice(rounds).flat(), ...byHand.slice(rounds).flat()].map(({ run }) => run)
  expect(texts.map(({ run }) => run).sort()).toEqual(rest.sort())
  const [out, err]: [string[], string[]] = [[], []]
  const code = await recordCommand(readRecordCommand(['check', '--area', 'finance'])!, shop.t.settings(), { out: (text) => out.push(text), err: (text) => err.push(text) }, shop.t.env)
  expect([code, err]).toEqual([0, []])
}
