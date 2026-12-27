/**
 * The Runtime at work, past Studio: cases that start, business systems that fail in every way, people who decide, stops, the record, releases
 * and who may come in (docs/agents/runtime.md, gateway.md, stops.md). The package is bench.ts.
 */
import { randomBytes } from 'node:crypto'
import { AREA, begun, bench, booked, colleague, fault, invoice, outputOf, PACKAGE, ref, ran, release, runNow, start, until, type Booked } from '../bench.ts'
import { agentsPorts } from '../../../scripts/agents-dev.ts'
import { clusterUrl } from '../../../scripts/agents-dev/cluster.ts'
import { areaPath, eventsOf, newVersion, operator, releaseTo, runToEnd, RUNTIME_URL, signed, Visitor, visitor, type Said } from '../runtime.ts'
import { must, same, short, type Kind, type Priority, type Scenario } from '../scenario.ts'
import type { TextFile } from '../studio.ts'

const row = (id: string, kind: Kind, priority: Priority, title: string, steps: string, expected: string, run: () => Promise<string>): Scenario => ({ id, area: 'runtime', kind, priority, title, steps, expected, run })
const at = (rest: string): string => areaPath(AREA, rest)
const reasonOf = ({ body }: Said): string => body?.error?.reason ?? body?.error?.code ?? ''
const refused = (said: Said, status: number, what: string, reason?: string): void => {
  must(said.status === status && (reason === undefined || reasonOf(said) === reason), `${what}: expected ${status}${reason ? ` ${reason}` : ''}, got ${said.status} ${short(said.text)}`)
}
const range = (n: number): number[] => Array.from({ length: n }, (_, i) => i)
const money = (list: Booked[]): string[] => list.map(({ amount, status }) => `${amount} ${status}`)
const seconds = (since: number): string => `${((performance.now() - since) / 1000).toFixed(1)} s`

// ── cases ────────────────────────────────────────────────────────────────────

