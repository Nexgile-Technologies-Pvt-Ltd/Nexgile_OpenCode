/** Who may get something for real from an area for tests, as somebody writes it in the fields, and what is wrong with it. The rules are those of the Runtime (`packages/agent-spec/src/tests-reach`). */
import { nameOfTester, problemOfTester } from '@nexgile/agent-spec/testers'
import type { Answer } from '../api/client.ts'
import type { TextKey } from '../i18n/index.ts'
import { linesOf } from '../night-rest/draft.ts'

export interface TestsReachDraft {
  /** One on each line, as somebody writes it. */
  people: string
  /** Connections through which nobody gets anything for real, by their names. */
  connections: readonly string[]
}
/** What the setting `testsReach` holds. */
interface Written {
  people: string[]
  connections: string[]
}

export function draftOf(value: unknown): TestsReachDraft {
  const { people = [], connections = [] } = (value ?? {}) as Partial<Written>
  return { people: people.join('\n'), connections: [...connections].sort() }
}
export const valueOfDraft = ({ people, connections }: TestsReachDraft): Written => ({ people: linesOf(people), connections: [...connections].sort() })
export const isSameDraft = (a: TestsReachDraft, b: TestsReachDraft): boolean => JSON.stringify(valueOfDraft(a)) === JSON.stringify(valueOfDraft(b))

/** What is wrong with the people, and in which line. Null: nothing. */
export function problemOfDraft({ people }: TestsReachDraft): { text: TextKey; line: string } | null {
  const lines = linesOf(people)
  for (const [at, line] of lines.entries()) {
    const problem = problemOfTester(line)
    if (problem !== null) return { text: problem === 'public' ? 'testsReach.people.public' : 'testsReach.people.wrong', line }
    if (lines.slice(0, at).some((before) => nameOfTester(before) === nameOfTester(line))) return { text: 'testsReach.people.twice', line }
  }
  return null
}

/** Through the others nothing is sent to somebody (`packages/agent-runtime/src/for-tests/real-people.ts`). */
const SENDS: ReadonlySet<string> = new Set(['http', 'mcp', 'a2a', 'app', 'servicenow', 'worker'])
export interface ConnectionToTick {
  name: string
  /** The settings say that the system behind it is one for tests. */
  isForTests: boolean
  /** It is named, and not there any more. */
  isGone: boolean
}
/** Those that somebody can name, and those that are named. */
export function connectionsToTick(all: ReadonlyArray<Pick<Answer<'connections.list'>['connections'][number], 'name' | 'kind' | 'test'>>, named: readonly string[]): ConnectionToTick[] {
  const there = all.filter(({ kind }) => SENDS.has(kind)).map(({ name, test = false }) => ({ name, isForTests: test, isGone: false }))
  const gone = named.filter((name) => !there.some((one) => one.name === name)).map((name) => ({ name, isForTests: false, isGone: true }))
  return [...there, ...gone].sort((a, b) => a.name.localeCompare(b.name))
}
