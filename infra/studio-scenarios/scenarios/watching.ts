/** What an area does, what it costs, and when it begins: runs, marks, budgets and schedules (docs/agents/observe.md, budgets.md, schedules.md). */
import { bench, invoice, PACKAGE, ref } from '../bench.ts'
import { at, atWorkWith, employee, FINANCE, head, lead, parts, until } from '../parts.ts'
import { runToEnd } from '../runtime.ts'
import { must, same, short, type Kind, type Priority, type Scenario } from '../scenario.ts'
import { atTheEnd, type TextFile } from '../studio.ts'

const row = (id: string, kind: Kind, priority: Priority, title: string, steps: string, expected: string, run: () => Promise<string>, needs = parts('runs', 'settings')): Scenario => ({ id, area: 'watching', kind, priority, title, steps, expected, run, needs })

/** The work of the scenarios, once for all of them. */
let atWork: Promise<string> | undefined
const work = () => (atWork ??= atWorkWith(bench()))
interface Begun { runId: string; isNew: boolean }
const begin = async (workflow: string, input: Record<string, unknown>) => (await head()).ask<Begun>(at(`/workflows/${workflow}/runs`), { method: 'POST', body: { input } })
const ended = async (workflow: string, input: Record<string, unknown>) => {
  await work()
  const { status, body, text } = await begin(workflow, input)
  must(status === 201, `${workflow}: ${status} ${short(text)}`)
  return runToEnd(FINANCE, body.runId, 60_000, head())
}
/** A package with one piece of work that needs no system, under a name of its own, so that its budget is nobody else's. */
const counter = (name: string): TextFile[] => [
  { path: 'agent-package.yaml', content: `format: nexgile.agents/v1\nname: ${name}\nversion: "0.1.0"\ntitle: Work for one scenario\ndescription: It waits for a second.\nowner: role:finance-head\n` },
  { path: `workflows/${name}.yaml`, content: `id: ${name}\ntitle: Wait a second\ntime_zone: Europe/Berlin\ncase: { key: "\${input.ref}" }\ntriggers: [{ id: by-hand, kind: manual }]\ninput: { type: object, properties: { ref: { type: string, minLength: 1, maxLength: 80 } }, required: [ref] }\nsteps:\n  - { id: rest, title: A second, kind: wait, for: 1s }\ndeadline: 1h\n` },
]