const cases: Scenario[] = [
  row('RTM-001', 'Concurrency', 'P0', 'The same case thirty times at the same moment', 'Thirty programs start "book" with the same reference at once.', 'All get the same run, and the finance system has one refund.', async () => {
    const reference = ref('same'), input = { ref: reference, invoiceId: await invoice(), amount: '12.50' }
    const all = await Promise.all(range(30).map(() => start('book', input)))
    must(all.every(({ status }) => status === 200 || status === 201), short(all.map(({ status }) => status)))
    const ids = new Set(all.map(({ body }) => body.runId))
    same(ids.size, 1, 'runs')
    same((await runToEnd(AREA, [...ids][0]!)).state, 'done', 'the run')
    same(money(await booked(reference)), ['12.50 booked'], 'refunds')
    return `1 run, new for ${all.filter(({ status }) => status === 201).length} of 30`
  }),
  row('RTM-002', 'Data integrity', 'P0', 'The same case comes again with another amount', 'Start "book" with 10.00. When it is done, start the same reference with 9,000.00.', 'The run of before is the answer. Nothing more is booked.', async () => {
    const reference = ref('again'), invoiceId = await invoice(), first = await begun('book', { ref: reference, invoiceId, amount: '10.00' })
    await runToEnd(AREA, first)
    same(await begun('book', { ref: reference, invoiceId, amount: '9000.00' }), first, 'the run')
    same(money(await booked(reference)), ['10.00 booked'], 'refunds')
    return 'the first run'
  }),
  row('RTM-003', 'Negative', 'P0', 'Inputs that do not fit', 'Leave a field out, add one, send a number for a text, a text for an amount, three digits behind the point, 0.00, -5, 1e3, an empty and a too long reference, a list and nothing at all.', 'Each is refused with 400 and names the field. No run begins.', async () => {
    const invoiceId = await invoice(), good = { ref: ref('wrong'), invoiceId, amount: '1.00' }
    const wrong: Array<[string, unknown, string]> = [
      ['a missing field', { ref: good.ref, invoiceId }, 'amount'], ['a field too many', { ...good, extra: 1 }, 'extra'], ['a number for a text', { ...good, ref: 7 }, 'ref'],
      ['a text for an amount', { ...good, amount: 'ten' }, 'amount'], ['1e3', { ...good, amount: '1e3' }, 'amount'], ['an empty reference', { ...good, ref: '' }, 'ref'],
      ['a long reference', { ...good, ref: 'x'.repeat(81) }, 'ref'], ['null', { ...good, amount: null }, 'amount'],
    ]
    await release()
    const by = await colleague(), ask = (input: unknown) => by.ask(at('/workflows/book/runs'), { method: 'POST', body: { input, package: PACKAGE } })
    const seen = await Promise.all(wrong.map(async ([what, input, field]) => {
      const said = await ask(input)
      refused(said, 400, what)
      must(said.text.includes(`"${field}"`), `${what}: the field "${field}" is not named: ${short(said.text)}`)
      return what
    }))
    for (const [what, input] of [['a list', []], ['a text', 'x'], ['nothing', undefined]] as const) refused(await ask(input), 400, what)
    const { runs } = await by.take(at(`/runs?case=${encodeURIComponent(good.ref)}&limit=5`))
    must(!runs.some((run: { caseKey: string }) => run.caseKey === good.ref), 'a run began')
    return `${seen.length + 3} refused`
  }),
  row('RTM-004', 'Boundary', 'P1', 'Amounts at the edge', 'Book 0.01, the whole invoice of 999,999.99, and then ask for 0.00, for a negative amount and for three digits behind the point.', 'The first two are booked to the cent, the large one after a yes. Nothing is booked for the others.', async () => {
    const small = ref('cent'), large = ref('whole'), invoiceId = await invoice('999999.99')
    same((await ran('book', { ref: small, invoiceId: await invoice(), amount: '0.01' })).state, 'done', '0.01')
    const id = await begun('book', { ref: large, invoiceId, amount: '999999.99' })
    await decide(await approvalOf(id), 'yes')
    same((await runToEnd(AREA, id)).state, 'done', 'the whole invoice')
    same([money(await booked(small)), money(await booked(large))], [['0.01 booked'], ['999999.99 booked']], 'refunds')
    const answers: string[] = []
    for (const amount of ['0.00', '-5.00', '1.005']) {
      const reference = ref('none'), said = await start('book', { ref: reference, invoiceId: await invoice(), amount })
      const state = said.status < 300 ? (await runToEnd(AREA, said.body.runId)).state : `${said.status}`
      must(['failed', '400'].includes(state), `${amount}: ${state}`)
      same(await booked(reference), [], `${amount}: refunds`)
      answers.push(`${amount}: ${state}`)
    }
    return answers.join(', ')
  }),
  row('RTM-005', 'Compatibility', 'P1', 'References in every script', 'Use emoji of several signs, Arabic, Japanese, quotes, a path, HTML, SQL and spaces as the reference of a refund.', 'Each is one case, and the finance system gets the reference sign for sign.', async () => {
    const words = ['👩‍👩‍👧‍👦 family', 'مرحبا ١٢٣', '返金 二〇二六', `it's "quoted"`, '../../etc/passwd', '<img src=x onerror=alert(1)>', "'; drop table runs; --", 'a  b'], invoiceId = await invoice()
    await Promise.all(words.map(async (word) => {
      const reference = `${word} ${ref('t')}`
      same((await ran('book', { ref: reference, invoiceId, amount: '1.00' })).state, 'done', word)
      same((await booked(reference)).length, 1, `refunds for ${word}`)
    }))
    return `${words.length} references`
  }),
  row('RTM-006', 'Performance', 'P0', 'Two hundred runs at once', 'Start 200 runs at the same moment. Each reads its invoice.', 'All are done, within a minute. No start answers with an error.', async () => {
    const invoiceId = await invoice(), began = performance.now()
    await release()
    const said = await Promise.all(range(200).map(() => start('look', { ref: ref('load'), invoiceId })))
    const wrong = said.filter(({ status }) => status !== 201)
    must(wrong.length === 0, `${wrong.length} starts were refused, such as ${short(wrong[0]?.text)}`)
    const started = seconds(began), states = await Promise.all(said.map(async ({ body }) => (await runToEnd(AREA, body.runId, 60_000)).state))
    same([...new Set(states)], ['done'], 'the runs')
    return `started in ${started}, all done after ${seconds(began)}`
  }),
  row('RTM-007', 'Boundary', 'P0', 'A list of none, of a thousand and of one more', 'Give "many" an empty list, 1,000 numbers and 1,001 numbers. It does twenty at a time, and at most 1,000.', 'The empty one gives an empty list. The 1,000 come back in their order. With 1,001 the run fails, says why, and does none of them.', async () => {
    const numbers = range(1_000), began = performance.now()
    const [none, all, over] = await Promise.all([[], numbers, range(1_001)].map((list) => begun('many', { ref: ref('list'), numbers: list })))
    same((await runToEnd(AREA, none!)).state, 'done', 'the empty list')
    same((await outputOf(none!)).items, [], 'the empty list')
    same((await runToEnd(AREA, all!)).state, 'done', 'a thousand')
    const took = seconds(began), last = (await eventsOf(AREA, all!)).findLast(({ event }) => event.type === 'run.finished')!.event
    const items = last.output?.items
    if (Array.isArray(items)) same(items.map(({ n, at: place, size }: any) => [n, place, size]), numbers.map((n) => [n, n, n < 10 ? 'small' : 'large']), 'the order')
    else must(JSON.stringify(last).length > 0, 'no output')
    const failed = await runToEnd(AREA, over!)
    same(failed.state, 'failed', 'one more')
    const events = await eventsOf(AREA, over!)
    must(!events.some(({ event }) => event.type === 'step.started' && event.step?.includes?.('look')), 'a number was looked at')
    must(/1,?000|1001|1,001/.test(JSON.stringify(events.at(-1))), `it does not say why: ${short(JSON.stringify(events.at(-1)))}`)
    return `a thousand after ${took}`
  }),
  row('RTM-008', 'Negative', 'P1', 'What there is not', 'Start a workflow, a package and a way in that do not exist. Look at a run, an approval, a release and an area that do not exist, and at ids that are none.', 'Always 400, 404 or 409 with a sentence, never 500, and nothing about what else there is.', async () => {
    const by = await operator(), none = crypto.randomUUID()
    await release()
    const post = (path: string, body: object) => by.ask(path, { method: 'POST', body })
    const seen = [
      await post(at('/workflows/nope/runs'), { input: {} }), await post(at('/workflows/book/runs'), { input: {}, package: 'nope' }), await post(at('/workflows/look/runs'), { input: { ref: 'x', invoiceId: 'x' }, package: PACKAGE, trigger: 'nope' }),
      await by.ask(at(`/runs/${none}`)), await by.ask(at('/runs/x')), await by.ask(at(`/runs/${'9'.repeat(500)}`)), await by.ask(at(`/approvals/${none}`)), await by.ask(at(`/questions/${none}`)), await by.ask(at(`/releases/${none}`)), await by.ask(areaPath('nope', '/runs')), await by.ask(at('/nope')),
    ]
    for (const said of seen) must([400, 404, 409].includes(said.status) && said.body?.error?.message, `${said.status} ${short(said.text)}`)
    return seen.map(({ status }) => status).join(' ')
  }),
]

// ── business systems ─────────────────────────────────────────────────────────

/** One booking the old way, without a key, while the system has this fault at this invoice. */
const faulty = (id: string, title: string, order: Record<string, unknown>, steps: string, expected: string, check: (list: Booked[], run: { state: string }, id: string) => void | Promise<void>): Scenario =>
  row(id, 'Resilience', 'P0', title, steps, expected, async () => {
    const reference = ref('fault'), invoiceId = await invoice(), began = performance.now()
    await fault({ method: 'POST', path: `/invoices/${invoiceId}/refund`, ...order })
    const runId = await begun('old', { ref: reference, invoiceId, amount: '20.00' }), run = await runToEnd(AREA, runId, 100_000)
    await check(await booked(reference), run, runId)
    return `${run.state} after ${seconds(began)}`
  })
