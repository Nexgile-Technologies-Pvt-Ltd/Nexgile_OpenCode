/**
 * The blocks of a page in Notion, one by one: https://developers.notion.com/reference/block, read on 31 December 2026
 *
 * A text as a whole goes as Markdown (`change-text`). Here are its pieces, for whoever changes one of them and leaves the others as they are.
 */
import type { Block, Inline, ListItem } from '@nexgile/agent-spec/text-tree'
import { BadInput } from '../../calls/fill.ts'
import type { Json, JsonObject } from '../../json.ts'
import { beforeIn, isText, NOTHING_BEGUN } from '../common.ts'
import type { AppFunction, FunctionParts } from '../index.ts'
import { LETTERS_ONLY, inBold, inRuns, markdownOf, meantTree } from '../texts/there.ts'
import { inlineFrom, richFrom } from '../texts/notion.ts'
import { type Asks, dashed, Everybody, fileOf, get, idOf, idsIn, idsOf, itsId, lettersIn, list, maybe, msOf, namedBy, namesOf, one, ourselves, pageAt, pageIn, pagesOf, partOf, peopleBy, sinceAttempt, storeOf, UUID } from './shared.ts'

const BLOCK = '/blocks/{block}'
const CHILDREN = '/blocks/{block}/children'
/** Our words for the kinds of blocks that say something else over there. */
const KINDS: Readonly<Record<string, string>> = {
  bulleted_list_item: 'bullet', numbered_list_item: 'number', to_do: 'todo', child_page: 'page', child_database: 'database', bookmark: 'link', embed: 'link', link_preview: 'link', link_to_page: 'link', column_list: 'columns', synced_block: 'synced',
}
const kindOf = (type: string): string => KINDS[type] ?? type
const typeOf = (block: JsonObject): string => (isText(block.type) ? block.type : 'unsupported')
const blockId = (block: JsonObject): string => itsId(block, 'the number of a block')
const aboutOf = (block: JsonObject): JsonObject => (block[typeOf(block)] as JsonObject | undefined) ?? {}
const FILES: ReadonlySet<string> = new Set(['image', 'video', 'audio', 'pdf', 'file'])
/** What stands below these has a page or a database of its own. */
const OWN: ReadonlySet<string> = new Set(['child_page', 'child_database'])
/** So deep a page is read, and so many requests a page is worth: each block with something inside costs one. */
const [MOST_LEVELS, MOST_INSIDE] = [4, 60]

const blockIn = (value: Json | undefined, field = 'block'): string => {
  const given = isText(value) ? value.trim() : ''
  if (!UUID.test(given)) throw new BadInput(`"${field}" has to be the number of a block, as "read-blocks" gives it.`)
  return dashed(given)
}
const blockAt = async (parts: Asks, block: string): Promise<JsonObject> => one(await get(parts, { path: BLOCK, values: { block } }))
/** The page around a block, however deep it lies. */
async function pageAround(parts: Asks, block: JsonObject): Promise<string | null> {
  for (let [at, steps] = [block, 0]; steps < 20; steps++) {
    const { page_id: page, block_id: above } = (at.parent as JsonObject | undefined) ?? {}
    if (isText(page)) return page
    if (!isText(above)) return null
    at = await blockAt(parts, above)
  }
  return null
}
/** The block that somebody names, and it stands in the page that they name: the settings of an area know pages and no blocks. */
async function blockOf(parts: Asks, page: string, block: string, isOpen = true): Promise<JsonObject> {
  const found = await blockAt(parts, block)
  if (OWN.has(typeOf(found))) throw new BadInput(`This is a ${kindOf(typeOf(found))} below, and no piece of the text. ${typeOf(found) === 'child_page' ? '"trash-page" and "rename-page"' : '"trash-database" and "change-database"'} are for it.`)
  if ((await pageAround(parts, found)) !== page) throw new BadInput('This block stands in another page.')
  if (isOpen && found.in_trash === true) throw new BadInput('This block is in the trash. "restore-block" takes it out.')
  return found
}
async function openPage(parts: Asks, page: string): Promise<void> {
  if ((await pageAt(parts, page)).in_trash === true) throw new BadInput('This page is in the trash. "restore-page" takes it out.')
}

// ── Reading ───────────────────────────────────────────────────────────────────

