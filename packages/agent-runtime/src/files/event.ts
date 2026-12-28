import type { RunEvent } from '../contracts/index.ts'
import type { FileRow } from '../store/index.ts'

/** What the record of a run says about a file with which it began, that a program of an agent has written in it, or that the Runtime has. */
export function eventOfFile({ id, field, name, type, size, digest, lookedBy, step, requestKey, version, template, madeFrom }: FileRow): RunEvent {
  const about = { file: id, name, mediaType: type, size, digest: digest!, lookedBy }
  if (version !== null) return { type: 'file.written', v: 1, ...about, step: step!, version, isNew: true, template, madeFrom }
  // what it has replaced is known only where it is written
  return step === null ? { type: 'file.given', v: 1, ...about, field: field! } : { type: 'file.made', v: 1, ...about, step, requestKey: requestKey!, replaces: null }
}
