/**
 * Wishes of somebody who knows only the guides (`guide-reader.ts`), several at a time: each on a page of its own, and whether it is there afterwards is asked of the
 * product, not of the model. `WISH=budget,role` tries some of them, `SHOTS=<folder>` keeps the last page of each, `STEPS=1` prints each step.
 */
import type { BrowserContext, Page } from '@playwright/test'
import { expect, type RealModel } from './fixtures.ts'
import { withTheGuides } from './guide-reader.ts'

const AT_ONCE = 3

export interface TriedWish {
  name: string
  /** The number of its gap in the plan #2293. */
  gap: number
  says: string
  /** It changes the app for the person who wishes it: after all others. */
  last?: boolean
  /** Null when what was wished for is there, else what was found. `answer`: what the model said at the end; `page`: where it stood then. */
  missing(now: { answer: string; page: Page }): Promise<unknown>
}
export const unless = (is: boolean, found: unknown): unknown => (is ? null : found)

/** Each wish on a page of its own, `AT_ONCE` at a time, those for the end one after the other. */
export async function tryAll(context: BrowserContext, path: string, realModel: RealModel, wishes: readonly TriedWish[]): Promise<void> {
  const model = { baseUrl: realModel.proxy.baseUrl, model: realModel.upstreamModel }
  const notThere: string[] = []
  let waiting = wishes.filter(({ last }) => !last)
  const one = async (): Promise<void> => {
    for (let wish = waiting.shift(); wish; wish = waiting.shift()) {
      const own = await context.newPage()
      await own.goto(path)
      const reading = await withTheGuides(own, model, wish.says)
      if (process.env.SHOTS) await own.screenshot({ path: `${process.env.SHOTS}/wish-${wish.name}.png` })
      const missing = await wish.missing({ answer: reading.done ?? '', page: own }).catch((error: Error) => error.message)
      if (missing !== null) notThere.push(wish.name)
      const lines = [
        `[guides] ${wish.gap} ${wish.name}: ${missing === null ? 'is there' : `NOT THERE: ${JSON.stringify(missing).slice(0, 700)}`}`,
        `  ${reading.done ?? `stuck: ${reading.stuck}`}`,
        `  ${reading.steps.length} steps, guides: ${reading.guides.join(', ')}`,
        ...reading.notes.map((note) => `  NOTE ${note}`),
        ...(process.env.STEPS ? reading.steps.map((step) => `    ${step}`) : []),
      ]
      console.log(lines.join('\n'))
      await own.close()
    }
  }
  await Promise.all(Array.from({ length: AT_ONCE }, one))
  waiting = wishes.filter(({ last }) => last)
  await one()
  const used = { input: 0, cached: 0, output: 0 }
  for (const { usage } of realModel.proxy.responses) for (const part of ['input', 'cached', 'output'] as const) used[part] += usage?.[part] ?? 0
  console.log(`[guides] ${realModel.upstreamModel}, ${realModel.proxy.responses.length} calls, ${used.input} tokens in (${used.cached} from the cache), ${used.output} out`)
  expect(notThere).toEqual([])
}
/** All of them, or those that `WISH=budget,role` names. */
export const chosenOf = <T,>(wishes: Record<string, T>): Array<[string, T]> => Object.entries(wishes).filter(([name]) => !process.env.WISH || process.env.WISH.split(',').includes(name))
