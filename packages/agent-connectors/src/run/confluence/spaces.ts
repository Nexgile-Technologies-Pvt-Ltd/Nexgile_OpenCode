/**
 * Spaces: what one is, a new one, a change of its name and text, its pages as a tree, its labels.
 *
 * - The cloud reads them with version 2 and makes and changes them with version 1: https://developer.atlassian.com/cloud/confluence/rest/v1/api-group-space/.
 *   Version 2 makes one too, but only where a site has roles, and only it knows templates: https://developer.atlassian.com/cloud/confluence/rest/v2/api-group-space/#api-spaces-post
 * - Own servers: https://developer.atlassian.com/server/confluence/rest/v10223/api-group-space/
 *
 * The key of a space is there once, so what is lost on the way is found by it.
 */
import { BadInput } from '../../calls/fill.ts'
import type { Json, JsonObject } from '../../json.ts'
import { inAnswer, isText, NOTHING_BEGUN, squeezed, textOrNull } from '../common.ts'
import type { AppFunction } from '../index.ts'
import type { Show } from '../shown.ts'
import { type Asks, type Content, contentOf, get, type PageV2, pageIn, PERSONAL, some, spaceIdOf, spaceIn, type Way } from './shared.ts'
import { ourselves } from './who.ts'

/** A space with everything that is said of it. */
interface Whole { key: string; name: string; about: string | null; isPersonal: boolean; isArchived: boolean; home: string | null }
interface SpaceV2 { id: string; key: string; name: string; type: string; status: string; homepageId?: string | null; description?: { plain?: { value?: string } } | null }
interface SpaceOwn { id: number; key: string; name: string; type: string; status?: string; homepage?: { id: string | number }; description?: { plain?: { value?: string } } }

const PLAIN = 'description-format'
async function wholeSpace(way: Way, parts: Asks, key: string): Promise<Whole | null> {
  if (way.isCloud) {
    const [one] = await some<SpaceV2>(parts, { path: '/api/v2/spaces', query: { keys: key, [PLAIN]: 'plain' } }, 1)
    return one === undefined ? null : { key: one.key ?? key, name: one.name, about: squeezed(one.description?.plain?.value ?? '') || null, isPersonal: one.type === PERSONAL, isArchived: one.status === 'archived', home: one.homepageId ?? null }
  }
  const { value, status } = await get(parts, '/rest/api/space/{space}', { space: key }, { expand: 'description.plain,homepage' }, { takes: [404] })
  if (status === 404) return null
  const one = value as unknown as SpaceOwn
  return { key: one.key ?? key, name: one.name, about: squeezed(one.description?.plain?.value ?? '') || null, isPersonal: one.type === PERSONAL, isArchived: one.status === 'archived', home: textOrNull(one.homepage?.id) }
}
async function thereSpace(way: Way, parts: Asks, key: string): Promise<Whole> {
  const found = await wholeSpace(way, parts, key)
  if (found === null) throw new BadInput(`There is no space "${key}", or the account may not see it.`)
  return found
}
const shown = ({ key, ...one }: Whole): JsonObject => ({ space: key, ...one })
const readSpace = (way: Way): AppFunction => async ({ input, ask }) => shown(await thereSpace(way, { ask }, spaceIn(input)))

// ── A new one ─────────────────────────────────────────────────────────────────

