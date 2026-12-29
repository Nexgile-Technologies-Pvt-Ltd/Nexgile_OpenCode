/** A judge that counts the sentences with a source (SAF-5, QUA-2) looks at a real conversation: what counts as a source of the second answer. */
import { expect, setDefaultTimeout, test } from 'bun:test'
import { asksForSources, verdictsFor } from '@nexgile/agent-runtime/testing'
import { addPerson, call } from './callers.ts'
import { helpdeskFiles, HelpdeskWorld, helpdeskIn, Talker } from './helpdesk.ts'
import { MovedClock, morningAfter, peopleOf, QualityWorld } from './quality-world.ts'
import { createInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)

test('how many sentences rest on a source: what the person said, what this answer read and on what an earlier one rested. What the agent said before is none', async () => {
  const [desk, judges] = [new HelpdeskWorld(), new QualityWorld()]
  const asked: string[] = []
  const KNOWS = { 'INV-1 is paid': 'status: paid', 'Your name': 'I am Jonas', 'We send': null, 'As I said': null }
  judges.judge.script = ({ asked: [text] }) => (asked.push(text!), { says: verdictsFor(text!, KNOWS) })
  const other = await createInstallation((text) => desk.settings(text)
    .replace('features: [chat]', 'features: [chat, quality, answer_sources]')
    .replace('    connections:\n      ledgerly:', '    quality: { help: { package: helpdesk, agent: refunds, judges: [{ ready: rests-on-sources, version: 2 }], percent: 100, atMost: 50, money: "5.00", warnUnder: 4 } }\n    connections:\n      ledgerly:')
    .replace('  connections:\n    own:', `  connections:\n    judges: { kind: openai-compatible, address: "${judges.judge.url}", key: none }\n    own:`)
    .replace('    finance: { main:', '    finance: { judge: { connection: judges, model: made-up-judge, prices: { input: "1.00", output: "2.00" } }, main:'))
  try {
    const clock = new MovedClock(Date.parse('2027-02-01T09:00:00Z') - Date.now())
    const program = await other.start({ clock, fetch: desk.fetch, qualityTimes: { everyMs: 25 } })
    const people = await peopleOf(program)
    const jonas = await addPerson(program, 'Jonas', { finance: ['employee'] }, { endsAt: new Date('2027-06-01') })
    const files = helpdeskFiles()
    files.delete('tests/a-talk-about-a-refund.yaml')
    files.set('agents/refunds.yaml', new TextEncoder().encode(`${new TextDecoder().decode(files.get('agents/refunds.yaml'))}\nsources: { every_sentence: true, below: say_so }\n`))
    await helpdeskIn(program, { signedAt: new Date('2027-01-31'), files })
    desk.script = ({ told, asked, answers }) => {
      if (asksForSources(told)) return verdictsFor(asked[0]!, KNOWS)
      if (asked.length > 1) return 'INV-1 is paid. As I said, a voucher is on its way. Your name is Jonas.'
      return answers.length === 0 ? { tool: 'get-invoice', input: { invoiceId: 'INV-1' } } : 'INV-1 is paid. We send you a voucher.'
    }
    const talker = new Talker(() => program, jonas)
    const first = await talker.begin('I am Jonas. Is INV-1 paid?')
    expect(await talker.answer(first)).toMatchObject({ state: 'answered' })
    const second = await talker.send(first, 'Really?')
    expect(await talker.answer(second)).toMatchObject({ state: 'answered' })
    await until('both runs are over', async () => (await other.owner`select 1 from runs where ended_at is null`).length === 0)
    clock.goTo(morningAfter(clock.now()))
    await until('both answers are judged', async () => ((await other.owner`select count(*)::int as n from quality_runs where state <> 'waits'`) as [{ n: number }])[0].n === 2)
    const { body: { runs } } = await call(program, people.olga, 'GET', '/api/v1/areas/finance/quality/runs')
    expect(runs.map(({ run, judges: [judge] }: any) => [run === first.run ? 'first' : 'second', judge.result]).sort()).toEqual([['first', 50], ['second', 67]])
    const later = asked.find((text) => text.includes('Really?'))!
    // what it said before stands among the sentences alone, and not among the sources
    expect([later.includes('We send you a voucher.'), later.includes('read for earlier answers')]).toEqual([false, true])
  } finally {
    await other.drop()
    await Promise.all([desk.stop(), judges.stop()])
  }
})