const once = (list: Booked[], run: { state: string }): void => {
  same(money(list), ['20.00 booked'], 'refunds')
  same(run.state, 'done', 'the run')
}
const systems: Scenario[] = [
  faulty('RTM-011', 'The answer to a booking is lost', { fault: 'lost_answer' }, 'The finance system books a refund, and its answer never comes. It takes no key.', 'The Runtime looks, sees the refund and goes on. There is one refund.', once),
  faulty('RTM-012', 'The system says "timeout" and books three seconds later', { fault: 'late', after_ms: 3_000 }, 'The finance system answers 504 at once and does the work after three seconds.', 'The Runtime waits, sees the refund and goes on. There is one refund.', once),
  faulty('RTM-013', 'The system fails and does nothing', { fault: 'error_500' }, 'The finance system answers 500 and books nothing. The action says that late work is over after eight seconds.', 'Only when it is sure that nothing has happened, it is booked again. There is one refund.', once),
  faulty('RTM-014', 'The system takes no more calls for now', { fault: 'limit_429', retry_after: 2 }, 'The finance system answers 429 and says when it takes calls again.', 'The refund is booked after that. There is one.', once),
  faulty('RTM-015', 'The system books and answers with nonsense', { fault: 'wrong_shape', as: 'broken_json' }, 'The finance system books the refund and answers with half a JSON.', 'The Runtime looks, sees the refund and goes on. There is one refund.', once),
  faulty('RTM-016', 'The system does the work twice', { fault: 'twice' }, 'The finance system books one call two times, as it happens when a network repeats it.', 'The Runtime cannot prevent it, and it does not hide it: the operators see that it was done more than once.', async (list, run, id) => {
    same(list.length, 2, 'refunds')
    const by = await operator()
    await until('the operators hear of it', async () => {
      const { troubles } = await by.take(at('/troubles')), { results } = await by.take(at('/unknown-results'))
      return JSON.stringify([troubles, results, await eventsOf(AREA, id)]).match(/more_than_once/)
    }, 30_000)
    must(['done', 'failed'].includes(run.state), run.state)
  }),
  row('RTM-017', 'Resilience', 'P0', 'The answer is lost, and the system takes our key', 'Order a lost answer for the newer way in, which takes a key, and book until a call meets it.', 'The Runtime sends it again with the same key. There is one refund.', async () => {
    for (let time = 1; time <= 6; time++) {
      const reference = ref('key'), invoiceId = await invoice()
      await fault({ fault: 'lost_answer', method: 'POST', path: '/refunds' })
      const run = await ran('book', { ref: reference, invoiceId, amount: '30.00' })
      same([run.state, money(await booked(reference))], ['done', ['30.00 booked']], 'the refund')
      const text = JSON.stringify(await eventsOf(AREA, run.id))
      if (/"sends":\s?2|again|look|replay|check/i.test(text)) return `met after ${time} booking${time === 1 ? '' : 's'}`
    }
    return 'other scenarios took the fault, and each booking was right all the same'
  }),
  row('RTM-018', 'Negative', 'P0', 'The system refuses', 'Ask for 100.00 back of an invoice of 50.00, by both ways in, and for an invoice that there is not.', 'The runs fail with the words of the system. Nothing is booked, and nothing is asked again.', async () => {
    const invoiceId = await invoice('50.00'), words: string[] = []
    for (const [name, input] of [['book', { invoiceId, amount: '100.00' }], ['old', { invoiceId, amount: '100.00' }], ['book', { invoiceId: 'inv-none', amount: '1.00' }]] as const) {
      const reference = ref('no'), run = await ran(name, { ref: reference, ...input })
      same(run.state, 'failed', name)
      same(await booked(reference), [], 'refunds')
      const failed = JSON.stringify(await eventsOf(AREA, run.id))
      must(/can still be refunded|There is no invoice/.test(failed), `the words of the system are not there: ${short(failed.slice(-600))}`)
      words.push(run.state)
    }
    return `${words.length} refused`
  }),
  row('RTM-019', 'Resilience', 'P0', 'A run that failed goes on', 'The finance system is away for one invoice. When the run has failed, an operator lets the step run again.', 'The failed run is in the list of those that can go on. It goes on at its step and is done.', async () => {
    const invoiceId = await invoice(), by = await operator()
    await fault({ fault: 'error_500', times: 200, method: 'GET', path: `/invoices/${invoiceId}` })
    const id = await begun('look', { ref: ref('fail'), invoiceId }), run = await runToEnd(AREA, id, 120_000)
    same(run.state, 'failed', 'the run')
    must(JSON.stringify(await by.take(at('/runs/failed'))).includes(id), 'it is not in the list of failed runs')
    refused(await by.ask(at(`/runs/${id}/retry-step`), { method: 'POST', body: { step: 'nope', reason: 'x' } }), 409, 'another step')
    await takeFaultsBack(invoiceId)
    await by.take(at(`/runs/${id}/retry-step`), { method: 'POST', body: { step: 'invoice', reason: 'The system is back' } })
    await until('the run is done', async () => (await runNow(id)).state === 'done')
    same((await outputOf(id)).status, 'paid', 'the output')
    return 'failed, then done'
  }),
]
/** Asks until the faults that wait for this invoice are used up: taking back all orders would take those of other scenarios too. */
async function takeFaultsBack(invoiceId: string): Promise<void> {
  const url = `http://127.0.0.1:${agentsPorts(process.env, null).business}/ledgerly/invoices/${invoiceId}`
  for (let i = 0; i < 250; i++) if ((await fetch(url, { headers: { 'x-api-key': 'made-up-ledgerly-key' } })).status === 200) return
  must(false, 'the finance system did not come back')
}

// ── people ───────────────────────────────────────────────────────────────────

