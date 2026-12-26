/**
 * The queries of the inbox against a plain list in memory. Approvals and questions that nobody would think of are added, moved, ended, used
 * and given back in any order, and after each few steps every query has to answer what a filter over the list does: exactly these rows, in
 * this order. To try more: `INBOX_ROUNDS=30-60`.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { type Random, randomFrom } from '../../testing/random.ts'
import {
  addApproval, addDecision, addQuestion, addQuestionFile, type ApprovalRow, type AreaTx, countInbox, endApproval, endQuestion, endSignal, getApproval, getQuestion, giveApprovalBack, holdLiveInbox,
  type InboxQuestion, listApprovalsAlike, listApprovalsOfRequest, listDue, listInbox, listLiveApprovals, listOpenQuestions, listQuestionFiles, listQuestionsAbout,
  listSameQuestions, listSignalsDue, lockApprovalsLike, moveApproval, moveQuestion, nextOfInbox, noteNothingDone, putArea, putPerson, type QuestionRow, sha256, useApproval,
} from '../index.ts'
import { addTestRelease, addTestRun, createTestStore, type TestStore } from '../testing/index.ts'

const [FIRST = 1, LAST = 4] = (process.env.INBOX_ROUNDS ?? '').split('-').filter(Boolean).map(Number)
const PEOPLE = ['ada', 'ben']
const START = Date.UTC(2027, 0, 4, 9)
const at = (minute: number) => new Date(START + minute * 60_000)

let t: TestStore
beforeAll(async () => {
  t = await createTestStore()
  await t.store.asAdministrator(async (tx) => {
    for (const id of PEOPLE) await putPerson(tx, { id, issuer: 'https://sign-in.acme.test', subject: id, email: `${id}@acme.test`, name: id.toUpperCase(), at: at(0) })
  })
})
afterAll(() => t?.drop())

/** Two workflows. No two runs have the same id, also not in two areas. */
const runsOf = (area: string) => ['refund', 'refund', 'delivery'].map((workflow, index) => ({ id: `run-${index + 1}-${area}`, workflow }))
async function addArea(area: string): Promise<void> {
  await t.store.asAdministrator((tx) => putArea(tx, { id: area, name: area, timeZone: 'Europe/Berlin', at: at(0) }))
  const releaseId = await addTestRelease(t.store, area)
  for (const run of runsOf(area)) await addTestRun(t.store, area, { ...run, releaseId })
}

type Approval = Omit<ApprovalRow, 'caseId' | 'releaseDigest'> & { nextAt: Date | null }
type Question = Omit<QuestionRow, 'caseId' | 'releaseDigest'> & { nextAt: Date | null }
type Row = Approval | Question
const isApproval = (row: Row): row is Approval => 'digest' in row

/** What the tables should hold, and the rules of the queries in plain words. */
class Plain {
  readonly approvals: Approval[] = []
  readonly questions: Question[] = []
  readonly saidYes: Array<{ approvalId: string; person: string }> = []
  constructor(private readonly runs: ReturnType<typeof runsOf>) {}

  /** Of the times that are equal, the id decides. */
  static order<T extends { id: string }>(rows: readonly T[], time: (row: T) => Date | null, newestFirst = false): T[] {
    const sign = newestFirst ? -1 : 1
    return [...rows].sort((a, b) => sign * ((time(a)?.getTime() ?? 0) - (time(b)?.getTime() ?? 0) || (a.id < b.id ? -1 : 1)))
  }

  all = (): Row[] => [...this.approvals, ...this.questions]
  live = (runId: string) => this.approvals.filter((one) => one.runId === runId && (one.state === 'open' || one.state === 'given')).map(({ id }) => id).sort()
  openQuestions = (runId: string) => this.questions.filter((one) => one.runId === runId && one.state === 'open').map(({ id }) => id).sort()
  about = (id: string) => Plain.order(this.questions.filter(({ about }) => about?.approvalId === id), (one) => one.askedAt)

  alike(id: string): string[] {
    const this_ = this.approvals.find((one) => one.id === id)!
    const workflowOf = (runId: string) => this.runs.find((run) => run.id === runId)!.workflow
    const alike = this.approvals.filter((one) => one.state === 'open' && one.role === this_.role && one.rule === this_.rule && one.effect === this_.effect && workflowOf(one.runId) === workflowOf(this_.runId))
    return Plain.order(alike, (one) => one.deadlineAt).map((one) => one.id)
  }

