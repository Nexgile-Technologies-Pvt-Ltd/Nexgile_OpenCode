/**
 * A business rule, an older workflow or a process of a user in words (DBR-9). Power Platform keeps them in XAML, as a list of
 * activities that hand each other their results in variables: one takes the value of a column, one makes a value, one
 * compares both, and a branch runs its steps when that is true. Here the variables are followed back to what is compared.
 * Browser-safe and free of Node imports.
 */
import { attributesOf, checkedXml, childOf, type XmlElement } from '../../xml-elements.ts'
import type { PowerNames } from './power-platform.ts'
import { alsoIf, small, type ExportObject } from './words.ts'

/** The comparisons, by their names in the platform's SDK (`ConditionOperator`). `null`: with nothing behind it. */
const OPERATORS: Readonly<Record<string, readonly [string, boolean]>> = {
  Equal: ['=', true], NotEqual: ['!=', true], GreaterThan: ['>', true], GreaterEqual: ['>=', true], LessThan: ['<', true], LessEqual: ['<=', true],
  Contains: ['contains', true], DoesNotContain: ['does not contain', true], Like: ['contains', true], NotLike: ['does not contain', true],
  BeginsWith: ['starts with', true], DoesNotBeginWith: ['does not start with', true], EndsWith: ['ends with', true], DoesNotEndWith: ['does not end with', true],
  Null: ['is empty', false], NotNull: ['is not empty', false], In: ['is one of', true], NotIn: ['is none of', true], On: ['is on', true], NotOn: ['is not on', true], OnOrAfter: ['is on or after', true], OnOrBefore: ['is on or before', true],
}
const CALCULATIONS: Readonly<Record<string, string>> = { Add: '+', Subtract: '-', Multiply: '*', Divide: '/' }

interface Steps {
  lines: string[]
  conditions: number
  /** The one condition with what it does and what is done otherwise, for a rule that has no other. */
  only: { asks: string; does: string[]; otherwise: string[] } | null
}

/** What stands in a variable: words, and the column that they are of, for the label of its value. */
interface Held {
  words: string
  column?: string
}

export function readXaml(text: string | undefined, of: { category: string; table: string; starts: string }, names: PowerNames): Partial<ExportObject> {
  const xml = text === undefined ? undefined : checkedXml(text)
  if (!xml || 'problem' in xml) return { more: ['Its definition is not in the package, or is damaged.'] }
  const walk = new XamlSteps(of.table, names)
  walk.run(bodyOf(xml.root), '', 0)
  const { steps } = walk
  const { only } = steps
  // a rule with one condition is said in one sentence, as people have set it
  if (steps.conditions === 1 && only && walk.outside === 0) {
    return {
      when: `${of.starts}${alsoIf(only.asks)}`,
      ...(only.does.length > 0 ? { then: only.does.map(goesOn).join('; ') } : { more: ['It does nothing.'] }),
      ...(only.does.length > 0 && only.otherwise.length > 0 ? { more: [`Otherwise: ${only.otherwise.map(goesOn).join('; ')}`] } : {}),
      message: walk.messages.join(' '),
    }
  }
  return {
    when: of.starts,
    ...(steps.lines.length === 0 ? { more: ['It has no steps that are read here.'] } : steps.conditions === 0 ? { then: 'the steps below run' } : {}),
    steps: steps.lines,
  }
}

/** A step inside a sentence: its first letter is small, but for the label of a column. */
const goesOn = (step: string): string => (/^(?:The|A|An|Another|Wait|It) /.test(step) ? small(step) : step)

/** The activities of a workflow: what is in its `Workflow` element. */
function bodyOf(root: XmlElement): XmlElement[] {
  const workflow = root.name === 'Workflow' ? root : find(root, 'Workflow')
  return (workflow ?? root).children
}
const find = (of: XmlElement, name: string): XmlElement | undefined => {
  for (const c of of.children) {
    const found = c.name === name ? c : find(c, name)
    if (found) return found
  }
  return undefined
}

/** Steps inside each other that are followed. */
const DEEP = 12

class XamlSteps {
  readonly steps: Steps = { lines: [], conditions: 0, only: null }
  readonly messages: string[] = []
  /** Steps outside of every condition. */
  outside = 0
  private readonly held = new Map<string, Held>()

