/**
 * The queries of the inbox against a plain list in memory. Approvals and questions that nobody would think of are added, moved, ended, used
 * and given back in any order, and after each few steps every query has to answer what a filter over the list does: exactly these rows, in
 * this order. To try more: `INBOX_ROUNDS=30-60`.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { type Random, randomFrom } from '../../testing/random.ts'
import {
  addApproval, addAttempt, addDecision, addNotices, addQuestion, addQuestionFile, addWanted, type ApprovalRow, type AreaTx, cameAgainOf, countCameAgain, countInbox, delayNotices, deleteOldNotices, endApproval, endNotices, endQuestion, endSignal, getApproval, getQuestion, holdApproval, getRun, giveApprovalBack, holdLiveInbox,
  type InboxQuestion, listApprovalsAlike, listApprovalsOfRequest, listDue, listInbox, listLiveApprovals, listOpenQuestions, listQuestionFiles, listQuestionsAbout,
  listSameQuestions, listSignalsDue, lockApprovalsLike, markAttemptSent, moveApproval, moveQuestion, nextOfInbox, noteNothingDone, openAgain, putApprovalForward, putApprovalOff, putArea, putPerson, type QuestionRow, sha256, takeNotices, useApproval,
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

/** Two workflows. No two runs have the same id, also not in two areas. Something else came for the case of the second one. */
/** Where the next day begins at 09:30 UTC, in the middle of the times here. */
const TIME_ZONE = 'Pacific/Marquesas'
/** The days by which a letter wants something, by the place of the run. */
const WANTED = [{ dueOn: '2027-01-03', isLast: true, endsAt: at(30) }, { dueOn: '2027-01-09', isLast: false, endsAt: new Date('2027-01-10T09:30:00Z') }, null]
const runsOf = (area: string) => ['refund', 'refund', 'delivery'].map((workflow, index) => ({ id: `run-${index + 1}-${area}`, workflow }))
const hasCame = (runId: string) => runId.startsWith('run-2-')
async function addArea(area: string): Promise<void> {
  await t.store.asAdministrator((tx) => putArea(tx, { id: area, name: area, timeZone: 'Europe/Berlin', at: at(0) }))
  const releaseId = await addTestRelease(t.store, area)
  await addTestRelease(t.store, area, '2.0.0')
  for (const run of runsOf(area)) {
    await addTestRun(t.store, area, { ...run, releaseId })
    if (hasCame(run.id)) await t.store.inArea(area, async (tx) => countCameAgain(tx, (await cameAgainOf(tx, run.id))!.caseId))
  }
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
  /** How often Ada has said something about each of them: yes, or that she takes it back. */
  readonly turns = new Map<string, number>()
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
    const alike = this.approvals.filter((one) => one.state === 'open' && one.goesAt === null && one.countsAt === null && one.role === this_.role && one.rule === this_.rule && one.effect === this_.effect && workflowOf(one.runId) === workflowOf(this_.runId))
    // the one itself is there however many there are, and stands first
    return [...alike.filter((one) => one.id === id), ...Plain.order(alike.filter((one) => one.id !== id), (one) => one.deadlineAt)].map((one) => one.id)
  }

  same(id: string): string[] {
    const this_ = this.questions.find((one) => one.id === id)!
    if (this_.sameAs === null || this_.role === null) return []
    return Plain.order(this.questions.filter((one) => one.id !== id && one.state === 'open' && one.role === this_.role && one.sameAs === this_.sameAs), (one) => one.askedAt).map((one) => one.id)
  }

  inbox({ personId, who, withAskedBack = true, kinds, goesOut = false, until, search, after, limit = 100 }: InboxQuestion) {
    const goesAtOf = (row: Row) => (isApproval(row) ? row.goesAt : null)
    const countsAtOf = (row: Row) => (isApproval(row) ? row.countsAt : null)
    const wantedOf = (row: Row) => WANTED[this.runs.findIndex(({ id }) => id === row.runId)]!
    const orderedBy = (row: Row) => goesAtOf(row) ?? countsAtOf(row) ?? new Date(Math.min(untilOf(row).getTime(), wantedOf(row)?.endsAt.getTime() ?? Infinity))
    const untilOf = (row: Row) => goesAtOf(row) ?? countsAtOf(row) ?? (row.standInAskedAt === null ? row.deadlineAt : row.endsAt)
    const found = this.all().filter((row) => {
      const isAsked = (row.role !== null && who.includes(row.role)) || (row.standInAskedAt !== null && row.standIn !== null && who.includes(row.standIn))
      if (row.state !== 'open' || !(isAsked || (!isApproval(row) && withAskedBack && row.toPeople?.includes(personId)))) return false
      if (((goesAtOf(row) ?? countsAtOf(row)) !== null) !== goesOut) return false
      if (kinds && !kinds.includes(isApproval(row) ? 'approval' : 'question')) return false
      if (until && orderedBy(row) >= until) return false
      if (after && !(orderedBy(row) > after.orderedBy || (orderedBy(row).getTime() === after.orderedBy.getTime() && row.id > after.id))) return false
      return search === undefined || row.runId === search || `case of ${row.runId}`.includes(search.toLowerCase())
    })
    return Plain.order(found, orderedBy).slice(0, limit).map((row) => ({
      kind: isApproval(row) ? 'approval' as const : 'question' as const, id: row.id, title: row.title, runId: row.runId, role: row.role, standIn: row.standIn,
      effect: isApproval(row) ? row.effect : null, amount: isApproval(row) ? row.amount?.value ?? null : null, currency: isApproval(row) ? row.amount?.currency ?? null : null,
      askedAt: row.askedAt, until: untilOf(row), orderedBy: orderedBy(row), wanted: wantedOf(row) && { what: 'answer' as const, dueOn: wantedOf(row)!.dueOn, inTalk: false, isLast: wantedOf(row)!.isLast }, endsAt: row.endsAt, standInAsked: row.standInAskedAt !== null,
      isOwn: isApproval(row) && (row.wantedBy.includes(personId) || (row.ownAllowed === null && row.notBy.includes(personId))),
      hasSaidYes: isApproval(row) && this.saidYes.some((one) => one.approvalId === row.id && one.person === personId), goesAt: goesAtOf(row), countsAt: countsAtOf(row), isFarAbove: isApproval(row) && (row.farAbove ?? []).length > 0, mailSender: (isApproval(row) && row.mailSender) || null, mailInCopy: isApproval(row) && row.mailInCopy === true, hasCameAgain: hasCame(row.runId),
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
        people: this.maybe(random.below(50)), records: this.maybe(random.below(50)),
        mailSender: this.maybe(random.pick(['not_proven', 'failed'] as const)),
        mailInCopy: random.pick([true, false]),
        neverBy: [],
        farAbove: this.maybe([{ what: random.pick(['amount', 'people'] as const), before: 10 + random.below(9), highest: '900.00', half: '48.00', since: this.time().toISOString() }]) ?? [],
      }
      // the table holds at most one of them that can be used
      if (!ended && plain.approvals.some((one) => one.runId === row.runId && one.digest === row.digest && (one.state === 'open' || one.state === 'given'))) return
      await addApproval(tx, row, ended ?? undefined)
      plain.approvals.push({ ...row, ...end, state: ended?.state ?? 'open', handedOverBy: null, usedByKey: null, goesAt: null, countsAt: null, passedOn: false })
      return
    }
    const about = plain.approvals.filter((one) => one.state === 'open')
    const askedBack = about.length > 0 && !ended ? this.maybe({ approvalId: random.pick(about).id, askedBy: random.pick(PEOPLE) }) : null
    const row = { ...shared, ...asked, id: this.id('q'), request: { inline: { n: random.below(9) } }, role: askedBack ? null : role, toPeople: askedBack ? random.shuffle(PEOPLE).slice(random.below(2)) : null, about: askedBack, sameAs: this.maybe(random.pick(['x', 'y'])), requestKey: random.pick([shared.requestKey, this.id('key')]), neverBy: [] }
    const isNew = !plain.questions.some((one) => one.runId === row.runId && one.requestKey === row.requestKey)
    expect(await addQuestion(tx, row, ended ?? undefined)).toBe(isNew)
    if (isNew) plain.questions.push({ ...row, ...end, state: ended?.state ?? 'open', answer: undefined, answeredBy: null, answeredIn: null, isLookedAt: false, passedOn: false, askedByName: askedBack ? askedBack.askedBy.toUpperCase() : null })
  }

  /** Something happens to a row, whether it still can or not. */
  private async change(tx: AreaTx): Promise<void> {
    const { random, plain } = this
    const row = random.pick(plain.all())
    const now = this.time()
    const [times, nextAt] = [this.times(), this.time()]
    // once it was passed on to the stand-in, it stays so
    const passedOn = random.below(4) === 0
    if (!isApproval(row)) {
      const what = random.below(4)
      if (what === 0) {
        const { remindAt: _stays, ...moved } = times
        await moveQuestion(tx, row.id, { ...row, ...times, nextAt, at: now, passedOn })
        if (row.state === 'open') Object.assign(row, moved, { nextAt, passedOn: row.passedOn || passedOn })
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
    switch (random.below(9)) {
      case 0: {
        const handedOverBy = this.maybe('ben')
        const { remindAt: _stays, ...moved } = times
        await moveApproval(tx, row.id, { ...row, ...times, nextAt, at: now, handedOverBy, passedOn })
        if (row.state === 'open') Object.assign(row, moved, { nextAt, handedOverBy: handedOverBy ?? row.handedOverBy, passedOn: row.passedOn || passedOn })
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
        const isSaid = plain.saidYes.find((one) => one.approvalId === row.id)
        const answer = isSaid ? 'taken_back' : random.pick(['yes', 'ask_back'] as const)
        if (row.state !== 'open') return
        const turn = plain.turns.get(row.id) ?? 0
        await addDecision(tx, { id: this.id('d'), approvalId: row.id, person: 'ada', answer, reason: null, wanted: null, role: null, ownReason: null, saw: '', seenDigest: '', asStandIn: false, turn, at: now })
        if (answer !== 'ask_back') plain.turns.set(row.id, turn + 1)
        if (isSaid) plain.saidYes.splice(plain.saidYes.indexOf(isSaid), 1)
        else if (answer === 'yes') plain.saidYes.push({ approvalId: row.id, person: 'ada' })
        return
      }
      case 6: {
        if (random.below(4) === 0) {
          await putApprovalForward(tx, row.id)
          if (row.state === 'open') row.goesAt = null
          return
        }
        if (random.below(3) === 0) {
          // everybody has decided, and can take it back until then
          await holdApproval(tx, row.id, nextAt)
          if (row.state === 'open') Object.assign(row, { goesAt: null, countsAt: nextAt, nextAt })
          return
        }
        if (random.below(3) === 0) {
          await openAgain(tx, row.id, nextAt)
          if (row.state === 'open') Object.assign(row, { goesAt: null, countsAt: null, nextAt })
          return
        }
        await putApprovalOff(tx, row.id, { goesAt: nextAt, at: now })
        if (row.state === 'open') Object.assign(row, { goesAt: nextAt, nextAt })
        for (const one of plain.questions) if (one.about?.approvalId === row.id && one.state === 'open') Object.assign(one, { state: 'withdrawn', endedAt: now, endedReason: 'The approval is closed.', nextAt: null })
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
          personId, who: random.shuffle(['lead', 'head', `person:${personId}`]).slice(random.below(3)), withAskedBack: random.pick([undefined, true, false]), goesOut: random.pick([undefined, false, true]), kinds: random.pick([undefined, ['approval'], ['question'], ['approval', 'question']]),
          until: this.maybe(this.time()) ?? undefined, timeZone: TIME_ZONE, search: random.pick([undefined, undefined, 'of RUN-2', this.runs[0]!.id, 'Run', 'nothing']), limit: random.pick([1, 2, 5, undefined]),
        }
        const { limit: most, ...whole } = q
        const expected = plain.inbox(whole)
        expect({ q, rows: await listInbox(tx, whole) }).toEqual({ q, rows: expected })
        // page after page the same
        const pages: unknown[] = []
        for (let page = await listInbox(tx, q); page.length > 0 && pages.length < 200; page = await listInbox(tx, { ...q, after: page.at(-1)! })) pages.push(...page)
        expect({ q, pages }).toEqual({ q, pages: expected })
        if (most !== undefined) {
          const waiting = plain.inbox({ personId, who: q.who })
          expect(await countInbox(tx, { personId, who: q.who }, most)).toBe(Math.min(most, waiting.length))
          expect(await countInbox(tx, { personId, who: q.who, forThem: true }, most)).toBe(Math.min(most, waiting.filter(({ isOwn, hasSaidYes }) => !isOwn && !hasSaidYes).length))
        }
      }
    })
  }
}

