/**
 * Every place that has to know a new kind of step, a new kind of connection or a new field of the package format (BAS-1; docs/agents/new-parts.md).
 *
 * The compiler finds only some of them: most places look for the kinds that they have something to do with, and say nothing about another
 * one. So each place stands here, with what to write there and how a kind is found in its text. The recipes of the page come out of these
 * tables, and scripts/__tests__/agent-new-parts.test.ts looks for every kind in every place.
 *
 *   bun scripts/agent-new-parts.ts step <kind>             the recipe for a kind of step, with a tick at each place that knows it
 *   bun scripts/agent-new-parts.ts connection <kind>       the same for a kind of connection
 *   bun scripts/agent-new-parts.ts field <name>            the same for a field, such as `max_model_calls`
 *   bun scripts/agent-new-parts.ts --write                 writes the recipes into docs/agents/new-parts.md
 */
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = join(import.meta.dir, '..')
export const NEW_PARTS_PAGE = 'docs/agents/new-parts.md'

export interface Place {
  /** From the root of the repository. A folder: all files in it together. */
  file: string
  /** What to write there. It stands in the recipe. */
  what: string
  /** Whether the text of the file knows the name. */
  knows: (text: string, name: string) => boolean
  /** What stands there for a name, where the name itself does not. */
  by?: Readonly<Record<string, string>>
  /** Names for which there is nothing to write there, and why. A name that is in neither is a forgotten one. */
  nothing?: { for: readonly string[]; because: string }
}

const quoted = (name: string) => `['"\`]${name}['"\`]`
/** The name as it is written in code: `'write-file'` as a key, `writeFile` as a method of the kit for TypeScript, `write_file` of the one for Python. */
const asKey = (name: string) => (name.includes('-') ? quoted(name) : name)
/** What the kits call a step in another way: `protect` has a method for each thing that it does. */
export const IN_KITS: Readonly<Record<string, string>> = { protect: 'encrypt' }
const asMethod = (name: string) => (IN_KITS[name] ?? name).replace(/-(\w)/g, (_, letter: string) => letter.toUpperCase())
const inPython = (name: string) => (IN_KITS[name] ?? name).replaceAll('-', '_')
const has = (pattern: (name: string) => string) => (text: string, name: string): boolean => new RegExp(pattern(name), 'm').test(text)

/** `case 'wait':`, `kind === 'wait'`, `kind: 'wait'`, `kind: wait`, `kind="wait"`. */
const named = has((name) => `(?:\\bcase |\\b\\w*[kK]ind["']?\\]?\\)? ?(?:===|!==|==|:|=) ?)(?:${quoted(name)}|${name}\\b)`)
/** Or through `agentOfStep(step)`, for the steps that name an agent, `ownWorkflowOf(step)`, for the one that starts a workflow, and `BY_MODEL`, for those that ask a model. */
const compared: Place['knows'] = (text, name) =>
  named(text, name) || (['agent', 'improve', 'plan', 'computer', 'workbench'].includes(name) && /\bagentOfStep\(/.test(text)) || (name === 'workflow' && /\bownWorkflowOf\(/.test(text)) || (['agent', 'classify', 'rank', 'improve', 'plan'].includes(name) && /\bBY_MODEL\.has\(/.test(text))
/** The name between the first line with `from` and the end of what begins there: `'wait'`, or `wait` as a key. */
const inside = (from: string) => (text: string, name: string): boolean => {
  const begin = text.indexOf(from)
  if (begin < 0) throw new Error(`"${from}" is not there any more: say in scripts/agent-new-parts.ts where the kinds stand now`)
  // the first line after it that begins with a closing bracket or an empty one ends it, or its own line when it is closed there
  const rest = text.slice(begin)
  const line = rest.slice(0, rest.indexOf('\n') < 0 ? undefined : rest.indexOf('\n'))
  const isOneLine = /[\]})](?: as const)?[,;)]*$/.test(line)
  const end = rest.search(/\n[\]})]|\n\s*\n/)
  const part = isOneLine ? line : rest.slice(0, end < 0 ? undefined : end)
  return new RegExp(`${quoted(name)}|(?<![\\w.'"-])${name}(?=\\??:|,|\\s*[\\]})]|$)`, 'm').test(part)
}
const or = (...ways: Place['knows'][]): Place['knows'] => (text, name) => ways.some((way) => way(text, name))
const and = (...ways: Place['knows'][]): Place['knows'] => (text, name) => ways.every((way) => way(text, name))
const words = (...keys: string[]) => and(...keys.map((key) => has((name) => `"${key.replaceAll('.', '\\.')}\\.${name}(?:[A-Z]\\w*|_\\w+)?":`)))
const inCode = has((name) => `\`${name}\``)
const capital = (name: string) => name.split('_').map((part) => part[0]!.toUpperCase() + part.slice(1)).join('')

const SPEC = 'packages/agent-spec/src'
const RUNTIME = 'packages/agent-runtime/src'

/** The text of a file, or of every file below a folder. */
export function textOf(path: string, root = ROOT): string {
  const at = join(root, path)
  if (!existsSync(at)) return ''
  if (!statSync(at).isDirectory()) return readFileSync(at, 'utf8')
  // the tests of a folder say nothing about what it can do
  return readdirSync(at).sort().filter((name) => !/^(?:__tests__|__pycache__|node_modules|\..*)$/.test(name)).map((name) => textOf(`${path}/${name}`, root)).join('\n')
}

