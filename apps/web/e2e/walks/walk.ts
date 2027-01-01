/**
 * The frame of the long walks (LST-1, LST-2): one story through many parts of Cowork, step after step, with real machines. Each step names its task and, where
 * there is one, the time that it may take. A step whose part is not there yet is left out with that name, a step that takes too long is named, and the story
 * goes on, so that one run says everything. At the end the walk writes its page (page.ts) and fails when anything is not as it should be.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, type Page } from '@playwright/test'
import { walkPage } from './page.ts'
import type { Left, WalkRound, WalkTry } from './steps.ts'

export class Walk {
  readonly rounds: WalkRound[] = []
  readonly tried: WalkTry[] = []
  readonly pictures: Array<{ what: string; file: string }> = []

  /** `spent`: what the models cost so far, in US dollars. With it each step says what it cost. */
  constructor(readonly title: string, private readonly spent?: () => number) {}

  private get round(): WalkRound {
    return this.rounds.at(-1)!
  }

  /** A round begins. `name`: what is different in this one. */
  begin(name?: string): void {
    this.rounds.push({ ...(name === undefined ? {} : { name }), steps: [], facts: [], left: null })
  }

  /** One step of the story. `during` may give its own time in milliseconds, when only a part of it counts. */
  async step<T>({ what, task, goalSeconds }: { what: string; task: string; goalSeconds?: number }, during: () => Promise<T>, timeOf?: (got: T) => number): Promise<T> {
    return test.step(`${task}: ${what}`, async () => {
      const [from, before] = [performance.now(), this.spent?.() ?? 0]
      const got = await during()
      const ms = Math.round(timeOf ? timeOf(got) : performance.now() - from)
      this.round.steps.push({ what, task, ms, ...(goalSeconds === undefined ? {} : { goalMs: goalSeconds * 1_000 }), ...(this.spent ? { usd: this.spent() - before } : {}) })
      console.log(`[walk] ${task} ${what}: ${(ms / 1_000).toFixed(1)} s${goalSeconds === undefined ? '' : ` (goal: under ${goalSeconds} s)`}`)
      return got
    })
  }

  /** Something more that has to end right, beside the rounds. When it does not, the page says why, and the walk goes on. */
  async also({ what, task }: { what: string; task: string }, during: () => Promise<void>, whenWrong: () => Promise<void> = async () => {}): Promise<void> {
    await test.step(`${task}: ${what}`, async () => {
      const from = performance.now()
      const wrong = await during().then(() => undefined, (error: unknown) => (error instanceof Error ? error.message : String(error)).replace(/\u001B\[\d+m/g, '').slice(0, 1_500))
      const ms = Math.round(performance.now() - from)
      this.tried.push({ what, task, ms, ...(wrong === undefined ? {} : { wrong }) })
      console.log(`[walk] ${task} ${what}: ${(ms / 1_000).toFixed(1)} s, ${wrong === undefined ? 'ok' : `not ok: ${wrong}`}`)
      if (wrong !== undefined) await whenWrong()
    })
  }

  /** What somebody has in front of them, for the page. One of each name is kept. */
  async picture(what: string, page: Page): Promise<void> {
    if (this.pictures.some(one => one.what === what)) return
    const file = `${this.title} ${what}`.toLowerCase().replace(/[^a-z0-9]+/g, '-').concat('.jpg')
    await page.screenshot({ path: join(this.folder(), file), type: 'jpeg', quality: 70 })
    this.pictures.push({ what, file })
  }

  private folder(): string {
    const folder = process.env.NEXGILE_E2E_PICTURES || test.info().outputPath()
    mkdirSync(folder, { recursive: true })
    return folder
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
    const folder = this.folder()
    const path = join(folder, `${name}.html`)
    writeFileSync(path, walkPage(this.title, this.rounds, new Date(), this))
    writeFileSync(join(folder, `${name}.json`), JSON.stringify({ rounds: this.rounds, tried: this.tried }, null, 2))
    return path
  }
}
