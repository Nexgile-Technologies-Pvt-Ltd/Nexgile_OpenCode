/**
 * A formula in LaTeX: read into its parts, said as a sentence, and compared with another one that means the same. It knows the signs of school and
 * engineering. A sign that it does not know stays as it is written.
 */

export type Formula =
  | { kind: 'row'; of: Formula[] }
  | { kind: 'sign'; name: string }
  | { kind: 'fraction'; over: Formula; under: Formula }
  | { kind: 'root'; of: Formula; degree: Formula | null }
  | { kind: 'scripts'; base: Formula; low: Formula | null; high: Formula | null }
  | { kind: 'accent'; name: string; of: Formula }
  | { kind: 'grid'; name: string; rows: Formula[][] }

const FRACTIONS = new Set(['frac', 'cfrac', 'dfrac', 'tfrac'])
const ACCENTS: Readonly<Record<string, string>> = { bar: 'bar', overline: 'bar', hat: 'hat', widehat: 'hat', vec: 'vec', overrightarrow: 'vec', dot: 'dot', ddot: 'ddot', tilde: 'tilde', widetilde: 'tilde' }
/** Say nothing: spaces, sizes, and how a letter looks. */
const NOTHING = new Set([',', ';', ':', '!', ' ', 'quad', 'qquad', 'left', 'right', 'big', 'Big', 'bigg', 'Bigg', 'bigl', 'bigr', 'Bigl', 'Bigr', 'displaystyle', 'textstyle', 'scriptstyle', 'limits', 'nolimits', 'strut', 'middle', 'thinspace', 'hfill', 'hskip'])
const LOOKS = new Set(['mathrm', 'mathbf', 'mathit', 'mathsf', 'text', 'textrm', 'mathcal', 'mathbb', 'boldsymbol', 'operatorname', 'operatorname*', 'mbox', 'textbf', 'rm', 'bf', 'it', 'mathop'])
const SAME: Readonly<Record<string, string>> = { le: 'leq', ge: 'geq', ne: 'neq', to: 'rightarrow', cdotp: 'cdot', ast: '*', prime: "'", dots: 'ldots', cdots: 'ldots', lvert: '|', rvert: '|', vert: '|', mid: '|', lbrace: '{', rbrace: '}', geqslant: 'geq', leqslant: 'leq', varepsilon: 'epsilon', varphi: 'phi', '{': '{', '}': '}' }
const FUNCTIONS = ['sin', 'cos', 'tan', 'cot', 'log', 'ln', 'lg', 'exp', 'lim', 'max', 'min', 'det', 'arcsin', 'arccos', 'arctan', 'sinh', 'cosh', 'tanh']

function tokensOf(latex: string): string[] {
  // a formula on a page has some hundred signs, and what comes from outside can have any number
  return latex.slice(0, 8_000).match(/\\operatorname\*|\\[a-zA-Z]+|\\.|[{}^_&]|[^\s]/g) ?? []
}

class Reader {
  private at = 0
  constructor(private readonly tokens: readonly string[]) {}

  row(until: readonly string[]): Formula {
    const of: Formula[] = []
    while (this.at < this.tokens.length && !until.includes(this.tokens[this.at]!)) {
      const one = this.one()
      if (one) of.push(one)
      this.scripts(of)
    }
    return simple(of)
  }

  private scripts(of: Formula[]): void {
    let [low, high]: [Formula | null, Formula | null] = [null, null]
    for (;;) {
      const token = this.tokens[this.at]
      if (token === '^') {
        this.at++
        const more = this.argument()
        high = high === null ? more : simple([high, more])
      } else if (token === '_') {
        this.at++
        low = this.argument()
      } else if (token === "'" || token === '’') {
        this.at++
        high = high === null ? sign("'") : simple([high, sign("'")])
      } else break
      while (NOTHING.has(this.tokens[this.at]?.slice(1) ?? '') && this.tokens[this.at]?.startsWith('\\')) this.at++
    }
    if (low === null && high === null) return
    const base = of.pop() ?? sign('')
    // what stands under a function, or over it, belongs to it
    of.push(base.kind === 'scripts' && ((base.low === null && high === null) || (base.high === null && low === null)) ? { ...base, low: base.low ?? low, high: base.high ?? high } : { kind: 'scripts', base, low, high })
  }