/** A reason that holds for several places. */
const LOOKED_THROUGH = 'the steps inside of a step are looked through for every kind'

export const STEP_PLACES: readonly Place[] = [
  // --- The format ---
  { file: `${SPEC}/schema/step-kinds.ts`, what: 'The name in `STEP_KINDS`.', knows: inside('export const STEP_KINDS') },
  {
    file: `${SPEC}/schema/workflows.ts`,
    what: 'A type of its own in `Step`, and its fields in `STEP_SCHEMAS`. A step that holds other steps also goes into `listsInside`.',
    knows: and(has((name) => `^export interface \\w+ extends \\w+ \\{ ?kind: ${quoted(name)}|^\\s+kind: ${quoted(name)}|\\bkind: ${quoted(name)}`), has((name) => `head\\(${quoted(name)}`)),
  },
  { file: `${SPEC}/schema/__tests__/examples.ts`, what: 'One step that is right.', knows: compared },
  { file: 'packages/agent-spec/fixtures/v1', what: 'The step with every field of it in `everything`, or a new folder. `smallest`, `refund`, `complaints` and `credit` stay as they are: a test holds their digests.', knows: compared },
  {
    file: `${SPEC}/places/index.ts`,
    what: 'What a step gives to those after it, and every place in it where a value or an expression can stand.',
    knows: compared,
  },
  // --- The check, the hints and the forms ---
  {
    file: `${SPEC}/check/names.ts`,
    what: 'The entry of the package that the step names, so that a wrong name is found; and whether a person can answer in it.',
    knows: compared,
    nothing: { for: ['choose', 'parallel', 'each', 'repeat', 'data', 'remember', 'protect'], because: 'they name no entry and ask nobody' },
  },
  {
    file: `${SPEC}/check/writes.ts`,
    what: 'What the step can change outside, and whether it holds back what comes after it: what is final needs a question first.',
    knows: compared,
    nothing: { for: ['wait', 'data', 'script', 'write-file', 'code', 'remember', 'keep-in-knowledge', 'protect', 'classify', 'rank', 'improve'], because: 'they change nothing that has a limit, and hold nothing back: an agent that may act is refused in a step that lets it try several times' },
  },
  {
    file: `${SPEC}/check/order.ts`,
    what: 'Whether the run can end in the step, so that nothing after it is ever done.',
    knows: compared,
    nothing: { for: ['agent', 'read', 'rule', 'action', 'ask', 'each', 'wait', 'script', 'write-file', 'code', 'remember', 'keep-in-knowledge', 'protect', 'classify', 'rank', 'improve', 'plan', 'computer', 'workbench'], because: 'the run can always go on behind them' },
  },
  {
    file: `${SPEC}/check/times.ts`,
    what: 'How long the step takes at least, when the package says so: a case that is over before its end is found by it.',
    knows: compared,
    nothing: { for: ['read', 'rule', 'each', 'data', 'script', 'write-file', 'code', 'remember', 'protect', 'workflow', 'classify', 'rank', 'improve', 'end'], because: 'the package does not say how long they take at least' },
  },
  {
    file: `${SPEC}/check/titles.ts`,
    what: 'Texts of the step that people read, beside its title.',
    knows: compared,
    nothing: { for: ['agent', 'read', 'rule', 'action', 'each', 'repeat', 'wait', 'data', 'script', 'write-file', 'code', 'remember', 'keep-in-knowledge', 'protect', 'workflow', 'rank', 'improve', 'plan', 'computer', 'workbench', 'end'], because: 'people read only their title, and the texts for a model need not differ' },
  },
  {
    file: `${SPEC}/check/expressions.ts`,
    what: 'Names that only the steps inside of it know, such as `item`.',
    knows: compared,
    nothing: { for: ['agent', 'read', 'rule', 'action', 'ask', 'choose', 'parallel', 'wait', 'script', 'write-file', 'code', 'protect', 'classify', 'improve', 'plan', 'computer', 'workbench', 'end'], because: 'the steps inside of them know what those outside know' },
  },
  {
    file: `${SPEC}/hints/half-written.ts`,
    what: 'A step of which only half is written yet, so that hints and the canvas do not fall over it.',
    knows: compared,
    nothing: { for: ['agent', 'read', 'rule', 'action', 'end'], because: 'they have only texts and an input, which are made whole for every kind' },
  },
  {
    file: `${SPEC}/hints/names.ts`,
    what: 'Names that a hint offers for its fields, and whether a test can give an answer for the step.',
    knows: or(compared, inside('const PART_OF'), has((name) => `\\[(?:'[\\w-]+', )*${quoted(name)}(?:, '[\\w-]+')*\\]\\.includes\\(String\\(kind\\)\\)`)),
    nothing: { for: ['choose', 'parallel', 'each', 'repeat', 'data', 'script', 'code', 'protect', 'classify', 'rank'], because: 'they name no entry, or name it in a field that has its hint for every kind' },
  },
  {
    file: `${SPEC}/forms/names.ts`,
    what: 'Which field of the step names an entry, so that its form offers the entries that are there.',
    knows: has((name) => `steps\\\\\\.\\\\\\*\\\\\\.${{ 'write-file': 'template', improve: 'agent', plan: 'agent', computer: 'agent', workbench: 'agent' }[name] ?? name}\\$`),
    by: { 'write-file': 'template', improve: 'agent', plan: 'agent', computer: 'agent', workbench: 'agent' },
    nothing: { for: ['ask', 'choose', 'parallel', 'each', 'repeat', 'wait', 'data', 'code', 'remember', 'keep-in-knowledge', 'protect', 'classify', 'rank', 'end'], because: 'they name no entry, or a connection or a model, whose field is known for every kind' },
  },
  {
    file: `${SPEC}/edit/steps.ts`,
    what: 'The lists of steps that it holds, so that the canvas can put steps in and move them.',
    knows: or(inside('const INSIDE'), compared),
    nothing: { for: ['agent', 'read', 'rule', 'action', 'ask', 'wait', 'data', 'script', 'write-file', 'code', 'remember', 'keep-in-knowledge', 'protect', 'workflow', 'classify', 'rank', 'improve', 'plan', 'computer', 'workbench'], because: 'they hold no steps but those after a failure, as every kind does' },
  },
  // --- What works with whole workflows ---
  {
    file: `${SPEC}/changes/steps.ts`,
    what: 'For the comparison of two versions: whether the step does something or guards it, and which entries it names.',
    knows: compared,
    nothing: { for: ['parallel', 'wait', 'data', 'script', 'write-file', 'code', 'remember', 'classify', 'rank'], because: 'they do nothing by themselves that a person has to look at first' },
  },
  { file: `${SPEC}/changes/table.ts`, what: 'Its fields among the forms of a step, with what a change of each one means for the risk. Without it the comparison of two versions breaks off.', knows: has((name) => `^      ${asKey(name)}: step\\(`) },
  {
    file: `${SPEC}/changes/reach.ts`,
    what: 'Whether the step keeps later ones from being done, so that a change of it reaches them.',
    knows: compared,
    nothing: { for: ['agent', 'read', 'rule', 'action', 'ask', 'choose', 'parallel', 'data', 'script', 'write-file', 'code', 'remember', 'keep-in-knowledge', 'protect', 'workflow', 'classify', 'rank', 'improve', 'plan', 'computer', 'workbench'], because: 'a change of them reaches those that take a value from them, as for every kind' },
  },
  {
    file: `${SPEC}/make-tests/coverage.ts`,
    what: 'Whether a test has come to the step, and which tests can be proposed for it.',
    knows: compared,
    nothing: { for: ['read', 'ask', 'wait', 'data', 'script', 'write-file', 'code', 'remember', 'keep-in-knowledge', 'protect', 'classify', 'rank'], because: 'whether a test comes to them follows from the steps around them' },
  },
  {
    file: `${SPEC}/one-agent/alone-in-case.ts`,
    what: 'What one agent alone would do in place of the step, or why it cannot: the comparison with one agent.',
    knows: compared,
  },
  {
    file: `${SPEC}/one-agent/at-work.ts`,
    what: 'Whether agents work in the step: a case shows who is at work.',
    knows: compared,
    nothing: { for: ['read', 'rule', 'action', 'ask', 'choose', 'parallel', 'repeat', 'wait', 'data', 'script', 'write-file', 'code', 'remember', 'keep-in-knowledge', 'protect', 'workflow', 'classify', 'rank', 'end'], because: `no agent works in them, and ${LOOKED_THROUGH}` },
  },
  { file: `${SPEC}/step-shapes/index.ts`, what: 'The form of its `with`, and the shape of what it gives: for a run or a try that begins again at the step, and for the names of its values in Studio. The compiler asks for both.', knows: compared },
  { file: `${SPEC}/studio-link/pins.ts`, what: 'Whether a try can keep what it gives and go on without doing it: not when it changes something. The compiler asks for it.', knows: inside('const GIVES') },
  {
    file: `${SPEC}/changes/references.ts`,
    what: 'The entries that it names, each with its place: who uses an entry, what a new name of it changes, and what a change of it reaches.',
    knows: compared,
    nothing: { for: ['ask', 'choose', 'parallel', 'each', 'repeat', 'wait', 'data', 'remember', 'protect', 'end'], because: 'they name no entry' },
  },
  {
    file: `${SPEC}/scores/roles.ts`,
    what: 'The models that it asks by itself, by their names in `models.yaml`: an area that has none for them does not take the release.',
    knows: compared,
    nothing: { for: ['read', 'rule', 'action', 'ask', 'choose', 'parallel', 'each', 'repeat', 'wait', 'data', 'script', 'write-file', 'code', 'remember', 'keep-in-knowledge', 'protect', 'workflow', 'computer', 'workbench', 'end'], because: 'they ask no model, or only that of their agent' },
  },
  // --- The Runtime ---
  { file: `${RUNTIME}/interpreter/kinds.ts`, what: 'What the Runtime does for the step. What it does outside goes through the gateway.', knows: inside('const KINDS') },
  {
    file: `${RUNTIME}/interpreter/checked.ts`,
    what: 'What is looked at before a run begins: entries that are not there, whether it can change something, and whether the run can stop in it.',
    knows: compared,
    nothing: { for: ['ask', 'parallel', 'each', 'code', 'protect'], because: 'they name no entry, change nothing by themselves and cannot stop a run' },
  },
  {
    file: `${RUNTIME}/interpreter/work.ts`,
    what: 'Whether the step does its steps more than once, and whether the run ends in it.',
    knows: compared,
    nothing: { for: ['agent', 'read', 'rule', 'action', 'ask', 'choose', 'parallel', 'wait', 'data', 'script', 'write-file', 'code', 'remember', 'keep-in-knowledge', 'protect', 'workflow', 'classify', 'rank', 'improve', 'plan', 'computer', 'workbench'], because: 'they are done once, and the run goes on behind them' },
  },
  {
    file: `${RUNTIME}/interpreter/repeat.ts`,
    what: 'What the step says by itself, without the steps inside of it: whether a run can go on from an earlier one behind it.',
    knows: compared,
    nothing: { for: ['agent', 'read', 'rule', 'action', 'ask', 'wait', 'data', 'script', 'write-file', 'code', 'remember', 'keep-in-knowledge', 'protect', 'classify', 'rank', 'improve', 'plan', 'computer', 'workbench'], because: 'they hold no steps but those after a failure, as every kind does' },
  },
  { file: `${RUNTIME}/budgets/most.ts`, what: 'The most that it can cost, which is set aside when a run begins: its own budget, that of its agent, or that of the steps inside of it. The compiler asks for it.', knows: compared },
  {
    file: `${RUNTIME}/releases/check.ts`,
    what: 'In `NEEDS_FEATURE`, for a kind behind a switch: which part of the Runtime an area must have on before the release can work there.',
    knows: compared,
    nothing: { for: ['read', 'rule', 'action', 'choose', 'parallel', 'each', 'repeat', 'wait', 'data', 'script', 'code', 'remember', 'workflow', 'classify', 'rank', 'improve', 'end'], because: 'they have no switch of their own, or what they name has it, such as the script of a step' },
  },
  {
    file: `${RUNTIME}/interpreter/workflow-run.ts`,
    what: 'In `tookOf`, for a run that goes on from an earlier one: whether the step is done once more in any case.',
    knows: has((name) => `\\[(?:'[\\w-]+', )*${quoted(name)}(?:, '[\\w-]+')*\\]\\.includes\\(step\\.kind\\)`),
    nothing: { for: ['agent', 'rule', 'action', 'ask', 'each', 'repeat', 'wait', 'script', 'write-file', 'code', 'remember', 'keep-in-knowledge', 'protect', 'workflow', 'classify', 'rank', 'improve', 'plan', 'computer', 'workbench', 'end'], because: 'a loop is known by `isLoop`, a look at what is kept is done once more, and the others are taken over when their values are the same' },
  },
  {
    file: `${RUNTIME}/store/events.ts`,
    what: 'Whether something that nobody can do twice has happened when the step is over, so that a run that goes on begins behind it.',
    knows: has((name) => `details->>'kind' in \\((?:'[\\w-]+', )*'${name}'`),
    nothing: { for: ['agent', 'read', 'rule', 'choose', 'parallel', 'each', 'repeat', 'data', 'protect', 'script', 'write-file', 'classify', 'rank', 'improve', 'plan', 'computer', 'workbench', 'end'], because: 'what they rest on or do has an event of its own' },
  },
  {
    file: `${RUNTIME}/telemetry/decision-page.ts`,
    what: 'Where a value came from, in a few words in English and in German: the page that explains a decision.',
    knows: (text, name) => (text.match(new RegExp(`^ +(?:sources: \\{ )?start: .*[ {]${asKey(name)}: ['"]`, 'gm')) ?? []).length === 2,
  },
  {
    file: `${RUNTIME}/telemetry/decision.ts`,
    what: 'What the step adds to the reasons of a decision.',
    knows: compared,
    nothing: { for: ['read', 'ask', 'parallel', 'wait', 'code', 'workflow'], because: 'their events tell it, or they decide nothing' },
  },
  {
    file: `${RUNTIME}/tries/steps.ts`,
    what: 'What a person who tries a draft can do while the step waits.',
    knows: has((name) => `step\\?\\.kind [!=]== ${quoted(name)}`),
    nothing: { for: ['agent', 'read', 'rule', 'action', 'ask', 'choose', 'parallel', 'each', 'repeat', 'data', 'script', 'write-file', 'code', 'remember', 'keep-in-knowledge', 'protect', 'classify', 'rank', 'improve', 'plan', 'computer', 'workbench', 'end'], because: 'they wait for nobody, or for a question or an approval, which is shown for every kind' },
  },
  {
    file: `${RUNTIME}/case-tests/build.ts`,
    what: 'What a test that is made of a real case has to say in place of the step, because a test cannot do it again.',
    knows: compared,
    nothing: { for: ['rule', 'ask', 'choose', 'parallel', 'each', 'repeat', 'data', 'script', 'write-file', 'classify', 'rank'], because: 'a test does them itself, or takes the answers of models and people, which are written down for every kind' },
  },
  { file: `${RUNTIME}/interpreter/__tests__/kinds.test.ts`, what: 'The step on its own: it is done, fails, is left out, is stopped at each moment and is canceled.', knows: has((name) => `^  ${asKey(name)}: \\{`) },
  { file: `${RUNTIME}/interpreter/__tests__/random-workflows.ts`, what: 'The step in workflows that are made at random: they are killed at every moment, and have to come to the same end.', knows: compared, nothing: { for: ['agent'], because: 'no model is asked there: what an agent does is killed in tests of its own' } },
  // --- What people see of a run ---
  { file: 'apps/agent-runtime/src/__tests__/made-up-values.ts', what: 'The step in workflows made at random that hand texts from step to step: nobody reads through it what only somebody else may read.', knows: has((name) => `kind: ${quoted(name)}`) },
  {
    file: 'apps/agent-runtime/src/runs/package-names.ts',
    what: 'The names of the steps that it holds, and of the classes between which it decides.',
    knows: compared,
    nothing: { for: ['agent', 'read', 'rule', 'action', 'ask', 'wait', 'data', 'script', 'write-file', 'code', 'remember', 'keep-in-knowledge', 'protect', 'workflow', 'rank', 'improve', 'computer', 'workbench', 'end'], because: 'they hold no steps but those after a failure, as every kind does' },
  },
  {
    file: 'apps/agent-runtime/src/agents/personal-data.ts',
    what: 'What goes through it to an agent: which fields of a read come out of it again. Without it, the page of the agent keeps silent about personal data that the agent reads.',
    knows: compared,
    nothing: { for: ['rule', 'ask', 'choose', 'parallel', 'wait', 'classify', 'end'], because: 'what they give is new: an answer of a model, a rule or a person, or what an event brings' },
  },
  { file: 'apps/agent-runtime/src/runs/picture.ts', what: 'The field in which it names what it uses. The compiler asks for it.', knows: inside('const USED') },
  {
    file: 'apps/agent-console/src/runs/story.ts',
    what: 'How the story of a case tells the step: in a line of its own, by another event, or as a group.',
    knows: or(compared, inside('const TOLD_BY_OTHERS')),
    nothing: { for: ['agent', 'wait', 'data', 'script', 'code', 'remember', 'keep-in-knowledge', 'workflow', 'classify', 'rank', 'improve', 'plan', 'computer', 'workbench', 'end'], because: 'they have a line of their own, with their title' },
  },
  {
    file: 'apps/agent-console/src/runs/run-index.ts',
    what: 'Whether the step is done more than once: its rounds are counted.',
    knows: or(compared, inside('const LOOPS')),
    nothing: { for: ['agent', 'read', 'rule', 'action', 'ask', 'choose', 'parallel', 'wait', 'data', 'script', 'write-file', 'code', 'remember', 'keep-in-knowledge', 'protect', 'workflow', 'classify', 'rank', 'improve', 'plan', 'computer', 'workbench', 'end'], because: 'they are done once' },
  },
  {
    file: 'apps/agent-console/src/runs/picture/run-times.ts',
    what: 'Whether its time is time of waiting: the picture of the times shows where the work is slow, and not where a person thinks.',
    knows: or(compared, inside('const WAITS')),
    nothing: { for: ['agent', 'read', 'rule', 'action', 'choose', 'parallel', 'each', 'repeat', 'data', 'script', 'write-file', 'code', 'remember', 'protect', 'workflow', 'classify', 'rank', 'improve', 'plan', 'computer', 'workbench', 'end'], because: 'their time is time at work, but for an approval, which is known for every kind' },
  },
  // --- Both kits ---
  { file: 'packages/adk/src/kit/workflow.ts', what: 'A method that writes the step, with types for what it gives, a sentence and an example.', knows: has((name) => `^  ${asMethod(name)}[<(]`) },
  { file: 'packages/adk/src/kit/__tests__/doc-examples.ts', what: 'The example of the method once more, as code that compiles.', knows: has((name) => `\\b\\w\\.${asMethod(name)}\\(`) },
  { file: 'packages/adk/src/kit/__tests__/packages', what: 'The step with every field of it in the package that has it in the fixtures: `everything`, or one of its own.', knows: has((name) => `\\bw\\.${asMethod(name)}\\(`) },
  { file: 'packages/adk/src/kit/__tests__/packages/each-kind.ts', what: 'The step in the package that has every kind. `packages/adk/src/kit/__tests__/editor.test.ts` counts them.', knows: has((name) => `\\bw\\.${asMethod(name)}\\(`) },
  { file: 'sdks/python/src/nexgile_adk/workflows.py', what: 'The same method for Python, with the same words.', knows: has((name) => `^    def ${inPython(name)}_?\\(`) },
  { file: 'sdks/python/tests/packages', what: 'The step in the same package: both kits write it alike.', knows: has((name) => `\\bw\\.${inPython(name)}_?\\(`) },
  // --- Studio ---
  { file: 'packages/agent-picture/src/page/shapes.ts', what: 'Its icon and its shape on the canvas.', knows: and(inside('export const KIND_ICONS'), has((name) => `case ${quoted(name)}: return \\{ outline`)) },
  { file: 'apps/web/src/studio/canvas/facts.ts', what: 'Its name, what it is and what this one does, in words.', knows: and(inside('export const KIND_WORDS'), inside('export const KIND_ABOUT'), compared) },
  {
    file: 'apps/web/src/studio/edit/new-things.ts',
    what: 'What a new one begins with.',
    knows: or(inside('const INSIDE'), has((name) => `newStep\\(${quoted(name)}`)),
    nothing: { for: ['agent', 'read', 'rule', 'action', 'ask', 'wait', 'data', 'write-file', 'code', 'remember', 'keep-in-knowledge', 'protect', 'workflow', 'classify', 'rank', 'improve', 'plan', 'computer', 'workbench', 'end'], because: 'a new one begins with its title, and the form asks for the rest' },
  },
  {
    file: 'apps/web/src/studio/try/standing.ts',
    what: 'Where a try stands on the canvas while it is in this step.',
    knows: compared,
    nothing: { for: ['agent', 'read', 'rule', 'action', 'ask', 'choose', 'parallel', 'wait', 'data', 'script', 'write-file', 'code', 'remember', 'keep-in-knowledge', 'protect', 'classify', 'rank', 'improve', 'plan', 'computer', 'workbench', 'end'], because: 'a try stands at the step itself' },
  },
  { file: 'packages/shared/src/i18n/locales/en.json', what: 'The words: `studio.canvas.kind`, `studio.canvas.about` and `studio.changes.word.step`, each with the kind behind it.', knows: words('studio.canvas.kind', 'studio.canvas.about', 'studio.changes.word.step') },
  { file: 'apps/web/e2e/studio/code.e2e.ts', what: 'A line in `EACH_KIND`: the step is changed on the canvas and in the code, and both show the same.', knows: has((name) => `^  \\[${quoted(name)}, `) },
  // --- The pages, and what is written by a command ---
  { file: 'docs/agents/interpreter.md', what: 'What the Runtime does for it, and what happens when it fails.', knows: inCode },
  { file: 'docs/agents/package-format.md', what: 'Written by `cd packages/agent-spec && bun run docs`. An example of the step goes into `packages/agent-spec/scripts/format-page.ts`.', knows: compared },
  { file: 'packages/agent-spec/json-schema/workflows.schema.json', what: 'Written by the same command.', knows: has((name) => `"const": "${name}"`) },
]

