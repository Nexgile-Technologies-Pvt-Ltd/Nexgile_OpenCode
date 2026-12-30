/**
 * One Runtime of limits-in-runtimes.integration.ts in a process of its own, because the engine allows one in each. It has its own database, a made-up model
 * and one person who talks with an agent, and does what the test sends it.
 */
import { addPerson } from '../../../../../agent-runtime/src/__tests__/callers.ts'
import { helpdeskIn, HelpdeskWorld, Talker } from '../../../../../agent-runtime/src/__tests__/helpdesk.ts'
import { createInstallation } from '../../../../../agent-runtime/src/__tests__/test-program.ts'
import { readStudioCommand, studioCommand } from '../../../../../agent-runtime/src/studio-command.ts'

export type Asked =
  /** `patienceMs`: how long somebody waits in the line for a budget that has no room. */
  | { do: 'asks'; most: number; atOnce?: number; patienceMs?: number }
  | { do: 'counts' }
  | { do: 'ends' }
export interface Said {
  /** Questions that were answered, and what the last one that was not answered said. */
  asks: { answered: number; last: string | null; longestMs: number }
  /** Runs that began, those that are not over, and tokens of the models, as the database of the Runtime has them. */
  counts: { runs: number; waiting: number; tokens: number }
  ends: Record<never, never>
}

if (import.meta.main) {
  const [address, code] = process.argv.slice(2) as [string, string]
  const world = new HelpdeskWorld()
  const t = await createInstallation((text) => world.settings(text).replace('    features: [chat]\n', '    features: [budgets, chat, settings]\n').replace('https://studio.example.com', `${address}\n  orders: [rules]`))
  const program = await t.start({ fetch: world.fetch })
  await studioCommand(readStudioCommand(['pair', '--code', code])!, t.settings(), { out: () => {}, err: (text) => console.error(text) }, t.env)
  await helpdeskIn(program)
  const nora = new Talker(() => program, await addPerson(program, 'Nora', { finance: ['employee'] }))

  let longest = 0
  const ask = async (patienceMs: number): Promise<string | null> => {
    const took = await nora.begin('Good morning').catch((error: unknown) => String(error))
    if (typeof took === 'string') return took
    // others need less, and Studio gives this Runtime more in a moment: whoever asked waits for it
    const began = performance.now()
    for (;;) {
      const answer = await nora.answer(took, ['answered', 'failed', 'stopped', 'in_line'], 15_000)
      if (answer.state === 'answered') {
        longest = Math.max(longest, performance.now() - began)
        return null
      }
      if (performance.now() - began > (answer.waitsFor?.share === 'grows' ? 60_000 : patienceMs)) return JSON.stringify(answer)
      await Bun.sleep(100)
    }
  }
  const does: { [K in Asked['do']]: (asked: Extract<Asked, { do: K }>) => Promise<Said[K]> } = {
    async asks({ most, atOnce = 1, patienceMs = 0 }) {
      longest = 0
      let [answered, last] = [0, null as string | null]
      for (let n = 0; n < most && last === null; n += atOnce) {
        const all = await Promise.all(Array.from({ length: Math.min(atOnce, most - n) }, () => ask(patienceMs)))
        answered += all.filter((one) => one === null).length
        last = all.find((one) => one !== null) ?? null
      }
      return { answered, last, longestMs: Math.round(longest) }
    },
    async counts() {
      const [row] = await t.owner`select (select count(*)::int from runs where started_at is not null) as runs, (select count(*)::int from runs where ended_at is null) as waiting, (select coalesce(sum((u.usage ->> 'input')::int + (u.usage ->> 'output')::int + (u.usage ->> 'cacheRead')::int + (u.usage ->> 'cacheWrite')::int), 0)::int from (select details -> 'usage' as usage from run_events where details ? 'usage') u) as tokens`
      return row as Said['counts']
    },
    async ends() {
      await t.drop()
      await world.stop()
      return {}
    },
  }
  process.on('message', (asked: Asked & { id: number }) => {
    void (does[asked.do] as (one: Asked) => Promise<object>)(asked).then((said) => process.send!({ id: asked.id, said }), (error: unknown) => process.send!({ id: asked.id, error: String(error) }))
  })
  process.send!({ ready: true })
}