const richIn = (block: JsonObject): Json => aboutOf(block).rich_text ?? aboutOf(block).caption ?? null
const asMarkdown = (rich: Json, names: ReadonlyMap<string, string>): string => markdownOf([{ kind: 'paragraph', inside: inlineFrom(rich, names) }])
const plain = (rich: Json | undefined): string => list<JsonObject>(rich).map((each) => String(each.plain_text ?? '')).join('')
function wordsIn(block: JsonObject, names: ReadonlyMap<string, string>): string {
  const [type, about] = [typeOf(block), aboutOf(block)]
  if (type === 'code') return plain(about.rich_text)
  if (type === 'table_row') return list<Json>(about.cells).map((cell) => asMarkdown(cell, names)).join(' | ')
  if (type === 'equation') return String(about.expression ?? '')
  if (OWN.has(type)) return String(about.title ?? '')
  const words = asMarkdown(richIn(block), names)
  return KINDS[type] === 'link' && isText(about.url) ? `${words}${words === '' ? '' : ' '}${about.url}` : words
}
function blockFrom(block: JsonObject, { under, level, isCut }: Seen, names: ReadonlyMap<string, string>): JsonObject {
  const [type, about] = [typeOf(block), aboutOf(block)]
  const link = FILES.has(type) ? String(partOf(about.file, 'url') ?? '') : ''
  return {
    block: idOf(block), kind: kindOf(type), text: wordsIn(block, names), under, level, isDone: type === 'to_do' ? about.checked === true : null, language: type === 'code' ? (about.language ?? null) : null,
    file: storeOf(link) === null ? null : fileOf(link), hasMore: isCut,
  }
}
interface Seen { block: JsonObject; under: string | null; level: number; isCut: boolean }
const readBlocks: AppFunction = async (parts) => {
  const { input, limit, note } = parts
  const page = pageIn(input)
  const from = input.block === undefined ? page : blockId(await blockOf(parts, page, blockIn(input.block)))
  const all: Seen[] = []
  let asked = 0
  const read = async (at: string, under: string | null, level: number): Promise<void> => {
    asked++
    for (const block of await pagesOf(parts, { path: CHILDREN, values: { block: at } }, {}, { most: limit + 1 - all.length })) {
      if (all.length > limit) return
      const hasInside = block.has_children === true && !OWN.has(typeOf(block))
      const isCut = hasInside && (level + 1 >= MOST_LEVELS || asked >= MOST_INSIDE)
      all.push({ block, under, level, isCut })
      if (hasInside && !isCut) await read(blockId(block), blockId(block), level + 1)
    }
  }
  await read(from, input.block === undefined ? null : from, 0)
  if (all.some(({ isCut }) => isCut)) note('Some blocks have more inside than was read: those with "hasMore". Ask for one of them with "block".')
  const names = namesOf(await peopleBy(parts, all.flatMap(({ block }) => idsIn('rich_text', richIn(block)))))
  return { blocks: all.slice(0, limit + 1).map((seen) => blockFrom(seen.block, seen, names)) }
}

// ── New ones ──────────────────────────────────────────────────────────────────

