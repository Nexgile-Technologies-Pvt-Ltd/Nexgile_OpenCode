import type { StoryLine } from './story.ts'
import type { RunEventView } from './types.ts'

/** The drafts that are gone: of what did not fit its shape, the last one is kept until its step has written the file. */
export function goneDrafts(events: readonly RunEventView[]): Set<string> {
  const gone = new Set<string>()
  const last = new Map<string, string>()
  for (const { event } of events) {
    if (event.type !== 'file.written' && event.type !== 'file.not_written') continue
    const place = JSON.stringify([event.step, event.name])
    const draft = last.get(place)
    if (draft !== undefined && draft !== event.file) gone.add(draft)
    if (event.type === 'file.written') last.delete(place)
    else last.set(place, event.file)
  }
  return gone
}

/** What the run has made, for whoever sees the values: a file, or a program of an agent, which has run and can run once more. */
export function madeBy({ event, actor, values, number }: RunEventView, gone: ReadonlySet<string>): Pick<StoryLine, 'file' | 'program'> {
  if (values !== 'shown') return {}
  if (event.type === 'file.not_written') return gone.has(event.file) ? {} : { file: event.file }
  if (event.type === 'file.written') return { file: event.file }
  if (actor.kind !== 'agent') return {}
  if (event.type === 'file.made') return { file: event.file }
  return event.type === 'code.ended' && event.result !== 'refused' && event.result !== 'lost' ? { program: number } : {}
}
