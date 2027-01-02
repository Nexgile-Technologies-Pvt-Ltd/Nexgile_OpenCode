/** For which elements a rule of a style sheet is. https://www.w3.org/TR/selectors-4/ */
import { unescaped } from './signs.ts'

/** An element, as far as a rule can ask for it. */
export interface Tag {
  name: string
  classes: readonly string[]
  id: string | undefined
  attribute(name: string): string | undefined
  /** The element around it. */
  around: Tag | null
  /** The one before it in the same element. */
  before: Tag | null
  /** 1 for the first one in its element. */
  place: number
}

/** So many signs has a selector that somebody has written, at most. */
const LONGEST = 1_000

type Test = (tag: Tag, work: Work) => boolean
/** One element of a selector, and how it stands to the one behind it: " ", ">", "+" or "~". */
interface Part { key: string; tests: Test[]; way: string }
export interface Selector { parts: readonly Part[]; weight: number }
/** So many steps are left for one page. A page can be made so that each rule looks at each element. */
export interface Work { left: number }

const NAME = /(?:[\w-]|[^\0-\x7f]|\\(?:[\da-f]{1,6}\s?|[^\n]))+/iy
const ATTRIBUTE = /\[\s*([\w:-]+)\s*(?:([~|^$*]?)=\s*(?:"([^"]*)"|'([^']*)'|([^\s\]"']+))\s*([is])?\s*)?\]/iy
/** Only while somebody points at something, or for what a program adds: the words of the page do not change. */
const PASSES = /^(?:hover|active|focus|focus-within|focus-visible|visited|target|before|after|first-line|first-letter|selection|marker|placeholder|backdrop)$/
/** null: we do not know for which elements it is. "never": it changes nothing in a page that somebody only reads. */
export function selectorIn(text: string): Selector | 'never' | null {
  if (text.length > LONGEST) return null
  const parts: Part[] = []
  let [at, weight, isNever] = [0, 0, false]
  let part: Part = { key: '*', tests: [], way: '' }
  let isBegun = false
  const named = (): string | null => {
    NAME.lastIndex = at
    const found = NAME.exec(text)
    if (!found) return null
    at = NAME.lastIndex
    return unescaped(found[0])
  }
  while (at < text.length) {
    const sign = text[at]!
    if (/[\s>+~]/.test(sign)) {
      const ways = /[\s>+~]+/y
      ways.lastIndex = at
      const way = ways.exec(text)![0].trim()
      at = ways.lastIndex
      if (!isBegun || way.length > 1 || at === text.length) return null
      parts.push({ ...part, way: way || ' ' })
      part = { key: '*', tests: [], way: '' }
      isBegun = false
      continue
    }
    if (sign === '*') at++
    else if (sign === '.' || sign === '#') {
      at++
      const name = named()
      if (name === null) return null
      if (sign === '#' || !part.key.startsWith('#')) part.key = `${sign}${name}`
      part.tests.push(sign === '#' ? ({ id }) => id === name : ({ classes }) => classes.includes(name))
      weight += sign === '#' ? 10_000 : 100
    } else if (sign === '[') {
      ATTRIBUTE.lastIndex = at
      const found = ATTRIBUTE.exec(text)
      if (!found) return null
      at = ATTRIBUTE.lastIndex
      part.tests.push(attributeIs(found))
      weight += 100
    } else if (sign === ':') {
      at += text[at + 1] === ':' ? 2 : 1
      const name = named()?.toLowerCase()
      if (name === undefined) return null
      const inside = text[at] === '(' ? text.slice(at + 1, endOf(text, at)) : null
      if (inside !== null) at += inside.length + 2
      if (PASSES.test(name)) isNever = true
      else {
        const test = madeBy(name, inside)
        if (test === null) return null
        part.tests.push(test.is)
        weight += test.weight
      }
    } else {
      const name = named()?.toLowerCase()
      if (name === undefined || isBegun) return null
      part.key = name
      part.tests.push((tag) => tag.name === name)
      weight += 1
    }
    isBegun = true
  }
  if (!isBegun) return null
  return isNever ? 'never' : { parts: [...parts, part], weight }
}

/** Where the bracket ends that opens at `at`. */
function endOf(text: string, at: number): number {
  for (let [deep, here] = [0, at]; here < text.length; here++) {
    if (text[here] === '(') deep++
    else if (text[here] === ')' && --deep === 0) return here
  }
  return text.length
}
/** Its parts, and not those in a bracket. */
export function listed(text: string): string[] {
  const all: string[] = []
  let [from, deep] = [0, 0]
  for (let at = 0; at < text.length; at++) {
    if (text[at] === '(' || text[at] === '[') deep++
    else if (text[at] === ')' || text[at] === ']') deep = Math.max(0, deep - 1)
    else if (text[at] === ',' && deep === 0) {
      all.push(text.slice(from, at).trim())
      from = at + 1
    }
  }
  return [...all, text.slice(from).trim()]
}

function attributeIs([, name = '', way = '', one, two, three, casing]: readonly (string | undefined)[]): Test {
  const own = name.toLowerCase()
  const asked = one ?? two ?? three
  if (asked === undefined) return (tag) => tag.attribute(own) !== undefined
  const isLoose = casing?.toLowerCase() === 'i'
  const as = (text: string): string => (isLoose ? text.toLowerCase() : text)
  const wanted = as(unescaped(asked))
  return (tag, work) => {
    const said = tag.attribute(own)
    if (said === undefined) return false
    work.left -= said.length >> 2
    const value = as(said)
    if (way === '') return value === wanted
    if (way === '|') return value === wanted || value.startsWith(`${wanted}-`)
    if (wanted === '') return false
    return way === '^' ? value.startsWith(wanted) : way === '$' ? value.endsWith(wanted) : way === '*' ? value.includes(wanted) : value.split(/\s+/).includes(wanted)
  }
}

function madeBy(name: string, inside: string | null): { is: Test; weight: number } | null {
  if (name === 'root') return { is: (tag) => tag.around === null, weight: 100 }
  if (name === 'link' || name === 'any-link') return { is: (tag) => tag.name === 'a' && tag.attribute('href') !== undefined, weight: 100 }
  if (name === 'first-child') return { is: (tag) => tag.place === 1, weight: 100 }
  if (name === 'first-of-type') return { is: (tag, work) => ofType(tag, work) === 1, weight: 100 }
  if (name === 'nth-child' || name === 'nth-of-type') {
    const isPlace = inside === null ? null : placesIn(inside)
    return isPlace === null ? null : { is: name === 'nth-child' ? (tag) => isPlace(tag.place) : (tag, work) => isPlace(ofType(tag, work)), weight: 100 }
  }
  if ((name === 'not' || name === 'is' || name === 'where') && inside !== null) {
    const all = listed(inside).map(selectorIn)
    const known = all.filter((one) => one !== null && one !== 'never')
    if (all.includes(null)) return null
    const weight = name === 'where' ? 0 : Math.max(0, ...known.map((one) => one.weight))
    return { is: (tag, work) => known.some((one) => isFor(one, tag, work)) !== (name === 'not'), weight }
  }
  return null
}
function ofType(tag: Tag, work: Work): number {
  let count = 1
  for (let at = tag.before; at !== null && work.left-- > 0; at = at.before) if (at.name === tag.name) count++
  return count
}
/** "odd", "3", "2n+1". */
function placesIn(text: string): ((place: number) => boolean) | null {
  const own = text.replace(/\s+/g, '').toLowerCase()
  const found = own === 'odd' ? ['', '2', '1'] : own === 'even' ? ['', '2', '0'] : /^(?:([+-]?\d{0,6})n)?([+-]?\d{1,6})?$/.exec(own)
  if (!found || own === '') return null
  const [, by, from] = found
  const start = Number(from ?? 0)
  if (by === undefined) return (place) => place === start
  const step = /\d/.test(by) ? Number(by) : Number(`${by}1`)
  return (place) => (step === 0 ? place === start : (place - start) % step === 0 && (place - start) / step >= 0)
}

/** Whether a rule is for this element. Where the work is used up, it is for none. */
export function isFor({ parts }: Selector, tag: Tag, work: Work, at = parts.length - 1): boolean {
  const { tests } = parts[at]!
  if (work.left-- <= 0 || !tests.every((test) => test(tag, work))) return false
  if (at === 0) return true
  const { way } = parts[at - 1]!
  const next = way === ' ' || way === '>' ? 'around' : 'before'
  for (let other = tag[next]; other !== null; other = other[next]) {
    if (isFor({ parts, weight: 0 }, other, work, at - 1)) return true
    if (way === '>' || way === '+' || work.left <= 0) return false
  }
  return false
}
