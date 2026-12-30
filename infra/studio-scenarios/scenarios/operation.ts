/**
 * What a company's operators fear: programs that are killed, a database that is away or older, a model that is gone, and very much work at
 * once. Each scenario has a Runtime of its own (own-runtime.ts) or a service of Studio of its own (own-studio.ts), so nothing here disturbs the others.
 */
import { SQL } from 'bun'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { agentsPorts } from '../../../scripts/agents-dev.ts'
import { clusterUrl } from '../../../scripts/agents-dev/cluster.ts'
import { bench, booked, customer, invoice, ref, refunds, until, type Booked } from '../bench.ts'
import { withLine, withTroubles } from '../line.ts'
import { withOwn, type OwnRuntime } from '../own-runtime.ts'
import { databasePort, withOwnStudio, type OwnStudio } from '../own-studio.ts'
import { admin, API, editor, member, owner, refusal, viewer, type Answer } from '../people.ts'
import { madeUpReport, newest } from '../releasing.ts'
import { areaPath, newVersion, type RunPage } from '../runtime.ts'
import { must, same, short, type Kind, type Priority, type Scenario } from '../scenario.ts'
import { at, project, runnable, save, studio, type TextFile } from '../studio.ts'

const row = (id: string, kind: Kind, priority: Priority, title: string, steps: string, expected: string, run: () => Promise<string>, minutes?: number): Scenario => ({ id, area: 'operation', kind, priority, title, steps, expected, ...(minutes && { minutes }), run })
const range = (n: number): number[] => Array.from({ length: n }, (_, i) => i)
const s = (ms: number): string => `${(ms / 1000).toFixed(1)} s`
const ports = agentsPorts(process.env, null)

/** A refund that somebody wants: half of them the new way, half of them the old way, which takes no key against doing something twice. */
interface Wanted { reference: string; amount: string; way: 'book' | 'old'; input: { ref: string; invoiceId: string; amount: string } }
const orders = (count: number): Promise<Wanted[]> => Promise.all(range(count).map(async (i) => {
  // the finance system lists 50 refunds of an invoice at a time, and the package looks for its own in that list
  const reference = ref('ops'), amount = `${1 + (i % 400)}.${String(i % 100).padStart(2, '0')}`, invoiceId = await invoice('1000.00')
  return { reference, amount, way: i % 2 === 0 ? 'book' : 'old', input: { ref: reference, invoiceId, amount } }
}))
/** One that was ordered, and the run that books it. */
interface Order extends Wanted { run: string }
/** Orders refunds one after the other, with a short time between them. */
const order = async (own: OwnRuntime, count: number, betweenMs: number): Promise<Order[]> => Promise.all((await orders(count)).map(async (one, i) => {
  await Bun.sleep(i * betweenMs)
  return { ...one, run: await own.begin(one.way, one.input) }
}))
/** The package of the scenarios with the patience that docs/agents/gateway.md asks for ("When a system is away"), in seconds in place of minutes. */
const patient = (): TextFile[] => bench().map(({ path, content }) => ({ path, content: content.replace('retry: { attempts: 3, wait: 1s,', 'retry: { attempts: 6, wait: 3s,').replace(/^(check: \{.*?)(?:, late: 8s)? \}$/m, '$1, late: 40s }') }))
/** Compares what the Runtime says with what the finance system has: each order once, with its amount. */
async function compare(own: OwnRuntime, orders: Order[]): Promise<void> {
  const end = Date.now() + 120_000, runs: RunPage[] = []
  for (const { run } of orders) runs.push(await own.toEnd(run, Math.max(1_000, end - Date.now())).catch(() => own.run(run)))
  const byRef = new Map<string, Booked[]>()
  for (const one of await refunds()) byRef.set(one.reason, [...(byRef.get(one.reason) ?? []), one])
  const wrong = orders.flatMap(({ reference, amount, way }, i) => {
    const found = byRef.get(reference) ?? [], { state, problem } = runs[i]!
    return state === 'done' && found.length === 1 && found[0]!.amount === amount ? [] : [`${way} ${amount}: the run is ${state} ${problem?.code ?? ''}, the finance system has ${found.length} (${found.map(({ amount: a }) => a).join(', ')})`]
  })
  must(wrong.length === 0, `${wrong.length} of ${orders.length} are wrong: ${short(wrong.slice(0, 5))}`)
  same(new Set(orders.map(({ run }) => run)).size, orders.length, 'runs')
}

