#!/usr/bin/env bun
/**
 * Every kind of work on a bad day (RTM-2, #1558). A case stands at each place at which one can wait (`infra/agent-runtime/every-kind`), while
 * programs lose their power, stand still or are replaced in good order, the database goes away, and the business system refuses, says nothing
 * about what it did, breaks off or is slow. People press again when no answer comes, and an operator lets go again what failed. In the end each
 * case has to be as on a good day, and nothing is paid twice. The run with orders (`run.ts`) counts more, and knows one kind of work only.
 *
 *     bun run load:bad-day --groups 2                     a small one, 32 cases, 3 to 5 minutes
 *     bun run load:bad-day --groups 10 --seed 7           160 cases
 *
 * It needs a PostgreSQL on this machine, `AGENTS_LOAD_DATABASE_URL` or `TEST_DATABASE_URL`, and ends with 1 when something is wrong. The seed says
 * what happens and in which order; which work it meets depends on the machine.
 */
import { copyFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { OpenCases } from '../../../agent-runtime/every-kind/cases.ts'
import { type Loss, openCompany } from '../../../agent-runtime/every-kind/company.ts'
import { ALL_PLACES, everyKind } from '../../../agent-runtime/every-kind/package.ts'
import { Installation, ownDatabase } from '../installation.ts'
import { Door } from './door.ts'
import { chance } from './plan.ts'

export interface BadDayOptions {
  seed: number
  /** How many cases come to each place. */
  groups: number
  /** The time between two things that go wrong, in the middle. */
  paceMs?: number
  /** The share of the calls of the business system and of the model that go wrong. */
  share?: number
  log?: (line: string) => void
  /** A folder for the logs of the programs. */
  keepLogs?: string
}

export interface BadDay {
  cases: number
  /** What is not as on a good day, by case. */
  mistakes: Record<string, unknown>
  /** What the pages could not show afterwards. */
  unreadable: string[]
  /** What failed until an operator let it go again. */
  failures: string[]
  happened: Record<Trouble, number>
  lost: Record<Loss, number>
}

const TROUBLES = ['killed', 'stands_still', 'replaced', 'database_away'] as const
type Trouble = (typeof TROUBLES)[number]
const LOSSES = ['refused', 'not_told', 'broken_off', 'slow'] as const

export async function badDay({ seed, groups, paceMs = 2_500, share = 0.3, log = () => {}, keepLogs }: BadDayOptions): Promise<BadDay> {
  const happened: BadDay['happened'] = { killed: 0, stands_still: 0, replaced: 0, database_away: 0 }
  const lost: BadDay['lost'] = { refused: 0, not_told: 0, broken_off: 0, slow: 0 }
  let calls = 0
  let isOver = false
  const company = openCompany({
    lossOf: () => {
      const call = ++calls
      if (isOver || chance(seed, 'loss', call) >= share) return null
      const loss = LOSSES[Math.floor(chance(seed, 'kind of loss', call) * LOSSES.length)]!
      lost[loss]++
      return loss
    },
  })
  const door = await Door.before(ownDatabase())
  const connections = `      ledger: { kind: http, settings: { url: "${company.url}/ledger", sign_in: bearer }, secret: { env: LOAD_SYSTEM } }\n      own: { kind: worker }\n`
  const world = await Installation.open({ programs: 3, files: everyKind(ALL_PLACES), databaseAt: door.address, startsAgain: 1_000, around: { connections, modelUrl: `${company.url}/model/v1`, env: {} } })
  /** What goes on beside the troubles: a new program starts, or one stands still. */
  const beside: Array<Promise<unknown>> = []

  const happens = async (trouble: Trouble, n: number): Promise<void> => {
    const at = Math.floor(chance(seed, 'which', n) * world.programs.length)
    const long = chance(seed, 'how long', n)
    // somebody has to be there for the people
    if (trouble !== 'database_away' && world.programs.length < 2) return
    happened[trouble]++
    log(`${trouble}${trouble === 'database_away' ? '' : ` ${world.programs[at]!.address}`}`)
    switch (trouble) {
      case 'killed':
        await world.kill(at)
        beside.push(world.addProgram())
        return
      case 'replaced':
        beside.push(world.leave(at), world.addProgram())
        return
      case 'stands_still': {
        const { pid } = world.programs[at]!
        process.kill(pid, 'SIGSTOP')
        // up to 25 seconds: longer than the others wait before they take its runs
        beside.push(Bun.sleep(1_000 + long * 24_000).then(() => process.kill(pid, 'SIGCONT')).catch(() => {}))
        return
      }
      case 'database_away':
        await door.shutFor(300 + long * 5_700)
    }
  }
  const troubles = async (): Promise<void> => {
    for (let n = 1; ; n++) {
      await Bun.sleep(paceMs * (0.4 + 1.2 * chance(seed, 'when', n)))
      if (isOver) return
      await happens(TROUBLES[Math.floor(chance(seed, 'what', n) * TROUBLES.length)]!, n)
    }
  }

  const going = troubles()
  // its failure is told at the end, and not as one that nobody catches
  going.catch(() => {})
  try {
    const cases = new OpenCases(world, company, { isBadDay: true })
    await Promise.all(
      Array.from({ length: groups }, async (_, i) => {
        await Bun.sleep(i * 5_000)
        await cases.begin(`g${i}`, ALL_PLACES, 5 + 10 * i)
        await cases.finish([`g${i}`])
        log(`group ${i + 1} of ${groups} is over`)
      }),
    )
    await cases.finishTheLine()
    isOver = true
    await going
    await Promise.all(beside)
    return { cases: groups * ALL_PLACES.length, mistakes: await cases.mistakes(), unreadable: await cases.unreadable('the version that wrote it'), failures: cases.failures, happened, lost }
  } finally {
    isOver = true
    await going.catch(() => {})
    await Promise.allSettled(beside)
    if (keepLogs) for (const { logFile } of world.programs) copyFileSync(logFile, `${keepLogs}/${logFile.split('/').at(-1)}`)
    await world.close()
    await door.close()
    await company.stop()
  }
}

if (import.meta.main) {
  const { values } = parseArgs({ options: { seed: { type: 'string', default: '1' }, groups: { type: 'string', default: '2' }, pace: { type: 'string', default: '2500' }, share: { type: 'string', default: '0.3' }, logs: { type: 'string' } } })
  const day = await badDay({ seed: Number(values.seed), groups: Number(values.groups), paceMs: Number(values.pace), share: Number(values.share), log: (line) => console.log(new Date().toISOString().slice(11, 23), line), keepLogs: values.logs })
  console.log(JSON.stringify(day, null, 2))
  process.exit(Object.keys(day.mistakes).length + day.unreadable.length === 0 ? 0 : 1)
}