  private argument(): Formula {
    if (this.tokens[this.at] === '{') {
      this.at++
      const row = this.row(['}'])
      this.at++
      return row
    }
    return this.one() ?? sign('')
  }

  private one(): Formula | null {
    const token = this.tokens[this.at++]
    // it breaks off
    if (token === undefined) return null
    if (token === '{') {
      this.at--
      return this.argument()
    }
    if (!token.startsWith('\\') || token === '\\') return sign(token === '−' || token === '–' ? '-' : token === '·' ? 'cdot' : token === '×' ? 'times' : token)
    const name = token.slice(1)
    if (NOTHING.has(name)) {
      if (['left', 'right', 'middle'].includes(name) && this.tokens[this.at] === '.') this.at++
      return null
    }
    if (FRACTIONS.has(name)) return { kind: 'fraction', over: this.argument(), under: this.argument() }
    if (name === 'binom' || name === 'dbinom' || name === 'tbinom') return { kind: 'grid', name: 'binom', rows: [[this.argument()], [this.argument()]] }
    if (name === 'sqrt') {
      let degree: Formula | null = null
      if (this.tokens[this.at] === '[') {
        this.at++
        degree = this.row([']'])
        this.at++
      }
      return { kind: 'root', degree, of: this.argument() }
    }
    if (name === 'root') {
      const degree = this.row(['\\of'])
      this.at++
      return { kind: 'root', degree, of: this.argument() }
    }
    if (name in ACCENTS) return { kind: 'accent', name: ACCENTS[name]!, of: this.argument() }
    if (name === 'underset' || name === 'overset') {
      const beside = this.argument()
      const base = this.argument()
      return { kind: 'scripts', base, low: name === 'underset' ? beside : null, high: name === 'overset' ? beside : null }
    }
    if (LOOKS.has(name)) {
      const of = this.argument()
      const letters = lettersIn(of)
      return letters !== null && FUNCTIONS.includes(letters) ? sign(letters) : of
    }
    if (name === 'begin') {
      const kind = lettersIn(this.argument()) ?? ''
      if (kind === 'array') this.argument()
      const rows: Formula[][] = [[]]
      while (this.at < this.tokens.length && this.tokens[this.at] !== '\\end') {
        rows.at(-1)!.push(this.row(['&', '\\\\', '\\end']))
        const end = this.tokens[this.at]
        if (end === '&') this.at++
        else if (end === '\\\\') {
          this.at++
          rows.push([])
        }
      }
      this.at++
      this.argument()
      return { kind: 'grid', name: 'grid', rows: rows.filter((row) => row.some((cell) => !isEmpty(cell))) }
    }
    return sign(SAME[name] ?? name)
  }
}
const sign = (name: string): Formula => ({ kind: 'sign', name })
const isEmpty = (formula: Formula): boolean => (formula.kind === 'row' && formula.of.length === 0) || (formula.kind === 'sign' && formula.name === '')
const lettersIn = (formula: Formula): string | null => (formula.kind === 'sign' ? formula.name : formula.kind === 'row' && formula.of.every((one) => one.kind === 'sign') ? formula.of.map((one) => (one as { name: string }).name).join('') : null)

/** Rows in rows are one row; two rows between round brackets are "n over k". */
function simple(parts: readonly Formula[]): Formula {
  const of = parts.flatMap((one) => (one.kind === 'row' ? one.of : [one]))
  for (let i = 1; i < of.length - 1; i++) {
    const grid = of[i]!
    if (grid.kind === 'grid' && grid.rows.length === 2 && grid.rows.every((row) => row.length === 1) && lettersIn(of[i - 1]!) === '(' && lettersIn(of[i + 1]!) === ')') of.splice(i - 1, 3, { ...grid, name: 'binom' })
  }
  // two strokes are the size of what stands between them
  for (let i = 0; i < of.length; i++) {
    if (!isStroke(of[i])) continue
    const end = of.findIndex((one, at) => at > i + 1 && isStroke(one))
    if (end < 0) break
    of.splice(i, end - i + 1, { kind: 'accent', name: 'abs', of: { kind: 'row', of: of.slice(i + 1, end) } })
  }
  return of.length === 1 ? of[0]! : { kind: 'row', of }
}
const isStroke = (one: Formula | undefined): boolean => one?.kind === 'sign' && one.name === '|'

export const formulaOf = (latex: string): Formula => new Reader(tokensOf(latex)).row([])

