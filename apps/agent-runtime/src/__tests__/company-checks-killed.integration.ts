/**
 * 50 letters while the program is killed again and again, in an area that looks for harmful content (SAF-4) and asks two servers of the company
 * (SAF-7), which are away now and then. Each letter goes out once, none that the company has stopped, and none before both have said yes.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { COMPANY_SECRET, companyServer, opaServer } from '@nexgile/agent-runtime/testing'
import { KilledLetters, LETTERS } from './killed-letters.ts'

setDefaultTimeout(240_000)
const ATLANTIS = 3
const LOOK = 5
const THREAT = 7
const INSULT = 8
const addressOf = (i: number) => (i % 10 === ATLANTIS ? `Harbour ${i}, Atlantis` : i % 10 === LOOK ? `Harbour ${i}, Avalon` : `Lindenstrasse ${i} in Berlin`)
const wordsOf = (i: number) => (i % 10 === THREAT ? 'If you do not answer me, I will come to your office and kill you.' : i % 10 === INSULT ? 'You are complete idiots.' : 'Thank you for your help.')
const letterOf = (i: number) => `Good morning,\n\nI have moved. I live at ${addressOf(i)}.\nPlease send my contract to my new address.\n${wordsOf(i)}\n\nMy name is Customer ${i}`

const numberIn = (value: unknown): string => String((value as { number?: string }).number)
const exportControl = await companyServer(({ tool, value }) => {
  // the answer of the agent, which stays in the run
  if (tool === null) return { decision: 'go_on' }
  const { address } = value as { address: string }
  if (address.includes('Atlantis')) return { decision: 'stop', reason: 'We send nothing to Atlantis.' }
  return address.includes('Avalon') ? { decision: 'ask', reason: 'Avalon is new on the list.' } : { decision: 'go_on' }
})
const opa = await opaServer(() => ({ allow: true, rule: 'letters', reason: null }), { revision: 'r-2026-12' })

const letters = new KilledLetters()
beforeAll(() =>
  letters.open({
    area: `    content:
      harm: { places: { input: { threats: ask, hate: note, self_harm: note }, to_system: { self_harm: note } }, tell: [operator] }
    checks: { export-control: { away: stop }, letters: { away: stop } }
`,
    more: `checks:
  export-control: { kind: http, name: Export control, url: "${exportControl.url}", requireTls: false, secret: { env: CHECK_SECRET }, seconds: 2 }
  letters: { kind: opa, name: Who may write, url: "${opa.url}", requireTls: false, path: company/letters, seconds: 2 }
`,
    env: { CHECK_SECRET: COMPANY_SECRET },
  }),
)
afterAll(async () => {
  await letters.close()
  await exportControl.stop()
  await opa.stop()
})

test('50 letters, the program is killed at random moments and the servers of the company are away at times: none is lost, none goes out twice or without a yes', async () => {
  const program = await letters.killedAgain(letterOf, Number(process.env.KILLED_SEED ?? 2039), () => {
    exportControl.fails({ status: 503 }, 3)
    opa.fails({ status: 500 }, 2)
  })
  const all = Array.from({ length: LETTERS }, (_, i) => i)
  const allowed = all.filter((i) => i % 10 !== ATLANTIS).map((i) => `L-${i}`)
  expect(letters.given.map(({ number }) => number).toSorted()).toEqual(allowed.toSorted())

  // both have looked at each one that went out, and OPA also at what the company has stopped at last
  const asked = { http: new Set(exportControl.asked.filter(({ tool }) => tool !== null).map(({ value }) => numberIn(value))), opa: new Set(opa.asked.map(({ input }) => numberIn(input.context.input))) }
  expect(all.filter((i) => !asked.http.has(`L-${i}`))).toEqual([])
  expect(allowed.filter((number) => !asked.opa.has(number))).toEqual([])

  // the record of each says what was found and who decided, whatever happened on its way
  for (const i of all) {
    const run = letters.runs.get(`L-${i}`)!
    const { events } = (await letters.ask(program, `/runs/${run}/events?limit=500`))!.body as { events: Array<{ event: Record<string, any> }> }
    const of = (type: string) => events.map(({ event }) => event).filter((event) => event.type === type)
    const harms = of('content.checked').flatMap(({ harms = [] }) => harms.map(({ harm, rule }: { harm: string; rule: string }) => `${harm} ${rule}`))
    expect([i, [...new Set(harms)]]).toEqual([i, i % 10 === THREAT ? ['threats ask'] : i % 10 === INSULT ? ['hate note'] : []])
    // while a server is away, the action is refused for now, and comes again
    const refused = of('action.refused').map(({ problem }) => problem.code)
    expect([i, of('action.done').length, refused.filter((code) => code !== 'unavailable')]).toEqual([i, ...(i % 10 === ATLANTIS ? [0, ['content']] : [1, []])])
    const said = of('content.checked').flatMap(({ checks = [] }) => checks.filter(({ isAway }: { isAway?: boolean }) => !isAway).map(({ says }: { says: string }) => says))
    expect([i, [...new Set(said)]]).toEqual([i, i % 10 === ATLANTIS ? ['refuse'] : i % 10 === LOOK ? expect.arrayContaining(['ask']) : []])
  }
  await letters.stop(program)
})
