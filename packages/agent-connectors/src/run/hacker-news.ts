/**
 * Hacker News: stories, what people say to them, and who they are. https://github.com/HackerNews/API, and for the search https://hn.algolia.com/api
 *
 * The service gives one thing with one call, so a list is many small calls. It has no limit for them. The search takes 10,000 in an hour from one
 * address (`pace` of the description). A discussion is read from the service itself: the search leaves out what people have written below a comment that
 * was taken away, and does not know in which order the page shows them.
 */
import { BadInput } from '../calls/fill.ts'
import { isObject, type Json, type JsonObject } from '../json.ts'
import { each, got, type Asks } from './asking.ts'
import { isText, mostOf, textOrNull } from './common.ts'
import type { AppFunctions, FunctionParts } from './index.ts'
import { textOfPage, withoutNames } from './texts/page.ts'

/** So many calls are on their way at once: `at_once` of the description. */
const AT_ONCE = 20
/** As many as the page shows, and as many as come from the search when nobody says how many. */
const [ON_A_PAGE, USUAL] = [30, 100]
/** With one call the search gives so many, and not one more behind them. */
const MOST_OF_SEARCH = 1_000
/** A long discussion is cut after this time, and the answer says so. A run waits twenty seconds, and the last questions are on their way then. */
const MOST_READING_MS = 13_000

const half = () => new TypeError('Hacker News gave half an answer.')

interface Item {
  id: number
  type?: 'story' | 'comment' | 'job' | 'poll' | 'pollopt'
  by?: string
  time?: number
  title?: string
  text?: string
  url?: string
  score?: number
  descendants?: number
  kids?: number[]
  parent?: number
  deleted?: true
  dead?: true
}
const linkOf = (id: string | number): string => `https://news.ycombinator.com/item?id=${id}`
const timeOf = (seconds: number | undefined): string => {
  if (typeof seconds !== 'number') throw half()
  return new Date(seconds * 1_000).toISOString()
}

/** The service begins each part with "<p>" and never ends one. Code keeps its lines. */
const wordsOf = (html: string): string => html.split(/<pre><code>([^<]*)<\/code><\/pre>/).map((part, index) => (index % 2 === 1 ? withoutNames(part).trimEnd() : textOfPage(part.replaceAll('<p>', '</p><p>')))).filter((part) => part !== '').join('\n')

