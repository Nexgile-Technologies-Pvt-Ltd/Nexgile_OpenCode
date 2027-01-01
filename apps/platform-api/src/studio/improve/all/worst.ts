/** The order of the page of all agents (EVA-8): the one with the worst findings first. */
import type { StudioAgentOfFindings } from '@nexgile/platform-client'
import { ORDER } from '../../agents/service.ts'

export type Weighed = Pick<StudioAgentOfFindings, 'open' | 'back' | 'late' | 'proposals' | 'agent' | 'title' | 'project'>

const nameOf = ({ title, agent }: Weighed): string => title ?? agent ?? ''
/**
 * One critical finding is worse than any number of high ones, and so on down. Of two with the same findings, the one where a repair did not hold is worse, then
 * the one where a day is over, then the one where a proposal waits for a person. The rest is as in a book, so that the order is the same each time.
 */
export function byWorst(a: Weighed, b: Weighed): number {
  return (
    b.open.critical - a.open.critical || b.open.high - a.open.high || b.open.medium - a.open.medium || b.open.low - a.open.low ||
    b.back - a.back || b.late - a.late || b.proposals - a.proposals ||
    ORDER.compare(nameOf(a), nameOf(b)) || ORDER.compare(a.project.title, b.project.title) || (`${a.project.id} ${a.agent}` < `${b.project.id} ${b.agent}` ? -1 : 1)
  )
}
