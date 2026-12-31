/**
 * People come and go while something waits: they leave the company, change their job, or get a role because the operators have looked for
 * somebody. Who can answer now hears that it waits, and the operators hear when too few are left. Nobody hears the same twice.
 */
import { addManyNotices, giveQuestionTo, listEverybody, listOpenAsked, rolesMark, touchAllCards, whoHasNotHeard, type AreaTx, type InboxKind, type NewNotice, type PersonInArea, type OpenAsked } from '../store/index.ts'
import { askedOf, askedOfQuestion, insideNeeded } from './change.ts'
import { OPERATOR_ROLE, type PeopleDeps } from './deps.ts'
import { TESTER_ROLE } from './testers.ts'
import { mayDecide, namesOf } from './who.ts'

/** How the roles of an area were at the last look. */
export interface RolesSeen {
  mark: string
  /** What was being asked at the moment of a change can have missed the change, and the look after the change can have missed it. So it looks twice. */
  isSure: boolean
}

/** Looks at everything that waits when the roles are not as `before`, or when nobody has looked since the program began. */
export async function lookAtRoles(deps: Pick<PeopleDeps, 'classes'>, tx: AreaTx, before: RolesSeen | undefined, now: Date): Promise<RolesSeen> {
  // read first: who changes after it is seen in the next round
  const mark = await rolesMark(tx)
  const isAsBefore = before?.mark === mark
  if (!isAsBefore || !before.isSure) {
    await tellWhoCan(deps, tx, now)
    await touchAllCards(tx)
  }
  return { mark, isSure: isAsBefore }
}

/** What the same people can answer. */
interface Alike {
  kind: InboxKind
  can: ReturnType<typeof whoCan>
  ids: string[]
}

async function tellWhoCan({ classes }: Pick<PeopleDeps, 'classes'>, tx: AreaTx, now: Date): Promise<void> {
  const byName = new Map<string, PersonInArea[]>()
  const everybody = new Set<string>()
  for (const person of await listEverybody(tx)) {
    everybody.add(person.id)
    for (const name of namesOf(person)) byName.set(name, [...(byName.get(name) ?? []), person])
  }
  const operators = (byName.get(OPERATOR_ROLE) ?? []).map(({ id }) => id)
  const holders = new Map([...byName].map(([name, people]) => [name, new Set(people.map(({ id }) => id))]))
  const news: NewNotice[] = []
  // with thousands that wait there are few of these, so everybody is looked at a few times and not for each one
  const alike = new Map<string, Alike>()
  const alikeOf = new Map<string, Alike>()
  const withTooFew: string[] = []
  const open = await listOpenAsked(tx, TESTER_ROLE)
  const caseIds = [...new Set(open.map(({ caseId }) => caseId))]
  // the same people see two cases of one class (GRD-3)
  const [ofCases, sees] = open.length > 0 && classes ? [await classes.classesIn(tx, caseIds), await classes.whoSees(tx, caseIds)] : [new Map<string, string | null>(), () => true]
  for (const row of open) {
    const { kind, id, toPeople, role, standIn } = row
    if (toPeople) {
      // an approver asked back, and nobody of those who started the run is here any more
      if (toPeople.every((one) => !everybody.has(one)) && (await giveQuestionTo(tx, id, OPERATOR_ROLE))) news.push(...operators.map((person) => ({ about: kind, id, kind: 'asked' as const, person })))
      continue
    }
    const ofThem = (people: readonly string[]): string[] => people.filter((one) => holders.get(role!)?.has(one) || (standIn !== null && holders.get(standIn)?.has(one))).sort()
    const key = JSON.stringify([ofCases.get(row.caseId) ?? null, kind, role, standIn, row.standInAskedAt !== null, row.ownAllowed !== null, ofThem(row.notBy), ofThem(row.wantedBy), ofThem(row.saidYes)])
    const same = alike.get(key) ?? { kind, can: whoCan(row, byName, ({ roles }) => sees(row.caseId, roles)), ids: [] }
    alike.set(key, same)
    alikeOf.set(id, same)
    same.ids.push(id)
    if (same.can.size < insideNeeded(row)) withTooFew.push(id)
  }
  for (const { id, person } of await whoHasNotHeard(tx, [...alike.values()].map(({ can, ids }) => ({ ids, people: [...can.keys()] })), ['asked', 'stand_in', 'remind'])) {
    const { kind, can } = alikeOf.get(id)!
    news.push({ about: kind, id, kind: can.get(person)! === 'first' ? 'asked' : 'stand_in', person })
  }
  for (const { id, person } of await whoHasNotHeard(tx, [{ ids: withTooFew, people: operators }], ['nobody', 'nobody_else'])) news.push({ about: alikeOf.get(id)!.kind, id, kind: 'nobody', person })
  await addManyNotices(tx, news, now)
}

/** Each of them, and whether they are asked first or stand in. */
function whoCan(row: OpenAsked, byName: ReadonlyMap<string, PersonInArea[]>, sees: (person: PersonInArea) => boolean): ReadonlyMap<string, 'first' | 'stands in'> {
  const asked = row.kind === 'approval' ? askedOf({ ...row, role: row.role! }) : askedOfQuestion(row)
  const first = byName.get(asked.role) ?? []
  const second = asked.standInRole === null || !asked.standInAsked ? [] : (byName.get(asked.standInRole) ?? [])
  // whoever is both is asked first
  const all = new Map([...second.map((person) => [person, 'stands in'] as const), ...first.map((person) => [person, 'first'] as const)])
  return new Map([...all].filter(([person]) => !row.saidYes.includes(person.id) && mayDecide(asked, person).may && sees(person)).map(([{ id }, as]) => [id, as]))
}
