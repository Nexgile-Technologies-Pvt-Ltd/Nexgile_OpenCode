/**
 * The formula engine of sheet artifacts (ART-43, #276).
 *
 * v1 functions: SUM, AVERAGE, MIN, MAX, COUNT, COUNTA, IF, AND, OR, ROUND, ABS, CONCAT, TODAY.
 * Operators: + - * / ^ & = <> < > <= >=, unary minus and plus, postfix %.
 * References: A1, $A$1, ranges A1:B10, cross-sheet `Sheet2!A1` and `'My sheet'!A1:B2`.
 * Errors: #REF!, #DIV/0!, #NAME?, #VALUE!, #CIRC! (a circular reference; never a hang).
 *
 * Pure and browser-safe: the grid recomputes with it on every edit, and the agent's
 * `read_artifact` of a sheet can report computed values with the same code.
 */

import { cellKey, columnLetter, formulaPieces, parseCellKey, referenceText, type CellAddress, type ReferenceCorner } from './refs.ts'

// ── Values ───────────────────────────────────────────────────────────────────

export const SHEET_ERRORS = ['#REF!', '#DIV/0!', '#NAME?', '#VALUE!', '#CIRC!', '#N/A'] as const
export type SheetErrorCode = (typeof SHEET_ERRORS)[number]

export class SheetError {
  constructor(readonly code: SheetErrorCode) {}
  toString(): string {
    return this.code
  }
}

export type Scalar = number | string | boolean | null
export type CellValue = Scalar | SheetError

export function isSheetError(value: unknown): value is SheetError {
  return value instanceof SheetError
}

const err = (code: SheetErrorCode) => new SheetError(code)

// ── Tokens ───────────────────────────────────────────────────────────────────

type Token =
  | { t: 'num'; v: number }
  | { t: 'str'; v: string }
  | { t: 'bool'; v: boolean }
  | { t: 'ref'; sheet?: string; a: string; b?: string }
  | { t: 'name'; v: string }
  | { t: 'op'; v: string }
  | { t: '('; }
  | { t: ')'; }
  | { t: ','; }
  | { t: 'err'; v: SheetErrorCode }

class ParseError extends Error {}

const CELL = String.raw`\$?[A-Za-z]{1,3}\$?\d{1,6}`

function tokenize(src: string): Token[] {
  const out: Token[] = []
  let i = 0
  const rest = () => src.slice(i)
  while (i < src.length) {
    const ch = src[i]!
    if (/\s/.test(ch)) {
      i++
      continue
    }
    // Strings
    if (ch === '"') {
      let j = i + 1
      let s = ''
      for (;;) {
        if (j >= src.length) throw new ParseError('unterminated string')
        if (src[j] === '"') {
          if (src[j + 1] === '"') {
            s += '"'
            j += 2
            continue
          }
          break
        }
        s += src[j]
        j++
      }
      out.push({ t: 'str', v: s })
      i = j + 1
      continue
    }
    // Error literals
    const errMatch = /^#(REF!|DIV\/0!|NAME\?|VALUE!|CIRC!|N\/A)/i.exec(rest())
    if (errMatch) {
      out.push({ t: 'err', v: `#${errMatch[1]!.toUpperCase()}` as SheetErrorCode })
      i += errMatch[0].length
      continue
    }
    // Quoted sheet reference: 'My sheet'!A1(:B2)
    if (ch === "'") {
      const m = new RegExp(`^'((?:[^']|'')+)'!(${CELL})(?::(${CELL}))?`).exec(rest())
      if (!m) throw new ParseError('bad sheet reference')
      out.push({ t: 'ref', sheet: m[1]!.replace(/''/g, "'"), a: m[2]!, ...(m[3] ? { b: m[3] } : {}) })
      i += m[0].length
      continue
    }
    // Numbers
    const num = /^(\d+\.?\d*|\.\d+)(e[+-]?\d+)?/i.exec(rest())
    if (num) {
      out.push({ t: 'num', v: Number(num[0]) })
      i += num[0].length
      continue
    }
    // Sheet-qualified reference, cell/range, function name, boolean
    const sheetRef = new RegExp(`^([A-Za-z_][A-Za-z0-9_.]*)!(${CELL})(?::(${CELL}))?`).exec(rest())
    if (sheetRef) {
      out.push({ t: 'ref', sheet: sheetRef[1]!, a: sheetRef[2]!, ...(sheetRef[3] ? { b: sheetRef[3] } : {}) })
      i += sheetRef[0].length
      continue
    }
    const ref = new RegExp(`^(${CELL})(?::(${CELL}))?(?![A-Za-z0-9_(])`).exec(rest())
    if (ref) {
      out.push({ t: 'ref', a: ref[1]!, ...(ref[2] ? { b: ref[2] } : {}) })
      i += ref[0].length
      continue
    }
    const word = /^[A-Za-z_][A-Za-z0-9_.]*/.exec(rest())
    if (word) {
      const upper = word[0].toUpperCase()
      if (upper === 'TRUE' || upper === 'FALSE') out.push({ t: 'bool', v: upper === 'TRUE' })
      else out.push({ t: 'name', v: upper })
      i += word[0].length
      continue
    }
    const two = src.slice(i, i + 2)
    if (two === '<=' || two === '>=' || two === '<>') {
      out.push({ t: 'op', v: two })
      i += 2
      continue
    }
    if ('+-*/^&=<>%'.includes(ch)) {
      out.push({ t: 'op', v: ch })
      i++
      continue
    }
    if (ch === '(') out.push({ t: '(' })
    else if (ch === ')') out.push({ t: ')' })
    else if (ch === ',' || ch === ';') out.push({ t: ',' })
    else throw new ParseError(`unexpected "${ch}"`)
    i++
  }
  return out
}

