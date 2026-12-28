/** An expression as a tree. The check, the evaluation, the sentences of a comparison and Studio's editor all read this. */

export interface Spot {
  /** The first character in the text, and the one after the last. */
  from: number
  to: number
}

export type RunField = 'id' | 'caseId' | 'startedAt'
/** When it is over, as people of the language read it: `30 December 2026` and `30 December 2026, 17:00`. */
export type DeadlineField = 'day' | 'time'

/** What stands inside `${…}`. `path` holds the names of the fields below it, from the outside to the inside. */
export type Reference =
  | { root: 'steps'; step: string; path: string[] }
  | { root: 'input' | 'output' | 'item'; path: string[] }
  | { root: 'run'; field: RunField }
  | { root: 'deadline'; field: DeadlineField }
  | { root: 'index' }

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
    | { kind: 'call'; name: string; args: Expr[] }
  )

/** The reference as it is written in a package: `${steps.read-invoice.output.amount}`. */
export function writeReference(reference: Reference): string {
  switch (reference.root) {
    case 'steps': return `\${${['steps', reference.step, 'output', ...reference.path].join('.')}}`
    case 'run':
    case 'deadline': return `\${${reference.root}.${reference.field}}`
    case 'index': return '${index}'
    default: return `\${${[reference.root, ...reference.path].join('.')}}`
  }
}