  same(id: string): string[] {
    const this_ = this.questions.find((one) => one.id === id)!
    if (this_.sameAs === null || this_.role === null) return []
    return Plain.order(this.questions.filter((one) => one.id !== id && one.state === 'open' && one.role === this_.role && one.sameAs === this_.sameAs), (one) => one.askedAt).map((one) => one.id)
  }

  inbox({ personId, who, withAskedBack = true, kinds, until, search, after, limit = 100 }: InboxQuestion) {
    const untilOf = (row: Row) => (row.standInAskedAt === null ? row.deadlineAt : row.endsAt)
    const found = this.all().filter((row) => {
      const isAsked = (row.role !== null && who.includes(row.role)) || (row.standInAskedAt !== null && row.standIn !== null && who.includes(row.standIn))
      if (row.state !== 'open' || !(isAsked || (!isApproval(row) && withAskedBack && row.toPeople?.includes(personId)))) return false
      if (kinds && !kinds.includes(isApproval(row) ? 'approval' : 'question')) return false
      if (until && untilOf(row) >= until) return false
      if (after && !(untilOf(row) > after.until || (untilOf(row).getTime() === after.until.getTime() && row.id > after.id))) return false
      return search === undefined || row.runId === search || `case of ${row.runId}`.includes(search.toLowerCase())
    })
    return Plain.order(found, untilOf).slice(0, limit).map((row) => ({
      kind: isApproval(row) ? 'approval' as const : 'question' as const, id: row.id, title: row.title, runId: row.runId, role: row.role, standIn: row.standIn,
      effect: isApproval(row) ? row.effect : null, amount: isApproval(row) ? row.amount?.value ?? null : null, currency: isApproval(row) ? row.amount?.currency ?? null : null,
      askedAt: row.askedAt, until: untilOf(row), endsAt: row.endsAt, standInAsked: row.standInAskedAt !== null,
      isOwn: isApproval(row) && (row.wantedBy.includes(personId) || (row.ownAllowed === null && row.notBy.includes(personId))),
      hasSaidYes: isApproval(row) && this.saidYes.some((one) => one.approvalId === row.id && one.person === personId),
    }))
  }
}

/** One area with rows of its own. The rows of two areas have the same ids, so a query that forgets its area finds too much. */
class World {
  readonly runs: ReturnType<typeof runsOf>
  readonly plain: Plain
  private readonly random: Random
  private count = 0
  constructor(readonly area: string, seed: number) {
    this.runs = runsOf(area)
    this.plain = new Plain(this.runs)
    this.random = randomFrom(seed)
  }

  private readonly maybe = <T>(value: T): T | null => (this.random.below(3) === 0 ? value : null)
  private readonly time = () => at(this.random.below(40))
  private id = (kind: string) => `${kind}-${String(++this.count).padStart(4, '0')}`

  private times() {
    const deadlineAt = this.time()
    const standInAskedAt = this.maybe(this.time())
    return { remindAt: this.time(), deadlineAt, remindStandInAt: this.maybe(this.time()), endsAt: this.time(), lastStep: this.maybe(this.random.pick(['remind', 'stand_in', 'remind_stand_in', 'end'] as const)), standInAskedAt }
  }