// ── AST ──────────────────────────────────────────────────────────────────────

export type Expr =
  | { k: 'lit'; v: CellValue }
  | { k: 'ref'; sheet?: string; at: CellAddress }
  | { k: 'range'; sheet?: string; from: CellAddress; to: CellAddress }
  | { k: 'badref' }
  | { k: 'call'; name: string; args: Expr[] }
  | { k: 'unary'; op: string; e: Expr }
  | { k: 'pct'; e: Expr }
  | { k: 'bin'; op: string; l: Expr; r: Expr }

const PRECEDENCE: Record<string, number> = { '=': 1, '<>': 1, '<': 1, '>': 1, '<=': 1, '>=': 1, '&': 2, '+': 3, '-': 3, '*': 4, '/': 4, '^': 5 }

function parse(tokens: Token[]): Expr {
  let p = 0
  const peek = () => tokens[p]
  const next = () => tokens[p++]

  const primary = (): Expr => {
    const tok = next()
    if (!tok) throw new ParseError('unexpected end')
    switch (tok.t) {
      case 'num':
        return { k: 'lit', v: tok.v }
      case 'str':
        return { k: 'lit', v: tok.v }
      case 'bool':
        return { k: 'lit', v: tok.v }
      case 'err':
        return { k: 'lit', v: err(tok.v) }
      case 'ref': {
        const a = parseCellKey(tok.a)
        const b = tok.b ? parseCellKey(tok.b) : undefined
        if (!a || (tok.b && !b)) return { k: 'badref' }
        if (b) return { k: 'range', sheet: tok.sheet, from: a, to: b }
        return { k: 'ref', sheet: tok.sheet, at: a }
      }
      case 'name': {
        if (peek()?.t !== '(') {
          // A bare name that is not a function call (no named ranges in v1).
          return { k: 'call', name: `#NAME:${tok.v}`, args: [] }
        }
        next()
        const args: Expr[] = []
        if (peek()?.t === ')') {
          next()
          return { k: 'call', name: tok.v, args }
        }
        for (;;) {
          args.push(expr(0))
          const sep = next()
          if (sep?.t === ')') break
          if (sep?.t !== ',') throw new ParseError('expected , or )')
        }
        return { k: 'call', name: tok.v, args }
      }
      case '(': {
        const inner = expr(0)
        if (next()?.t !== ')') throw new ParseError('expected )')
        return inner
      }
      case 'op':
        if (tok.v === '-' || tok.v === '+') return { k: 'unary', op: tok.v, e: unaryOperand() }
        throw new ParseError(`unexpected ${tok.v}`)
      default:
        throw new ParseError('unexpected token')
    }
  }

  // Unary minus binds tighter than ^ in spreadsheets (-2^2 = 4).
  const unaryOperand = (): Expr => postfix(primary())

  const postfix = (e: Expr): Expr => {
    let out = e
    while (peek()?.t === 'op' && (peek() as { v: string }).v === '%') {
      next()
      out = { k: 'pct', e: out }
    }
    return out
  }

  const expr = (minPrec: number): Expr => {
    let left = postfix(primary())
    for (;;) {
      const tok = peek()
      if (!tok || tok.t !== 'op') break
      const prec = PRECEDENCE[tok.v]
      if (prec === undefined || prec < minPrec) break
      next()
      // ^ is left-associative in Excel too.
      const right = expr(prec + 1)
      left = { k: 'bin', op: tok.v, l: left, r: right }
    }
    return left
  }

  const result = expr(0)
  if (p < tokens.length) throw new ParseError('unexpected trailing input')
  return result
}

