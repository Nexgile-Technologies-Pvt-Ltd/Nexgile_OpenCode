/**
 * The search language of the made-up GitHub for issues and pull requests: words, quoted words, qualifiers, AND, OR, NOT, "-" and brackets.
 * What the real one refuses is refused here with its words. A qualifier that is not played says so, and finds nothing by chance.
 *
 * Read on 28 December 2026: https://docs.github.com/en/search-github/searching-on-github/searching-issues-and-pull-requests and
 * https://docs.github.com/en/rest/search/search
 */

/** An issue or a pull request, as the search sees it. */
export interface Searched {
  repo: string
  owner: string
  isPull: boolean
  state: 'open' | 'closed'
  isMerged: boolean
  isDraft: boolean
  isPrivate: boolean
  reason: string | null
  status: string | null
  category: string | null
  type: string | null
  labels: readonly string[]
  assignees: readonly string[]
  author: string
  commenters: readonly string[]
  milestone: string | null
  title: string
  body: string
  comments: readonly string[]
  createdAt: number
  updatedAt: number
  closedAt: number | null
}
/** Null: the search says no, with these words. */
export type Test = (one: Searched) => boolean
export class SearchRefused extends Error {}

type Token = { kind: 'word' | 'phrase'; text: string } | { kind: 'qualifier'; name: string; value: string; isNot: boolean } | { kind: '(' | ')' | 'AND' | 'OR' | 'NOT' }

const NAMES = new Set(['is', 'type', 'state', 'repo', 'user', 'org', 'label', 'assignee', 'author', 'commenter', 'milestone', 'status', 'category', 'reason', 'updated', 'created', 'closed', 'in', 'no', 'has', 'involves'])
/** Real ones that nobody has played here. */
const NOT_PLAYED = new Set(['mentions', 'team', 'linked', 'project', 'head', 'base', 'language', 'comments', 'interactions', 'reactions', 'draft', 'review', 'reviewed-by', 'review-requested', 'merged', 'archived', 'closed-by', 'sha', 'parent-issue', 'field'])
const STATUSES = ['draft', 'backlog', 'todo', 'in progress', 'in review', 'done', 'not planned', 'duplicate']