export const CONNECTION_PLACES: readonly Place[] = [
  // --- The format ---
  { file: `${SPEC}/schema/files.ts`, what: 'The name in `CONNECTION_KINDS`.', knows: inside('export const CONNECTION_KINDS') },
  { file: `${SPEC}/schema/calls.ts`, what: 'What a read and an action write to call it: a line in the table, and a form of its own when none of those that are there fits.', knows: has((name) => `^ \\* \\| \`${name}\` \\|`) },
  { file: `${SPEC}/check/names.ts`, what: 'Which forms of a call belong to it: `kindsFor` and `CALL_OF`.', knows: and(inside('const CALL_OF'), has((name) => `return \\[[^\\]]*${quoted(name)}`)), nothing: { for: ['sftp'], because: 'it takes only the calls about files, and `WAYS_OF_KIND` of the format says which kinds take them' } },
  {
    file: `${SPEC}/schema/test-documents.ts`,
    what: 'What a test may put in its place under `start`, when the format knows the form of it.',
    knows: compared,
    nothing: { for: ['http', 'mcp', 'a2a', 'servicenow', 'worker', 'documents', 'app'], because: 'a test writes the state of the made-up system in the form of that system, or nothing' },
  },
  { file: 'packages/agent-spec/fixtures/v1', what: 'A package with a connection of it, a read and, when it can, an action. In `everything`, or in a new folder: the others stay as they are.', knows: compared },
  // --- Both kits ---
  { file: 'packages/adk/src/kit/agent.ts', what: 'The kind in the type of a connection.', knows: has((name) => `^  kind: (?:'\\w+' \\| )*'${name}'`) },
  { file: 'packages/adk/src/kit/__tests__/packages', what: 'A connection of it in `everything.ts`, or in the same new package as in the fixtures: both kits write it alike.', knows: compared },
  { file: 'sdks/python/src/nexgile_adk/resources.py', what: 'The kind in the type of a connection.', knows: has((name) => `kind: Literal\\[[^\\]]*"${name}"`) },
  { file: 'sdks/python/src/nexgile_adk/call.py', what: 'A line in the table, and a function when the call has a form of its own.', knows: has((name) => `^\`\`${name}\`\` `) },
  { file: 'sdks/python/tests/packages', what: 'The same connection as in the other kit.', knows: has((name) => `['"]${name}['"]`) },
  {
    file: 'packages/adk/src/cli/dev/replay.ts',
    what: 'What stands in its place when a recording is played again.',
    knows: inside('const PLACEHOLDERS'),
    nothing: { for: ['sharepoint', 'documents', 'tables', 'knowledge'], because: 'a replay has nothing to put in their place: `documents`, `tables` and `knowledge` need no settings, and for `sharepoint` each person agrees with an account of their own' },
  },
  {
    file: 'packages/adk/src/cli/dev/test-runs.ts',
    what: 'Whether a test at a terminal brings all that stands behind it, so that nothing has to be set up.',
    knows: has((name) => `\\[(?:'[\\w-]+', )*'${name}'(?:, '[\\w-]+')*\\]\\.includes\\(`),
    nothing: { for: ['http', 'mcp', 'a2a', 'sql', 'servicenow', 'worker', 'app'], because: 'a system has to be there for a test' },
  },
  // --- The Runtime ---
  {
    file: `${RUNTIME}/connectors/index.ts`,
    what: 'Its connector, in a folder of its own beside this file: settings, reads, actions, what counts as "nothing has happened", limits, a proof of the connection. Only the gateway calls it.',
    knows: or(has((name) => `\\['${name}', \\w+\\]`), compared),
    nothing: { for: ['worker', 'documents', 'tables', 'knowledge'], because: 'the program hands in those for workers and for the knowledge bases of the area, and documents and tables of the package need no system' },
  },
  {
    file: 'apps/agent-runtime/src/connectors-part.ts',
    what: 'Its settings in the file of the Runtime, with the secret.',
    knows: and(has((name) => `z\\.literal\\('${name}'\\)`), has((name) => `^  kind: (?:'\\w+' \\| )*'${name}'`)),
    nothing: { for: ['documents', 'tables', 'knowledge'], because: 'they stand in the package or in the Runtime itself, and need no settings' },
  },
  {
    file: 'apps/agent-runtime/src/connection-file.ts',
    what: 'The same settings in a file for the commands `try-read` and `check-map`.',
    knows: compared,
    nothing: { for: ['worker', 'documents', 'tables', 'knowledge'], because: 'there is no system to try' },
  },
  {
    file: 'apps/agent-runtime/src/try-read.ts',
    what: 'What `try-read` says and tries, so that an administrator sees whether the connection works.',
    knows: inside('const NAMES'),
    nothing: { for: ['worker', 'documents', 'tables', 'knowledge'], because: 'there is no system to try' },
  },
  {
    file: 'apps/agent-runtime/src/package-tests/systems.ts',
    what: 'Which request a test means when it orders a fault for one read or action.',
    knows: has((name) => `kind === ${quoted(name)} && typeof call\\.`),
    nothing: { for: ['git', 'mcp', 'a2a', 'sql', 'sharepoint', 'web', 'sftp', 'worker', 'documents', 'tables', 'knowledge'], because: 'a fault can be ordered for all of it, and not for one call, or for none of it' },
  },
  {
    file: 'apps/agent-runtime/src/package-tests/bench.ts',
    what: 'What stands behind it in a test when that is not a made-up system with a world for each test.',
    knows: compared,
    nothing: { for: ['http', 'mcp', 'a2a', 'sql', 'servicenow', 'app', 'sharepoint'], because: 'the settings of the test name a made-up system, or its content stands in the test' },
  },
  {
    file: 'apps/agent-runtime/src/package-tests/in-test.ts',
    what: 'Whether its content stands in the test itself, so that nothing outside is asked.',
    knows: inside('const IN_TEST'),
    nothing: { for: ['http', 'mcp', 'a2a', 'sql', 'servicenow', 'app', 'worker', 'documents', 'tables', 'knowledge'], because: 'the settings of the test name a made-up system, or something else stands behind it' },
  },
  { file: 'infra/dev', what: 'A made-up service that refuses what the real one refuses, with the address of the page that says so. `agents:dev` starts it.', knows: has((name) => `\\b${name}\\b`) },
  // --- Studio, and the pages ---
  { file: 'apps/web/src/studio/store/Needs.tsx', what: 'The kind in the list of what a ready project needs.', knows: inside('const KINDS'), nothing: { for: ['documents', 'tables'], because: 'they come with the project' } },
  {
    file: 'packages/shared/src/i18n/locales/en.json',
    what: 'The words: `studio.changes.word.connection` and `studio.store.connection`, each with the kind behind it.',
    knows: (text, name) => words('studio.changes.word.connection')(text, name) && (['documents', 'tables'].includes(name) || words('studio.store.connection')(text, name)),
  },
  { file: 'docs/agents/runtime.md', what: 'What an administrator writes into the settings, with a link to a page of its own for the system.', knows: has((name) => `\`${name}\`|kind: ${name}\\b`), nothing: { for: ['documents'], because: 'they need no settings' } },
  { file: 'packages/agent-spec/json-schema/connections.schema.json', what: 'Written by `cd packages/agent-spec && bun run docs`, with the page of the format.', knows: has((name) => `"${name}"`) },
]

