/**
 * What a form shows (STU-5): the fields of a step, of an action or of any other file of a package, how each one is filled in, the names and
 * the references that fit, and which of several forms a value has. It comes from the schemas of the format, so a new field of the format
 * is in the form without a change here.
 *
 *   const step = formAt(files, 'workflows/refund.yaml', ['steps', 1])
 *   step.input.fields                                         // id, title, read, with, retry, timeout, … each with its path
 *   edit(files, { do: 'setField', file, path, value })        // what a person has filled in (`../edit`)
 *
 * It shows also what is not in the file yet (`value` undefined), and what this version does not know (`isUnknown`), so that nothing is lost
 * without a word. A form decides nothing: whether a value is right is said by the check, at the same path.
 */
export { choiceAt, type ChoiceHere } from './choices.ts'
export { formAt, valueInWay, type FormField, type Input, type Named, type Takes, type TextForm } from './form.ts'
export { isComplete, isSettled, isWord } from './complete.ts'
export { newEntry, textOfValue, valueOfText, waysOfEntry } from './entries.ts'
export { FUNCTIONS, referencesFor, type Reference } from './references.ts'
export { namedAt } from './names.ts'
export { changeProtect, type FieldToRead, protectAt, type ProtectHere, readAgain } from './protect.ts'
export { resultsNow, type ExampleRows, type Examples, type ResultNow, type ResultsOptions } from './results.ts'
