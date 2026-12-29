/** Which answers out of tables somebody can say to be right or not (DAT-6). */
import type { PackageModel } from '@nexgile/agent-spec/files'
import type { TryTool } from '@nexgile/agent-spec/studio-link'
import { formatList } from '../../../format'
import { tableIn } from '../TableOfTool'
import { answerIn, isOpenTry, namedOrLast, type SeenAnswer, type TurnOfModel } from './talk'
import type { WasItRightProps } from './WasItRight'

type Rating = Omit<WasItRightProps, 'look'>
interface About { question: string; isFirst: boolean; model: PackageModel }

const titled = (ids: readonly string[], all: Readonly<Record<string, { title: string }>>): string => formatList(ids.map((id) => (Object.hasOwn(all, id) ? all[id]!.title : id)))

/** Nothing: no table was asked for it, or the Runtime does not say how. */
export function ratingOf({ try: { id }, seen }: SeenAnswer, tool: TryTool, { question, isFirst, model }: About): Rating[] {
  const step = seen?.steps.find(({ tools }) => tools.includes(tool))
  if (!seen || !step || !tool.query || tool.state !== 'done') return []
  const { tables, numbers, example } = tool.query
  const ofTables = titled(tables, model.objects)
  const asked = answerIn(seen).tools.filter((one) => one.query && one.state === 'done').length
  // an answer that followed an example already strengthens that one: nobody has to say a question for it
  const saysAll = example !== undefined || (isFirst && asked === 1 && question.trim() !== '')
  return [{ of: { tryId: id, step: step.key, read: tool.key }, question, saysAll, numbers: numbers.length > 0 ? titled(numbers, model.numbers) : ofTables, tables: ofTables }]
}

/** The newest answer of a column that somebody can say something about, for the side of the page. */
export function newestRating(turns: readonly TurnOfModel[], model: PackageModel): Rating | null {
  for (const { answer, text, turn } of turns.toReversed()) {
    if (!answer.seen || isOpenTry(answer.try)) continue
    const said = answerIn(answer.seen)
    const last = said.by === 'area' ? undefined : namedOrLast(said, false, (tool) => tableIn(model, tool)).at(-1)
    const [rating] = last ? ratingOf(answer, last.tool, { question: text, isFirst: turn === 1, model }) : []
    if (rating) return rating
  }
  return null
}
