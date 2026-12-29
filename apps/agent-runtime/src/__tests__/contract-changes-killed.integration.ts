/**
 * Runs that fetch a file and put one into three systems, in two copies of the real program that are killed again and again (FIL-5): SharePoint and
 * ServiceNow have no key that makes a call harmless when it is sent twice, and neither has a server over SFTP. Nothing is lost and nothing is there
 * twice. `KILLS=50 RUNS=50` say how much.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { sha256 } from '@nexgile/agent-runtime/store'
import { pdfFile } from '@nexgile/agent-runtime/testing'
import { ChangesDesk, ticket } from './changes-desk.ts'
import { killProcess } from './own-process.ts'

const KILLS = Number(process.env.KILLS ?? 6)
const RUNS = Number(process.env.RUNS ?? 10)
setDefaultTimeout(180_000 + KILLS * 15_000)

let desk: ChangesDesk
beforeAll(async () => {
  desk = await ChangesDesk.open({ tickets: RUNS })
  expect(await desk.activate()).toBeNull()
  await desk.connect(desk.mia, 'mia')
  await desk.inTwoCopies()
})
afterAll(() => desk?.close())

test(`two copies are killed ${KILLS} times while ${RUNS} runs fetch and put their files: each file is in each place once, with its own bytes`, async () => {
  let falls = 0
  let isOver = false
  const falling = [0, 1].map(async (which) => {
    await Bun.sleep(400 + which * 700)
    while (!isOver && falls < KILLS) {
      falls++
      await killProcess(desk.copies[which]!)
      desk.copies[which] = await desk.oneMore()
      await Bun.sleep(200 + Math.random() * 2_500)
    }
  })
  const papers = Array.from({ length: RUNS }, (_, n) => pdfFile([{ lines: [`Supplier ${n} delivers for ${n} EUR.`] }]))
  await Promise.all(papers.map((bytes, n) => desk.put(`Contracts/Supplier ${n}/Contract.pdf`, bytes)))
  const runs = await Promise.all(papers.map(async (bytes, n) => {
    await Bun.sleep(Math.random() * KILLS * 900)
    const runId = await desk.begin(`Supplier ${n}`, bytes, { ticket: ticket(n + 1), folder: 'Comparisons' })
    return { runId, ...(await desk.toTheEnd(runId)) }
  }))
  await Promise.all(falling)
  isOver = true
  expect(falls).toBeGreaterThanOrEqual(KILLS)
  const bad = runs.filter(({ state }) => state !== 'done')
  expect(await Promise.all(bad.map(async ({ runId, state }) => [state, await desk.whyFailed(runId)]))).toEqual([])

  const written = new Map<string, string>()
  for (const { runId } of runs) for (const { type, name, digest } of await desk.events(runId)) if (type === 'file.written') written.set(name, digest)
  const named = papers.map((_, n) => `Comparison Supplier ${n}.docx`).sort()
  const there = [...desk.inSharePoint().values()].filter(({ name }) => name.startsWith('Comparison'))
  expect(there.map(({ name }) => name).sort()).toEqual(named)
  expect(there.filter(({ name, sha256 }) => written.get(name) !== sha256)).toEqual([])
  expect(desk.atTicket().map(({ name }) => name).sort()).toEqual(named)
  expect(desk.atTicket().filter(({ name, sha256 }) => written.get(name) !== sha256)).toEqual([])
  // over SFTP nothing half is left either
  expect(desk.sftp.files().filter(({ path }) => path.includes('/archive/')).map(({ path }) => path.split('/').pop()).sort()).toEqual(papers.map((_, n) => `Supplier ${n}.pdf`).sort())
  for (const [n, bytes] of papers.entries()) expect(sha256(desk.inArchive(`Supplier ${n}.pdf`)!)).toBe(sha256(bytes))
})