/** "a limit of 100 block children that can be appended by a single API request", and "up to two levels of nesting" */
const [MOST_ADDED, DEEPEST] = [100, 2]
/** "Rich text object: text.content 2000 characters", and at most 100 of them */
const LONGEST_CODE = 200_000
const LANGUAGES: Readonly<Record<string, string>> = { sh: 'shell', js: 'javascript', ts: 'typescript', py: 'python', yml: 'yaml', md: 'markdown', rb: 'ruby', text: 'plain text', txt: 'plain text' }
const KNOWN_LANGUAGES = new Set(['bash', 'c', 'c++', 'c#', 'css', 'dart', 'diff', 'docker', 'go', 'graphql', 'html', 'java', 'javascript', 'json', 'kotlin', 'latex', 'lua', 'makefile', 'markdown', 'mermaid', 'php', 'plain text', 'powershell', 'python', 'r', 'ruby', 'rust', 'scala', 'shell', 'sql', 'swift', 'typescript', 'xml', 'yaml'])
class Builder {
  constructor(private readonly people: ReadonlyMap<string, string>) {}
  private rich = (inside: readonly Inline[]): JsonObject[] => richFrom([{ kind: 'paragraph', inside: [...inside] }], this.people)
  private of = (type: string, more: JsonObject, inside: readonly Block[] = [], level = 0): JsonObject => {
    if (inside.length > 0 && level >= DEEPEST) throw new BadInput('Lists that lie more than two levels deep cannot be added as blocks. "change-text" with "addText" takes them.')
    return { object: 'block', type, [type]: { ...more, ...(inside.length > 0 && { children: this.all(inside, level + 1) }) } }
  }
  /** A paragraph in front is the text of the entry, and everything else lies inside of it. */
  private item(type: string, { blocks, done }: ListItem, level: number): JsonObject {
    const [first, ...others] = blocks
    const hasText = first?.kind === 'paragraph'
    return this.of(type, { rich_text: this.rich(hasText ? first.inside : []), ...(type === 'to_do' && { checked: done === true }) }, hasText ? others : blocks, level)
  }
  private each(block: Block, level: number): JsonObject[] {
    switch (block.kind) {
      case 'paragraph': return [this.of('paragraph', { rich_text: this.rich(block.inside) })]
      case 'heading': return [this.of(`heading_${Math.min(4, block.level)}`, { rich_text: this.rich(block.inside) })]
      case 'line': return [this.of('divider', {})]
      case 'code': {
        if (block.text.length > LONGEST_CODE) throw new BadInput('This piece of code is too long for one block of Notion.')
        const asked = (block.language ?? '').toLowerCase()
        const language = LANGUAGES[asked] ?? asked
        return [this.of('code', { rich_text: richFrom([{ kind: 'paragraph', inside: [{ kind: 'text', text: block.text }] }], this.people), language: KNOWN_LANGUAGES.has(language) ? language : 'plain text' })]
      }
      case 'quote': { const [first, ...others] = block.blocks; const hasText = first?.kind === 'paragraph'; return [this.of('quote', { rich_text: this.rich(hasText ? first.inside : []) }, hasText ? others : block.blocks, level)] }
      case 'list': return inRuns(block.items).flatMap(({ isTasks, items }) => items.map((item) => this.item(isTasks ? 'to_do' : block.isNumbered ? 'numbered_list_item' : 'bulleted_list_item', item, level)))
      case 'table': {
        const rows = [...(block.head === null ? [] : [block.head.map((cell) => inBold(cell))]), ...block.rows]
        const width = Math.max(1, ...rows.map((row) => row.length))
        if (rows.length > MOST_ADDED) throw new BadInput(`A table of more than ${MOST_ADDED} rows cannot be added as blocks. "change-text" with "addText" takes it.`)
        return [{ object: 'block', type: 'table', table: { table_width: width, has_column_header: block.head !== null, has_row_header: false, children: rows.map((row) => ({ object: 'block', type: 'table_row', table_row: { cells: Array.from({ length: width }, (_, at) => this.rich(row[at] ?? [])) } })) } }]
      }
      case 'part': throw new BadInput(`The text names "${block.what}", which can only stay in the text of the page that it was read from.`)
    }
  }
  all = (blocks: readonly Block[], level = 0): JsonObject[] => blocks.flatMap((block) => this.each(block, level))
}
async function blocksFor(parts: Pick<FunctionParts, 'input' | 'ask'>): Promise<JsonObject[]> {
  const tree = meantTree(String(parts.input.text), LETTERS_ONLY)
  const made = new Builder(await namedBy(new Everybody(parts), tree)).all(tree)
  if (made.length === 0) throw new BadInput('"text" has nothing in it.')
  if (made.length > MOST_ADDED) throw new BadInput(`This text has ${made.length} blocks, and Notion takes ${MOST_ADDED} at once. "change-text" with "addText" takes it.`)
  return made
}
interface Spot { above: string; position: JsonObject }
/** Where they go: after a block, wherever that one lies, or at the begin or the end of the page. */
async function spotFor(parts: Pick<FunctionParts, 'input' | 'ask'>, page: string): Promise<Spot> {
  if (parts.input.after !== undefined && parts.input.atStart === true) throw new BadInput('Say "after" or "atStart", and not both.')
  if (parts.input.after === undefined) return { above: page, position: { type: parts.input.atStart === true ? 'start' : 'end' } }
  const after = await blockAt(parts, blockIn(parts.input.after, 'after'))
  if ((await pageAround(parts, after)) !== page) throw new BadInput('The block in "after" stands in another page.')
  return { above: String(partOf(after.parent, 'block_id') ?? page), position: { type: 'after_block', after_block: { id: blockId(after) } } }
}
/** Its letters, whatever Notion makes of the signs around them. */
const lettersOf = (block: JsonObject): string => `${typeOf(block)} ${lettersIn(richIn(block))}`
/** The blocks at this place that our account has made since our attempt, in their order. */
async function newOnes(parts: Asks & Pick<FunctionParts, 'run'>, above: string): Promise<JsonObject[]> {
  const [us, since] = [await ourselves(parts), sinceAttempt(parts.run)]
  return pagesOf(parts, { path: CHILDREN, values: { block: above } }, {}, { isWanted: (each) => us.has(idOf(each.created_by) ?? '') && msOf(each.created_time) >= since })
}
const addBlocks: AppFunction = async (parts) => {
  const page = pageIn(parts.input)
  const children = await blocksFor(parts)
  await openPage(parts, page)
  const { above, position } = await spotFor(parts, page)
  await parts.writeDown({ before: idsOf(await newOnes(parts, above)) })
  const made = one(await parts.ask({ method: 'PATCH', path: CHILDREN, body: '${input.data}' }, { block: above, data: { children, position } }))
  return { page, blocks: idsOf(list<JsonObject>(made.results).slice(0, children.length)) }
}
const addedBlocks: AppFunction = async (parts) => {
  if (parts.known === null) return NOTHING_BEGUN
  const [page, before, children] = [pageIn(parts.input), beforeIn(parts.known), await blocksFor(parts)]
  const { above } = await spotFor(parts, page)
  const there = (await newOnes(parts, above)).filter((each) => !before.has(blockId(each)))
  const wanted = children.map(lettersOf).join('\n')
  const found = there.flatMap((_, at) => { const some = there.slice(at, at + children.length); return some.map(lettersOf).join('\n') === wanted ? [{ page, blocks: idsOf(some) }] : [] })
  return { found }
}

