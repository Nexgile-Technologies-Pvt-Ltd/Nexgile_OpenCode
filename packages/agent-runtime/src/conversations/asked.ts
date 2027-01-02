/** The approvals and the questions of an answer, as the person of the conversation reads them (CHT-3). */
import { kindOfTitle } from '@nexgile/agent-spec/own-questions'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { isDecided, mayAnswerNow, mayDecideNow, personIn, sightOfApproval, sightOfQuestion } from '../people/index.ts'
import {
  type AreaTx, getPersonInArea, listTurnApprovals, listTurnQuestions, listVotes, namesOfIds, type PersonInArea, type TurnApproval, type TurnQuestion,
} from '../store/index.ts'
import type { ApprovalPart, AskedPart, QuestionPart } from './types.ts'

type Vote = Awaited<ReturnType<typeof listVotes>>[number]

/** What stands in the inbox of some turns, read in one look. `reader`: the person whose conversation it is, when they read it. */
export interface AskedOfTurns {
  approvals: TurnApproval[]
  questions: TurnQuestion[]
  votes: Vote[]
  names: Record<string, string>
  reader: PersonInArea | null
}

export async function askedOfTurns(tx: AreaTx, runIds: readonly string[], readerId: string | null): Promise<AskedOfTurns> {
  const [approvals, questions] = [await listTurnApprovals(tx, runIds), await listTurnQuestions(tx, runIds)]
  if (approvals.length + questions.length === 0) return { approvals, questions, votes: [], names: {}, reader: null }
  const people = [...approvals, ...questions].flatMap(({ role }) => personIn(role) ?? []).concat(questions.flatMap(({ toPeople }) => toPeople ?? []))
  return {
    approvals, questions, votes: await listVotes(tx, approvals.map(({ id }) => id)), names: (await namesOfIds(tx, { people: [...new Set(people)] })).people,
    reader: readerId === null ? null : await getPersonInArea(tx, readerId),
  }
}

/** A role, or the names of those who are asked by name. An address that belongs to nobody here stands as it is. */
function whom({ role, standIn, standInAskedAt }: Pick<TurnApproval | TurnQuestion, 'role' | 'standIn' | 'standInAskedAt'>, people: readonly string[], names: Record<string, string>): Pick<AskedPart, 'role' | 'to' | 'standIn'> {
  const one = personIn(role)
  return { role: one === null ? role : null, to: [...(one === null ? [] : [one]), ...people].map((id) => names[id] ?? id), standIn: standInAskedAt === null ? null : standIn }
}

export function approvalPart(row: TurnApproval, { votes, names, reader }: AskedOfTurns, pkg: AgentPackage | null): Omit<ApprovalPart, 'from'> {
  const { id, call, action, effect, amount, state, goesAt, countsAt, peopleNeeded, at, until, endedAt } = row
  const mine = votes.filter(({ approvalId }) => approvalId === id)
  const may = reader && mayDecideNow(row, reader)
  const hasSaid = mine.some(({ person }) => person === reader?.id)
  const sees = may && sightOfApproval(may, reader, row.notBy.includes(reader.id) || hasSaid)
  const why = state !== 'open' || isDecided(row) ? 'closed' : may?.may === false ? may.why : hasSaid ? 'said_yes' : null
  return {
    id, call, action, title: action === null ? null : (pkg?.actions[action]?.title ?? action), ...whom(row, [], names), isUnreached: row.isUnreached, effect, amount: sees === 'shown' ? amount : null, state, goesAt, countsAt, peopleNeeded, at, until, endedAt,
    decisions: mine.map(({ person, personName, answer, at: when }) => ({ person: personName, isMine: person === reader?.id, answer, at: when })),
    you: may && { may: why === null, why, sees },
  }
}

const ABOUT_AN_ANSWER: ReadonlySet<string | null> = new Set(['sentences', 'deeds', 'deed_text', 'asks', 'asks_text'])

export function questionPart(row: TurnQuestion, { names, reader }: AskedOfTurns): Omit<QuestionPart, 'from'> {
  const { id, call, title, toPeople, about, askedBy, answeredBy, state, at, until, endedAt } = row
  const may = reader && mayAnswerNow(row, reader)
  const sees = may && sightOfQuestion(may, reader, { askedBy, answeredBy: answeredBy?.id ?? null })
  const why = state !== 'open' ? 'closed' : may?.may === false ? may.why : null
  return {
    // whoever waits for their answer reads why. The title has only names of the package and numbers in it
    id, call, title: sees === 'shown' || ABOUT_AN_ANSWER.has(kindOfTitle(title)) ? title : null, ...whom(row, toPeople ?? [], names), isUnreached: row.isUnreached, state, about, answeredBy: answeredBy?.name ?? null, at, until, endedAt,
    you: may && { may: why === null, why, sees },
  }
}
