/**
 * A page in another place, a copy of it, and a page from a template.
 *
 * - The cloud moves and copies with version 1: https://developer.atlassian.com/cloud/confluence/rest/v1/api-group-content---children-and-descendants/
 * - Templates: https://developer.atlassian.com/cloud/confluence/rest/v1/api-group-template/#api-wiki-rest-api-template-page-get
 * - Own servers move a page only below another one, with a change of the page, and have neither copies nor templates for programs.
 *
 * The title of a page is there once in a space, so a copy whose answer is lost is found by it.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { BadInput, NotDone, NotYet } from '../../calls/fill.ts'
import type { JsonObject } from '../../json.ts'
import { afterAnOrder, attemptAt, CLOCKS_MS, inAnswer, isText, NOTHING_BEGUN, stillComing, textOrNull } from '../common.ts'
import type { AppFunction, FunctionParts } from '../index.ts'
import { markOf, nextVersion, wholeText } from './changes.ts'
import { MOST_OF_A_TITLE, type Asks, get, isSameWords, lacks, openPage, type OpenPage, ownAccount, type Page, pageIn, read, some, spaceIdOf, spaceIn, spaceOf, titleIn, type Way } from './shared.ts'
import { staysClosed } from './who.ts'

// ── Another place ─────────────────────────────────────────────────────────────

const PLACES = { below: 'append', before: 'before', after: 'after' } as const
type Place = keyof typeof PLACES
const placeIn = ({ place = 'below' }: JsonObject): Place => {
  if (typeof place !== 'string' || !Object.hasOwn(PLACES, place)) throw new BadInput('"place" is "below", "before" or "after".')
  return place as Place
}
const BESIDE = 'the number of the page beside it'
/** Where a page stands now, so that it can go back there: beside its neighbour, or below the page above it. */
async function whereIs(way: Way, parts: Asks, page: OpenPage): Promise<{ target: string | null; place: Place | null; space: string }> {
  const space = spaceOf(page)
  if (page.parent === null) return { target: null, place: null, space }
  if (way.isCloud) {
    const beside = await way.below(parts, page.parent, 1_000)
    const at = beside.findIndex(({ id }) => id === page.id)
    if (at > 0) return { target: inAnswer(beside[at - 1]!.id, BESIDE), place: 'after', space }
    if (at === 0 && beside.length > 1) return { target: inAnswer(beside[1]!.id, BESIDE), place: 'before', space }
  }
  return { target: page.parent, place: 'below', space }
}
const movePage = (way: Way): AppFunction => async ({ input, run, known, writeDown, ask }) => {
  const [id, target, place] = [pageIn(input), pageIn(input, 'target'), placeIn(input)]
  if (id === target) throw new BadInput('A page cannot stand below or beside itself.')
  if (!way.isCloud && place !== 'below') throw lacks(way, 'moves a page for a program only below another one. Leave "place" out.')
  const [page, other] = [await openPage(way, { ask }, id), await openPage(way, { ask }, target)]
  const above = place === 'below' ? target : other.parent
  if (above === null) throw new BadInput(`"${other.title}" stands at the top of its space. Beside it nobody would find the page, so say below which page it goes.`)
  const space = isText(input.toSpace) ? spaceIn({ space: input.toSpace }) : spaceOf(page)
  if (spaceOf(other).toUpperCase() !== space.toUpperCase()) throw new BadInput(`"${other.title}" is in the space ${other.space}, and "${page.title}" in ${page.space}. Whoever may open the other space would see the page. If that is meant, say so with "toSpace".`)
  if (!way.isCloud && page.space !== other.space) throw lacks(way, 'moves a page into another space only in the browser.')
  const before = known === null ? await whereIs(way, { ask }, page) : (known.before as unknown as Awaited<ReturnType<typeof whereIs>>)
  // a second try finds it there already. Its place among the others is said once more, which ends the same
  if (known === null || place !== 'below' || page.parent !== above) {
    if (page.parent !== above) await staysClosed(way, { ask }, page, above)
    if (known === null) await writeDown({ before: { ...before } }, 'before')
    if (way.isCloud) await ask({ method: 'PUT', path: `/rest/api/content/{page}/move/${PLACES[place]}/{target}` }, { page: id, target }, { mayRepeat: true })
    else await ask({ method: 'PUT', path: '/rest/api/content/{page}', body: '${input.next}' }, { page: id, next: nextVersion(way, page, wholeText(page), { message: markOf(run), above }) })
  }
  return { page: id, title: page.title, parent: above, wasAt: before.target, wasPlace: before.place, fromSpace: before.space === spaceOf(other) ? null : before.space }
}
/** Seen by the page above it, or by its neighbour. One that stands elsewhere goes once more, which ends the same. */
const movedPage = (way: Way): AppFunction => async ({ input, known, ask }) => {
  if (known === null) return NOTHING_BEGUN
  const [page, target, place, before] = [await openPage(way, { ask }, pageIn(input)), pageIn(input, 'target'), placeIn(input), known.before as JsonObject]
  if (page.parent === null || (place === 'below' && page.parent !== target)) return NOTHING_BEGUN
  if (place !== 'below') {
    const beside = await way.below({ ask }, page.parent, 1_000)
    const at = beside.findIndex(({ id }) => id === target)
    if (at < 0 || beside[at + (place === 'after' ? 1 : -1)]?.id !== page.id) return NOTHING_BEGUN
  }
  return { found: [{ page: page.id, title: page.title, parent: page.parent, wasAt: before.target!, wasPlace: before.place!, fromSpace: before.space === spaceOf(page) ? null : before.space! }] }
}
/** To where it stood: the names of what goes in are those of what the other one has given. */
const isBack = (one: AppFunction): AppFunction => async ({ input: { wasAt, wasPlace, fromSpace, ...input }, ...parts }) => {
  const turned = ({ wasAt: target = null, wasPlace: place = null, fromSpace: toSpace = null, ...rest }: JsonObject): JsonObject => ({ ...rest, target, place, toSpace })
  const answer = (await one({ ...parts, input: { ...input, target: wasAt!, place: wasPlace!, ...(isText(fromSpace) && { toSpace: fromSpace }) } })) as JsonObject
  return Array.isArray(answer.found) ? { ...answer, found: (answer.found as JsonObject[]).map(turned) } : turned(answer)
}

