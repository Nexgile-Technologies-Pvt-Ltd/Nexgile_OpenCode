/** What is for somebody of the company themselves, on a real PostgreSQL: they are not asked, hear nothing of it, and cannot say yes (`never_by`, #2215). */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { ApprovalRequest, AskedPeople } from '../../contracts/index.ts'
import { countInbox, getApproval, getQuestion, listInbox, waitingByArea } from '../../store/index.ts'
import { lookAtRoles } from '../changed-roles.ts'
import { mayAnswerNow, mayDecideNow, namesOf, ownNamesOf } from '../index.ts'
import { personIn } from '../testers.ts'
import { HOUR, peopleWorld, reasonQuestion, refundRequest, type PeopleWorld } from './world.ts'

let w: PeopleWorld
beforeAll(async () => {
  w = await peopleWorld()
})
afterAll(() => w?.drop())

const area = { areaId: 'finance' }
const peopleWith = (never: string[], change: Partial<AskedPeople> = {}): AskedPeople => ({ ...refundRequest(w, '').people, never, ...change })
async function asked(never: string[], { people, ...change }: Partial<Omit<ApprovalRequest, 'people'>> & { people?: Partial<AskedPeople> } = {}): Promise<{ id: string; runId: string }> {
  const runId = await w.newRun()
  return { id: (await w.approvals.ask(refundRequest(w, runId, { ...change, people: peopleWith(never, people) }))).approvalId, runId }
}
async function question(never: string[], people: Partial<AskedPeople> = {}): Promise<string> {
  const runId = await w.newRun()
  return (await w.questions.ask(reasonQuestion(w, runId, { people: peopleWith(never, people) }))).questionId
}
const decide = async (approvalId: string, person: string, answer: 'yes' | 'no' = 'yes', reason: string | null = null) => {
  const said = await w.approvals.decide({ ...area, approvalId, person, answer, reason })
  return said.kind === 'refused' ? said.problem.code : said.kind
}
const answer = async (questionId: string, person: string) => {
  const said = await w.questions.answer({ ...area, questionId, person, answer: { reason: 'broken' } })
  return said.kind === 'refused' ? said.problem.code : said.kind
}
/** What of these stands in the inbox of this person, in its number, and in the number of all areas. */
async function inboxOf(person: string, ids: readonly string[]): Promise<{ list: number; isCounted: boolean }> {
  const { list, count, mine } = await w.t.store.inArea('finance', async (tx) => {
    const now = (await personIn(tx, person))!
    const who = namesOf(now)
    return { mine: ownNamesOf(now), list: await listInbox(tx, { personId: person, who, limit: 1000 }), count: await countInbox(tx, { personId: person, who }) }
  })
  const areas = await w.t.store.asAdministrator((tx) => waitingByArea(tx, { personId: person, names: mine, now: w.clock.now() }))
  return { list: list.filter(({ id }) => ids.includes(id)).length, isCounted: count === list.length && (areas.find(({ area: one }) => one === 'finance')?.waiting ?? 0) === Math.min(list.length, 100) }
}

