/**
 * A made-up product with a long past, as a Git repository: thousands of merged pull requests over years, each with a few
 * commits, and between them what every such history has: versions raised by a robot, "wip", typing errors, reverts, releases.
 * The same numbers give the same commits on every machine. It is for measuring (PAS-1, docs/specs/work-items.md): nobody
 * needs to read it. The people in it do not exist.
 */
import { mkdirSync, readdirSync } from 'node:fs'
import { git } from './shop-repository.ts'

/** The parts of the product, each with its folder and what people work on in it. */
const PARTS: ReadonlyArray<readonly [string, string, readonly string[]]> = [
  ['catalogue', 'services/catalogue', ['the list of products', 'product pictures', 'categories', 'the filter by colour', 'sizes and variants', 'product descriptions']],
  ['search', 'services/search', ['search results', 'suggestions while typing', 'the search by article number', 'words with accents', 'the order of results']],
  ['basket', 'services/basket', ['the basket', 'the sum of the basket', 'saved baskets', 'quantities', 'the small basket in the menu']],
  ['checkout', 'services/checkout', ['the checkout', 'the address form', 'guest orders', 'the summary before the order', 'delivery days']],
  ['payments', 'services/payments', ['card payments', 'payment by invoice', 'refused cards', 'instalments', 'the list of payments']],
  ['orders', 'services/orders', ['the order history', 'order numbers', 'repeated orders', 'split deliveries', 'cancelled orders']],
  ['shipping', 'services/shipping', ['parcel labels', 'tracking links', 'delivery prices', 'pick-up points', 'deliveries abroad']],
  ['returns', 'services/returns', ['return labels', 'reasons for returns', 'refunds', 'exchanges', 'damaged parcels']],
  ['accounts', 'services/accounts', ['sign-in', 'the password reset', 'address books', 'account deletion', 'two-step sign-in']],
  ['vouchers', 'services/vouchers', ['vouchers', 'gift cards', 'discounts for groups', 'voucher limits', 'seasonal offers']],
  ['reviews', 'services/reviews', ['product reviews', 'review pictures', 'the check of reviews', 'questions about products']],
  ['stock', 'services/stock', ['stock levels', 'the stocktake', 'low stock warnings', 'several warehouses', 'reserved goods']],
  ['reports', 'apps/reports', ['the sales report', 'the monthly export', 'the report of returns', 'charts by region']],
  ['service desk', 'apps/desk', ['the search for customers', 'notes on orders', 'canned answers', 'the queue of questions']],
  ['suppliers', 'services/suppliers', ['purchase orders', 'supplier price lists', 'delivery notes', 'late suppliers']],
  ['newsletter', 'services/newsletter', ['the newsletter', 'unsubscribing', 'topics of the newsletter', 'birthday mails']],
]
const DONE: ReadonlyArray<(what: string) => string> = [
  (w) => `Add ${w}`,
  (w) => `Show ${w} on small phones`,
  (w) => `Make ${w} faster for large customers`,
  (w) => `Fix ${w} when the connection breaks`,
  (w) => `Export ${w} as CSV`,
  (w) => `Let managers change ${w}`,
  (w) => `Keep ${w} for a year`,
  (w) => `Translate ${w} into French`,
  (w) => `Check ${w} before saving`,
  (w) => `Remember the last choice in ${w}`,
  (w) => `Tell the customer when ${w} change`,
  (w) => `Allow several currencies in ${w}`,
]
const SMALL = ['wip', 'fix tests', 'review comments', 'typo', 'more tests', 'clean up', 'first version', 'handle the empty case']
const PEOPLE = ['Ines Vogel <ines@vogelmarkt.test>', 'Tom Arden <tom@vogelmarkt.test>', 'Kaito Mori <kaito@vogelmarkt.test>', 'Lena Brook <lena@vogelmarkt.test>']

/** Numbers that look like chance and are the same each time. */
function chance(seed: number): () => number {
  let state = seed
  return () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0
    return state / 2 ** 32
  }
}

export interface LongHistory {
  merges: number
  /** The first and the last day. */
  from?: string
  to?: string
  /** Commits of each merge. */
  commits?: number
}

interface Merge {
  title: string
  path: string
  number: number
}