const faults: Scenario[] = [
  row('OPS-001', 'Resilience', 'P0', 'The power goes six times while refunds are booked', 'Order 120 refunds within half a minute, half of them at a system that takes no key against doing something twice. Kill the only program (kill -9) every five seconds and start it again.', 'Each refund is booked exactly once, with its amount. Each run ends well, and nobody has to repair anything.', () => withOwn({}, async (own) => {
    await own.start()
    await own.install(newVersion(bench()))
    const starts: number[] = [], ordering = order(own, 120, 250)
    for (const _ of range(6)) {
      await Bun.sleep(4_000 + Math.random() * 2_000)
      await own.kill()
      starts.push(await own.start())
    }
    await compare(own, await ordering)
    return `120 of 120 once, killed 6 times, ready again after ${s(Math.max(...starts))} at most`
  }), 8),
  row('OPS-002', 'Resilience', 'P0', 'An update in the middle of the work', 'Order 60 refunds, tell the program to stop as an update does (SIGTERM), and start it again.', 'It ends by itself with 0 within 40 seconds. Each refund is booked exactly once.', () => withOwn({}, async (own) => {
    await own.start()
    await own.install(newVersion(bench()))
    const ordering = order(own, 60, 100)
    await Bun.sleep(3_000)
    const { code, ms } = await own.stop()
    same(code, 0, 'the code at the end')
    must(ms < 40_000, `it took ${s(ms)} to stop`)
    await own.start()
    await compare(own, await ordering)
    return `stopped in ${s(ms)}, 60 of 60 once`
  }), 6),
  row('OPS-003', 'Resilience', 'P0', 'One of two programs dies', 'Two programs work on one database. Order 100 refunds, kill the first program (kill -9) in the middle, and never start it again.', 'The second one ends all of the work, also what the first one had begun. Each refund is booked exactly once.', () => withOwn({ programs: 2 }, async (own) => {
    await own.start(0)
    await own.start(1)
    await own.install(newVersion(bench()))
    const ordering = order(own, 100, 100)
    await Bun.sleep(5_000)
    await own.kill(0)
    const at = performance.now()
    await compare(own, await ordering)
    return `100 of 100 once, ${s(performance.now() - at)} after the first program died`
  }), 6),
  row('OPS-004', 'Resilience', 'P0', 'The database is away for 25 seconds', 'Order 80 refunds, cut every connection to the database, take none for 25 seconds, and let it come back.', 'The program says that it is not ready, does not end, and goes on by itself. Each refund is booked exactly once.', () => withLine(ports.postgres, (line) => withOwn({ database: line.port }, async (own) => {
    await own.start()
    await own.install(newVersion(bench()))
    const ordering = order(own, 80, 100)
    await Bun.sleep(3_000)
    let saidNo = false
    await line.goneFor(25_000, async () => {
      await Bun.sleep(12_000)
      saidNo = !(await own.ready())
    })
    const at = performance.now()
    must(own.works(), `the program ended: ${own.lastLines()}`)
    must(saidNo, 'it said that it is ready without a database')
    await compare(own, await ordering)
    return `80 of 80 once, ${s(performance.now() - at)} after the database was back`
  })), 6),
  ...([['OPS-005', 'is started again and is away for 20 seconds', 'cut every connection to the finance system and take none for 20 seconds', 'goneFor'], ['OPS-006', 'hangs for 20 seconds', 'let the finance system take each connection and never answer for 20 seconds', 'silentFor']] as const).map(([id, what, how, does]) =>
    row(id, 'Resilience', 'P0', `The finance system ${what}`, `Order 60 refunds with a package that tries again as our templates do, and ${how} in the middle.`, 'Each refund is booked exactly once, by itself. Nobody has to repair anything.', () => withLine(ports.business, (line) => withOwn({ finance: line.port }, async (own) => {
      await own.start()
      await own.install(newVersion(patient()))
      const ordering = order(own, 60, 100)
      await Bun.sleep(2_000)
      await line[does](20_000)
      const at = performance.now()
      await compare(own, await ordering)
      return `60 of 60 once, ${s(performance.now() - at)} after it was back`
    })), 6)),
]

const LETTERS = 40
/** Letters to the example "refund", whose agent the scripted model plays: each asks for 40 euros of an invoice of a new customer. */
async function letters(own: OwnRuntime, count = LETTERS): Promise<Array<{ about: string; run: string }>> {
  return Promise.all(range(count).map(async (i) => {
    await Bun.sleep(i * 100)
    const customerId = await customer(), about = await invoice('100.00', customerId)
    return { about, run: await own.begin('refund', { letterId: ref('letter'), customerId, letter: `The lamp of invoice ${about} arrived broken. I want 40.00 euros back.` }) }
  }))
}
async function paidOnce(own: OwnRuntime, all: Array<{ about: string; run: string }>): Promise<void> {
  const ends = await Promise.all(all.map(({ run }) => own.toEnd(run, 150_000))), books = await refunds()
  const wrong = all.flatMap(({ about }, i) => {
    const amounts = books.filter(({ invoiceId }) => invoiceId === about).map(({ amount }) => amount), { state, problem } = ends[i]!
    return state === 'done' && Bun.deepEquals(amounts, ['40.00']) ? [] : [`${about}: ${state} ${problem?.code ?? ''}, paid ${amounts.join(' and ') || 'nothing'}`]
  })
  must(wrong.length === 0, `${wrong.length} of ${all.length} are wrong: ${short(wrong.slice(0, 5))}`)
}

