/** The people of an organisation as a CSV file with the chosen columns (SEE-5, docs/agents/members.md): for a person with words, for a program with names that never change. */
import { PEOPLE_COLUMNS, PEOPLE_USUAL_COLUMNS, type PeopleColumn, type PersonLine } from '@nexgile/platform-client'
import { englishWords, type Words } from '../../../specs/work-items/export-csv.ts'
import { decimal, type UseTable, type Value } from '../../../studio/all-runtimes/use-file.ts'

/** Those that somebody has chosen, each once and in the order of the list. Null: one of them is no column. */
export function peopleColumnsAsked(columns: string | undefined): readonly PeopleColumn[] | null {
  if (!columns) return PEOPLE_USUAL_COLUMNS
  const asked = new Set(columns.split(','))
  return [...asked].every((one) => (PEOPLE_COLUMNS as readonly string[]).includes(one)) ? PEOPLE_COLUMNS.filter((one) => asked.has(one)) : null
}

type Cell = readonly [head: string, value: (line: PersonLine, words: Words) => Value]
const CELLS: Readonly<Record<PeopleColumn, readonly Cell[]>> = {
  role: [['role', ({ member, invitation }, words) => words(`web.orgs.role.${(member ?? invitation)!.role}`)]],
  signed_in: [['signed_in', ({ signedIn }, words) => (!signedIn ? null : signedIn.state === 'on' ? signedIn.on : words(`web.settings.people.file.${signedIn.state}`))]],
  active: [['active', ({ activeOn }) => activeOn]],
  projects: [['projects', ({ numbers }) => numbers.projects ?? null]],
  looks_after: [
    ['agents', ({ numbers }) => numbers.looksAfter?.agents ?? null], ['sources', ({ numbers }) => numbers.looksAfter?.sources ?? null], ['documents', ({ numbers }) => numbers.looksAfter?.documents ?? null],
  ],
  tries: [['tries', ({ numbers }) => numbers.tries ?? null]],
  releases: [['releases', ({ numbers }) => numbers.releases ?? null]],
  answers: [['answers', ({ numbers }) => numbers.answers ?? null]],
  tokens: [['tokens', ({ numbers }) => numbers.tokens ?? null]],
  cost: [['cost_usd', ({ numbers }) => decimal(numbers.costUsd ?? null)]],
  tasks: [['tasks', ({ numbers }) => numbers.tasks ?? null]],
  way: [['way', ({ signedIn }, words) => (signedIn?.state === 'on' && signedIn.by ? words(`web.settings.people.way.${signedIn.by}`) : null)]],
  invited_by: [['invited_by', ({ invitedBy }) => invitedBy?.name ?? null]],
  since: [['since', ({ member }) => member?.joinedAt.slice(0, 10) ?? null]],
  ends: [['ends', ({ member }) => member?.endsOn ?? null]],
  runs: [['runs', ({ numbers }) => numbers.runs ?? null]],
}
const FIRST: readonly Cell[] = [
  ['name', ({ member }) => member?.displayName ?? null],
  ['email', ({ member, invitation }) => member?.email ?? invitation?.email ?? null],
  ['state', ({ member }, words) => words(`web.settings.people.file.${member ? 'member' : 'invited'}`)],
]
const NAMES: Words = (name) => name.slice(name.lastIndexOf('.') + 1)

export function peopleTable(lines: readonly PersonLine[], columns: readonly PeopleColumn[], isForPeople: boolean, english: Words = englishWords): UseTable {
  const words = isForPeople ? english : NAMES
  const cells = [...FIRST, ...columns.flatMap((column) => CELLS[column])]
  return {
    title: words('web.settings.people.file.title'), sheet: words('web.settings.people.file.title'),
    heads: cells.map(([head]) => words(`web.settings.people.file.head.${head}`)),
    rows: lines.map((line) => cells.map(([, value]) => value(line, words))),
  }
}
