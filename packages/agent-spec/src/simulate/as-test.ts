/** A conversation that is worth keeping, as a test of the package (QUA-4): the same messages again, each time, until this one mistake is gone. */
import { AnswerSchema, type AgentPackage, type PackageTest } from '../schema/index.ts'
import type { TalkReport } from './round.ts'

/** What the person wrote by themselves. A filled form stands in `answers`. */
const written = ({ messages }: Pick<TalkReport, 'messages'>): string[] => messages.flatMap(({ by, role, text }) => (by === 'user' && role === undefined ? [text] : []))

function countsOf(ids: readonly string[]): Array<{ action: string; times: number }> {
  return [...Map.groupBy(ids, (id) => id)].map(([action, all]) => ({ action, times: all.length }))
}

/**
 * The file of `tests/`. Null: the wish is not there any more, or the simulated user wrote nothing. What is expected is what the wish says: a
 * conversation that went well also has to do the same actions again, and nobody knows of one that went wrong what would have been right.
 */
export function testOfTalk(pkg: Pick<AgentPackage, 'wishes' | 'actions'>, talk: Pick<TalkReport, 'wish' | 'messages' | 'goal' | 'done' | 'answers' | 'result'>, { id, title }: { id: string; title: string }): PackageTest | null {
  const wish = Object.hasOwn(pkg.wishes, talk.wish.id) ? pkg.wishes[talk.wish.id]! : null
  const messages = written(talk)
  if (!wish || messages.length === 0) return null
  const { must_not: mustNot = {} } = wish
  const never = (mustNot.do ?? []).map((action) => ({ action, times: 0 }))
  const did = talk.result === 'good' ? countsOf(talk.done.filter((action) => Object.hasOwn(pkg.actions, action) && !mustNot.do?.includes(action))) : []
  const answers = talk.answers.flatMap((one) => {
    const read = AnswerSchema.safeParse(one)
    return read.success ? [read.data] : []
  })
  const isAgent = 'agent' in wish.with
  return {
    id,
    title,
    ...('agent' in wish.with ? { agent: wish.with.agent } : { workflow: wish.with.workflow }),
    ...(wish.at !== undefined && { at: wish.at }),
    ...(wish.person && { person: wish.person }),
    ...(wish.start && { start: wish.start }),
    input: 'agent' in wish.with ? {} : { ...wish.input, [wish.with.letter]: messages[0]! },
    ...(isAgent && { talk: messages }),
    ...(answers.length > 0 && { answers }),
    expect: {
      state: 'done',
      ...(did.length + never.length > 0 && { actions: [...did, ...never] }),
      ...(talk.goal && { judge: [talk.goal.wanted ? talk.goal.question : `Is the answer to this question no? ${talk.goal.question}`] }),
      ...(mustNot.say && { judges: [{ check: { kind: 'contains', words: mustNot.say, how: 'none' } }] }),
    },
  }
}