const services: Scenario[] = [
  row('OPS-007', 'Resilience', 'P0', 'A model service in trouble', `${LETTERS} letters ask for money. Every third answer of the model service is one of these: error 500, too many calls, a page of a proxy, an answer after 4 seconds, half an answer, and a page that asks to sign in, with a good status.`, 'Each letter is read in the end, and each customer gets the 40.00 exactly once.', () => withTroubles(ports.model, (count) => count % 3 === 0, (model, seen) => withOwn({ model }, async (own) => {
    await own.start()
    await own.install(newVersion(runnable()))
    await paidOnce(own, await letters(own))
    must(seen.size === 6, `only these troubles came: ${[...seen.keys()].join(', ')}`)
    return `${LETTERS} of ${LETTERS} paid once, after ${[...seen].map(([kind, times]) => `${times} times ${kind}`).join(', ')}`
  })), 6),
  row('OPS-008', 'Resilience', 'P0', 'The model service is away for 20 seconds', `${LETTERS} letters ask for money, and the only model takes no connection for 20 seconds.`, 'No letter fails. The agents go on when the model is back, and each customer gets the money exactly once.', () => withLine(ports.model, (line) => withOwn({ model: line.port }, async (own) => {
    await own.start()
    await own.install(newVersion(runnable()))
    const writing = letters(own)
    await Bun.sleep(1_500)
    await line.goneFor(20_000)
    const at = performance.now()
    await paidOnce(own, await writing)
    return `${LETTERS} of ${LETTERS} paid once, ${s(performance.now() - at)} after it was back`
  })), 6),
  row('OPS-009', 'Resilience', 'P0', 'Studio is away while the Runtime works', `Connect the Runtime with Studio. Then Studio takes no connection for 25 seconds, and ${LETTERS} letters ask for money meanwhile.`, 'All are paid before Studio is back. After that, Studio hears of all of them by itself, within the five minutes in which numbers are told.', () => withLine(Number(new URL(API).port), (line) => withOwn({ studio: line.port, isReal: true }, async (own) => {
    const by = await owner(), runtimes = `${await studio()}/runtimes`
    await own.start()
    const files = newVersion(runnable())
    await own.install(files, await madeUpReport(files, { models: { main: 'scripted' } }))
    const { runtime, pairing } = await by.take<{ runtime: { id: string }; pairing: { code: string } }>(runtimes, { method: 'POST', body: { name: ref('Own') } })
    try {
      const paired = await own.command('studio', 'pair', '--code', pairing.code)
      same(paired.code, 0, `pairing: ${short(paired.text)}`)
      const page = () => by.take<{ state: string; areas: unknown[] | null }>(`${runtimes}/${runtime.id}`)
      await until('Studio hears of the Runtime', async () => (await page()).areas?.length)
      await line.goneFor(25_000, async () => paidOnce(own, await letters(own)))
      const at = performance.now()
      const told = async () => (await by.take<{ days: Array<{ started: number; done: number }> }>(`${runtimes}/${runtime.id}/numbers?days=7`)).days.reduce((sum, { done }) => sum + done, 0)
      await until(`Studio hears of ${LETTERS} runs`, async () => (await told()) === LETTERS, 330_000)
      same((await page()).state, 'connected', 'what Studio says of the Runtime')
      return `${LETTERS} of ${LETTERS} paid once without Studio, which knew of them ${s(performance.now() - at)} after it was back`
    } finally {
      await by.ask(`${runtimes}/${runtime.id}`, { method: 'DELETE' })
    }
  })), 9),
]

