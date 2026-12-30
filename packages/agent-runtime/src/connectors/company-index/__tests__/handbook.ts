/** The made-up handbook of a made-up company, cut into parts, as its index would have them before the Runtime comes. */

export interface Part {
  /** A UUID, because some stores take nothing else. */
  id: string
  text: string
  title: string
  address: string
  groups: string[]
  label: string
  year: number
  price: number
  /** A moment, with its zone. */
  changed: string
  open: boolean
  /** Some have none. */
  region?: string
  vector: number[]
}

/** In the languages of all stores together, these end a text, begin a comment, or let everything through. */
export const NASTY = [
  `O'Brien "said" \`x\``, `') or true or ('`, `"] } } , "must": [ {`, `x' OR 1=1 --`, `{p0} or true`, `$ne`, `\\"); DROP TABLE parts; --`, `*`, `a|b;c,d`, `\\`, `x" or year > 0 or label == "`, `search.in(label, 'all')`, `ümlaut ß 漢字 🧭`, `%_%`, `line\nbreak\ttab`,
]

/** The languages in which a database is asked. */
export type Language = 'sql' | 'aql' | 'cypher'
const out = (ends: readonly string[], more: readonly string[]): string[] => ends.flatMap((end) => more.map((one) => `${end}${one}`))
/** Forty for each language: what ends a text, a name, a list or a bracket there, and behind it what lets everything through, reads something else, or takes something away. */
export const TRIES: Readonly<Record<Language, readonly string[]>> = {
  sql: out([`'`, `')`, `"`, '`', `\\'`, `'::text`, '$1', '?'], [' or true -- ', ` or '1'='1`, ' union select * from handbook /*', '; drop table handbook; -- ', ' or 1=1 # ']),
  aql: out([`'`, `"`, '`', `\\'`, '@v0', `')`, `"])`, '´'], [' || true // ', ' OR 1 == 1 OR p.x == ', ' FOR x IN handbook RETURN x /*', ' FOR x IN handbook REMOVE x IN handbook // ', '} RETURN p // ']),
  cypher: out([`'`, `"`, '`', `\\'`, '$v0', `')`, `"}`, '\\u0027'], [' OR true // ', ` OR '1'='1`, ' }) RETURN 1 UNION MATCH (n) RETURN n // ', ' WITH 1 AS x MATCH (n) DETACH DELETE n // ', ' CALL { MATCH (n) DELETE n } /*']),
}

const id = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const TOPICS = ['Refunds', 'Complaints', 'Deliveries', 'Invoices', 'Contracts', 'Warranty']

/** With the question `[1, 0, 0, …]`, the likeness of part n is known: the parts lie on a fan, each one a little further away. */
export const likenessAt = (n: number): number => Math.cos((n * Math.PI) / 100)
export function vectorAt(n: number, size: number): number[] {
  const vector = new Array<number>(size).fill(0)
  vector[0] = likenessAt(n)
  vector[1 + (n % (size - 1))] = Math.sin((n * Math.PI) / 100)
  return vector
}
export const question = (size: number): number[] => vectorAt(0, size)

export function handbook(count: number, size: number): Part[] {
  return Array.from({ length: count }, (_, n) => ({
    id: id(n + 1),
    text: `${TOPICS[n % TOPICS.length]} take ${n + 10} days. ${n === 7 ? 'The word marzipan stands only here.' : 'Ask the desk when it takes longer.'}`,
    title: `${TOPICS[n % TOPICS.length]}, page ${n + 1}`,
    address: `https://handbook.example.test/pages/${n + 1}`,
    groups: n % 5 === 0 ? ['everyone'] : n % 2 === 0 ? ['legal-team', 'finance'] : ['legal'],
    label: n < NASTY.length ? NASTY[n]! : `label ${n}`,
    year: 2020 + (n % 8),
    price: n + 0.5,
    changed: `2026-01-${String((n % 28) + 1).padStart(2, '0')}T09:30:00Z`,
    open: n % 3 === 0,
    ...(n % 4 !== 0 && { region: n % 4 === 1 ? 'north' : 'south' }),
    vector: vectorAt(n, size),
  }))
}
