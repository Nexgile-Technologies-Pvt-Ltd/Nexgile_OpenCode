/**
 * A formula as words. Models write one in the signs of LaTeX, and whoever gets the letter shall read `(p − c)/p × 100` and not `\frac{p - c}{p} \times 100`.
 * What is not known here stays as it was written: a formula that says something else is worse than one that looks odd.
 */
import type { Words } from './markdown.ts'

const SIGNS: Readonly<Record<string, string>> = {
  times: '×', cdot: '·', div: '÷', pm: '±', mp: '∓', ast: '∗', star: '⋆', circ: '∘', bullet: '•', oplus: '⊕', otimes: '⊗',
  le: '≤', leq: '≤', leqslant: '≤', ge: '≥', geq: '≥', geqslant: '≥', ne: '≠', neq: '≠', approx: '≈', equiv: '≡', sim: '∼', simeq: '≃', cong: '≅', propto: '∝', ll: '≪', gg: '≫', lt: '<', gt: '>',
  to: '→', rightarrow: '→', longrightarrow: '→', leftarrow: '←', gets: '←', leftrightarrow: '↔', Rightarrow: '⇒', Longrightarrow: '⇒', implies: '⇒', Leftarrow: '⇐', Leftrightarrow: '⇔', iff: '⇔', mapsto: '↦', uparrow: '↑', downarrow: '↓',
  in: '∈', notin: '∉', ni: '∋', subset: '⊂', subseteq: '⊆', supset: '⊃', supseteq: '⊇', cup: '∪', cap: '∩', setminus: '∖', emptyset: '∅', varnothing: '∅',
  forall: '∀', exists: '∃', neg: '¬', lnot: '¬', land: '∧', wedge: '∧', lor: '∨', vee: '∨', therefore: '∴', because: '∵', mid: '|', parallel: '∥', perp: '⊥', angle: '∠',
  sum: '∑', prod: '∏', int: '∫', iint: '∬', oint: '∮', infty: '∞', partial: '∂', nabla: '∇', degree: '°', prime: '′', ell: 'ℓ', hbar: 'ℏ', Re: 'ℜ', Im: 'ℑ', aleph: 'ℵ',
  ldots: '…', dots: '…', cdots: '⋯', dotsc: '…', dotsb: '⋯', vdots: '⋮', ddots: '⋱', euro: '€', pounds: '£', checkmark: '✓', lfloor: '⌊', rfloor: '⌋', lceil: '⌈', rceil: '⌉', langle: '⟨', rangle: '⟩', vert: '|', Vert: '‖', lvert: '|', rvert: '|', lbrace: '{', rbrace: '}',
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', varepsilon: 'ε', zeta: 'ζ', eta: 'η', theta: 'θ', vartheta: 'ϑ', iota: 'ι', kappa: 'κ', lambda: 'λ', mu: 'μ', nu: 'ν', xi: 'ξ', pi: 'π', rho: 'ρ', sigma: 'σ', varsigma: 'ς', tau: 'τ', upsilon: 'υ', phi: 'φ', varphi: 'φ', chi: 'χ', psi: 'ψ', omega: 'ω',
  Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Xi: 'Ξ', Pi: 'Π', Sigma: 'Σ', Upsilon: 'Υ', Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω',
}
/** Between two things they have room on both sides. */
const BETWEEN = new Set('=<>+−×·÷±∓≤≥≠≈≡∼≃≅∝≪≫→←↔⇒⇐⇔↦∈∉∋⊂⊆⊃⊇∪∩∧∨∖'.split(''))
const NAMES = new Set(['lim', 'log', 'ln', 'lg', 'exp', 'max', 'min', 'sup', 'inf', 'sin', 'cos', 'tan', 'cot', 'arcsin', 'arccos', 'arctan', 'sinh', 'cosh', 'tanh', 'det', 'dim', 'gcd', 'arg', 'Pr', 'mod', 'bmod'])
/** Their words are words: the spaces in them count. */
const TEXTS = new Set(['text', 'textrm', 'textbf', 'textit', 'textsf', 'texttt', 'mbox', 'operatorname'])
const LOOKS = new Set(['mathrm', 'mathbf', 'mathit', 'mathsf', 'mathtt', 'mathcal', 'mathbb', 'mathfrak', 'boldsymbol', 'bm', 'boxed', 'underline', 'overbrace', 'underbrace', 'ensuremath'])
const ABOVE: Readonly<Record<string, string>> = { bar: '\u0304', overline: '\u0304', hat: '\u0302', widehat: '\u0302', tilde: '\u0303', vec: '\u20d7', dot: '\u0307', ddot: '\u0308' }
const ROOM = new Set([',', ':', ';', ' ', 'quad', 'qquad', 'thinspace', 'enspace'])
const NOTHING = new Set(['!', 'left', 'right', 'big', 'Big', 'bigg', 'Bigg', 'bigl', 'bigr', 'Bigl', 'Bigr', 'biggl', 'biggr', 'limits', 'nolimits', 'displaystyle', 'textstyle', 'hline', 'nonumber'])
const DEEPEST = 20

