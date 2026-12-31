import type { StoryLine } from './story.ts'
import type { RunEventView } from './types.ts'

/** What the run has made, for whoever sees the values: a file, or a program of an agent, which has run and can run once more. */
export function madeBy({ event, actor, values, number }: RunEventView): Pick<StoryLine, 'file' | 'program'> {
  if (values !== 'shown') return {}
  if (event.type === 'file.written' || event.type === 'file.not_written') return { file: event.file }
  if (actor.kind !== 'agent') return {}
  if (event.type === 'file.made') return { file: event.file }
  return event.type === 'code.ended' && event.result !== 'refused' && event.result !== 'lost' ? { program: number } : {}
}