  private async add(tx: AreaTx): Promise<void> {
    const { random, plain } = this
    const ended = this.maybe({ state: 'withdrawn' as const, reason: 'The run is over.' })
    const role = random.pick(['lead', 'head', 'person:ada'])
    const shared = { runId: random.pick(this.runs).id, requestKey: random.pick(['pay', 'ship', 'ask']), title: random.pick(['Pay it', 'Ship it']), standIn: this.maybe(random.pick(['head', 'person:ben'])), askedAt: this.time() }
    const asked = { ...this.times(), lastStep: null, standInAskedAt: null }
    const end = { nextAt: ended ? null : asked.remindAt, endedAt: ended ? shared.askedAt : null, endedReason: ended?.reason ?? null, signalDue: false }
    if (random.below(2) === 0) {
      const row = {
        ...shared, ...asked, id: this.id('a'), digest: random.pick(['one', 'two']), rule: random.pick(['large', 'any']), effect: random.pick(['final', 'compensated'] as const),
        amount: this.maybe({ value: '800.00', currency: random.pick(['EUR', 'USD']) }), request: { inline: { n: random.below(9) } }, role, peopleNeeded: 1 + random.below(2),
        notBy: random.shuffle(PEOPLE).slice(random.below(3)), ownAllowed: this.maybe('They work alone.'), wantedBy: random.shuffle(PEOPLE).slice(1 + random.below(2)), retries: random.below(3),
      }
      // the table holds at most one of them that can be used
      if (!ended && plain.approvals.some((one) => one.runId === row.runId && one.digest === row.digest && (one.state === 'open' || one.state === 'given'))) return
      await addApproval(tx, row, ended ?? undefined)
      plain.approvals.push({ ...row, ...end, state: ended?.state ?? 'open', handedOverBy: null, usedByKey: null })
      return
    }
    const about = plain.approvals.filter((one) => one.state === 'open')
    const askedBack = about.length > 0 && !ended ? this.maybe({ approvalId: random.pick(about).id, askedBy: random.pick(PEOPLE) }) : null
    const row = { ...shared, ...asked, id: this.id('q'), request: { inline: { n: random.below(9) } }, role: askedBack ? null : role, toPeople: askedBack ? random.shuffle(PEOPLE).slice(random.below(2)) : null, about: askedBack, sameAs: this.maybe(random.pick(['x', 'y'])), requestKey: random.pick([shared.requestKey, this.id('key')]) }
    const isNew = !plain.questions.some((one) => one.runId === row.runId && one.requestKey === row.requestKey)
    expect(await addQuestion(tx, row, ended ?? undefined)).toBe(isNew)
    if (isNew) plain.questions.push({ ...row, ...end, state: ended?.state ?? 'open', answer: undefined, answeredBy: null, isLookedAt: false, askedByName: askedBack ? askedBack.askedBy.toUpperCase() : null })
  }

  /** Something happens to a row, whether it still can or not. */
  private async change(tx: AreaTx): Promise<void> {
    const { random, plain } = this
    const row = random.pick(plain.all())
    const now = this.time()
    const [times, nextAt] = [this.times(), this.time()]
    if (!isApproval(row)) {
      const what = random.below(4)
      if (what === 0) {
        const { deadlineAt: _stays, remindAt: _too, ...moved } = times
        await moveQuestion(tx, row.id, { ...row, ...times, nextAt, at: now })
        if (row.state === 'open') Object.assign(row, moved, { nextAt })
      } else if (what === 1) {
        await endSignal(tx, 'question', row.id)
        row.signalDue = false
      } else {
        const state = random.pick(['answered', 'over', 'withdrawn'] as const)
        const answer = state === 'answered' ? { inline: { yes: random.below(9) } } : undefined
        const reason = this.maybe('So it is.')
        await endQuestion(tx, row, { state, reason, answer, at: now })
        if (row.state === 'open') Object.assign(row, { state, answer, endedAt: now, endedReason: reason, nextAt: null, signalDue: state !== 'withdrawn' && row.about === null, isLookedAt: answer !== undefined })
      }
      return
    }
    switch (random.below(7)) {
      case 0: {
        const handedOverBy = this.maybe('ben')
        const { remindAt: _stays, ...moved } = times
        await moveApproval(tx, row.id, { ...row, ...times, nextAt, at: now, handedOverBy })
        if (row.state === 'open') Object.assign(row, moved, { nextAt, handedOverBy: handedOverBy ?? row.handedOverBy })
        return
      }
      case 1:
        await noteNothingDone(tx, row.id, 'Nothing was done.')
        if (row.state === 'given') row.endedReason = 'Nothing was done.'
        return
      case 2: {
        const key = random.pick([row.requestKey, 'other'])
        expect(await useApproval(tx, row.id, { requestKey: key, at: now })).toBe(row.state === 'given')
        if (row.state === 'given') Object.assign(row, { state: 'used', usedByKey: key, endedReason: null })
        return
      }
      case 3: {
        const by = { id: row.id, runId: random.pick([row.runId, row.runId, this.runs[0]!.id]), requestKey: random.pick([row.usedByKey ?? 'pay', 'other']) }
        const isBack = row.state === 'used' && by.runId === row.runId && by.requestKey === row.usedByKey && !plain.approvals.some((one) => one.runId === row.runId && one.digest === row.digest && (one.state === 'open' || one.state === 'given'))
        expect(await giveApprovalBack(tx, by)).toBe(isBack)
        if (isBack) Object.assign(row, { state: 'given', usedByKey: null })
        return
      }
      case 4:
        await endSignal(tx, 'approval', row.id)
        row.signalDue = false
        return
      case 5: {
        const answer = random.pick(['yes', 'ask_back'] as const)
        if (row.state !== 'open' || plain.saidYes.some((one) => one.approvalId === row.id)) return
        await addDecision(tx, { id: this.id('d'), approvalId: row.id, person: 'ada', answer, reason: null, wanted: null, role: null, ownReason: null, saw: '', seenDigest: '', asStandIn: false, at: now })
        if (answer === 'yes') plain.saidYes.push({ approvalId: row.id, person: 'ada' })
        return
      }
      default: {
        const state = random.pick(['given', 'given', 'refused', 'over', 'withdrawn'] as const)
        const reason = this.maybe('So it is.')
        await endApproval(tx, row.id, { state, reason, at: now })
        for (const one of plain.questions) if (one.about?.approvalId === row.id && one.state === 'open') Object.assign(one, { state: 'withdrawn', endedAt: now, endedReason: 'The approval is closed.', nextAt: null })
        if (row.state === 'open' || (row.state === 'given' && state === 'withdrawn')) Object.assign(row, { state, endedAt: row.endedAt ?? now, endedReason: reason, nextAt: null, signalDue: state !== 'withdrawn' })
      }
    }
  }

