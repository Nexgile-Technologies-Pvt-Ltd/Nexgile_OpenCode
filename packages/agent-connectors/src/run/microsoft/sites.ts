/**
 * The sites of SharePoint (ACT-3, #2137): https://learn.microsoft.com/en-us/graph/api/resources/sharepoint
 *
 * People know a site by its address, so an address names it everywhere here: that of the site itself, of a page, a list or a library in it. Graph
 * looks for sites and in them only with a right for all sites (`Sites.Read.All`). Everything in one site that is known works with its own yes
 * (`Sites.Selected`).
 *
 * Graph cannot make a site below another one, so that goes to SharePoint itself (./sharepoint.ts).
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { BadInput } from '../../calls/fill.ts'
import type { Json, JsonObject } from '../../json.ts'
import { type Asks, got, instant, sent, timeIn } from '../asking.ts'
import { asAsked, isText, squeezed, withId } from '../common.ts'
import type { AppFunction, FunctionParts } from '../index.ts'
import type { Show } from '../shown.ts'
import { listed, timeOf } from './common.ts'
import type { By } from './files.ts'
import { atSite, isAtHome, pathOfSite, readAt } from './sharepoint.ts'

export interface Site { id: string; name?: string; displayName?: string; description?: string; webUrl?: string; createdDateTime?: string; lastModifiedDateTime?: string }
const SHOWN = 'id,name,displayName,description,webUrl,createdDateTime,lastModifiedDateTime'
export const nameOfSite = ({ displayName, name }: Pick<Site, 'displayName' | 'name'>): string => (isText(displayName) ? displayName : (name ?? ''))
const shown = (site: Site): JsonObject => ({
  site: site.webUrl ?? site.id, name: nameOfSite(site), about: isText(site.description) ? site.description : null, link: site.webUrl ?? null, madeAt: site.createdDateTime === undefined ? null : timeOf(site.createdDateTime),
  changedAt: site.lastModifiedDateTime === undefined ? null : timeOf(site.lastModifiedDateTime),
})

// ── Which site ────────────────────────────────────────────────────────────────────────

export function decoded(text: string): string {
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}
/** fabrikam.sharepoint.com,<guid>,<guid> */
const NUMBER = /^[\w.-]+,[\da-f-]{36},[\da-f-]{36}$/i
const SERVER = /^(?:https:\/\/)?((?:[\w-]+\.)+sharepoint\.(?:com|us|cn))(?:\/([^?#]*))?(?:[?#].*)?$/i
/** Below these names lies no other site. */
const INSIDE = new Set(['lists', 'sitepages', 'pages', 'siteassets', 'shared documents', 'forms', '_layouts', '_api', '_catalogs'])
const BEGINS = new Set(['sites', 'teams', 'personal'])

/** The steps of an address that can name a site: the least of them, and those of a site below it. */
function stepsIn(rest: string): { steps: string[]; least: number } {
  const all = rest.split('/').map(decoded).filter((step) => step !== '')
  const least = BEGINS.has(all[0]?.toLowerCase() ?? '') ? 2 : 0
  const end = all.findIndex((step, at) => at >= least && (INSIDE.has(step.toLowerCase()) || /\.(aspx|html?|\w{3,4})$/i.test(step)))
  return { steps: end < 0 ? all : all.slice(0, end), least: Math.min(least, all.length) }
}
/** A site by its address or its number. The address of a page in it, a list or a library works too. */
export async function siteAt(parts: Asks, address: Json | undefined): Promise<Site> {
  const text = String(address).trim()
  if (NUMBER.test(text)) return asAsked((await got(parts, '/sites/{site}', { values: { site: text }, query: { $select: SHOWN } })) as unknown as Site, text)
  const [, host, rest = ''] = SERVER.exec(text) ?? []
  if (host === undefined) throw new BadInput('This is no address of a site. It is such as https://acme.sharepoint.com/sites/finance.')
  const { steps, least } = stepsIn(rest)
  for (let count = steps.length; ; count--) {
    const its = steps.slice(0, count)
    const path = its.length === 0 ? '/sites/{host}' : `/sites/{host}:/${its.map((_, at) => `{step_${at}}`).join('/')}`
    // what looks like a site below can be a library or a folder
    const { status, value } = await parts.ask({ method: 'GET', path, query: { $select: SHOWN } }, { host, ...Object.fromEntries(its.map((step, at) => [`step_${at}`, step])) }, count > least ? { takes: [404] } : {})
    if (status !== 404) return withId(value as unknown as Site, 'the number of the site')
  }
}

const findSites: AppFunction = async (parts) => {
  const words = squeezed(String(parts.input.words))
  const { all } = await listed<Site>(parts, '/sites', parts.limit + 1, { query: { search: words, $select: SHOWN }, page: null })
  return { sites: all.map(shown) }
}
const readSite: AppFunction = async (parts) => shown(await siteAt(parts, parts.input.site))
const sitesBelow: AppFunction = async (parts) => {
  const { id } = await siteAt(parts, parts.input.site)
  const { all } = await listed<Site>(parts, '/sites/{site}/sites', parts.limit + 1, { values: { site: id }, query: { $select: SHOWN }, page: null })
  return { sites: all.map(shown) }
}

// ── Looking in a site ─────────────────────────────────────────────────────────────────

interface Hit { hitId: string; summary?: string; resource?: { '@odata.type'?: string; id?: string; name?: string; displayName?: string; webUrl?: string; size?: number; lastModifiedDateTime?: string; lastModifiedBy?: By; parentReference?: { driveId?: string }; fields?: JsonObject; list?: JsonObject; folder?: JsonObject } }
interface Found { hitsContainers?: Array<{ hits?: Hit[]; moreResultsAvailable?: boolean }> }
/** https://learn.microsoft.com/en-us/graph/api/resources/searchrequest: a page has at most 500, and 25 when nobody says so */
const HITS = 100
const MOST_HIT_PAGES = 10

const plainly = (text: string): string => text.replace(/<ddd\/>/g, ' … ').replace(/<\/?c0>/g, '').replace(/\s+/g, ' ').trim()
function kindOf({ resource = {} }: Hit): string {
  const type = resource['@odata.type'] ?? ''
  if (/\.aspx$/i.test(resource.webUrl ?? '') && /\/SitePages\//i.test(decoded(resource.webUrl ?? ''))) return 'page'
  return type.endsWith('.driveItem') ? (resource.folder === undefined ? 'file' : 'folder') : type.endsWith('.list') ? 'list' : 'entry'
}
function shownHit(hit: Hit): JsonObject {
  const { resource = {}, summary = '' } = hit
  const link = resource.webUrl ?? null
  const kind = kindOf(hit)
  const title = resource.fields?.title
  const last = decoded(link?.split(/[?#]/)[0]!.split('/').at(-1) ?? '')
  return {
    kind, name: isText(title) ? title : (resource.displayName ?? resource.name ?? last), link, about: isText(summary) ? plainly(summary) : null, file: kind === 'file' ? (resource.id ?? null) : null, library: kind === 'file' ? (resource.parentReference?.driveId ?? null) : null,
    changedAt: resource.lastModifiedDateTime === undefined ? null : timeOf(resource.lastModifiedDateTime), changedBy: resource.lastModifiedBy?.user?.displayName ?? null,
  }
}
/** Within the site and not in one whose address begins with the same signs, such as "/sites/finance2". */
const liesIn = (link: string | undefined, site: string): boolean => {
  const [one, base] = [decoded(link ?? '').toLowerCase(), decoded(site).toLowerCase().replace(/\/+$/, '')]
  return one === base || one.startsWith(`${base}/`)
}

/** https://learn.microsoft.com/en-us/graph/api/search-query. `isMeant` holds each hit against what was asked, because the search takes the address only as the beginning of a text. */
async function searched(parts: FunctionParts, entityTypes: readonly string[], queryString: string, isMeant: (hit: Hit) => boolean, more: JsonObject = {}): Promise<{ all: Hit[]; more: boolean }> {
  const all: Hit[] = []
  for (let page = 0; ; page++) {
    const { value } = await sent(parts, 'POST', '/search/query', { body: { requests: [{ entityTypes: [...entityTypes], query: { queryString }, from: page * HITS, size: HITS, ...more }] }, how: { mayRepeat: true } })
    const [{ hitsContainers: [container] = [] } = {}] = ((value as unknown as { value?: Found[] })?.value ?? [])
    if (container === undefined) throw new TypeError('This is no answer to a search.')
    all.push(...(container.hits ?? []).filter(isMeant))
    const isMore = container.moreResultsAvailable === true
    if (!isMore || all.length > parts.limit || page + 1 === MOST_HIT_PAGES) return { all: all.slice(0, parts.limit + 1), more: isMore }
  }
}
/** Every word by itself between quotation marks: nothing in it can lead the search out of the site. A star at the end of a word stands behind them, for longer words that begin so. */
const inWords = (words: string): string =>
  squeezed(words.replace(/["\u201c\u201d\u201e]/g, ' '))
    .split(' ')
    .map((one) => ({ word: one.replace(/\*+/g, ''), star: one.endsWith('*') ? '*' : '' }))
    .filter(({ word }) => /[\p{L}\p{N}]/u.test(word))
    .map(({ word, star }) => `"${word}"${star}`)
    .join(' ')
const KINDS: Readonly<Record<string, readonly string[]>> = { page: ['listItem'], file: ['driveItem'], list: ['list'], entry: ['listItem'] }

const findInSite: AppFunction = async (parts) => {
  const { input } = parts
  const words = inWords(String(input.words))
  if (words === '') throw new BadInput('Say in "words" what to look for.')
  const { webUrl = '' } = await siteAt(parts, input.site)
  const kinds = isText(input.kind) ? KINDS[input.kind]! : ['driveItem', 'listItem', 'list']
  const { all } = await searched(parts, kinds, `${words} path:"${webUrl}"`, (hit) => liesIn(hit.resource?.webUrl, webUrl) && (!isText(input.kind) || kindOf(hit) === input.kind))
  return { found: all.map(shownHit) }
}

const DAY = 24 * 60 * 60_000
/**
 * Graph had a list of what somebody has worked on (`drive/recent`). It gives nothing any more since November 2026
 * (https://learn.microsoft.com/en-us/graph/api/drive-recent), so the search says what was changed.
 */
const recentFiles: AppFunction = async (parts) => {
  const { input, now } = parts
  const since = isText(input.since) ? timeIn(input.since, 'since') : now().getTime() - 30 * DAY
  const site = isText(input.site) ? (await siteAt(parts, input.site)).webUrl : undefined
  // a day of the search begins somewhere in the world, so the time itself is looked at here
  const query = [`LastModifiedTime>=${instant(since - DAY).slice(0, 10)}`, 'IsDocument:true', ...(site === undefined ? [] : [`path:"${site}"`])].join(' ')
  const { all } = await searched(parts, ['driveItem'], query, (hit) => (site === undefined || liesIn(hit.resource?.webUrl, site)) && kindOf(hit) !== 'page' && Date.parse(hit.resource?.lastModifiedDateTime ?? '') >= since, { sortProperties: [{ name: 'lastModifiedDateTime', isDescending: true }] })
  return { files: all.map((hit) => { const { kind: _kind, about: _about, ...file } = shownHit(hit); return { ...file, size: hit.resource?.size ?? null } }) }
}

// ── A site below ──────────────────────────────────────────────────────────────────────

/** What SharePoint takes as the last part of an address: https://support.microsoft.com/en-us/office/restrictions-and-limitations-in-onedrive-and-sharepoint-64883a5d-228e-48f5-b3d2-eb39e07630fa */
const LEAF = /^[\p{L}\p{N}](?:[\p{L}\p{N} _-]{0,62}[\p{L}\p{N}])?$/u
const leafFrom = (name: string): string => name.normalize('NFD').replace(/\p{M}/gu, '').replace(/ß/g, 'ss').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).toLowerCase()

interface Web { Id: string; Title?: string; Description?: string; Url?: string; ServerRelativeUrl?: string; Language?: number; Created?: string; Author?: { Id: number }; CurrentUser?: { Id: number } }
const siteWith = async (parts: Asks, webUrl: string): Promise<Site | null> => {
  const { host, pathname } = new URL(webUrl)
  const steps = pathname.split('/').filter((step) => step !== '').map(decoded)
  const { status, value } = await parts.ask({ method: 'GET', path: `/sites/{host}:/${steps.map((_, at) => `{step_${at}}`).join('/')}`, query: { $select: SHOWN } }, { host, ...Object.fromEntries(steps.map((step, at) => [`step_${at}`, step])) }, { takes: [404] })
  return status === 404 ? null : (value as unknown as Site)
}

const makeSiteBelow: AppFunction = async (parts) => {
  const { input, known, writeDown } = parts
  const name = String(input.name).trim()
  if (name === '') throw new BadInput('The site needs a name.')
  const leaf = isText(input.address) ? input.address.trim() : leafFrom(name)
  if (!LEAF.test(leaf)) throw new BadInput(isText(input.address) ? `"${startOf(leaf, 80)}" is no last part of an address. It has letters, digits, "-" and "_", such as "audit-2027".` : 'The name has no sign that can stand in an address. Say in "address" what the last part of it is, such as "audit-2027".')
  const above = await siteAt(parts, input.site)
  isAtHome(above.webUrl!, parts.settings)
  const [place, url] = [pathOfSite(above.webUrl), `${above.webUrl!.replace(/\/+$/, '')}/${encodeURIComponent(leaf)}`]
  const there = await siteWith(parts, url)
  if (there !== null) {
    if (known === null) throw new BadInput(`There is a site at ${url} already. Say another last part in "address".`)
    const { Author: by, CurrentUser: me } = await readAt<Web>(parts, pathOfSite(there.webUrl), '/_api/web', { query: { $select: 'Id,Author/Id,CurrentUser/Id', $expand: 'Author,CurrentUser' } })
    if (by === undefined || by.Id !== me?.Id) throw new BadInput(`Somebody else has made a site at ${url} in the meantime.`)
    return shown(there)
  }
  if (known === null) await writeDown({ url })
  const { Language: language = 1033 } = await readAt<Web>(parts, place, '/_api/web', { query: { $select: 'Language' } })
  // a site of a team without a group, with the rights of the one above: https://learn.microsoft.com/en-us/previous-versions/office/developer/sharepoint-rest-reference/dn499819(v=office.15)
  await atSite(parts, 'POST', place, '/_api/web/webinfos/add', { body: { parameters: { Url: leaf, Title: name, Description: isText(input.about) ? input.about : '', Language: language, WebTemplate: 'STS#3', UseUniquePermissions: false } } })
  const made = await siteWith(parts, url)
  if (made === null) throw new TypeError('SharePoint does not show the new site.')
  return shown(made)
}

interface InSite { lists: string[]; count: number }
async function contentOf(parts: Asks, place: string): Promise<InSite> {
  const { value } = await readAt<{ value: Array<{ Title: string; ItemCount?: number }> }>(parts, place, '/_api/web/lists', { query: { $select: 'Title,ItemCount', $filter: 'Hidden eq false', $top: 1_000 } })
  if (!Array.isArray(value)) throw new TypeError('These are no lists.')
  return { lists: value.map(({ Title }) => Title), count: value.reduce((sum, { ItemCount = 0 }) => sum + ItemCount, 0) }
}
async function siteThatGoes(parts: Asks & Pick<FunctionParts, 'input' | 'settings'>): Promise<{ site: Site; place: string }> {
  const site = await siteAt(parts, parts.input.site)
  isAtHome(site.webUrl!, parts.settings)
  const place = pathOfSite(site.webUrl)
  const { least, steps } = stepsIn(place.slice(1))
  if (steps.length <= least) throw new BadInput('This site lies below no other one. Only a site below another one can be deleted here.')
  const { all: below } = await listed<Site>(parts, '/sites/{site}/sites', 1, { values: { site: site.id }, query: { $select: 'id' }, page: null })
  if (below.length > 0) throw new BadInput('There are sites below this one. Delete those first.')
  return { site, place }
}
const shownSiteThatGoes: Show = async (parts) => {
  const { known } = parts
  if (known !== null && (await siteWith(parts, String(known.url))) === null) return { parts: [] }
  const { site, place } = await siteThatGoes(parts)
  const { lists, count } = await contentOf(parts, place)
  return { parts: [{ title: nameOfSite(site), ...(lists.length > 0 && { text: lists.join('\n') }) }], records: count, facts: [{ kind: 'stands_in', value: site.webUrl! }] }
}
/** It goes into the bin of the first site above it, with everything in it. */
const deleteSiteBelow: AppFunction = async (parts) => {
  const { known, writeDown } = parts
  if (known !== null && (await siteWith(parts, String(known.url))) === null) return { name: String(known.name) }
  const { site, place } = await siteThatGoes(parts)
  const name = nameOfSite(site)
  if (known === null) await writeDown({ url: site.webUrl!, name })
  await atSite(parts, 'POST', place, '/_api/web/deleteobject()', { how: { takes: [404] } })
  return { name }
}

// ── Kinds of content ──────────────────────────────────────────────────────────────────

interface Kind { id: string; name?: string; description?: string; group?: string; hidden?: boolean; readOnly?: boolean; isBuiltIn?: boolean }
/** The kinds that a site or one of its lists has: "Contract", "Invoice", each with columns of its own. */
const listKinds: AppFunction = async (parts) => {
  const { input } = parts
  const { id } = await siteAt(parts, input.site)
  const { all } = await listed<Kind>(parts, '/sites/{site}/contentTypes', parts.limit + 1, { values: { site: id }, query: { $select: 'id,name,description,group,hidden,readOnly,isBuiltIn' }, page: null, isSome: true }, (page) => page.filter((one) => one.hidden !== true && (input.alsoBuiltIn === true || one.isBuiltIn !== true)))
  return { kinds: all.map(({ id: kind, name = '', description, group, isBuiltIn }) => ({ kind, name, about: isText(description) ? description : null, group: group ?? null, isBuiltIn: isBuiltIn === true })) }
}

export const RUN: Readonly<Record<string, AppFunction>> = {
  'find-sites': findSites, 'read-site': readSite, 'list-sites-below': sitesBelow, 'make-site-below': makeSiteBelow, 'delete-site-below': deleteSiteBelow, 'find-in-site': findInSite, 'list-recent-files': recentFiles, 'list-content-kinds': listKinds,
}
export const SHOW: Readonly<Record<string, Show>> = { 'site-that-goes': shownSiteThatGoes }
