/** What a page has to know before somebody chooses a file for a start or a message (docs/agents/files.md#how-large-files-can-be). */
import { mostFor } from '@nexgile/agent-runtime/files'
import { z } from 'zod'
import type { Runtime } from '../runtime.ts'

export const HowTaken = z.object({ most: z.int(), ofArea: z.int(), together: z.int().nullable(), lookedBy: z.string().nullable(), links: z.array(z.object({ /** Its name, for `files.link`. */ place: z.string(), title: z.string() })) })

export function howTaken(files: Runtime['files'], area: string): z.infer<typeof HowTaken> {
  const { file, start } = files.sizesOf(area)
  return { most: mostFor(null, file), ofArea: file, together: start, lookedBy: files.lookedBy(area), links: Object.entries(files.placesOf(area)).map(([place, { title }]) => ({ place, title })) }
}