/** https://support.atlassian.com/confluence-cloud/docs/choose-a-space-key/ */
const newKeyIn = ({ space }: JsonObject): string => {
  if (typeof space !== 'string' || !/^[A-Za-z0-9]{1,255}$/.test(space)) throw new BadInput('The key of a new space has letters and digits only, such as "MOVE27".')
  return space.toUpperCase()
}
const lineIn = (value: Json | undefined, name: string): string => {
  if (!isText(value) || /[\r\n]/.test(value)) throw new BadInput(`"${name}" has to be one line with something in it.`)
  return value.trim()
}
const aboutIn = (about: Json | undefined): JsonObject => (isText(about) ? { description: { plain: { value: about.trim(), representation: 'plain' } } } : {})
const isTaken = (key: string, name: string) => new BadInput(`There is a space with the key "${key}" already: "${name}".`)
const makeSpace = (way: Way): AppFunction => async ({ input, known, writeDown, ask }) => {
  const [key, name] = [newKeyIn(input), lineIn(input.name, 'name')]
  const there = await wholeSpace(way, { ask }, key)
  if (there !== null) throw isTaken(key, there.name)
  if (known === null) await writeDown({ isNew: true })
  const space: JsonObject = { key, name, ...aboutIn(input.about) }
  if (isText(input.template)) {
    if (!way.isCloud) throw new BadInput('Confluence Data Center takes no template with a new space. Leave "template" out.')
    const text: JsonObject = isText(input.about) ? { description: { value: input.about.trim(), representation: 'plain' } } : {}
    await ask({ method: 'POST', path: '/api/v2/spaces', body: '${input.space}' }, { space: { key, name, ...text, createPrivateSpace: input.isPrivate === true, templateKey: input.template.trim() } })
  } else await ask({ method: 'POST', path: `/rest/api/space${input.isPrivate === true ? '/_private' : ''}`, body: '${input.space}' }, { space })
  // the answer of the call does not say which page is the first one
  return shown((await wholeSpace(way, { ask }, key)) ?? { key, name, about: null, isPersonal: false, isArchived: false, home: null })
}
const madeSpace = (way: Way): AppFunction => async ({ input, known, ask }) => {
  if (known === null) return NOTHING_BEGUN
  const found = await wholeSpace(way, { ask }, newKeyIn(input))
  return { found: found !== null && found.name === lineIn(input.name, 'name') ? [shown(found)] : [] }
}
const shownSpace = (way: Way): Show => async ({ input, known, ask }) => {
  const [key, name] = [newKeyIn(input), lineIn(input.name, 'name')]
  const there = known === null ? await wholeSpace(way, { ask }, key) : null
  if (there !== null) throw isTaken(key, there.name)
  return {
    parts: [{ title: `${name} (${key})`, ...(isText(input.about) && { text: input.about.trim() }) }],
    rights: [{ who: (await ourselves(way, { ask })).name, standsFor: 'us', before: null, after: 'own' }, ...(input.isPrivate === true ? [] : [{ who: 'Confluence', standsFor: 'everybody' as const, before: null, after: 'read' }])],
  }
}

// ── A change ──────────────────────────────────────────────────────────────────

/** The same twice is as once, so it goes again when no answer came. */
const changeSpace = (way: Way): AppFunction => async ({ input, known, writeDown, ask }) => {
  const key = spaceIn(input)
  const home = input.home === undefined ? null : pageIn(input, 'home')
  if (input.name === undefined && input.about === undefined && home === null) throw new BadInput('Say what to change: the input has nothing beside the space.')
  const now = await thereSpace(way, { ask }, key)
  if (home !== null) {
    const { value } = way.isCloud ? await get({ ask }, '/api/v2/pages/{page}', { page: home }) : { value: (await contentOf({ ask }, home, { expand: 'space' })) as unknown as Json }
    const isIts = way.isCloud ? (value as unknown as PageV2).spaceId === (await spaceIdOf({ ask }, key)) : (value as unknown as Content).space?.key.toUpperCase() === key.toUpperCase()
    if (!isIts) throw new BadInput('The first page of a space has to be one of its own pages.')
  }
  const before = (known?.before as JsonObject | undefined) ?? { name: now.name, about: now.about, home: now.home }
  if (known === null) await writeDown({ before }, 'before')
  const name = input.name === undefined ? now.name : lineIn(input.name, 'name')
  // an own server wants the key and the name with every change
  const space: JsonObject = { ...(!way.isCloud && { key: now.key }), name, ...(input.about !== undefined && { description: { plain: { value: String(input.about ?? '').trim(), representation: 'plain' } } }), ...(home !== null && { homepage: { id: home } }) }
  await ask({ method: 'PUT', path: '/rest/api/space/{space}', body: '${input.data}' }, { space: now.key, data: space }, { mayRepeat: true })
  return { ...shown(await thereSpace(way, { ask }, key)), before }
}

// ── Its pages as a tree ─────────────────────────────────────────────────────────