  async step(): Promise<void> {
    await t.store.inArea(this.area, async (tx) => {
      await (this.random.below(3) === 0 || this.plain.all().length < 6 ? this.add(tx) : this.change(tx))
    })
  }

  /** Every query, for something that the list has. */
  async look(): Promise<void> {
    const { random, plain } = this
    await t.store.inArea(this.area, async (tx) => {
      for (const { nextAt: _next, ...row } of plain.approvals) expect(await getApproval(tx, row.id, random.pick(['no', 'wait', 'skip']))).toEqual(expect.objectContaining(row))
      for (const { id: runId } of this.runs) {
        const [approvals, questions] = [plain.live(runId), plain.openQuestions(runId)]
        expect([await listLiveApprovals(tx, runId), await listOpenQuestions(tx, runId), await holdLiveInbox(tx, runId)]).toEqual([approvals, questions, { approvals, questions }])
        const [requestKey, digest] = [random.pick(['pay', 'ship', 'ask']), random.pick(['one', 'two'])]
        const ofRun = Plain.order(plain.approvals.filter((one) => one.runId === runId), (one) => one.askedAt, true)
        expect((await lockApprovalsLike(tx, { runId, requestKey, digest })).map(({ id }) => id)).toEqual(ofRun.filter((one) => one.requestKey === requestKey || one.digest === digest).map(({ id }) => id))
        expect((await listApprovalsOfRequest(tx, { runId, requestKey })).map(({ id }) => id)).toEqual(ofRun.filter((one) => one.requestKey === requestKey).map(({ id }) => id).slice(0, 20))
        const question = plain.questions.find((one) => one.runId === runId && one.requestKey === requestKey)
        expect((await getQuestion(tx, { runId, requestKey }, random.pick(['no', 'wait', 'skip'])))?.id).toBe(question?.id)
      }
      // `sameAs` is only for `listSameQuestions`, and no row has it
      for (const { nextAt: _next, sameAs: _same, ...row } of plain.questions) expect(await getQuestion(tx, { id: row.id })).toEqual(expect.objectContaining(row))
      for (const { id } of plain.approvals) {
        expect((await listApprovalsAlike(tx, id)).map((one) => one.id)).toEqual(plain.alike(id))
        expect((await listQuestionsAbout(tx, id)).map((one) => one.id)).toEqual(plain.about(id).map((one) => one.id))
      }
      for (const { id } of plain.questions) expect(await listSameQuestions(tx, id)).toEqual(plain.same(id))
      for (const hold of ['no', 'wait', 'skip'] as const) expect([(await getApproval(tx, 'a-9999', hold)), await getQuestion(tx, { id: 'q-9999' }, hold)]).toEqual([null, null])

      const [now, limit] = [this.time(), random.pick([1, 3, 100])]
      const signals = plain.all().filter((row) => row.signalDue)
      const due = plain.all().filter((row) => row.nextAt !== null && row.nextAt <= now)
      for (const [found, rows, time] of [[await listDue(tx, now, limit), due, (row: Row) => row.nextAt], [await listSignalsDue(tx, limit), signals, (row: Row) => row.endedAt]] as const) {
        const [ordered, foundRows] = [Plain.order(rows, time), found.map(({ kind, id }) => rows.find((row) => row.id === id && isApproval(row) === (kind === 'approval'))!)]
        if (rows.length <= limit) expect(foundRows).toEqual(ordered)
        // of those that became due at the same moment, any may be among the first ones
        else expect([new Set(foundRows).size, foundRows.map(time)]).toEqual([limit, ordered.slice(0, limit).map(time)])
      }
      const next = plain.all().flatMap((row) => row.nextAt ?? []).sort((a, b) => a.getTime() - b.getTime())[0] ?? null
      expect(await nextOfInbox(tx)).toEqual({ at: next, signalDue: signals.length > 0 })

      for (let i = 0; i < 12; i++) {
        const personId = random.pick(PEOPLE)
        const q: InboxQuestion = {
          personId, who: random.shuffle(['lead', 'head', `person:${personId}`]).slice(random.below(3)), withAskedBack: random.pick([undefined, true, false]), kinds: random.pick([undefined, ['approval'], ['question'], ['approval', 'question']]),
          until: this.maybe(this.time()) ?? undefined, search: random.pick([undefined, undefined, 'of RUN-2', this.runs[0]!.id, 'Run', 'nothing']), limit: random.pick([1, 2, 5, undefined]),
        }
        const { limit: most, ...whole } = q
        const expected = plain.inbox(whole)
        expect({ q, rows: await listInbox(tx, whole) }).toEqual({ q, rows: expected })
        // page after page the same
        const pages: unknown[] = []
        for (let page = await listInbox(tx, q); page.length > 0 && pages.length < 200; page = await listInbox(tx, { ...q, after: page.at(-1)! })) pages.push(...page)
        expect({ q, pages }).toEqual({ q, pages: expected })
        if (most !== undefined) expect(await countInbox(tx, { personId, who: q.who }, most)).toBe(Math.min(most, plain.inbox({ personId, who: q.who }).length))
      }
    })
  }
}

