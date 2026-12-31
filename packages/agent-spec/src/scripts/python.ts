/** Reads a script in Python 3.12. The grammar is the one of the editor in Studio (Lezer), which is more patient than Python: what it lets pass and Python does not is looked for here. */
import { parser } from '@lezer/python'
import { DEEPEST, type FunctionName, type NamedValues, unread, type RunFunction, type ScriptProblem, type ScriptReading, type UsedField, type Written } from './reading.ts'

type Tree = ReturnType<typeof parser.parse>
type Node = Tree['topNode']

const childrenOf = (node: Node): Node[] => {
  const all: Node[] = []
  for (let child = node.firstChild; child; child = child.nextSibling) all.push(child)
  return all
}
const isStatement = ({ name }: Node): boolean => /(?:Statement|Definition)$/.test(name) || name === 'StatementGroup'
/** The functions and classes with a body of their own. */
const isInside = (name: string): boolean => name === 'FunctionDefinition' || name === 'LambdaExpression' || name === 'ClassDefinition'

export function readPython(script: string, name: FunctionName): ScriptReading {
  // blanks behind the last line are nothing for Python, and the grammar begins a line with them
  const text = script.trimEnd()
  const read = treeOf(text)
  if ('problem' in read) return unread(read.problem)
  const { tree } = read
  const word = (node: Node | null | undefined): string => (node ? text.slice(node.from, node.to) : '')
  const top = childrenOf(tree.topNode)
  const functionOf = (node: Node): Node => (node.name === 'DecoratedStatement' ? (node.lastChild ?? node) : node)
  const found = top.map(functionOf).filter((node) => node.name === 'FunctionDefinition' && word(node.getChild('VariableName')) === name).at(-1)
  const given = top.find((node) => node.name === 'AssignStatement' && word(node.firstChild) === name)
  const run: RunFunction | null = found ? runOf(found, text) : given ? { at: given.from, takesOne: null, results: [], givesNothing: false, isGenerator: false, named: null } : null
  return { problem: null, imports: importsOf(tree, text), run, uses: found ? usesOf(found, text) : [] }
}

const strict = parser.configure({ strict: true })
/** So far behind the first mistake the patient grammar looks. It is slow there, and a file of nothing but mistakes would take seconds. */
const BEHIND = 4_000

function treeOf(text: string): { tree: Tree } | { problem: ScriptProblem } {
  // what is read has the same length as the text, so each place in it is one in the text
  const readable = withPlainTargets(text)
  let first: Tree | null = null
  try {
    first = strict.parse(readable)
  } catch (error) {
    const at = Number(/ (\d+)$/.exec((error as Error).message)?.[1] ?? text.length)
    const line = text.indexOf('\n', at + BEHIND)
    const end = Math.min(line < 0 ? text.length : line, at + 2 * BEHIND)
    const near = end === text.length ? null : problemIn(parser.parse(readable.slice(0, end)), text)
    if (near && near.at < at + BEHIND / 2) return { problem: near }
  }
  const tree = first ?? parser.parse(readable)
  const problem = problemIn(tree, text)
  return problem ? { problem } : { tree }
}

/** The grammar knows only a plain name behind "as": `with open_both() as (a, b):` is read with a name in its place. */
const withPlainTargets = (text: string): string =>
  text.replace(/^[ \t]*(?:async[ \t]+)?with\b.*$/gm, (line) => line.replace(/(\bas[ \t]*)(\([^()\n]*\)|\[[^[\]\n]*\]|\w+(?:\.\w+|\[[^[\]\n]*\])+)/g, (_, before: string, target: string) => `as ${'_'.repeat(before.length + target.length - 3)}`))

/** The marks that open something, and what closes it. */
const CLOSES: Readonly<Record<string, string>> = { '(': ')', '[': ']', '{': '}' }

/** What stands on the left of a "=" and cannot take a value. */
const NO_TARGET = /^(?:Number|String|FormatString|ContinuedString|CallExpression|BinaryExpression|UnaryExpression|ConditionalExpression|LambdaExpression|AwaitExpression|Boolean|None|DictionaryExpression|SetExpression)$/