// ── One that is there ─────────────────────────────────────────────────────────

const changeBlock: AppFunction = async (parts) => {
  const { input, known, writeDown, ask } = parts
  const [page, block] = [pageIn(input), blockIn(input.block)]
  if (input.text === undefined && input.isDone === undefined) throw new BadInput('Say what to change: "text" or "isDone".')
  const found = await blockOf(parts, page, block)
  const [type, about] = [typeOf(found), aboutOf(found)]
  if (input.isDone !== undefined && type !== 'to_do') throw new BadInput('Only a thing to do can be done, and this block is of another kind.')
  let rich: JsonObject[] | null = null
  if (input.text !== undefined) {
    if (!Array.isArray(about.rich_text)) throw new BadInput(`A block of the kind "${kindOf(type)}" has no text of its own.`)
    const tree: Block[] = type === 'code' ? [{ kind: 'paragraph', inside: [{ kind: 'text', text: String(input.text) }] }] : meantTree(String(input.text), LETTERS_ONLY)
    if (tree.length !== 1 || tree[0]!.kind !== 'paragraph') throw new BadInput('A block is one paragraph, without a sign for a heading or a list in front of it: it stays of its kind. "add-blocks" adds more of them.')
    rich = richFrom(tree, await namedBy(new Everybody(parts), tree))
  }
  const people = await peopleBy(parts, idsIn('rich_text', about.rich_text ?? null))
  const was = (known?.was as JsonObject | undefined) ?? { textBefore: wordsIn(found, namesOf(people)), wasDone: type === 'to_do' ? about.checked === true : null }
  if (!known) await writeDown({ was }, 'before')
  await ask({ method: 'PATCH', path: BLOCK, body: '${input.data}' }, { block, data: { [type]: { ...(rich !== null && { rich_text: rich }), ...(input.isDone !== undefined && { checked: input.isDone }) } } }, { mayRepeat: true })
  return { page, block, ...was }
}
const MOST_AT_ONCE = 100
const trash = (isGone: boolean): AppFunction => async (parts) => {
  const [page, blocks] = [pageIn(parts.input), [...new Set(list<string>(parts.input.blocks).map((each) => blockIn(each, 'blocks')))]]
  if (blocks.length === 0 || blocks.length > MOST_AT_ONCE) throw new BadInput(`"blocks" has 1 to ${MOST_AT_ONCE} numbers in it.`)
  const wanted: string[] = []
  // all of them are looked at first, so that nothing is half done
  for (const block of blocks) {
    // an earlier try has taken it away, and nobody heard of it
    const found = parts.known && isGone ? await maybe(() => blockOf(parts, page, block, false)) : await blockOf(parts, page, block, false)
    if (found !== null && (found.in_trash === true) !== isGone) wanted.push(block)
  }
  if (!parts.known) await parts.writeDown({ begun: true })
  for (const block of wanted) {
    if (isGone) await parts.ask({ method: 'DELETE', path: BLOCK }, { block }, { mayRepeat: true, takes: [404] })
    else await parts.ask({ method: 'PATCH', path: BLOCK, body: { in_trash: false } }, { block }, { mayRepeat: true })
  }
  return { page, blocks }
}

export const BLOCK_RUN: Readonly<Record<string, AppFunction>> = {
  'read-blocks': readBlocks, 'add-blocks': addBlocks, 'added-blocks': addedBlocks, 'change-block': changeBlock, 'delete-block': trash(true), 'restore-block': trash(false),
}