test('every query finds what a filter over a plain list finds', async () => {
  for (let round = FIRST; round <= LAST; round++) {
    const areas = [`finance-${round}`, `sales-${round}`]
    const worlds = areas.map((area, index) => new World(area, round * 10 + index))
    for (const area of areas) {
      await addArea(area)
      await t.store.inArea(area, async (tx) => {
        for (const [index, { id: runId }] of runsOf(area).entries()) {
          const day = WANTED[index]
          if (day) await addWanted(tx, { id: Bun.randomUUIDv7(), what: 'answer', madeAt: at(0), dueOn: day.dueOn, isLast: day.isLast, caseId: (await getRun(tx, runId))!.caseId, runId, prints: [], said: new Uint8Array([1]) }, { countsTests: true })
        }
      })
    }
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

test('a yes can be used again only when no call has left under it, and only beside no other one for the same', async () => {
  await addArea('back')
  const [runId, otherRun] = runsOf('back').map(({ id }) => id) as [string, string]
  await t.store.inArea('back', async (tx) => {
    const times = { askedAt: at(0), remindAt: at(1), deadlineAt: at(2), remindStandInAt: null, endsAt: at(3), lastStep: null, standInAskedAt: null, standIn: null, amount: null, notBy: [], ownAllowed: null, wantedBy: [], retries: 0, peopleNeeded: 1, rule: 'any', effect: 'final' as const, role: 'lead', request: { inline: {} } }
    const used = async (name: string) => {
      await addApproval(tx, { ...times, id: name, runId, requestKey: name, digest: name, title: name })
      await endApproval(tx, name, { state: 'given', reason: null, at: at(1) })
      expect(await useApproval(tx, name, { requestKey: `${name}/call`, at: at(2) })).toBe(true)
    }
    const attempt = async (id: string, requestKey: string, isSent: boolean, inRun = runId) => {
      const { caseId } = (await getApproval(tx, 'held'))!
      expect(await addAttempt(tx, { id, runId: inRun, caseId, releaseDigest: 'd', requestKey, action: 'pay', key: id, keyFields: [], input: { inline: {} }, inputDigest: 'd', keyIsSent: true, at: at(2) })).not.toBeNull()
      if (isSent) await markAttemptSent(tx, id, { at: at(2), answerBy: at(3), lateMs: 1 })
    }
    for (const name of ['held', 'left', 'beside', 'plain']) await used(name)
    // one call was held back, another one of the run and the same request of another run have left
    await attempt('held back', 'held/call', false)
    await attempt('another call', 'left/call', true)
    await attempt('of another run', 'held/call', true, otherRun)
    await addApproval(tx, { ...times, id: 'beside-2', runId, requestKey: 'beside', digest: 'beside', title: 'beside' })
    const back = async (id: string, by: { runId?: string; requestKey?: string } = {}) => await giveApprovalBack(tx, { id, runId, requestKey: `${id}/call`, ...by })
    expect({ left: await back('left'), beside: await back('beside'), ofAnother: await back('plain', { requestKey: 'held/call' }), inAnother: await back('plain', { runId: otherRun }) }).toEqual({ left: false, beside: false, ofAnother: false, inAnother: false })
    expect({ held: await back('held'), again: await back('held'), plain: await back('plain') }).toEqual({ held: true, again: false, plain: true })
    await endApproval(tx, 'beside-2', { state: 'over', reason: null, at: at(3) })
    expect(await back('beside')).toBe(true)
  })
})

test('the emails that wait, in any order, are those of a plain list', async () => {
  const [area, other] = ['notices', 'notices-of-others']
  for (const one of [area, other]) await addArea(one)
  const random = randomFrom(5)
  const things = Array.from({ length: 8 }, (_, n) => ({ id: `thing-${n}`, about: random.pick(['approval', 'question'] as const), isOpen: true }))
  await t.store.inArea(area, async (tx) => {
    const times = { askedAt: at(0), remindAt: at(1), deadlineAt: at(2), remindStandInAt: null, endsAt: at(3), lastStep: null, standInAskedAt: null, standIn: null, title: 'It', request: { inline: {} }, role: 'lead', runId: runsOf(area)[0]!.id }
    for (const { id, about } of things) {
      if (about === 'question') await addQuestion(tx, { ...times, id, requestKey: id, toPeople: null, about: null })
      else await addApproval(tx, { ...times, id, requestKey: id, digest: id, rule: 'any', effect: 'final', amount: null, notBy: [], ownAllowed: null, wantedBy: [], retries: 0, peopleNeeded: 1 })
    }
  })
  interface Notice { id?: string; person: string; thing: string; kind: 'asked' | 'remind'; created: number; next: number | null; ended: number | null; result: 'sent' | 'refused' | null }
  let list: Notice[] = []
  const known = (one: Pick<Notice, 'person' | 'thing' | 'kind'>) => list.some((notice) => notice.person === one.person && notice.thing === one.thing && notice.kind === one.kind)
  let taken = 0
  for (let now = 1; now <= 400; now++) {
    await t.store.inArea(area, async (tx) => {
      switch (random.below(6)) {
        case 0: case 1: {
          const thing = random.pick(things)
          const kind = random.pick(['asked', 'remind'] as const)
          const people = random.shuffle(PEOPLE).slice(random.below(2))
          await addNotices(tx, thing, kind, people, at(now))
          for (const person of people) if (!known({ person, thing: thing.id, kind })) list.push({ person, thing: thing.id, kind, created: now, next: now, ended: null, result: null })
          return
        }
        case 2: case 3: {
          const [quiet, lease] = [now - random.below(8), now + 1 + random.below(5)]
          const got = await takeNotices(tx, at(now), at(quiet), at(lease))
          const due = list.filter((one) => one.next !== null && one.next <= now && !list.some((sent) => sent.person === one.person && sent.result === 'sent' && sent.ended! > quiet))
          const first = Math.min(...due.map((one) => one.next!))
          // of several that wait equally long, any may be the first
          expect(due.filter((one) => one.next === first).map((one) => one.person).includes(got?.person ?? '')).toBe(due.length > 0)
          if (!got) return
          taken++
          const mine = list.filter((one) => one.person === got.person && one.next !== null && one.next <= now)
          expect(got.notices.map((one) => one.createdAt.getTime())).toEqual(mine.map((one) => at(one.created).getTime()).sort((a, b) => a - b))
          expect(got.notices.map((one) => `${one.aboutId} ${one.kind}`).sort()).toEqual(mine.map((one) => `${one.thing} ${one.kind}`).sort())
          for (const one of mine) Object.assign(one, { next: lease, id: got.notices.find((notice) => notice.aboutId === one.thing && notice.kind === one.kind)!.id })
          return
        }
        case 4: {
          const some = random.shuffle(list.filter((one) => one.id !== undefined)).slice(0, random.below(4))
          const ids = some.map((one) => one.id!)
          if (random.below(3) === 0) {
            const later = now + random.below(6)
            await delayNotices(tx, ids, at(later))
            for (const one of some) if (one.ended === null) one.next = later
          } else {
            const result = random.pick(['sent', 'refused'] as const)
            await endNotices(tx, ids, result, at(now))
            for (const one of some) if (one.ended === null) Object.assign(one, { next: null, ended: now, result })
          }
          return
        }
        default: {
          const thing = random.pick(things)
          if (random.below(6) === 0 && thing.isOpen) {
            if (thing.about === 'approval') await endApproval(tx, thing.id, { state: 'refused', reason: null, at: at(now) })
            else await endQuestion(tx, (await getQuestion(tx, { id: thing.id }))!, { state: 'over', reason: null, at: at(now) })
            thing.isOpen = false
          }
          const before = now - random.below(20)
          const isOld = (one: Notice) => one.ended !== null && one.ended < before && !things.find(({ id }) => id === one.thing)!.isOpen
          expect(await deleteOldNotices(tx, at(before))).toBe(list.filter(isOld).length)
          list = list.filter((one) => !isOld(one))
        }
      }
    })
    if (now % 50 === 0) await t.store.inArea(other, async (tx) => expect([await takeNotices(tx, at(900), at(900), at(901)), await deleteOldNotices(tx, at(900))]).toEqual([null, 0]))
  }
  expect(taken).toBeGreaterThan(30)
})
