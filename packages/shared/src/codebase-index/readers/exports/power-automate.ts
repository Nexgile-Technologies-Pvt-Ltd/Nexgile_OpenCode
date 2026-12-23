/**
 * A cloud flow of Power Automate in words (DBR-9). It is kept in the workflow definition language of Azure Logic Apps: a
 * trigger, and actions that say what they run after, some with actions inside. Browser-safe and free of Node imports.
 */
import type { PowerNames } from './power-platform.ts'
import { alsoIf, small, type ExportObject } from './words.ts'

type Json = Record<string, unknown>
const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v)
const objectAt = (of: unknown, ...path: string[]): Json => path.reduce<Json>((at, name) => (isObject(at[name]) ? at[name] : {}), isObject(of) ? of : {})
const textAt = (of: Json, name: string): string => (typeof of[name] === 'string' ? of[name] : typeof of[name] === 'number' || typeof of[name] === 'boolean' ? String(of[name]) : '')

const VALUE_CHARS = 300
const VALUES_MAX = 12
const DEEP = 12
/** Steps of one flow. */
const STEPS_MAX = 2_000

/** What a value is worked out from is not shown when it can hold a key or a person. */
const HIDDEN_RE = /^(?:authentication|headers|host|retryPolicy|cookie|x-ms-|.*(?:password|secret|token|apikey|api_key|assignedto|assigned_to|requestor|\bto\b|\bcc\b|\bbcc\b|from$|mailbox|recipient|userprincipal|upn))/i

export function readCloudFlow(text: string | undefined, names: PowerNames): Partial<ExportObject> | null {
  let definition: Json
  try {
    definition = objectAt(JSON.parse(text ?? ''), 'properties', 'definition')
  } catch {
    return { more: ['Its definition is not in the package, or is damaged.'] }
  }
  const [trigger] = Object.entries(objectAt(definition, 'triggers'))
  const flow = new CloudFlow(names)
  const { starts, asks } = flow.trigger(trigger?.[0] ?? '', isObject(trigger?.[1]) ? trigger[1] : {})
  flow.steps(objectAt(definition, 'actions'), '', 0)
  const isRule = asks !== '' || flow.conditions === 0
  return {
    when: `${starts}${alsoIf(asks)}`,
    ...(flow.lines.length > 0 ? (isRule ? { then: 'the steps below run' } : {}) : { more: ['It has no steps.'] }),
    steps: flow.lines,
  }
}

/** What a trigger of Dataverse waits for, by the number of its message. */
const MESSAGES: Readonly<Record<string, string>> = { 1: 'added', 2: 'deleted', 3: 'changed', 4: 'added or changed', 5: 'added or deleted', 6: 'changed or deleted', 7: 'added, changed or deleted' }
const SIGNS: Readonly<Record<string, string>> = { equals: '=', greater: '>', greaterorequals: '>=', less: '<', lessorequals: '<=', contains: 'contains', startswith: 'starts with', endswith: 'ends with' }
const NOT_SIGNS: Readonly<Record<string, string>> = { '=': '!=', '>': '<=', '>=': '<', '<': '>=', '<=': '>', contains: 'does not contain', 'starts with': 'does not start with', 'ends with': 'does not end with' }
/** Conditions one behind the other; one that joins its own by the other word is put between brackets. */
const joinedBy = (parts: string[], word: 'and' | 'or'): string => (parts.length > 1 ? parts.map(p => (p.includes(word === 'and' ? ' or ' : ' and ') ? `(${p})` : p)).join(` ${word} `) : (parts[0] ?? ''))

class CloudFlow {
  readonly lines: string[] = []
  conditions = 0
  private count = 0
  /** The table that the trigger is about. */
  private table = ''

  constructor(private readonly names: PowerNames) {}