const scenarios: Scenario[] = [
  row('WAT-001', 'Function', 'P0', 'One run is found among many', 'Let three cases run, one of which waits. Look for one by its number, for those that wait, and for those of a tag that was given to one. Look for the first as somebody who has nothing to do with it.', 'Each question gives exactly the runs that it asks for. Whoever has nothing to do with a run does not find it, and cannot open it.', async () => {
    const by = await head(), [one, two, three] = [ref('w'), ref('w'), ref('w')], id = await invoice()
    const first = await ended('look', { ref: one, invoiceId: id }), second = await ended('look', { ref: two, invoiceId: id })
    const third = await begin('waiter', { ref: three })
    same([first.state, second.state, third.status], ['done', 'done', 201], 'the three cases')
    const find = async (query: Record<string, string>) => (await by.take<{ runs: Array<{ id: string; caseKey: string }> }>(at(`/runs?${new URLSearchParams({ limit: '50', ...query })}`))).runs.map(({ id }) => id)
    same(await until('the case by its number', async () => { const found = await find({ search: one }); return found.length > 0 && found }, 15), [first.id], 'by its number')
    await until('the third to wait', async () => (await find({ state: 'waiting' })).includes(third.body.runId), 20)
    const tag = `scenario-${one}`
    const tagged = await by.ask(at(`/runs/${second.id}/tags`), { method: 'POST', body: { add: [tag] } })
    must(tagged.status < 300, `the tag: ${tagged.status} ${short(tagged.text)}`)
    same(await find({ tag }), [second.id], 'by its tag')
    const other = await employee(), list = await other.ask(at(`/runs?limit=50&search=${one}`)), page = await other.ask(at(`/runs/${first.id}`))
    must(!list.text.includes(first.id) && (page.status === 403 || page.status === 404), `an employee: ${short(list.text)}, ${page.status}`)
    await by.ask(at(`/runs/${third.body.runId}/cancel`), { method: 'POST', body: { reason: 'The scenario is over' } })
    return `one each by number, state and tag; an employee finds none, and the run itself is ${page.status}`
  }),
  row('WAT-002', 'Boundary', 'P0', 'A budget is used up, and an administrator gives more', 'Give a package two runs a day. Start three cases, give one more with a reason, and start two again.', 'The third is refused with a sentence that says until when, and nothing of it is there. After the gift exactly one more begins.', async () => {
    const name = `scenario-count-${Date.now().toString(36)}`, by = await lead()
    await atWorkWith(counter(name))
    const setting = at(`/settings/budgets.${name}`)
    const made = await by.ask<{ number: number }>(setting, { method: 'PUT', body: { value: { for: 'package', package: name, per: 'day', runs: 2, atEnd: 'refuse' }, replaces: null, reason: 'A scenario' } })
    must(made.status === 200, `the budget: ${made.status} ${short(made.text)}`)
    atTheEnd(() => by.ask(setting, { method: 'PUT', body: { value: null, replaces: made.body.number, reason: 'The scenario is over' } }))
    await Bun.sleep(5_500)
    const start = () => begin(name, { ref: ref('b') })
    const firsts = [await start(), await start(), await start()]
    same(firsts.map(({ status }) => status), [201, 201, 429], 'three cases')
    const { error } = firsts[2]!.body as unknown as { error: { reason: string; message: string } }
    same(error.reason, 'budget_over', 'why')
    const { budgets } = await by.take<{ budgets: Array<{ id: string; end: string; all: { limit: string } }> }>(at('/budgets'))
    const mine = budgets.find(({ id }) => id === name)!
    const gift = { method: 'POST', body: { amount: '1', reason: 'One more for the scenario', limit: mine.all.limit, until: mine.end } }
    must((await (await employee()).ask(at(`/budgets/${name}/more`), gift)).status === 403, 'an employee can give more')
    const given = await by.ask(at(`/budgets/${name}/more`), gift)
    must(given.status === 200, `giving more: ${given.status} ${short(given.text)}`)
    same([(await start()).status, (await start()).status], [201, 429], 'after one more')
    return error.message
  }, parts('budgets', 'settings')),
  row('WAT-003', 'Function', 'P1', 'A run is marked as wrong, and the mark is taken back', 'Mark a run that is over as wrong, with a sentence why. Look at it as somebody else, and take the mark back. Mark one that is not there.', 'The mark stands at the run with its sentence, also for the other person. Afterwards it is gone. A run that is not there is 404.', async () => {
    const by = await lead(), other = await head(), done = await ended('look', { ref: ref('m'), invoiceId: await invoice() }), why = 'The invoice was another one'
    const marked = await by.ask(at(`/runs/${done.id}/mark`), { method: 'PUT', body: { good: false, why } })
    must(marked.status < 300, `the mark: ${marked.status} ${short(marked.text)}`)
    const read = async () => (await other.ask(at(`/runs/${done.id}/quality`))).text
    must((await read()).includes(why), `the mark is not there: ${short(await read())}`)
    must((await by.ask(at(`/runs/${done.id}/mark`), { method: 'DELETE' })).status < 300, 'taking it back')
    must(!(await read()).includes(why), 'the mark is still there')
    const none = await by.ask(at(`/runs/${crypto.randomUUID()}/mark`), { method: 'PUT', body: { good: true } })
    same(none.status, 404, 'a run that is not there')
    return 'there with its sentence, then gone; 404 for a run that is not there'
  }, parts('quality', 'runs')),
  row('WAT-004', 'Boundary', 'P0', 'A schedule that an administrator makes, also in the nights when the clocks change', 'Look at what a schedule for 2:30 on the last Sunday of March and of October would do, at one for working days in Berlin, and at one for 25 o\'clock. Save one, start it now, pause it, and take it away.', 'On the day when 2:30 is not there it starts at 3:30, and in October once. New Year is left out by its name. 25 o\'clock says what is possible. The start now makes a run, also while it is paused.', async () => {
    await work()
    const by = await lead(), name = `${PACKAGE}_waiter__${crypto.randomUUID().slice(0, 8)}`, setting = at(`/settings/schedules.${name}`)
    interface Next { problems: Array<{ message: string }>; next: Array<{ at: string; leftOut: { holiday: { en: string } | null } | null }> }
    const looked = (more: Record<string, unknown>) => by.take<Next>(at('/schedules/look'), { method: 'POST', body: { name, value: { title: 'A scenario', timeZone: 'Europe/Berlin', input: { ref: { time: 'moment' } }, ...more } } })
    // in 2027 the clocks go forward on 28 March and back on 31 October
    const clocks = (await looked({ at: ['30 2 28 3 *', '30 2 31 10 *'] })).next.map(({ at }) => at).filter((time) => time.startsWith('2027'))
    same(clocks, ['2027-03-28T01:30:00.000Z', '2027-10-31T00:30:00.000Z'], 'the two nights')
    const free = (await looked({ at: ['0 7 1 1 *'], leaveOut: { holidays: 'de-be' } })).next.filter(({ leftOut }) => leftOut)
    must(free[0]?.leftOut?.holiday?.en.startsWith('New Year'), `New Year: ${short(free)}`)
    const { problems } = await looked({ at: ['0 25 * * *'] })
    must(problems[0]?.message.includes('0 to 23'), `25 o'clock: ${short(problems)}`)
    const saved = await by.ask<{ number: number }>(setting, { method: 'PUT', body: { value: { title: 'A scenario', at: ['0 3 1 1 *'], timeZone: 'Europe/Berlin', input: { ref: { time: 'moment' } } }, replaces: null, reason: 'A scenario' } })
    must(saved.status === 200, `saving: ${saved.status} ${short(saved.text)}`)
    atTheEnd(() => by.ask(setting, { method: 'PUT', body: { value: null, replaces: saved.body.number, reason: 'The scenario is over' } }))
    const mine = await until('the schedule', async () => (await by.take<{ schedules: Array<{ id: string; name: string }> }>(at('/schedules?limit=100&search=scenario'))).schedules.find((one) => one.name === name), 15)
    const operator = await head(), press = (what: string) => operator.ask<Begun>(at(`/schedules/${mine.id}/${what}`), { method: 'POST', body: what === 'pause' ? { reason: 'A scenario' } : {} })
    const paused = await press('pause'), started = await press('start')
    must(paused.status < 300 && started.status === 201, `pausing ${paused.status} ${short(paused.text)}, starting ${started.status} ${short(started.text)}`)
    await operator.ask(at(`/runs/${started.body.runId}/cancel`), { method: 'POST', body: { reason: 'The scenario is over' } })
    return `${clocks.join(' and ')}; ${free[0]!.leftOut!.holiday!.en} left out; ${problems[0]!.message.slice(0, 70)}`
  }, parts('schedules', 'settings')),
]
export default scenarios
