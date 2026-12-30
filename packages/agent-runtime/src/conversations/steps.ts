/**
 * What an agent did for an answer beside writing it (CHT-3): one line for each tool, and where the answer stood still because a person had to
 * decide or to answer something. While the answer is on its way this comes from its events, and afterwards it is kept with the answer.
 */
import type { UsedTool } from '../contracts/index.ts'
import type { TalkEventRow, TurnTool } from '../store/index.ts'

export interface ToolLine {
  /** Of the call, within its run. */
  call: string
  tool: UsedTool
  title: string
  state: 'works' | 'done' | 'not_done' | 'unknown'
  /** The number of the observation or of the attempt. */
  id: string | null
  /** When it began. */
  at: string
  ms: number | null
  /** The version of the sheet that it has put beside the chat. */
  sheet?: { sheet: number; version: number }
}

export interface AnswerSteps {
  tools: ToolLine[]
  /** From this character on, the answer came after a later message (its number): the person had gone on talking while it waited. */
  later: Array<{ from: number; after: number }>
  /** So long the text was when a person was asked for the approval, or the question, with this number. Left out: nobody was asked, or it is an answer of before. */
  asked?: Array<{ id: string; from: number }>
}

export const NO_STEPS: AnswerSteps = { tools: [], later: [] }
export const hasSteps = ({ tools, later, asked = [] }: AnswerSteps): boolean => tools.length + later.length + asked.length > 0

type StepEvent = Pick<Extract<TalkEventRow, { type: 'tool.began' | 'tool.ended' | 'approval' | 'question' }>, 'type' | 'facts' | 'turn' | 'at'>
const isStep = (event: Pick<TalkEventRow, 'type'>): event is StepEvent => event.type === 'tool.began' || event.type === 'tool.ended' || event.type === 'approval' || event.type === 'question'

/** `length`: so long the text of the answer was when this happened. */
export function withStep(steps: AnswerSteps, event: Pick<TalkEventRow, 'type' | 'turn' | 'at'>, length: number): AnswerSteps {
  if (!isStep(event)) return steps
  const { type, facts, turn, at } = event as TalkEventRow
  switch (type) {
    case 'tool.began':
      if (steps.tools.some(({ call }) => call === facts.call)) return steps
      return { ...steps, tools: [...steps.tools, { ...facts, state: 'works', id: null, at: at.toISOString(), ms: null }] }
    case 'tool.ended': {
      // whether it was a question about tables, the package says to whoever reads the answer
      const { ms = null, ofTables: _, ...line } = facts
      const began = steps.tools.find(({ call }) => call === facts.call)
      return { ...steps, tools: [...steps.tools.filter((one) => one !== began), { ...line, at: began?.at ?? at.toISOString(), ms }] }
    }
    case 'approval':
    case 'question': {
      const { id, state, after = turn } = facts
      if (state === 'open') return steps.asked?.some((one) => one.id === id) ? steps : { ...steps, asked: [...(steps.asked ?? []), { id, from: length }] }
      return after <= turn ? steps : { ...steps, later: [...steps.later.filter(({ from }) => from !== length), { from: length, after }] }
    }
    default:
      return steps
  }
}

/** The whole answer was looked at once more, and can be another one than the person has read while it came: `same` characters of it are the same. */
export const fitTo = ({ tools, later, asked }: AnswerSteps, same: number): AnswerSteps => ({
  tools, later: [...new Map(later.map(({ from, after }) => [Math.min(from, same), after])).entries()].map(([from, after]) => ({ from, after })),
  ...(asked && { asked: asked.map(({ id, from }) => ({ id, from: Math.min(from, same) })) }),
})

export interface ToolPart {
  id: string | null
  call: string | null
  tool: UsedTool
  title: string
  /**
   * `works`: it has not ended. `read`: something was read, or a rule, a helper or a piece of know-how has answered. `not_done`: it was refused or
   * has failed, and nothing happened. `before`: it was done already, for something else, so it was not done again. The others are the states of an
   * action in the ledger.
   */
  state: 'works' | 'not_done' | 'before' | TurnTool['state']
  at: Date
  ms: number | null
  /** It has answered a question about tables, and a page shows its lines beside the answer. */
  ofTables: boolean
  /** What it has put beside the chat. */
  sheet?: { sheet: number; version: number }
}

/**
 * The lines of an answer with what the ledger and the record say now: they know what became of an action, also when nobody could tell the
 * conversation, and also for the answers of before. `isOver`: nothing of the answer is at work any more.
 */
export function toolParts({ tools: lines }: AnswerSteps, kept: readonly TurnTool[], { titleOf, asksTables }: { titleOf(tool: UsedTool): string; /** The read answers questions about tables. */ asksTables(read: string): boolean }, isOver: boolean): ToolPart[] {
  const isTable = (tool: UsedTool, state: ToolPart['state']): boolean => tool.kind === 'read' && state === 'read' && asksTables(tool.id)
  const byId = new Map(kept.flatMap((one) => [one.id, ...one.same].map((id) => [id, one] as const)))
  const byCall = new Map(kept.flatMap((one) => (one.call === null ? [] : [[one.call, one] as const])))
  const named = new Set<string>()
  const parts = lines.flatMap(({ call, tool, title, state, id, at, ms, sheet }): ToolPart[] => {
    const known = (id === null ? undefined : byId.get(id)) ?? byCall.get(call)
    // what an agent reads twice stands there once
    if (known && named.has(known.id)) return []
    if (known) named.add(known.id)
    // of an attempt of another run the ledger gives how it ended, and nothing more of it is for this conversation
    const isOfOther = known === undefined && tool.kind === 'action' && id !== null
    const now = known?.state ?? (state === 'done' ? (tool.kind !== 'action' ? 'read' : isOfOther ? 'before' : 'done') : state === 'works' && isOver ? 'not_done' : state)
    return [{ id: known?.id ?? (isOfOther ? null : id), call, tool, title, state: now, at: new Date(at), ms: ms ?? known?.ms ?? null, ofTables: isTable(tool, now), ...(sheet && { sheet }) }]
  })
  const atWork = new Set(lines.flatMap(({ state, tool }) => (state === 'works' && !isOver ? [tool.id] : [])))
  // a read that is there a moment before its line says so is not told twice
  const rest = kept.filter(({ id, tool, state }) => !named.has(id) && !(state === 'read' && atWork.has(tool.id)))
  return [...parts, ...rest.map(({ id, call, tool, state, at, ms }): ToolPart => ({ id, call, tool, title: titleOf(tool), state, at, ms, ofTables: isTable(tool, state) }))].sort((a, b) => a.at.getTime() - b.at.getTime())
}