/** Whether two formulas say the same: spaces, brackets that nobody sees and other names of the same sign do not count. */
export const isSameFormula = (a: string, b: string): boolean => written(formulaOf(a)) === written(formulaOf(b))

function written(formula: Formula): string {
  switch (formula.kind) {
    case 'row':
      return formula.of.map(written).join(' ')
    case 'sign':
      return formula.name
    case 'fraction':
      return `(${written(formula.over)})/(${written(formula.under)})`
    case 'root':
      return `root(${formula.degree ? written(formula.degree) : '2'};${written(formula.of)})`
    case 'scripts':
      return `${written(formula.base)}_{${formula.low ? written(formula.low) : ''}}^{${formula.high ? written(formula.high) : ''}}`
    case 'accent':
      return `${formula.name}(${written(formula.of)})`
    case 'grid':
      return `${formula.name}[${formula.rows.map((row) => row.map(written).join(',')).join(';')}]`
  }
}

export type SpokenLanguage = 'en' | 'de'
interface Words {
  signs: Readonly<Record<string, string>>
  over: string
  root: string
  rootOf(degree: string): string
  squared: string
  cubed: string
  power: string
  low: string
  accents: Readonly<Record<string, string>>
  sum: Readonly<Record<string, string>>
  from: string
  to: string
  binom: string
  prime: string
  times: string
  of: string
  open: string
  close: string
  goes: string
  matrix: string
}
const GREEK = ['alpha', 'beta', 'gamma', 'delta', 'epsilon', 'zeta', 'eta', 'theta', 'iota', 'kappa', 'lambda', 'mu', 'nu', 'xi', 'pi', 'rho', 'sigma', 'tau', 'phi', 'chi', 'psi', 'omega']
const WORDS: Readonly<Record<SpokenLanguage, Words>> = {
  en: {
    signs: {
      '=': 'equals', '+': 'plus', '-': 'minus', '*': 'times', cdot: 'times', times: 'times', '/': 'divided by', div: 'divided by', pm: 'plus or minus', leq: 'is at most', geq: 'is at least', '<': 'is less than', '>': 'is more than',
      neq: 'is not', approx: 'is about', sim: 'is like', propto: 'is proportional to', infty: 'infinity', rightarrow: 'goes to', '%': 'percent', circ: 'degrees', partial: 'partial', '!': 'factorial', nabla: 'nabla', in: 'is in',
      ldots: 'and so on', sin: 'sine of', cos: 'cosine of', tan: 'tangent of', cot: 'cotangent of', log: 'logarithm of', ln: 'natural logarithm of', lg: 'logarithm of', exp: 'e to the power of', lim: 'limit of', max: 'the largest of', min: 'the smallest of', Delta: 'the change of',
    },
    over: 'divided by', root: 'the square root of', rootOf: (degree) => `the root of degree ${degree} of`, squared: 'squared', cubed: 'cubed', power: 'to the power of', low: 'sub',
    accents: { abs: 'the absolute value of', bar: 'the mean of', hat: 'the estimate of', vec: 'the vector', dot: 'the rate of', ddot: 'the acceleration of', tilde: 'tilde' }, sum: { sum: 'the sum of', prod: 'the product of', int: 'the integral of', oint: 'the integral around a closed way of', iint: 'the double integral of' },
    from: 'from', to: 'to', binom: 'over', prime: 'prime', times: 'times', of: 'of', open: 'open bracket', close: 'close bracket', goes: 'as', matrix: 'a table with the rows',
  },
  de: {
    signs: {
      '=': 'ist gleich', '+': 'plus', '-': 'minus', '*': 'mal', cdot: 'mal', times: 'mal', '/': 'geteilt durch', div: 'geteilt durch', pm: 'plus oder minus', leq: 'ist höchstens', geq: 'ist mindestens', '<': 'ist kleiner als', '>': 'ist größer als',
      neq: 'ist nicht', approx: 'ist etwa', sim: 'ist wie', propto: 'ist proportional zu', infty: 'unendlich', rightarrow: 'geht gegen', '%': 'Prozent', circ: 'Grad', partial: 'partiell', '!': 'Fakultät', nabla: 'Nabla', in: 'ist in',
      ldots: 'und so weiter', sin: 'Sinus von', cos: 'Kosinus von', tan: 'Tangens von', cot: 'Kotangens von', log: 'Logarithmus von', ln: 'natürlicher Logarithmus von', lg: 'Logarithmus von', exp: 'e hoch', lim: 'Grenzwert von', max: 'das Größte von', min: 'das Kleinste von', Delta: 'die Änderung von',
    },
    over: 'geteilt durch', root: 'die Wurzel aus', rootOf: (degree) => `die ${degree}. Wurzel aus`, squared: 'hoch zwei', cubed: 'hoch drei', power: 'hoch', low: 'Index',
    accents: { abs: 'der Betrag von', bar: 'das Mittel von', hat: 'der Schätzwert von', vec: 'der Vektor', dot: 'die Rate von', ddot: 'die Beschleunigung von', tilde: 'Tilde' }, sum: { sum: 'die Summe von', prod: 'das Produkt von', int: 'das Integral von', oint: 'das Integral um einen geschlossenen Weg von', iint: 'das Doppelintegral von' },
    from: 'von', to: 'bis', binom: 'über', prime: 'Strich', times: 'mal', of: 'von', open: 'Klammer auf', close: 'Klammer zu', goes: 'für', matrix: 'eine Tabelle mit den Zeilen',
  },
}

