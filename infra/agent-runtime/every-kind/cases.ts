/**
 * Cases of the package `every-kind`: each one stops where its workflow has to wait, and goes on when somebody answers. Which version of the
 * Runtime is there at which moment is the business of the test. What is asked of the database are columns that every version has.
 */
import { defineFunction, startWorker } from '@nexgile/adk/worker'
import { decimal } from '@nexgile/adk'
import { answerIn } from '../../load/agents/faults/outside.ts'
import { type Installation, until, type Who } from '../../load/agents/installation.ts'
import type { Company } from './company.ts'
import type { Place } from './package.ts'

const DAY = 86_400_000
const PDF = new TextEncoder().encode('%PDF-1.4 a paper for the test of an update')

interface Case {
  id: string
  place: Place
  runId: string
  /** What somebody still has to do, in this order. */
  moves: Move[]
  expected: { output: object | null; paid: Record<string, string[]> }
}

interface Move {
  /** Null: the case is not there yet. */
  ready(): Promise<string | null>
  /** `id`: what `ready` has found. */
  make(id: string): Promise<void>
}

export class OpenCases {
  private readonly cases: Case[] = []
  private readonly behind: Case[] = []
  private doorKey: Promise<string> | null = null
  private turn = 0

  constructor(
    private readonly world: Installation,
    private readonly company: Company,
    /** A program of the older version answers 500 to who acts on a case that the newer one goes on with (#1533). People press once more. */
    private readonly oldAnswersWithErrors = false,
  ) {}

  /** One new case for each place. Those that wait for a time go on after `seconds`. */
  async begin(group: string, places: readonly Place[], seconds: number): Promise<void> {
    await Promise.all(places.map(async (place) => {
      const id = `${place}-${group}-1`
      const input = { invoiceId: id, until: new Date(Date.now() + seconds * 1000).toISOString(), parts: ['a', 'b', 'c'].map((part) => `${id}.${part}`) }
      if (place === 'failed') this.company.setBroken(id, true)
      const runId = place === 'door' ? await this.comeToTheDoor(id) : (await this.post('program', `/workflows/${place}/runs`, { input }, ({ isNew }) => isNew)).runId
      const one: Case = { id, place, runId, moves: [], expected: { output: {}, paid: {} } }
      Object.assign(one, this.wayOf(one))
      ;(place === 'line' ? this.behind : this.cases).push(one)
    }))
  }

  /** Every case is where the next one has to do something, or over. */
  async settle(groups: readonly string[]): Promise<void> {
    await Promise.all(this.of(groups).map(async (one) => {
      const [next] = one.moves
      if (next) await this.see(one, 'its next place', () => next.ready())
    }))
  }

  /** The next move of each case of these groups. */
  async move(groups: readonly string[]): Promise<void> {
    await Promise.all(this.of(groups).map((one) => this.moveOne(one)))
  }

  /** Every move that is left, up to the end of each run. */
  async finish(groups: readonly string[]): Promise<void> {
    await Promise.all(this.of(groups).map(async (one) => {
      while (one.moves.length > 0) await this.moveOne(one)
      await this.see(one, 'its end', async () => (await this.run(one)).ended)
    }))
  }

  /** The cases that are let in one after the other, the oldest first. */
  async finishTheLine(): Promise<void> {
    for (const one of this.behind) {
      while (one.moves.length > 0) await this.moveOne(one)
      await this.see(one, 'its end', async () => (await this.run(one)).ended)
    }
  }

  /** What is not as it would be without an update, by case. Nothing: everything is right. */
  async mistakes(): Promise<Record<string, unknown>> {
    const wrong: Record<string, unknown> = {}
    for (const one of [...this.cases, ...this.behind]) {
      const { state, output, error } = await this.run(one)
      const paid = Object.fromEntries([...this.company.paid].filter(([place]) => place.startsWith(`${one.id}/`)).map(([place, amounts]) => [place.slice(one.id.length + 1), amounts]))
      const [is, must] = [{ state, output, paid }, { state: 'done', ...one.expected }]
      if (!Bun.deepEquals(is, must)) wrong[one.id] = { is, must, error }
    }
    return wrong
  }