function tokensOf(question: string): Token[] {
  const all: Token[] = []
  const pattern = /\s+|([()])|(-?)([a-z][a-z-]*):("[^"]*"|[^\s()]+)|"([^"]*)"|([^\s()]+)/giy
  for (let match = pattern.exec(question); match; match = pattern.exec(question)) {
    const [, bracket, minus, name, value, phrase, word] = match
    if (bracket) all.push({ kind: bracket as '(' })
    else if (name !== undefined) {
      if (NOT_PLAYED.has(name.toLowerCase())) throw new SearchRefused(`the made-up GitHub does not play the qualifier "${name}"`)
      if (NAMES.has(name.toLowerCase())) all.push({ kind: 'qualifier', name: name.toLowerCase(), value: value!.replace(/^"|"$/g, ''), isNot: minus === '-' })
      else all.push({ kind: 'word', text: `${name}:${value}` })
    } else if (phrase !== undefined) all.push({ kind: 'phrase', text: phrase })
    else if (word === 'AND' || word === 'OR' || word === 'NOT') all.push({ kind: word })
    else if (word !== undefined) all.push({ kind: 'word', text: word })
  }
  return all
}

/** `lookIn`: repositories and owners that this account can search. */
export function searchOf(question: string, lookIn: { repos: ReadonlySet<string>; owners: ReadonlySet<string> }): Test {
  const tokens = tokensOf(question)
  const words = tokens.filter((one) => one.kind === 'word' || one.kind === 'phrase').map((one) => ('text' in one ? one.text : '')).join(' ')
  if (words.length > 256) throw new SearchRefused('The search is longer than 256 characters.')
  if (tokens.filter(({ kind }) => kind === 'AND' || kind === 'OR' || kind === 'NOT').length > 5) throw new SearchRefused('More than five AND / OR / NOT operators were used.')
  if (question.trim() === '') throw new SearchRefused('q is missing')
  const places = tokens.filter((one) => one.kind === 'qualifier').filter(({ name }) => ['repo', 'user', 'org'].includes(name))
  if (places.length > 0 && places.every(({ name, value }) => !(name === 'repo' ? lookIn.repos : lookIn.owners).has(value.toLowerCase()))) throw new SearchRefused('The listed users and repositories cannot be searched either because the resources do not exist or you do not have permission to view them.')
  const fields = tokens.filter((one) => one.kind === 'qualifier').filter(({ name }) => name === 'in').flatMap(({ value }) => value.split(','))
  let at = 0
  const peek = () => tokens[at]
  function either(): Test {
    const all = [every()]
    while (peek()?.kind === 'OR') {
      at++
      all.push(every())
    }
    return (one) => all.some((test) => test(one))
  }
  function every(): Test {
    const all: Test[] = []
    for (let next = peek(); next && next.kind !== ')' && next.kind !== 'OR'; next = peek()) {
      if (next.kind === 'AND') at++
      else all.push(single())
    }
    return (one) => all.every((test) => test(one))
  }
  function single(): Test {
    const token = tokens[at++]!
    if (token.kind === 'NOT') {
      const test = single()
      return (one) => !test(one)
    }
    if (token.kind === '(') {
      const test = either()
      if (peek()?.kind !== ')') throw new SearchRefused('Unbalanced parentheses.')
      at++
      return test
    }
    if (token.kind === 'word' || token.kind === 'phrase') {
      const has = (text: string) => ` ${text.toLowerCase().replaceAll(/[^\p{L}\p{N}]+/gu, ' ')} `.includes(` ${token.text.toLowerCase().replaceAll(/[^\p{L}\p{N}]+/gu, ' ').trim()} `)
      const isIn = (name: string) => fields.length === 0 || fields.includes(name)
      return (one) => (isIn('title') && has(one.title)) || (isIn('body') && has(one.body)) || (isIn('comments') && one.comments.some(has))
    }
    if (token.kind !== 'qualifier') throw new SearchRefused('Unbalanced parentheses.')
    const test = qualified(token.name, token.value)
    return token.isNot ? (one) => !test(one) : test
  }
  const test = either()
  if (at < tokens.length) throw new SearchRefused('Unbalanced parentheses.')
  return test
}

const same = (one: string | null, other: string) => one !== null && one.toLowerCase() === other.toLowerCase()
const isPerson = (login: string, value: string) => same(login, value.startsWith('app/') ? `${value.slice(4)}[bot]` : value)

function qualified(name: string, value: string): Test {
  switch (name) {
    case 'is': case 'state': return stateOf(value.toLowerCase())
    // "type:pr" and "type:issue" are the older words, and any other one is a type of issues
    case 'type': return ['pr', 'issue'].includes(value.toLowerCase()) ? stateOf(value.toLowerCase()) : (one) => same(one.type, value)
    case 'repo': return (one) => same(one.repo, value)
    case 'user': case 'org': return (one) => same(one.owner, value)
    case 'label': return (one) => value.split(',').some((label) => one.labels.some((there) => same(there, label)))
    case 'assignee': return (one) => (value === '*' ? one.assignees.length > 0 : one.assignees.some((login) => isPerson(login, value)))
    case 'author': return (one) => isPerson(one.author, value)
    case 'commenter': return (one) => one.commenters.some((login) => isPerson(login, value))
    case 'involves': return (one) => [one.author, ...one.assignees, ...one.commenters].some((login) => isPerson(login, value))
    case 'milestone': return (one) => same(one.milestone, value)
    case 'status':
      if (!STATUSES.includes(value.toLowerCase())) throw new SearchRefused(`"${value}" is not a status`)
      return (one) => !one.isPull && same(one.status, value)
    case 'category': return (one) => !one.isPull && same(one.category, value.replaceAll('-', '_'))
    case 'reason': return (one) => same(one.reason, value.replaceAll(' ', '_'))
    case 'updated': return times(value, (one) => one.updatedAt)
    case 'created': return times(value, (one) => one.createdAt)
    case 'closed': return times(value, (one) => one.closedAt)
    case 'in': return () => true
    case 'no': case 'has': {
      const has = (one: Searched) => ({ label: one.labels.length > 0, assignee: one.assignees.length > 0, milestone: one.milestone !== null, status: one.status !== null, type: one.type !== null })[value.toLowerCase()]
      return (one) => {
        const is = has(one)
        if (is === undefined) throw new SearchRefused(`the made-up GitHub does not play "${name}:${value}"`)
        return is === (name === 'has')
      }
    }
    default: throw new SearchRefused(`the made-up GitHub does not play the qualifier "${name}"`)
  }
}
function stateOf(value: string): Test {
  switch (value) {
    case 'issue': return (one) => !one.isPull
    case 'pr': return (one) => one.isPull
    case 'open': case 'closed': return (one) => one.state === value
    case 'merged': return (one) => one.isMerged
    case 'unmerged': return (one) => one.isPull && !one.isMerged
    case 'draft': return (one) => one.isDraft
    case 'private': return (one) => one.isPrivate
    case 'public': return (one) => !one.isPrivate
    default: throw new SearchRefused(`the made-up GitHub does not play "is:${value}"`)
  }
}
function times(value: string, of: (one: Searched) => number | null): Test {
  const [, sign, text] = /^(>=|<=|>|<)?(\d{4}-\d\d-\d\d(?:T[\d:]+(?:Z|[+-]\d\d:\d\d))?)$/.exec(value) ?? []
  const at = Date.parse(text ?? '')
  if (Number.isNaN(at)) throw new SearchRefused(`"${value}" is not a recognized date/time format`)
  const isDay = !text!.includes('T')
  const [from, to] = isDay ? [at, at + 86_400_000 - 1] : [at, at + 999]
  return (one) => {
    const time = of(one)
    if (time === null) return false
    return sign === '>=' ? time >= from : sign === '<=' ? time <= to : sign === '>' ? time > to : sign === '<' ? time < from : time >= from && time <= to
  }
}
