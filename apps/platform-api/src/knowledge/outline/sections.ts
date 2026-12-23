/**
 * TRC-8: the id of a run of parts of a file, as `read_knowledge_outline` and `search_knowledge` give it to agents and
 * `read_knowledge_file` takes it: `<reading>:<first part>-<last part>`. It says itself what it stands for, so nothing is stored for
 * it. Each time a file is read its parts are others, also for the same version (values that were hidden, text that was recognised
 * later): the reading is the id of the file's first part, so an id from before is known as such.
 */
export interface FileSection {
  reading: string
  /** The first part, and the one after the last. */
  from: number
  to: number
}

const SECTION = /^(\d{1,18}):(\d{1,9})-(\d{1,9})$/

export const sectionId = ({ reading, from, to }: FileSection): string => `${reading}:${from}-${to - 1}`

/** What an id stands for; null for any other text, which is a heading then. */
export function sectionOf(id: string): FileSection | null {
  const [, reading, from, last] = SECTION.exec(id.trim()) ?? []
  if (reading === undefined) return null
  const at = { reading, from: Number(from), to: Number(last) + 1 }
  return at.to > at.from ? at : null
}