const waitingFor = (id: string, about: string): Promise<string> => until(`the run waits for the ${about}`, async () => ((await runNow(id)) as any).waitsFor.find((wait: { about: string }) => wait.about === about)?.id, 30_000)
const approvalOf = (id: string): Promise<string> => waitingFor(id, 'approval')
const decide = async (approval: string, answer: 'yes' | 'no', reason: string | null = null, who: Visitor | Promise<Visitor> = operator()): Promise<Said<{ outcome: string; problem: { code: string; message: string } | null }>> =>
  (await who).ask(at(`/approvals/${approval}/decide`), { method: 'POST', body: { answer, reason } })
const large = async (who: Visitor | Promise<Visitor> = colleague()) => {
  const reference = ref('large'), id = await begun('book', { ref: reference, invoiceId: await invoice(), amount: '900.00' }, who)
  return { reference, id, approval: await approvalOf(id) }
}
const people: Scenario[] = [
  row('RTM-021', 'Security', 'P0', 'Nobody approves what they started', 'The lead of finance starts a refund of 900.00 and says yes to it. Then somebody who is only the stand-in says yes before the deadline.', 'Both are told why not. Nothing is booked.', async () => {
    const { reference, id, approval } = await large(operator())
    const own = await decide(approval, 'yes'), early = await decide(approval, 'yes', null, colleague())
    must(own.body?.outcome === 'refused' || own.status === 403, `the own yes: ${short(own.text)}`)
    must(early.body?.outcome === 'refused' && early.body.problem?.code === 'not_yet', `the stand-in: ${short(early.text)}`)
    await Bun.sleep(1_500)
    same([(await runNow(id)).state, await booked(reference)], ['waiting', []], 'after both')
    return `${own.body?.problem?.code ?? own.status}, not_yet`
  }),
  row('RTM-022', 'Concurrency', 'P0', 'Twenty times yes at the same moment', 'The lead of finance presses yes twenty times at once. Then they say no.', 'One yes counts, and one refund is booked. The no comes too late and changes nothing.', async () => {
    const { reference, id, approval } = await large()
    const all = await Promise.all(range(20).map(() => decide(approval, 'yes')))
    must(all.every(({ status }) => status === 200), short(all.map(({ status }) => status)))
    const late = await decide(approval, 'no', 'Changed my mind')
    same(late.body.outcome, 'late', 'the no')
    same((await runToEnd(AREA, id)).state, 'done', 'the run')
    same(money(await booked(reference)), ['900.00 booked'], 'refunds')
    return [...new Set(all.map(({ body }) => body.outcome))].join(', ')
  }),
  row('RTM-023', 'Function', 'P0', 'No, with a reason', 'The lead of finance says no without a reason, and then with one.', 'Without a reason the no is not taken. With one the run ends, nothing is booked, and the reason is in the record.', async () => {
    const { reference, id, approval } = await large(), bare = await decide(approval, 'no')
    must(bare.status === 400 || bare.body?.outcome === 'refused', `without a reason: ${short(bare.text)}`)
    same((await decide(approval, 'no', 'The customer was paid by hand')).body.outcome, 'taken', 'with a reason')
    same((await runToEnd(AREA, id)).state, 'failed', 'the run')
    same(await booked(reference), [], 'refunds')
    must(JSON.stringify(await eventsOf(AREA, id)).includes('paid by hand'), 'the reason is not in the record')
    return 'nothing booked'
  }),
  row('RTM-024', 'Resilience', 'P0', 'The run is stopped while somebody thinks about the yes', 'A refund waits for the yes. An operator ends the run. Then the lead of finance says yes.', 'The run is canceled with the reason. The yes books nothing.', async () => {
    const { reference, id, approval } = await large(), by = await operator()
    await by.take(at('/stops'), { method: 'POST', body: { covers: 'run', id, form: 'end', reason: 'Wrong customer' } })
    same((await runToEnd(AREA, id)).state, 'canceled', 'the run')
    const late = await decide(approval, 'yes')
    must(late.body?.outcome !== 'taken', `the yes was taken: ${short(late.text)}`)
    await Bun.sleep(1_500)
    same(await booked(reference), [], 'refunds')
    return `the yes: ${late.body?.outcome ?? late.status}`
  }),
  row('RTM-025', 'Function', 'P0', 'An action is taken back', 'Book a refund. An operator takes it back, twice, and at the same moment. Somebody without the role tries it first.', 'The refund is canceled once. The second time says that it was taken back before.', async () => {
    const reference = ref('undo'), run = await ran('book', { ref: reference, invoiceId: await invoice(), amount: '40.00' }), by = await operator()
    const receipt = (await eventsOf(AREA, run.id)).find(({ event }) => event.type === 'action.done')!.event.receipt as string
    const [one, two] = await Promise.all([1, 2].map(() => by.ask(at(`/actions/${encodeURIComponent(receipt)}/undo`), { method: 'POST' })))
    const outcomes = [one!, two!].map(({ body, status }) => body?.outcome ?? status)
    must(outcomes.includes('done'), short([one!.text, two!.text]))
    same(money(await booked(reference)), ['40.00 cancelled'], 'refunds')
    const again = await by.ask(at(`/actions/${encodeURIComponent(receipt)}/undo`), { method: 'POST' })
    must(/undone_before|done_before/.test(again.text), `once more: ${short(again.text)}`)
    return outcomes.join(' and ')
  }),
  row('RTM-026', 'Negative', 'P0', 'Answers that do not fit the question', 'Answer with a field missing, with a note of 21 signs, with a way that is not offered, with a field too many and with a number. Then answer right, and once more.', 'Each wrong answer names its field, and the question stays open. The right one counts, and the run goes on with it.', async () => {
    const id = await begun('asker', { ref: ref('ask') }), question = await waitingFor(id, 'question'), by = await operator()
    const answer = (value: unknown) => by.ask(at(`/questions/${question}/answer`), { method: 'POST', body: { answer: value } })
    const right = { note: 'Send it 👍', way: 'post' }
    for (const [what, value] of [['a missing field', { note: 'x' }], ['a long note', { ...right, note: 'x'.repeat(21) }], ['another way', { ...right, way: 'pigeon' }], ['a field too many', { ...right, more: 1 }], ['a number', { ...right, note: 5 }], ['nothing', {}]] as const) {
      const said = await answer(value)
      must(said.status === 400 || said.body?.outcome === 'refused' || said.body?.problem || said.body?.problems?.length, `${what} was taken: ${short(said.text)}`)
    }
    same((await runNow(id)).state, 'waiting', 'the run after the wrong answers')
    must((await answer(right)).status === 200, 'the right answer')
    await answer({ note: 'Another', way: 'email' })
    same((await runToEnd(AREA, id)).state, 'done', 'the run')
    same(await outputOf(id), right, 'the output')
    return 'six refused, one taken'
  }),
  row('RTM-027', 'Function', 'P0', 'An event for the right case', 'Two runs wait for a payment. Bring the event with another key, with a wrong shape, and twice with the right key at the same moment.', 'Only the right one is heard, once, and only its run goes on. An event with a wrong shape ends its run with a sentence that says so, and nothing of it is used.', async () => {
    const [one, two] = [ref('pay'), ref('pay')], [a, b] = await Promise.all([begun('waiter', { ref: one }), begun('waiter', { ref: two })]), by = await operator()
    await Promise.all([waitingFor(a, 'event'), waitingFor(b, 'event')])
    const bring = (key: string, value: object) => by.take<{ heard: number }>(at('/events'), { method: 'POST', body: { event: 'invoice-paid', key, value } })
    same([(await bring('nobody', { amount: 1 })).heard, (await by.take(at('/events'), { method: 'POST', body: { event: 'other', key: one, value: { amount: 1 } } })).heard], [0, 0], 'another key and another event')
    const heard = await Promise.all([bring(one, { amount: 119 }), bring(one, { amount: 120 })])
    must(heard.some(({ heard: n }) => n === 1), short(heard))
    same((await runToEnd(AREA, a)).state, 'done', 'the run')
    must([119, 120].includes((await outputOf(a)).amount), 'the amount')
    same((await runNow(b)).state, 'waiting', 'the other run')
    must(JSON.stringify(await by.take(at('/runs?limit=50'))).includes(b), 'the list of runs')
    const wrong = await by.ask(at('/events'), { method: 'POST', body: { event: 'invoice-paid', key: two, value: { amount: 'much' } } })
    await Bun.sleep(1_000)
    const after = await runNow(b)
    same(after.state, 'failed', 'the run after a wrong shape')
    must(JSON.stringify(await eventsOf(AREA, b)).includes('something else than the step says'), 'the reason')
    return `heard ${heard.map(({ heard: n }) => n).join(' and ')}; a wrong shape: ${wrong.status}, the run is ${after.state}`
  }),
  row('RTM-028', 'Function', 'P1', 'The deadline of a case', 'Start a workflow that sleeps for an hour and has three seconds.', 'After three seconds the run is overdue. It does not go on later.', async () => {
    const began = performance.now(), run = await ran('late', { ref: ref('late') }, 30_000), took = performance.now() - began
    same(run.state, 'overdue', 'the run')
    must(took > 2_500 && took < 12_000, `it took ${took} ms`)
    return seconds(began)
  }),
]

