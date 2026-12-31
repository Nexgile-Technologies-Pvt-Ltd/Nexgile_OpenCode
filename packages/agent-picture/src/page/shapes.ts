/** The outline and the icon of each kind of step. Together with the word on the card they tell the kinds apart without a colour. */
import { AppWindow, ArrowDownWideNarrow, Bookmark, BookPlus, Bot, CircleHelp, CirclePlay, Clock, CodeXml, Columns3, Database, FilePenLine, Flag, Gauge, GitFork, Globe, KeyRound, ListOrdered, Network, Package, Repeat2, Scale, SquareFunction, SquareTerminal, Table2, Tags, Target, UserRound, Workflow, type LucideIcon } from 'lucide-react'
import type { StepKind } from '@nexgile/agent-spec/schema'
import type { PictureStep } from '../picture.ts'
import type { FactName } from '../size.ts'

export const START_ICON = CirclePlay
/** Before the fact with the same name. The person is the one of `ask`, so everything that somebody decides looks alike. */
export const FACT_ICONS: Partial<Record<FactName, LucideIcon>> = { limit: Gauge, approval: UserRound }
export const KIND_ICONS: Readonly<Record<StepKind, LucideIcon>> = {
  agent: Bot, read: Database, rule: Scale, action: AppWindow, ask: UserRound, choose: GitFork, parallel: Columns3, each: ListOrdered, repeat: Repeat2,
  protect: KeyRound, classify: Tags, rank: ArrowDownWideNarrow, improve: Target, plan: Network, computer: Globe, workbench: SquareTerminal, wait: Clock, data: Table2, script: CodeXml, code: SquareFunction, remember: Bookmark, 'keep-in-knowledge': BookPlus, 'write-file': FilePenLine, workflow: Workflow, end: Flag,
}
export const iconOf = (known: StepKind | null): LucideIcon => (known ? KIND_ICONS[known] : CircleHelp)
/** The one of a step: a flow of another package is a box that somebody else has packed. */
export const iconOfStep = ({ known, value }: Pick<PictureStep, 'known' | 'value'>): LucideIcon => (known === 'workflow' && typeof value.package === 'string' && value.package !== '' ? Package : iconOf(known))

const rounded = (width: number, height: number, radius: number, left = 0, top = 0): string => {
  const r = Math.min(radius, width / 2, height / 2)
  return `M${left + r} ${top}H${left + width - r}a${r} ${r} 0 0 1 ${r} ${r}V${top + height - r}a${r} ${r} 0 0 1 ${-r} ${r}H${left + r}a${r} ${r} 0 0 1 ${-r} ${-r}V${top + r}a${r} ${r} 0 0 1 ${r} ${-r}Z`
}
const corners = (...points: [number, number][]): string => `M${points.map(([x, y]) => `${x} ${y}`).join('L')}Z`