test('every query finds what a filter over a plain list finds', async () => {
  for (let round = FIRST; round <= LAST; round++) {
    const areas = [`finance-${round}`, `sales-${round}`]
    const worlds = areas.map((area, index) => new World(area, round * 10 + index))
    for (const area of areas) await addArea(area)
    for (let step = 1; step <= 150; step++) {
      for (const world of worlds) await world.step()
      if (step % 15 === 0) for (const world of worlds) await world.look()
    }
  }
}, 120_000)

test('files of one question are not those of another', async () => {
  await addArea('files')
  await t.store.inArea('files', async (tx) => {
    for (const id of ['q-1', 'q-2']) {
      const times = { askedAt: at(0), remindAt: at(1), deadlineAt: at(2), remindStandInAt: null, endsAt: at(3), lastStep: null, standInAskedAt: null }
      await addQuestion(tx, { ...times, id, runId: runsOf('files')[0]!.id, requestKey: id, title: id, request: { inline: {} }, role: 'lead', toPeople: null, standIn: null, about: null })
      await addQuestionFile(tx, { id: `file-of-${id}`, questionId: id, personId: 'ada', field: 'photo', name: 'photo.png', type: 'image/png', digest: sha256(id), size: 5, addedAt: at(1) })
    }
    expect((await listQuestionFiles(tx, 'q-2')).map(({ id }) => id)).toEqual(['file-of-q-2'])
  })
})
