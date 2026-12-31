/**
 * The scripts of the package, without running them: whether each can be read, has its function "run" and finds in the box what it takes, and
 * whether it fits the shapes of the steps that use it. The program of a judge (EVA-5) has a function "judge" in place of "run", with values of its own.
 */
import { placesOf } from '../files/text.ts'
import { filePath, JUDGE_SEES, SCRIPT_LANGUAGES, type ScriptLanguage, type ScriptStep } from '../schema/index.ts'
import { type AnyJudge, judgeOf, marksOf, MARK_FIELDS, readMark, seenNames } from '../judges/index.ts'
import { closest } from '../expr/problem.ts'
import { type FunctionName, inTheBox, readScript, resultProblems, type ScriptReading, useProblems, type Written } from '../scripts/index.ts'
import type { CheckCode } from './codes.ts'
import { type Add, listed } from './finding.ts'
import type { Known } from './known.ts'

const NAMES: Record<ScriptLanguage, string> = { python: 'Python', javascript: 'JavaScript' }
const HEAD: Record<FunctionName, Record<ScriptLanguage, string>> = {
  run: { python: 'def run(input):', javascript: 'export function run(input) {' },
  judge: { python: 'def judge(seen):', javascript: 'export function judge(seen) {' },
}
const RETURN: Record<FunctionName, Record<ScriptLanguage, string>> = {
  run: { python: 'return {"days": days}', javascript: 'return { days }' },
  judge: { python: 'return {"mark": "wrong", "reason": "470.00 is not 480.00", "places": ["total"]}', javascript: "return { mark: 'wrong', reason: '470.00 is not 480.00', places: ['total'] }" },
}
/** Who calls the function, with what, and what it needs back. */
const CALLER: Record<FunctionName, { calls: string; gets: string; needs: string; without: string }> = {
  run: { calls: 'The step calls it with the input and takes what it gives back.', gets: 'the input of the step', needs: 'a step needs one result', without: 'so the step has no result' },
  judge: { calls: 'The judge calls it with what it sees and takes the mark that it gives back.', gets: 'what the judge sees', needs: 'a judge needs one mark', without: 'so nothing is judged' },
}
/** What needs more than a sealed box is a function of a worker. */
const OR_WORKER = 'let a worker of your own do it, with a step of the kind "code", which is called "Function" in Studio'

interface User {
  step: ScriptStep
  workflow: string
}
type CodeJudge = Extract<AnyJudge, { kind: 'code' }>

export function checkScripts(known: Known, add: Add): void {
  const users = new Map<string, User[]>()
  for (const workflow of Object.values(known.pkg.workflows)) {
    for (const { step } of known.stepsOf(workflow)) {
      if (step.kind !== 'script') continue
      const file = filePath(step.language, step.script)
      users.set(file, [...(users.get(file) ?? []), { step, workflow: workflow.id }])
    }
  }
  const judges = new Map<string, CodeJudge[]>()
  for (const file of Object.values(known.pkg.judges)) {
    const judge = file.code ? judgeOf(file) : null
    if (judge?.kind !== 'code') continue
    const script = filePath(judge.language, judge.script)
    judges.set(script, [...(judges.get(script) ?? []), judge])
  }
  const isAllKnown = ![...known.broken].some((file) => file.startsWith('workflows/') || file.startsWith('judges/'))
  for (const language of SCRIPT_LANGUAGES) {
    for (const [id, text] of Object.entries(known.pkg[language])) checkScript(language, id, text, users.get(filePath(language, id)) ?? [], judges.get(filePath(language, id)) ?? [], isAllKnown, add)
  }
}