  trigger(name: string, of: Json): { starts: string; asks: string } {
    const type = textAt(of, 'type').toLowerCase()
    const inputs = objectAt(of, 'inputs')
    const parameters = objectAt(inputs, 'parameters')
    this.table = textAt(parameters, 'subscriptionRequest/entityname')
    const own = Array.isArray(of.conditions) ? of.conditions.map(c => this.asked(isObject(c) ? c.expression : c)) : []
    const filter = textAt(parameters, 'subscriptionRequest/filterexpression')
    const asks = joinedBy([...(filter ? [this.filter(filter)] : []), ...own], 'and')
    const watched = textAt(parameters, 'subscriptionRequest/filteringattributes').split(',').map(c => c.trim()).filter(Boolean)
    const label = name.replace(/_/g, ' ')
    if (this.table) {
      const message = MESSAGES[textAt(parameters, 'subscriptionRequest/message')] ?? 'changed'
      return { starts: `a row of ${this.names.table(this.table)} is ${message}${watched.length > 0 ? ` (only when ${watched.map(c => this.names.column(this.table, c)).join(', ')} changes)` : ''}`, asks }
    }
    if (type === 'recurrence') {
      const often = objectAt(of, 'recurrence')
      const [n, unit] = [Number(textAt(often, 'interval') || '1'), textAt(often, 'frequency').toLowerCase()]
      return { starts: `it is time: every ${n > 1 ? `${n} ${unit}s` : unit}`, asks }
    }
    if (type === 'request') return { starts: /button/i.test(textAt(of, 'kind')) ? 'somebody presses its button' : 'an app, a program or another flow starts it', asks }
    const operation = textAt(objectAt(inputs, 'host'), 'operationId')
    return { starts: `this happens: ${label || 'nothing that is said'}${operation ? `, ${wordsOf(operation)}${this.connector(inputs)}` : ''}`, asks }
  }

  private connector(inputs: Json): string {
    const id = textAt(objectAt(inputs, 'host'), 'connectionName') || textAt(objectAt(inputs, 'host'), 'apiId')
    const name = id.slice(id.lastIndexOf('/') + 1).replace(/^shared_/, '').replace(/_\d+$/, '')
    return name ? ` (${name === 'commondataserviceforapps' ? 'Dataverse' : name})` : ''
  }

  /** The actions in the order in which they run. */
  steps(actions: Json, above: string, depth: number): number {
    const pad = '   '.repeat(depth)
    const order = inOrder(actions)
    order.forEach(([name, action], i) => {
      if (++this.count > STEPS_MAX) {
        if (this.count === STEPS_MAX + 1) this.lines.push(`${pad}More steps follow, which are not shown.`)
        return
      }
      const at = `${above}${i + 1}`
      const label = name.replace(/_/g, ' ')
      const type = textAt(action, 'type').toLowerCase()
      const inputs = objectAt(action, 'inputs')
      const after = Object.entries(objectAt(action, 'runAfter')).flatMap(([other, states]) => {
        const failed = Array.isArray(states) ? states.filter(s => s !== 'Succeeded').map(s => ({ Failed: 'failed', TimedOut: 'took too long', Skipped: 'was left out' })[String(s)] ?? String(s)) : []
        return failed.length > 0 ? [`"${other.replace(/_/g, ' ')}" ${[...(Array.isArray(states) && states.includes('Succeeded') ? ['is done'] : []), ...failed].join(' or ')}`] : []
      })
      const only = after.length > 0 ? ` (only when ${after.join(' and ')})` : ''
      const below = (of: unknown): Json => (depth < DEEP ? objectAt(of, 'actions') : {})
      const note = textAt(action, 'description')
      if (type === 'if') {
        const [yes, no] = [below(action), below(objectAt(action, 'else'))]
        this.conditions++
        this.lines.push(`${pad}${at}. Decision: ${label}${only}`, `${pad}   - If ${this.asked(action.expression)}: ${range(`${at}.1`, yes)}`)
        if (Object.keys(no).length > 0) this.lines.push(`${pad}   - Otherwise: ${range(`${at}.2`, no)}`)
        this.steps(yes, `${at}.1.`, depth + 1)
        this.steps(no, `${at}.2.`, depth + 1)
      } else if (type === 'switch') {
        const cases = Object.values(objectAt(action, 'cases')).filter(isObject)
        const asked = this.value(action.expression)
        this.lines.push(`${pad}${at}. Decision: ${label}${only}`)
        cases.forEach((c, k) => {
          this.conditions++
          this.lines.push(`${pad}   - If ${asked} = ${this.choice(action.expression, c.case)}: ${range(`${at}.${k + 1}`, below(c))}`)
        })
        const other = below(objectAt(action, 'default'))
        if (Object.keys(other).length > 0) this.lines.push(`${pad}   - Otherwise: ${range(`${at}.${cases.length + 1}`, other)}`)
        cases.forEach((c, k) => this.steps(below(c), `${at}.${k + 1}.`, depth + 1))
        this.steps(other, `${at}.${cases.length + 1}.`, depth + 1)
      } else if (type === 'until') {
        const limit = objectAt(action, 'limit')
        const most = [textAt(limit, 'count') && `${textAt(limit, 'count')} times`, textAt(limit, 'timeout')].filter(Boolean).join(' or ')
        this.conditions++
        this.lines.push(`${pad}${at}. Repeat until ${this.asked(action.expression)}${most ? `, at most ${most}` : ''}: ${range(at, below(action))}`)
        this.steps(below(action), `${at}.`, depth + 1)
      } else if (type === 'foreach') {
        this.lines.push(`${pad}${at}. For each of ${this.value(action.foreach)}: ${range(at, below(action))}${only}`)
        this.steps(below(action), `${at}.`, depth + 1)
      } else if (type === 'scope') {
        this.lines.push(`${pad}${at}. ${label}: ${range(at, below(action))}${only}`)
        this.steps(below(action), `${at}.`, depth + 1)
      } else if (type === 'wait') {
        const [interval, until] = [objectAt(inputs, 'interval'), objectAt(inputs, 'until')]
        const count = this.value(interval.count)
        this.conditions++
        this.lines.push(`${pad}${at}. Wait: ${label}, ${textAt(until, 'timestamp') ? `until ${this.value(until.timestamp)}` : `for ${count} ${textAt(interval, 'unit').toLowerCase()}${count === '1' ? '' : 's'}`}${only}`)
      } else this.lines.push(`${pad}${at}. ${this.action(label, type, inputs, action)}${only}`, ...this.given(type, inputs).map(line => `${pad}   ${line}`))
      if (note) this.lines.push(`${pad}   Note: ${note}`)
    })
    return order.length
  }

