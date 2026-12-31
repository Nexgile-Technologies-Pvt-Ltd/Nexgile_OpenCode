/**
 * The expressions of a package: conditions, limits, rules and the values that a step hands on. docs/agents/expressions.md describes them
 * for the person who writes a rule.
 *
 *   const { expression, errors } = checkExpression('decimal(${input.amount}) > 500', { input }, { result: 'boolean' })
 *   if (expression) evaluateCondition(expression, { input: { amount: '612.40' } })   // { ok: true, value: true }
 */
export { checkExpression, checkTree } from './check.ts'
export type { CheckedExpression, ExprCheck, ExprCheckOptions, ExprReference } from './check.ts'
export { csvRows } from './csv-text.ts'
export type { CsvRow } from './csv-text.ts'
export { evaluate, evaluateCondition, evaluatorOfItems, ofRunPerson } from './evaluate.ts'
export type { ConditionResult, ExprResult, ExprValues, RunPerson, StepResult } from './evaluate.ts'
export { fillFromInput } from './fill.ts'
export type { BesideInput, FieldOfFile, Filled } from './fill.ts'
export { FUNCTION_NAMES, functionOf, hashKeysIn, opensText, whyNotOpened } from './functions.ts'
export type { CheckedArg } from './functions.ts'
export { MAX_EXPRESSION_DEPTH, MAX_EXPRESSION_LENGTH, parseExpression } from './parse.ts'
export type { Parsed, ParseOptions } from './parse.ts'
export { Pattern, PatternError } from './pattern.ts'
export { closest } from './problem.ts'
export type { ExprCode, ExprProblem } from './problem.ts'
export { dataOfType, fieldOfData, typeOfData, whatMayLack, whyNotInto, whyTooLong } from './schema-types.ts'
export { add, addWritten, compare, parseExact, TooLarge, writeExact } from './number.ts'
export { decide, failed, fittingRows, namesOf, noRow } from './table.ts'
export type { Decision, DecisionRow, DecisionTable, Fitting } from './table.ts'
export { checkTemplate, checkValue, evaluateTemplate, evaluateValue, writeInto } from './template.ts'
export type { CheckedTemplate, CheckedValue, TemplateCheck, ValueCheck, ValueProblem, ValueResult } from './template.ts'
export { sizeOf, whyTooLarge } from './size.ts'
export { LANGUAGE_NAMES, namesOf as namesInLanguage } from './languages.ts'
export { likeThousands } from './thousands.ts'
export { isKeptWord, isOfRunPerson, RUN_PERSON_FIELDS, writeReference } from './tree.ts'
export type { CompareOp, Expr, LiteralType, PersonField, Reference, RunPersonField, Spot } from './tree.ts'
export { FIELDS_OF_FILE, INSIDE_CALL, isFileField, sayType } from './types.ts'
export type { ExprField, ExprType, ExprTypes, FileField } from './types.ts'
export type { Json } from './values.ts'
export { parseDay, parseMoment, writeDay } from './dates.ts'
export { clockAt, isZone, momentOf, writeMoment } from './zones.ts'
export type { Clock } from './zones.ts'