/** For a field of the format. `name` is as it stands in a file: `max_model_calls`. */
const camel = (name: string) => name.replace(/_(\w)/g, (_, letter: string) => letter.toUpperCase())
const label = has((name) => `"studio\\.form\\.label\\.(?:[A-Za-z-]+_)*${name}":`)

export const FIELD_PLACES: readonly Place[] = [
  {
    file: `${SPEC}/schema`,
    what: 'The field: always `.optional()`, always with `.describe()`. A list, a text and a number have a limit in `limits.ts`.',
    knows: has((name) => `\\b${name}\\b`),
  },
  { file: 'packages/agent-spec/fixtures/v1', what: 'A package that uses it: `everything`, or a new folder. The others stay as they are.', knows: has((name) => `(?:^|[\\s{,-])["']?${name}["']?:`) },
  { file: `${SPEC}/changes/table.ts`, what: 'What a change of it means for the risk of a new version.', knows: has((name) => `\\b${name}\\b`) },
  { file: 'packages/agent-spec/json-schema', what: 'Written by `cd packages/agent-spec && bun run docs`, with the page of the format.', knows: has((name) => `"${name}": \\{`) },
  { file: 'packages/adk/src/kit', what: 'The same field in TypeScript, `maxModelCalls` for `max_model_calls`.', knows: has((name) => `\\b(?:${name}|${camel(name)})\\b`) },
  { file: 'sdks/python/src/nexgile_adk', what: 'The same field in Python.', knows: has((name) => `\\b${name}_?\\b`) },
  { file: 'packages/shared/src/i18n/locales/en.json', what: 'Its name in a form, `studio.form.label.<field>`, and the sentences for a change of it, `studio.changes.*`. The tests of Studio say which are missing.', knows: label },
]

