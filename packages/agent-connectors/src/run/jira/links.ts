/**
 * What an issue has to do with others and with pages outside, and who watches it.
 *
 * - Links: https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issue-links/
 * - Pages: https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issue-remote-links/
 * - Watchers and votes: https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issue-watchers/ and /api-group-issue-votes/ beside it
 * - A notice: https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issues/#api-rest-api-3-issue-issueidorkey-notify-post
 *
 * Jira answers "made" for a link that is there already, and does not say its number. So the links of the issue are read before and after, one change at a
 * time for two issues.
 */
import { BadInput } from '../../calls/fill.ts'
import { isObject, type Json, type JsonObject } from '../../json.ts'
import { eachOnce, folded } from '../choices.ts'
import { filled, isText, NOTHING_BEGUN, textOrNull } from '../common.ts'
import type { AppFunction, Choice, FunctionParts } from '../index.ts'
import type { AppShows } from '../shown.ts'
import { eachPage, get, type Held, type Issue, issueIn, isWithin, keyOf, type Many, named, opened, personIn, placed, projectOf, send, sendAllowed, type Way, wordOf } from './shared.ts'

// ── Links between issues ──────────────────────────────────────────────────────

interface LinkType { id: string; name: string; inward: string; outward: string }
interface Link { id: string; type: LinkType; inwardIssue?: Issue; outwardIssue?: Issue }
/** `isTurned`: the words are those of the other side, so the two change places. */
interface Relation { type: LinkType; isTurned: boolean }
const linkTypes = async (parts: Held): Promise<LinkType[]> => (await get<{ issueLinkTypes: LinkType[] }>(parts, '/issueLinkType')).issueLinkTypes
const isSame = (one: string, other: string): boolean => folded(one).trim() === folded(other).trim()
/** By the words between two issues, such as "is blocked by", or by the name of the kind, which means its first words. */
function relationIn(all: readonly LinkType[], value: string): Relation {
  const found = [...all.filter(({ outward }) => isSame(outward, value)).map((type) => ({ type, isTurned: false })), ...all.filter(({ inward, outward }) => isSame(inward, value) && !isSame(inward, outward)).map((type) => ({ type, isTurned: true }))]
  const fits = found.length > 0 ? found : all.filter(({ name }) => isSame(name, value)).map((type) => ({ type, isTurned: false }))
  if (fits.length === 1) return fits[0]!
  if (fits.length > 1) throw new BadInput(`More than one kind of link says "${value}" here: ${named(fits.map(({ type }) => type.name).filter(isText))}. Take the name of the kind.`)
  throw new BadInput(`Jira has no link "${value}" here. It has: ${named(all.flatMap(({ inward, outward }) => (isSame(inward, outward) ? [outward] : [outward, inward])).filter(isText))}.`)
}
const linksIn = ({ fields }: Issue): Link[] => (fields.issuelinks ?? []) as unknown as Link[]
/** This side of a link: which words stand between the issue and the other one. */
const sideOf = ({ type, inwardIssue, outwardIssue }: Link): { relation: string; other: Issue } | null => (outwardIssue ? { relation: type.outward, other: outwardIssue } : inwardIssue ? { relation: type.inward, other: inwardIssue } : null)
function linkBetween(issue: Issue, { type, isTurned }: Relation, other: string): Link | undefined {
  const isBoth = isSame(type.inward, type.outward)
  return linksIn(issue).find((one) => one.type.id === type.id && ((isBoth || !isTurned) && one.outwardIssue?.key === other || (isBoth || isTurned) && one.inwardIssue?.key === other))
}
const withLinks = (parts: Held, issue: string): Promise<Issue> => get(parts, '/issue/{issue}', { issue }, { fields: 'project,issuelinks' })