/** Null: there is no such number. */
async function itemOf(asks: Asks, id: string | number): Promise<Item | null> {
  const value = await got(asks, '/item/{item}.json', { values: { item: String(id) } })
  if (value === null) return null
  if (!isObject(value) || typeof value.id !== 'number') throw half()
  return value as unknown as Item
}
function itemIn(value: Json | undefined): string {
  const [, linked, plain] = /^(?:(?:https?:\/\/)?(?:news\.ycombinator\.com\/item\?(?:\S*&)?id=|hn\.algolia\.com\/api\/v1\/items\/)(\d{1,12})(?:[&#]\S*)?|(\d{1,12}))$/i.exec(String(value ?? '').trim()) ?? []
  const id = linked ?? plain
  if (id === undefined) throw new BadInput('A story is named by its number, such as 8863, or by its address at Hacker News.')
  return id
}

const kindOf = ({ type, title = '' }: Pick<Item, 'type' | 'title'>): string => (type === 'job' || type === 'poll' ? type : /^Ask HN\b/i.test(title) ? 'ask' : /^Show HN\b/i.test(title) ? 'show' : 'story')
function storyFrom(item: Item): JsonObject {
  if (!isText(item.title)) throw half()
  return {
    story: String(item.id), title: withoutNames(item.title), kind: kindOf(item), ...(isText(item.url) && { address: item.url }), by: item.by ?? '', at: timeOf(item.time),
    points: item.score ?? 0, comments: item.descendants ?? 0, link: linkOf(item.id),
  }
}

// ── The search ───────────────────────────────────────────────────

interface Hit { objectID: string; title?: string | null; url?: string | null; author?: string | null; points?: number | null; num_comments?: number | null; created_at_i?: number; story_text?: string | null; _tags?: string[] }
const storyFromHit = ({ objectID, title, url, author, points, num_comments: comments, created_at_i: at, _tags: tags = [] }: Hit): JsonObject => {
  if (!isText(objectID) || !isText(title ?? undefined)) throw half()
  const type = tags.includes('job') ? 'job' : tags.includes('poll') ? 'poll' : 'story'
  return {
    story: objectID, title: withoutNames(title!), kind: kindOf({ type, title: title! }), ...(isText(url ?? undefined) && { address: url! }), by: author ?? '', at: timeOf(at),
    points: points ?? 0, comments: comments ?? 0, link: linkOf(objectID),
  }
}
interface Search { words?: string; tags: string; from: number | null; to: number | null; points?: number; comments?: number; order: 'best' | 'newest' }
/** The newest first can go on behind the first thousand, because each next question ends where the one before did. */
async function searched(parts: Pick<FunctionParts, 'ask' | 'input' | 'limit' | 'note'>, { words = '', tags, from, to, points, comments, order }: Search): Promise<JsonObject> {
  const most = mostOf(parts, USUAL) + 1
  const found = new Map<string, JsonObject>()
  for (let end = to; ; ) {
    const filters = [from === null ? [] : `created_at_i>=${from}`, end === null ? [] : `created_at_i<=${end}`, points === undefined ? [] : `points>=${points}`, comments === undefined ? [] : `num_comments>=${comments}`].flat()
    const wanted = Math.min(most - found.size + (end === to ? 0 : 1), MOST_OF_SEARCH)
    const value = await got(parts, order === 'best' ? '/search' : '/search_by_date', { at: 'search', query: { query: words, tags, ...(filters.length > 0 && { numericFilters: filters.join(',') }), hitsPerPage: wanted } })
    if (!isObject(value) || !Array.isArray(value.hits)) throw half()
    const hits = value.hits as unknown as Hit[]
    const before = found.size
    for (const hit of hits) found.set(hit.objectID, storyFromHit(hit))
    if (hits.length < wanted || found.size >= most) return { found: [...found.values()].slice(0, most - 1), ...(found.size >= most && { more: true }) }
    if (order === 'best') {
      parts.note(`The search of Hacker News gives the first ${MOST_OF_SEARCH.toLocaleString('en-US')} stories of a question. Ask for less time at once, or for the newest first.`)
      return { found: [...found.values()], more: true }
    }
    const last = hits.at(-1)!.created_at_i!
    // more than a thousand in one second there are not
    if (found.size === before) return { found: [...found.values()] }
    end = last
  }
}
const secondsOf = (value: Json | undefined): number | null => (isText(value) ? Math.floor(Date.parse(value) / 1_000) : null)
const numberIn = (value: Json | undefined): number | undefined => (typeof value === 'number' ? value : undefined)
function periodIn({ since, until }: JsonObject): { from: number | null; to: number | null } {
  const [from, to] = [secondsOf(since), secondsOf(until)]
  if (from !== null && to !== null && from > to) throw new BadInput('"until" is before "since".')
  return { from, to }
}

// ── A discussion ──────────────────────────────────────────────────

interface Said { item: Item; level: number; under: Said | null; answers: Said[] }
/**
 * Level by level, so what is cut is what stands deepest: every first comment is there before the first answer to an answer. What was taken away stays with its
 * place and without its words, because the answers below it are still there.
 */
async function discussionOf(asks: Asks, story: Item, most: number, end: number): Promise<{ said: Said[]; isLate: boolean }> {
  const top: Said[] = []
  let count = 0
  let isLate = false
  let level: Array<{ id: number; under: Said | null }> = (story.kids ?? []).map((id) => ({ id, under: null }))
  for (let depth = 1; level.length > 0 && count < most && !isLate; depth++) {
    const next: typeof level = []
    for (let at = 0; at < level.length && count < most; at += AT_ONCE) {
      if (performance.now() > end) {
        isLate = true
        break
      }
      const some = level.slice(at, at + Math.min(AT_ONCE, most - count))
      const items = await each(some, ({ id }) => itemOf(asks, id), AT_ONCE)
      for (const [index, item] of items.entries()) {
        // what nobody sees any more and nobody has answered is left out, as on the page
        if (item === null || (isGone(item) && (item.kids ?? []).length === 0)) continue
        const { under } = some[index]!
        const said: Said = { item, level: depth, under, answers: [] }
        ;(under?.answers ?? top).push(said)
        count++
        next.push(...(item.kids ?? []).map((id) => ({ id, under: said })))
      }
    }
    level = next
  }
  const inOrder = (all: readonly Said[]): Said[] => all.flatMap((one) => [one, ...inOrder(one.answers)])
  return { said: inOrder(top), isLate }
}
const isGone = ({ deleted, dead }: Item): boolean => deleted === true || dead === true
function commentFrom({ item, level, under }: Said): JsonObject {
  const isTaken = isGone(item)
  return {
    comment: String(item.id), level, ...(under && { under: textOrNull(under.item.id) }), ...(isTaken ? { isTakenAway: true } : { by: item.by ?? '', text: wordsOf(item.text ?? '') }),
    ...(typeof item.time === 'number' && { at: timeOf(item.time) }), link: linkOf(item.id),
  }
}

const LISTS: Readonly<Record<string, string>> = { front_page: 'topstories', best: 'beststories', ask: 'askstories', show: 'showstories', jobs: 'jobstories' }

export const RUN: AppFunctions[string] = {
  top: async (parts) => {
    const { input } = parts
    const most = mostOf(parts, ON_A_PAGE)
    const ids = await got(parts, '/{list}.json', { values: { list: LISTS[String(input.list ?? 'front_page')] ?? LISTS.front_page! } })
    if (!Array.isArray(ids)) throw half()
    const stories: JsonObject[] = []
    for (let at = 0; at < ids.length && stories.length <= most; at += AT_ONCE) {
      const items = await each(ids.slice(at, at + Math.min(AT_ONCE, most + 1 - stories.length)) as number[], (id) => itemOf(parts, id), AT_ONCE)
      stories.push(...items.flatMap((item) => (item === null || isGone(item) ? [] : [storyFrom(item)])))
    }
    return { found: stories.slice(0, most), ...(stories.length > most && { more: true }) }
  },
  newest: (parts) => searched(parts, { tags: '(story,poll)', ...periodIn(parts.input), ...(numberIn(parts.input.points) !== undefined && { points: numberIn(parts.input.points)! }), order: 'newest' }),
  find: (parts) => {
    const { input } = parts
    const by = isText(input.by) ? `,author_${personIn(input.by)}` : ''
    const [points, comments] = [numberIn(input.points), numberIn(input.comments)]
    return searched(parts, { words: String(input.words ?? '').trim(), tags: `(story,poll)${by}`, ...periodIn(input), ...(points !== undefined && { points }), ...(comments !== undefined && { comments }), order: input.order === 'newest' ? 'newest' : 'best' })
  },
  story: async (parts) => {
    const { input, note } = parts
    const end = performance.now() + MOST_READING_MS
    const id = itemIn(input.story)
    let item = await itemOf(parts, id)
    if (item?.type === 'comment') throw new BadInput(`${id} is a comment and no story. It is below ${linkOf(await rootOf(parts, item))}`)
    if (item === null || isGone(item) || item.type === 'pollopt') throw new BadInput(`Hacker News has no story ${id}${item === null ? '' : ', or it was taken away'}.`)
    const most = numberIn(input.most) ?? 200
    const { said, isLate } = most === 0 ? { said: [], isLate: false } : await discussionOf(parts, item, most, end)
    const all = item.descendants ?? said.length
    const heard = said.filter(({ item: one }) => !isGone(one)).length
    if (most > 0 && heard < all) note(`${heard.toLocaleString('en-US')} of ${all.toLocaleString('en-US')} comments are here${isLate ? ', because reading all of them takes too long' : ''}. Those that stand deepest in the discussion are left out.`)
    return { ...storyFrom(item), ...(isText(item.text) && { text: wordsOf(item.text) }), discussion: said.map(commentFrom) }
  },
  person: async (parts) => {
    const name = personIn(parts.input.person)
    const value = await got(parts, '/user/{name}.json', { values: { name } })
    if (value === null) throw new BadInput(`Hacker News knows nobody with the name "${name}". It tells large letters from small ones, and names nobody who has never written anything.`)
    if (!isObject(value) || !isText(value.id)) throw half()
    const { id, created, karma, about, submitted } = value as { id: string; created?: number; karma?: number; about?: string; submitted?: number[] }
    return { person: id, since: timeOf(created), karma: karma ?? 0, ...(isText(about) && { about: wordsOf(about) }), written: submitted?.length ?? 0, link: `https://news.ycombinator.com/user?id=${encodeURIComponent(id)}` }
  },
}
function personIn(value: Json | undefined): string {
  const [, linked, plain] = /^(?:(?:https?:\/\/)?news\.ycombinator\.com\/user\?(?:\S*&)?id=([\w-]{2,15})(?:[&#]\S*)?|@?([\w-]{2,15}))$/i.exec(String(value ?? '').trim()) ?? []
  const name = linked ?? plain
  if (name === undefined) throw new BadInput('A person is named by their name at Hacker News: 2 to 15 letters, digits, "-" and "_".')
  return name
}
/** To which story a comment belongs. */
async function rootOf(asks: Asks, comment: Item): Promise<number> {
  let at: Item | null = comment
  for (let steps = 0; at?.parent !== undefined && steps < 100; steps++) {
    const above: Item | null = await itemOf(asks, at.parent)
    if (above === null) break
    at = above
  }
  return at?.id ?? comment.id
}