// ── A copy ────────────────────────────────────────────────────────────────────

/** https://developer.atlassian.com/cloud/confluence/rest/v1/api-group-content---children-and-descendants/#api-wiki-rest-api-content-id-pagehierarchy-copy-post says no number. More than this is a space, and somebody copies that in the browser. */
const MOST_COPIED = 500
interface Task { finished?: boolean; successful?: boolean; percentageComplete?: number; errors?: Array<{ translation?: string }>; additionalDetails?: { destinationId?: string } }
const [LOOKS, LOOK_MS] = [6, 500]
const PARTS = { copyAttachments: true, copyPermissions: true, copyProperties: true, copyLabels: true, copyCustomContents: true }

/** Made by us since this attempt began, with this title and these words. */
async function madeByUs(way: Way, parts: Asks, run: FunctionParts['run'], { space, title, isOne }: { space: string; title: string; isOne(page: Page): boolean }): Promise<Page | null> {
  const [from, me] = [Date.parse(attemptAt(run)) - CLOCKS_MS, await ownAccount(way, parts)]
  return (await way.called(parts, space, title)).find((one) => one.madeBy?.id === me && Date.parse(one.madeAt) >= from && isOne(one)) ?? null
}
async function howMany(parts: Asks, page: string, most: number): Promise<number> {
  let all = 0
  const open = [page]
  while (open.length > 0 && all <= most) {
    const found = await some<{ id: string }>(parts, { path: '/api/v2/pages/{page}/children', values: { page: open.pop()! }, each: 250 }, most + 1)
    all += found.length
    open.push(...found.map(({ id }) => inAnswer(id, 'the number of a page')))
  }
  return all
}
const copyTitle = (input: JsonObject, page: Page): { title: string; prefix: string } => {
  if (input.alsoBelow !== true) {
    if (!isText(input.title)) throw new BadInput('Give the copy a "title" of its own: a space has each title once.')
    return { title: titleIn(input), prefix: '' }
  }
  if (input.title !== undefined) throw new BadInput('With the pages below, every page needs a new title. Give a "prefix", which stands before each of them, and no "title".')
  if (!isText(input.prefix) || /[\r\n]/.test(input.prefix)) throw new BadInput('Give a "prefix" for the titles, such as "2028: ". A space has each title once.')
  // Confluence sets it before the title as it is
  const title = `${input.prefix}${page.title}`
  if (title.length > MOST_OF_A_TITLE) throw new BadInput(`With this prefix the title has more than ${MOST_OF_A_TITLE} characters.`)
  return { title, prefix: input.prefix }
}
const copyPage = (way: Way): AppFunction => async (parts) => {
  const { input, run, known, now, writeDown, ask } = parts
  const page = await openPage(way, { ask }, pageIn(input))
  const { title, prefix } = copyTitle(input, page)
  const target = input.below === undefined ? page.parent : pageIn(input, 'below')
  // one page can go beside another at the top of the space, and a whole tree only below a page
  if (target === null && input.alsoBelow === true) throw new BadInput('This page stands at the top of its space. Say in "below" under which page the copies go.')
  const other = target === null ? page : await openPage(way, { ask }, target)
  if (known === null) {
    if (spaceOf(other) !== spaceOf(page) && input.toSpace !== other.space) throw new BadInput(`"${other.title}" is in the space ${other.space}, and "${page.title}" in ${page.space}. Whoever may open the other space would see the copy. If that is meant, say so with "toSpace".`)
    await staysClosed(way, { ask }, page, target)
  }
  if (input.alsoBelow !== true) {
    if (known === null) await writeDown({ isBegun: true })
    const { value } = await ask({ method: 'POST', path: '/rest/api/content/{page}/copy', body: '${input.copy}' }, { page: page.id, copy: { ...PARTS, destination: target === null ? { type: 'space', value: page.space } : { type: 'parent_page', value: target }, pageTitle: title } })
    return { page: textOrNull((value as JsonObject).id), title, pages: 1 }
  }
  let task = isText(known?.task) ? known.task : null
  const count = typeof known?.count === 'number' ? known.count : (await howMany({ ask }, page.id, MOST_COPIED)) + 1
  if (count > MOST_COPIED) throw new BadInput(`"${page.title}" has more than ${MOST_COPIED} pages below it. Copy its parts one by one.`)
  if (task === null) {
    if (known !== null) {
      // the order went out, and nobody heard under which number
      const found = await madeByUs(way, { ask }, run, { space: spaceOf(other), title, isOne: () => true })
      if (found !== null) return whole(way, parts, found, count)
      const left = stillComing(now(), known.begunAt)
      if (left > 0) throw new NotYet('No answer came from Confluence, and it may have begun with the copy.', left)
    }
    const begunAt = now().toISOString()
    await writeDown({ count, begunAt })
    const { value } = await ask({ method: 'POST', path: '/rest/api/content/{page}/pagehierarchy/copy', body: '${input.copy}' }, { page: page.id, copy: { ...PARTS, copyDescendants: true, destinationPageId: target, titleOptions: { prefix } } })
    task = textOrNull((value as JsonObject).id)
    // without a number of the order nobody can ask how far it is, so it is looked for later as if no answer had come
    if (task === null) throw new NotYet(COPYING)
    await afterAnOrder(() => writeDown({ count, begunAt, task }), COPYING)
  }
  await finished(parts, task)
  const made = await afterAnOrder(() => madeByUs(way, { ask }, run, { space: spaceOf(other), title, isOne: () => true }), COPYING)
  if (made === null) throw new NotYet(`Confluence has not shown the copy "${title}" yet.`)
  return { page: made.id, title, pages: count }
}
const COPYING = 'Confluence is copying the pages, and how far it is could not be seen.'
async function finished({ ask, wait }: FunctionParts, task: string): Promise<void> {
  for (let look = 1; ; look++) {
    const { value, status } = await afterAnOrder(() => get({ ask }, '/rest/api/longtask/{task}', { task }, {}, { takes: [404] }), COPYING)
    // it is forgotten some time after its end, and then the page says whether it is there
    if (status === 404) return
    const { finished: isOver, successful, percentageComplete: done = 0, errors = [] } = value as unknown as Task
    if (isOver === true && successful === false) throw new NotDone(`Confluence could not copy all of them: ${startOf(errors.map(({ translation }) => translation).filter(isText).join(' '), 500) || 'it does not say why'}.`)
    if (isOver === true) return
    if (look === LOOKS) throw new NotYet(`Confluence is still copying the pages (${Math.round(done)} %).`)
    await afterAnOrder(() => wait(LOOK_MS * look), COPYING)
  }
}
/** All of them have to be there before anybody hears that it is done. */
async function whole(way: Way, { ask }: Asks, { id, title }: Page, count: number): Promise<JsonObject> {
  if ((await howMany({ ask }, inAnswer(id, 'the number of the copy'), MOST_COPIED)) + 1 < count) throw new NotYet(`Confluence is still copying the pages below "${title}".`)
  return { page: id, title, pages: count }
}
const copied = (way: Way): AppFunction => async (parts) => {
  const { input, run, known, ask } = parts
  // with its pages below, the call itself sees how far it is
  if (known === null || input.alsoBelow === true) return NOTHING_BEGUN
  const page = await openPage(way, { ask }, pageIn(input))
  const ours = read(way, page.text)
  const space = input.below === undefined ? spaceOf(page) : spaceOf(await openPage(way, { ask }, pageIn(input, 'below')))
  const found = await madeByUs(way, { ask }, run, { space, title: titleIn(input), isOne: ({ last, text }) => last.number > 1 || isSameWords(read(way, text), ours) })
  return found === null ? NOTHING_BEGUN : { found: [{ page: found.id, title: found.title, pages: 1 }] }
}