const linkIssues: AppFunction = async (parts) => {
  const { input, turn, known, writeDown } = parts
  const relation = relationIn(await linkTypes(parts), String(input.relation))
  const [first, other] = [await withLinks(parts, issueIn(input)), await withLinks(parts, issueIn(input, 'other'))]
  for (const { fields } of [first, other]) placed(parts, fields)
  const [firstKey, otherKey] = [keyOf(first), keyOf(other)]
  if (firstKey === otherKey) throw new BadInput('An issue cannot be linked with itself.')
  await turn(`links/${[firstKey, otherKey].sort().join('/')}`)
  const answer = (one: Link, isNew: boolean): JsonObject => ({ link: textOrNull(one.id), issue: first.key, relation: relation.isTurned ? relation.type.inward : relation.type.outward, other: other.key, isNew })
  const there = linkBetween(await withLinks(parts, firstKey), relation, otherKey)
  if (there) return answer(there, known !== null)
  if (known === null) await writeDown({ isNew: true })
  const [from, to] = relation.isTurned ? [other, first] : [first, other]
  await sendAllowed('Link Issues', parts, 'POST', '/issueLink', {}, { type: { name: relation.type.name }, inwardIssue: { key: from.key }, outwardIssue: { key: to.key } })
  const made = linkBetween(await withLinks(parts, firstKey), relation, otherKey)
  if (!made) throw new TypeError('a link that is not there')
  return answer(made, true)
}
/** Two issues are linked once in the same way, however often Jira is told, so it goes again at once when the link is not there. */
const linkedIssues: AppFunction = async (parts) => {
  const { input, known } = parts
  if (known === null) return NOTHING_BEGUN
  const relation = relationIn(await linkTypes(parts), String(input.relation))
  const [first, other] = [await withLinks(parts, issueIn(input)), await withLinks(parts, issueIn(input, 'other'))]
  const there = linkBetween(first, relation, keyOf(other))
  return there ? { found: [{ link: textOrNull(there.id), issue: first.key, relation: relation.isTurned ? relation.type.inward : relation.type.outward, other: other.key, isNew: true }] } : NOTHING_BEGUN
}
const PAGE = 'page-'
interface Outside { id: number; globalId?: string; application?: JsonObject; relationship?: string; object: JsonObject & { url: string; title: string; summary?: string } }
const pagesOf = (parts: Held, issue: string): Promise<Outside[]> => get(parts, '/issue/{issue}/remotelink', { issue })
const listLinkKinds: AppFunction = async (parts) => ({ kinds: (await linkTypes(parts)).map(({ name, outward, inward }) => ({ kind: name, relation: outward, otherWay: inward })) })
const readLinks: AppFunction = async (parts) => {
  const issue = await withLinks(parts, issueIn(parts.input))
  placed(parts, issue.fields)
  return {
    links: linksIn(issue).flatMap((one) => {
      const side = sideOf(one)
      return side && isWithin(parts, projectOf(side.other.key)) ? [{ link: textOrNull(one.id), relation: side.relation, issue: side.other.key, title: side.other.fields.summary ?? '', state: wordOf(side.other.fields.status) }] : []
    }),
    pages: (await pagesOf(parts, keyOf(issue))).map(({ id, relationship, object }) => ({ link: filled`${PAGE}${id}`, relation: relationship ?? null, title: object.title, url: object.url, about: isText(object.summary) ? object.summary : null })),
  }
}
/** The number of ours for a page: the same address is one page. */
async function numberOf(url: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(url))
  return `nexgile-${[...new Uint8Array(digest)].slice(0, 16).map((one) => one.toString(16).padStart(2, '0')).join('')}`
}
const linkPage: AppFunction = async (parts) => {
  const { input, known, writeDown } = parts
  const issue = await opened(parts, issueIn(input))
  const url = String(input.url).trim()
  if (!/^https?:\/\/\S+$/i.test(url) || !URL.canParse(url)) throw new BadInput('"url" has to be a whole address that begins with https://.')
  const there = (await pagesOf(parts, issue)).find(({ object }) => object.url === url)
  // one that people have made keeps its number, or it would stand there twice
  const globalId = there ? there.globalId : await numberOf(url)
  const answer = (id: number, isNew: boolean): JsonObject => ({ link: filled`${PAGE}${id}`, issue, url, title: input.title!, isNew })
  if (there && globalId === undefined) return answer(there.id, false)
  const isNew = known === null ? there === undefined : known.isNew === true
  if (known === null) await writeDown({ isNew })
  // Jira empties each field that a change does not name
  const kept = { ...(isObject(there?.application) && { application: there.application }), ...(isText(there?.relationship) && { relationship: there.relationship }) }
  const { value } = await send(parts, 'POST', '/issue/{issue}/remotelink', { issue }, { ...kept, globalId: globalId!, ...(isText(input.relation) && { relationship: input.relation }), object: { ...there?.object, url, title: input.title!, ...(isText(input.about) && { summary: input.about }) } }, { mayRepeat: true })
  return answer((value as unknown as { id: number }).id, isNew)
}
const linkedPage: AppFunction = async (parts) => {
  const { input, known } = parts
  if (known === null) return NOTHING_BEGUN
  const [issue, url] = [issueIn(input), String(input.url).trim()]
  const there = (await pagesOf(parts, issue)).find(({ object }) => object.url === url && object.title === input.title)
  return there ? { found: [{ link: filled`${PAGE}${there.id}`, issue, url, title: input.title!, isNew: known.isNew === true }] } : NOTHING_BEGUN
}
const removeLink: AppFunction = async (parts) => {
  const { input } = parts
  const [value, issue] = [String(input.link).trim(), await withLinks(parts, issueIn(input))]
  placed(parts, issue.fields)
  if (!/^(page-)?\d+$/.test(value)) throw new BadInput('"link" has to be the number of a link, as "Read the links of an issue" names it.')
  if (value.startsWith(PAGE)) {
    await send(parts, 'DELETE', '/issue/{issue}/remotelink/{link}', { issue: keyOf(issue), link: value.slice(PAGE.length) })
    return {}
  }
  const side = linksIn(issue).filter(({ id }) => String(id) === value).map(sideOf)[0]
  if (!side || !isWithin(parts, projectOf(side.other.key))) throw new BadInput(`The issue ${issueIn(input)} has no link ${value}.`)
  await sendAllowed('Link Issues', parts, 'DELETE', '/issueLink/{link}', { link: value })
  return {}
}
const goneLink: AppFunction = async (parts) => {
  const [value, issue] = [String(parts.input.link).trim(), issueIn(parts.input)]
  const all = value.startsWith(PAGE) ? (await pagesOf(parts, issue)).map(({ id }) => `${PAGE}${id}`) : linksIn(await withLinks(parts, issue)).map(({ id }) => String(id))
  return { found: all.includes(value) ? [] : [{}] }
}