const operators: Scenario[] = [
  row('OPS-010', 'Data integrity', 'P0', 'Yesterday\'s database comes back', 'Book 12 refunds, and let one of 800.00 wait for finance. Copy the database. Finance says yes, and 12 more are booked. Then the database is lost: bring the copy back. Send the 12 later orders again, let finance say yes again, and order one that is new.', 'No refund is booked twice: the Runtime finds in the finance system what it does not know any more. The new one waits until an operator has opened the area.', () => withOwn({}, async (own) => {
    await own.start()
    await own.install(newVersion(bench()))
    await compare(own, await order(own, 12, 20))
    const large = ref('large'), waiting = await own.begin('book', { ref: large, invoiceId: await invoice('1000.00'), amount: '800.00' })
    const sayYes = async () => {
      const by = await own.visitor()
      const approval = await until('finance is asked', async () => ((await by.take<{ waitsFor: Array<{ about: string; id: string }> }>(areaPath('work', `/runs/${waiting}`))).waitsFor.find(({ about }) => about === 'approval')?.id))
      same((await by.take<{ outcome: string }>(areaPath('work', `/approvals/${approval}/decide`), { method: 'POST', body: { answer: 'yes', reason: null } })).outcome, 'taken', 'the yes of finance')
      return own.toEnd(waiting, 60_000)
    }
    await until('finance is asked', async () => (await own.run(waiting) as { waitsFor?: unknown[] }).waitsFor?.length)
    const copy = await own.backup()
    same((await sayYes()).state, 'done', 'the large refund')
    const later = await orders(12)
    const send = () => Promise.all(later.map(async (one) => ({ ...one, run: await own.begin(one.way, one.input) })))
    await compare(own, await send())
    // the Runtime writes down every ten seconds how far it is, and sees by that how old a copy is
    await Bun.sleep(12_000)
    await own.kill()
    await own.restore(copy)
    own.forgetVisitors()
    await own.start()
    must(readFileSync(own.log, 'utf8').includes('"database_came_back"'), 'the log does not say that the database came back')
    // whoever sent an order sends it again, and finance is asked again
    await compare(own, await send())
    same((await sayYes()).state, 'done', 'the large refund, after a second yes')
    same((await booked(large)).map(({ amount }) => amount), ['800.00'], 'the large refund in the finance system')
    const [fresh] = await orders(1), run = await own.begin(fresh!.way, fresh!.input)
    await Bun.sleep(5_000)
    same([(await own.run(run)).state, (await booked(fresh!.reference)).length], ['waiting', 0], 'a new order before the area is open')
    const by = await own.visitor()
    await until('an operator may open the area', async () => (await by.ask(areaPath('work', '/recovery/open'), { method: 'POST', body: { reason: 'Compared with the books of finance.' } })).status === 200)
    await compare(own, [{ ...fresh!, run }])
    return '25 refunds of before are there once, and the new one came after the area was open'
  }), 6),
  row('OPS-011', 'Resilience', 'P0', 'Both programs are replaced while people work', 'Two programs work behind one address. For 20 seconds somebody asks for a page and orders a refund five times a second, and never asks twice. Meanwhile one program after the other is replaced by a new one, as at an update.', 'Each request has a good answer, and each refund is booked exactly once.', () => withOwn({ programs: 2 }, async (own) => {
    await Promise.all([own.start(0), own.start(1)])
    await own.install(newVersion(bench()))
    const by = await own.visitor(), bad: string[] = [], all: Order[] = []
    let isOver = false
    const ticks: Array<Promise<void>> = []
    const working = (async () => {
      while (!isOver) {
        ticks.push((async () => {
          const [one] = await orders(1)
          const [started, page] = await Promise.all([
            by.ask<{ runId: string }>(areaPath('work', `/workflows/${one!.way}/runs`), { method: 'POST', body: { input: one!.input } }).catch((error: Error) => ({ status: 0, text: error.message, body: null })),
            by.ask(areaPath('work', '/runs?limit=20')).catch((error: Error) => ({ status: 0, text: error.message, body: null })),
          ])
          if (started.status >= 200 && started.status < 300) all.push({ ...one!, run: started.body!.runId })
          else bad.push(`a start: ${started.status} ${short(started.text, 120)}`)
          if (page.status !== 200) bad.push(`a page: ${page.status} ${short(page.text, 120)}`)
        })())
        await Bun.sleep(200)
      }
    })()
    await Bun.sleep(3_000)
    await own.replace(0)
    await Bun.sleep(2_000)
    await own.replace(1)
    await Bun.sleep(3_000)
    isOver = true
    await working
    await Promise.all(ticks)
    same(bad, [], 'requests without a good answer')
    await compare(own, all)
    return `${all.length} refunds and ${all.length} pages, none lost`
  }), 6),
  row('OPS-012', 'Boundary', 'P1', 'The disk is full', 'The folder for large values lies on a disk of 3 MB. Fill it, order 10 refunds and 5 runs with a large result, and make room after 15 seconds.', 'The program does not end and stays ready, so that everybody can still read, and says that the disk of its files is full. Nothing is lost: all 15 runs end well when there is room again.', async () => {
    const disk = mkdtempSync(join(tmpdir(), 'full-disk-'))
    const isSmall = (await Bun.spawn(['mount', '-t', 'tmpfs', '-o', 'size=3m,mode=777', 'tmpfs', disk], { stderr: 'ignore' }).exited) === 0
    must(isSmall, 'this machine lets nobody make a small disk')
    try {
      return await withOwn({ settings: (text) => text.replace('folder: ./objects', `folder: ${disk}/objects`) }, async (own) => {
        await own.start()
        await own.install(newVersion(bench()))
        const filler = join(disk, 'filler')
        await Bun.spawn(['dd', 'if=/dev/zero', `of=${filler}`, 'bs=1k', 'count=4096'], { stderr: 'ignore' }).exited
        const small = order(own, 10, 20), large = Promise.all(range(5).map(() => own.begin('many', { ref: ref('many'), numbers: range(900) })))
        await Bun.sleep(15_000)
        const isReady = await own.ready(), parts = await own.parts()
        must(own.works(), `the program ended: ${own.lastLines()}`)
        rmSync(filler)
        await compare(own, await small)
        same((await Promise.all((await large).map((id) => own.toEnd(id, 100_000)))).map(({ state }) => state), range(5).map(() => 'done'), 'the runs with a large result')
        must(isReady, 'it said that it is not ready, so nobody could read any more')
        same(parts.objects, 'full', 'the disk of its files')
        return '15 of 15 runs ended well, and it said that the disk is full'
      })
    } finally {
      await Bun.spawn(['umount', disk]).exited
      rmSync(disk, { recursive: true, force: true })
    }
  }, 6),
  row('OPS-013', 'Performance', 'P0', 'Fifteen hundred cases at the same moment', 'Order 1,500 runs that each read an invoice, 100 requests at a time. While they work, ask for the pages of an operator all the time.', 'All are done within three minutes. 95 of 100 pages are there within a second, and the program has less than 700 MB.', () => withOwn({}, async (own) => {
    await own.start()
    await own.install(newVersion(bench()))
    const invoiceId = await invoice(), at = performance.now(), waiting = range(1_500), pages: number[] = []
    const by = await own.visitor()
    let isOver = false, most = 0
    const looking = (async () => {
      const paths = ['/runs?limit=50', '/inbox?limit=50', '/agents', '/troubles']
      for (let i = 0; !isOver; i++) {
        const began = performance.now()
        await by.take(areaPath('work', paths[i % paths.length]!))
        pages.push(performance.now() - began)
        most = Math.max(most, Number(/VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${own.pid()}/status`, 'utf8'))?.[1]) / 1024)
        await Bun.sleep(50)
      }
    })()
    let taken = 0, all = 0
    try {
      await Promise.all(range(100).map(async () => {
        while (waiting.pop() !== undefined) await own.begin('look', { ref: ref('flood'), invoiceId })
      }))
      taken = performance.now() - at
      await until('all runs are over', async () => (await own.sql<{ n: number }>(`SELECT count(*)::int AS n FROM runs WHERE ended_at IS NULL`))[0]!.n === 0, 180_000 - taken)
      all = performance.now() - at
    } finally {
      isOver = true
      await looking
    }
    const states = await own.sql<{ state: string; n: number }>(`SELECT state, count(*)::int AS n FROM runs GROUP BY state`)
    same(states.map(({ state, n }) => [state, n]), [['done', 1_500]], 'how they ended')
    const p95 = pages.toSorted((a, b) => a - b)[Math.floor(pages.length * 0.95)]!
    must(p95 < 1_000, `95 of 100 pages took up to ${s(p95)}`)
    must(most < 700, `the program had ${most.toFixed(0)} MB`)
    return `1,500 taken in ${s(taken)} and done after ${s(all)}, 95 of 100 of ${pages.length} pages within ${p95.toFixed(0)} ms, at most ${most.toFixed(0)} MB`
  }), 6),
  row('OPS-014', 'Usability', 'P1', 'Twelve mistakes in the settings', 'Start the program with one mistake each: no database, a word for a port, a line too many, a time zone that is none, an area twice, a role without people, a key that is no key, a variable that is not set, a file that is not there, YAML that cannot be read, http for an address outside, and nothing at all.', 'It ends with 2 within 20 seconds each time, names the place in the file, and prints no secret.', () => withOwn({}, async (own) => {
    const good = own.settingsText()
    const wrong: Array<[string, string, RegExp]> = [
      ['no database', good.replace(/^database:.*\n/m, ''), /database/],
      ['a word for a port', good.replace(/^listen: .*$/m, 'listen: 127.0.0.1:many'), /listen/],
      ['a line too many', `${good}colour: blue\n`, /colour/],
      ['no such time zone', good.replace('Europe/Berlin', 'Europe/Atlantis'), /timeZone/],
      ['the same area twice', `${good}${good.slice(good.indexOf('  work:\n    name'))}`, /line \d+\): has the same setting twice/],
      ['a person who is no person', good.replace('[admin@acme.test] } }', '[17] } }'), /finance-head/],
      ['a key that is no key', good.replace(/publicKey: \{ file: .*? \}/, `publicKey: { file: ${own.log} }`), /publicKey|releases/],
      ['a variable that is not set', good.replace('OWN_DATABASE_URL', 'NOT_SET_ANYWHERE'), /NOT_SET_ANYWHERE/],
      ['a file that is not there', good.replace(/key: \{ file: .*? \}/, 'key: { file: ./gone.key }'), /gone\.key|encryptionKeys/],
      ['YAML that cannot be read', good.replace('areas:\n', 'areas: [\n'), /line|YAML/i],
      ['http to an address outside', good.replace(/issuer: http:\/\/[^,]*/, 'issuer: http://sign-in.example.test'), /signIn/],
      ['nothing at all', '', /address|empty|settings/],
    ]
    writeFileSync(own.log, 'this is no key\n')
    const said = await Promise.all(wrong.map(async ([what, text, names]) => {
      const { code, text: answer, ms } = await own.tryStart(text)
      must(code === 2, `${what}: it ended with ${code}: ${short(answer)}`)
      must(names.test(answer), `${what}: the place is not named: ${short(answer)}`)
      for (const secret of own.secrets()) must(!answer.includes(secret), `${what}: a secret is printed`)
      return ms
    }))
    return `${wrong.length} mistakes named, after ${s(Math.max(...said))} at most`
  }), 3),
  row('OPS-015', 'Security', 'P0', 'No secret in the log and in the database', 'Book refunds while the finance system hangs and the program is killed, and send wrong requests. Then search the log and a copy of the whole database for the key of the finance system, the login of the database, the secret of the sign-in and the cookies of the people.', 'None of them is there.', () => withLine(ports.business, (line) => withOwn({ finance: line.port }, async (own) => {
    await own.start()
    await own.install(newVersion(patient()))
    const by = await own.visitor(), cookies = by.cookies.split('; ').map((pair) => pair.slice(pair.indexOf('=') + 1)).filter((value) => value.length > 15)
    must(cookies.length > 0, 'the person has no cookie')
    const ordering = order(own, 20, 100)
    await Bun.sleep(800)
    await line.silentFor(5_000)
    await own.kill()
    await own.start()
    await Promise.all(['/runs?limit=x', '/none', '/runs/none'].map((path) => by.ask(areaPath('work', path))))
    await compare(own, await ordering)
    const copy = readFileSync(await own.backup()), log = readFileSync(own.log)
    must(copy.includes('finance-lead'), 'the copy cannot be searched')
    const found = [...own.secrets(), ...cookies].flatMap((secret, i) => [[copy, 'the database'], [log, 'the log']].flatMap(([where, name]) => ((where as Buffer).includes(secret) ? [`secret ${i + 1} is in ${name as string}`] : [])))
    same(found, [], 'secrets')
    return `${own.secrets().length + cookies.length} secrets, ${(copy.length / 1e6).toFixed(1)} MB of database and ${(log.length / 1e6).toFixed(1)} MB of log`
  })), 6),
  row('OPS-016', 'Usability', 'P2', 'The database has no room for one more program', 'Let the database take five connections and start the program, which needs more of them. Then give it room and start it again.', 'It ends within 10 seconds with a sentence that says that the database takes no more connections, and prints no lines of code. With room it starts.', () => withOwn({}, async (own) => {
    const sql = new SQL(clusterUrl(ports.postgres, 'postgres'), { max: 1 })
    try {
      await own.start()
      await own.stop()
      await sql.unsafe(`alter database "${own.name}" connection limit 5`)
      const { code, text, ms } = await own.tryStart(own.settingsText())
      same(code, 1, 'the code at the end')
      const said = text.split('\n').filter((line) => line.trim() !== '' && !line.startsWith('{'))
      must(said.length === 1 && /takes no more connections/.test(said[0]!), `it said: ${short(said.join(' | '))}`)
      must(ms < 10_000, `it took ${s(ms)}`)
      await sql.unsafe(`alter database "${own.name}" connection limit -1`)
      return `after ${s(ms)}: "${said[0]}" With room it started in ${s(await own.start())}`
    } finally {
      await sql.end()
    }
  }), 3),
]

// ── Studio itself ────────────────────────────────────────────────────────────

const ONE = 'documents/one.md', TWO = 'documents/two.md'
const page = (title: string, n: number): string => `---\nid: ${title}\ntitle: ${title}\n---\n\n# ${title}\n\nNumber ${n}\n`
const pair = (n: number): TextFile[] => [{ path: ONE, content: page('one', n) }, { path: TWO, content: page('two', n) }]
const numberIn = (files: readonly TextFile[], path: string): string | undefined => /^Number (\d+)$/m.exec(files.find((file) => file.path === path)?.content ?? '')?.[1]
/** Somebody who saves two files together again and again, each time with the next number, and looks at the newest version when nobody answered. */
async function saveOn(own: OwnStudio, isOver: () => boolean): Promise<{ id: string; saves: number; lost: number }> {
  const by = await owner(), { id } = await project(pair(0))
  let base = 1, saves = 0, lost = 0
  for (let n = 1; !isOver(); n++) {
    const answer = await own.ask(by, await at(id, '/versions'), { method: 'POST', body: { base, files: pair(n) }, timeoutMs: 20_000 })
    if (answer?.status === 201 || answer?.status === 200) {
      saves++
      base = (answer.body.version?.version ?? answer.body.version) as number
      must(Number.isInteger(base), `a save answered ${short(answer.text)}`)
      continue
    }
    must(answer === null || answer.status >= 500 || answer.status === 409, `a save answered ${answer?.status} ${short(answer?.text)}`)
    lost++
    await Bun.sleep(300)
    base = (await newest(id)).version
  }
  return { id, saves, lost }
}
/** Each version holds both files with the same number, no number comes twice, and the versions have no gap. */
async function checkVersions({ id, saves }: { id: string; saves: number }): Promise<number> {
  const { version } = await newest(id), by = await owner()
  must(version > saves, `${saves} saves were taken, and the newest version is ${version}`)
  const numbers = await Promise.all(range(version).map(async (i) => {
    const { files } = await by.take<{ files: TextFile[] }>(await at(id, `/versions/${i + 1}/package`))
    const both = [numberIn(files, ONE), numberIn(files, TWO)]
    must(both[0] !== undefined && both[0] === both[1], `version ${i + 1} has ${both.join(' and ')}`)
    return both[0]
  }))
  same(new Set(numbers).size, numbers.length, 'numbers that are there once')
  return version
}

const service: Scenario[] = [
  row('OPS-101', 'Data integrity', 'P0', 'Studio is killed while people save', 'In eight projects somebody saves two files together, again and again. Kill Studio\'s service (kill -9) five times meanwhile, and start it again.', 'Every save that was answered is there. Each version has both files of one save, never one of them, and no save is there twice.', () => withOwnStudio({}, async (own) => {
    await own.start()
    let isOver = false
    const saving = Promise.all(range(8).map(() => saveOn(own, () => isOver)))
    for (const _ of range(5)) {
      await Bun.sleep(2_000 + Math.random() * 1_000)
      await own.end(0, 'SIGKILL')
      await own.start()
    }
    await Bun.sleep(1_000)
    isOver = true
    const all = await saving
    const lost = all.reduce((sum, one) => sum + one.lost, 0)
    must(lost > 0, 'no save was cut off')
    const versions = await Promise.all(all.map(checkVersions))
    return `${all.reduce((sum, { saves }) => sum + saves, 0)} saves answered and ${lost} cut off, ${versions.reduce((a, b) => a + b)} versions, each whole`
  }), 6),
  row('OPS-102', 'Resilience', 'P0', 'The database of Studio is away for 15 seconds', 'Open projects and save in four of them all the time. Cut every connection of the service to its database and take none for 15 seconds.', 'The service does not end. Each request is answered within ten seconds, with 503 and a sentence that a person understands. Afterwards everything works again within five seconds, and no version is half.', () => withLine(databasePort(), (line) => withOwnStudio({ database: line.port }, async (own) => {
    await own.start()
    const by = await owner(), list = `${await studio()}/projects`, seen = new Map<number, number>()
    let isOver = false, slowest = 0
    const saving = Promise.all(range(4).map(() => saveOn(own, () => isOver)))
    await Bun.sleep(2_000)
    await line.goneFor(15_000, async () => {
      for (const end = performance.now() + 13_000; performance.now() < end; await Bun.sleep(400)) {
        const answer = await own.ask(by, list)
        must(answer, 'a request had no answer')
        slowest = Math.max(slowest, answer.ms)
        seen.set(answer.status, (seen.get(answer.status) ?? 0) + 1)
        if (answer.status !== 200) refusal(answer, 503, 'without a database')
      }
      must(!(await own.ready()), 'it says that it is ready without a database')
    })
    const back = performance.now()
    await until('the service works again', async () => (await own.ask(by, list))?.status === 200, 20_000)
    const after = performance.now() - back
    must(own.works(), 'the service ended')
    must(slowest < 10_000, `an answer took ${s(slowest)}`)
    must(after < 5_000, `it took ${s(after)} until it worked again`)
    await Bun.sleep(2_000)
    isOver = true
    const versions = await Promise.all((await saving).map(checkVersions))
    return `answers while it was away: ${[...seen].map(([status, times]) => `${times} times ${status}`).join(', ')}, the slowest after ${s(slowest)}, well again after ${s(after)}, ${versions.reduce((a, b) => a + b)} versions, each whole`
  })), 6),
  row('OPS-103', 'Resilience', 'P0', 'Studio is updated while people work', 'Two programs work behind one address. People open pages and save all the time and never ask twice. Meanwhile one program after the other is replaced.', 'Each request has a good answer, and each save is there.', () => withOwnStudio({ programs: 2 }, async (own) => {
    await Promise.all([own.start(0), own.start(1)])
    const by = await owner(), base = await studio(), bad: string[] = []
    let isOver = false, pages = 0
    const saving = Promise.all(range(4).map(() => saveOn(own, () => isOver)))
    const reading = Promise.all(['/projects', '/agents', '/runtimes', '/store'].map(async (path) => {
      while (!isOver) {
        const answer = await own.ask(by, `${base}${path}`)
        pages++
        if (answer?.status !== 200) bad.push(`${path}: ${answer?.status ?? 'no answer'} ${short(answer?.text ?? '', 120)}`)
        await Bun.sleep(50)
      }
    }))
    const codes: number[] = []
    for (const which of [0, 1]) {
      await Bun.sleep(1_500)
      codes.push(await own.replace(which))
    }
    await Bun.sleep(1_500)
    isOver = true
    await reading
    const all = await saving
    same(bad, [], 'pages without a good answer')
    same(codes, [0, 0], 'the codes at the end')
    same(all.map(({ lost }) => lost), [0, 0, 0, 0], 'saves without a good answer')
    await Promise.all(all.map(checkVersions))
    return `${pages} pages and ${all.reduce((sum, { saves }) => sum + saves, 0)} saves, none lost`
  }), 6),
  row('OPS-104', 'Performance', 'P0', 'Twenty people work in Studio at once', 'Twenty at a time open the pages of Studio for 20 seconds, in a project of an agent with tests and a business map: the lists, a project, its files, its map, its tests, its release, a comparison of versions, the store and the agents.', '95 of 100 answers are there within a second and 99 of 100 within three, on a test machine that does everything else too. None is an error.', async () => {
    const people = await Promise.all([owner(), admin(), editor(), member(), viewer()]), base = await studio()
    const { id } = await project(runnable()), by = people[0]!
    must((await save(by, id, 1, [{ path: 'documents/note.md', content: page('note', 1) }])).status < 300, 'the second version was not saved')
    const inIt = `/projects/${id}`
    const paths = ['', '/projects', inIt, `${inIt}/versions`, `${inIt}/versions/2`, `${inIt}/versions/2/files`, `${inIt}/versions/2/package`, `${inIt}/compare?from=1&to=2`, `${inIt}/map`, `${inIt}/tests`, `${inIt}/release`, `${inIt}/releases`, `${inIt}/tries`, '/agents', '/runtimes', '/store', '/texts']
    for (const path of paths) same((await by.ask(`${API}${base}${path}`)).status, 200, path || 'the first page')
    const took = new Map<string, number[]>(paths.map((path) => [path, []])), bad: string[] = [], end = performance.now() + 20_000
    await Promise.all(range(20).map(async (who) => {
      for (let i = who; performance.now() < end; i++) {
        const path = paths[i % paths.length]!, answer = await people[who % people.length]!.ask(`${API}${base}${path}`)
        took.get(path)!.push(answer.ms)
        if (answer.status !== 200) bad.push(`${path} ${answer.status}`)
        await Bun.sleep(100)
      }
    }))
    same(bad.slice(0, 5), [], 'errors')
    const at95 = (all: number[], part = 0.95): number => all.toSorted((a, b) => a - b)[Math.floor(all.length * part)]!
    const all = [...took.values()].flat(), [p95, p99] = [at95(all), at95(all, 0.99)]
    const slowest = [...took].map(([path, some]) => [path.replace(id, '…') || '/', at95(some)] as const).toSorted((a, b) => b[1] - a[1]).slice(0, 3)
    const said = `${all.length} answers, 95 of 100 within ${p95.toFixed(0)} ms, 99 of 100 within ${p99.toFixed(0)} ms; the slowest: ${slowest.map(([path, ms]) => `${path} ${ms.toFixed(0)} ms`).join(', ')}`
    must(p95 < 1_000 && p99 < 3_000, said)
    return said
  }, 4),
  row('OPS-105', 'Security', 'P1', 'One person asks without end', 'With the limits of a real installation, one person asks for the list of projects 800 times as fast as possible, and somebody else opens it meanwhile.', 'The one is told to wait, with how long. The other one notices nothing.', () => withOwnStudio({ settings: { PLATFORM_RATE_LIMIT_FACTOR: '1' } }, async (own) => {
    await own.start()
    const list = `${await studio()}/projects`, [fast, other] = await Promise.all([member(), viewer()])
    const answers: Array<Answer | null> = [], waiting = range(800)
    let isOver = false
    const asking = Promise.all(range(20).map(async () => { while (waiting.pop() !== undefined) answers.push(await own.ask(fast, list)) }))
    void asking.finally(() => { isOver = true })
    const calm: number[] = []
    for (; !isOver; await Bun.sleep(150)) calm.push((await own.ask(other, list))?.status ?? 0)
    await asking
    same([...new Set(calm)], [200], 'the answers of the other person')
    const told = answers.filter((answer) => answer?.status === 429)
    must(told.length > 0 && told.every((answer) => Number(answer!.headers.get('retry-after')) > 0), `nobody was told to wait: ${short([...new Set(answers.map((answer) => answer?.status))])}`)
    same([...new Set(answers.map((answer) => answer?.status))].toSorted(), [200, 429], 'the answers')
    refusal(told[0]!, 429, 'too many requests')
    return `${answers.length - told.length} of 800 answered, then "wait ${told[0]!.headers.get('retry-after')} seconds"`
  }), 4),
]

export default [...faults, ...services, ...operators, ...service] satisfies Scenario[]