describe('a yes to something that is about somebody of the company', () => {
  test('without a word of the package, the head of finance says yes to their own expense report', async () => {
    const { id } = await asked([], { input: { employee: 'ada@acme.test', amount: '800.00' } })
    expect(await w.notices(id)).toEqual(['asked ada', 'asked ben'])
    expect(await decide(id, 'ada')).toBe('taken')
  })

  test('they are not asked, it stands in none of their lists, and a yes is refused as for anybody who has nothing to do with it', async () => {
    const { id } = await asked(['ada@acme.test'])
    expect(await w.notices(id)).toEqual(['asked ben'])
    expect(await inboxOf('ada', [id])).toEqual({ list: 0, isCounted: true })
    expect(await inboxOf('ben', [id])).toEqual({ list: 1, isCounted: true })
    for (const said of ['yes', 'no'] as const) expect(await decide(id, 'ada', said, 'Why not?')).toBe('not_asked')
    expect((await w.approvals.handOver({ ...area, approvalId: id, person: 'ada' })).kind).toBe('refused')
    expect((await w.approvals.askBack({ ...area, approvalId: id, person: 'ada', question: 'Who is it?' })).kind).toBe('refused')
    expect(await decide(id, 'ben')).toBe('taken')
    // also afterwards they are told nothing
    expect(await decide(id, 'ada')).toBe('not_asked')
  })

  test('the address in other letters is the same person, and an address that only looks like it is another one', async () => {
    expect(await decide((await asked(['ADA@Acme.Test'])).id, 'ada')).toBe('not_asked')
    expect(await decide((await asked(['ada@acme.test.example'])).id, 'ada')).toBe('taken')
  })

  test('nothing lifts it: not that the package lets people approve their own, and not that they stand in', async () => {
    const own = await asked(['sam@acme.test'], { ownAllowed: 'Only one person works in the evening.' })
    // who has started it knows that it is there
    expect(await decide(own.id, 'sam')).toBe('own')
    const standIn = await asked(['cora@acme.test'])
    w.clock.forward(48 * HOUR)
    expect(await decide(standIn.id, 'cora')).toBe('not_asked')
    await w.approvals.handOver({ ...area, approvalId: standIn.id, person: 'ada' })
    expect(await w.notices(standIn.id)).toEqual(['asked ada', 'asked ben', 'nobody_else otto'])
    expect(await decide(standIn.id, 'cora')).toBe('not_asked')
  })

  test('two people have to agree, and they are none of them', async () => {
    const { id } = await asked(['ada@acme.test'], { twoPeople: true, excluded: [] })
    expect(await decide(id, 'ben')).toBe('taken')
    expect(await decide(id, 'ada')).toBe('not_asked')
    expect(await w.approvals.get('finance', id)).toMatchObject({ state: 'open', decisions: [{ person: 'ben' }] })
    expect(await decide(id, 'sam')).toBe('taken')
    expect(await w.approvals.get('finance', id)).toMatchObject({ state: 'given' })
  })

  test('when nobody else has the role, the stand-in is asked at once: on the last day it is about them too', async () => {
    const { id } = await asked(['dora@acme.test'], { people: { role: 'role:one-lead' } })
    expect(await w.notices(id)).toEqual(['stand_in cora'])
    expect(await decide(id, 'cora')).toBe('taken')
    // without one, the operators hear that somebody needs the role
    const { id: alone } = await asked(['dora@acme.test'], { people: { role: 'role:one-lead', standInRole: null } })
    expect(await w.notices(alone)).toEqual(['nobody otto'])
  })

  test('on the day of the decision: another address since then, somebody who is here for the first time, and a second account', async () => {
    const { id } = await asked(['ada@acme.test', 'nora@acme.test', 'ben.old@acme.test'])
    const add = (person: string, email: string, directory: string | null) =>
      w.sql`insert into people (id, issuer, subject, email, name, directory_id, created_at, last_seen_at) values (${person}, 'https://other.example.com', ${person}, ${email}, ${person}, ${directory}, now(), now())`
    await w.sql`update people set email = 'ada.kim@acme.test' where id = 'ada'`
    await w.sql`update people set directory_id = 'dir-ben' where id = 'ben'`
    await add('nora', 'Nora@acme.test', null)
    await add('ben-2', 'ben.old@acme.test', 'dir-ben')
    try {
      for (const person of ['nora', 'ben-2']) await w.give(person, 'finance-lead')
      await w.t.store.inArea('finance', (tx) => lookAtRoles(w.deps, tx, undefined, w.clock.now()))
      expect(await w.notices(id)).toEqual(['asked ben'])
      for (const person of ['ada', 'nora', 'ben-2']) {
        expect([person, await decide(id, person)]).toEqual([person, 'not_asked'])
        expect([person, await inboxOf(person, [id])]).toEqual([person, { list: 0, isCounted: true }])
      }
      // asked now, the other account of Ben is known: both are one person, as the directory says
      const both = await asked(['ben.old@acme.test'])
      expect(await w.notices(both.id)).toEqual(['asked ada', 'asked nora'])
      expect(await decide(both.id, 'ben')).toBe('not_asked')
    } finally {
      await w.sql`update people set email = 'ada@acme.test' where id = 'ada'`
      for (const person of ['nora', 'ben-2']) await w.take(person, 'finance-lead')
    }
  })

  test('who sees every case hears why, and everybody else reads whom it keeps out', async () => {
    const { id } = await asked(['otto@acme.test'], { people: { role: 'role:operator', standInRole: null } })
    const { row, otto } = await w.t.store.inArea('finance', async (tx) => ({ row: (await getApproval(tx, id))!, otto: (await personIn(tx, 'otto'))! }))
    expect(mayDecideNow(row, otto)).toEqual({ may: false, why: 'kept_out' })
    expect(await decide(id, 'otto')).toBe('kept_out')
    const other = await asked(['ada@acme.test'])
    await decide(other.id, 'ben')
    expect((await w.sql`select saw from decisions where approval_id = ${other.id}`)[0].saw).toContain('\nMust not decide, because it is about them: ada@acme.test')
  })

  test('whoever tries a draft decides everything themselves, and nobody has to be kept out of made-up data', async () => {
    const runId = await w.newRun()
    await w.sql`update cases set is_try = true where id = (select case_id from runs where id = ${runId})`
    const { approvalId } = await w.approvals.ask(refundRequest(w, runId, { people: peopleWith(['ada@acme.test']) }))
    expect((await w.sql`select never_by from approvals where id = ${approvalId}`)[0]).toEqual({ never_by: null })
  })

  test('no address stands beside the request in the database, and nothing where nobody is kept out', async () => {
    const [{ id }, { id: none }] = [await asked(['ada@acme.test']), await asked([])]
    const rows = (await w.sql`select id, never_by from approvals where id in (${id}, ${none})`) as Array<{ id: string; never_by: string[] | null }>
    expect(rows.find((row) => row.id === none)!.never_by).toBeNull()
    const kept = rows.find((row) => row.id === id)!.never_by!
    expect(kept).toHaveLength(2)
    expect(kept).toContain('ada')
    expect(kept.join()).not.toContain('@')
  })
})