/** What nobody can see in a text: it stands in the recipe, and whoever builds the field ticks it. */
export const FIELD_BY_HAND: readonly string[] = [
  '`packages/agent-spec/src/check`: what can be wrong with it that the form does not say, with a rule in [checks.md](checks.md). A name of another entry has to be there.',
  '`packages/agent-spec/src/places`, when a value `${…}` or an expression can stand in it.',
  '`packages/agent-spec/src/hints/names.ts` and `src/forms/names.ts`, when it names another entry.',
  '`packages/agent-spec/src/hints/half-written.ts`, when it is a list or an object that is looked into: half of it can be written.',
  '`packages/agent-runtime` or `apps/agent-runtime`: what the Runtime does with it, and what it does without it: exactly what it did before.',
  '`packages/adk/src/kit/__tests__/packages/each-value.ts` and `sdks/python/tests/packages/`: both kits write it, and `map-to-code` reads it back.',
  '`agents.change.<part>.<field>` in the words of the Console, `apps/agent-console/src/i18n/locales`, in English and in German, when the comparison of two versions names the field itself. Its test `changes.test.ts` says which name is missing.',
  '`apps/web/src/studio/changes/sentences.ts`: how Studio shows the two sides of a change of it, in the sentence or, for a long text and for data, below it.',
  'Write it only when somebody has chosen something. A default that is written down changes the digest of old packages.',
  'A Runtime from before refuses a package with the field and names it. Say so where the field is explained.',
]

