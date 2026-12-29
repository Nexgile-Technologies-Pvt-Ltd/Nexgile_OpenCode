/**
 * The scripts of the package, without running them: whether each can be read, has its function "run" and finds in the box what it takes, and
 * whether it fits the shapes of the steps that use it.
 */
import { placesOf } from '../files/text.ts'
import { filePath, SCRIPT_LANGUAGES, type ScriptLanguage, type ScriptStep } from '../schema/index.ts'
import { inTheBox, readScript, resultProblems, useProblems } from '../scripts/index.ts'
import type { CheckCode } from './codes.ts'
import type { Add } from './finding.ts'
import type { Known } from './known.ts'

const NAMES: Record<ScriptLanguage, string> = { python: 'Python', javascript: 'JavaScript' }
const RUN: Record<ScriptLanguage, string> = { python: 'def run(input):', javascript: 'export function run(input) {' }
const RETURN: Record<ScriptLanguage, string> = { python: 'return {"days": days}', javascript: 'return { days }' }
/** What needs more than a sealed box is a function of a worker. */
const OR_WORKER = 'let a worker of your own do it, with a step of the kind "code", which is called "Function" in Studio'

interface User {
  step: ScriptStep
  workflow: string
}

export function checkScripts(known: Known, add: Add): void {
  const users = new Map<string, User[]>()
  for (const workflow of Object.values(known.pkg.workflows)) {
    for (const { step } of known.stepsOf(workflow)) {
      if (step.kind !== 'script') continue
      const file = filePath(step.language, step.script)
      users.set(file, [...(users.get(file) ?? []), { step, workflow: workflow.id }])
    }
  }
  const isAllKnown = ![...known.broken].some((file) => file.startsWith('workflows/'))
  for (const language of SCRIPT_LANGUAGES) {
    for (const [id, text] of Object.entries(known.pkg[language])) checkScript(language, id, text, users.get(filePath(language, id)) ?? [], isAllKnown, add)
  }
}

function checkScript(language: ScriptLanguage, id: string, text: string, users: readonly User[], isAllKnown: boolean, add: Add): void {
  const file = filePath(language, id)
  const placeOf = placesOf(text)
  /** Several steps can use the same script, and what is wrong for each of them is said once. */
  const said = new Set<string>()
  const say = (code: CheckCode, at: number, message: string, fix: (where: string) => string) => {
    const spot = placeOf(at)
    if (said.has(`${code}:${at}:${message}`)) return
    said.add(`${code}:${at}:${message}`)
    add({ code, file, path: [], spot, message, fix: fix(`in line ${spot.line} of ${file}`) })
  }

  if (users.length === 0 && isAllKnown) {
    add({ code: 'SCRIPT_UNUSED', file, path: [], message: `No step uses the script "${id}".`, fix: `Take the file ${file} away, or name it in a step of the kind "script".` })
  }
  const { problem, imports, run, uses } = readScript(language, text)
  if (problem) return say('SCRIPT_UNREADABLE', problem.at, `This is no ${NAMES[language]}: ${problem.says}.`, (where) => `Correct it ${where}.`)

  for (const { module, at } of imports) {
    const name = module.replace(/^global:/, '')
    const found = module.startsWith('global:') ? 'needs_network' : inTheBox(language, module)
    if (found === 'there') continue
    if (found === 'needs_network') say('SCRIPT_NEEDS_NETWORK', at, `The script takes "${name}", and that needs a network. A sealed box has none.`, (where) => `Take it out ${where}, and let a read of a connection get the data before this step. Or ${OR_WORKER}.`)
    else if (found === 'other_file') say('SCRIPT_NOT_IN_BOX', at, `The script takes "${name}", and it is alone in its box: the other files of the package are not there.`, (where) => `Write what you need into this file, and take the line away ${where}.`)
    else say('SCRIPT_NOT_IN_BOX', at, `There is no "${name}" in the sealed box${found === 'absent_and_outside' ? ', and no network for it' : ''}.`, (where) => `Take it out ${where}, and use what ${language === 'python' ? 'Python and the packages of the box bring, such as pandas' : 'Node.js brings itself'}. Or ${OR_WORKER}.`)
  }

  if (!run) {
    say('SCRIPT_WITHOUT_RUN', 0, 'The script has no function "run". The step calls it with the input and takes what it gives back.', () => `Write "${RUN[language]}" into ${file}, with "${RETURN[language]}" at its end.`)
    return
  }
  if (run.takesOne === false) say('SCRIPT_WITHOUT_RUN', run.at, 'The function "run" gets one value, the input of the step, and this one takes another number of values.', (where) => `Write "${RUN[language]}" ${where}.`)
  if (run.isGenerator) say('SCRIPT_WITHOUT_RUN', run.at, 'The function "run" gives its values one after the other with "yield", and a step needs one result.', (where) => `Collect the values in a list and give it back with "return" in the function ${where}.`)
  else if (run.givesNothing) say('SCRIPT_WITHOUT_RUN', run.at, 'The function "run" gives nothing back, so the step has no result.', (where) => `Write "${RETURN[language]}" at the end of the function ${where}.`)

  for (const { step, workflow } of users) {
    const where = `the step "${step.id}" of ${filePath('workflows', workflow)}`
    for (const { at, name, near } of useProblems(uses, step.input)) {
      say('SCRIPT_UNKNOWN_FIELD', at, `The input of ${where} has no field "${name}".${near === null ? '' : ` Did you mean "${near}"?`}`, (line) => (near === null ? `Add the field to "input" of ${where}, or take it out ${line}.` : `Write "${near}" ${line}.`))
    }
    for (const result of run.results) {
      for (const { at, path, is, message, near } of resultProblems(result, step.output)) {
        const field = path.length === 0 ? 'the result' : `"${path.join('.')}"`
        if (is === 'left_out') say('SCRIPT_RESULT_LEFT_OUT', at, `The output of ${where} has no field ${field}, so no later step sees it.${near === null ? '' : ` Did you mean "${near}"?`}`, (line) => (near === null ? `Add the field to "output" of ${where}, or take it out ${line}.` : `Write "${near}" ${line}.`))
        else if (is === 'missing') say('SCRIPT_WRONG_RESULT', at, `${message.replace(/\.$/, '')}, and the output of ${where} needs it.${near === null ? '' : ` Did you mean ${field} where "${near}" stands?`}`, (line) => (near === null ? `Add ${field} to the result ${line}, or take it out of "required" in ${where}.` : `Write ${field} in place of "${near}" ${line}.`))
        else say('SCRIPT_WRONG_RESULT', at, `This does not fit ${path.length === 0 ? 'the output' : `the field ${field} in the output`} of ${where}. ${message}`, (line) => `Give ${field} the kind of value that "output" names ${line}, or change "output" of ${where}.`)
      }
    }
  }
}
