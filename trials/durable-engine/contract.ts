/**
 * A draft of the `DurableContext` of AFD-4 (#1356), narrowed to what both engines can offer.
 * One difference: a step is named and gets its input as data, because Temporal runs a step ("activity")
 * outside of the workflow's sandbox, where a closure of the workflow cannot go.
 */
export type Json = null | boolean | number | string | Json[] | { [key: string]: Json }

export interface StepLimits { timeoutMs: number; attempts: number }

export interface Ctx {
  readonly runId: string
  now(): Promise<number>
  step(key: string, name: string, input: Json, limits?: Partial<StepLimits>): Promise<Json>
  waitFor(name: string, options: { until?: number }): Promise<{ kind: 'signal'; value: Json } | { kind: 'deadline' }>
  all(branches: ReadonlyArray<() => Promise<Json>>, options: { atOnce: number }): Promise<Json[]>
  /** True for a run that started after this change of the code, false for one that is older. */
  changed(name: string): Promise<boolean>
}

export type Program = (ctx: Ctx, input: any) => Promise<Json>

/** What the driver of the tests needs from an engine. */
export interface Driver {
  readonly name: 'dbos' | 'temporal'
  start(runId: string, program: string, input: Json): Promise<void>
  signal(runId: string, name: string, signalId: string, value: Json): Promise<void>
  status(runId: string): Promise<string>
  result(runId: string, timeoutMs: number): Promise<any>
  /** Runs that are not over. */
  open(): Promise<number>
  close(): Promise<void>
}
