/** An expression as a tree. The check, the evaluation, the sentences of a comparison and Studio's editor all read this. */

export interface Spot {
  /** The first character in the text, and the one after the last. */
  from: number
  to: number
}

/** What is known of the person for whom a run works. */
export const RUN_PERSON_FIELDS = ['email', 'name', 'id'] as const
export type RunPersonField = (typeof RUN_PERSON_FIELDS)[number]
/** A run that works for nobody has no `person`: one that a schedule, an event or a program has started. */
export type RunField = 'id' | 'caseId' | 'startedAt' | `person.${RunPersonField}`
/** When it is over, as people of the language read it: `30 December 2026` and `30 December 2026, 17:00`. */
export type DeadlineField = 'day' | 'time'
/** What is known of the person who asks, for the rows that they may see: `${person.email}`. */
export type PersonField = 'id' | 'email'

export const isOfRunPerson = (field: RunField): field is `person.${RunPersonField}` => field.startsWith('person.')
export const fieldOfRunPerson = (field: `person.${RunPersonField}`): RunPersonField => field.slice('person.'.length) as RunPersonField

/** What stands inside `${…}`. `path` holds the names of the fields below it, from the outside to the inside. */
export type Reference =
  | { root: 'steps'; step: string; path: string[] }
  | { root: 'input' | 'output' | 'item'; path: string[] }
  /** A value that the workflow keeps from one run for the next one, as this run has found it. */
  | { root: 'kept'; name: string; path: string[] }
  | { root: 'run'; field: RunField }
  | { root: 'deadline'; field: DeadlineField }
  | { root: 'index' }
  /** A column of a table, in a condition over its rows and in the formula of a number. It is written without `${…}`: `region == "DE"`. */
  | { root: 'row'; path: string[] }
  | { root: 'person'; field: PersonField }

/** The value below which this share of all values lies. `isOne`: one of the values themselves, and nothing between two of them. */
export interface Share { at: string; isOne: boolean }

export type CompareOp = '==' | '!=' | '<' | '<=' | '>' | '>='
export type MathOp = '+' | '-' | '*' | '/'
export type LogicOp = 'and' | 'or'

export type LiteralType = 'text' | 'whole' | 'decimal' | 'boolean' | 'date' | 'time'

export type Expr = Spot &
  (
    | { kind: 'literal'; type: 'boolean'; value: boolean }
    /** A number is kept as it is written, so that no digit is lost. */
    | { kind: 'literal'; type: Exclude<LiteralType, 'boolean'>; value: string }
    | { kind: 'reference'; reference: Reference }
    | { kind: 'not' | 'minus'; of: Expr }
    | { kind: 'compare'; op: CompareOp; left: Expr; right: Expr }
    | { kind: 'math'; op: MathOp; left: Expr; right: Expr }
    | { kind: 'logic'; op: LogicOp; left: Expr; right: Expr }
    | { kind: 'call'; name: string; args: Expr[]; /** Of `percentile` in a question, and in the formula of a number after its check (`meanings/middle.ts`). */ share?: Share }
  )

/** Words of the language, and those of other languages that people write by mistake. A column with such a name is written as `${row.not}`. */
const KEPT_WORDS: ReadonlySet<string> = new Set(['and', 'or', 'not', 'true', 'false', 'null', 'none', 'nil', 'undefined', 'if', 'in'])
export const isKeptWord = (name: string): boolean => KEPT_WORDS.has(name.toLowerCase())

/** The reference as it is written in a package: `${steps.read-invoice.output.amount}`. */
export function writeReference(reference: Reference): string {
  switch (reference.root) {
    case 'steps': return `\${${['steps', reference.step, 'output', ...reference.path].join('.')}}`
    case 'kept': return `\${${['kept', reference.name, ...reference.path].join('.')}}`
    case 'run':
    case 'deadline': return `\${${reference.root}.${reference.field}}`
    case 'index': return '${index}'
    case 'row': return reference.path.some(isKeptWord) ? `\${row.${reference.path.join('.')}}` : reference.path.join('.')
    case 'person': return `\${person.${reference.field}}`
    default: return `\${${[reference.root, ...reference.path].join('.')}}`
  }
}