// ── Who watches it ────────────────────────────────────────────────────────────

type Person = JsonObject
const people = (way: Way, all: readonly Person[] = []): JsonObject[] => all.map((one) => ({ person: textOrNull(one[way.person]), name: (one.displayName ?? '') as Json }))
const watchersOf = (parts: Held, issue: string): Promise<{ watchCount: number; isWatching: boolean; watchers?: Person[] }> => get(parts, '/issue/{issue}/watchers', { issue })
const votersOf = (parts: Held, issue: string): Promise<{ votes: number; voters?: Person[] }> => get(parts, '/issue/{issue}/votes', { issue })
const listWatchers = (way: Way): AppFunction => async (parts) => {
  const issue = await opened(parts, issueIn(parts.input))
  const [{ watchCount, watchers }, { votes, voters }] = [await watchersOf(parts, issue), await votersOf(parts, issue)]
  if (watchCount + votes > (watchers?.length ?? 0) + (voters?.length ?? 0)) parts.note('Jira names not all of them: the account of the connection may not see who watches and votes here.')
  return { count: watchCount, watchers: people(way, watchers), votes, voters: people(way, voters) }
}
const watching = (way: Way, isOn: boolean): AppFunction => async (parts) => {
  const issue = await opened(parts, issueIn(parts.input))
  const person = await personIn(way, String(parts.input.person).trim(), parts)
  if (parts.known === null) await parts.writeDown({ person })
  if (isOn) await sendAllowed('Manage Watchers', parts, 'POST', '/issue/{issue}/watchers', { issue }, person, { mayRepeat: true })
  else await sendAllowed('Manage Watchers', parts, 'DELETE', '/issue/{issue}/watchers', { issue }, undefined, { mayRepeat: true, query: { [way.isCloud ? 'accountId' : 'username']: person } })
  return { issue, person }
}
/** Nobody watches twice, so it goes again at once when Jira does not name the person, or names them still. */
const watchedNow = (way: Way, isOn: boolean): AppFunction => async (parts) => {
  const { known } = parts
  if (!isText(known?.person)) return NOTHING_BEGUN
  const issue = issueIn(parts.input)
  const { watchCount, watchers = [] } = await watchersOf(parts, issue)
  const isThere = watchers.some((one) => one[way.person] === known.person)
  // without the right to see them all, a name that is not there says nothing
  return isOn === isThere && (isThere || watchers.length === watchCount) ? { found: [{ issue, person: known.person }] } : NOTHING_BEGUN
}