  constructor(
    private readonly table: string,
    private readonly names: PowerNames,
  ) {}

  /** The steps in `activities`, from the number `above` on. Answers how many there were. */
  run(activities: readonly XmlElement[], above: string, depth: number): number {
    let n = 0
    const pad = '   '.repeat(depth)
    for (const activity of activities) {
      if (this.remember(activity)) continue
      const kind = kindOf(activity)
      if (kind === 'ConditionSequence') {
        for (const inner of partsOf(activity, 'Activities')) this.remember(inner)
        const branches = partsOf(activity, 'Activities').filter(a => kindOf(a) === 'ConditionBranch')
        if (branches.length === 0 || depth >= DEEP) continue
        const at = `${above}${++n}`
        const label = labelOf(activity)
        const wait = argumentOf(activity, 'Wait').toLowerCase() === 'true'
        this.steps.lines.push(`${pad}${at}. ${wait ? 'Wait' : 'Decision'}${label ? `: ${label}` : ''}`)
        const place = this.steps.lines.length
        const heads: string[] = []
        let k = 0
        for (const branch of branches) {
          const asks = this.held.get(variableOf(argumentOf(branch, 'Condition')))?.words ?? (argumentOf(branch, 'Condition') === 'True' ? '' : 'its condition holds')
          const [does, otherwise] = [stepsUnder(branch, 'Then'), stepsUnder(branch, 'Else')]
          const before = this.steps.conditions
          if (asks) this.steps.conditions++
          const [doesWords, doesCount] = this.block(does, `${at}.${++k}.`, depth + 1)
          heads.push(`${pad}   - ${asks ? `If ${asks}` : 'Otherwise'}: ${range(`${at}.${k}`, doesCount)}`)
          let otherWords: string[] = []
          if (otherwise.length > 0) {
            const [words, count] = this.block(otherwise, `${at}.${++k}.`, depth + 1)
            otherWords = words
            if (count > 0) heads.push(`${pad}   - Otherwise: ${range(`${at}.${k}`, count)}`)
          }
          if (asks && before === 0 && this.steps.conditions === 1) this.steps.only = { asks, does: doesWords, otherwise: otherWords }
          else if (!asks && this.steps.only) this.steps.only.otherwise.push(...doesWords)
        }
        this.steps.lines.splice(place, 0, ...heads)
        continue
      }
      const words = this.step(activity)
      if (words === null) {
        // a wrapper of steps, such as a sequence
        n += this.run(inside(activity), n === 0 ? above : above, depth)
        continue
      }
      n++
      if (depth === 0) this.outside++
      const waits = kind === 'Postpone'
      this.steps.lines.push(`${pad}${above}${n}. ${words}`)
      if (waits) this.steps.conditions++
    }
    return n
  }

  /** The steps of a branch: their words, and how many there are. */
  private block(activities: readonly XmlElement[], above: string, depth: number): [string[], number] {
    const from = this.steps.lines.length
    const n = this.run(activities, above, depth)
    return [this.steps.lines.slice(from).map(line => line.replace(/^ *\d[\d.]*\. /, '')), n]
  }