  private action(label: string, type: string, inputs: Json, action: Json): string {
    const operation = textAt(objectAt(inputs, 'host'), 'operationId')
    switch (type) {
      case 'initializevariable':
      case 'setvariable':
      case 'incrementvariable':
      case 'decrementvariable':
      case 'appendtoarrayvariable':
      case 'appendtostringvariable': {
        const [variable] = Array.isArray(inputs.variables) ? inputs.variables.filter(isObject) : [inputs]
        const [name, value] = [textAt(variable ?? {}, 'name'), this.value(variable?.value)]
        const does = type.startsWith('increment') ? `goes up by ${value}` : type.startsWith('decrement') ? `goes down by ${value}` : type.startsWith('append') ? `gets ${value} more` : `is ${value}`
        return `${label}: the variable ${name} ${does}`
      }
      case 'compose':
        return `${label}: ${this.value(action.inputs)}`
      case 'query':
        return `${label}: of ${this.value(inputs.from)} only those where ${this.asked(inputs.where)}`
      case 'terminate': {
        const message = textAt(objectAt(inputs, 'runError'), 'message')
        return `${label}: the flow ends as ${textAt(inputs, 'runStatus').toLowerCase() || 'done'}${message ? `, with the message "${this.pieces(message)}"` : ''}`
      }
      case 'http':
        // an address can hold a key behind the question mark
        return `${label}: ${textAt(inputs, 'method')} ${textAt(inputs, 'uri').replace(/\?(?!\[).*$/, '')}`
      case 'response':
        return `${label}: it answers${textAt(inputs, 'statusCode') ? ` with ${textAt(inputs, 'statusCode')}` : ''}`
      case 'workflow':
        return `${label}: another flow runs`
      default:
        return `${label}${operation ? `: ${wordsOf(operation)}${this.connector(inputs)}` : type ? ` [${small(wordsOf(type))}]` : ''}`
    }
  }

  /** What an action is given, without keys and people. */
  private given(type: string, inputs: Json): string[] {
    if (['initializevariable', 'setvariable', 'incrementvariable', 'decrementvariable', 'appendtoarrayvariable', 'appendtostringvariable', 'compose', 'query', 'terminate', 'http', 'response', 'parsejson'].includes(type)) return []
    const parameters = objectAt(inputs, 'parameters')
    const table = textAt(parameters, 'entityName')
    const out: string[] = []
    for (const [name, value] of Object.entries(parameters)) {
      const short = name.slice(name.lastIndexOf('/') + 1)
      if (HIDDEN_RE.test(short)) {
        if (/assignedto|\bto\b|recipient/i.test(short)) out.push(`${short}: named persons`)
        continue
      }
      if (name === 'entityName') out.push(`table: ${this.names.table(singular(table, this.names))}`)
      else if (name.startsWith('item/') && !isObject(value)) out.push(`${this.names.column('', short)} is set to ${this.choice(`@x?['body/${short}']`, value)}`)
      else if (/^\$?filter$/i.test(short) && typeof value === 'string') out.push(`only where ${this.filter(value)}`)
      else if (value !== '' && value !== null) out.push(`${short}: ${this.value(value)}`)
      if (out.length >= VALUES_MAX) break
    }
    return out
  }

