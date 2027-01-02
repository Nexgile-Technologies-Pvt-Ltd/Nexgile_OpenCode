/**
 * Every place of a package that holds an expression, or a text or value with `${…}`: what is known there, and what the place needs. The
 * check of a package (PKG-4), the interpreter (RTM-3) and the editor of Studio (STU-6) go through this one list, so that they never
 * disagree about which step is finished where.
 *
 * What is known in a step: the input of the workflow, and the steps that are always finished before. A step may be missing when it has a
 * `when`, when the run goes on after it failed, or when it stands in a branch that is not always taken. Who asks `is_missing` answers this for
 * the steps inside, and for the steps behind when the run ends where the value is missing.
 */
import { appOf, startOf, type AppCatalogue } from '../apps/index.ts'
import { behindResult, MOST_FILE_ROWS, MOST_RESULT_ITEMS, orderOfResults } from '../data-step/index.ts'
import { checkExpression, checkTemplate, checkValue, dataOfType, fieldOfData, hiddenType, hidesSomething, INSIDE_CALL, madeOfHidden, parseExpression, sayType, typeOfData, whyNotInto, whyNotOpened, whyTooLong, writeReference } from '../expr/index.ts'
import type { CheckedExpression, Expr, CheckedTemplate, CheckedValue, ExprField, ExprProblem, ExprReference, ExprType, ExprTypes, Json, RunPersonField } from '../expr/index.ts'
import type { Action } from '../schema/actions.ts'
import { addedUpIn, knownPlaceIn, limitsOf, needsApproval } from '../schema/actions.ts'
import { PACKAGE_LIMITS } from '../schema/limits.ts'
import type { Agent } from '../schema/agents.ts'
import type { AskMail, Outside } from '../schema/asks.ts'
import type { AppCall } from '../schema/calls.ts'
import { looseData, withoutLimits } from '../schema/data.ts'
import type { DataSchema, ObjectData } from '../schema/data.ts'
import { isFileCall } from '../schema/file-calls.ts'
import type { Workbench } from '../schema/workbench.ts'
import { askShape } from '../schema/asks.ts'
import { formShape } from '../schema/forms.ts'
import { filePath } from '../schema/package.ts'
import { personFieldsOf, withoutPerson } from '../schema/person-fields.ts'
import type { AgentPackage, PartName } from '../schema/package.ts'
import { mayFindNothing } from '../schema/reads.ts'
import type { Read } from '../schema/reads.ts'
import type { Rule } from '../schema/rules.ts'
import { withFilesAs } from '../schema/test-files.ts'
import { comesTooLate, saidInTest, testedBy } from '../schema/tests.ts'
import type { PackageTest } from '../schema/tests.ts'
import type { PackageJudge } from '../schema/judges.ts'
import { changesBase, finishedBefore, itemsOfKept, kindToWrite, listsInside, stepsBefore, waitsForBase, walkSteps, workflowsOf } from '../schema/workflows.ts'
import type { AppTrigger, ColumnType, DataStep, KeepStep, KeptValue, ProtectStep, RememberStep, Step, StepPath, TableColumn, Workflow, WriteFileStep } from '../schema/workflows.ts'
import { outputOfComputer } from '../computers/output.ts'
import { outputOfWorkbench } from '../workbenches/output.ts'
import { PLAN_FORM } from '../plans/look.ts'
import { outputOfPlan } from '../plans/output.ts'
import { howColumn, outputOfProtect } from '../protect/output.ts'
import { outputOfClassify, outputOfImprove, outputOfRank } from '../scores/output.ts'
import { checkRule } from '../tables/index.ts'
import { checkAddress } from './address.ts'
import { checkFileCall, placesOfFileCall } from './file-calls.ts'
import { checkGitCall } from './git-calls.ts'
import { checkHttpCall } from './http.ts'
import { checkMeanings } from './meanings.ts'
import { checkDatabaseRead } from './reads.ts'
import { checkXml } from './xml.ts'

export { checkFileCall, folderProblem } from './file-calls.ts'
export { howColumn, howHidden, isFileType } from '../protect/output.ts'
export { checkGitCall } from './git-calls.ts'
export { checkHttpCall, sentAs } from './http.ts'
export { checkRatesOf, checkRowsOfRoles } from './meanings.ts'
export { linksFiles, movesFiles } from './moves-files.ts'

export type PlacePath = (string | number)[]

interface PlaceBase {
  /** The path in the file: `['steps', 2, 'when']`. */
  path: PlacePath
  /** What an expression can refer to here. */
  types: ExprTypes
  /** What a person can choose here, where that is more: a result of a step `data` finds in `types` only what is calculated before it as it stands now. */
  offers?: ExprTypes
  /** Of a place in a result of a step `data`: what the whole result gives, such as a list whose items have a field more. */
  gives?: ExprType
}

export type Place = PlaceBase &
  (
    /** `result`: what the place needs. */
    /** `most`: how many items the list may have here. */
    /** `mayLack`: that a value is missing stops nothing here. In a template, the field is left out then. */
    /** `opens`: what an opened text holds may be handed on, because the area looks at it there. */
    /** `isFile`: only the number of a file fits, and no other text. */
    /** `items`: of a list, what each of its items has to be. */
    | { form: 'expression'; text: string; result: ReadonlyArray<ExprType['kind']>; items?: ReadonlyArray<ExprType['kind']>; currency?: string; most?: number; mayLack?: true; into?: DataSchema; opens?: true; isFile?: true }
    | { form: 'template'; text: string; result: ReadonlyArray<ExprType['kind']>; items?: ReadonlyArray<ExprType['kind']>; mayLack?: true }
    /** `into`: the shape of the one who receives it. */
    /** `kinds`: what each field can be alone, where no schema says it. */
    /** `leavesOut`: of a whole result, whoever receives it takes the fields of `into`, and leaves the others. */
    /** `byRuntime`: the fields of an action that are not in `into`, because the Runtime writes the person into them. */
    | { form: 'value'; value: Json; into?: DataSchema; byRuntime?: PersonFields; kinds?: ReadonlyArray<ExprType['kind']>; mayLack?: true; leavesOut?: true }
    /** A text in XML: an element that is one reference takes every value, and is left out without one. */
    | { form: 'xml'; text: string }
  )

type PersonFields = ReturnType<typeof personFieldsOf>
const saidByRuntime = (field: string, of: RunPersonField): string => `The Runtime writes "${field}" by itself: it is the ${of === 'email' ? 'email address' : of} of the person for whom the run works ("from_person").`

const CONDITION = ['boolean'] as const
/** What can be written as one text: a key, a part of a sentence. */
const ONE_VALUE = ['text', 'whole', 'decimal', 'money', 'date', 'time'] as const
/** The key of an action can be a whole list too, such as the cells that it changes: the same ones are the same work. */
const KEY_OF_ACTION = [...ONE_VALUE, 'list', 'object'] as const
/** One name, or a list of them. */
const ONE_OR_SEVERAL = ['text', 'list'] as const
/** Behind "?" a list is the same name several times. */
const IN_ADDRESS = [...ONE_VALUE, 'boolean', 'list'] as const
const AMOUNT = ['decimal', 'money', 'whole', 'text'] as const
const HOW_OFTEN = ['whole'] as const

/** The parts of a package that a step can name, and what the catalogue knows of the ready connections. */
export type Known = Partial<Pick<AgentPackage, 'agents' | 'workflows' | 'reads' | 'rules' | 'actions' | 'tests' | 'connections'>> & { apps?: AppCatalogue }

const own = <T>(all: Readonly<Record<string, T>> | undefined, id: string): T | undefined => (all && Object.hasOwn(all, id) ? all[id] : undefined)
const UNKNOWN: ExprType = { kind: 'unknown' }
const surely = (type: ExprType): ExprField => ({ type })

/** What a read gives, and whether it can give nothing at all. */
const outputOf = (read: Read | undefined): ExprField => (read ? fieldOfData(read.output, !mayFindNothing(read)) : surely(UNKNOWN))
/** What `${output}` is where a result is looked at. */
const asOutput = ({ type, optional }: ExprField): Pick<ExprTypes, 'output' | 'optional'> => ({ output: type, ...(optional && { optional: { output: true } }) })

/** Who must not decide: an address, or a list of them. */
const placesOfNever = ({ never_by: never = [] }: { never_by?: string[] }, path: PlacePath, types: ExprTypes): Place[] =>
  never.map((text, index) => ({ form: 'template', path: [...path, 'never_by', index], text, types, result: ONE_OR_SEVERAL, items: ['text'] }))

/** The words of an email that says something waits, and who outside gets it: the same at a question and at an approval. */
function placesOfMail({ mail, outside }: { mail?: AskMail; outside?: Outside }, path: PlacePath, types: ExprTypes): Place[] {
  const inWords: ExprTypes = { ...types, hasDeadline: true }
  const place = (at: PlacePath, text: string, more?: { types?: ExprTypes; mayLack?: true }): Place => ({ form: 'template', path: [...path, ...at], text, types, result: ONE_VALUE, ...more })
  return [
    ...Object.entries(mail?.texts ?? {}).flatMap(([language, words]) =>
      [
        ...(['subject', 'text', 'page'] as const).flatMap((name) => (words?.[name] === undefined ? [] : [place(['mail', 'texts', language, name], words[name], { types: inWords })])),
        ...(words?.facts ?? []).map(({ value }, index) => place(['mail', 'texts', language, 'facts', index, 'value'], value, { types: inWords, mayLack: true })),
      ]),
    ...(outside?.people ?? []).flatMap((person, index) =>
      (['email', 'name', 'language'] as const).flatMap((name) => (person[name] === undefined ? [] : [place(['outside', 'people', index, name], person[name], name === 'email' ? {} : { mayLack: true })]))),
    ...(outside?.files ?? []).map((text, index) => place(['outside', 'files', index], text, { mayLack: true })),
  ]
}