  /** Keeps what an activity puts into a variable; false for one that does something. */
  private remember(activity: XmlElement): boolean {
    const own = attributesOf(activity)
    const kind = kindOf(activity)
    if (kind === 'GetEntityProperty') {
      const column = own.get('Attribute') ?? ''
      const table = own.get('EntityName') ?? this.table
      const other = table && table !== this.table ? ` of ${this.names.table(table)}` : ''
      this.held.set(variableOf(own.get('Value') ?? ''), { words: `${this.names.column(table, column)}${other}`, column: `${table}.${column}` })
      return true
    }
    if (kind === 'EvaluateExpression') {
      const operator = argumentOf(activity, 'ExpressionOperator')
      const parameters = listOf(argumentOf(activity, 'Parameters'))
      // `CreateCrmType` makes a value of a type: its type, the value, and sometimes the type once more
      const words = operator === 'CreateCrmType' ? this.literal(parameters[1] ?? '') : parameters.map(p => this.word(p)).join(` ${CALCULATIONS[operator] ?? small(operator)} `)
      this.held.set(variableOf(argumentOf(activity, 'Result')), { words })
      return true
    }
    if (kind === 'EvaluateCondition') {
      const operand = this.held.get(variableOf(argumentOf(activity, 'Operand')))
      const [sign, more] = OPERATORS[argumentOf(activity, 'ConditionOperator')] ?? [small(argumentOf(activity, 'ConditionOperator')), true]
      const [table = '', column = ''] = operand?.column?.split('.') ?? []
      const values = listOf(argumentOf(activity, 'Parameters')).map(p => {
        const word = this.word(p)
        const label = this.names.value(table, column, word.replace(/^"|"$/g, ''))
        return label ? `${word.replace(/^"|"$/g, '')} ("${label}")` : word
      })
      this.held.set(variableOf(argumentOf(activity, 'Result')), { words: `${operand?.words ?? 'a value'} ${sign}${more && values.length > 0 ? ` ${values.join(', ')}` : ''}` })
      return true
    }
    if (kind === 'EvaluateLogicalCondition') {
      const sides = ['LeftOperand', 'RightOperand'].map(name => this.held.get(variableOf(argumentOf(activity, name)))?.words ?? 'a condition')
      const word = argumentOf(activity, 'LogicalOperator').toLowerCase() || 'and'
      const other = word === 'and' ? ' or ' : ' and '
      this.held.set(variableOf(argumentOf(activity, 'Result')), { words: sides.map(s => (s.includes(other) ? `(${s})` : s)).join(` ${word} `) })
      return true
    }
    return false
  }

  private word(text: string): string {
    return this.held.get(variableOf(text))?.words ?? this.literal(text)
  }

  private literal(text: string): string {
    const plain = text.trim().replace(/^"([^]*)"$/, '$1').replace(/""/g, '"')
    return /^-?[\d.]+$/.test(plain) ? plain : /^(?:true|false)$/i.test(plain) ? plain.toLowerCase() : `"${plain}"`
  }

  /** What an activity does, or null for one that only holds others. */
  private step(activity: XmlElement): string | null {
    const own = attributesOf(activity)
    const kind = kindOf(activity)
    const column = this.names.column(this.table, own.get('ControlId') ?? own.get('Attribute') ?? '')
    const label = labelOf(activity)
    switch (kind) {
      case 'SetFieldRequiredLevel':
        return `${column} ${/required/i.test(own.get('RequiredLevel') ?? '') ? 'must be filled in' : /recommended/i.test(own.get('RequiredLevel') ?? '') ? 'should be filled in' : 'may be left empty'}`
      case 'SetVisibility':
        return `${column} is ${own.get('IsVisible')?.toLowerCase() === 'false' ? 'hidden' : 'shown'}`
      case 'SetDisplayMode':
        return `${column} ${own.get('IsReadOnly')?.toLowerCase() === 'false' ? 'can be changed' : 'cannot be changed'}`
      case 'SetMessage': {
        const texts = [...descriptions(activity)]
        this.messages.push(...texts)
        return `The value of ${column} is refused${texts.length > 0 ? `, with the message "${texts.join(' ')}"` : ''}`
      }
      case 'SetEntityProperty':
        return `${column} is set to ${this.word(own.get('Value') ?? argumentOf(activity, 'Value'))}`
      case 'SetDefaultValue':
        return `A new row starts with ${column} = ${this.word(own.get('Value') ?? '')}`
      case 'SetState':
        return `The state of the row is changed${label ? ` (${label})` : ''}`
      case 'CreateEntity':
        return `A row of ${this.names.table(own.get('EntityName') ?? '')} is added`
      case 'UpdateEntity':
        return `The row of ${this.names.table(own.get('EntityName') ?? '')} is saved`
      case 'AssignEntity':
        return `The row is given to somebody else${label ? ` (${label})` : ''}`
      case 'SendEmail':
      case 'SendEmailFromTemplate':
        return `An e-mail is sent${label ? ` (${label})` : ''}`
      case 'StartChildWorkflow':
        return `Another workflow starts${label ? ` (${label})` : ''}`
      case 'TerminateWorkflow': {
        const reason = attributesOf(activity).get('Reason') ?? ''
        const words = this.held.get(variableOf(reason))?.words ?? (reason.startsWith('[') ? '' : reason && `"${reason}"`)
        return `The workflow stops, and what was changed is not saved${words ? `, with the message ${words}` : ''}`
      }
      case 'StopWorkflow':
        return 'The workflow stops'
      case 'Postpone':
        return `Wait${label ? `: ${label}` : ''}`
      default:
        // an activity that a program brings, or one that is not known here
        return activity.name === 'ActivityReference' && !HOLDERS.has(kind) ? `${label || kind || 'A step'} [${kind ? 'a step of its own program' : 'not read here'}]` : null
    }
  }
}

