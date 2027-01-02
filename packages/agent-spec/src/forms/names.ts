/** Which kind of thing a field names, also when there is none of them yet: a form offers to make the first one. */
import type { PartName } from '../schema/package.ts'
import type { StepPath } from '../schema/workflows.ts'

const TOOLS: PartName[] = ['reads', 'actions', 'rules']

/** By the kind of the file, and the path with "*" for every place of a list and every free name. */
const NAMES: readonly [part: PartName, path: RegExp, named: PartName[]][] = [
  ['agents', /^(?:memory\.propose\.|sources\.)?model$/, ['models']],
  ['agents', /^(?:team\.)?tools\.\*$/, TOOLS],
  ['agents', /^chat\.history\.model$/, ['models']],
  ['agents', /^chat\.public\.tools\.\*\.use$/, ['reads', 'rules']],
  ['agents', /^chat\.public\.hand_over\.workflow$/, ['workflows']],
  ['agents', /^knows\.\*$/, ['objects', 'rules']],
  ['agents', /^(?:skills|always_read)\.\*$/, ['skills']],
  ['agents', /^prompts\.\*\.read$/, ['reads']],
  ['agents', /^write_files\.templates\.\*\.template$/, ['templates']],
  ['agents', /^workbench\.(?:network|repositories\.\*)\.connection$/, ['connections']],
  ['agents', /^team\.helpers\.\*\.agent$/, ['agents']],
  ['agents', /^team\.helpers\.\*\.hands_over\.\*$/, ['objects']],
  ['workflows', /steps\.\*\.agent$/, ['agents']],
  ['workflows', /steps\.\*\.read$/, ['reads']],
  ['workflows', /steps\.\*\.rule$/, ['rules']],
  ['workflows', /steps\.\*\.action$/, ['actions']],
  ['workflows', /steps\.\*\.workflow$/, ['workflows']],
  // which of the two, the field "language" beside it says
  ['workflows', /steps\.\*\.script$/, ['python', 'javascript']],
  ['workflows', /steps\.\*\.template$/, ['templates']],
  ['workflows', /steps\.\*\.(?:browser\.|workbench\.(?:network|repositories\.\*)\.)?connection$/, ['connections']],
  ['workflows', /steps\.\*\.(?:(?:sources|worker)\.)?model$/, ['models']],
  ['workflows', /steps\.\*\.tools\.\*$/, TOOLS],
  ['workflows', /steps\.\*\.score\.judges\.\*$/, ['judges']],
  ['workflows', /steps\.\*\.score\.rule$/, ['rules']],
  ['workflows', /^triggers\.\*\.connection$/, ['connections']],
  ['links', /^(?:from|to)\.object$/, ['objects']],
  ['links', /^(?:from|to)\.thing$/, ['things']],
  ['things', /^in\.[^.]+\.source$/, ['connections']],
  ['things', /^in\.[^.]+\.object$/, ['objects']],
  ['things', /^in\.[^.]+\.match$/, ['matches']],
  ['matches', /^(?:from|to)\.object$/, ['objects']],
  ['words', /^stands_for\.thing$/, ['things']],
  ['words', /^stands_for\.number$/, ['numbers']],
  ['facts', /^things\.[^.]+\.kind$/, ['objects']],
  ['facts', /^facts\.\*\.link$/, ['links']],
  ['objects', /^questions\.connection$/, ['connections']],
  ['numbers', /^(?:rates\.)?object$/, ['objects']],
  ['numbers', /^thing$/, ['things']],
  ['reads', /^(?:object|call\.question\.\*)$/, ['objects']],
  ['reads', /^call\.things\.\*$/, ['things']],
  ['reads', /^(?:connection|call\.across\.\*)$/, ['connections']],
  ['actions', /^object$/, ['objects']],
  ['actions', /^connection$/, ['connections']],
  ['actions', /^undo$/, ['actions']],
  ['actions', /^check\.read$/, ['reads']],
  ['connections', /^connections\.[^.]+\.test_documents\.\*$/, ['documents']],
  ['models', /^models\.\*\.reserve$/, ['models']],
  ['tests', /^workflow$/, ['workflows']],
  ['tests', /^(?:memory\.\*\.)?agent$/, ['agents']],
  ['tests', /^(?:expect\.)?kept\.\*\.workflow$/, ['workflows']],
  ['tests', /^talk\.\*\.answer\.sources\.\*$/, ['reads']],
  ['tests', /^rule$/, ['rules']],
  ['tests', /^action$/, ['actions']],
  ['tests', /^faults\.\*\.connection$/, ['connections']],
  ['tests', /^faults\.\*\.tool$/, ['reads', 'actions']],
  ['tests', /^recorded\.\*\.read$/, ['reads']],
  ['tests', /^recorded\.\*\.action$/, ['actions']],
  ['tests', /^expect\.systems\.\*\.read$/, ['reads']],
  ['tests', /^expect\.actions\.\*\.action$/, ['actions']],
  ['tests', /^expect\.other_changes\.\*\.connection$/, ['connections']],
  ['tests', /^expect\.alike\.cases\.\*(?:\.test)?$/, ['tests']],
  ['tests', /^expect\.judges\.\*\.judge$/, ['judges']],
  ['tests', /^expect\.judges\.\*\.check\.(?:tool|tools\.\*)$/, TOOLS],
  ['judges', /^model$/, ['models']],
  ['judges', /^code\.script$/, ['python', 'javascript']],
  ['judges', /^check\.(?:tool|tools\.\*)$/, TOOLS],
  ['wishes', /^with\.agent$/, ['agents']],
  ['wishes', /^with\.workflow$/, ['workflows']],
  ['wishes', /^must_not\.do\.\*$/, ['actions']],
  ['notes', /^at\.workflow$/, ['workflows']],
]
/** These name it with its kind before it: `read:get-invoice`. */
const WITH_KIND: Partial<Record<PartName, string>> = { reads: 'read', actions: 'action', rules: 'rule', objects: 'object' }

const patternOf = (part: PartName, path: StepPath) => path.map((name, index) => (typeof name === 'number' || (part === 'models' && index === 1) ? '*' : name)).join('.')

/** The kinds of things that this field can name, with what stands before the id. Empty for every other field. */
export function namedAt(part: PartName, path: StepPath): { part: PartName; before: string }[] {
  const where = patternOf(part, path)
  const found = NAMES.find(([of, pattern]) => of === part && pattern.test(where))
  return (found?.[2] ?? []).map((named) => ({ part: named, before: ((part === 'agents' || part === 'workflows') && /(?:tools|knows)\.\*(?:\.use)?$/.test(where)) || where === 'talk.*.answer.sources.*' ? `${WITH_KIND[named]}:` : '' }))
}