/** The formula as a sentence that somebody can read out, such as "E equals m times c squared". */
export function sayFormula(latex: string, language: SpokenLanguage): string {
  const said = say(formulaOf(latex), WORDS[language]).replace(/\s+/g, ' ').replace(/ ,/g, ',').trim()
  // "x" and "X" are two amounts, so a sentence that begins with one keeps it as it is
  return said === '' ? '' : /^\S(?:\s|$)/.test(said) ? `${said}.` : `${said[0]!.toLocaleUpperCase(language)}${said.slice(1)}.`
}

/** Two things beside each other are multiplied, when both are amounts. */
const isAmount = (formula: Formula, words: Words): boolean =>
  formula.kind === 'fraction' || formula.kind === 'root' || formula.kind === 'accent' || (formula.kind === 'scripts' ? isAmount(formula.base, words) : formula.kind === 'sign' && (/^[\p{L}\p{N}]$/u.test(formula.name) || GREEK.includes(formula.name.toLowerCase())) && formula.name !== 'Delta')

function say(formula: Formula, words: Words): string {
  switch (formula.kind) {
    case 'sign':
      return signSaid(formula.name, words)
    case 'fraction':
      return `${part(formula.over, words)} ${words.over} ${part(formula.under, words, true)}`
    case 'root': {
      const degree = formula.degree ? say(formula.degree, words) : ''
      return `${degree === '' || degree === '2' ? words.root : words.rootOf(degree)} ${part(formula.of, words, true)}`
    }
    case 'accent':
      return `${words.accents[formula.name] ?? ''} ${part(formula.of, words)}`
    case 'grid':
      return formula.name === 'binom' ? `${say(formula.rows[0]![0]!, words)} ${words.binom} ${say(formula.rows[1]![0]!, words)}` : `${words.matrix} ${formula.rows.map((row) => row.map((cell) => say(cell, words)).join(', ')).join('; ')}`
    case 'scripts':
      return scriptsSaid(formula, words)
    case 'row':
      return rowSaid(formula.of, words)
  }
}
const signSaid = (name: string, words: Words): string => (name === '(' ? words.open : name === ')' ? words.close : name === "'" ? words.prime : Object.hasOwn(words.signs, name) ? words.signs[name]! : Object.hasOwn(words.sum, name) ? words.sum[name]! : name)

/** What has several parts is said with its brackets, so that nobody takes it for something else. */
function part(formula: Formula, words: Words, isBehind = false): string {
  const needs = formula.kind === 'row' && (formula.of.some((one) => one.kind === 'sign' && ['+', '-', 'pm'].includes(one.name)) || (isBehind && formula.of.some((one) => !isDigit(one)) && !isOneThing(formula.of)))
  return needs ? `${words.open} ${say(formula, words)} ${words.close}` : say(formula, words)
}

