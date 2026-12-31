/**
 * The scripts of a package (SBX-2): a short program with a function "run" that gets the input of its step and gives its result, or with a function "judge" (EVA-5). It is read
 * here and never run. It runs in a sealed box and nowhere else.
 */
import type { ScriptLanguage } from '../schema/index.ts'
import { readJavaScript } from './javascript.ts'
import { readPython } from './python.ts'
import type { FunctionName, ScriptReading } from './reading.ts'

export const readScript = (language: ScriptLanguage, text: string, name: FunctionName = 'run'): ScriptReading => (language === 'python' ? readPython(text, name) : readJavaScript(text, name))

export { resultProblems, useProblems, type ResultProblem, type UseProblem } from './compare.ts'
export { inTheBox, NODE_LIBRARY, PYTHON_LIBRARY, PYTHON_PACKAGES, type FromTheBox } from './in-the-box.ts'
export { FUNCTIONS, type FunctionName, type NamedValues } from './reading.ts'
export type { RunFunction, ScriptProblem, ScriptReading, UsedField, Written } from './reading.ts'
