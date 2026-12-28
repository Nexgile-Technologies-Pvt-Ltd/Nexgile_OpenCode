/**
 * People come and go while something waits: they leave the company, change their job, or get a role because the operators have looked for
 * somebody. Who can answer now hears that it waits, and the operators hear when too few are left. Nobody hears the same twice.
 */
import { addManyNotices, giveQuestionTo, listEverybody, listOpenAsked, rolesMark, touchAllCards, type AreaTx, type NewNotice, type PersonInArea, type OpenAsked } from '../store/index.ts'
import { askedOf, askedOfQuestion, insideNeeded } from './change.ts'
import { OPERATOR_ROLE } from './deps.ts'
import { TESTER_ROLE } from './testers.ts'
import { mayDecide, namesOf } from './who.ts'

/** How the roles of an area were at the last look. */
export interface RolesSeen {
  mark: string
  /** What was being asked at the moment of a change can have missed the change, and the look after the change can have missed it. So it looks twice. */
  isSure: boolean
}

/** Looks at everything that waits when the roles are not as `before`, or when nobody has looked since the program began. */
export async function lookAtRoles(tx: AreaTx, before: RolesSeen | undefined, now: Date): Promise<RolesSeen> {
  // read first: who changes after it is seen in the next round
  const mark = await rolesMark(tx)
  const isAsBefore = before?.mark === mark
  if (!isAsBefore || !before.isSure) {
    await tellWhoCan(tx, now)
    await touchAllCards(tx)
  }
  return { mark, isSure: isAsBefore }
}

async function tellWhoCan(tx: AreaTx, now: Date): Promise<void> {
  const byName = new Map<string, PersonInArea[]>()
  const everybody = new Map<string, PersonInArea>()
  for (const person of await listEverybody(tx)) {
    everybody.set(person.id, person)
    for (const name of namesOf(person)) byName.set(name, [...(byName.get(name) ?? []), person])
  }
  const operators = byName.get(OPERATOR_ROLE) ?? []
  const news: NewNotice[] = []
  for (const row of await listOpenAsked(tx, TESTER_ROLE)) {
    const on = { about: row.kind, id: row.id }
    if (row.toPeople) {
      // an approver asked back, and nobody of those who started the run is here any more
      if (row.toPeople.every((id) => !everybody.has(id)) && (await giveQuestionTo(tx, row.id, OPERATOR_ROLE))) news.push(...operators.map((one) => ({ ...on, kind: 'asked' as const, person: one.id })))
      continue
    }
    const can = whoCan(row, byName)
    const wereAsked = new Set(row.heard.filter(({ kind }) => kind === 'asked' || kind === 'stand_in' || kind === 'remind').map(({ person }) => person))
    for (const { id, isFirst } of can) if (!wereAsked.has(id)) news.push({ ...on, kind: isFirst ? 'asked' : 'stand_in', person: id })
    if (can.length < insideNeeded(row)) {
      const know = new Set(row.heard.filter(({ kind }) => kind === 'nobody' || kind === 'nobody_else').map(({ person }) => person))
      for (const { id } of operators) if (!know.has(id)) news.push({ ...on, kind: 'nobody', person: id })
    }
  }
  await addManyNotices(tx, news, now)
}

function whoCan(row: OpenAsked, byName: ReadonlyMap<string, PersonInArea[]>): Array<{ id: string; isFirst: boolean }> {
  const asked = row.kind === 'approval' ? askedOf({ ...row, role: row.role! }) : askedOfQuestion(row)
  const first = byName.get(asked.role) ?? []
  const second = asked.standInRole === null || !asked.standInAsked ? [] : (byName.get(asked.standInRole) ?? [])
  const isFirst = new Set(first.map(({ id }) => id))
  return [...first, ...second.filter(({ id }) => !isFirst.has(id))]
    .filter((person) => !row.saidYes.includes(person.id) && mayDecide(asked, person).may)
    .map(({ id }) => ({ id, isFirst: isFirst.has(id) }))
}
