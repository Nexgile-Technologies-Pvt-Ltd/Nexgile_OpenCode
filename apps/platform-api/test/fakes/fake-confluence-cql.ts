/**
 * The search language of Confluence for `fake-confluence.ts`: conditions with `and`, `or`, `not` and parentheses, lists, words, moments (also
 * counted from now: `now("-30m")`), `currentUser()` and the order. A field, a sign or a moment that Confluence would refuse is refused here.
 *
 * https://developer.atlassian.com/cloud/confluence/advanced-searching-using-cql/ and, for each field with its signs, https://developer.atlassian.com/cloud/confluence/cql-fields/
 */

/** What the search knows of one page, comment, file or person. */
export interface Findable {
  type: string
  id: string
  space: string
  labels: string[]
  title: string
  /** The title, the text and the labels. */
  text: string
  parent: string | null
  /** The pages above it. */
  above: string[]
  /** For a comment and a file: the page that it is at. */
  container: string | null
  /** People, each by every name that the search takes. */
  creator: string[]
  contributors: string[]
  created: number
  lastmodified: number
  /** A person. */
  fullname?: string
}
export interface Question {
  fits(one: Findable): boolean
  order: Array<{ field: 'created' | 'lastmodified' | 'title'; isDown: boolean }>
}
interface World { now: number; me: string }

type Token = { kind: 'word' | 'text' | 'sign'; text: string }
class Wrong extends Error {}
const could = (what: string) => new Wrong(`Could not parse cql : ${what}`)

