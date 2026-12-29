/**
 * Runs own functions of the company beside the Runtime: `defineFunction` says what a function takes and gives, `startWorker` asks the
 * Runtime for work (docs/agents/workers.md). Unlike the rest of the kit this part runs something, so it is an entry of its own.
 */
export { defineFunction, FunctionFailure } from './function.ts'
export type { CallContext, FailureOptions, FieldsOf, FunctionSpec, ValueOf, WorkerFunction } from './function.ts'
export type { CallFiles, GivenFile } from './files.ts'
export type { Details, Logger, LogLine, WriteLine } from './log.ts'
export { WorkerRefused } from './wire.ts'
export type { CallFile } from './wire.ts'
export { startWorker } from './worker.ts'
export type { RunningWorker, WorkerOptions } from './worker.ts'
