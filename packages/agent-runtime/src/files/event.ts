import type { RunEvent } from '../contracts/index.ts'
import type { FileRow } from '../store/index.ts'

/** What the record of a run says about a file with which it began. */
export const eventOfFile = ({ id, field, name, type, size, digest, lookedBy }: FileRow): RunEvent => ({ type: 'file.given', v: 1, file: id, field: field!, name, mediaType: type, size, digest: digest!, lookedBy })