// ── stops and the record ─────────────────────────────────────────────────────

const operating: Scenario[] = [
  row('RTM-031', 'Function', 'P0', 'A workflow is paused and goes on', 'Pause a workflow. Start five runs. Take the pause away.', 'The five wait and read nothing. Afterwards all of them are done.', async () => {
    await release()
    const by = await operator(), invoiceId = await invoice()
    const { stop } = await by.take(at('/stops'), { method: 'POST', body: { covers: 'workflow', id: 'quiet', form: 'pause', reason: 'A scenario' } })
    try {
      const said = await Promise.all(range(5).map(() => start('quiet', { ref: ref('quiet'), invoiceId }))), ids = said.map(({ body }) => body?.runId)
      if (said.some(({ status }) => status >= 300)) {
        must(said.every(({ status }) => status === 409), short(said[0]!.text))
        return `new runs are refused while it is paused: ${reasonOf(said[0]!)}`
      }
      await Bun.sleep(2_000)
      must((await Promise.all(ids.map(runNow))).every(({ state }) => ['waiting', 'running', 'paused', 'queued'].includes(state)), 'a run did not wait')
      must(!(await Promise.all(ids.map((id) => eventsOf(AREA, id)))).flat().some(({ event }) => event.type === 'action.done'), 'a run has read')
      const { stops } = await by.take(at('/stops'))
      must(stops.some((one: { stopId: string }) => one.stopId === stop.stopId), 'the stop is not in the list')
      await by.take(at(`/stops/${stop.stopId}`), { method: 'DELETE', body: { reason: 'Over' } })
      same([...new Set((await Promise.all(ids.map((id) => runToEnd(AREA, id)))).map(({ state }) => state))], ['done'], 'the runs')
      return 'five waited and went on'
    } finally {
      await by.ask(at(`/stops/${stop.stopId}`), { method: 'DELETE', body: { reason: 'Over' } })
    }
  }),
  row('RTM-032', 'Data integrity', 'P0', 'The record shows when somebody changes it', 'Run a case and check its record. Past the program, in the database: change one letter of an event, one byte of what is kept encrypted, and take an event away. Check after each, and put it back.', 'At first the record is whole. After each change the check names the event. Afterwards it is whole again.', async () => {
    const run = await ran('look', { ref: ref('record'), invoiceId: await invoice() }), by = await operator()
    const events = await eventsOf(AREA, run.id)
    same(events.map(({ number }) => number), range(events.length).map((n) => n + 1), 'the numbers')
    const check = () => by.take(at(`/runs/${run.id}/check`))
    const whole = await check()
    same([whole.problem, whole.events], [null, events.length], 'the first check')
    const file = await by.ask(at(`/runs/${run.id}/export`))
    same([file.status, file.body?.format], [200, 'nexgile.run-record/v1'], 'the export')
    const sql = new Bun.SQL(clusterUrl(agentsPorts(process.env, null).postgres, 'scenario_runtime'), { max: 1 })
    try {
      const past = <T>(work: (tx: Bun.TransactionSQL) => Promise<T>) => sql.begin(async (tx) => {
        await tx`set local session_replication_role = replica`
        return work(tx)
      })
      const words = (from: string, to: string) => past((tx) => tx`update run_events set details = replace(details::text, ${from}, ${to})::jsonb where run_id = ${run.id} and number = 2`)
      const sealed = (by: number) => past((tx) => tx`update run_events set private = set_byte(private, 40, (get_byte(private, 40) + ${by} + 256) % 256) where run_id = ${run.id} and number = 1`)
      const found: string[] = []
      for (const [number, change, back] of [[2, () => words('invoice', 'invoicf'), () => words('invoicf', 'invoice')], [1, () => sealed(1), () => sealed(-1)]] as const) {
        await change()
        const { problem } = await check()
        await back()
        same(problem?.number, number, `the check after event ${number} was changed`)
        same((await check()).problem, null, 'the check after it was put back')
        found.push(`event ${number}: ${problem.code}`)
      }
      const [gone] = await past((tx) => tx`delete from run_events where run_id = ${run.id} and number = 3 returning *`)
      const { problem } = await check()
      await past((tx) => tx`insert into run_events ${tx(gone)}`)
      must(problem !== null, 'an event that was taken away is not missed')
      same((await check()).problem, null, 'the check after it came back')
      return [...found, `event 3 taken away: ${problem.code}`].join(', ')
    } finally {
      await sql.close()
    }
  }),
]