const SIGNS = ['!=', '>=', '<=', '!~', '=', '>', '<', '~', '(', ')', ',']
function tokensOf(cql: string): Token[] {
  const tokens: Token[] = []
  for (let at = 0; at < cql.length;) {
    const rest = cql.slice(at)
    const text = /^(["'])((?:\\.|(?!\1)[^\\])*)\1/s.exec(rest)
    const sign = SIGNS.find((one) => rest.startsWith(one))
    const word = /^[^\s=!<>~(),"']+/.exec(rest)?.[0]
    if (/^\s/.test(rest)) at++
    else if (text) {
      tokens.push({ kind: 'text', text: text[2]!.replace(/\\(.)/gs, '$1') })
      at += text[0].length
    } else if (sign ?? word) {
      tokens.push({ kind: sign ? 'sign' : 'word', text: (sign ?? word)! })
      at += (sign ?? word)!.length
    } else throw could(cql)
  }
  return tokens
}

const MINUTE = 60_000
/** What `now("-4w")` counts in: https://developer.atlassian.com/cloud/confluence/cql-functions/#now-- */
const STEPS: Readonly<Record<string, number>> = { m: MINUTE, h: 60 * MINUTE, d: 1_440 * MINUTE, w: 10_080 * MINUTE, M: 43_200 * MINUTE, y: 525_600 * MINUTE }
function momentOf(text: string): number {
  const at = /^(\d{4})[-/](\d{2})[-/](\d{2})(?: (\d{2}):(\d{2}))?$/.exec(text)
  if (!at) throw could(text)
  return Date.UTC(Number(at[1]), Number(at[2]) - 1, Number(at[3]), Number(at[4] ?? 0), Number(at[5] ?? 0))
}

const CHOICES: Readonly<Record<string, (one: Findable) => string[]>> = {
  type: ({ type }) => [type], id: ({ id }) => [id], content: ({ id }) => [id], space: ({ space }) => [space], 'space.key': ({ space }) => [space], label: ({ labels }) => labels, parent: ({ parent }) => (parent === null ? [] : [parent]),
  ancestor: ({ above }) => above, container: ({ container }) => (container === null ? [] : [container]), creator: ({ creator }) => creator, contributor: ({ contributors }) => contributors,
}
const WORDS: Readonly<Record<string, (one: Findable) => string>> = { title: ({ title }) => title, text: ({ text }) => text, 'user.fullname': ({ fullname = '' }) => fullname }
const MOMENTS = ['created', 'lastmodified'] as const
type Fits = (one: Findable) => boolean
type Value = string | { moment: number }

/** Words are found by how they begin, each of them somewhere in the text, as its index has them. */
function hasWords(text: string, asked: string): boolean {
  const all = text.toLowerCase().split(/[^\p{L}\p{N}]+/u)
  return asked.toLowerCase().split(/\s+/).filter(Boolean).every((word) => {
    const [bare, isOpen] = [word.replace(/\*+$/, ''), word.endsWith('*')]
    return all.some((one) => (isOpen ? one.startsWith(bare) : one === bare)) || bare.split(/[^\p{L}\p{N}]+/u).filter(Boolean).every((part) => all.includes(part))
  })
}

class Parser {
  private at = 0
  constructor(private readonly tokens: Token[], private readonly world: World) {}

  whole(): Question {
    const fits = this.tokens.length === 0 || this.isWord('order') ? () => true : this.any()
    const order: Question['order'] = []
    if (this.takes('order')) {
      if (!this.takes('by')) throw could('order')
      do {
        const field = this.next().text.toLowerCase()
        if (field !== 'created' && field !== 'lastmodified' && field !== 'title') throw could(`order by ${field}`)
        const isDown = this.takes('desc')
        if (!isDown) this.takes('asc')
        order.push({ field, isDown })
      } while (this.takes(','))
    }
    if (this.tokens[this.at]) throw could(this.tokens[this.at]!.text)
    return { fits, order }
  }

  private isWord(word: string): boolean {
    const token = this.tokens[this.at]
    return token !== undefined && token.kind !== 'text' && token.text.toLowerCase() === word
  }
  private takes(word: string): boolean {
    const isIt = this.isWord(word)
    if (isIt) this.at++
    return isIt
  }
  private next(): Token {
    const token = this.tokens[this.at++]
    if (!token) throw could('the end of the query')
    return token
  }
  private any(): Fits {
    const all = [this.every()]
    while (this.takes('or')) all.push(this.every())
    return (one) => all.some((fits) => fits(one))
  }
  private every(): Fits {
    const all = [this.one()]
    while (this.takes('and')) all.push(this.one())
    return (one) => all.every((fits) => fits(one))
  }
  private one(): Fits {
    if (this.takes('not')) {
      const fits = this.one()
      return (one) => !fits(one)
    }
    if (!this.takes('(')) return this.clause()
    const fits = this.any()
    if (!this.takes(')')) throw could('a parenthesis is not closed')
    return fits
  }
  private value(): Value {
    const token = this.next()
    if (token.kind === 'sign') throw could(token.text)
    if (token.kind === 'text' || !this.takes('(')) return token.text
    const given = this.takes(')') ? null : this.next().text
    if (given !== null && !this.takes(')')) throw could(token.text)
    const name = token.text.toLowerCase()
    if (name === 'currentuser' && given === null) return this.world.me
    const step = given === null ? ['', '-', '0', 'm'] : /^([+-]?)(\d+)([mhdwMy])$/.exec(given)
    if (name !== 'now' || !step) throw could(token.text)
    return { moment: this.world.now + (step[1] === '-' ? -1 : 1) * Number(step[2]) * STEPS[step[3]!]! }
  }
  private clause(): Fits {
    const name = this.next()
    const field = name.text.toLowerCase()
    if (name.kind !== 'word') throw could(name.text)
    let sign = this.next().text.toLowerCase()
    if (sign === 'not' && this.takes('in')) sign = 'not in'
    const values: Value[] = []
    if (sign === 'in' || sign === 'not in') {
      if (!this.takes('(')) throw could(`${field} ${sign}`)
      do values.push(this.value())
      while (this.takes(','))
      if (!this.takes(')')) throw could(`${field} ${sign}`)
    } else values.push(this.value())
    return this.held(field, sign, values)
  }
  private held(field: string, sign: string, values: Value[]): Fits {
    const no = () => new Wrong(`The operator '${sign}' is not supported for the field '${field}'`)
    const moment = MOMENTS.find((one) => one === field)
    if (moment) {
      const value = values[0]!
      const at = typeof value === 'string' ? momentOf(value) : value.moment
      const than = ({ '=': (one: number) => one === at, '!=': (one: number) => one !== at, '>': (one: number) => one > at, '>=': (one: number) => one >= at, '<': (one: number) => one < at, '<=': (one: number) => one <= at } as Record<string, (one: number) => boolean>)[sign]
      if (!than) throw no()
      return (one) => than(one[moment])
    }
    const asked = values.map((one) => {
      if (typeof one !== 'string') throw could(field)
      return one
    })
    if (field in WORDS && (sign === '~' || sign === '!~')) return (one) => hasWords(WORDS[field]!(one), asked[0]!) === (sign === '~')
    const of = CHOICES[field] ?? (field === 'title' ? (one: Findable) => [one.title] : undefined)
    if (!of) throw field in WORDS ? no() : new Wrong(`No field exists with name: ${field}`)
    if (!['=', '!=', 'in', 'not in'].includes(sign)) throw no()
    return (one) => of(one).some((is) => asked.some((value) => value.toLowerCase() === is.toLowerCase())) === (sign === '=' || sign === 'in')
  }
}

/** The question, or what Confluence says that is wrong with it. */
export function questionOf(cql: string, world: World): Question | string {
  try {
    return new Parser(tokensOf(cql), world).whole()
  } catch (error) {
    if (error instanceof Wrong) return error.message
    throw error
  }
}