  /**
   * Asks each program for everything that the Console shows, and answers what it could not say. `an older one`: it may say of a record that only a
   * newer version can check it, and nothing else.
   */
  async unreadable(by: 'the version that wrote it' | 'an older one'): Promise<string[]> {
    const { world } = this
    const ids = JSON.stringify([...this.cases, ...this.behind].map(({ runId }) => runId))
    const of = (table: string) => world.owner.unsafe(`select id from ${table} where run_id in (select id from runs where case_id in (select case_id from runs where id in (select jsonb_array_elements_text($1::text::jsonb))))`, [ids]) as Promise<Array<{ id: string }>>
    const paths = [
      ...(await world.owner<Array<{ id: string }>>`select id from runs`).flatMap(({ id }) => [`/runs/${id}`, `/runs/${id}/events`, `/runs/${id}/check`]),
      ...(await of('approvals')).map(({ id }) => `/approvals/${id}`),
      ...(await of('questions')).map(({ id }) => `/questions/${id}`),
      '/runs', '/inbox', '/troubles', '/starts', '/stops', '/costs', '/agents', '/unknown-results',
    ]
    const wrong: string[] = []
    // the requests go to the programs in turn, so each program gets each path
    for (const path of paths) {
      for (const _ of world.programs) {
        const { status, body } = await world.call(path.startsWith('/approvals') || path.startsWith('/questions') || path === '/inbox' ? 'lead' : 'operator', 'GET', path)
        const problem = path.endsWith('/check') ? (body as { problem?: { code: string } | null }).problem : null
        if (status !== 200 || (problem && !(by === 'an older one' && problem.code === 'newer'))) wrong.push(`${path}: ${status} ${JSON.stringify(body).slice(0, 300)}`)
      }
    }
    return wrong
  }

  /** Everything holds until the answer is called. */
  async stop(): Promise<() => Promise<void>> {
    const { stop } = await this.post('operator', '/stops', { covers: 'area', form: 'pause', reason: 'The version changes.' })
    return async () => {
      const { status, body } = await this.world.call('operator', 'DELETE', `/stops/${stop.stopId}`, { reason: 'The version has changed.' })
      if (status >= 300) throw new Error(`The stop was not taken away: ${status} ${JSON.stringify(body)}`)
    }
  }

  private of(groups: readonly string[]): Case[] {
    return this.cases.filter(({ id }) => groups.includes(id.split('-')[1]!))
  }

  private async moveOne(one: Case): Promise<void> {
    const next = one.moves.shift()
    if (next) await next.make(await this.see(one, 'its next place', () => next.ready()))
  }

  private async see(one: Case, what: string, look: () => Promise<string | null>): Promise<string> {
    return until(`${what}: ${one.id}`, look, 90_000).catch(async (error: Error) => {
      const steps = await this.world.owner`select key, state, attempt, error from run_steps where run_id in (select id from runs where case_id = (select case_id from runs where id = ${one.runId})) order by started_at`
      throw new Error(`${error.message}. ${JSON.stringify({ run: await this.run(one), steps })}`)
    })
  }

  private async run({ runId }: Case): Promise<{ state: string; output: unknown; error: unknown; ended: string | null }> {
    const [row] = await this.world.owner<Array<{ state: string; output: { inline?: unknown } | null; error: unknown }>>`select state, output, error from runs where id = ${runId}`
    const { state, output, error } = row!
    return { state, output: output?.inline ?? output, error, ended: ['done', 'failed', 'canceled', 'overdue'].includes(state) ? state : null }
  }

  // ── What somebody does ──────────────────────────────────────────────────────────────────────────────────────────────

  private async post(who: Who, path: string, body: unknown, holds: (body: any) => boolean = () => true): Promise<any> {
    let answer = await this.world.call(who, 'POST', path, body)
    // the programs are asked in turn, and other cases ask between
    for (let more = 0; more < 10 && this.oldAnswersWithErrors && answer.status === 500; more++) answer = await this.world.call(who, 'POST', path, body)
    if (answer.status >= 300 || !holds(answer.body)) throw new Error(`${path} answered ${answer.status} ${JSON.stringify(answer.body)}`)
    return answer.body
  }

  /** The open entry of a table that belongs to the case, also to a run that its run has started. */
  private async open(table: 'questions' | 'approvals', { runId }: Case): Promise<string | null> {
    const [found] = await this.world.owner.unsafe(`select id from ${table} where state = 'open' and run_id in (select id from runs where case_id = (select case_id from runs where id = $1))`, [runId])
    return (found as { id: string } | undefined)?.id ?? null
  }