// ── A notice ──────────────────────────────────────────────────────────────────

const GROUPS = ['assignee', 'reporter', 'watchers', 'voters'] as const
interface Told { issue: string; title: string; to: JsonObject; names: string[] }
async function toldIn(way: Way, parts: Held & Pick<FunctionParts, 'input'>): Promise<Told> {
  const { input } = parts
  const groups = GROUPS.filter((one) => ((input.to ?? []) as string[]).includes(one))
  const persons: string[] = []
  for (const one of (input.people ?? []) as string[]) persons.push(await personIn(way, one.trim(), parts))
  if (groups.length + persons.length === 0) throw new BadInput('Say in "to" or in "people" who hears of it.')
  const one = await get<Issue>(parts, '/issue/{issue}', { issue: issueIn(input) }, { fields: 'summary,project,assignee,reporter' })
  const [key, { fields }] = [keyOf(one), one]
  placed(parts, fields)
  const byNumber = new Map<string, string>()
  const add = (all: ReadonlyArray<Json | undefined> = []) => all.forEach((one) => { if (isObject(one) && isText(one[way.person])) byNumber.set(one[way.person] as string, isText(one.displayName) ? one.displayName : (one[way.person] as string)) })
  for (const one of groups) {
    if (one === 'watchers') add((await watchersOf(parts, key)).watchers)
    else if (one === 'voters') add((await votersOf(parts, key)).voters)
    else add([fields[one]])
  }
  for (const one of persons) if (!byNumber.has(one)) add([await get<JsonObject>(parts, '/user', {}, { [way.isCloud ? 'accountId' : 'username']: one })])
  if (byNumber.size === 0) throw new BadInput('Nobody would hear of it: the issue has none of these people.')
  return { issue: key, title: String(fields.summary ?? ''), names: [...byNumber.values()], to: { ...Object.fromEntries(groups.map((one) => [one, true])), ...(persons.length > 0 && { users: persons.map((one) => ({ [way.person]: one })) }) } }
}
const subjectOf = ({ subject }: JsonObject, { issue, title }: Told): string => (isText(subject) ? subject.trim() : `${issue}: ${title}`)
const tellAbout = (way: Way): AppFunction => async (parts) => {
  const told = await toldIn(way, parts)
  await send(parts, 'POST', '/issue/{issue}/notify', { issue: told.issue }, { subject: subjectOf(parts.input, told), textBody: parts.input.text!, to: told.to })
  return { issue: told.issue, people: told.names }
}
const NOTICE_SHOWS = (way: Way): AppShows[string] => ({
  'notice-for-people': async (parts) => {
    const told = await toldIn(way, parts)
    return { parts: [{ to: told.names.join(', '), title: subjectOf(parts.input, told), text: String(parts.input.text) }], people: told.names.length }
  },
})

export const LINK_CHOICES = { relation: async (parts: Held): Promise<Choice[]> => eachOnce((await linkTypes(parts)).flatMap(({ outward, inward, name }) => [outward, inward].map((one) => ({ name: one, about: name })))) }
export const LINKS: Many = (way) => ({
  'list-link-kinds': listLinkKinds, 'read-links': readLinks, 'link-issues': linkIssues, 'linked-issues': linkedIssues, 'link-page': linkPage, 'linked-page': linkedPage, 'remove-link': removeLink, 'gone-link': goneLink,
  'list-watchers': listWatchers(way), 'add-watcher': watching(way, true), 'watches-now': watchedNow(way, true), 'remove-watcher': watching(way, false), 'watches-no-more': watchedNow(way, false), 'tell-about-issue': tellAbout(way),
})
export const LINK_SHOWS = NOTICE_SHOWS