const parseCache = new Map<string, Expr | ParseError>()

/** The AST of a formula (without its leading `=`), or a ParseError. Cached. */
export function parseFormula(formula: string): Expr | ParseError {
  const cached = parseCache.get(formula)
  if (cached) return cached
  let result: Expr | ParseError
  try {
    result = parse(tokenize(formula))
  } catch (e) {
    result = e instanceof ParseError ? e : new ParseError(String(e))
  }
  if (parseCache.size > 20_000) parseCache.clear()
  parseCache.set(formula, result)
  return result
}

// ── Workbook model ───────────────────────────────────────────────────────────

export interface FormulaCell {
  /** A typed value. For a formula cell, the last computed value (kept in the file). */
  v?: Scalar
  /** A formula without its leading `=`. */
  f?: string
}

export interface FormulaSheet {
  name: string
  cells: Record<string, FormulaCell>
}

export type ComputedSheet = Map<string, CellValue>

/** Whether a formula of these tokens, which this engine cannot read, is one that no spreadsheet program reads. */
function tokensAreBroken(tokens: readonly Token[]): boolean {
  let depth = 0
  // What stands before: a value or a bracket that closes, else a sign, a comma, a bracket that opens or nothing
  let before: Token | undefined
  const isOperand = (tok: Token) => tok.t !== 'op' && tok.t !== '(' && tok.t !== ',' && tok.t !== ')'
  const isReference = (tok: Token) => tok.t === 'ref' || tok.t === 'name' || tok.t === 'err' || tok.t === '(' || tok.t === ')'
  const ends = (tok: Token | undefined) => tok !== undefined && (isOperand(tok) || tok.t === ')' || (tok.t === 'op' && tok.v === '%'))
  for (const tok of tokens) {
    if (isOperand(tok) || tok.t === '(') {
      // Two values side by side: only of two references a program makes something (the cells they share)
      if (ends(before) && !(isReference(before!) && isReference(tok))) return true
      if (tok.t === '(') depth++
    } else if (tok.t === ')') {
      if (--depth < 0 || (before?.t === 'op' && before.v !== '%')) return true
    } else if (tok.t === ',') {
      if (before?.t === 'op' && before.v !== '%') return true
      // Outside brackets a comma joins ranges and nothing else
      if (depth === 0 && !(before && isReference(before))) return true
    } else if (tok.t === 'op' && tok.v !== '+' && tok.v !== '-' && !ends(before)) return true
    if (before?.t === ',' && depth === 0 && !isReference(tok)) return true
    before = tok
  }
  return depth > 0 || !ends(before)
}

/**
 * True for a formula no spreadsheet program can read: a bracket or a quotation mark is not closed,
 * something is missing at its end, or two values stand side by side (`10 EUR`, and `1,5*2`, where
 * the comma is no decimal one). A formula only this engine does not know is not one of them.
 */
