import type { StoryLine } from './story.ts'
import type { RunEventView } from './types.ts'

/** What an agent has made with a program, for whoever sees the values: the file, or the program itself, which has run and can run once more. */
export function madeBy({ event, actor, values, number }: RunEventView): Pick<StoryLine, 'file' | 'program'> {
  if (values !== 'shown' || actor.kind !== 'agent') return {}
  if (event.type === 'file.made') return { file: event.file }
  return event.type === 'code.ended' && event.result !== 'refused' && event.result !== 'lost' ? { program: number } : {}
}
