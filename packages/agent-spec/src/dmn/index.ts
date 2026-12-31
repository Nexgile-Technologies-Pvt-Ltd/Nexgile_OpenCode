/** Decision tables from and to files of the DMN standard (#1768, docs/agents/decision-tables.md). */
export { MOST_DMN_BYTES, readDmn } from './read.ts'
export type { DmnLeft, DmnLeftWhy, DmnNote, DmnNoteOfTable, DmnRead, DmnTable } from './read.ts'
export { writeDmn } from './write.ts'
export type { DmnWritten } from './write.ts'