// --- Workflows --------------------------------------------------------------------------------------------------------------------------

/** What an expression inside a list of steps sees from outside the list. */
interface Around {
  steps: Readonly<Record<string, ExprField>>
  item?: ExprField
  /** What the conditions on the way to here have asked about: `when: not is_missing(${steps.look.output})`. */
  there?: ReadonlySet<string>
}

const NOTHING: ReadonlySet<string> = new Set()
const join = (there: ReadonlySet<string> | undefined, more: ReadonlySet<string>): ReadonlySet<string> => (there === undefined || there.size === 0 ? more : more.size === 0 ? there : new Set([...there, ...more]))

class WorkflowPlaces {
  readonly places: Place[] = []
  private readonly ids: string[] = []
  private readonly withoutResult: Record<string, 'choose' | 'parallel' | 'end'> = {}
  private readonly outputs = new Map<string, ExprField>()
  /** What is there when the run has come past a step: `is_missing(${steps.look.output})` was asked, and the run ends where it was true. */
  private readonly learnt = new Map<string, ReadonlySet<string>>()
  private readonly input: ExprType
  private readonly kept: Pick<ExprTypes, 'kept' | 'keptLists'>
  /** The steps after all are finished, for the output of the workflow. */
  private readonly atEnd: Record<string, ExprField>

  private readonly workflow: Workflow
  private readonly known: Known
  private readonly levels: number

  /** `levels`: how many levels of other workflows may lie inside this one. */
  constructor(workflow: Workflow, known: Known, levels: number) {
    this.workflow = workflow
    this.known = known
    this.levels = levels
    this.input = typeOfData(workflow.input)
    const kept = Object.entries(workflow.kept ?? {})
    this.kept = {
      kept: Object.fromEntries(kept.flatMap(([name, one]) => (one.schema ? [[name, asKept(one.schema, one)] as const] : []))),
      keptLists: kept.flatMap(([name, { entries }]) => (entries ? [name] : [])),
    }
    walkSteps(workflow, (step) => {
      this.ids.push(step.id)
      if (step.kind === 'choose' || step.kind === 'parallel' || step.kind === 'end') this.withoutResult[step.id] = step.kind
    })
    this.list(workflow.steps, ['steps'], { steps: {} })
    this.atEnd = this.givenAtEnd(workflow.steps, false)
    // a run can fail at any step, so none of them is sure to have a result
    if (workflow.on_failure) this.list(workflow.on_failure.steps, ['on_failure', 'steps'], { steps: maybe(this.atEnd) })
  }

  ofSteps(): ReadonlyMap<string, ExprField> {
    return this.outputs
  }

  head(): void {
    const { case: { key, class: ofClass }, triggers, kept = {} } = this.workflow
    // all of this is made before the run is there
    const types: ExprTypes = { input: this.input, hasRunPerson: false }
    this.places.push({ form: 'expression', path: ['case', 'key'], text: key, types, result: ONE_VALUE })
    if (ofClass?.startsWith('${')) this.places.push({ form: 'expression', path: ['case', 'class'], text: ofClass, types, result: ['text'] })
    for (const [name, one] of Object.entries(kept)) if (one.key !== undefined) this.places.push({ form: 'expression', path: ['kept', name, 'key'], text: one.key, types, result: ONE_VALUE })
    triggers.forEach((trigger, index) => {
      if (trigger.case_key !== undefined) this.places.push({ form: 'expression', path: ['triggers', index, 'case_key'], text: trigger.case_key, types, result: ONE_VALUE })
      if ('about' in trigger && trigger.about !== undefined) this.places.push({ form: 'expression', path: ['triggers', index, 'about'], text: trigger.about, types, result: ONE_VALUE })
      if ('from' in trigger && trigger.from !== undefined) this.places.push({ form: 'expression', path: ['triggers', index, 'from'], text: trigger.from, types, result: ONE_VALUE })
      if (trigger.kind === 'schedule') this.places.push({ form: 'value', path: ['triggers', index, 'input'], value: trigger.input ?? {}, types: { hasRunPerson: false }, into: this.workflow.input })
      if (trigger.kind === 'app') this.appStart(trigger, index)
    })
  }

  /** What has happened there, only the catalogue knows. Without it, or when it has no such start, the check of the package says so (`../check/apps.ts`). */
  private appStart(trigger: AppTrigger, index: number): void {
    const { connections, apps = {} } = this.known
    const facts = startOf(appOf(apps, own(connections?.connections, trigger.connection)?.app), trigger)
    if (facts) this.places.push({ form: 'value', path: ['triggers', index, 'input'], value: trigger.input ?? {}, types: { output: typeOfData(facts.output), hasNoRun: true } })
  }

  end(): void {
    if (this.workflow.output) this.places.push({ form: 'value', path: ['output'], value: this.workflow.output, types: this.typesAtEnd() })
  }

  /** The steps that a run can have come past, for who looks at it from outside. */
  stepsAtEnd(): Record<string, ExprField> {
    return this.atEnd
  }

  outputType(): ExprType {
    return this.workflow.output ? checkValue(this.workflow.output, this.typesAtEnd()).type : { kind: 'object', fields: {} }
  }

  private typesAtEnd(): ExprTypes {
    const { steps } = this.workflow
    // a run that ended in the middle has not come past the steps behind
    return this.types({ steps: this.atEnd, ...(!steps.some(canEnd) && { there: this.learntIn(steps) }) })
  }

  private types({ steps, item, there }: Around): ExprTypes {
    return { input: this.input, ...this.kept, steps, otherSteps: this.ids, withoutResult: this.withoutResult, ...(item && { item: item.type, ...(item.optional && { optional: { item: true } }) }), ...(there && { there }) }
  }

  /** Where this condition was true, or where it was false. */
  private when(condition: string | undefined, is: 'whenTrue' | 'whenFalse', around: Around): Around {
    // most conditions ask nothing of this kind: whether a value is there, or whether a list holds something
    if (condition === undefined || !/is_missing|len|contains/.test(condition)) return around
    const more = checkExpression(condition, this.types(around)).known[is]
    return more.size === 0 ? around : { ...around, there: join(around.there, more) }
  }

  /** Goes through one list. The steps are taken in the order in which they are done, because one needs the type of the other. */
  private list(list: readonly Step[], path: StepPath, around: Around): void {
    const before = stepsBefore(list)
    const byId = new Map(list.map((step, index) => [step.id, { step, index }]))
    const done = new Set<string>()
    const behind = finishedBefore(list)
    const visit = (id: string): void => {
      const found = byId.get(id)
      // a circle ends here; PKG-4 says it to the person
      if (!found || done.has(id)) return
      done.add(id)
      for (const other of before.get(id) ?? []) visit(other)
      const earlier = [...behind(id)].flatMap((other) => (other === id ? [] : (byId.get(other)?.step ?? [])))
      const there = join(around.there, this.learntIn(earlier))
      this.step(found.step, [...path, found.index], { ...around, steps: { ...around.steps, ...this.given(earlier, false) }, ...(there.size > 0 && { there }) })
    }
    for (const step of list) visit(step.id)
  }