/** Input of `git fast-import`, a piece at a time. Mark 1 is the first commit. */
function* stream({ merges, from = '2015-01-05', to = '2026-12-18', commits = 3 }: LongHistory): Generator<string> {
  const next = chance(20_000)
  const pick = <T>(of: readonly T[]): T => of[Math.floor(next() * of.length)]!
  const [begin, end] = [Date.parse(from) / 1_000, Date.parse(to) / 1_000]
  const step = (end - begin) / (merges + 1)
  let mark = 0
  const commit = (ref: string, at: number, message: string, parents: readonly number[], files: ReadonlyArray<readonly [string, string]>): string => {
    const who = `${pick(PEOPLE)} ${Math.round(at)} +0000`
    const text = `${message}\n`
    return [
      `commit ${ref}\nmark :${++mark}\nauthor ${who}\ncommitter ${who}\ndata ${Buffer.byteLength(text)}\n${text}`,
      ...parents.map((p, i) => `${i === 0 ? 'from' : 'merge'} :${p}\n`),
      ...files.map(([path, words]) => `M 100644 inline ${path}\ndata ${Buffer.byteLength(words)}\n${words}\n`),
    ].join('')
  }
  yield commit('refs/heads/main', begin, 'An empty shop', [], [['README.md', 'A shop\n']])
  let head = mark
  /** The last merge, which somebody could take back. */
  let last: Merge | null = null
  for (let i = 1; i <= merges; i++) {
    const at = begin + step * i
    const roll = next()
    if (roll < 0.12) {
      const version = `${1 + (i % 9)}.${i % 20}.${i % 7}`
      yield commit('refs/heads/main', at, `Bump ${pick(['react', 'fastify', 'postgres', 'vite', 'zod'])} from ${version} to ${version.replace(/\d+$/, '9')} (#${i})`, [head], [['package.json', `{"n":${i}}\n`]])
      head = mark
      continue
    }
    const back: Merge | null = roll < 0.14 ? last : null
    // the parts change with the years: half of the work is on the four that are its time's
    const first = Math.floor(((i - 1) / merges) * (PARTS.length - 3))
    const [, folder, things] = next() < 0.5 ? PARTS[first + Math.floor(next() * 4)]! : pick(PARTS)
    const path: string = back?.path ?? `${folder}/src/part-${Math.floor(next() * 40)}.ts`
    const title: string = back ? `Revert "${back.title}"` : `${pick(DONE)(pick(things))}${next() < 0.3 ? ` (VOG-${1 + Math.floor(i / 3)})` : ''}`
    const body = back ? `Reverts vogelmarkt/shop#${back.number}` : title
    let branch = head
    for (let c = 0; c < commits; c++) {
      yield commit('refs/heads/work', at - 86_400 * (commits - c) * 0.3, c === 0 ? title.replace(/ \(.*\)$/, '') : pick(SMALL), [branch], [[c === 0 ? path : `${folder}/src/more-${c}.ts`, `export const n = ${i}${c}\n`]])
      branch = mark
    }
    yield commit('refs/heads/main', at, `Merge pull request #${i} from vogelmarkt/work-${i}\n\n${back ? `${title}\n\n${body}` : title}`, [head, branch], [[path, `export const n = ${i}\n`]])
    head = mark
    last = back ? null : { title, path, number: i }
    if (i % Math.ceil(merges / 24) === 0) yield `tag v${1 + Math.floor((i / merges) * 6)}.${Math.floor(i / Math.ceil(merges / 24)) % 4}.0\nfrom :${head}\ntagger ${PEOPLE[0]} ${Math.round(at)} +0000\ndata 8\nRelease\n\n`
  }
  yield 'reset refs/heads/work\nfrom 0000000000000000000000000000000000000000\n\n'
}

/** Makes the repository in a new or an empty folder. Returns its newest commit. */
export function buildLongHistory(dir: string, history: LongHistory): string {
  mkdirSync(dir, { recursive: true })
  if (readdirSync(dir).length > 0) throw new Error(`${dir} is not empty`)
  git(dir, ['init', '--quiet', '--initial-branch=main'])
  git(dir, ['fast-import', '--quiet', '--force'], Buffer.from([...stream(history)].join('')))
  git(dir, ['reset', '--quiet', '--hard', 'main'])
  return git(dir, ['rev-parse', 'HEAD'])
}