export function isBrokenFormula(formula: string): boolean {
  if (!(parseFormula(formula) instanceof ParseError)) return false
  let open = 0
  let quote = ''
  for (const ch of formula) {
    if (quote) {
      if (ch === quote) quote = ''
    } else if (ch === '"' || ch === "'") quote = ch
    else if (ch === '(') open++
    else if (ch === ')' && --open < 0) return true
    // Only a link to another program has it (`cmd|'/c calc'!A1`), which nothing typed here should become
    else if (ch === '|') return true
  }
  if (quote !== '' || open > 0 || /^\s*$|[-+*/^&=<>,;:(]\s*$/.test(formula)) return true
  try {
    return tokensAreBroken(tokenize(formula))
  } catch {
    // Something this engine has no word for: a list in braces, a table's column, another file
    return false
  }
}

/**
 * A formula as an .xlsx file holds it: a comma between the arguments, in every language. The grid
 * also takes the semicolon that Excel shows in German, French and other languages, and Excel calls a
 * file with one damaged. A list in braces keeps its semicolons, which part its rows there.
 */
export function formulaForFile(formula: string): string {
  let out = ''
  let quote = ''
  let braces = 0
  for (const ch of formula) {
    if (quote) {
      if (ch === quote) quote = ''
    } else if (ch === '"' || ch === "'") quote = ch
    else if (ch === '{') braces++
    else if (ch === '}') braces--
    out += ch === ';' && !quote && braces === 0 ? ',' : ch
  }
  return out
}

/**
 * Computes every formula cell in every sheet. Returns, per sheet name, the value of each
 * cell that has one (plain values copied, formulas evaluated). Circular references
 * evaluate to #CIRC! for every cell on the cycle.
 */
export function computeWorkbook(sheets: readonly FormulaSheet[], now: () => Date = () => new Date()): Map<string, ComputedSheet> {
  const byName = new Map<string, FormulaSheet>()
  for (const sheet of sheets) byName.set(sheet.name.toLowerCase(), sheet)
  const results = new Map<string, ComputedSheet>()
  for (const sheet of sheets) results.set(sheet.name, new Map())
  const state = new Map<string, 'busy' | 'done'>()

  const sheetFor = (current: FormulaSheet, name?: string): FormulaSheet | undefined =>
    name === undefined ? current : byName.get(name.toLowerCase())

  const valueAt = (sheet: FormulaSheet, at: CellAddress): CellValue => {
    const key = cellKey(at.row, at.col)
    const cell = sheet.cells[key]
    if (!cell) return null
    if (cell.f === undefined) return cell.v ?? null
    const id = `${sheet.name}\u0000${key}`
    const out = results.get(sheet.name)!
    const s = state.get(id)
    if (s === 'done') return out.get(key) ?? null
    if (s === 'busy') return err('#CIRC!')
    state.set(id, 'busy')
    const v = evaluate(sheet, cell.f)
    // A cell found inside a cycle while it was busy keeps #CIRC!.
    const final = out.get(key)
    const value = isSheetError(final) && final.code === '#CIRC!' ? final : v
    out.set(key, value)
    state.set(id, 'done')
    return value
  }

  const rangeValues = (sheet: FormulaSheet, from: CellAddress, to: CellAddress): CellValue[] => {
    const r0 = Math.min(from.row, to.row)
    const r1 = Math.max(from.row, to.row)
    const c0 = Math.min(from.col, to.col)
    const c1 = Math.max(from.col, to.col)
    const values: CellValue[] = []
    // Sparse: only cells that exist, in row-major order.
    const span = (r1 - r0 + 1) * (c1 - c0 + 1)
    if (span > 50_000) {
      const keys = Object.keys(sheet.cells)
        .map((k) => [k, parseCellKey(k)] as const)
        .filter(([, a]) => a && a.row >= r0 && a.row <= r1 && a.col >= c0 && a.col <= c1)
        .sort(([, a], [, b]) => a!.row - b!.row || a!.col - b!.col)
      for (const [, a] of keys) values.push(valueAt(sheet, a!))
      return values
    }
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) if (sheet.cells[cellKey(r, c)]) values.push(valueAt(sheet, { row: r, col: c }))
    return values
  }

  const evaluate = (sheet: FormulaSheet, formula: string): CellValue => {
    const ast = parseFormula(formula)
    if (ast instanceof ParseError) return err('#NAME?')
    const ctx: EvalContext = {
      ref: (name, at) => {
        const target = sheetFor(sheet, name)
        return target ? valueAt(target, at) : err('#REF!')
      },
      range: (name, from, to) => {
        const target = sheetFor(sheet, name)
        return target ? rangeValues(target, from, to) : err('#REF!')
      },
      now,
    }
    const v = evalExpr(ast, ctx)
    return Array.isArray(v) ? (v.length === 1 ? v[0]! : err('#VALUE!')) : v
  }

  for (const sheet of sheets) {
    const out = results.get(sheet.name)!
    for (const [key, cell] of Object.entries(sheet.cells)) {
      const at = parseCellKey(key)
      if (!at) continue
      if (cell.f === undefined) {
        if (cell.v !== undefined && cell.v !== null) out.set(key, cell.v)
      } else valueAt(sheet, at)
    }
  }
  return results
}