  private event(key: string, value: object): Move {
    return {
      ready: async () => ((await this.world.owner<Array<{ step: string }>>`select step from event_waits where key = ${key}`)[0] ? key : null),
      make: async () => void (await this.post('program', '/events', { event: 'parcel-came', key, value }, ({ heard }) => heard === 1)),
    }
  }

  private answer(one: Case, answer: object, before: (question: string) => Promise<object> = async () => ({})): Move {
    return {
      ready: () => this.open('questions', one),
      make: async (id) => void (await this.post('lead', `/questions/${id}/answer`, { answer: { ...answer, ...(await before(id)) } }, ({ outcome }) => outcome === 'taken')),
    }
  }

  private yes(one: Case, who: Who = 'lead'): Move {
    return { ready: () => this.open('approvals', one), make: async (id) => void (await this.post(who, `/approvals/${id}/decide`, { answer: 'yes' }, ({ outcome }) => outcome === 'taken')) }
  }

  private wayOf(one: Case): Pick<Case, 'moves' | 'expected'> {
    const { id, place } = one
    const came = { amount: '11.00', note: 'It came.' }
    switch (place) {
      case 'time':
        return { moves: [], expected: { output: { refundId: `rf-${id}/time` }, paid: { time: ['10.00'] } } }
      case 'event':
        return { moves: [this.event(id, came)], expected: { output: { note: came.note }, paid: { event: ['11.00'] } } }
      case 'form': {
        const paper = async (question: string) => {
          const { file } = await this.post('lead', `/questions/${question}/files?field=paper&name=paper.pdf&type=application/pdf`, PDF, ({ outcome }) => outcome === 'taken')
          return { paper: file.id }
        }
        return { moves: [this.answer(one, { way: 'part', number: '7', day: '2026-12-24', words: 'Because.' }, paper)], expected: { output: { way: 'part', number: '7', day: '2026-12-24', words: 'Because.' }, paid: { form: ['15.00'] } } }
      }
      case 'rule':
        return { moves: [this.answer(one, { amount: '13.00' })], expected: { output: { amount: '13.00' }, paid: { rule: ['13.00'] } } }
      case 'yes':
        return { moves: [this.yes(one)], expected: { output: { refundId: `rf-${id}/yes` }, paid: { yes: ['700.00'] } } }
      case 'two':
        return { moves: [this.yes(one), this.yes(one, 'second')], expected: { output: { refundId: `rf-${id}/two` }, paid: { two: ['9000.00'] } } }
      case 'child':
        return { moves: [this.event(id, came)], expected: { output: { amount: '11.00' }, paid: { inside: ['11.00'], child: ['11.00'] } } }
      case 'list': {
        const parts = ['a', 'b', 'c'].map((part, at) => ({ key: `${id}.${part}`, amount: `${at + 1}.50` }))
        return { moves: parts.map(({ key, amount }) => this.event(key, { amount })), expected: { output: { all: parts.map(({ key, amount }) => ({ amount, refundId: `rf-${id}/${key}` })) }, paid: Object.fromEntries(parts.map(({ key, amount }) => [key, [amount]])) } }
      }
      case 'rounds':
        return { moves: [this.answer(one, { way: 'no', words: 'First.' }), this.answer(one, { way: 'no', words: 'Second.' }), this.answer(one, { way: 'yes', words: 'Third.' })], expected: { output: { words: 'Third.' }, paid: { rounds: ['12.00'] } } }
      case 'beside':
        return { moves: [this.event(id, came), this.answer(one, { words: 'Yes.' })], expected: { output: { words: 'Yes.', amount: '11.00' }, paid: { a: ['1.00'], b: ['2.00'], c: ['3.00'], beside: ['11.00'] } } }
      case 'changed': {
        const change = async () => {
          this.company.setAmount(id, '45.00')
          return {}
        }
        return { moves: [this.answer(one, { words: 'Pay it.' }, change)], expected: { output: { amount: '45.00', words: 'Pay it.' }, paid: { changed: ['45.00'] } } }
      }
      case 'failed':
        return {
          moves: [{
            ready: async () => ((await this.run(one)).state === 'failed' ? one.runId : null),
            make: async () => {
              this.company.setBroken(id, false)
              // in the first moment after its end, a run cannot go on yet
              await until(`${id} let go again`, async () => (await this.world.call('operator', 'POST', `/runs/${one.runId}/retry-step`, { step: 'entry', reason: 'The register is open again.' })).status < 300, 10_000)
              await until(`${id} going on`, async () => (await this.run(one)).state !== 'failed')
            },
          }],
          expected: { output: { entry: `entry of ${id}` }, paid: { failed: ['20.00'] } },
        }
      case 'agent':
        return { moves: [this.answer(one, { amount: '14.00' }), this.yes(one)], expected: { output: { said: `3 tools for ${id}` }, paid: { agent: ['600.00'], last: ['5.00'] } } }
      case 'door': {
        const pay = { invoiceId: id, part: 'agent', amount: '600.00' }
        const fetchIt: Move = {
          ready: async () => (await this.world.owner<Array<{ id: string }>>`select id from approvals where run_id = ${one.runId}`)[0]!.id,
          make: async (approvalId) => {
            // asked again it is the same payment, whichever version was asked before
            for (let times = 0; times < 3; times++) await this.atTheDoor(id, 'state_of_approval', { approvalId }, 'done')
            await this.atTheDoor(id, 'pay', pay, 'done')
            await this.atTheDoor(id, 'pay', { ...pay, part: 'small', amount: '5.00' }, 'done')
            await this.atTheDoor(id, 'close_case', {}, 'done')
          },
        }
        return { moves: [this.yes(one), fetchIt], expected: { output: null, paid: { agent: ['600.00'], small: ['5.00'] } } }
      }
      case 'line':
        return { moves: [this.event(id, came)], expected: { output: { note: came.note }, paid: { line: ['11.00'] } } }
      case 'worker': {
        const tax = async () => (await this.world.owner<Array<{ state: string }>>`select state from run_steps where run_id = ${one.runId} and key = 'tax'`)[0]?.state
        // a worker takes what waits, so the case may have had one already that came for another case
        const ready = async () => (['waiting', 'done'].includes((await tax()) ?? '') ? id : null)
        const make = async () => {
          if ((await tax()) !== 'done') await this.withWorker(async () => void (await until(`the tax of ${id}`, async () => (await tax()) === 'done')))
        }
        return { moves: [{ ready, make }], expected: { output: { tax: '9.50' }, paid: { worker: ['9.50'] } } }
      }
    }
  }

