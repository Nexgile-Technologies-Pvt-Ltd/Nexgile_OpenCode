/**
 * Lists in a short form, for a model that reads them (STP-4, #2172): the names of the fields stand there once, and each entry is one line. The
 * form is TOON in its version 4.4 (https://github.com/toon-format/spec), with all of its rules, and nothing of our own.
 */
export { readShort, type ReadList, type ReadShort, type ShortOptions } from './read.ts'
export { holdsRows } from './shape.ts'
export { columnsOf, NoShortForm, writeShort } from './write.ts'