describe('a question that is about somebody of the company', () => {
  test('they are not asked, do not see it, and cannot answer', async () => {
    const id = await question(['ada@acme.test'])
    expect(await w.notices(id)).toEqual(['asked ben', 'asked sam'])
    expect(await inboxOf('ada', [id])).toEqual({ list: 0, isCounted: true })
    expect(await inboxOf('ben', [id])).toEqual({ list: 1, isCounted: true })
    expect(await answer(id, 'ada')).toBe('not_asked')
    expect(await answer(id, 'ben')).toBe('taken')
  })

  test('the stand-in neither, and with nobody else the stand-in at once', async () => {
    const id = await question(['cora@acme.test'])
    w.clock.forward(48 * HOUR)
    expect(await answer(id, 'cora')).toBe('not_asked')
    const other = await question(['dora@acme.test'], { role: 'role:one-lead' })
    expect(await w.notices(other)).toEqual(['stand_in cora'])
    expect(await answer(other, 'cora')).toBe('taken')
  })

  test('what an approver asks back is answered by who started it, as before', async () => {
    const { id } = await asked(['ada@acme.test'])
    expect((await w.approvals.askBack({ ...area, approvalId: id, person: 'ben', question: 'Which hotel?' })).kind).toBe('taken')
    const [back] = (await w.sql`select id from questions where about_approval = ${id}`) as Array<{ id: string }>
    const may = await w.t.store.inArea('finance', async (tx) => mayAnswerNow((await getQuestion(tx, { id: back!.id }))!, (await personIn(tx, 'sam'))!))
    expect(may.may).toBe(true)
  })
})

describe('where the package says nothing', () => {
  const sha = (text: string) => new Bun.CryptoHasher('sha256').update(text).digest('hex')
  test('whoever decides with their own address in the request is told so, and the decision keeps it', async () => {
    const { id } = await asked([], { named: [sha('ada@acme.test')], twoPeople: true })
    await decide(id, 'ada')
    await decide(id, 'ben')
    const rows = (await w.sql`select person_id, is_about_them, saw like '%The email address of whoever decides stands in this request.%' as is_said from decisions where approval_id = ${id} order by person_id`) as unknown[]
    expect(rows).toEqual([{ person_id: 'ada', is_about_them: true, is_said: true }, { person_id: 'ben', is_about_them: false, is_said: false }])
  })
})