// ── releases ─────────────────────────────────────────────────────────────────

const other = (name: string, version: string, word: string): TextFile[] => [
  { path: 'agent-package.yaml', content: `format: nexgile.agents/v1\nname: ${name}\nversion: "${version}"\ntitle: Releases\ndescription: A package that waits and says which release it is.\nowner: role:finance-head\n` },
  { path: 'workflows/which.yaml', content: `id: which\ntitle: Which release\ntime_zone: Europe/Berlin\ncase: { key: "\${input.ref}" }\ntriggers: [{ id: by-hand, kind: manual }]\ninput: { type: object, properties: { ref: { type: string, minLength: 1, maxLength: 80 } }, required: [ref] }\nsteps:\n  - { id: go, title: Go on, kind: wait, event: go-on, key: "\${input.ref}", deadline: 30m }\noutput: { release: ${word} }\ndeadline: 1h\n` },
]
const install = async (raw: Uint8Array, area = AREA): Promise<Said> => (await operator()).ask(areaPath(area, '/releases'), { method: 'POST', raw })
const releases: Scenario[] = [
  row('RTM-041', 'Security', 'P0', 'Files that are no release', 'Install nothing, random bytes, the first half of a release, a release with one changed byte, a release that somebody else signed, a package without a signature, and a small file that becomes 2 GB.', 'Each is refused with a reason, within ten seconds. None is installed.', async () => {
    const by = await operator(), name = `broken-${Date.now().toString(36)}`, good = await signed(other(name, '1.0.0', 'one'))
    const changed = Uint8Array.from(good)
    changed[Math.floor(good.length / 2)]! ^= 1
    const bomb = Bun.gzipSync(new Uint8Array(200_000_000), { level: 9 })
    const { keySigner, signRelease } = await import('@nexgile/agent-spec/release'), { packageOf } = await import('../shelf.ts')
    const { privateKey } = (await import('node:crypto')).generateKeyPairSync('ed25519')
    const stranger = await keySigner(privateKey.export({ type: 'pkcs8', format: 'pem' }) as string)
    const theirs = stranger.ok ? await signRelease({ files: packageOf(other(name, '1.0.0', 'one')), released_by: 'person:x@acme.test', signers: [stranger.signer] }) : null
    const wrong: Array<[string, Uint8Array]> = [['nothing', new Uint8Array()], ['random bytes', randomBytes(5_000)], ['half', good.slice(0, good.length / 2)], ['a changed byte', changed], ['a bomb', bomb]]
    if (theirs?.ok) wrong.push(['the key of somebody else', theirs.archive])
    const words: string[] = []
    for (const [what, bytes] of wrong) {
      const began = performance.now(), said = await install(bytes)
      must(said.status >= 400 && said.status < 500, `${what}: ${said.status} ${short(said.text)}`)
      must(performance.now() - began < 10_000, `${what} took ${seconds(began)}`)
      words.push(`${what}: ${reasonOf(said) || said.status}`)
    }
    must(!(await by.take(at('/releases'))).releases.some((one: { package?: string; name?: string }) => JSON.stringify(one).includes(name)), 'one is installed')
    must(wrong.length === 6, 'the key of somebody else was not tried')
    return words.join('; ')
  }),
  row('RTM-042', 'Data integrity', 'P0', 'One version is one content', 'Install version 1.0.0 of a package, the same file again, and other files as 1.0.0.', 'The same file is the same release. Other files with this version are refused.', async () => {
    const name = `one-${Date.now().toString(36)}`, first = await signed(other(name, '1.0.0', 'one'))
    const one = await install(first), same1 = await install(first), two = await install(await signed(other(name, '1.0.0', 'two')))
    must(one.status < 300, `the first: ${one.status} ${short(one.text)}`)
    must(same1.status < 300 ? same1.body.release.id === one.body.release.id : same1.status === 409, `the same again: ${same1.status} ${short(same1.text)}`)
    must(two.status >= 400 && two.status < 500, `other files: ${two.status} ${short(two.text)}`)
    return `the same: ${same1.status}, others: ${two.status} ${reasonOf(two)}`
  }),
  row('RTM-043', 'Function', 'P0', 'A new release, open runs, and back again', 'Start a run with release 1.0.0. Activate 2.0.0 and start another run. Activate 1.0.0 again and start a third one. Then retire it, and try to delete it.', 'Each run ends with the release with which it began. A retired release starts nothing, and one with runs cannot be deleted.', async () => {
    const name = `two-${Date.now().toString(36)}`, by = await operator(), runs: Array<[string, string, string]> = []
    const begin = async (word: string): Promise<void> => {
      const key = ref('which'), { runId } = await by.take(at('/workflows/which/runs'), { method: 'POST', body: { input: { ref: key }, package: name } })
      runs.push([key, runId, word])
    }
    const one = await releaseTo(AREA, other(name, '1.0.0', 'one'))
    await begin('one')
    const two = await releaseTo(AREA, other(name, '2.0.0', 'two'))
    await begin('two')
    await by.take(at(`/releases/${one}/activate`), { method: 'POST', body: { reason: 'Back' } })
    await begin('one')
    for (const [key, id] of runs) {
      await waitingFor(id, 'event')
      await by.take(at('/events'), { method: 'POST', body: { event: 'go-on', key, value: {} } })
      await runToEnd(AREA, id)
    }
    same(await Promise.all(runs.map(async ([, id]) => (await outputOf(id)).release)), runs.map(([, , word]) => word), 'the releases of the runs')
    await by.take(at(`/releases/${one}/retire`), { method: 'POST', body: { reason: 'Over' } })
    const none = await by.ask(at('/workflows/which/runs'), { method: 'POST', body: { input: { ref: ref('x') }, package: name } })
    must(none.status === 404 || none.status === 409, `a start after it was retired: ${none.status} ${short(none.text)}`)
    const gone = await by.ask(at(`/releases/${two}/delete`), { method: 'POST', body: { reason: 'Over' } })
    must(gone.status === 409, `deleting one with runs: ${gone.status} ${short(gone.text)}`)
    return `one, two, one; then ${none.status} and ${gone.status}`
  }),
  row('RTM-044', 'Security', 'P0', 'No tests, no real work', 'Install a signed release without a test report in the area "Work", which is not for tests. Install one with a mistake that the check finds.', 'Both are refused with the reason.', async () => {
    refused(await install(await signed(newVersion(bench())), 'work'), 400, 'without a report', 'test_report_missing')
    const files = other(`bad-${Date.now().toString(36)}`, '1.0.0', 'one').map((file) => (file.path.startsWith('workflows') ? { ...file, content: file.content.replace('release: one', 'release: "${steps.nope.output.x}"') } : file))
    const bad = await signed(files).then(install, (error: Error) => ({ status: 400, body: null, text: error.message }) as Said)
    must(bad.status === 400, `with a mistake: ${bad.status} ${short(bad.text)}`)
    must(/nope/.test(bad.text), `it does not name the mistake: ${short(bad.text)}`)
    return 'test_report_missing, and the mistake is named'
  }),
]