/** Names in the JSON Schema files that are no fields: JSON Schema's own words, where a package holds such a schema itself. */
const OF_JSON_SCHEMA = new Set(['$ref', 'propertyNames', 'additionalProperties'])
/** Every name of a field of the format, wherever it stands. */
export function fieldNames(root = ROOT): string[] {
  const names = new Set<string>()
  const walk = (value: unknown): void => {
    if (value === null || typeof value !== 'object') return
    const { properties } = value as { properties?: unknown }
    if (properties !== null && typeof properties === 'object') for (const name of Object.keys(properties)) if (!OF_JSON_SCHEMA.has(name)) names.add(name)
    for (const inner of Object.values(value)) walk(inner)
  }
  const folder = join(root, 'packages/agent-spec/json-schema')
  // a note is what people write on the picture: it is in no form, in no kit and in no sentence of a comparison (docs/agents/notes.md)
  for (const file of readdirSync(folder)) if (file !== 'notes.schema.json') walk(JSON.parse(readFileSync(join(folder, file), 'utf8')))
  return [...names]
}

/** The places that say nothing about this name: neither that they know it, nor that there is nothing to know. */
export const forgotten = (places: readonly Place[], name: string, read: (file: string) => string = textOf): Place[] =>
  places.filter(({ file, knows, nothing }) => !nothing?.for.includes(name) && !knows(read(file), name))