/** Activities that only hold others. */
const HOLDERS: ReadonlySet<string> = new Set(['Composite', 'ConditionBranch', 'ConditionSequence', 'StageRelationshipCollectionComposite', 'StageComposite', 'StepComposite', 'EntityComposite'])

/** `Microsoft.Crm.Workflow.Activities.ConditionSequence, Microsoft.Crm.Workflow, …` as `ConditionSequence`; else the element's own name. */
function kindOf(activity: XmlElement): string {
  const assembly = attributesOf(activity).get('AssemblyQualifiedName')
  if (assembly === undefined) return activity.name
  const type = assembly.split(',')[0]!.trim()
  return type.slice(type.lastIndexOf('.') + 1)
}

/** The activities of the property `name` of an activity. */
function partsOf(activity: XmlElement, name: string): XmlElement[] {
  const all = childOf(activity, `${activity.name}.Properties`)?.children ?? []
  return all.filter(c => attributesOf(c).get('Key') === name).flatMap(c => (c.name === 'Collection' ? c.children : [c]))
}

/** The steps that a branch runs, without what only holds them. */
function stepsUnder(branch: XmlElement, name: 'Then' | 'Else'): XmlElement[] {
  return partsOf(branch, name).flatMap(part => (part.name === 'Null' ? [] : HOLDERS.has(kindOf(part)) ? partsOf(part, 'Activities') : [part]))
}

/** What an activity that is no step holds. */
const inside = (of: XmlElement): XmlElement[] => [...partsOf(of, 'Activities'), ...of.children.filter(c => !c.name.includes('.') && !/^(?:Variable|Collection|InArgument|OutArgument)$/.test(c.name))]

/** The text of an argument: in an element of its own with the key `name`, or as an attribute. */
function argumentOf(activity: XmlElement, name: string): string {
  const own = attributesOf(activity).get(name)
  if (own !== undefined) return own
  const all = childOf(activity, `${activity.name}.Arguments`)?.children ?? activity.children
  return all.find(c => attributesOf(c).get('Key') === name)?.text ?? ''
}

/** `[ConditionBranchStep2_1]` names a variable. */
const variableOf = (text: string): string => text.trim().replace(/^\[([^]*)\]$/, '$1').trim()

/** `[New Object() { WorkflowPropertyType.Money, "10000", "Money" }]` as its parts. */
function listOf(text: string): string[] {
  const inner = /\{([^]*)\}/.exec(text)?.[1]
  if (inner === undefined) return text.trim() ? [text] : []
  return (inner.match(/"(?:[^"]|"")*"|[^,"]+/g) ?? []).map(p => p.trim()).filter(Boolean)
}

/** `ConditionStep1: Above the limit` as `Above the limit`. */
const labelOf = (activity: XmlElement): string => /^\w*Step\w*\s*:\s*([^]+)$/.exec(attributesOf(activity).get('DisplayName') ?? '')?.[1]?.trim() ?? ''

/** The texts that a step shows, in English or in the first language. */
function descriptions(of: XmlElement): Set<string> {
  const labels: Array<Map<string, string>> = []
  const walk = (e: XmlElement): void => {
    for (const c of e.children) {
      if (c.name === 'StepLabel' || attributesOf(c).has('Description')) labels.push(attributesOf(c))
      walk(c)
    }
  }
  walk(of)
  const english = labels.filter(l => l.get('LanguageCode') === '1033')
  return new Set((english.length > 0 ? english : labels.slice(0, 1)).map(l => l.get('Description') ?? '').filter(Boolean))
}

const range = (at: string, n: number): string => (n === 0 ? 'nothing more' : n === 1 ? `step ${at}.1` : `steps ${at}.1 to ${at}.${n}`)