/** Evaluates one formula against a single sheet (tests, the formula bar preview). */
export function evaluateFormula(formula: string, sheets: readonly FormulaSheet[], sheetName: string, now?: () => Date): CellValue {
  // Evaluated in a far cell no sheet uses, so the formula sees the workbook as it is.
  const far = cellKey(SHEET_PROBE_ROW, 0)
  const hasSheet = sheets.some((s) => s.name === sheetName)
  const all = hasSheet ? sheets : [...sheets, { name: sheetName, cells: {} }]
  const probed = all.map((s) => (s.name === sheetName ? { ...s, cells: { ...s.cells, [far]: { f: formula } } } : s))
  return computeWorkbook(probed, now).get(sheetName)?.get(far) ?? null
}

const SHEET_PROBE_ROW = 999_998

// ── Evaluation ───────────────────────────────────────────────────────────────

type EvalValue = CellValue | CellValue[]

interface EvalContext {
  ref(sheet: string | undefined, at: CellAddress): CellValue
  range(sheet: string | undefined, from: CellAddress, to: CellAddress): CellValue[] | SheetError
  now(): Date
}

function firstError(values: readonly CellValue[]): SheetError | undefined {
  return values.find(isSheetError) as SheetError | undefined
}

/** A scalar as a number for arithmetic: blank 0, booleans 1/0, numeric text parsed. */
function toNumber(value: CellValue): number | SheetError {
  if (isSheetError(value)) return value
  if (value === null || value === '') return 0
  if (typeof value === 'number') return value
  if (typeof value === 'boolean') return value ? 1 : 0
  const n = Number(value.trim().replace(/,/g, ''))
  return value.trim() !== '' && Number.isFinite(n) ? n : err('#VALUE!')
}

function toText(value: CellValue): string | SheetError {
  if (isSheetError(value)) return value
  if (value === null) return ''
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE'
  if (typeof value === 'number') return formatGeneralNumber(value)
  return value
}

function toBool(value: CellValue): boolean | SheetError {
  if (isSheetError(value)) return value
  if (value === null) return false
  if (typeof value === 'boolean') return value
  if (typeof value === 'number') return value !== 0
  const upper = value.toUpperCase()
  if (upper === 'TRUE') return true
  if (upper === 'FALSE') return false
  return err('#VALUE!')
}

export function formatGeneralNumber(n: number): string {
  if (Number.isInteger(n)) return String(n)
  return String(Number(n.toPrecision(15)))
}

function scalarOf(v: EvalValue): CellValue {
  if (!Array.isArray(v)) return v
  return v.length === 1 ? v[0]! : err('#VALUE!')
}

/** Every value an argument gives a list function, ranges flattened. */
function flatten(values: EvalValue[]): CellValue[] {
  const out: CellValue[] = []
  for (const v of values) {
    if (Array.isArray(v)) out.push(...v)
    else out.push(v)
  }
  return out
}

/** Numbers for SUM/AVERAGE/MIN/MAX/COUNT: in ranges only numbers count; typed arguments are coerced. */
function numbersOf(args: Expr[], ctx: EvalContext): number[] | SheetError {
  const nums: number[] = []
  for (const arg of args) {
    const v = evalExpr(arg, ctx)
    if (Array.isArray(v)) {
      const e = firstError(v)
      if (e) return e
      for (const item of v) if (typeof item === 'number') nums.push(item)
    } else if (arg.k === 'ref') {
      if (isSheetError(v)) return v
      if (typeof v === 'number') nums.push(v)
    } else {
      const n = toNumber(v)
      if (isSheetError(n)) return n
      nums.push(n)
    }
  }
  return nums
}

type Fn = (args: Expr[], ctx: EvalContext) => EvalValue