  // ── conditions ──

  /** A condition: a tree of `and`, `or`, `not` and comparisons, or an expression of one of them. */
  asked(expression: unknown): string {
    if (typeof expression === 'string') return this.call(expression.replace(/^@(?!@)/, '').replace(/^\{([^]*)\}$/, '$1')) ?? this.value(expression)
    if (!isObject(expression)) return 'always'
    const [name, sides] = Object.entries(expression)[0] ?? []
    if (!name) return 'always'
    return this.comparison(name, Array.isArray(sides) ? sides : [sides], side => (isObject(side) ? this.asked(side) : null))
  }

  private comparison(name: string, sides: readonly unknown[], inner: (side: unknown) => string | null): string {
    const key = name.toLowerCase()
    if (key === 'and' || key === 'or') return joinedBy(sides.map(s => inner(s) ?? this.asked(s)), key) || 'always'
    if (key === 'not') {
      const said = inner(sides[0]) ?? this.asked(sides[0])
      const simple = / (?:and|or) /.test(said) ? null : / (=|>=|<=|>|<|contains|starts with|ends with) /.exec(said)
      return simple && NOT_SIGNS[simple[1]!] ? said.replace(simple[0], ` ${NOT_SIGNS[simple[1]!]} `) : / is empty$/.test(said) ? said.replace(/ is empty$/, ' is not empty') : `not (${said})`
    }
    const sign = SIGNS[key]
    if (key === 'empty') return `${this.value(sides[0])} is empty`
    if (!sign) return `${name}(${sides.map(s => this.value(s)).join(', ')})`
    const [left, right] = sides
    return `${this.value(left)} ${sign} ${this.choice(left, right)}`
  }

  /** `equals(triggerOutputs()?['body/cr1a2_state'], 2)`: the comparison that an expression is; null for any other. */
  private call(text: string): string | null {
    const at = /^\s*([a-z]\w*)\s*\(([^]*)\)\s*$/i.exec(text)
    if (!at || !(SIGNS[at[1]!.toLowerCase()] || /^(?:and|or|not|empty)$/i.test(at[1]!))) return null
    const sides = argumentsOf(at[2]!)
    if (!sides) return null
    return this.comparison(at[1]!, sides.map(s => literal(s)), side => (typeof side === 'string' && side.startsWith('@') ? this.call(side.slice(1)) : null))
  }