/** `outline` is filled. `more` are lines on it, or a second sheet behind it. */
export function shapeOf(known: StepKind | null, width: number, height: number): { outline: string; behind?: string; more?: string } {
  switch (known) {
    // Soft, because what it says is never quite the same
    case 'agent': return { outline: rounded(width, height, 22) }
    // Soft like an agent, because a model decides, with a notch for each class at its right side
    case 'classify': return { outline: rounded(width, height, 22), more: `M${width - 10} ${height / 2 - 14}H${width - 4}M${width - 10} ${height / 2}H${width - 2}M${width - 10} ${height / 2 + 14}H${width - 4}` }
    // Soft, with bars that grow shorter: the first one is the best
    case 'rank': return { outline: rounded(width, height, 22), more: `M${width - 20} ${height / 2 - 12}H${width - 5}M${width - 20} ${height / 2}H${width - 9}M${width - 20} ${height / 2 + 12}H${width - 13}` }
    // Several answers behind each other
    case 'improve': return { outline: rounded(width - 5, height - 5, 20, 0, 5), behind: rounded(width - 5, height - 5, 20, 5, 0) }
    // Soft, with one line that becomes three beside its text: it shares its work out
    case 'plan': return { outline: rounded(width, height, 22), more: `M${width - 10} ${height / 2 - 14}V${height / 2 + 14}M${width - 10} ${height / 2 - 14}H${width - 3}M${width - 10} ${height / 2}H${width - 3}M${width - 10} ${height / 2 + 14}H${width - 3}` }
    // Soft, with the bar of a window at its top: it works in a browser
    case 'computer': return { outline: rounded(width, height, 22), more: `M14 6H${width - 14}` }
    // Soft, with the sign at which a shell waits for a command
    case 'workbench': return { outline: rounded(width, height, 22), more: `M${width - 20} ${height - 16}l4 4l-4 4M${width - 13} ${height - 7}h7` }
    case 'read': return { outline: corners([10, 0], [width, 0], [width - 10, height], [0, height]) }
    case 'rule': return { outline: corners([12, 0], [width - 12, 0], [width, height / 2], [width - 12, height], [12, height], [0, height / 2]) }
    case 'action': return { outline: rounded(width, height, 4), more: `M6 0V${height}` }
    // The sloped edge of a form that a person fills in
    case 'ask': return { outline: corners([0, 7], [width, 0], [width, height], [0, height]) }
    case 'choose': return { outline: corners([14, 0], [width - 14, 0], [width, 14], [width, height], [0, height], [0, 14]) }
    case 'parallel': return { outline: rounded(width, height, 4), more: `M0 5H${width}M0 ${height - 5}H${width}` }
    case 'each': return { outline: rounded(width - 5, height - 5, 8, 0, 5), behind: rounded(width - 5, height - 5, 8, 5, 0) }
    case 'repeat': return { outline: rounded(width, height, 14), more: `M5 16V${height - 16}M${width - 5} 16V${height - 16}` }
    case 'wait': return { outline: `M4 0H${width - 26}Q${width} 0 ${width} ${height / 2}T${width - 26} ${height}H4a4 4 0 0 1 -4 -4V4a4 4 0 0 1 4 -4Z` }
    // A table: a line below its head and one beside its first column
    case 'data': return { outline: rounded(width, height, 4), more: `M6 0V${height}M0 6H${width}` }
    // A box that is closed on all sides
    case 'script': return { outline: rounded(width, height, 4), more: rounded(width - 8, height - 8, 2, 4, 4) }
    case 'code': return { outline: rounded(width, height, 4), more: `M6 0V${height}M${width - 6} 0V${height}` }
    // A card with a folded corner: what somebody has marked for the next time
    case 'remember': return { outline: corners([0, 0], [width - 14, 0], [width, 14], [width, height], [0, height]), more: `M${width - 14} 0V14H${width}` }
    // A book: its back at the left, and its pages below
    case 'keep-in-knowledge': return { outline: rounded(width, height, 6), more: `M10 0V${height}M10 ${height - 6}H${width}` }
    // A sheet of paper with its lower corner turned up
    case 'write-file': return { outline: corners([0, 0], [width, 0], [width, height - 14], [width - 14, height], [0, height]), more: `M${width - 14} ${height}V${height - 14}H${width}` }
    // A card with the hole of a key at its right side
    case 'protect': return { outline: rounded(width, height, 8), more: `M${width - 13} ${height / 2 - 7}a4 4 0 1 0 0.01 0ZM${width - 13} ${height / 2 + 1}V${height / 2 + 9}` }
    case 'workflow': return { outline: rounded(width - 5, height - 5, 6, 0, 5), behind: rounded(width - 5, height - 5, 6, 5, 0), more: `M6 5V${height}` }
    case 'end': return { outline: rounded(width, height, 28), more: rounded(width - 8, height - 8, 24, 4, 4) }
    case null: return { outline: rounded(width, height, 8) }
  }
}

/** A line of the arrangement as a path: straight down, and a soft bend where it goes to the side. */
export function linePath(points: readonly { x: number; y: number }[]): string {
  const [first, ...rest] = points
  let last = first!
  let path = `M${last.x} ${last.y}`
  for (const point of rest) {
    const middle = (last.y + point.y) / 2
    path += point.x === last.x ? `V${point.y}` : point.y === last.y ? `H${point.x}` : `C${last.x} ${middle} ${point.x} ${middle} ${point.x} ${point.y}`
    last = point
  }
  return path
}
