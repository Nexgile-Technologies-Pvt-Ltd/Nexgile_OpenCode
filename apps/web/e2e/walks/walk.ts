/**
 * The frame of the long walks (LST-1, LST-2): one story through many parts of Cowork, step after step, with real machines. Each step names its task and, where
 * there is one, the time that it may take. A step whose part is not there yet is left out with that name, a step that takes too long is named, and the story
 * goes on, so that one run says everything. At the end the walk writes its page (page.ts) and fails when anything is not as it should be.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from '@playwright/test'
import { walkPage } from './page.ts'
import type { Left, WalkRound } from './steps.ts'

export class Walk {
  readonly rounds: WalkRound[] = []

  constructor(readonly title: string) {}

  private get round(): WalkRound {
    return this.rounds.at(-1)!
  }

  begin(): void {
    this.rounds.push({ steps: [], facts: [], left: null })
  }

  /** One step of the story. `during` may give its own time in milliseconds, when only a part of it counts. */
  async step<T>({ what, task, goalSeconds }: { what: string; task: string; goalSeconds?: number }, during: () => Promise<T>, timeOf?: (got: T) => number): Promise<T> {
    return test.step(`${task}: ${what}`, async () => {
      const from = performance.now()
      const got = await during()
      const ms = Math.round(timeOf ? timeOf(got) : performance.now() - from)
      this.round.steps.push({ what, task, ms, ...(goalSeconds === undefined ? {} : { goalMs: goalSeconds * 1_000 }) })
      console.log(`[walk] ${task} ${what}: ${(ms / 1_000).toFixed(1)} s${goalSeconds === undefined ? '' : ` (goal: under ${goalSeconds} s)`}`)
      return got
    })
  }

  /** A step whose part is not there, with the reason. */
  leaveOut({ what, task }: { what: string; task: string }, why: string): void {
    this.round.steps.push({ what, task, ms: null, leftOut: why })
  }

  /** A number beside the times: memory, disk. */
  fact(what: string, number: string): void {
    this.round.facts.push({ what, number })
    console.log(`[walk] ${what}: ${number}`)
  }

  counted(left: Left): void {
    this.round.left = left
  }

  /** Writes the page of the walk, with the numbers as JSON beside it, and answers where. */
  write(name: string): string {
    const folder = process.env.NEXGILE_E2E_PICTURES || test.info().outputPath()
    mkdirSync(folder, { recursive: true })
    const path = join(folder, `${name}.html`)
    writeFileSync(path, walkPage(this.title, this.rounds, new Date()))
    writeFileSync(join(folder, `${name}.json`), JSON.stringify(this.rounds, null, 2))
    return path
  }
}