  private step(step: Step, path: StepPath, outside: Around): void {
    const condition = (text: string | undefined, at: PlacePath, inside: ExprTypes) => {
      if (text !== undefined) this.places.push({ form: 'expression', path: [...path, ...at], text, types: { ...inside, knowsHidden: true }, result: CONDITION })
    }
    condition(step.when, ['when'], this.types(outside))
    const around = this.when(step.when, 'whenTrue', outside)
    const types = this.types(around)
    const input = (value: Readonly<Record<string, Json>> | undefined, into: ObjectData | undefined, byRuntime?: PersonFields) => {
      if (value !== undefined || into?.required?.length) this.places.push({ form: 'value', path: [...path, 'with'], value: value ?? {}, types, ...(into && { into }), ...(byRuntime?.length && { byRuntime }) })
    }
    if (step.kind !== 'end' && typeof step.on_failure === 'object') this.list(step.on_failure.steps, [...path, 'on_failure', 'steps'], around)

    switch (step.kind) {
      case 'agent': {
        const agent = own(this.known.agents, step.agent)
        input(step.with, agent && (agent.input ?? { type: 'object', properties: {} }))
        this.outputs.set(step.id, agent ? fieldOfData(agent.output, true) : surely(UNKNOWN))
        return
      }
      case 'read': {
        const read = own(this.known.reads, step.read)
        input(step.with, read?.input)
        this.outputs.set(step.id, outputOf(read))
        return
      }
      case 'rule': {
        const rule = own(this.known.rules, step.rule)
        input(step.with, rule?.input)
        this.outputs.set(step.id, rule ? fieldOfData(rule.output, true) : surely(UNKNOWN))
        return
      }
      case 'action': {
        const action = own(this.known.actions, step.action)
        input(step.with, action && withoutPerson(action.input), action && personFieldsOf(action.input))
        this.outputs.set(step.id, action?.output ? fieldOfData(action.output, true) : surely(UNKNOWN))
        return
      }
      case 'data':
        this.outputs.set(step.id, surely(this.results(step, path, around)))
        return
      case 'script':
        input(step.with, step.input)
        this.outputs.set(step.id, fieldOfData(step.output, true))
        return
      case 'write-file': {
        this.places.push({ form: 'template', path: [...path, 'name'], text: step.name, types, result: ONE_VALUE })
        // what is missing is left out, and where that leaves a hole in the file, the check of the templates says so
        if (step.with !== undefined) this.places.push({ form: 'value', path: [...path, 'with'], value: step.with, types, mayLack: true })
        if (step.rows !== undefined) this.places.push({ form: 'expression', path: [...path, 'rows'], text: step.rows, types, result: ['list'] })
        if (step.value !== undefined) this.places.push({ form: 'value', path: [...path, 'value'], value: step.value, types, leavesOut: true, ...(step.shape && { into: step.shape }) })
        this.outputs.set(step.id, surely(writtenFile(step)))
        return
      }
      case 'code':
        input(step.with, undefined)
        this.outputs.set(step.id, fieldOfData(step.output, true))
        return
      case 'classify':
        this.places.push({ form: 'value', path: [...path, 'of'], value: step.of, types })
        this.outputs.set(step.id, surely(typeOfData(outputOfClassify(step))))
        return
      case 'rank': {
        this.places.push({ form: 'expression', path: [...path, 'items'], text: step.items, types, result: ['list'], most: step.max })
        const { type } = checkExpression(step.items, types)
        this.outputs.set(step.id, surely(outputOfRank(type?.kind === 'list' ? type.of : UNKNOWN, step.max)))
        return
      }
      case 'improve': {
        const agent = own(this.known.agents, step.agent)
        input(step.with, agent && (agent.input ?? { type: 'object', properties: {} }))
        // the rule looks at one answer, with everything that the agent knew too
        if ('rule' in step.score) {
          const { input: into } = own(this.known.rules, step.score.rule) ?? {}
          this.places.push({ form: 'value', path: [...path, 'score', 'with'], value: step.score.with ?? {}, types: { ...types, output: agent ? typeOfData(agent.output) : UNKNOWN }, ...(into && { into }) })
        }
        this.outputs.set(step.id, surely(agent ? typeOfData(outputOfImprove(step, agent)) : UNKNOWN))
        return
      }
      case 'plan': {
        const agent = own(this.known.agents, step.agent)
        input(step.with, agent && (agent.input ?? { type: 'object', properties: {} }))
        this.outputs.set(step.id, surely(agent ? typeOfData(outputOfPlan(agent)) : UNKNOWN))
        return
      }
      case 'computer': {
        const agent = own(this.known.agents, step.agent)
        input(step.with, agent && (agent.input ?? { type: 'object', properties: {} }))
        if (step.browser.start !== undefined) this.places.push({ form: 'template', path: [...path, 'browser', 'start'], text: step.browser.start, types, result: ONE_VALUE })
        this.outputs.set(step.id, surely(agent ? typeOfData(outputOfComputer(agent)) : UNKNOWN))
        return
      }
      case 'workbench': {
        const agent = own(this.known.agents, step.agent)
        input(step.with, agent && (agent.input ?? { type: 'object', properties: {} }))
        this.places.push(...placesOfRepositories(step.workbench, [...path, 'workbench'], types))
        this.outputs.set(step.id, surely(agent ? typeOfData(outputOfWorkbench(agent, step.workbench)) : UNKNOWN))
        return
      }
      case 'workflow': {
        if (step.package !== undefined) {
          input(step.with, step.expects.input)
          this.outputs.set(step.id, surely(step.expects.output ? typeOfData(step.expects.output) : { kind: 'object', fields: {} }))
          return
        }
        const workflow = own(this.known.workflows, step.workflow)
        input(step.with, workflow?.input)
        this.outputs.set(step.id, surely(workflow ? workflowOutput(workflow, this.known, this.levels) : UNKNOWN))
        return
      }
      case 'ask':
        this.places.push({ form: 'template', path: [...path, 'question'], text: step.question, types, result: ONE_VALUE }, ...placesOfNever(step, path, types), ...placesOfMail(step, path, types))
        this.outputs.set(step.id, surely(typeOfData(askShape(step))))
        return
      case 'choose': {
        // the first branch that fits is taken, so at each one those before it were false
        let here = around
        const ways: Array<ReadonlySet<string>> = []
        const way = (steps: readonly Step[], at: PlacePath, inside: Around) => {
          this.list(steps, [...path, ...at, 'steps'], inside)
          if (!endsRun(steps)) ways.push(join(inside.there, this.learntIn(steps)))
        }
        step.branches.forEach((branch, index) => {
          condition(branch.when, ['branches', index, 'when'], this.types(here))
          way(branch.steps, ['branches', index], this.when(branch.when, 'whenTrue', here))
          here = this.when(branch.when, 'whenFalse', here)
        })
        if (step.otherwise) way(step.otherwise.steps, ['otherwise'], here)
        // one of them was taken, and nobody knows which one
        if (isSure(step)) this.learnt.set(step.id, new Set([...(ways[0] ?? NOTHING)].filter((name) => ways.every((one) => one.has(name)))))
        return
      }
      case 'parallel':
        step.branches.forEach((branch, index) => this.list(branch.steps, [...path, 'branches', index, 'steps'], around))
        if (isSure(step)) this.learnt.set(step.id, this.learntIn(step.branches.flatMap((branch) => branch.steps)))
        return
      case 'each': {
        this.places.push({ form: 'expression', path: [...path, 'items'], text: step.items, types, result: ['list'], most: step.max })
        const inside = this.insideOf(step.items, around)
        this.list(step.steps, [...path, 'steps'], inside)
        const after = this.types({ ...inside, steps: { ...around.steps, ...this.given(step.steps, false) } })
        if (step.output) this.places.push({ form: 'value', path: [...path, 'output'], value: step.output, types: after })
        this.outputs.set(step.id, surely({ kind: 'list', of: step.output ? checkValue(step.output, after).type : { kind: 'object', fields: {} } }))
        return
      }
      case 'repeat': {
        this.list(step.steps, [...path, 'steps'], around)
        const after = this.types({ ...around, steps: { ...around.steps, ...this.given(step.steps, false) } })
        condition(step.until, ['until'], after)
        if (step.output) this.places.push({ form: 'value', path: [...path, 'output'], value: step.output, types: after })
        this.outputs.set(step.id, surely(step.output ? checkValue(step.output, after).type : { kind: 'object', fields: {} }))
        return
      }
      case 'wait':
        if (step.until !== undefined) this.places.push({ form: 'expression', path: [...path, 'until'], text: step.until, types, result: ['time', 'date'] })
        if (step.key !== undefined) this.places.push({ form: 'expression', path: [...path, 'key'], text: step.key, types, result: ONE_VALUE })
        this.outputs.set(step.id, step.output ? fieldOfData(step.output, true) : surely({ kind: 'object', fields: {} }))
        return
      case 'remember':
        this.outputs.set(step.id, surely(this.remember(step, path, types)))
        return
      case 'keep-in-knowledge':
        this.outputs.set(step.id, surely(this.keep(step, path, around)))
        return
      case 'protect':
        this.outputs.set(step.id, surely(this.protect(step, path, types)))
        return
      case 'end':
        if (step.message !== undefined) this.places.push({ form: 'template', path: [...path, 'message'], text: step.message, types, result: ONE_VALUE })
        // behind it, its condition was false
        this.learnt.set(step.id, this.when(step.when, 'whenFalse', { steps: outside.steps, ...(outside.item && { item: outside.item }) }).there ?? NOTHING)
    }
  }

  /** The places of a step `remember`, and what it gives. */
  private remember(step: RememberStep, path: StepPath, types: ExprTypes): ExprType {
    const kept = own(this.workflow.kept, step.name)
    const { schema } = kept ?? {}
    const item = kept && itemsOfKept(kept)
    if (step.key !== undefined) this.places.push({ form: 'expression', path: [...path, 'key'], text: step.key, types, result: ONE_VALUE })
    const place = (way: 'set' | 'only_if' | 'add' | 'put' | 'look' | 'forget', into: DataSchema | null | undefined, more: { mayLack?: true } = {}) => {
      const value = step[way]
      if (value !== undefined) this.places.push({ form: 'value', path: [...path, way], value, types, ...(into && { into }), ...more })
    }
    place('set', schema)
    place('only_if', schema && { ...schema, nullable: true }, { mayLack: true })
    place('add', schema && looseData(schema))
    // of a value these two say only "true"
    place('put', item)
    for (const way of ['look', 'forget'] as const) if (step[way] !== true) place(way, item && looseData(item))
    if (!kept) return UNKNOWN
    return { kind: 'object', fields: rememberGives(step, kept) }
  }