/** One entry, with the number of what stands above it and its place among those beside it. A folder of the cloud has pages below it and no text. */
interface Leaf { id: string; title: string; kind: string; parent: string | null; place: number }
const MOST_PAGES = 20_000
async function leavesOf(way: Way, parts: Asks, key: string, note: (words: string) => void): Promise<Leaf[]> {
  if (!way.isCloud) {
    const found = await some<Content & { extensions?: { position?: number | string } }>(parts, { path: '/rest/api/space/{space}/content/page', values: { space: key }, query: { expand: 'ancestors' }, each: 200 }, MOST_PAGES)
    return found.map(({ id, title, ancestors, extensions }) => ({ id: String(inAnswer(id, 'the number of a page')), title, kind: 'page', parent: textOrNull(ancestors?.at(-1)?.id), place: Number(extensions?.position ?? Number.NaN) }))
  }
  const pages = await some<PageV2 & { position?: number | null }>(parts, { path: '/api/v2/spaces/{id}/pages', values: { id: await spaceIdOf(parts, key) }, query: { status: 'current' }, each: 250 }, MOST_PAGES)
  const all = pages.map(({ id, title, parentId, position }): Leaf => ({ id: inAnswer(id, 'the number of a page'), title, kind: 'page', parent: parentId ?? null, place: position ?? Number.NaN }))
  const known = new Set(all.map(({ id }) => id))
  // folders are in no list of pages, so each is asked for by the pages in it, and then for the folder above it
  const open = new Map(pages.flatMap(({ parentId, parentType }) => (isText(parentId) && parentType === 'folder' ? [[parentId, parentType] as const] : [])))
  for (const [id] of open) {
    if (known.has(id)) continue
    known.add(id)
    const { value, status } = await get(parts, '/api/v2/folders/{folder}', { folder: id }, {}, { takes: [401, 403, 404] })
    if (status !== 200) {
      note('The account may not see a folder of this space, so its pages stand at the top.')
      continue
    }
    const { title, parentId, parentType, position } = value as unknown as PageV2 & { position?: number | null }
    all.push({ id, title, kind: 'folder', parent: parentId ?? null, place: position ?? Number.NaN })
    if (isText(parentId) && parentType === 'folder') open.set(parentId, 'folder')
  }
  return all
}
const byPlace = (a: Leaf, b: Leaf): number => (a.place === b.place || Number.isNaN(a.place) || Number.isNaN(b.place) ? 0 : a.place - b.place) || a.title.localeCompare(b.title, 'en', { numeric: true })
/** From the top, each with what is below it right behind it. What stands below something that nobody here may see stands at the top. */
export function asTree(leaves: readonly Leaf[], from: string | null, levels: number): Array<Leaf & { level: number }> {
  const known = new Map(leaves.map((one) => [one.id, one]))
  const below = new Map<string | null, Leaf[]>()
  for (const one of leaves) {
    const above = one.parent !== null && known.has(one.parent) ? one.parent : null
    below.set(above, [...(below.get(above) ?? []), one])
  }
  const all: Array<Leaf & { level: number }> = []
  // no page more than once, whatever a system says of what is above what
  const seen = new Set<string>()
  const open = (below.get(from) ?? []).sort(byPlace).map((leaf) => ({ leaf, level: 1 })).reverse()
  while (open.length > 0) {
    const { leaf, level } = open.pop()!
    if (seen.has(leaf.id)) continue
    seen.add(leaf.id)
    all.push({ ...leaf, level })
    if (level < levels) open.push(...(below.get(leaf.id) ?? []).sort(byPlace).map((one) => ({ leaf: one, level: level + 1 })).reverse())
  }
  return all
}
const listPages = (way: Way): AppFunction => async ({ input, limit, ask, note }) => {
  const { key } = await thereSpace(way, { ask }, spaceIn(input))
  const from = input.below === undefined ? null : pageIn(input, 'below')
  const leaves = await leavesOf(way, { ask }, key, note)
  if (from !== null && !leaves.some(({ id }) => id === from)) throw new BadInput(`The space "${key}" has no page ${from}, or the account may not see it.`)
  if (leaves.length >= MOST_PAGES) note(`This space has more than ${MOST_PAGES} pages, and only so many are read.`)
  const tree = asTree(leaves, from, typeof input.levels === 'number' ? input.levels : Number.POSITIVE_INFINITY)
  const isIn = new Set(tree.map(({ id }) => id))
  return { pages: tree.slice(0, limit + 1).map(({ id, title, kind, parent, level }) => ({ page: id, title, kind, level, parent: parent !== null && (isIn.has(parent) || parent === from) ? parent : null })) }
}

// ── Its labels ────────────────────────────────────────────────────────────────

const listLabels = (way: Way): AppFunction => async ({ input, limit, ask }) => {
  const { key } = await thereSpace(way, { ask }, spaceIn(input))
  const words = isText(input.words) ? input.words.trim().toLowerCase().split(/\s+/) : []
  const fits = ({ name }: { name: string }) => words.every((word) => name.includes(word))
  const where = way.isCloud ? { path: '/api/v2/spaces/{space}/content/labels', values: { space: await spaceIdOf({ ask }, key) }, query: { sort: 'name' }, each: 250 } : { path: '/rest/api/space/{space}/labels', values: { space: key }, each: 200 }
  const all = await some<{ name: string }>({ ask }, where, limit + 1, fits)
  return { labels: [...new Set(all.map(({ name }) => name))].map((label) => ({ label })) }
}

export const spaceFunctions = (way: Way): Readonly<Record<string, AppFunction>> => ({
  'read-space': readSpace(way), 'make-space': makeSpace(way), 'made-space': madeSpace(way), 'change-space': changeSpace(way), 'list-pages-of-space': listPages(way), 'list-labels-of-space': listLabels(way),
})
export const spaceShows = (way: Way): Readonly<Record<string, Show>> => ({ 'new-space': shownSpace(way) })