  /** The agent of another kit begins a case: it reads, and asks for what needs a person. */
  private async comeToTheDoor(id: string): Promise<string> {
    await this.atTheDoor(id, 'get-invoice', { invoiceId: id }, 'done')
    await this.atTheDoor(id, 'pay', { invoiceId: id, part: 'agent', amount: '600.00' }, 'waits_for_approval')
    const [run] = await this.world.owner<Array<{ id: string }>>`select r.id from runs r join cases c on c.area_id = r.area_id and c.id = r.case_id where c.key = ${id}`
    return run!.id
  }

  /** One call of a tool, at one program after the other, as a balancer gives it on. */
  private async atTheDoor(caseKey: string, tool: string, input: object, must: string): Promise<void> {
    this.doorKey ??= this.post('operator', '/access-keys', { name: 'The clerk of another kit', role: 'agent', agent: { package: 'every-kind', agent: 'clerk', workflow: 'door' }, endsAt: new Date(Date.now() + DAY).toISOString() }).then(({ key }) => key as string)
    const { programs } = this.world
    const response = await fetch(`${programs[this.turn++ % programs.length]!.address}/api/v1/door/mcp`, {
      method: 'POST',
      headers: { authorization: `Bearer ${await this.doorKey}`, 'nexgile-case': caseKey, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tool, arguments: input } }),
    })
    const text = await response.text()
    if (answerIn(text)?.state !== must) throw new Error(`${tool} in ${caseKey} was not "${must}" at the door: ${response.status} ${text.slice(0, 500)}`)
  }

  /** The action worker of the customer is there for a while. */
  private async withWorker(work: () => Promise<void>): Promise<void> {
    const { key } = await this.post('operator', '/access-keys', { name: 'The worker', role: 'worker', worker: { connection: 'own', functions: ['tax'] }, endsAt: new Date(Date.now() + DAY).toISOString() })
    const tax = defineFunction({ name: 'tax', version: '1', kind: 'read', input: { amount: decimal() }, output: { tax: 'decimal' }, run: async () => ({ tax: '9.50' }) })
    const worker = startWorker({ address: this.world.programs.at(-1)!.address, key, connection: 'own', functions: [tax], log: () => {}, stopsAtSignals: false, blockedSeconds: 0 })
    try {
      await Promise.race([work(), worker.ended.then(() => Promise.reject(new Error('The worker ended.')))])
    } finally {
      await worker.stop({ withinSeconds: 1 })
    }
  }
}
