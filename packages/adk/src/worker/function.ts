/** One own function of the company: its name, its version, what goes in and comes out, and the code. */
import type { ObjectData } from '@nexgile/agent-spec/schema'
import { objectOf, ShapeError, type FieldSpec, type HoldsOf, type OptionalNames, type Shape } from '../kit/data.ts'
import type { CallFiles } from './files.ts'
import type { Logger } from './log.ts'
import { LIMITS } from './wire.ts'

/** A value as a function gets and gives it. An amount is a text, so that no digit is lost; a day and a moment are texts too, and a file is the text that stands for it. */
export type ValueOf<Spec extends FieldSpec> = ValueOfHolds<HoldsOf<Spec>>
type ValueOfHolds<What> = What extends { orNull: true } ? Value<What> | null : Value<What>
type Value<What> = What extends { kind: 'text'; of: infer Of extends string }
  ? Of
  : What extends { kind: 'integer' }
    ? number
    : What extends { kind: 'boolean' }
      ? boolean
      : What extends { kind: 'list'; of: infer Item extends FieldSpec }
        ? ValueOf<Item>[]
        : What extends { kind: 'object'; of: infer Inside extends Shape }
          ? FieldsOf<Inside>
          : string

/** The fields of an input or an output as TypeScript sees them. */
export type FieldsOf<S extends Shape> = { [Name in Exclude<keyof S, OptionalNames<S>>]: ValueOf<S[Name]> } & { [Name in OptionalNames<S>]?: ValueOf<S[Name]> }

/** What a function gets beside its input. */
export interface CallContext {
  /** Is aborted when the time is over, the run was ended, or the worker stops. Hand it on to `fetch` and to everything else that can take it. */
  signal: AbortSignal
  /** Writes lines that say to which run they belong. The secrets of this call are taken out of them. */
  log: Logger
  /** The secrets that the settings of the area give to this function, by name. */
  secrets: Readonly<Record<string, string>>
  /** The key against repeats: the same when this call comes a second time. An action hands it to the system that it changes. */
  key: string
  /** 1, and more when a worker before had this call and disappeared. */
  attempt: number
  /** The run and its step, for a system that wants to know where a call comes from. */
  run: string
  step: string
  /**
   * In a test that has a business system of its own, the address of that system: the function works there, and nowhere else. Null otherwise,
   * and then it takes its own address: `const ledger = system ?? process.env.LEDGER_URL`.
   */
  system: string | null
  /** The files whose numbers stand in the input, and those that the function makes: `await files.read(input.contract)`. */
  files: CallFiles
}

export interface FunctionSpec<In extends Shape, Out extends Shape> {
  /** As the package names it: `computeTax`. */
  name: string
  /** As the package names it, in quotes: `'1.2'`. Give it another one when the input, the output or the meaning changes. */
  version: string
  /** `read`: it reads or calculates. `action`: it changes something, and is never simply done again. */
  kind: 'read' | 'action'
  input: In
  output: Out
  run(input: FieldsOf<In>, context: CallContext): Promise<FieldsOf<Out>> | FieldsOf<Out>
}

/** What `defineFunction` gives, for `startWorker`. */
export interface WorkerFunction {
  readonly name: string
  readonly version: string
  readonly kind: 'read' | 'action'
  readonly input: ObjectData
  readonly output: ObjectData
  /** It is only called with an input that fits, and what it gives is checked. */
  run(input: never, context: CallContext): unknown
}

/**
 * An own function, for the steps of a workflow and for the reads and actions of the business map.
 *
 * @example
 * const computeTax = defineFunction({
 *   name: 'computeTax',
 *   version: '1.2',
 *   kind: 'read',
 *   input: { amount: 'decimal', country: 'text' },
 *   output: { tax: 'decimal' },
 *   run: async ({ amount, country }, { signal }) => ({ tax: await oldLibrary.tax(amount, country, signal) }),
 * })
 */
export function defineFunction<const In extends Shape, const Out extends Shape>(spec: FunctionSpec<In, Out>): WorkerFunction {
  const { name, version, kind, run } = spec
  for (const [what, value] of [['name', name], ['version', version]] as const) {
    if (typeof value !== 'string' || value.trim() === '' || value.length > LIMITS.name || /[\r\n]/.test(value)) throw new TypeError(`The ${what} of a function is one line of 1 to ${LIMITS.name} characters${what === 'version' ? ", in quotes: '1.2'" : ": 'computeTax'"}.`)
  }
  if (kind !== 'read' && kind !== 'action') throw new TypeError(`${name}: say kind: 'read' when it changes nothing, or kind: 'action' when it changes something.`)
  if (typeof run !== 'function') throw new TypeError(`${name}: "run" is the function that does the work.`)
  const shape = (what: 'input' | 'output'): ObjectData => {
    try {
      return objectOf(spec[what])
    } catch (error) {
      throw error instanceof ShapeError ? new TypeError(`${name}: ${what}: ${error.message}`) : error
    }
  }
  return Object.freeze({ name, version, kind, input: shape('input'), output: shape('output'), run: run as WorkerFunction['run'] })
}

export interface FailureOptions {
  /** A short word for programs: `no_such_country`. */
  code?: string
  /** `false`: the same call will never go well, so nobody has to try again. */
  again?: boolean
  /** For an action: it is certain that nothing was changed. Without it, the Runtime has to find out whether it happened. */
  nothingHappened?: boolean
  cause?: unknown
}

/**
 * A failure with more to say than a plain error.
 *
 * @example
 * throw new FunctionFailure('There is no tax rate for this country.', { code: 'no_such_country', again: false, nothingHappened: true })
 */
export class FunctionFailure extends Error {
  override readonly name = 'FunctionFailure'
  readonly code: string
  readonly again: boolean
  readonly nothingHappened: boolean
  constructor(message: string, { code = 'failed', again = true, nothingHappened = false, cause }: FailureOptions = {}) {
    super(message, cause === undefined ? undefined : { cause })
    if (!/^[a-z][a-z0-9_]{0,59}$/.test(code)) throw new TypeError(`The code of a failure is a short word of small letters, digits and "_", not ${JSON.stringify(code).slice(0, 80)}.`)
    this.code = code
    this.again = again
    this.nothingHappened = nothingHappened
  }
}