  /** A filter of OData as it is, with the names of its columns. */
  private filter(text: string): string {
    return this.pieces(text)
      .replace(/\b([a-z][a-z0-9]*_[a-z0-9_]+)\b(?!\()/g, name => this.names.column('', name))
      .replace(/ (eq|ne|gt|ge|lt|le) /g, (_, sign: string) => ` ${({ eq: '=', ne: '!=', gt: '>', ge: '>=', lt: '<', le: '<=' } as Record<string, string>)[sign]} `)
  }

  // ── values ──

  /** The label of a value of a choice, when what it is compared with is a column of one. */
  private choice(column: unknown, value: unknown): string {
    const name = typeof column === 'string' ? /\[['"](?:body\/)?([\w.@]+)['"]\]\s*\}?$/.exec(column)?.[1] : undefined
    const label = name && (typeof value === 'number' || typeof value === 'string') ? (this.names.value(this.table, name, String(value)) ?? this.names.value('', name, String(value))) : undefined
    return label ? `${value} ("${label}")` : typeof value === 'string' && !value.startsWith('@') && !/^-?[\d.]+$/.test(value) ? `"${this.value(value)}"` : this.value(value)
  }

  value(of: unknown): string {
    if (of === null || of === undefined) return 'nothing'
    if (typeof of === 'number' || typeof of === 'boolean') return String(of)
    const text = typeof of === 'string' ? this.pieces(of) : JSON.stringify(of, (key, v: unknown) => (key && HIDDEN_RE.test(key) ? undefined : v)).replace(/@\{?((?:[^"\\]|\\.)*?)\}?(?=")/g, (_, e: string) => this.expression(e))
    return text.length > VALUE_CHARS ? `${text.slice(0, VALUE_CHARS)}…` : text
  }

  /** A text with expressions in it: `Request @{triggerOutputs()?['body/cr1a2_name']} waits`. */
  private pieces(text: string): string {
    if (/^@(?![@{])/.test(text)) return this.expression(text.slice(1))
    return text.replace(/@\{([^{}]*)\}/g, (_, e: string) => this.expression(e)).replace(/<[a-z/][^>]*>/gi, ' ').replace(/^@@/, '@')
  }

  /** An expression as people say it, where it only takes one value from the trigger or from a step. */
  private expression(text: string): string {
    return text
      .trim()
      .replace(/(?:triggerOutputs\(\)|triggerBody\(\))((?:\??\[['"][^'"\]]+['"]\])+)/g, (_, path: string) => this.taken(path, this.table, ''))
      .replace(/(?:outputs|body|items|actionOutputs)\(['"]([^'"]+)['"]\)((?:\??\[['"][^'"\]]+['"]\])+)/g, (_, step: string, path: string) => this.taken(path, '', ` of "${step.replace(/_/g, ' ')}"`))
      .replace(/variables\(['"]([^'"]+)['"]\)/g, (_, name: string) => `the variable ${name}`)
      .replace(/parameters\(['"]([^'"]+)['"]\)/g, (_, name: string) => `the setting ${name}`)
  }

  private taken(path: string, table: string, of: string): string {
    const parts = [...path.matchAll(/\[['"]([^'"\]]+)['"]\]/g)].flatMap(([, part = '']) => part.split('/')).filter(p => p !== 'body' && p !== 'value')
    const name = parts.join('/')
    return `${name ? this.names.column(table, name) : 'the result'}${of}`
  }
}

/** Where actions inside a step are. */
const range = (at: string, actions: Json): string => {
  const n = Object.keys(actions).length
  return n === 0 ? 'nothing more' : n === 1 ? `step ${at}.1` : `steps ${at}.1 to ${at}.${n}`
}

/** `StartAndWaitForAnApproval` as `start and wait for an approval`. */
const wordsOf = (name: string): string => name.replace(/_/g, ' ').replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase()

/** The Web API names tables in the plural (`cr1a2_purchaserequests`): the one of the solution that it is. */
function singular(name: string, names: PowerNames): string {
  const forms = [name, name.replace(/s$/, ''), name.replace(/es$/, ''), name.replace(/ies$/, 'y')]
  return forms.find(form => names.table(form) !== form.toLowerCase()) ?? name
}

/** The actions, each behind those it runs after. */
function inOrder(actions: Json): Array<[string, Json]> {
  const left = Object.entries(actions).filter((e): e is [string, Json] => isObject(e[1]))
  const out: Array<[string, Json]> = []
  const done = new Set<string>()
  const names = new Set(left.map(([name]) => name))
  while (left.length > 0) {
    const at = Math.max(0, left.findIndex(([, a]) => Object.keys(objectAt(a, 'runAfter')).every(n => done.has(n) || !names.has(n))))
    const [next] = left.splice(at, 1)
    done.add(next![0])
    out.push(next!)
  }
  return out
}

/** The arguments of a call, by the commas between them; null when its brackets do not fit together. */
function argumentsOf(text: string): string[] | null {
  const out: string[] = []
  let [depth, from] = [0, 0]
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!
    if (c === "'") {
      i = text.indexOf("'", i + 1)
      if (i < 0) return null
    } else if (c === '(' || c === '[') depth++
    else if (c === ')' || c === ']') depth--
    else if (c === ',' && depth === 0) {
      out.push(text.slice(from, i).trim())
      from = i + 1
    }
    if (depth < 0) return null
  }
  if (depth !== 0) return null
  return [...out, text.slice(from).trim()].filter(Boolean)
}

/** What an argument is: a number, a text, or an expression of its own. */
const literal = (text: string): unknown => (/^-?\d+(?:\.\d+)?$/.test(text) ? Number(text) : /^'[^]*'$/.test(text) ? text.slice(1, -1).replace(/''/g, "'") : /^(?:true|false)$/i.test(text) ? text.toLowerCase() === 'true' : `@${text}`)
