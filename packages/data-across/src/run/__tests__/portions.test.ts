/** A source that gives few rows for one question: how often it is asked, that no row is lost or comes twice, and what happens when its rows change in between. */
import { describe, expect, test } from 'bun:test'
import { askableOf, checkQuestion } from '@nexgile/agent-spec/asked'
import { THREE_ACROSS, THREE_MAP, THREE_OBJECTS, THREE_TODAY } from '../../../bench/index.ts'
import type { Row } from '../../join/index.ts'
import { type PlanPart, planQuestion } from '../../plan/index.ts'
import { inPortions } from '../index.ts'
import { MadeUpSources } from './made-up-sources.ts'

const BOSS = askableOf(THREE_MAP, THREE_OBJECTS, () => true, ['boss'], THREE_ACROSS)
/** The part of a question that goes to this table. */
function partOf(sql: string, table: string): PlanPart {
  const found = checkQuestion(sql, BOSS, { today: THREE_TODAY, limit: 100 })
  if (!found.ok) throw new Error(found.problems[0]!.message)
  const made = planQuestion({ question: found.question, tables: BOSS.tables })
  if (!made.ok) throw new Error(made.message)
  return made.plan.parts.find(({ asks }) => asks.tables.some(({ id }) => id === table))!
}
const tickets = (all: Array<Record<string, string>>) => {
  const { fields } = BOSS.tables.find(({ id }) => id === 'ticket')!
  return { id: 'ticket', fields, rows: all.map((one): Row => Object.keys(fields).map((name) => one[name] ?? null)) }
}
/** Each answer, and after each question `then`. */
async function read(part: PlanPart, sources: MadeUpSources, lines: number, then: (at: number) => Promise<void> = async () => {}): Promise<{ rows: Row[]; questions: number }> {
  const rows: Row[] = []
  let questions = 0
  for await (const piece of inPortions(part, lines, async (asks, portion) => {
    const { written, cells } = await sources.cellsOf({ ...part, asks }, null, portion ?? undefined)
    await then(++questions)
    return { written, cells: cells.slice(0, lines), isCut: cells.length > lines }
  })) rows.push(...piece)
  return { rows, questions }
}

const LISTED = partOf('select d.country, t.surname from ticket t join debtor d on d.kunnr = t.client_no', 'ticket')
const sorted = (rows: readonly Row[]): string[] => rows.map((row) => JSON.stringify(row)).sort()

describe('a part in portions', () => {
  const names = ["O'Brien", 'Öz', 'öz', '', ' ', '-- x', '%', 'Kern', 'kern', 'Zoë']
  const people = names.map((surname, at) => ({ id: `${at}`, client_no: `#${at % 3}`, surname }))
  test('gives the rows of one question, also those that are empty and those that are the same', async () => {
    const all: Array<Record<string, string>> = [...people, ...people.slice(0, 4), { id: '91', client_no: '#1' }, { id: '92', surname: 'Kern' }, { id: '93' }, { id: '94' }]
    const sources = await MadeUpSources.with([tickets(all)])
    const whole = await sources.ask(LISTED, null)
    // the text of a ticket without a name differs from one whose name is an empty text only in its source
    expect(whole).toHaveLength(all.length)
    for (const lines of [1, 2, 3, 5, 12, 13, 50]) {
      const { rows, questions } = await read(LISTED, sources, lines)
      expect([lines, sorted(rows)]).toEqual([lines, sorted(whole)])
      // 13 lines are different ones
      expect([lines, questions]).toEqual([lines, Math.max(1, Math.ceil(13 / lines))])
    }
  })
  test('has one question when all rows fit, and none of its rows is lost when there is none', async () => {
    expect(await read(LISTED, await MadeUpSources.with([tickets([])]), 5)).toEqual({ rows: [], questions: 1 })
    expect((await read(LISTED, await MadeUpSources.with([tickets(people.slice(0, 5))]), 5)).questions).toBe(1)
  })
  test('rows that are written or go in between move no other one', async () => {
    const sources = await MadeUpSources.with([tickets(people)])
    const before = sorted(await sources.ask(LISTED, null))
    const { rows } = await read(LISTED, sources, 3, async (at) => {
      // before the first line, where a number of lines would count all of them anew
      if (at === 1) await sources.run("insert into ticket (id, client_no, surname) values (81, '#', 'New'), (82, '#', 'Newer')")
      if (at === 2) await sources.run("delete from ticket where id in (81, 0)")
    })
    expect(sorted(rows)).toEqual(before)
  })
})
