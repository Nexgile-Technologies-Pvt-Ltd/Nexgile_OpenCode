/**
 * DRF-4: the real platform-api is killed (`kill -9`) thirty times while a model comes in. Whoever got no answer sends the same once more to the next process. All of a file is in the map then, and
 * nothing is there twice.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { CompanyModelTaken, type CompanyModelTake } from '@nexgile/platform-client'
import { spawnOnDb } from '../../../../test/helpers/platform-db.ts'
import type { PlatformProcess } from '../../../../test/helpers/process.ts'
import { acceptLegalDocuments, authHeaders } from '../../../../test/helpers/sign-in.ts'
import { BASE } from '../../../../test/helpers/two-orgs.ts'
import { DBT, files, modelsWorld, type ModelsWorld } from './models-world.ts'

const KILLS = 30
let w: ModelsWorld
let spare: Promise<Process>
interface Process { process: PlatformProcess; port: number }

async function start(): Promise<Process> {
  const process = spawnOnDb(w.x.w.t.url, { PLATFORM_ROLE: 'api', PLATFORM_PUBLIC_URL: BASE, PLATFORM_RATE_LIMIT_FACTOR: '1000' })
  return { process, port: (await process.waitForListening()).publicPort }
}
/** Null: the process went away before it answered. */
async function take({ port }: Process, body: CompanyModelTake): Promise<{ status: number; body: unknown } | null> {
  try {
    const answer = await fetch(`http://127.0.0.1:${port}${w.at('/models/take')}`, { method: 'POST', headers: { ...authHeaders(w.P.editor, BASE), 'content-type': 'application/json' }, body: JSON.stringify(body) })
    return { status: answer.status, body: await answer.json() }
  } catch {
    return null
  }
}

beforeAll(async () => {
  w = await modelsWorld()
  await w.connect('erp')
  spare = start()
  await acceptLegalDocuments(`http://127.0.0.1:${(await spare).port}`, w.P.editor.cookie, { headers: { origin: BASE } })
}, 120_000)
afterAll(async () => {
  ;(await spare?.catch(() => null))?.process.kill('SIGKILL')
  await w?.close()
}, 60_000)

test(`${KILLS} kills: each file is whole in the map, and once`, async () => {
  let text = DBT
  let cut = 0
  /** It had come in, and only the answer was lost. */
  let whole = 0
  for (let run = 1; run <= KILLS; run++) {
    // a newer file each time: one number more, and another formula for the first one
    text = `${text.replace(/label: Turnover( \d+)?,/, `label: Turnover ${run},`)}  - { name: more_${run}, label: More ${run}, type: simple, type_params: { measure: turnover_sum } }\n`
    const body = w.sent(await w.look(files(text)))
    const now = await spare
    spare = start()
    const asked = take(now, body)
    // from before it has begun to after it has ended
    await Bun.sleep((run * 37) % 260)
    now.process.kill('SIGKILL')
    await now.process.exited
    const after = await spare
    let answer = await asked
    const isCut = answer === null
    answer ??= await take(after, body)
    expect([run, answer?.status]).toEqual([run, 200])
    const { numbers, drafted } = CompanyModelTaken.parse(answer!.body)
    if (isCut) { cut++; if (drafted.added + drafted.updated === 0) whole++ }
    expect([run, numbers.length]).toEqual([run, 4 + run])
    expect([run, (await w.keys('&kind=number')).length]).toEqual([run, 4 + run])
  }
  console.log(`${cut} of ${KILLS} requests had no answer because of the kill, and ${whole} of them were in the map already`)
  expect(cut).toBeGreaterThan(KILLS / 4)
  expect((await w.keys()).length).toBe(3 + 4 + KILLS)
  expect((await w.entry((await w.keys('&kind=number')).find((key) => key.startsWith('number/turnover'))!)).content.title).toBe(`Turnover ${KILLS}`)
  expect(await w.models()).toMatchObject([{ name: 'Shop model', numbers: { taken: 4 + KILLS, left: 1 } }])
}, 600_000)
