/** Each change of the made-up Microsoft 365 is done once, wherever its line breaks: the same answer and the same state as without a break. */
import { expect, test } from 'bun:test'
import type { JsonObject } from '../../../../contracts/index.ts'
import type { microsoftWorld } from './microsoft-world.ts'

type World = ReturnType<typeof microsoftWorld>
/** `setUp` makes what the action needs, and gives its input. `more`: what the state does not show, such as who may open something. */
export type OnceCase = readonly [action: string, what: string, setUp: () => Promise<JsonObject>, more?: (output: any, input: any) => Promise<unknown>]
const PARTS = ['mailboxes', 'mail_to_outside', 'drives', 'sites', 'thrown_away', 'lists', 'pages'] as const
/** What is another one with each run: numbers get their place in the text, times go away. */
function plain(value: unknown): unknown {
  const seen = new Map<string, string>()
  const text = JSON.stringify(value)
    .replaceAll(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z/g, 'TIME')
    .replaceAll(/[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}|AA[Mk][\w=-]{20,}|AAQ[\w=-]{20,}|01[A-Z\d]{32}/gi, (id) => {
      if (!seen.has(id)) seen.set(id, `<${seen.size + 1}>`)
      return seen.get(id)!
    })
  return JSON.parse(text)
}

export function onceEach(w: World, cases: readonly OnceCase[], pause = 0): void {
  for (const [action, what, setUp, more] of cases) {
    test(`${action}: ${what}`, async () => {
      let input: JsonObject = {}
      const looks = async (output: any) => {
        const state = w.state() as any
        // a draft that a broken try has left behind lies among the deleted mails
        const mailboxes = Object.fromEntries(Object.entries<any>(state.mailboxes).map(([key, { deleteditems: gone, ...box }]) => [key, { ...box, gone: (gone ?? []).filter((one: any) => !one.draft) }]))
        return plain({ output, state: { ...Object.fromEntries(PARTS.map((part) => [part, state[part]])), mailboxes }, more: await more?.(output, input) })
      }
      input = await setUp()
      const right = await looks((await w.done(action, input)).output)
      await w.broken(action, async () => (input = await setUp()), async (output, where) => { expect({ where, ...(await looks(output) as object) }).toEqual({ where, ...(right as object) }) }, pause)
    }, 60_000)
  }
}