// ── From a template ───────────────────────────────────────────────────────────

interface Template { templateId: string; name: string; description?: string; space?: { key?: string }; templateType?: string; body?: { storage?: { value: string } } }
/** What somebody fills in: https://support.atlassian.com/confluence-cloud/docs/create-a-template/ */
interface Field { name: string; type: 'text' | 'long text' | 'choice'; choices: string[] }
const plain = (text: string): string => text.replace(/&(?:#(\d+)|#x([0-9a-f]+)|(amp|lt|gt|quot|apos));/gi, (_, number: string | undefined, hex: string | undefined, name: string | undefined) =>
  (number !== undefined ? String.fromCodePoint(Number(number)) : hex !== undefined ? String.fromCodePoint(Number.parseInt(hex, 16)) : { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[name!.toLowerCase()]!))
const escaped = (text: string): string => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
const attribute = (tag: string, name: string): string | null => { const found = new RegExp(`\\bat:${name}="([^"]*)"`).exec(tag); return found ? plain(found[1]!) : null }
const VARIABLE = /<at:var\b[^>]*?(?:\/>|>\s*<\/at:var>)/g
export function fieldsOf(body: string): Field[] {
  const declared = /<at:declarations>([\s\S]*?)<\/at:declarations>/.exec(body)?.[1] ?? ''
  const all = new Map<string, Field>()
  for (const [whole, kind, inside = ''] of declared.matchAll(/<at:(string|textarea|list)\b[^>]*?(?:\/>|>([\s\S]*?)<\/at:\1>)/g)) {
    const name = attribute(/^<[^>]*>/.exec(whole)![0], 'name')
    if (name === null) continue
    const choices = kind === 'list' ? [...inside.matchAll(/<at:option\b[^>]*>/g)].flatMap(([option]) => attribute(option, 'value') ?? []) : []
    all.set(name, { name, type: kind === 'list' ? 'choice' : kind === 'textarea' ? 'long text' : 'text', choices })
  }
  // one can stand in the text without having been declared
  for (const [variable] of body.matchAll(VARIABLE)) { const name = attribute(variable, 'name'); if (name !== null && !all.has(name)) all.set(name, { name, type: 'text', choices: [] }) }
  return [...all.values()]
}
export function filled(body: string, values: JsonObject): string {
  const fields = fieldsOf(body)
  const unknown = Object.keys(values).filter((name) => !fields.some((one) => one.name === name))
  const names = fields.map(({ name }) => `"${name}"`).join(', ')
  if (unknown.length > 0) throw new BadInput(`The template has no field "${startOf(unknown[0]!, 200)}". ${fields.length === 0 ? 'It has none at all.' : `It has: ${names}.`}`)
  const missing = fields.filter(({ name }) => values[name] === undefined || values[name] === null)
  if (missing.length > 0) throw new BadInput(`Fill in each field of the template. Nothing stands for ${missing.map(({ name }) => `"${name}"`).join(', ')}.`)
  for (const { name, type, choices } of fields) if (type === 'choice' && !choices.includes(String(values[name]))) throw new BadInput(`"${name}" is one of these: ${choices.map((one) => `"${one}"`).join(', ')}.`)
  return body.replace(/<at:declarations>[\s\S]*?<\/at:declarations>/, '').replace(VARIABLE, (variable) => escaped(String(values[attribute(variable, 'name') ?? ''] ?? '')).replace(/\r?\n/g, '<br/>')).trim()
}
/** Those of the space and those of the whole site. */
const templatesIn = async (parts: Asks, space: string | null): Promise<Template[]> => some<Template>(parts, { path: '/rest/api/template/page', query: { ...(space !== null && { spaceKey: space }), expand: 'body' }, each: 100 }, 1_000)
const findTemplates = (way: Way): AppFunction => async ({ input, limit, ask }) => {
  const space = input.space === undefined ? null : spaceIn(input)
  const words = isText(input.words) ? input.words.toLowerCase().trim().split(/\s+/) : []
  const all = [...(space === null ? [] : await templatesIn({ ask }, space)), ...(await templatesIn({ ask }, null))].filter(({ name, description = '' }) => words.every((word) => [name, description].join(' ').toLowerCase().includes(word)))
  return { templates: all.slice(0, limit + 1).map(({ templateId, name, description, space: its, body }) => ({ template: templateId, name, about: isText(description) ? description : null, space: its?.key ?? null, fields: fieldsOf(body?.storage?.value ?? '').map((one) => ({ ...one })) })) }
}
const templateIn = ({ template }: JsonObject): string => {
  if (typeof template !== 'string' || !/^[\w-]{1,100}$/.test(template)) throw new BadInput('"template" is the number of a template from "find-templates".')
  return template
}
const valuesIn = ({ fields }: JsonObject): JsonObject => Object.fromEntries((Array.isArray(fields) ? (fields as JsonObject[]) : []).map(({ name, value }) => [String(name), value ?? '']))
async function pageFrom(way: Way, { input, ask }: Pick<FunctionParts, 'input' | 'ask'>): Promise<{ title: string; space: string; body: string }> {
  const id = templateIn(input)
  const { value, status } = await get({ ask }, '/rest/api/template/{template}', { template: id }, { expand: 'body' }, { takes: [404] })
  if (status === 404) throw new BadInput(`There is no template ${id}, or the account may not see it.`)
  return { title: titleIn(input), space: spaceIn(input), body: filled((value as unknown as Template).body?.storage?.value ?? '', valuesIn(input)) }
}
const fromTemplate = (way: Way): AppFunction => async ({ input, known, writeDown, ask }) => {
  const { title, space, body } = await pageFrom(way, { input, ask })
  const above = input.below === undefined ? null : pageIn(input, 'below')
  const page: JsonObject = { spaceId: await spaceIdOf({ ask }, space), status: 'current', title, ...(above !== null && { parentId: above }), body: { representation: 'storage', value: body } }
  if (known === null) await writeDown({ isBegun: true })
  const { value } = await ask({ method: 'POST', path: '/api/v2/pages', body: '${input.next}' }, { next: page })
  return { page: textOrNull((value as JsonObject).id), title }
}
/** The cloud keeps the text in a form of its own, so it is held against ours by its letters. */
const letters = (text: string): string => text.replace(/\[\[.*?\]\]/g, '').replace(/[^\p{L}\p{N}]+/gu, '').toLowerCase()
const madeFromTemplate = (way: Way): AppFunction => async ({ input, run, known, ask }) => {
  if (known === null) return NOTHING_BEGUN
  const { title, space, body } = await pageFrom(way, { input, ask })
  const ours = letters(plain(body.replace(/<ac:placeholder[\s\S]*?<\/ac:placeholder>|<ac:parameter[\s\S]*?<\/ac:parameter>/g, '').replace(/<[^>]*>/g, ' ')))
  const found = await madeByUs(way, { ask }, run, { space, title, isOne: ({ last, text }) => last.number > 1 || letters(read(way, text)) === ours })
  return found === null ? NOTHING_BEGUN : { found: [{ page: found.id, title: found.title }] }
}

export const placeFunctions = (way: Way): Readonly<Record<string, AppFunction>> => ({
  'move-page': movePage(way), 'moved-page': movedPage(way), 'move-page-back': isBack(movePage(way)), 'moved-page-back': isBack(movedPage(way)), 
  // a data center shows a program neither copies nor templates: "not_here" of its description says so
  ...(way.isCloud && { 'copy-page': copyPage(way), 'copied-page': copied(way), 'find-templates': findTemplates(way), 'make-page-from-template': fromTemplate(way), 'made-from-template': madeFromTemplate(way) }),
})