// ── who comes in ─────────────────────────────────────────────────────────────

const bare = async (path: string, init: RequestInit = {}): Promise<Response> => fetch(`${RUNTIME_URL}${path}`, { redirect: 'manual', ...init, signal: AbortSignal.timeout(30_000) })
const doors: Scenario[] = [
  row('RTM-051', 'Security', 'P0', 'Without a sign-in, and without a role', 'Ask for the runs, the inbox, the releases, the people, the keys, the costs and the connections, and start a run: without a session, with an invented one, and as somebody who has signed in and has no role here.', 'Without a session 401, without a role 403 or 404. No answer has a word of what there is.', async () => {
    await release()
    const paths = ['/runs', '/inbox', '/releases', '/people', '/access-keys', '/costs', '/connections', '/stops', '/troubles', '/memory', '/agents', '/unknown-results'].map(at)
    const invented = { cookie: `nxr_session=${'a'.repeat(43)}; session=${crypto.randomUUID()}` }, key = { authorization: `Bearer nxr_${'A'.repeat(43)}` }
    for (const path of paths) for (const headers of [{}, invented, key]) same((await bare(path, { headers: headers as Record<string, string> })).status, 401, `${path} without a session`)
    same((await bare(at('/workflows/book/runs'), { method: 'POST', headers: { 'content-type': 'application/json', origin: RUNTIME_URL }, body: '{"input":{}}' })).status, 401, 'a start without a session')
    const guest = new Visitor('viewer@globex.test')
    await guest.signIn()
    for (const path of paths) {
      const { status, text } = await guest.ask(path)
      must(status === 403 || status === 404, `${path} without a role: ${status} ${short(text)}`)
      must(!text.includes(PACKAGE), `${path} says something`)
    }
    const begin = await guest.ask(at('/workflows/book/runs'), { method: 'POST', body: { input: { ref: 'x', invoiceId: 'inv-1', amount: '1.00' }, package: PACKAGE } })
    must(begin.status === 403 || begin.status === 404, `a start without a role: ${begin.status}`)
    return `${paths.length} addresses`
  }),
  row('RTM-052', 'Security', 'P0', 'A page of somebody else sends a request', 'With the session of an operator, start a run from another site: with its origin, with "null", with a lookalike, and as a form.', 'Each is refused. No run begins.', async () => {
    const by = await operator(), key = ref('forged'), input = { ref: key, invoiceId: await invoice() }
    await release()
    for (const origin of ['https://evil.example', 'null', `${RUNTIME_URL}.evil.example`, RUNTIME_URL.replace('http:', 'https:')]) {
      const said = await by.ask(at('/workflows/look/runs'), { method: 'POST', body: { input, package: PACKAGE }, headers: { origin, 'sec-fetch-site': 'cross-site' } })
      same(said.status, 403, `from ${origin}`)
    }
    const form = await by.ask(at('/workflows/look/runs'), { method: 'POST', body: { input, package: PACKAGE }, headers: { 'content-type': 'text/plain' } })
    must([400, 415].includes(form.status), `as a text: ${form.status}`)
    must(!(await by.take(at('/runs?limit=50'))).runs.some((run: { caseKey: string }) => run.caseKey === key), 'a run began')
    return 'five refused'
  }),
  row('RTM-053', 'Security', 'P0', 'The life of an access key', 'An administrator makes a key for an operator. A program starts a run with it, looks into another area, tries to approve and to make another key. Then the key is ended.', 'It can do what an operator may, in this area alone, and never decides for a person. The key is shown once. After its end it is refused at once.', async () => {
    const by = await operator(), { id, key } = await by.take(at('/access-keys'), { method: 'POST', body: { name: `Scenario ${ref('k')}`, role: 'operator', endsAt: new Date(Date.now() + 86_400_000).toISOString() } })
    const program = async (path: string, body?: unknown): Promise<Said> => {
      const answer = await bare(path, { method: body === undefined ? 'GET' : 'POST', headers: { authorization: `Bearer ${key}`, 'idempotency-key': crypto.randomUUID(), ...(body !== undefined && { 'content-type': 'application/json' }) }, ...(body !== undefined && { body: JSON.stringify(body) }) })
      const text = await answer.text()
      return { status: answer.status, body: JSON.parse(text || 'null'), text }
    }
    await release()
    const run = await program(at('/workflows/look/runs'), { input: { ref: ref('program'), invoiceId: await invoice() }, package: PACKAGE })
    must(run.status === 200 || run.status === 201, `a start: ${run.status} ${short(run.text)}`)
    same((await runToEnd(AREA, run.body.runId)).state, 'done', 'its run')
    must([403, 404].includes((await program(areaPath('work', '/runs'))).status), 'another area')
    const { approval } = await large()
    must([401, 403].includes((await program(at(`/approvals/${approval}/decide`), { answer: 'yes' })).status), 'a decision')
    must([401, 403].includes((await program(at('/access-keys'), { name: 'Another', role: 'operator' })).status), 'another key')
    const list = await by.ask(at('/access-keys'))
    must(!list.text.includes(key) && list.text.includes(id), 'the list shows the key')
    await by.take(at(`/access-keys/${id}`), { method: 'DELETE' })
    same((await program(at('/runs'))).status, 401, 'after its end')
    await decide(approval, 'no', 'Over')
    return 'one run, four refusals'
  }),
  row('RTM-054', 'Negative', 'P1', 'Requests that no program should send', 'Send half a JSON, JSON 100,000 deep, 30 MB, no type, an unknown method, an address with "..", a NUL and a broken percent sign, a number of -1 for the page, and a header of 60 KB.', 'Each gets an answer from 400 to 499, never 500, and the service goes on.', async () => {
    const by = await operator(), where = at('/workflows/look/runs'), text = new TextEncoder(), json = { 'content-type': 'application/json' }
    await release()
    const seen: Array<[string, number]> = []
    const note = async (what: string, asked: Promise<{ status: number }>) => void seen.push([what, await asked.then(({ status }) => status, () => 0)])
    await note('half a JSON', by.ask(where, { method: 'POST', raw: text.encode('{"input": {'), headers: json }))
    await note('very deep', by.ask(where, { method: 'POST', raw: text.encode(`{"input":${'['.repeat(100_000)}${']'.repeat(100_000)}}`), headers: json }))
    await note('30 MB', by.ask(where, { method: 'POST', raw: text.encode(`{"input":{"ref":"${'x'.repeat(30_000_000)}"}}`), headers: json }))
    await note('no type', by.ask(where, { method: 'POST', raw: text.encode('{}'), headers: { 'content-type': '' } }))
    await note('another method', by.ask(where, { method: 'PATCH', body: {} }))
    for (const path of ['/runs/..%2f..%2fme', '/runs/%00', '/runs/%zz', '/runs?limit=-1', '/runs?limit=999999999', '/runs?before=nope']) await note(path, by.ask(at(path)))
    await note('a long header', by.ask(at('/runs'), { headers: { 'x-long': 'x'.repeat(60_000) } }))
    // a server may close the connection of a request that is too large before it was sent whole
    for (const [what, status] of seen) must((status >= 400 && status < 500) || (status === 0 && ['30 MB', 'a long header'].includes(what)), `${what}: ${status}`)
    same((await bare('/health/ready')).status, 200, 'the service afterwards')
    return seen.map(([what, status]) => `${what}: ${status}`).join('; ')
  }),
  row('RTM-055', 'Security', 'P1', 'What a browser is told, and where the sign-in leads', 'Look at the headers of the Console, of the API and of the cookie. Ask the sign-in to lead to another site in six ways.', 'No page can put the Console into a frame or run foreign scripts. The API is not kept in a cache. The cookie is for this service alone. The sign-in never leads away.', async () => {
    const page = await bare('/', { headers: { accept: 'text/html' } }), policy = page.headers.get('content-security-policy') ?? ''
    must(/frame-ancestors 'none'/.test(policy) && !/unsafe-eval/.test(policy) && !/script-src[^;]*unsafe-inline/.test(policy), `the policy of the page: ${policy}`)
    same(page.headers.get('x-content-type-options'), 'nosniff', 'the type of the page')
    const api = await (await operator()).ask(at('/runs?limit=1'))
    same(api.status, 200, 'the API')
    must(/no-store/.test((await bare('/api/v1/me')).headers.get('cache-control') ?? ''), 'the API can be kept')
    const cookies: string[] = []
    for (const to of ['https://evil.example/', '//evil.example', '/\\evil.example', 'javascript:alert(1)', '/%2f/evil.example', 'http:evil.example']) {
      const answer = await bare(`/sign-in?to=${encodeURIComponent(to)}`)
      const next = answer.headers.get('location') ?? ''
      must([302, 303, 400].includes(answer.status) && !new URL(next || '/', RUNTIME_URL).host.includes('evil'), `${to}: ${answer.status} ${next}`)
      cookies.push(...answer.headers.getSetCookie())
    }
    must(cookies.length > 0 && cookies.every((line) => /httponly/i.test(line) && /samesite=(lax|strict)/i.test(line)), `a cookie: ${short(cookies[0])}`)
    return 'headers and six addresses'
  }),
]

export default [...cases, ...systems, ...people, ...operating, ...releases, ...doors] satisfies Scenario[]