const FUNCTIONS: Record<string, Fn> = {
  SUM: (args, ctx) => {
    const nums = numbersOf(args, ctx)
    return isSheetError(nums) ? nums : nums.reduce((a, b) => a + b, 0)
  },
  AVERAGE: (args, ctx) => {
    const nums = numbersOf(args, ctx)
    if (isSheetError(nums)) return nums
    return nums.length === 0 ? err('#DIV/0!') : nums.reduce((a, b) => a + b, 0) / nums.length
  },
  MIN: (args, ctx) => {
    const nums = numbersOf(args, ctx)
    if (isSheetError(nums)) return nums
    return nums.length === 0 ? 0 : Math.min(...nums)
  },
  MAX: (args, ctx) => {
    const nums = numbersOf(args, ctx)
    if (isSheetError(nums)) return nums
    return nums.length === 0 ? 0 : Math.max(...nums)
  },
  COUNT: (args, ctx) => {
    let n = 0
    for (const arg of args) {
      const v = evalExpr(arg, ctx)
      for (const item of Array.isArray(v) ? v : [v]) {
        if (typeof item === 'number') n++
        else if (!Array.isArray(v) && arg.k !== 'ref' && typeof item === 'string' && !isSheetError(toNumber(item))) n++
      }
    }
    return n
  },
  COUNTA: (args, ctx) => {
    let n = 0
    for (const arg of args) {
      const v = evalExpr(arg, ctx)
      for (const item of Array.isArray(v) ? v : [v]) if (item !== null && item !== '') n++
    }
    return n
  },
  IF: (args, ctx) => {
    if (args.length < 2 || args.length > 3) return err('#VALUE!')
    const cond = toBool(scalarOf(evalExpr(args[0]!, ctx)))
    if (isSheetError(cond)) return cond
    if (cond) return scalarOf(evalExpr(args[1]!, ctx))
    return args[2] ? scalarOf(evalExpr(args[2], ctx)) : false
  },
  AND: (args, ctx) => {
    if (args.length === 0) return err('#VALUE!')
    let result = true
    for (const v of flatten(args.map((a) => evalExpr(a, ctx)))) {
      if (v === null) continue
      const b = toBool(v)
      if (isSheetError(b)) return b
      result = result && b
    }
    return result
  },
  OR: (args, ctx) => {
    if (args.length === 0) return err('#VALUE!')
    let result = false
    for (const v of flatten(args.map((a) => evalExpr(a, ctx)))) {
      if (v === null) continue
      const b = toBool(v)
      if (isSheetError(b)) return b
      result = result || b
    }
    return result
  },
  ROUND: (args, ctx) => {
    if (args.length < 1 || args.length > 2) return err('#VALUE!')
    const n = toNumber(scalarOf(evalExpr(args[0]!, ctx)))
    if (isSheetError(n)) return n
    const d = args[1] ? toNumber(scalarOf(evalExpr(args[1], ctx))) : 0
    if (isSheetError(d)) return d
    const digits = Math.trunc(d)
    const factor = 10 ** digits
    // Round half away from zero, as spreadsheets do; correct float noise first.
    const shifted = Number((Math.abs(n) * factor).toPrecision(15))
    return (Math.sign(n) * Math.round(shifted)) / factor
  },
  ABS: (args, ctx) => {
    if (args.length !== 1) return err('#VALUE!')
    const n = toNumber(scalarOf(evalExpr(args[0]!, ctx)))
    return isSheetError(n) ? n : Math.abs(n)
  },
  CONCAT: (args, ctx) => {
    let s = ''
    for (const v of flatten(args.map((a) => evalExpr(a, ctx)))) {
      const t = toText(v)
      if (isSheetError(t)) return t
      s += t
    }
    return s
  },
  TODAY: (args, ctx) => {
    if (args.length !== 0) return err('#VALUE!')
    const d = ctx.now()
    return dateToSerial(new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())))
  },
}
FUNCTIONS.CONCATENATE = FUNCTIONS.CONCAT!

/** The functions the engine knows, for the formula bar's hints and the type guide. */
export const SHEET_FUNCTIONS = Object.keys(FUNCTIONS).filter((n) => n !== 'CONCATENATE').sort()