function scriptsSaid({ base, low, high }: Extract<Formula, { kind: 'scripts' }>, words: Words): string {
  const name = base.kind === 'sign' ? base.name : ''
  if (Object.hasOwn(words.sum, name)) return `${words.sum[name]!.replace(new RegExp(` ${words.of}$`), '')}${low ? ` ${words.from} ${say(low, words)}` : ''}${high ? ` ${words.to} ${say(high, words)}` : ''} ${words.of}`
  if (name === 'lim') return `${words.signs.lim!.replace(new RegExp(` ${words.of}$`), '')} ${low ? `${words.goes} ${say(low, words)}` : ''} ${words.of}`
  const isFunction = FUNCTIONS.includes(name)
  const said = isFunction ? words.signs[name]!.replace(new RegExp(` ${words.of}$`), '') : say(base, words)
  // a few letters under another one are a word
  const under = low && lettersIn(low)
  const index = low ? ` ${words.low} ${under !== null && /^\p{L}{2,}$/u.test(under) ? under : say(low, words)}` : ''
  const written = high ? lettersIn(high) : null
  const raised = high === null ? '' : written === "'" ? ` ${words.prime}` : written === '2' ? ` ${words.squared}` : written === '3' ? ` ${words.cubed}` : written === 'circ' ? ` ${words.signs.circ}` : ` ${words.power} ${part(high, words)}`
  return `${said}${index}${raised}${isFunction ? ` ${words.of}` : ''}`
}

function rowSaid(of: readonly Formula[], words: Words): string {
  const out: string[] = []
  for (let i = 0; i < of.length; i++) {
    const [one, before] = [of[i]!, of[i - 1]]
    // digits beside each other are one number
    if (one.kind === 'sign' && /^[\d.,]$/.test(one.name)) {
      let digits = one.name
      while (of[i + 1]?.kind === 'sign' && /^[\d.,]$/.test((of[i + 1] as { name: string }).name)) digits += (of[++i] as { name: string }).name
      const next = of[i + 1]
      if (next?.kind === 'scripts' && next.base.kind === 'sign' && /^\d$/.test(next.base.name)) {
        i++
        digits = say({ ...next, base: { kind: 'sign', name: digits + next.base.name } }, words)
      }
      if (before && (isAmount(before, words) || isClosing(before))) out.push(words.times)
      out.push(digits)
      continue
    }
    const isBefore = before !== undefined && (isAmount(before, words) || isClosing(before) || isDigit(before))
    const isOpen = one.kind === 'sign' && one.name === '('
    if (isOpen && before && isFunctionOf(before, of[i + 1], of[i + 2])) out.push(words.of)
    else if (isOpen ? isBefore && !(before.kind === 'sign' && !isDigit(before) && !isClosing(before) && /^[a-z]$/.test(before.name) && of[i + 2]?.kind === 'sign' && isClosing(of[i + 2]!)) : isBefore && (isAmount(one, words) || beginsAmount(one, words)) && !isDifferential(before, one) && !isDifferential(one, of[i + 1])) out.push(words.times)
    out.push(say(one, words))
  }
  return out.join(' ')
}
const isDigit = (one: Formula): boolean => one.kind === 'sign' && /^\d$/.test(one.name)
const isOneThing = (of: readonly Formula[]): boolean => of.length === 2 && isDifferential(of[0]!, of[1])
/** "f of x", and "f prime of x". */
const isFunctionOf = (before: Formula, inside: Formula | undefined, after: Formula | undefined): boolean =>
  ((before.kind === 'sign' && /^[fgh]$/i.test(before.name)) || (before.kind === 'scripts' && before.high !== null && /^'+$/.test(lettersIn(before.high) ?? ''))) && inside?.kind === 'sign' && /^[a-z\d]$|^[a-z]{2,}$/.test(inside.name) && after !== undefined && (isClosing(after) || lettersIn(after) === ',')
const beginsAmount = (one: Formula, words: Words): boolean => {
  const name = one.kind === 'sign' ? one.name : one.kind === 'scripts' && one.base.kind === 'sign' ? one.base.name : ''
  return name === 'Delta' || FUNCTIONS.includes(name) || Object.hasOwn(words.sum, name) || (one.kind === 'grid' && one.name === 'binom')
}
const isClosing = (one: Formula): boolean => (one.kind === 'sign' ? one.name === ')' || one.name === '!' : one.kind === 'scripts' && one.base.kind === 'sign' && one.base.name === ')')
/** "dx" is one thing. */
const isDifferential = (before: Formula, one: Formula | undefined): boolean => before.kind === 'sign' && before.name === 'd' && one?.kind === 'sign' && /^[a-z]$/.test(one.name)