  /** What is known for each entry of a list. */
  private insideOf(items: string, around: Around): Around {
    const { type } = checkExpression(items, this.types(around))
    // what is known about an item of a loop around this one says nothing about the items here
    const there = around.there && new Set([...around.there].filter((name) => !/\$\{item\b/.test(name)))
    return { ...around, item: type?.kind === 'list' ? { type: type.of, ...(type.gaps && { optional: true }) } : surely(UNKNOWN), ...(there && { there }) }
  }

  /** The places of a step `keep-in-knowledge`, and what it gives: of a list, the same for each entry. */
  private keep(step: KeepStep, path: StepPath, around: Around): ExprType {
    const { items } = step
    if (items !== undefined) this.places.push({ form: 'expression', path: [...path, 'items'], text: items, types: this.types(around), result: ['list'], most: PACKAGE_LIMITS.keptDocuments })
    const types = this.types(items === undefined ? around : this.insideOf(items, around))
    for (const field of ['key', 'name', 'text'] as const) if (step[field] !== undefined) this.places.push({ form: 'template', path: [...path, field], text: step[field], types, result: ONE_VALUE })
    if (step.file !== undefined) this.places.push({ form: 'expression', path: [...path, 'file'], text: step.file, types, result: ['text'], isFile: true })
    // a field without a value is not there
    if (step.fields !== undefined) this.places.push({ form: 'value', path: [...path, 'fields'], value: step.fields, types, mayLack: true })
    return items === undefined ? keepGives(step) : { kind: 'object', fields: { documents: surely({ kind: 'list', of: keepGives(step), most: PACKAGE_LIMITS.keptDocuments }) } }
  }

  private protect(step: ProtectStep, path: StepPath, types: ExprTypes): ExprType {
    this.places.push({ form: 'expression', path: [...path, 'value'], text: step.value, types, result: ANYTHING })
    if (step.signature !== undefined) this.places.push({ form: 'expression', path: [...path, 'signature'], text: step.signature, types, result: ['text'] })
    for (const field of ['bound_to', 'file_name'] as const) if (step[field] !== undefined) this.places.push({ form: 'template', path: [...path, field], text: step[field], types, result: ONE_VALUE })
    return outputOfProtect(step, checkExpression(step.value, types).type ?? UNKNOWN)
  }

  /** The places of a step `data`, and what it gives. The results are taken in the order in which they are calculated: one needs the type of the other. */
  private results(step: DataStep, path: StepPath, around: Around): ExprType {
    const fields: Record<string, ExprField> = Object.fromEntries(Object.keys(step.results).map((name) => [name, surely(UNKNOWN)]))
    const placed = new Map<string, Place[]>()
    // those in a circle stay unknown, and the check of the order says why
    for (const name of orderOfResults(step).order) {
      const types: ExprTypes = { ...this.types({ ...around, steps: { ...around.steps, [step.id]: surely({ kind: 'object', fields: withCurrencies(fields) }) } }), hasHashKeys: true, knowsHidden: true }
      const place = (at: PlacePath, text: string, inside: ExprTypes, more: Pick<Extract<Place, { form: 'expression' }>, 'into' | 'most' | 'mayLack' | 'isFile' | 'items'> & { result?: ReadonlyArray<ExprType['kind']> } = {}): ExprField => {
        const { type: is, warnings, references, expression } = checkExpression(text, inside)
        // an amount that stands alone in a list is its own sum: so what comes out of an opened value can be one, whatever was done with it
        const type = is && references.some((one) => one.type && hidesSomething(one.type)) ? hiddenResult(is, expression?.expr) : is
        // what is one reference and nothing else is left out when there is no value
        const mayLack = more.into === undefined && more.result === undefined && expression?.expr.kind === 'reference' && warnings.some(({ code }) => code === 'may_be_missing')
        const made: Place = { form: 'expression', path: [...path, 'results', name, ...at], text, types: inside, result: ANYTHING, opens: true, ...more, ...(mayLack && { mayLack }) }
        placed.set(name, [...(placed.get(name) ?? []), made])
        this.places.push(made)
        return { type: withoutCurrency(type ?? UNKNOWN, references), ...(mayLack && { optional: true }) }
      }
      const result = step.results[name]!
      if (typeof result === 'string') fields[name] = place([], result, types)
      else if ('value' in result) {
        const { type } = place(['value'], result.value, types, { into: result.schema })
        const field = fieldOfData(result.schema, true)
        fields[name] = hidesSomething(type) ? { ...field, type: hiddenResult(field.type) } : field
      } else if ('rows_of' in result) {
        place(['rows_of'], result.rows_of, types, { result: ['text'], isFile: true })
        const { type: file } = checkExpression(result.rows_of, types)
        const row = rowOfTable(result.columns)
        const rows: ExprType = { kind: 'list', of: file?.kind === 'text' && file.isHidden ? hiddenType(row, ([field]) => howColumn(file, result.columns[field!]?.heading ?? field!)) : row, most: MOST_FILE_ROWS }
        const wanted = Object.entries(result.where ?? {}).map(([field, text]) => {
          const like = LIKE_CELL[result.columns[field]?.type ?? 'text']
          return place(['where', field], text, types, { result: [...like, 'list'], items: like }).type
        })
        // the rows that come out say what was asked for
        fields[name] = surely(wanted.some(hidesSomething) ? hiddenResult(rows) : rows)
      } else {
        const { type: list } = place(['each'], result.each, types, { result: ['list'], most: MOST_RESULT_ITEMS })
        const item = list.kind === 'list' ? { type: list.of, ...(list.gaps && { optional: true }) } : surely(UNKNOWN)
        // what is known about an item of a loop around this step says nothing about the items here
        const there = types.there && new Set([...types.there].filter((one) => !/\$\{item\b/.test(one)))
        const { item: _, optional: __, ...outside } = types
        const inside: ExprTypes = { ...outside, item: item.type, ...(item.optional && { optional: { item: true } }), ...(there && { there }) }
        const own = Object.fromEntries(Object.entries(result.fields).map(([field, text]) => [field, place(['fields', field], text, inside)]))
        const all = { ...(!result.only && item.type.kind === 'object' && item.type.fields), ...own }
        const of: ExprType = !result.only && item.type.kind === 'unknown' ? UNKNOWN : { kind: 'object', fields: withCurrencies(all) }
        fields[name] = surely({ kind: 'list', of, ...(list.kind === 'list' && list.most !== undefined && { most: list.most }), ...(list.kind === 'list' && list.least !== undefined && { least: list.least }) })
      }
    }
    const behind = behindResult(step)
    for (const [name, places] of placed) {
      const { [step.id]: _, ...steps } = places[0]!.types.steps ?? {}
      const cannot = behind(name)
      const others = Object.entries(fields).filter(([other]) => !cannot.has(other))
      const offered = others.length > 0 ? { ...steps, [step.id]: surely({ kind: 'object', fields: withCurrencies(Object.fromEntries(others)) }) } : steps
      for (const place of places) Object.assign(place, { offers: { ...place.types, steps: offered }, gives: fields[name]!.type })
    }
    return { kind: 'object', fields: withCurrencies(fields) }
  }

  /** What is there when all these steps are done. */
  private learntIn(steps: readonly Step[]): ReadonlySet<string> {
    return steps.reduce((there, { id }) => join(there, this.learnt.get(id) ?? NOTHING), NOTHING)
  }

  /**
   * What the steps give when the run is over, for the output of the workflow. The run can end in the middle, in a branch or in a loop: then
   * the steps of this branch have a result, and only those are surely done that this one had to wait for.
   */
  private givenAtEnd(list: readonly Step[], isMaybe: boolean): Record<string, ExprField> {
    const behind = finishedBefore(list)
    const ending = list.filter(canEnd).map(({ id }) => behind(id))
    const given: Record<string, ExprField> = {}
    for (const step of list) {
      Object.assign(given, this.given([step], isMaybe || !ending.every((done) => done.has(step.id))))
      if (canEnd(step)) for (const { steps } of listsInside(step)) if (step.kind !== 'each' && step.kind !== 'repeat') Object.assign(given, maybe(this.givenAtEnd(steps, true)))
    }
    return given
  }

  /** What the finished steps of a list give to the steps after them. */
  private given(list: readonly Step[], isMaybe: boolean): Record<string, ExprField> {
    const given: Record<string, ExprField> = {}
    for (const step of list) {
      if (step.kind === 'end') continue
      const optional = isMaybe || !isSure(step)
      const output = this.outputs.get(step.id)
      if (output) given[step.id] = { type: output.type, ...((optional || output.optional) && { optional: true }) }
      // what is inside "each" and "repeat" is there many times, and is used through the output of that step
      if (step.kind === 'parallel') for (const branch of step.branches) Object.assign(given, this.given(branch.steps, optional))
      if (step.kind === 'choose') {
        const ways = [...step.branches.map((branch) => branch.steps), ...(step.otherwise ? [step.otherwise.steps] : [])].filter((steps) => !endsRun(steps))
        for (const steps of ways) Object.assign(given, this.given(steps, optional || ways.length > 1))
      }
      if (goesOn(step) && typeof step.on_failure === 'object') Object.assign(given, this.given(step.on_failure.steps, true))
    }
    return given
  }
}

/** Yes, no and how many there are say nothing of an opened value. */
const hiddenResult = (type: ExprType, expr?: Expr): ExprType => (type.kind === 'boolean' || (expr?.kind === 'call' && expr.name === 'len') ? type : madeOfHidden(type))

/** What is kept can be gone, or was never there, unless the package says how it begins. */
const asKept = (schema: DataSchema, { begin }: KeptValue): ExprField => fieldOfData(schema, begin !== undefined)

/** What a step `remember` gives: the value, what it was before, and of a list whether this was in it. */
function rememberGives(step: RememberStep, kept: KeptValue): Record<string, ExprField> {
  const { schema } = kept
  const wasThere: ExprField = { type: { kind: 'boolean' } }
  if (step.put !== undefined) return schema ? { value: fieldOfData(schema, true), wasThere } : { wasThere }
  if (!schema || (step.look ?? step.forget ?? true) !== true) return { wasThere }
  if (step.look === true) return { value: asKept(schema, kept) }
  return { ...(step.forget === undefined && { value: fieldOfData(schema, true) }), before: asKept(schema, kept) }
}

/** What a step `keep-in-knowledge` gives for one document. */
function keepGives(step: KeepStep): ExprType {
  const key = surely({ kind: 'text' })
  const version: ExprField = { type: { kind: 'whole' } }
  const address: ExprField = { type: { kind: 'text' } }
  if (!changesBase(step)) return { kind: 'object', fields: { key, isThere: surely({ kind: 'boolean' }), title: { type: { kind: 'text' }, optional: true }, version: { ...version, optional: true }, address: { ...address, optional: true }, changedAt: { type: { kind: 'time' }, optional: true } } }
  // which version of the base has it, and where a person reads it there, is known once it can be found
  return { kind: 'object', fields: { key, wasThere: surely({ kind: 'boolean' }), ...(waitsForBase(step) && { version, ...(step.take_out === undefined && { address }) }) } }
}

/** What a step gives that has written a file. A PDF stands beside the file that it was made of. */
export const writtenFile = (step: WriteFileStep): ExprType => ({
  kind: 'object',
  fields: { file: { type: { kind: 'text', isFile: true } }, name: { type: { kind: 'text' } }, version: { type: { kind: 'whole' } }, ...(kindToWrite(step) === 'pdf' && { madeFrom: { type: { kind: 'text', isFile: true } } }) },
})

/** What a cell of each kind can be compared with. */
const LIKE_CELL: Readonly<Record<ColumnType, ReadonlyArray<ExprType['kind']>>> = { text: ['text'], whole: ['whole', 'decimal'], decimal: ['whole', 'decimal'], date: ['date'], time: ['time'], boolean: ['boolean'] }

/** What a row of a file is, once it is read. */
const rowOfTable = (columns: Readonly<Record<string, TableColumn>>): ExprType => ({
  kind: 'object', fields: Object.fromEntries(Object.entries(columns).map(([field, { type = 'text', optional }]) => [field, { type: { kind: type }, ...(optional && { optional }) }])),
})

/** An amount whose currency stands beside it, as it was taken from there: `lost` names that place until the new object has it too. */
function withoutCurrency(type: ExprType, references: readonly ExprReference[]): ExprType {
  if (type.kind !== 'money' || type.currency !== null || type.lost !== undefined) return type
  const amount = references.map(({ reference }) => reference).find((reference) => 'path' in reference && reference.path.length > 0)
  const field = type.currencyField ?? 'currency'
  const lost = amount && 'path' in amount ? writeReference({ ...amount, path: [...amount.path.slice(0, -1), field] }) : `"${field}"`
  return { ...type, currencyField: field, lost }
}

/** The fields of a new object. An amount in it has its currency when the field with it is there too. */
function withCurrencies(fields: Readonly<Record<string, ExprField>>): Record<string, ExprField> {
  return Object.fromEntries(Object.entries(fields).map(([name, field]) => {
    const { type } = field
    if (type.kind !== 'money' || type.currency !== null || type.currencyField === undefined) return [name, field]
    const isThere = Object.hasOwn(fields, type.currencyField) && fields[type.currencyField]!.type.kind === 'text'
    const { lost, currencyField, ...rest } = type
    return [name, { ...field, type: isThere ? { ...rest, currencyField } : { ...rest, lost: lost ?? `"${currencyField}"` } }]
  }))
}

/** True when the run goes on after this step has failed. */
const goesOn = (step: Exclude<Step, { kind: 'end' }>): boolean => (typeof step.on_failure === 'object' ? step.on_failure.then : step.on_failure) === 'continue'

/** True when this step was done if the run has come past it. */
const isSure = (step: Exclude<Step, { kind: 'end' }>): boolean => step.when === undefined && !goesOn(step)

/** True when the run can end inside this step. */
const canEnd = (step: Step): boolean => step.kind === 'end' || listsInside(step).some(({ steps }) => steps.some(canEnd))

const maybe = (steps: Readonly<Record<string, ExprField>>): Record<string, ExprField> => Object.fromEntries(Object.entries(steps).map(([id, { type }]) => [id, { type, optional: true }]))

/** True when nothing comes after this list, because the run ends in it. */
const endsRun = (list: readonly Step[]): boolean => list.some((step) => step.kind === 'end' && step.when === undefined)

/** A workflow may start another one 5 levels deep (RTM-3), so a deeper one or a circle has no type. */
export const MAX_WORKFLOWS = 5

/**
 * What the workflows of a package give. Many steps can start the same one, with many steps in it that start another one, and each is worked
 * out once for each number of levels that may lie inside it.
 */
const outputs = new WeakMap<Known, Map<Workflow, ExprType[]>>()

/** `levels`: how many levels there may be, with this workflow. */
function workflowOutput(workflow: Workflow, known: Known, levels: number): ExprType {
  if (!workflow.output) return { kind: 'object', fields: {} }
  if (levels <= 0) return UNKNOWN
  let all = outputs.get(known)
  if (!all) outputs.set(known, (all = new Map()))
  let ofThis = all.get(workflow)
  if (!ofThis) all.set(workflow, (ofThis = []))
  return (ofThis[levels] ??= new WorkflowPlaces(workflow, known, levels - 1).outputType())
}

/** The shape of what a workflow gives, for one who calls it from another package. A field whose kind nobody can tell is left out: nobody can rely on it. */
export function fieldsOfWorkflow(known: Known, id: string): ObjectData {
  const workflow = own(known.workflows, id)
  const type = workflow ? workflowOutput(workflow, known, MAX_WORKFLOWS) : UNKNOWN
  const fields = type.kind === 'object' ? Object.entries(type.fields).flatMap(([name, field]) => {
    const schema = dataOfType(field.type)
    return schema ? [{ name, schema, isSure: !field.optional }] : []
  }) : []
  const required = fields.filter(({ isSure }) => isSure).map(({ name }) => name)
  return { type: 'object', properties: Object.fromEntries(fields.map(({ name, schema }) => [name, schema])), ...(required.length > 0 && { required }) }
}

/** What each step gives, by its id: with it a run knows which values in there a step `protect` has opened. */
export const outputsOfSteps = (workflow: Workflow, known: Known): ReadonlyMap<string, ExprField> => new WorkflowPlaces(workflow, known, MAX_WORKFLOWS - 1).ofSteps()

export function placesOfWorkflow(workflow: Workflow, known: Known): Place[] {
  const all = new WorkflowPlaces(workflow, known, MAX_WORKFLOWS - 1)
  all.head()
  all.end()
  return all.places
}

// --- Entries of the business map ----------------------------------------------------------------------------------------------------------

export function placesOfAction(action: Action, known: Known): Place[] {
  const { approval, call, check } = action
  const input = typeOfData(action.input)
  const types: ExprTypes = { input }
  const read = own(known.reads, check.read)
  // without the person that it names, an action is refused before its key and its limit are looked at (`personNeededBy`)
  const needed: ExprTypes = { input, hasRunPerson: true }
  const places: Place[] = action.key.map((text, index) => ({ form: 'template', path: ['key', index], text, types: needed, result: KEY_OF_ACTION }))
  limitsOf(action).forEach((limit, index) => {
    if ('sum_of' in limit) places.push({ form: 'expression', path: Array.isArray(action.limit) ? ['limit', index, 'sum_of'] : ['limit', 'sum_of'], text: limit.sum_of, types: needed, result: AMOUNT, currency: limit.currency })
  })
  if (approval.when !== 'always' && approval.when !== 'never') places.push({ form: 'expression', path: ['approval', 'when'], text: approval.when, types, result: CONDITION })
  const added = addedUpIn(approval)
  if (added) {
    places.push({ form: 'expression', path: ['approval', 'in_parts', 'sum_of'], text: added.sum_of, types, result: AMOUNT, ...(added.currency && { currency: added.currency }) })
    places.push(...added.same.map((text, index): Place => ({ form: 'template', path: ['approval', 'in_parts', 'same', index], text, types: needed, result: KEY_OF_ACTION })))
  }
  const before = knownPlaceIn(approval)
  if (before) {
    // one place: of a list nobody could say that it went there before
    places.push(...before.to.map((text, index): Place => ({ form: 'template', path: ['approval', 'as_before', 'to', index], text, types: needed, result: ONE_VALUE })))
    places.push(...before.for.map((text, index): Place => ({ form: 'template', path: ['approval', 'as_before', 'for', index], text, types: needed, result: KEY_OF_ACTION })))
  }
  if (needsApproval(approval)) places.push(...placesOfNever(approval, ['approval'], needed), ...placesOfMail(approval, ['approval'], types))
  if (check.with) places.push({ form: 'value', path: ['check', 'with'], value: check.with, types, ...(read && { into: read.input }) })
  const seen: ExprTypes = { input, ...asOutput(outputOf(read)) }
  places.push({ form: 'expression', path: ['check', 'expect'], text: check.expect, types: seen, result: CONDITION })
  if (check.times !== undefined) places.push({ form: 'expression', path: ['check', 'times'], text: check.times, types: seen, result: HOW_OFTEN })
  for (const [name, text] of Object.entries(check.same ?? {})) places.push({ form: 'expression', path: ['check', 'same', name], text, types: seen, result: ONE_VALUE })
  const inCall: ExprTypes = { ...types, ...INSIDE_CALL }
  if ('method' in call) places.push(...placesOfHttp(call, inCall, action.output))
  if ('change' in call) {
    if (call.record !== undefined) places.push({ form: 'template', path: ['call', 'record'], text: call.record, types: inCall, result: ONE_VALUE })
    places.push({ form: 'value', path: ['call', 'values'], value: call.values, types: inCall })
  }
  if ('action' in call) places.push(...placesOfApp(call, inCall))
  if ('skill' in call) places.push(...placesOfSkill(call, inCall))
  if (isFileCall(call)) places.push(...placesOfFileCall(call, inCall, ONE_VALUE))
  return places
}

function placesOfHttp(call: Extract<Action['call'] | Read['call'], { method: string }>, given: ExprTypes, output: DataSchema | undefined): Place[] {
  const types: ExprTypes = { ...given, opensFiles: true }
  return [
    // a field that is only one reference is left out while there is no value, as in what is sent
    ...(call.query === undefined ? [] : [{ form: 'value' as const, path: ['call', 'query'], value: call.query, types, kinds: IN_ADDRESS }]),
    ...(call.body === undefined ? [] : [{ form: 'value' as const, path: ['call', 'body'], value: call.body, types }]),
    ...(call.xml === undefined ? [] : [{ form: 'xml' as const, path: ['call', 'xml'], text: call.xml, types }]),
    ...(['header', 'body'] as const).flatMap((name) => (call.soap?.[name] === undefined ? [] : [{ form: 'xml' as const, path: ['call', 'soap', name], text: call.soap[name], types }])),
    ...(call.answer?.kind !== 'file' || call.answer.name === undefined ? [] : [{ form: 'template' as const, path: ['call', 'answer', 'name'], text: call.answer.name, types: given, result: ONE_VALUE }]),
    // it is decided with the answer alone: who calls the system does not know the shape of the input any more
    ...(call.is_error === undefined ? [] : [{ form: 'expression' as const, path: ['call', 'is_error'], text: call.is_error, types: { hasNoRun: true, ...asOutput(output ? fieldOfData(output, true) : surely(UNKNOWN)) }, result: CONDITION }]),
  ]
}

/** What each field takes, only the catalogue knows: the check of the package looks at it (`../check/apps.ts`). */
const placesOfApp = ({ values }: AppCall, types: ExprTypes): Place[] => (values === undefined ? [] : [{ form: 'value', path: ['call', 'values'], value: values, types }])

/** What an agent of another platform is told. */
const placesOfSkill = ({ message, data }: Extract<Action['call'] | Read['call'], { skill: string }>, types: ExprTypes): Place[] => [
  ...(message === undefined ? [] : [{ form: 'template' as const, path: ['call', 'message'], text: message, types, result: ONE_VALUE }]),
  ...(data === undefined ? [] : [{ form: 'value' as const, path: ['call', 'data'], value: data, types }]),
]

/** Each text of a list of values. One that may be empty leaves its place empty. */
const textsIn = (values: Readonly<Record<string, string>>, path: PlacePath, types: ExprTypes): Place[] =>
  Object.entries(values).map(([name, text]) => ({ form: 'template', path: [...path, name], text, types, result: ONE_VALUE, mayLack: true }))

/** Which repositories lie on a workbench, and the names of their branches. A list of names gives several. */
const placesOfRepositories = ({ repositories = [] }: Workbench, path: PlacePath, types: ExprTypes): Place[] =>
  repositories.flatMap(({ repository, from, branch }, index): Place[] => {
    const at = [...path, 'repositories', index]
    return [
      { form: 'template', path: [...at, 'repository'], text: repository, types, result: ONE_OR_SEVERAL },
      ...Object.entries({ from, branch }).flatMap(([name, text]): Place[] => (text === undefined ? [] : [{ form: 'template', path: [...at, name], text, types, result: ONE_VALUE, mayLack: true }])),
    ]
  })

/** What an agent gives to the prompts in its instructions, to the templates that it fills, and to its workbench. */
export function placesOfAgent({ prompts = [], write_files, workbench, input }: Pick<Agent, 'prompts' | 'write_files' | 'workbench' | 'input'>): Place[] {
  const types = typesForFilesOf({ input })
  return [
    // a server is asked with these, and it is told nothing of the run
    ...prompts.flatMap(({ with: given = {} }, index) => textsIn(given, ['prompts', index, 'with'], { ...types, hasNoRun: true })),
    ...(write_files?.templates ?? []).flatMap(({ name, with: given = {} }, index): Place[] => [
      { form: 'template', path: ['write_files', 'templates', index, 'name'], text: name, types, result: ONE_VALUE },
      { form: 'value', path: ['write_files', 'templates', index, 'with'], value: given as Json, types },
    ]),
    ...(write_files?.data ?? []).flatMap(({ name, shape, with: given }, index): Place[] => [
      { form: 'template', path: ['write_files', 'data', index, 'name'], text: name, types, result: ONE_VALUE },
      ...(given === undefined ? [] : [{ form: 'value' as const, path: ['write_files', 'data', index, 'with'], value: given as Json, types, leavesOut: true as const, into: onlyFields(shape, Object.keys(given)) }]),
    ]),
    ...(workbench ? placesOfRepositories(workbench, ['workbench'], types) : []),
  ]
}
/** The fields of a shape with these names: what a program fills of a file, while the agent says the others. A name that the shape does not have is left out. */
export function onlyFields(shape: DataSchema, names: readonly string[]): ObjectData {
  const [properties, required] = shape.type === 'object' ? [shape.properties, shape.required ?? []] : [{}, []]
  const isOne = (name: string) => names.includes(name)
  return { type: 'object', properties: Object.fromEntries(Object.entries(properties).filter(([name]) => isOne(name))), required: required.filter(isOne) }
}
/** What the name of a file and the places of a template can be filled with when an agent writes it: its input and the run, such as the day on which it began. */
export const typesForFilesOf = ({ input }: Pick<Agent, 'input'>): ExprTypes => ({ input: input ? typeOfData(input) : { kind: 'object', fields: {} } })

export function placesOfRead(read: Read): Place[] {
  const { call } = read
  const types: ExprTypes = { input: typeOfData(read.input), ...INSIDE_CALL }
  if (isFileCall(call)) return placesOfFileCall(call, types, ONE_VALUE)
  if ('action' in call) return placesOfApp(call, types)
  if ('method' in call) return placesOfHttp(call, types, read.output)
  if ('search' in call || 'ask_web' in call) {
    const [name, text] = 'search' in call ? (['search', call.search] as const) : (['ask_web', call.ask_web] as const)
    const more = (['since', 'until', 'country', 'language'] as const).flatMap((one): Place[] => (call[one] === undefined ? [] : [{ form: 'template', path: ['call', one], text: call[one], types, result: ONE_VALUE, mayLack: true }]))
    const about = 'search' in call ? (['holds_on', 'about'] as const).flatMap((one): Place[] => (call[one] === undefined ? [] : [{ form: 'template', path: ['call', one], text: call[one], types, result: ONE_VALUE, mayLack: true }])) : []
    return [{ form: 'template', path: ['call', name], text, types, result: ONE_VALUE }, ...about, ...more]
  }
  if ('ask_facts' in call) return [{ form: 'template', path: ['call', 'ask_facts'], text: call.ask_facts, types, result: ONE_VALUE }]
  if ('facts' in call) {
    const one = (name: 'facts' | 'to', text: string): Place => ({ form: 'template', path: ['call', name], text, types, result: ONE_VALUE, ...(name === 'to' && { mayLack: true }) })
    return [one('facts', call.facts), ...(call.to === undefined ? [] : [one('to', call.to)])]
  }
  if ('page' in call) {
    const one = (name: 'page' | 'about', text: string): Place => ({ form: 'template', path: ['call', name], text, types, result: ONE_VALUE, ...(name === 'about' && { mayLack: true }) })
    return [one('page', call.page), ...(call.about === undefined ? [] : [one('about', call.about)])]
  }
  if ('browse' in call) return [{ form: 'template', path: ['call', 'browse'], text: call.browse, types, result: ONE_VALUE }, ...(call.steps === undefined ? [] : [{ form: 'value' as const, path: ['call', 'steps'], value: call.steps, types, mayLack: true as const }])]
  if ('skill' in call) return placesOfSkill(call, types)
  if ('prompt' in call) return textsIn(call.values ?? {}, ['call', 'values'], types)
  if (!('columns' in call)) return []
  return (call.where ?? []).flatMap((condition, index): Place[] => (condition.value === undefined ? [] : [{ form: 'value', path: ['call', 'where', index, 'value'], value: condition.value, types }]))
}

const NOTHING_GIVEN: ObjectData = { type: 'object', properties: {} }
const ANSWER_IN_TEST: ObjectData = { type: 'object', properties: { text: { type: 'string' }, sources: { type: 'array', items: { type: 'string' } } }, required: ['text', 'sources'] }
/** What comes out of a conversation: its answers, one for each message, with the reads that each of them names as its sources, and the last of them. */
const SAID_IN_TEST: ObjectData = { type: 'object', properties: { answers: { type: 'array', items: ANSWER_IN_TEST }, last: ANSWER_IN_TEST }, required: ['answers', 'last'] }
/** What a test hands to the part that it tests, and what comes back from it. */
function sidesOfTest(test: PackageTest, known: Known): { schema: ObjectData | undefined; output: ExprField } {
  const { kind, id } = testedBy(test)
  const typeOf = (schema: DataSchema | undefined) => (schema ? fieldOfData(schema, true) : surely(UNKNOWN))
  if (test.talk) return { schema: NOTHING_GIVEN, output: typeOf(SAID_IN_TEST) }
  switch (kind) {
    case 'workflow': {
      const workflow = own(known.workflows, id)
      return { schema: workflow?.input, output: surely(workflow ? workflowOutput(workflow, known, MAX_WORKFLOWS) : UNKNOWN) }
    }
    case 'agent': return { schema: own(known.agents, id)?.input, output: typeOf(own(known.agents, id)?.output) }
    // it is tested with a wrong input too, and then the step has to refuse it
    case 'rule': {
      const rule = own(known.rules, id)
      return { schema: rule && withoutLimits(rule.input), output: typeOf(rule?.output) }
    }
    case 'action': {
      const action = own(known.actions, id)
      return { schema: action && withoutLimits(withoutPerson(action.input)), output: typeOf(action?.output) }
    }
  }
}

/** What comes back from the part that a test tests. `unknown`: nobody can say it. */
export const outputOfTest = (test: PackageTest, known: Known): ExprType => sidesOfTest(test, known).output.type

/** A value that a test writes for one who receives it. */
interface Filled {
  path: PlacePath
  value: Json
  into: ObjectData
}

/** The forms that people fill in, also in the workflows that this one starts. The Runtime takes only what fits. */
function answersOfTest(test: PackageTest, known: Known): Filled[] {
  if (!test.answers?.some(({ value }) => value)) return []
  const forms = new Map<string, ObjectData[]>()
  // a rule alone is a run with one step, which has the name of its kind
  const alone = test.rule === undefined ? undefined : decidedByPerson(own(known.rules, test.rule))
  if (alone) forms.set('rule', [alone])
  for (const workflow of workflowsOf(known.workflows ?? {}, test.workflow ?? '').values()) {
    walkSteps(workflow, (step) => {
      const form = step.kind === 'ask' ? formShape(step.form) : step.kind === 'rule' ? decidedByPerson(own(known.rules, step.rule)) : step.kind === 'plan' && step.approval ? formShape(PLAN_FORM) : undefined
      if (form) forms.set(step.id, [...(forms.get(step.id) ?? []), form])
    })
  }
  return test.answers.flatMap(({ step, value }, index): Filled[] => {
    // when two workflows have a question of this name, nobody knows which of them is meant
    const [into, ...others] = forms.get(step) ?? []
    return into && others.length === 0 && value ? [{ path: ['answers', index, 'value'], value, into }] : []
  })
}
/** The person fills in the output of the rule. */
const decidedByPerson = (rule: Rule | undefined): ObjectData | undefined => (rule?.decided_by === undefined ? undefined : rule.output)

/** What events bring to the steps that wait for them, also in the workflows that this one starts. */
function eventsOfTest(test: PackageTest, known: Known): Filled[] {
  if (!test.events) return []
  const waits = new Map<string, Array<{ into: ObjectData; deadline: string }>>()
  for (const workflow of workflowsOf(known.workflows ?? {}, test.workflow ?? '').values()) {
    walkSteps(workflow, (step) => {
      if (step.kind === 'wait' && step.event !== undefined) waits.set(step.id, [...(waits.get(step.id) ?? []), { into: step.output ?? NOTHING_GIVEN, deadline: step.deadline! }])
    })
  }
  return test.events.flatMap(({ step, brings, after }, index): Filled[] => {
    // when two workflows wait at a step of this name, nobody knows which of them is meant
    const [wait, ...others] = waits.get(step) ?? []
    if (!wait || others.length > 0 || (brings === undefined && comesTooLate({ after }, wait.deadline))) return []
    return [{ path: ['events', index, 'brings'], value: brings ?? {}, into: wait.into }]
  })
}

const filledIn = ({ schema }: { schema: ObjectData | undefined }, test: PackageTest, known: Known): Filled[] => [...(schema ? [{ path: ['input'], value: test.input, into: schema }] : []), ...answersOfTest(test, known), ...eventsOfTest(test, known)]

/** The files that people give in a test: what stands where the one who receives it takes a file. */
export function filesOfTest(test: PackageTest, known: Known): Array<{ path: PlacePath; file: Json }> {
  const files = saidInTest(test).flatMap(({ files: sent }, index) => (sent ?? []).map((file, at): { path: PlacePath; file: Json } => ({ path: ['talk', index, 'files', at], file })))
  for (const { path, value, into } of filledIn(sidesOfTest(test, known), test, known)) withFilesAs(into, value, (file, at) => (files.push({ path: at, file }), file), path)
  return files
}

export function placesOfTest(test: PackageTest, known: Known): Place[] {
  const { schema, output } = sidesOfTest(test, known)
  const input = schema ? typeOfData(schema) : UNKNOWN
  const tested = test.action === undefined ? undefined : own(known.actions, test.action)
  return [
    // the Runtime puts the number of the file there, and that is a text. What is wrong with the file itself, the check says (`filesOfTest`)
    ...filledIn({ schema }, test, known).map(({ path, value, into }): Place => ({ form: 'value', path, value: withFilesAs(into, value, (file) => (typeof file === 'string' ? file : '')), types: {}, into, ...(tested && path[0] === 'input' && { byRuntime: personFieldsOf(tested.input) }) })),
    ...(test.expect.systems ?? []).flatMap((system, index): Place[] => {
      const read = own(known.reads, system.read)
      const path = ['expect', 'systems', index]
      return [
        ...(system.with ? [{ form: 'value' as const, path: [...path, 'with'], value: system.with, types: { input }, ...(read && { into: read.input }) }] : []),
        { form: 'expression', path: [...path, 'expect'], text: system.expect, types: { input, ...asOutput(outputOf(read)) }, result: CONDITION },
      ]
    }),
    // compared with what the ledger holds as it is written: every field counts that is named, and nothing has to be named
    ...(test.expect.actions ?? []).flatMap(({ action, with: only }, index): Place[] => {
      const entry = own(known.actions, action)
      return entry && only ? [{ form: 'value', path: ['expect', 'actions', index, 'with'], value: only, types: {}, into: withoutLimits(entry.input) }] : []
    }),
    ...(test.expect.output ?? []).map((text, index): Place => ({ form: 'expression', path: ['expect', 'output', index], text, types: { input, ...asOutput(output), knowsHidden: true }, result: CONDITION })),
    ...Object.entries(test.variants?.but ?? {}).flatMap(([id, { output: expected = [] }]) => expected.map((text, index): Place => ({ form: 'expression', path: ['variants', 'but', id, 'output', index], text, types: { input, ...asOutput(output) }, result: CONDITION }))),
    ...(test.expect.judges ?? []).flatMap(({ of }, index): Place[] => (of === undefined ? [] : [{ form: 'expression', path: ['expect', 'judges', index, 'of'], text: of, types: { input, ...typesOfJudged(test, output, known) }, result: ANYTHING, mayLack: true }])),
  ]
}

const ANYTHING = ['text', 'whole', 'decimal', 'money', 'boolean', 'date', 'time', 'list', 'object', 'unknown'] as const

/** What a test gives to a judge. An agent can write something in the middle of a workflow that never is in its output: `${steps.write.output.letter}`. */
function typesOfJudged(test: PackageTest, output: ExprField, known: Known): ExprTypes {
  const workflow = test.workflow === undefined ? undefined : own(known.workflows, test.workflow)
  return { ...asOutput(output), ...(workflow && { steps: new WorkflowPlaces(workflow, known, MAX_WORKFLOWS - 1).stepsAtEnd() }) }
}

/** What a judge looks at in this test, when the test itself does not say it. Null when nobody knows what the test gives. */
export function judgedPlace(of: string, test: PackageTest, known: Known): Place | null {
  const { schema, output } = sidesOfTest(test, known)
  return schema ? { form: 'expression', path: ['of'], text: of, types: { input: typeOfData(schema), ...typesOfJudged(test, output, known) }, result: ANYTHING, mayLack: true } : null
}
/** A judge of every test judges those whose output has what it looks at. */
export const canJudge = (of: string | undefined, test: PackageTest, known: Known): boolean => {
  const place = of === undefined ? null : judgedPlace(of, test, known)
  return place === null || checkPlace(place).errors.length === 0
}

/** One judge can judge tests whose outputs have other fields, so its place is right when it fits one of them. A test that names it is checked by itself. */
export function placesOfJudge({ id, of }: PackageJudge, known: Known): Place[] {
  if (of === undefined) return []
  const tests = Object.values(known.tests ?? {})
  const names = tests.filter(({ expect }) => expect.judges?.some(({ judge, of: own }) => judge === id && own === undefined))
  // what a test could be about, where no test is there yet
  const possible = (['workflow', 'agent'] as const).flatMap((kind) => Object.keys(known[`${kind}s`] ?? {}).map((id): PackageTest => ({ id, title: id, [kind]: id, input: {}, expect: {} })))
  const places = [...names, ...tests.filter((test) => ['workflow', 'agent'].includes(testedBy(test).kind)), ...possible].flatMap((test) => judgedPlace(of, test, known) ?? [])
  const fits = places.find((place) => checkPlace(place).errors.length === 0) ?? places[0]
  return fits ? [fits] : []
}

/** Every place of the package outside its rules, with its file. A rule is checked as a whole: `checkRule` of `../tables`. */
export function placesOf(pkg: AgentPackage, apps?: AppCatalogue): Array<Place & { file: string }> {
  const all: Array<Place & { file: string }> = []
  const add = <T>(part: PartName, items: Readonly<Record<string, T>>, find: (item: T) => Place[]) => {
    for (const [id, item] of Object.entries(items)) all.push(...find(item).map((place) => ({ ...place, file: filePath(part, id) })))
  }
  // one for all: what the workflows give is worked out once for it
  const known = apps ? { ...pkg, apps } : pkg
  add('workflows', pkg.workflows, (workflow) => placesOfWorkflow(workflow, known))
  add('agents', pkg.agents, placesOfAgent)
  add('reads', pkg.reads, placesOfRead)
  add('actions', pkg.actions, (action) => placesOfAction(action, pkg))
  add('tests', pkg.tests, (test) => placesOfTest(test, pkg))
  add('judges', pkg.judges, (judge) => placesOfJudge(judge, pkg))
  return all
}

// --- Checking ---------------------------------------------------------------------------------------------------------------------------

export type CheckedPlace =
  | { form: 'expression'; checked: CheckedExpression }
  | { form: 'template'; checked: CheckedTemplate }
  /** `type`: of what comes out of it. */
  | { form: 'value'; checked: CheckedValue; type: ExprType }

export interface PlaceCheck {
  /** The path in the file. Inside a value it goes on to the text that has the mistake. */
  errors: Array<ExprProblem & { path: PlacePath }>
  warnings: Array<ExprProblem & { path: PlacePath }>
  references: ExprReference[]
  /** What `evaluate`, `evaluateTemplate` or `evaluateValue` take. Null when there is an error. */
  checked: CheckedPlace | null
}

const wrongItem = (of: ExprType, items: ReadonlyArray<ExprType['kind']>): string => `An item of this list is ${sayType(of)}, and it has to be ${items.map((kind) => sayType({ kind } as ExprType)).join(' or ')}.`

export function checkPlace(place: Place): PlaceCheck {
  const at = (problems: readonly ExprProblem[]) => problems.map((problem) => ({ ...problem, path: place.path }))
  switch (place.form) {
    case 'expression': {
      const { errors: found, warnings: all, references, expression: read, type } = checkExpression(place.text, place.types, { result: place.result })
      const parsed = !place.opens && place.result.some((kind) => kind !== 'boolean') ? parseExpression(place.text) : null
      const opened = parsed?.ok ? whyNotOpened(parsed.expr) : null
      // where it stands is the mistake then, and not the type that nobody knows
      const errors = opened ? [opened] : found
      const expression = opened ? null : read
      const warnings = place.mayLack ? all.filter(({ code }) => code !== 'may_be_missing') : all
      if (type?.kind === 'money' && place.currency !== undefined && type.currency !== null && type.currency !== place.currency) {
        errors.push({ code: 'wrong_currency', message: `This amount is in ${type.currency}, and the limit counts ${place.currency}. Nothing is converted.`, from: 0, to: place.text.length })
      }
      if (place.into !== undefined && type && type.kind !== 'unknown') {
        const why = whyNotInto(type, place.into)
        const tooLong = why === null ? whyTooLong(type, place.into) : null
        if (why !== null) errors.push({ code: 'wrong_type', message: why, from: 0, to: place.text.length })
        if (tooLong !== null) warnings.push({ code: 'may_be_too_long', message: tooLong, from: 0, to: place.text.length })
      }
      if (place.isFile && type?.kind === 'text' && !type.isFile) errors.push({ code: 'wrong_type', message: 'This has to be a file, and it is a text. Take a field with "format: file" in its schema, or read the text with parse_csv.', from: 0, to: place.text.length })
      if (type?.kind === 'list' && place.items && type.of.kind !== 'unknown' && !place.items.includes(type.of.kind)) {
        errors.push({ code: 'wrong_type', message: wrongItem(type.of, place.items), from: 0, to: place.text.length })
      }
      if (type?.kind === 'list' && type.most !== undefined && place.most !== undefined && type.most > place.most) {
        warnings.push({ code: 'may_be_too_long', message: `This list can have ${type.most} items, and "max" is ${place.most}. A longer one stops the run. Write "maxItems: ${place.most}" in the schema where it comes from, or a larger "max".`, from: 0, to: place.text.length })
      }
      return { errors: at(errors), warnings: at(warnings), references, checked: expression && errors.length === 0 ? { form: 'expression', checked: expression } : null }
    }
    case 'template': {
      const { errors, warnings: all, references, template, type, mayBeMissing } = checkTemplate(place.text, place.types)
      const warnings = place.mayLack ? all.filter((warning) => warning !== mayBeMissing) : all
      if (template && type && !place.result.includes(type.kind)) {
        const needed = place.result.includes('list') ? `A text or a list of texts is needed here, and this is ${sayType(type)}.` : 'A text or a single value is needed here, not a list or an object. Use one of its fields.'
        errors.push({ code: 'wrong_type', message: needed, from: 0, to: place.text.length })
      }
      if (type?.kind === 'list' && place.items && type.of.kind !== 'unknown' && !place.items.includes(type.of.kind)) errors.push({ code: 'wrong_type', message: wrongItem(type.of, place.items), from: 0, to: place.text.length })
      return { errors: at(errors), warnings: at(warnings), references, checked: template && errors.length === 0 ? { form: 'template', checked: template } : null }
    }
    case 'value': {
      const { errors: wrong, warnings: all, references, value, type } = checkValue(place.value, place.types, place.into, place.leavesOut)
      const errors = wrong.map((problem) => {
        const [, of] = (problem.code === 'unknown_field' && problem.path.length === 1 && place.byRuntime?.find(([name]) => name === problem.path[0])) || []
        return of === undefined ? problem : { ...problem, message: saidByRuntime(String(problem.path[0]), of) }
      })
      const warnings = place.mayLack ? all.filter(({ code, path }) => code !== 'may_be_missing' || path.length > 0) : all
      const below = (problems: typeof errors) => problems.map((problem) => ({ ...problem, path: [...place.path, ...problem.path] }))
      return { errors: below(errors), warnings: below(warnings), references, checked: value ? { form: 'value', checked: value, type } : null }
    }
    case 'xml': {
      const { errors, warnings, references } = checkXml(place.text, place.types)
      return { errors: at(errors), warnings: at(warnings), references, checked: null }
    }
  }
}

export interface PackageExprProblem extends ExprProblem {
  severity: 'error' | 'warning'
  file: string
  path: PlacePath
  /** The id of another number of the map whose mistake this is. */
  because?: string
}

/**
 * What is wrong with the expressions, the texts with references, the rules and the queries of a package. `seen` gets every place with what
 * its check found, for who wants to look at the expressions too (PKG-4).
 */
export function checkExpressions(pkg: AgentPackage, seen?: (place: Place & { file: string }, check: PlaceCheck) => void, apps?: AppCatalogue): PackageExprProblem[] {
  const found: PackageExprProblem[] = []
  const add = (file: string, { errors, warnings }: Pick<PlaceCheck, 'errors' | 'warnings'>) => {
    found.push(...errors.map((problem) => ({ ...problem, severity: 'error' as const, file })), ...warnings.map((problem) => ({ ...problem, severity: 'warning' as const, file })))
  }
  for (const [id, rule] of Object.entries(pkg.rules)) add(filePath('rules', id), checkRule(rule))
  for (const [id, read] of Object.entries(pkg.reads)) {
    add(filePath('reads', id), checkDatabaseRead(read, pkg.connections))
    add(filePath('reads', id), checkHttpCall(read))
    add(filePath('reads', id), checkAddress(read))
    add(filePath('reads', id), checkFileCall(read, pkg.connections))
    add(filePath('reads', id), checkGitCall(read))
  }
  for (const [id, action] of Object.entries(pkg.actions)) {
    add(filePath('actions', id), checkHttpCall(action))
    add(filePath('actions', id), checkFileCall(action, pkg.connections))
    add(filePath('actions', id), checkGitCall(action))
  }
  found.push(...checkMeanings(pkg))
  for (const place of placesOf(pkg, apps)) {
    const check = checkPlace(place)
    seen?.(place, check)
    add(place.file, check)
  }
  return found
}
