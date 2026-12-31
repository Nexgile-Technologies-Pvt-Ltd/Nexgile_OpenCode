import type { RunEvent } from '../contracts/index.ts'
import type { FileRow } from '../store/index.ts'

/** What the record of a run says about a file with which it began, that a program of an agent has written in it, or that the Runtime has. */
export function eventOfFile({ id, field, name, type, size, digest, lookedBy, step, requestKey, version, template, madeFrom, drawn, why, link }: FileRow): RunEvent {
  const about = { file: id, name, mediaType: type, size, digest: digest!, lookedBy }
  // how much of it does not fit is known only where it is written
  if (why === 'does_not_fit') return { type: 'file.not_written', v: 1, step: step!, file: id, name, misfits: 0 }
  if (version !== null) {
    const by = drawn && { connection: drawn.connection, model: drawn.model, width: drawn.width, height: drawn.height, words: null }
    return { type: 'file.written', v: 2, ...about, step: step!, version, isNew: true, template, madeFrom, drawn: by }
  }
  // a file counts among those of its step, and the record says in which of its attempts it was made: each rests on what was read in that one
  const attempt = step === null ? null : /^\/attempt-\d+(?=\/)/.exec(requestKey!.startsWith(step) ? requestKey!.slice(step.length) : '')
  const from = link && { place: link.place, title: link.title, connection: link.connection, path: link.path, version: link.version, stays: link.stays, looksItself: link.looksItself }
  // what it has replaced is known only where it is written
  return step === null ? { type: 'file.given', v: 2, ...about, digest, field: field!, link: from } : { type: 'file.made', v: 1, ...about, step: `${step}${attempt?.[0] ?? ''}`, requestKey: requestKey!, replaces: null }
}