class Unknown extends Error {}

/** Null: there is something in it that is not known here. */
export function wordsOfMath(latex: string): Words[] | null {
  const signs = latex.replace(/(?<!\\)%.*$/gm, '').match(/\\[A-Za-z]+\*?|\\[\s\S]|[\s\S]/gu) ?? []
  let at = 0
  let words: Words[] = []
  /** The sum and its like: what they are taken of stands apart from their limits. */
  let isBehindLarge = false
  /** The same for `log₂ x`, but not for `log(x)`. */
  let isBehindName = false

  const last = (): string => words.at(-1)?.text.at(-1) ?? ''
  const put = (text: string, how: Pick<Words, 'up' | 'down'> = {}): void => {
    const before = words.at(-1)
    if (before && before.up === how.up && before.down === how.down) before.text += text
    else if (text !== '') words.push({ ...how, text })
  }
  const room = (): void => {
    if (last() !== '' && !/\s/.test(last())) put(' ')
  }
  /** What one thing gives, apart from what stands before it. */
  const apart = (read: () => void): Words[] => {
    const before = words
    words = []
    read()
    const own = words
    words = before
    return own
  }
  const add = (some: readonly Words[]): void => {
    for (const { text, up, down } of some) put(text, { ...(up && { up }), ...(down && { down }) })
  }
  const skip = (): void => {
    while (/^\s+$/.test(signs[at] ?? '')) at++
  }

  /** A group `{…}`, or the one sign that stands there instead. */
  const group = (deep: number): Words[] => {
    skip()
    return apart(() => {
      if (signs[at] !== '{') return one(deep + 1)
      at++
      until('}', deep + 1)
    })
  }
  const until = (end: string, deep: number): void => {
    while (at < signs.length && signs[at] !== end) one(deep)
    if (at >= signs.length) throw new Unknown()
    at++
  }
  const textOfGroup = (): string => {
    skip()
    if (signs[at] !== '{') throw new Unknown()
    const from = ++at
    for (let open = 1; open > 0; at++) {
      if (at >= signs.length) throw new Unknown()
      open += signs[at] === '{' ? 1 : signs[at] === '}' ? -1 : 0
    }
    return signs.slice(from, at - 1).map((sign) => (/^\\[^A-Za-z]$/.test(sign) ? sign.slice(1) : sign)).join('')
  }
  /** As a part of a longer one: with brackets, where its own signs would belong to what stands around it. */
  const asOne = (some: readonly Words[]): Words[] => {
    const all = trimmed(some)
    const text = all.map((word) => word.text).join('')
    return /^[\p{L}\p{N}.,'′%€$\u0300-\u036f]*$/u.test(text) || /^\([^()]*\)$/.test(text) ? all : [{ text: '(' }, ...all, { text: ')' }]
  }

  const one = (deep: number): void => {
    if (deep > DEEPEST) throw new Unknown()
    const sign = signs[at++]
    if (sign === undefined) throw new Unknown()
    if (/^\s$/.test(sign) || sign === '&') return
    if (isBehindLarge && sign !== '^' && sign !== '_' && !/^\\(?:no)?limits$/.test(sign)) {
      isBehindLarge = false
      room()
    }
    if (isBehindName && !/^[\^_{]$/.test(sign) && !/^\\(?:no)?limits$/.test(sign)) {
      isBehindName = false
      if (/^(?:[\p{L}\p{N}]|\\(?!left|right)[A-Za-z]+)/u.test(sign)) room()
    }
    if (sign === '{') return until('}', deep + 1)
    if (sign === '}') throw new Unknown()
    if (sign === '~') return room()
    if (sign === '^' || sign === '_') {
      const before = [isBehindLarge, isBehindName]
      ;[isBehindLarge, isBehindName] = [false, false]
      const inside = trimmed(group(deep))
      ;[isBehindLarge, isBehindName] = before as [boolean, boolean]
      // a little sign above another one has no place of its own
      if (inside.some(({ up, down }) => up || down)) throw new Unknown()
      const text = inside.map((word) => word.text).join('').replace(/(?<=\S) (?=\S)/g, '')
      if (sign === '^' && /^(?:∘|°|′+)$/.test(text)) return put(text.replace('∘', '°'))
      return put(text, sign === '^' ? { up: true } : { down: true })
    }
    if (!sign.startsWith('\\')) {
      // a minus that belongs to a number stands right before it
      if (sign === '-') return /^$|[\s(=[{]$/.test(last()) ? put('−') : between('−')
      return BETWEEN.has(sign) ? between(sign) : put(sign)
    }
    const name = sign.slice(1)
    if (name === '\\') return put('\n')
    if (ROOM.has(name)) return room()
    if (NOTHING.has(name)) {
      // `\left.` opens something that nobody sees
      if ((name === 'left' || name === 'right') && signs[at] === '.') at++
      return
    }
    if (/^[%$&#_{}]$/.test(name)) return put(name)
    if (name === '|') return put('‖')
    if (TEXTS.has(name.replace('*', ''))) return put(textOfGroup())
    if (LOOKS.has(name)) return add(group(deep))
    if (/^[dtc]?frac$/.test(name)) {
      const [above, below] = [group(deep), group(deep)]
      // 2 and a half is not 21/2
      if (/\p{N}$/u.test(last())) put('\u00a0')
      add(asOne(above)); put('/'); add(asOne(below))
      return
    }
    if (name === 'binom') {
      const [above, below] = [group(deep), group(deep)]
      put('('); add(above); put(' over '); add(below); put(')')
      return
    }
    if (name === 'sqrt') {
      skip()
      const root = signs[at] === '[' ? (at++, apart(() => until(']', deep + 1))) : []
      if (root.length > 0) put(root.map(({ text }) => text).join(''), { up: true })
      const inside = group(deep)
      put('√'); add(asOne(inside))
      return
    }
    if (ABOVE[name] !== undefined) {
      const inside = trimmed(group(deep))
      const [only] = inside
      if (inside.length !== 1 || !/^\p{L}$/u.test(only!.text)) throw new Unknown()
      return put(`${only!.text}${ABOVE[name]}`)
    }
    if (name === 'begin' || name === 'end') {
      if (!/^(?:aligned?|equation|gather(?:ed)?|split|multline|displaymath|math)\*?$/.test(textOfGroup())) throw new Unknown()
      return
    }
    if (NAMES.has(name)) {
      if (/[\p{L}\p{N})]$/u.test(last())) room()
      put(name)
      isBehindName = true
      return
    }
    const known = SIGNS[name]
    if (known === undefined) throw new Unknown()
    if (/^(?:sum|prod|i?int|oint)$/.test(name)) isBehindLarge = true
    return BETWEEN.has(known) ? between(known) : put(known)
  }
  const between = (sign: string): void => {
    room()
    put(`${sign}${/[+−±∓]/.test(sign) && !/\S/.test(words.map(({ text }) => text).join('').slice(0, -sign.length)) ? '' : ' '}`)
  }

  try {
    while (at < signs.length) one(0)
  } catch (error) {
    if (error instanceof Unknown) return null
    throw error
  }
  const all = trimmed(words.map((word) => ({ ...word, text: word.text.replace(/ {2,}/g, ' ').replace(/ *\n */g, '\n') })))
  return all.length > 0 ? all : null
}

function trimmed(words: readonly Words[]): Words[] {
  const all = words.map((word) => ({ ...word }))
  if (all[0]) all[0].text = all[0].text.trimStart()
  if (all.length > 0) all.at(-1)!.text = all.at(-1)!.text.trimEnd()
  return all.filter(({ text }) => text !== '')
}

const SAYS_FORMULA = /\\[A-Za-z]|[\^_{=<>+]/
/** So long is no formula, but two amounts of dollars far from each other. */
const LONGEST = 2_000
/** What begins here, if it is a formula. `$5 and $10` is none, and `$HOME/$USER` is none either. */
export function mathAt(src: string): { raw: string; latex: string } | null {
  const some = src.slice(0, LONGEST)
  const [raw, double, round, square] = /^(?:\$\$([^$]+)\$\$|\\\(([\s\S]+?)\\\)|\\\[([\s\S]+?)\\\])/.exec(some) ?? []
  // "\\[EXTERNAL\\]" is a word in brackets that somebody wrote by the rules
  if (raw !== undefined) return square !== undefined && !SAYS_FORMULA.test(square.replace(/\\[^A-Za-z]/g, '')) ? null : { raw, latex: (double ?? round ?? square)! }
  const [single, latex] = /^\$(?![\s$])((?:\\[\s\S]|[^\\$\n]|\n(?!\s*\n))+?)(?<!\s)\$(?![\d\p{L}])/u.exec(some) ?? []
  return single !== undefined && (SAYS_FORMULA.test(latex!) || /^[A-Za-z]$/.test(latex!)) && !/^[A-Z][A-Z0-9_]{2,}/.test(latex!) ? { raw: single, latex: latex! } : null
}