function compare(op: string, l: CellValue, r: CellValue): CellValue {
  if (isSheetError(l)) return l
  if (isSheetError(r)) return r
  const norm = (v: Scalar): Scalar => (v === null ? 0 : v)
  let a = norm(l)
  let b = norm(r)
  // Blank compared with text is "".
  if (l === null && typeof r === 'string') a = ''
  if (r === null && typeof l === 'string') b = ''
  let c: number
  if (typeof a === 'number' && typeof b === 'number') c = a - b
  else if (typeof a === 'string' && typeof b === 'string') c = a.toLowerCase().localeCompare(b.toLowerCase())
  else if (typeof a === 'boolean' && typeof b === 'boolean') c = Number(a) - Number(b)
  else {
    // Numbers < text < booleans
    const rank = (v: Scalar) => (typeof v === 'number' ? 0 : typeof v === 'string' ? 1 : 2)
    c = rank(a) - rank(b)
  }
  switch (op) {
    case '=':
      return c === 0
    case '<>':
      return c !== 0
    case '<':
      return c < 0
    case '>':
      return c > 0
    case '<=':
      return c <= 0
    default:
      return c >= 0
  }
}

function evalExpr(e: Expr, ctx: EvalContext): EvalValue {
  switch (e.k) {
    case 'lit':
      return e.v
    case 'badref':
      return err('#REF!')
    case 'ref':
      return ctx.ref(e.sheet, e.at)
    case 'range':
      return ctx.range(e.sheet, e.from, e.to)
    case 'call': {
      if (e.name.startsWith('#NAME:')) return err('#NAME?')
      const fn = FUNCTIONS[e.name]
      return fn ? fn(e.args, ctx) : err('#NAME?')
    }
    case 'unary': {
      const n = toNumber(scalarOf(evalExpr(e.e, ctx)))
      return isSheetError(n) ? n : e.op === '-' ? -n : n
    }
    case 'pct': {
      const n = toNumber(scalarOf(evalExpr(e.e, ctx)))
      return isSheetError(n) ? n : n / 100
    }
    case 'bin': {
      const l = scalarOf(evalExpr(e.l, ctx))
      const r = scalarOf(evalExpr(e.r, ctx))
      if (e.op === '&') {
        const a = toText(l)
        if (isSheetError(a)) return a
        const b = toText(r)
        return isSheetError(b) ? b : a + b
      }
      if (PRECEDENCE[e.op] === 1) return compare(e.op, l, r)
      const a = toNumber(l)
      if (isSheetError(a)) return a
      const b = toNumber(r)
      if (isSheetError(b)) return b
      switch (e.op) {
        case '+':
          return a + b
        case '-':
          return a - b
        case '*':
          return a * b
        case '/':
          return b === 0 ? err('#DIV/0!') : a / b
        case '^': {
          const v = a ** b
          return Number.isFinite(v) ? v : err('#VALUE!')
        }
      }
      return err('#VALUE!')
    }
  }
}

// ── Dates ────────────────────────────────────────────────────────────────────

const EXCEL_EPOCH = Date.UTC(1899, 11, 30)

/** A date as a spreadsheet serial number (days since 1899-12-30, as Excel and openpyxl read it). */
export function dateToSerial(date: Date): number {
  return Math.round((date.getTime() - EXCEL_EPOCH) / 86_400_000)
}

export function serialToDate(serial: number): Date {
  return new Date(EXCEL_EPOCH + Math.round(serial * 86_400_000))
}

// ── Reference shifting (fill down, paste of formulas) ────────────────────────

/**
 * The formula with its relative references moved by (dRow, dCol), as fill down and
 * copy/paste of a formula do. `$` parts stay; a reference moved off the sheet is #REF!.
 */
export function shiftFormula(formula: string, dRow: number, dCol: number): string {
  if (dRow === 0 && dCol === 0) return formula
  const moved = ({ row, col, rowFixed, colFixed }: ReferenceCorner): string => {
    const newRow = row === null || rowFixed ? row : row + dRow
    const newCol = col === null || colFixed ? col : col + dCol
    if ((newRow ?? 0) < 0 || (newCol ?? 0) < 0) return '#REF!'
    return `${colFixed ? '$' : ''}${newCol === null ? '' : columnLetter(newCol)}${rowFixed ? '$' : ''}${newRow === null ? '' : newRow + 1}`
  }
  return formulaPieces(formula)
    .map((piece) => (typeof piece === 'string' ? piece : referenceText(piece, moved)))
    .join('')
}
