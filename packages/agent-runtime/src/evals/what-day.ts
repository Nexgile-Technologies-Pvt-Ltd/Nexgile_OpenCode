/**
 * Why a test was green yesterday and is red today although nobody has changed anything (docs/agents/tests.md, "Time"): it does not say what day it is, and what it
 * tests asks for the day. Only a test that failed gets this sentence. Before that nobody can tell: a date in a case is often only a name.
 */
import { namedBy } from '@nexgile/agent-spec/changes'
import { type AgentPackage, filePath, type PackageTest, type PartName, testedBy } from '@nexgile/agent-spec/schema'

const DAY = /(?<!\d)(?:19|20)\d\d-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])(?!\d)/
/** What an expression says when it wants the day or the moment of the run. */
const ASKS = /\btoday\(\)|\brun\.startedAt\b/
const PARTS = { workflow: 'workflows', agent: 'agents', rule: 'rules', action: 'actions' } as const
/** The parts that hold expressions, or a time in which they hold. */
const WITH_DAYS: ReadonlySet<PartName> = new Set(['workflows', 'agents', 'rules', 'actions', 'reads'])

const inWords = new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })

/** Null when the day cannot be the reason. `now`: when the test ran. */
export function aboutTheDay(pkg: AgentPackage, test: PackageTest, now: Date): string | null {
  if (test.at !== undefined) return null
  const reached = entriesBehind(pkg, test)
  const asks = reached.find(({ entry }) => ASKS.test(JSON.stringify(entry)))
  if (!asks) return null
  const said = dayIn(test)
  const today = now.toISOString().slice(0, 10)
  if (said === today) return null
  const from = reached.reduce((last, { entry }) => ('valid' in entry && entry.valid.from > last ? entry.valid.from : last), said ?? '')
  return `This test does not say what day it is, and ${filePath(asks.part, asks.id)} asks for it. Here it was ${inWords.format(now)}${said === null ? '' : `, and the test tells of ${said}`}. ` +
    `If it was green before and nobody has changed anything, the day is why: write into ${filePath('tests', test.id)} on which day it happens, such as "at: ${from || today}T12:00:00Z".`
}

type Part = 'workflows' | 'agents' | 'rules' | 'actions' | 'reads'
/** What the test starts, and everything that this needs. */
function entriesBehind(pkg: AgentPackage, test: PackageTest): Array<{ part: Part; id: string; entry: AgentPackage[Part][string] }> {
  const { kind, id } = testedBy(test)
  const first = { part: PARTS[kind] as PartName, id }
  const seen = new Map([[`${first.part}/${id}`, first]])
  // (the map grows while it is gone through)
  for (const one of seen.values()) for (const { part, id } of namedBy(pkg, one)) if (!seen.has(`${part}/${id}`)) seen.set(`${part}/${id}`, { part, id })
  return [...seen.values()].flatMap(({ part, id }) => {
    const entry = WITH_DAYS.has(part) ? pkg[part as Part][id] : undefined
    return entry ? [{ part: part as Part, id, entry }] : []
  })
}

/** The first day that the case itself tells of. Its title and where it comes from say nothing about the case. */
function dayIn({ id: _id, title: _title, description: _description, made_from: _madeFrom, ...told }: PackageTest): string | null {
  return DAY.exec(JSON.stringify(told))?.[0] ?? null
}