export const RECIPES = { step: STEP_PLACES, connection: CONNECTION_PLACES, field: FIELD_PLACES } as const
export type RecipeName = keyof typeof RECIPES

const isRecipe = (name: string | undefined): name is RecipeName => name !== undefined && Object.hasOwn(RECIPES, name)
const lineOf = ({ file, what }: Place, tick: ' ' | 'x', link: boolean) => `- [${tick}] ${link ? `[\`${file}\`](../../${file})` : file}: ${what}`

/** The recipes as they stand in the page, each between two marks. */
export const recipeText = (name: RecipeName): string => [...RECIPES[name].map((place) => lineOf(place, ' ', true)), ...(name === 'field' ? FIELD_BY_HAND.map((line) => `- [ ] ${line}`) : [])].join('\n')
const between = (name: RecipeName) => new RegExp(`(<!-- recipe: ${name} -->\\n)[\\s\\S]*?(<!-- end -->)`)
export function withRecipes(page: string): string {
  return (Object.keys(RECIPES) as RecipeName[]).reduce((text, name) => {
    if (!between(name).test(text)) throw new Error(`${NEW_PARTS_PAGE} has no place for the recipe "${name}"`)
    return text.replace(between(name), (_, begin: string, end: string) => `${begin}\n${recipeText(name)}\n\n${end}`)
  }, page)
}

const USAGE = `Usage:
  bun scripts/agent-new-parts.ts step <kind>         what is still to do for a new kind of step
  bun scripts/agent-new-parts.ts connection <kind>   the same for a new kind of connection
  bun scripts/agent-new-parts.ts field <name>        the same for a new field of the format, as it stands in a file
  bun scripts/agent-new-parts.ts --write             writes the recipes into ${NEW_PARTS_PAGE}`

if (import.meta.main) {
  const [about, name] = process.argv.slice(2)
  if (about === '--write') {
    const page = join(ROOT, NEW_PARTS_PAGE)
    writeFileSync(page, withRecipes(readFileSync(page, 'utf8')))
    console.log(`wrote ${NEW_PARTS_PAGE}`)
  } else if (isRecipe(about) && name) {
    const left = new Set(forgotten(RECIPES[about], name))
    for (const place of RECIPES[about]) console.log(`${lineOf(place, left.has(place) ? ' ' : 'x', false)}${place.nothing?.for.includes(name) ? ` (nothing here: ${place.nothing.because})` : ''}`)
    if (about === 'field') for (const line of FIELD_BY_HAND) console.log(`- [ ] by hand: ${line}`)
    console.log(left.size === 0 ? `\nEvery place knows "${name}".` : `\n${left.size} of ${RECIPES[about].length} places say nothing about "${name}". Write it there. Where there is nothing to say, add it to "nothing" of that place in scripts/agent-new-parts.ts, when the reason there holds for it too.`)
    process.exitCode = left.size === 0 ? 0 : 1
  } else {
    console.error(USAGE)
    process.exitCode = 2
  }
}