function checkScript(language: ScriptLanguage, id: string, text: string, users: readonly User[], judges: readonly CodeJudge[], isAllKnown: boolean, add: Add): void {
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

  if (users.length === 0 && judges.length === 0 && isAllKnown) {
    add({ code: 'SCRIPT_UNUSED', file, path: [], message: `No step uses the script "${id}", and no judge.`, fix: `Take the file ${file} away, or name it in a step of the kind "script" or in "code" of a judge.` })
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

  /** Whether the function is there and can be called, for each of the two that somebody calls. */
  const isCalled = (name: FunctionName, found: ScriptReading['run']): found is NonNullable<ScriptReading['run']> => {
    const { calls, gets, needs, without } = CALLER[name]
    const [head, result] = [HEAD[name][language], RETURN[name][language]]
    if (!found) {
      say('SCRIPT_WITHOUT_RUN', 0, `The script has no function "${name}". ${calls}`, () => `Write "${head}" into ${file}, with "${result}" at its end.`)
      return false
    }
    // of a judge, the values that it needs are looked at with the file of the judge
    if (found.takesOne === false && (name === 'run' || found.named?.values.length === 0)) say('SCRIPT_WITHOUT_RUN', found.at, `The function "${name}" gets one value, ${gets}, and this one takes another number of values.`, (where) => `Write "${head}" ${where}.`)
    if (found.isGenerator) say('SCRIPT_WITHOUT_RUN', found.at, `The function "${name}" gives its values one after the other with "yield", and ${needs}.`, (where) => `Collect the values in a list and give it back with "return" in the function ${where}.`)
    else if (found.givesNothing) say('SCRIPT_WITHOUT_RUN', found.at, `The function "${name}" gives nothing back, ${without}.`, (where) => `Write "${result}" at the end of the function ${where}.`)
    return true
  }
  if (judges.length > 0) {
    const read = readScript(language, text, 'judge')
    if (isCalled('judge', read.run)) for (const judge of judges) checkMarks(judge, read.run, read.uses, say)
  }
  if ((users.length === 0 && judges.length > 0) || !isCalled('run', run)) return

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

type Say = (code: CheckCode, at: number, message: string, fix: (where: string) => string) => void

/** What a judge sees, the values that its file has, and the marks that stand in the program word for word (EVA-5). */
function checkMarks(judge: CodeJudge, { at, named, results }: NonNullable<ScriptReading['run']>, uses: ScriptReading['uses'], say: Say): void {
  const file = filePath('judges', judge.id)
  if (named) {
    const names = Object.keys(judge.values)
    const known = named.values.map(({ name }) => name)
    for (const name of named.isOpen ? [] : names.filter((one) => !known.includes(one))) {
      const near = closest(name, known.filter((other) => !names.includes(other)))
      say('JUDGE_VALUES', at, `The file ${file} has the value "${name}", and the function "judge" does not take it.${near === null ? '' : ` Did you mean "${near}"?`}`, (where) => (near === null ? `Take "${name}" out of "values" of ${file}, or add it to the function ${where}.` : `Write "${near}" into "values" of ${file}.`))
    }
    for (const { name, hasDefault, at: place } of named.values) {
      if (!hasDefault && !Object.hasOwn(judge.values, name)) say('JUDGE_VALUES', place, `The function "judge" needs the value "${name}", and ${file} has none.`, (where) => `Write "${name}" into "values" of ${file}, or give it a value of its own ${where}.`)
    }
  }
  const seen = seenNames(judge.sees)
  for (const { path: [name], at: place } of uses) {
    if (name === undefined || seen.includes(name)) continue
    const other = seenNames(JUDGE_SEES).includes(name)
    const near = other ? null : closest(name, seen)
    say(
      'SCRIPT_UNKNOWN_FIELD', place, other ? `The judge "${judge.id}" does not see "${name}": its file does not name it in "sees".` : `What a judge sees has no "${name}".${near === null ? ` It has ${listed(seen)}.` : ` Did you mean "${near}"?`}`,
      (where) => (other ? `Add "${name === 'tools' ? 'calls' : name}" to "sees" of ${file}, or take it out ${where}.` : `Write ${near === null ? 'the name of something that is there' : `"${near}"`} ${where}.`),
    )
  }
  for (const result of results) {
    const given = jsonOf(result)
    if (given === undefined) continue
    const read = readMark(judge.scale, given)
    const isOpen = result.is === 'object' && !result.fields.has('mark') && result.isOpen
    if (!read.ok && !isOpen) say('SCRIPT_WRONG_RESULT', result.is === 'object' ? (result.fields.get('mark')?.at ?? result.at) : result.at, read.says, (where) => `Give ${marksOf(judge.scale)} as "mark" ${where}, with "reason" as text.`)
    if (result.is !== 'object') continue
    for (const [name, { at: place }] of result.fields) {
      if ((MARK_FIELDS as readonly string[]).includes(name)) continue
      const near = closest(name, MARK_FIELDS.filter((one) => !result.fields.has(one)))
      say('SCRIPT_RESULT_LEFT_OUT', place, `A judge takes "mark", "reason" and "places", and leaves "${name}" out.${near === null ? '' : ` Did you mean "${near}"?`}`, (where) => (near === null ? `Take "${name}" out ${where}.` : `Write "${near}" ${where}.`))
    }
  }
}

/** What stands in the program, with something that fits where the program works it out. Undefined: nobody sees here what it is. */
function jsonOf(written: Written): unknown {
  if (written.is === 'object') {
    const mark = written.fields.get('mark')
    if (!mark) return {}
    // what is worked out can be any mark, and so can everything beside it
    return mark.is === 'unknown' ? undefined : { mark: plainOf(mark) }
  }
  return written.is === 'unknown' ? undefined : plainOf(written)
}
function plainOf(written: Written): unknown {
  switch (written.is) {
    case 'text': case 'number': return written.value
    case 'boolean': return true
    case 'list': return []
    case 'object': return {}
    default: return null
  }
}
