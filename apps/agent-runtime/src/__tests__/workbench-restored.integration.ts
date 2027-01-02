/**
 * The database comes back from a copy while agents work on workbenches (TOL-4, FIN-5). The boxes are outside of it and went on, and the site knows what was
 * sent since. An operator looks before a command can send something again, and nobody has to look for a command that reaches nothing.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { filesOfDelivery, zipOf } from '../../../../infra/dev/made-up-data-clerk.ts'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { DeliveryDesk, deliveriesWith, deliveryFilesWith, deliveryIn, hasOwnBenches, shell } from './delivery-desk.ts'
import { FromACopy } from './from-a-copy.ts'
import type { Heard } from './helpdesk.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(240_000)
const NETWORK = '      network:\n        connection: computers\n'

describe.skipIf(!hasOwnBenches)('workbenches after the database came back from a copy', () => {
  let desk: DeliveryDesk
  let t: TestInstallation
  let program: Program
  let olga: TestCaller
  const start = async (): Promise<Program> => (program = await t.start({ fetch: desk.world.fetch, env: t.env, benches: desk.benches.keeper, clock: copy.clock }))
  const copy = new FromACopy(() => ({ t, program }), start)
  const runs = deliveriesWith(() => program, () => olga)
  beforeAll(async () => {
    desk = DeliveryDesk.open()
    t = await createInstallation(desk.settings())
    await start()
    olga = await addPerson(program, 'Olga', { finance: ['operator'] })
  })
  afterAll(async () => {
    await t?.drop()
    await copy.drop()
    await desk?.stop()
  })

  /** Three commands. Before the last one the agent waits for as long as the test wants. */
  let isHeld = true
  const nameIn = ({ asked }: Heard): string => /(few-[a-z])\.zip/.exec(asked.join('\n'))![1]!
  const heardOf = new Map<string, string[]>()
  const begin = async (name: string): Promise<string> => runs.start({ number: name, archive: await runs.give(`${name}.zip`, zipOf(filesOfDelivery(3, {}))) })
  const sentOf = (name: string): string[] => desk.sent.filter((one) => one.startsWith(`POST /${name} `)).map((one) => one.split(' ')[2]!)
  const plays = (steps: number) => desk.clerk(async (heard) => {
    const name = nameIn(heard)
    heardOf.set(name, heard.answers)
    const nth = heard.answers.length
    while (isHeld && nth === 2) await Bun.sleep(20)
    const file = /file-[0-9a-f-]+/.exec(heard.asked.join('\n'))![0]
    return nth < steps ? shell(`echo ${nth + 1} >> lines.txt; curl -ksS -d ${nth + 1} ${desk.site}/${name} 2>&1; cat lines.txt`) : JSON.stringify({ files: 3, repaired: 0, table: file, script: file })
  })
  const answers = async (run: string, answer: 'do_it' | 'it_happened' | 'leave_it', where: string): Promise<any> => {
    let found: any
    await until('an operator is asked', async () => (found = (await call(program, olga, 'GET', '/api/v1/areas/finance/inbox')).body.entries.find((one: any) => one.kind === 'question' && one.run === run)) !== undefined, 60_000)
    expect((await call(program, olga, 'POST', `/api/v1/areas/finance/questions/${found.id}/answer`, { answer: { answer, where } })).body).toMatchObject({ outcome: 'taken' })
    return (await call(program, olga, 'GET', `/api/v1/areas/finance/questions/${found.id}`)).body
  }

  test('nothing is sent again before an operator has looked: each of the three words holds for the rest of the step', async () => {
    await deliveryIn(program, deliveryFilesWith([NETWORK, `${NETWORK}        sites: [files.example.test]\n`]))
    plays(4)
    const all = ['few-a', 'few-b', 'few-c']
    const [a, b, c] = await Promise.all(all.map(begin))
    await until('two commands each', () => all.every((name) => sentOf(name).length === 2))
    await until('they are in the record', async () => (await Promise.all([a, b, c].map((run) => runs.acts(run!)))).every((acts) => acts.length === 2))
    const bringBack = await copy.backUp()
    isHeld = false
    for (const run of [a, b, c]) expect((await runs.ended(run!)).state).toBe('done')
    expect(all.map(sentOf)).toEqual(Array(3).fill(['1', '2', '3', '4']))
    await bringBack()
    await copy.signsIn(olga)

    await until('an operator is asked about each of them', async () => {
      const { entries } = (await call(program, olga, 'GET', '/api/v1/areas/finance/inbox')).body
      return [a, b, c].every((run) => entries.some((one: any) => one.kind === 'question' && one.run === run))
    }, 60_000)
    expect([sentOf('few-a').length, sentOf('few-b').length, sentOf('few-c').length]).toEqual([4, 4, 4])
    const asked = await answers(a!, 'it_happened', 'All four stand in the list of the site.')
    expect(asked).toMatchObject({ title: 'Was "Repair the files: commands that can send something" done before the restore?', text: expect.stringContaining('files.example.test') })
    await answers(b!, 'leave_it', 'They have it from a letter.')
    expect(sentOf('few-c')).toHaveLength(4)
    await answers(c!, 'do_it', 'The site has lost it, too.')
    for (const run of [a, b, c]) expect((await runs.ended(run!)).state).toBe('done')

    // the first command after it is not run and the agent reads what the operator found. It goes on in the folder of the copy
    expect(heardOf.get('few-a')![2]).toMatch(/An operator has looked\..*\nThey wrote:\n<(data-\w+) source="the operator">\nAll four stand in the list of the site\.\n<\/\1>/)
    expect(heardOf.get('few-a')![3]).toContain('\n1\n2\n4\n')
    expect(heardOf.get('few-b')!.slice(2)).toEqual(Array(2).fill(expect.stringContaining('nothing of this step is to be sent now')))
    expect(heardOf.get('few-c')![3]).toContain('\n1\n2\n3\n4\n')
    expect([sentOf('few-a'), sentOf('few-b'), sentOf('few-c')]).toEqual([['1', '2', '3', '4', '4'], ['1', '2', '3', '4'], ['1', '2', '3', '4', '3', '4']])
    for (const run of [a, b, c]) expect(await runs.events(run!, 'question.asked')).toHaveLength(1)
    await desk.benches.gone()
  })

  test('commands that reach nothing need no operator: they run again in the folder of the copy', async () => {
    await deliveryIn(program)
    isHeld = true
    plays(3)
    const run = await begin('few-d')
    await until('two commands', async () => (await runs.bench(run))?.acts === 2)
    const bringBack = await copy.backUp()
    isHeld = false
    expect((await runs.ended(run)).state).toBe('done')
    await bringBack()
    await copy.signsIn(olga)
    expect((await runs.ended(run)).state).toBe('done')
    expect(heardOf.get('few-d')![2]).toContain('\n1\n2\n3\n')
    expect(await runs.events(run, 'question.asked')).toEqual([])
    await desk.benches.gone()
  })
})