/** The first mistake of the text. */
function problemIn(tree: Tree, text: string): ScriptProblem | null {
  let first: ScriptProblem | null = null
  const say = (at: number, says: string) => void (first === null || at < first.at ? (first = { at, says }) : null)
  tree.iterate({
    enter: ({ node, name, type, from, to }) => {
      if (first !== null && from > first.at) return false
      if (type.isError) {
        if (!isFine(node, text)) say(...wrongAt(node, text))
        return
      }
      if (name === 'String' || name === 'FormatString') {
        // a sign behind "\\" closes nothing
        const plain = text.slice(from, to).replace(/\\[^]/g, '')
        const mark = /^[a-zA-Z]*("""|'''|"|')/.exec(plain)?.[1]
        const isClosed = mark !== undefined && plain.length >= plain.indexOf(mark) + 2 * mark.length && plain.endsWith(mark)
        if (!isClosed || (name === 'String' && mark.length === 1 && plain.includes('\n'))) say(from, 'A text is not closed: its last quotation mark is missing')
        return
      }
      if (name === 'ReturnStatement' || name === 'YieldStatement' || name === 'YieldExpression') {
        if (!isIn(node, 'FunctionDefinition') && !(name !== 'ReturnStatement' && isIn(node, 'LambdaExpression'))) say(from, `"${name === 'ReturnStatement' ? 'return' : 'yield'}" stands outside of a function`)
        return
      }
      if (name === 'BreakStatement' || name === 'ContinueStatement') {
        if (!isIn(node, 'ForStatement', 'WhileStatement')) say(from, `"${name === 'BreakStatement' ? 'break' : 'continue'}" stands outside of a loop`)
        return
      }
      if (name === 'AssignStatement' || name === 'UpdateStatement') {
        const first = node.firstChild
        if (first && NO_TARGET.test(first.name)) say(first.from, 'Something is given to a value that cannot take it. Compare with "==" and give a name with "="')
        return
      }
      if (name === 'PrintStatement') return say(from, '"print" is a function: write what it prints in brackets')
      if (name === 'TryStatement' && !node.getChild('except') && !node.getChild('finally')) return say(from, 'This "try" has no "except" and no "finally" below it')
      if (name === 'Number' && /^0[\d_]*[1-9]/.test(text.slice(from, to)) && !/[.eEjJ]/.test(text.slice(from, to))) return say(from, 'A number cannot begin with 0')
      if (name === 'Script' || name === 'Body') linesOf(node, text, say)
    },
  })
  return first
}

function isIn(node: Node, ...names: readonly string[]): boolean {
  for (let above = node.parent; above; above = above.parent) {
    if (names.includes(above.name)) return true
    if (isInside(above.name)) return false
  }
  return false
}

/** Python 3.12 takes these, and the grammar does not know them. */
function isFine(node: Node, text: string): boolean {
  const { parent, from, to } = node
  if (parent?.name === 'Subscript') return text[from] === '*' // a[*b]
  if (parent?.name === 'ParenthesizedExpression') return /^yield\b/.test(text.slice(from, from + 6)) // print((yield))
  if (from !== to) return false
  if (parent?.name === 'MemberExpression') return parent.firstChild?.name === 'Number' // 20.
  return parent?.name === 'YieldStatement' || parent?.name === 'YieldExpression' || /\(\s*$/.test(text.slice(0, from)) && (parent?.name === 'PatternArgList' || parent?.name === 'LiteralPattern') // yield, case Point():
}

/** Where it is said and what: a bracket that is open is said where it was opened, because the grammar gives up on a line below it. */
function wrongAt(node: Node, text: string): [at: number, says: string] {
  for (let above = node.parent; above; above = above.parent) {
    const { firstChild: open, lastChild: end } = above
    const mark = open ? CLOSES[text.slice(open.from, open.to)] : undefined
    const isOpen = mark !== undefined && text.slice(end!.from, end!.to) !== mark
    if (isOpen && (node.from >= text.length || text.slice(open!.to, node.from).includes('\n'))) return [open!.from, `The bracket "${text[open!.from]}" is not closed`]
  }
  const lineAt = text.lastIndexOf('\n', node.from - 1) + 1
  const indent = /^[^\S\n]*/.exec(text.slice(lineAt, lineAt + 200))![0]
  const from = Math.max(node.from, lineAt + indent.length)
  const rest = /^[^\S\n]*(\S[^\n]{0,30})/.exec(text.slice(from, from + 60))?.[1]?.trim()
  if (rest === undefined) return [node.from, /^(?:FunctionDefinition|IfStatement|ForStatement|WhileStatement|Body|ClassDefinition|WithStatement|TryStatement)$/.test(node.parent?.name ?? '') ? 'Something is missing at the end of this line, such as ":" or the lines below it' : 'The line ends too early']
  const before = text.slice(0, lineAt).trimEnd().split('\n').at(-1)!
  const isFurtherIn = from === lineAt + indent.length && before !== '' && !/[:([{,\\]$/.test(before) && indent.length > /^\s*/.exec(before)![0].length
  return [from, isFurtherIn ? 'This line is not indented like the ones around it' : `Python cannot read this here: ${rest}`]
}

export const lineOf = (text: string, at: number): number => text.slice(0, at).split('\n').length

/** The statements of one block begin in the same column, and two on one line have a ";" between them. */
function linesOf(block: Node, text: string, say: (at: number, says: string) => void): void {
  let first: string | null = null
  let before: Node | null = null
  let isApart = true
  for (const child of childrenOf(block)) {
    if (text[child.from] === ';' && child.to - child.from === 1) {
      isApart = true
      continue
    }
    if (!isStatement(child)) continue
    const start = text.lastIndexOf('\n', child.from - 1) + 1
    const indent = text.slice(start, child.from)
    if (/^[ \t\f]*$/.test(indent)) {
      if (first === null) first = block.name === 'Script' ? '' : indent
      if (indent !== first) say(child.from, 'This line is not indented like the ones around it')
    } else if (before && !isApart && start <= before.from && before.name !== 'StatementGroup') say(child.from, `Python cannot read this here: ${/^[^\n]{0,30}/.exec(text.slice(child.from))![0]}`)
    before = child
    isApart = false
  }
}

function importsOf(tree: Tree, text: string): Array<{ module: string; at: number }> {
  const all: Array<{ module: string; at: number }> = []
  tree.iterate({
    enter: ({ node, name }) => {
      if (name !== 'ImportStatement') return
      // each name with the points in it: `import a.b as c, d` and `from ..a.b import c`
      const words = childrenOf(node).filter(({ name: kind }) => kind !== 'Comment')
      const isFrom = words[0]?.name === 'from'
      const end = isFrom ? words.findIndex(({ name: kind }) => kind === 'import') : words.length
      let module: { module: string; at: number } | null = null
      let isRenamed = false
      for (const part of words.slice(1, end)) {
        if (part.name === ',') [module, isRenamed] = [null, false]
        else if (part.name === 'as') isRenamed = true
        else if (!isRenamed) {
          if (!module) all.push((module = { module: '', at: part.from }))
          module.module += text.slice(part.from, part.to)
        }
      }
      // `from urllib import request` takes a part of the package too
      if (isFrom && module && !module.module.startsWith('.')) {
        const names = words.slice(end + 1)
        names.forEach((part, index) => {
          if (part.name === 'VariableName' && names[index - 1]?.name !== 'as') all.push({ module: `${module!.module}.${text.slice(part.from, part.to)}`, at: part.from })
        })
      }
      return false
    },
  })
  return all
}

/** Goes through a function without those inside it. */
function within(node: Node, visit: (node: Node) => void): void {
  const waiting = childrenOf(node).reverse()
  for (let next = waiting.pop(); next; next = waiting.pop()) {
    if (isInside(next.name)) continue
    visit(next)
    waiting.push(...childrenOf(next).reverse())
  }
}

function runOf(node: Node, text: string): RunFunction {
  const list = node.getChild('ParamList')
  let needed = 0
  let most = 0
  let isNamedOnly = false
  const named: Array<NamedValues['values'][number]> = []
  let isOpen = false
  let isBehindFirst = false
  let needsNamed = false
  const parts = list ? childrenOf(list).filter(({ name }) => !['(', ')', 'TypeDef', 'Comment'].includes(name)) : []
  const params: Node[][] = [[]]
  for (const part of parts) part.name === ',' ? params.push([]) : params.at(-1)!.push(part)
  for (const [first, ...more] of params) {
    if (!first) continue
    const word = text.slice(first.from, first.to)
    if (word === '**') {
      isOpen = true
      continue
    }
    if (word === '*') {
      if (more.length > 0) most = Infinity
      isNamedOnly = true
      continue
    }
    if (first.name !== 'VariableName') continue
    const hasValue = more.some(({ name }) => name === 'AssignOp')
    if (isBehindFirst || isNamedOnly) named.push({ name: word, hasDefault: hasValue, at: first.from })
    isBehindFirst = true
    if (isNamedOnly) needsNamed ||= !hasValue
    else {
      most++
      if (!hasValue) needed++
    }
  }
  const results: Written[] = []
  let isGenerator = false
  let returns = 0
  within(node, (part) => {
    if (part.name === 'YieldStatement' || part.name === 'YieldExpression') isGenerator = true
    if (part.name !== 'ReturnStatement') return
    const [, value, ...more] = childrenOf(part).filter(({ name }) => name !== 'Comment')
    if (!value) return
    returns++
    results.push(more.length > 0 ? { is: 'unknown', at: value.from } : writtenOf(value, text, 0))
  })
  return { at: node.from, takesOne: needed <= 1 && most >= 1 && !needsNamed, results, givesNothing: returns === 0 && !alwaysFails(node), isGenerator, named: { values: named, isOpen } }
}

/** A function that is not written yet, `raise NotImplementedError`, says so itself. */
const alwaysFails = (node: Node): boolean => {
  const body = node.getChild('Body')
  return body !== null && childrenOf(body).filter(isStatement).at(-1)?.name === 'RaiseStatement'
}

const ESCAPES: Readonly<Record<string, string>> = { n: '\n', t: '\t', r: '\r', '\\': '\\', "'": "'", '"': '"', '\n': '' }

/** The value of a text without places to fill in. Null: it has something in it that only Python works out. */
function textOf(node: Node, text: string): string | null {
  if (node.name === 'ContinuedString') {
    const parts = childrenOf(node).map((part) => textOf(part, text))
    return parts.includes(null) ? null : parts.join('')
  }
  const match = /^([rRuU]?)("""|'''|"|')([^]*)\2$/.exec(text.slice(node.from, node.to))
  if (node.name !== 'String' || !match) return null
  const [, before, , inner] = match as unknown as [string, string, string, string]
  if (/[rR]/.test(before)) return inner
  if (/\\[^ntr\\'"\n]/.test(inner)) return null
  return inner.replace(/\\([^])/g, (_, sign: string) => ESCAPES[sign]!)
}

function writtenOf(node: Node, text: string, depth: number): Written {
  const at = node.from
  const unknown: Written = { is: 'unknown', at }
  if (depth > DEEPEST) return unknown
  const inner = (child: Node) => writtenOf(child, text, depth + 1)
  switch (node.name) {
    case 'None': return { is: 'null', at }
    case 'Boolean': return { is: 'boolean', at }
    case 'Number': return numberOf(text.slice(at, node.to), at)
    case 'UnaryExpression': {
      const [sign, value] = childrenOf(node)
      const known = value?.name === 'Number' && text.slice(sign!.from, sign!.to) === '-' ? numberOf(text.slice(value.from, value.to), at) : unknown
      return known.is === 'number' ? { ...known, value: -known.value } : unknown
    }
    case 'String':
    case 'ContinuedString': {
      const value = textOf(node, text)
      return value === null ? unknown : { is: 'text', value, at }
    }
    case 'ParenthesizedExpression': {
      const parts = childrenOf(node).filter(({ name }) => !['(', ')', 'Comment'].includes(name))
      return parts.length === 1 ? inner(parts[0]!) : unknown
    }
    case 'ArrayExpression': {
      const parts = childrenOf(node).filter(({ name }) => !['[', ']', ',', 'Comment'].includes(name))
      return parts.some(({ name }) => name === '*') ? unknown : { is: 'list', items: parts.map(inner), at }
    }
    case 'DictionaryExpression': {
      const fields = new Map<string, Written>()
      let isOpen = false
      const entries: Node[][] = [[]]
      for (const part of childrenOf(node)) {
        if (part.name === ',') entries.push([])
        else if (!['{', '}', 'Comment'].includes(part.name)) entries.at(-1)!.push(part)
      }
      for (const [key, colon, value, ...more] of entries) {
        if (!key) continue
        const name = colon?.name === ':' && value ? textOf(key, text) : null
        if (name === null) isOpen = true
        else fields.set(name, more.length > 0 ? { is: 'unknown', at: value!.from } : inner(value!))
      }
      return { is: 'object', fields, isOpen, at }
    }
    default: return unknown
  }
}

function numberOf(word: string, at: number): Written {
  const plain = word.replaceAll('_', '')
  return /^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(plain) ? { is: 'number', value: Number(plain), at } : { is: 'unknown', at }
}

/** `input["customer"]["name"]` and `input.get("name")`, unless the function puts something else under the name of its input. */
function usesOf(node: Node, text: string): UsedField[] {
  const list = node.getChild('ParamList')
  const param = list?.getChild('VariableName')
  if (!param) return []
  const name = text.slice(param.from, param.to)
  const uses = new Map<number, UsedField>()
  const added = new Set<string>()
  let isOther = false
  /** The way from the input to what a node gives. Null: it does not begin at the input, or nobody sees where it goes. */
  const wayOf = (at: Node, depth = 0): string[] | null => {
    if (depth > DEEPEST) return null
    if (at.name === 'VariableName') return text.slice(at.from, at.to) === name ? [] : null
    if (at.name === 'CallExpression') {
      const [called, args] = childrenOf(at)
      const way = called?.name === 'MemberExpression' && text.slice(called.lastChild!.from, called.to) === 'get' ? wayOf(called.firstChild!, depth + 1) : null
      const key = args && childrenOf(args).find(({ name: kind }) => kind !== '(' && kind !== 'Comment')
      const field = way && key ? textOf(key, text) : null
      return way && field !== null ? [...way, field] : null
    }
    if (at.name !== 'MemberExpression') return null
    const { lastChild } = at
    const way = wayOf(at.firstChild!, depth + 1)
    if (!way || lastChild?.name !== 'Subscript') return null
    const parts = childrenOf(lastChild).filter(({ name: kind }) => !['[', ']', 'Comment'].includes(kind))
    const field = parts.length === 1 ? textOf(parts[0]!, text) : null
    return field === null ? null : [...way, field]
  }
  within(node, (part) => {
    if (part.name === 'AssignStatement' || part.name === 'UpdateStatement' || part.name === 'DeleteStatement' || part.name === 'ForStatement' || part.name === 'NamedExpression' || part.name === 'WithStatement') {
      for (const child of childrenOf(part)) {
        if (child.name === 'AssignOp' || child.name === 'UpdateOp' || child.name === 'in' || child.name === 'Body') break
        if (child.name === 'VariableName' && text.slice(child.from, child.to) === name) isOther = true
        const way = wayOf(child)
        if (way && way.length > 0) added.add(way.join('\0'))
      }
    }
    // what a call of the input itself does is not known: `input.update(...)`, `input.setdefault(...)`
    if (part.name === 'CallExpression' && part.firstChild?.name === 'MemberExpression' && /\.(?:update|setdefault|pop|clear)$/.test(text.slice(part.firstChild.from, part.firstChild.to)) && wayOf(part.firstChild.firstChild!)?.length === 0) isOther = true
    if (part.name !== 'MemberExpression' && part.name !== 'CallExpression') return
    const way = wayOf(part)
    if (way && way.length > 0) uses.set(part.to, { path: way, at: part.from })
  })
  return isOther ? [] : longest([...uses.values()]).filter(({ path }) => !path.some((_, index) => added.has(path.slice(0, index + 1).join('\0'))))
}

/** `input["a"]` inside of `input["a"]["b"]` is the same use. */
export function longest(uses: readonly UsedField[]): UsedField[] {
  return uses.filter((use) => !uses.some((other) => other !== use && other.at === use.at && other.path.length > use.path.length && use.path.every((name, index) => other.path[index] === name)))
}
