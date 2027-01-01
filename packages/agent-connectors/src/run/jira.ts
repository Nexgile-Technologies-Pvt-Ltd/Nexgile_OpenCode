/**
 * Jira, in Atlassian's cloud and in a data center of the company: its search language, texts as Markdown, the fields that a company has made, the
 * ways between the states, and how a change of ours is found again.
 *
 * - The search: https://support.atlassian.com/jira-software-cloud/docs/use-advanced-search-with-jira-query-language-jql/
 * - What a new issue and a change need: https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issues/
 * - The ways between the states: https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issues/#api-rest-api-3-issue-issueidorkey-transitions-get
 * - The marks: https://developer.atlassian.com/cloud/jira/platform/jira-entity-properties/
 * - Data Center: https://docs.atlassian.com/software/jira/docs/api/REST/latest/
 *
 * Jira knows no key against repeats and no version. The number of the attempt goes with each change into a property of the issue or of the comment,
 * in the same request, and nobody sees it on a page. The search of the cloud is behind by some seconds or minutes. So a new issue is also looked for
 * by its key: Jira counts them, and the next ones are read without the search.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { BadInput, ChangedThere, KeptClosed, NotAllowed } from '../calls/fill.ts'
import { isObject, type Json, type JsonObject } from '../json.ts'
import { fieldNameOf } from '../names.ts'
import { allOrMore, isFileNamed, isInTime, numberIn, oneOrMore, ownQuestion, quoted, textsIn } from './atlassian.ts'
import { type ChoicesOf, eachOnce, mayBeWithin, MOST_CHOICES, withinOne } from './choices.ts'
import { attemptAt, CLOCKS_MS, inAnswer, isNotThere, isText, textOrNull } from './common.ts'
import { fits, MOST_OF_A_FILE } from './files.ts'
import type { AppFunction, FunctionParts, Prepare, PrepareParts } from './index.ts'
import { BOARD_CHOICES, BOARD_SHOWS, BOARDS } from './jira/boards.ts'
import { allIsThere, below, choicesOf, fieldReader, labelsAreRight, type Metas, newIssue, ownFields, usualFields } from './jira/fields.ts'
import { changedNow, goneIssue, madeIssue, movedNow } from './jira/found.ts'
import { LINK_CHOICES, LINK_SHOWS, LINKS } from './jira/links.ts'
import { MANY } from './jira/many.ts'
import { kindsIn, PROJECT_CHOICES, PROJECT_SHOWS, PROJECTS, projectsOf } from './jira/projects.ts'
import {
  type Asks, attemptsIn, belowIt, CATEGORIES, CLOUD_WAY, eachPage, get, type Held, type History, idsOf, type Issue, issueFrom, issueIn, isWithin, keptTo, keptWhere, keyOf, MARK, marked, type Meta, opened, OWN_WAY, peopleBy, personIn, placed, projectOf, searched,
  send, since, stageOf, USUAL, wantedOnes, type Way, within, wordOf, wordsOf,
} from './jira/shared.ts'
import { WORK } from './jira/work.ts'
import type { AppShows } from './shown.ts'

async function questionOf(way: Way, parts: Pick<FunctionParts, 'input' | 'now'> & Held, epic: string | null): Promise<string> {
  const { input, now, ask } = parts
  const { words, project, kind, state, stage, assignee, label, parent, changedSince, madeSince, jql } = input
  const own = isText(jql) ? ownQuestion(jql, 'jql') : null
  const all = [
    ...(textsIn(project).length > 0 ? [oneOrMore('project', textsIn(project))] : []), ...(isText(kind) ? [`issuetype = ${quoted(kind)}`] : []),
    ...(textsIn(state).length > 0 ? [oneOrMore('status', textsIn(state))] : []), ...(isText(stage) ? [`statusCategory = ${CATEGORIES[stage]}`] : []),
    ...(isText(assignee) ? [`assignee = ${quoted(await personIn(way, assignee, { ask }))}`] : []), ...(isText(label) ? [`labels = ${quoted(label)}`] : []), ...(isText(parent) ? [belowIt(issueIn(input, 'parent'), epic)] : []),
    ...(isText(words) ? [`text ~ ${wordsOf(words)}`] : []),
    ...(isText(changedSince) ? [`updated >= ${since(changedSince, 'changedSince', now())}`] : []), ...(isText(madeSince) ? [`created >= ${since(madeSince, 'madeSince', now())}`] : []),
    ...(own && own.where !== '' ? [`(${own.where})`] : []),
  ]
  if (all.length === 0) throw new BadInput('Say what to look for: nothing here narrows the search.')
  return `${[...keptWhere(parts), ...all].join(' AND ')} ${own?.order ?? 'ORDER BY updated DESC'}`
}

const findIssues = (way: Way): AppFunction => async (parts) => {
  const { input: { changedSince, madeSince }, limit } = parts
  const wanted = await wantedOnes(way, parts)
  const jql = await questionOf(way, parts, wanted.epic)
  const { all } = await searched(way, parts, { jql, fields: [...USUAL, ...idsOf(wanted)], most: limit + 1 })
  // the question is a minute wider than what was asked for
  const isIn = (at: Json | undefined, from: Json | undefined) => !isText(from) || Date.parse(String(at)) >= Date.parse(from)
  return { issues: all.filter(({ fields: f }) => isIn(f.updated, changedSince) && isIn(f.created, madeSince)).map((one) => issueFrom(way, one, wanted)) }
}

const readIssue = (way: Way): AppFunction => async (parts) => {
  const { input, ask } = parts
  const wanted = await wantedOnes(way, parts)
  const { value } = await ask({ method: 'GET', path: '/issue/{issue}', query: { fields: '${input.fields}' } }, { issue: issueIn(input), fields: [...USUAL, 'issuelinks', 'attachment', ...idsOf(wanted)].join(',') })
  const issue = value as unknown as Issue
  placed(parts, issue.fields)
  const { issuelinks: links = [], attachment: files = [] } = issue.fields as { issuelinks?: JsonObject[]; attachment?: JsonObject[] }
  return {
    ...issueFrom(way, issue, wanted),
    links: links.flatMap((link) => {
      const type = link.type as { inward: string; outward: string }
      return (['outwardIssue', 'inwardIssue'] as const).flatMap((side) => {
        const other = link[side] as unknown as Issue | undefined
        return other && isWithin(parts, projectOf(other.key)) ? [{ relation: side === 'outwardIssue' ? type.outward : type.inward, issue: other.key, title: other.fields.summary ?? '', state: wordOf(other.fields.status) }] : []
      })
    }),
    files: files.map(({ id, filename, mimeType, size, created }) => ({ file: textOrNull(id), name: filename!, type: mimeType ?? null, bytes: size!, addedAt: created! })),
    version: issue.fields.updated!,
  }
}

// ── Comments ─────────────────────────────────────────────────────────────────

interface Comment { id: string; author?: JsonObject; body: Json; created: string; updated: string; jsdPublic?: boolean; visibility?: { value: string }; properties?: Array<{ key: string; value: Json }> }
const propertyOf = ({ properties = [] }: Comment, key: string): Json | undefined => properties.find((one) => one.key === key)?.value
/** Of a service project: only colleagues see it. */
const INTERNAL = 'sd.public.comment'
const isInternal = (comment: Comment): boolean => comment.jsdPublic === false || (propertyOf(comment, INTERNAL) as JsonObject | undefined)?.internal === true
const commentFrom = (way: Way, one: Comment): JsonObject => ({
  comment: one.id, by: (one.author?.[way.person] ?? null) as Json, byName: (one.author?.displayName ?? null) as Json, text: way.texts.read(one.body), at: one.created, changedAt: one.updated, isInternal: isInternal(one), onlyFor: one.visibility?.value ?? null,
})
/** `goesOn`: whether the page after this one is wanted too. */
async function commentsOf({ ask }: Asks, issue: string, { most, isNewestFirst, goesOn = () => true }: { most: number; isNewestFirst: boolean; goesOn?(page: readonly Comment[]): boolean }): Promise<Comment[]> {
  const all: Comment[] = []
  while (all.length < most) {
    const { value } = await ask({ method: 'GET', path: '/issue/{issue}/comment', query: { startAt: all.length, maxResults: Math.min(100, most - all.length), orderBy: isNewestFirst ? '-created' : 'created', expand: 'properties' } }, { issue })
    const { comments, total } = value as unknown as { comments: Comment[]; total: number }
    all.push(...comments)
    if (comments.length === 0 || all.length >= total || !goesOn(comments)) break
  }
  return all
}
const readComments = (way: Way): AppFunction => async (parts) => {
  const { input, limit } = parts
  const all = await commentsOf(parts, await opened(parts, issueIn(input)), { most: limit + 1, isNewestFirst: input.newestFirst === true })
  return { comments: all.map((one) => commentFrom(way, one)) }
}

/** `isNote`: only for colleagues. A project without customers has no such notes, and everybody would see it. */
const comment = (way: Way, isNote: boolean): Prepare => async (parts) => {
  const { input, run, ask } = parts
  if (!isText(input.text)) throw new BadInput('The text is empty.')
  const issue = await opened(parts, issueIn(input))
  if (isNote) {
    const { value } = await ask({ method: 'GET', path: '/issue/{issue}', query: { fields: 'project' } }, { issue })
    const { projectTypeKey: type } = (value as unknown as Issue).fields.project as JsonObject
    if (type !== 'service_desk') throw new BadInput('Only an issue of a service project has internal notes. Here, everybody who sees the issue would read it. Write a comment, if that is right.')
  }
  return { comment: { body: way.texts.written(input.text), properties: [...marked([], run), ...(isNote ? [{ key: INTERNAL, value: { internal: true } }] : [])] } }
}
const commented: AppFunction = async ({ input, run, ask }) => {
  const from = Date.parse(attemptAt(run)) - CLOCKS_MS
  const all = await commentsOf({ ask }, issueIn(input), { most: 5_000, isNewestFirst: true, goesOn: (page) => Date.parse(page.at(-1)!.created) >= from })
  return { found: all.filter((one) => attemptsIn({ [MARK]: propertyOf(one, MARK) ?? null }).includes(run.attempt!)).map(({ id }) => ({ comment: id })) }
}
const goneComment: AppFunction = async ({ input, ask }) => {
  const comments = await commentsOf({ ask }, issueIn(input), { most: 5_000, isNewestFirst: true })
  return { found: comments.some(({ id }) => id === input.comment) ? [] : [{}] }
}

/** An issue right before its change. `ChangedThere`: somebody was faster. */
async function beforeChange(way: Way, parts: Held & Pick<PrepareParts, 'input' | 'run'>, fields: readonly string[], expand?: string): Promise<Issue> {
  const { input, run, ask } = parts
  const { value } = await ask({ method: 'GET', path: '/issue/{issue}', query: { fields: '${input.fields}', properties: MARK, ...(expand && { expand }) } }, { issue: issueIn(input), fields: ['updated', ...(keptTo(parts) === null ? [] : ['project']), ...fields].join(',') })
  const issue = value as unknown as Issue
  if (keptTo(parts) !== null) placed(parts, issue.fields)
  if (isText(run.version) && issue.fields.updated !== run.version) throw new ChangedThere(`The issue in ${way.system} has changed since it was read. Nothing was written.`)
  return issue
}

const changedIssue = (way: Way): Prepare => async (parts) => {
  const { input, run, ask } = parts
  const { text, addText, labels, addLabels = [], removeLabels = [], parent, mayLose, more } = input
  const changesText = text !== undefined || addText !== undefined
  if (text !== undefined && addText !== undefined) throw new BadInput('Write "text" or "addText", not both.')
  const [added, removed] = [addLabels as string[], removeLabels as string[]]
  if (labels !== undefined && added.length + removed.length > 0) throw new BadInput('Write "labels" for all of them, or "addLabels" and "removeLabels". Not both.')
  labelsAreRight(added)
  const issue = await beforeChange(way, parts, changesText ? ['description'] : [], 'editmeta')
  const metas = issue.editmeta?.fields ?? {}
  if (Object.keys(metas).length === 0) throw new NotAllowed('The account may not change this issue, or its state does not let anybody change it.')
  const fields = { ...(await usualFields(way, metas, input, { ask })), ...(await ownFields(way, metas, more, { ask })) }
  if (changesText) {
    if (!metas.description) throw new BadInput('The text of this issue cannot be changed: its screen has no description, or the account may not write it.')
    const before = issue.fields.description
    fields.description = addText !== undefined ? way.texts.behind(before, String(addText)) : text === null ? null : way.texts.instead(before, String(text), mayLose === true)
  }
  if (parent !== undefined) Object.assign(fields, below(metas, parent === null ? null : await opened(parts, issueIn(input, 'parent')), 'This issue'))
  const update = [...added.map((add) => ({ add })), ...removed.map((remove) => ({ remove }))]
  if (update.length > 0 && !metas.labels) throw new BadInput('The labels of this issue cannot be changed.')
  if (Object.keys(fields).length + update.length === 0) throw new BadInput('Say what to change: the input has nothing beside the issue.')
  return { change: { fields, ...(update.length > 0 && { update: { labels: update } }), properties: marked(attemptsIn(issue.properties), run) } }
}

// ── The ways between the states ───────────────────────────────────────────────────────

interface Move { id: string; name: string; to: JsonObject; fields?: Metas }
async function movesOf({ ask }: Asks, issue: string): Promise<Move[]> {
  const { value } = await ask({ method: 'GET', path: '/issue/{issue}/transitions', query: { expand: 'transitions.fields' } }, { issue })
  return (value as unknown as { transitions: Move[] }).transitions
}
const needsOf = ({ fields = {} }: Move): Array<[string, Meta]> => Object.entries(fields).filter(([, { required, hasDefaultValue }]) => required === true && hasDefaultValue !== true)
const readMoves: AppFunction = async (parts) => ({
  moves: (await movesOf(parts, await opened(parts, issueIn(parts.input)))).map((move) => ({
    move: move.id, name: move.name, to: wordOf(move.to), stage: stageOf(move.to),
    needs: needsOf(move).map(([id, meta]) => ({ field: id === 'resolution' ? 'resolution' : fieldNameOf(id), title: meta.name, choices: choicesOf(meta) })),
  })),
})

const moved = (way: Way): Prepare => async (parts) => {
  const { input, run, ask } = parts
  const wanted = String(input.to).trim().toLowerCase()
  const issue = await beforeChange(way, parts, ['status'])
  const now = wordOf(issue.fields.status)
  const moves = await movesOf({ ask }, issueIn(input))
  const fits = moves.filter((move) => move.id === wanted || move.name?.toLowerCase() === wanted || wordOf(move.to)?.toLowerCase() === wanted)
  // more than one can lead there: the one that asks for the least
  const move = fits.sort((a, b) => needsOf(a).length - needsOf(b).length)[0]
  if (!move) {
    if (now?.toLowerCase() === wanted) throw new BadInput(`The issue is in the state "${now}" already.`)
    const names = [...new Set(moves.flatMap((one) => wordOf(one.to) ?? []))]
    throw new BadInput(`From the state "${now}", nobody can move this issue to "${String(input.to)}". ${names.length === 0 ? 'Its workflow leads nowhere from here, or the account may not move it.' : `It can go to: ${names.map((one) => `"${one}"`).join(', ')}.`}`)
  }
  const metas = move.fields ?? {}
  const more: JsonObject = { ...(isObject(input.more) ? input.more : {}), ...(isText(input.resolution) && { resolution: input.resolution }) }
  const fields = await ownFields(way, metas, more, { ask })
  allIsThere(metas, fields, `The way to "${wordOf(move.to) ?? move.name}"`)
  return { move: { transition: { id: move.id }, ...(Object.keys(fields).length > 0 && { fields }), properties: marked(attemptsIn(issue.properties), run) } }
}

// ── Files, people and projects ───────────────────────────────────────────────────────

/** Jira does not say to which issue a file belongs, so a connection that is held to some projects has to be told. */
async function fileIn(parts: Held & Pick<FunctionParts, 'input'>): Promise<string> {
  const { input } = parts
  const file = numberIn(input, 'file', 'a file')
  if (input.issue === undefined && keptTo(parts) === null) return file
  if (input.issue === undefined) throw new KeptClosed('This connection works only in the projects that its setting "projects" names. Say in "issue" to which issue the file belongs.')
  const { fields } = await get<Issue>(parts, '/issue/{issue}', { issue: issueIn(input) }, { fields: 'project,attachment' })
  placed(parts, fields)
  if (!(fields.attachment as Array<{ id: Json }> | undefined ?? []).some(({ id }) => String(id) === file)) throw new BadInput(`The issue ${String(input.issue)} has no file ${file}.`)
  return file
}
const readFile = (way: Way): AppFunction => async (parts) => {
  const { ask, keep } = parts
  const file = await fileIn(parts)
  const { value } = await ask({ method: 'GET', path: '/attachment/{file}' }, { file })
  const { filename, mimeType, size, content } = value as { filename: string; mimeType?: string; size: number; content: string }
  inAnswer(filename, 'the name of the file')
  fits(size)
  const how = { asFile: MOST_OF_A_FILE, goesOn: () => ({ name: filename, ...(mimeType !== undefined && { type: mimeType }) }) }
  const { file: came } = way.isCloud
    ? await ask({ method: 'GET', path: '/attachment/content/{file}', query: { redirect: false } }, { file }, how)
    : await ask({ method: 'GET', at: 'site', path: '/' }, {}, { ...how, link: content })
  return { file, name: filename, content: keep(came!) }
}
/** The same file by its name and its size, and younger than the attempt. */
const addedFile: AppFunction = async ({ input, run, ask, file }) => {
  const { name, size } = file(input.file)
  const { value } = await ask({ method: 'GET', path: '/issue/{issue}', query: { fields: 'attachment' } }, { issue: issueIn(input) })
  const from = Date.parse(attemptAt(run)) - CLOCKS_MS
  const files = (value as unknown as Issue).fields.attachment as Array<{ id: string; filename: string; size: number; created: string }>
  return { found: files.filter((one) => isFileNamed(one.filename, name) && one.size === size && Date.parse(one.created) >= from).slice(-1).map(({ id }) => ({ file: textOrNull(id) })) }
}
const addFile: AppFunction = async (parts) => {
  const { input, ask } = parts
  const issue = await opened(parts, issueIn(input))
  // without the header Jira takes it for a page that somebody else has made the browser send
  const { value } = await ask({ method: 'POST', path: '/issue/{issue}/attachments', headers: { 'X-Atlassian-Token': 'no-check' }, as: 'multipart', body: { file: { file: '${input.file}' } } }, { issue, file: input.file! })
  return { file: textOrNull((value as unknown as Array<{ id: string }>)[0]!.id) }
}
const removeFile: AppFunction = async (parts) => { await send(parts, 'DELETE', '/attachment/{file}', { file: await fileIn(parts) }); return {} }
const deleteIssue: AppFunction = async (parts) => { await send(parts, 'DELETE', '/issue/{issue}', { issue: await opened(parts, issueIn(parts.input)) }); return {} }
const removeComment: AppFunction = async (parts) => {
  await send(parts, 'DELETE', '/issue/{issue}/comment/{comment}', { issue: await opened(parts, issueIn(parts.input)), comment: numberIn(parts.input, 'comment', 'a comment') })
  return {}
}
const goneFile: AppFunction = async ({ input, ask }) => {
  try {
    await ask({ method: 'GET', path: '/attachment/{file}' }, { file: numberIn(input, 'file', 'a file') })
    return { found: [] }
  } catch (error) {
    if (isNotThere(error)) return { found: [{}] }
    throw error
  }
}

const findPeople = (way: Way): AppFunction => async ({ input: { words }, limit, ask }) => {
  if (!isText(words)) throw new BadInput('Give a name or a mail address to look for.')
  const all = await peopleBy(way, words.trim(), { ask }, limit + 1)
  return { people: all.map((one) => ({ person: textOrNull(one[way.person]), name: (one.displayName ?? '') as Json, mail: isText(one.emailAddress) ? one.emailAddress : null })) }
}

/** What a company has set up. Types and states can be other ones in each project, and without one they are those of all. */
const offeredBy = (way: Way): ChoicesOf => ({
  project: async (parts) => (await projectsOf(way, parts, null, MOST_CHOICES)).map(({ key, name }) => ({ value: key, title: name })),
  async kind(parts) {
    const project = mayBeWithin(parts, 'project')
    return eachOnce(project === null ? ((await parts.ask({ method: 'GET', path: '/issuetype' })).value as unknown as Array<{ name: string }>).map(({ name }) => ({ name })) : (await kindsIn(parts, project)).map(({ name }) => ({ name })))
  },
  async state(parts) {
    const project = mayBeWithin(parts, 'project')
    const states = project === null ? ((await parts.ask({ method: 'GET', path: '/status' })).value as unknown as Array<{ name: string }>) : (await kindsIn(parts, project)).flatMap(({ statuses }) => statuses)
    return eachOnce(states.map(({ name }) => ({ name })))
  },
  // the newer list in pages wants the right to manage Jira, to read these names
  priority: async ({ ask }) => eachOnce(((await ask({ method: 'GET', path: '/priority' })).value as unknown as Array<{ name: string }>).map(({ name }) => ({ name }))),
  async component(parts) {
    const { value } = await parts.ask({ method: 'GET', path: '/project/{project}/components' }, { project: within(parts, withinOne(parts, 'project')) })
    return eachOnce((value as unknown as Array<{ name: string }>).map(({ name }) => ({ name })))
  },
  // only the cloud can say which there are
  ...(way.isCloud && { label: async (parts) => eachOnce((await eachPage<string>(parts, '/label', {}, {}, { most: MOST_CHOICES, page: 100 })).map((name) => ({ name }))) }),
  ...PROJECT_CHOICES(way), ...BOARD_CHOICES, ...LINK_CHOICES,
})

// ── What has happened ─────────────────────────────────────────────────────────────

/** The time in which something happened, for the search. It is a minute wider on both sides, and each entry is held against the exact one. */
const inTime = (field: 'created' | 'updated', { run, now }: Pick<FunctionParts, 'run' | 'now'>): string => {
  const ago = (at: string, more: number) => Math.ceil((now().getTime() - Date.parse(at)) / 60_000) + more
  const end = ago(run.until!, -2)
  // a change moves "updated", so one that came later hides nothing
  return `${field} >= "-${Math.max(1, ago(run.since!, 1))}m"${field === 'created' && end > 0 ? ` AND created <= "-${end}m"` : ''}`
}
const chosenBy = ({ input, ...parts }: Held & Pick<FunctionParts, 'input'>): string => `${keptWhere(parts).map((one) => `${one} AND `).join('')}${isText(input.project) ? `project = ${quoted(input.project)} AND ` : ''}${isText(input.kind) ? `issuetype = ${quoted(input.kind)} AND ` : ''}`

const OWN_ACCOUNT = 'the number of our own account'
/** What this connection has done itself would start work that does the same again. Who it is matters only when there is something new. */
async function byOthers(way: Way, { input, ask }: Pick<FunctionParts, 'input' | 'ask'>): Promise<(author: Json | undefined) => boolean> {
  if (input.alsoOwn === true) return () => true
  const { value } = await ask({ method: 'GET', path: '/myself' }, {})
  const me = (value as JsonObject)[way.person]
  return (author) => !isObject(author) || author[way.person] !== inAnswer(me, OWN_ACCOUNT)
}

/** Those of this connection count too until they are read. */
const MOST_MADE = 5_000
const newIssues = (way: Way): AppFunction => async (parts) => {
  const { run, limit } = parts
  const isOther = await byOthers(way, parts)
  const wanted = await wantedOnes(way, { own: [], fields: parts.fields })
  const counting = (all: readonly Issue[]) => all.filter(({ fields: f }) => isInTime(String(f.created), run) && isOther(f.creator))
  const { all, isWhole } = await searched(way, parts, {
    jql: `${chosenBy(parts)}${inTime('created', parts)} ORDER BY created ASC`, fields: [...USUAL, 'creator', ...idsOf(wanted)], most: MOST_MADE,
    isEnough: (seen) => Date.parse(String(seen.at(-1)?.fields.created)) > Date.parse(run.until!) || counting(seen).length > limit,
  })
  return { issues: allOrMore(counting(all).map((one) => issueFrom(way, one, wanted)), isWhole, limit) }
}

const SEEN_CHANGES = 40
/** So many issues that have changed since then are looked at. */
const MOST_CHANGED = 5_000
/** Each change of an issue in this time. The search gives the last ones with it, and the others are read when there are more. */
const changes = (way: Way, pick: (history: History, issue: Issue) => JsonObject[]): AppFunction => async (parts) => {
  const { run, limit } = parts
  const isOther = await byOthers(way, parts)
  const { all, isWhole } = await searched(way, parts, { jql: `${chosenBy(parts)}${inTime('updated', parts)} ORDER BY updated ASC`, fields: ['summary', 'status', 'issuetype', 'project', 'updated'], expand: 'changelog', most: MOST_CHANGED })
  const entries: JsonObject[] = []
  for (const issue of all) {
    const { histories = [], total = 0 } = issue.changelog ?? {}
    const oldest = histories.reduce((least, { created }) => Math.min(least, Date.parse(created)), Infinity)
    const whole = way.isCloud && total > histories.length && histories.length >= SEEN_CHANGES && oldest >= Date.parse(run.since!) ? await historyOf(parts, issue) : histories
    entries.push(...whole.filter(({ created, author }) => isInTime(created, run) && isOther(author)).flatMap((one) => pick(one, issue).map((made) => ({
      issue: issue.key, project: (issue.fields.project as JsonObject).key!, kind: wordOf(issue.fields.issuetype), title: issue.fields.summary ?? '', change: one.id, by: (one.author?.[way.person] ?? null) as Json, byName: (one.author?.displayName ?? null) as Json, at: one.created, ...made,
    }))))
  }
  return { changes: allOrMore(entries, isWhole, limit) }
}
async function historyOf({ ask, run }: Pick<FunctionParts, 'ask' | 'run'>, issue: Issue): Promise<History[]> {
  const all: History[] = []
  for (;;) {
    const { value } = await ask({ method: 'GET', path: '/issue/{issue}/changelog', query: { startAt: all.length, maxResults: 100 } }, { issue: keyOf(issue) })
    const { values, isLast } = value as unknown as { values: History[]; isLast?: boolean }
    all.push(...values)
    if (isLast !== false || values.length === 0) return all.filter(({ created }) => Date.parse(created) >= Date.parse(run.since!))
  }
}
const movedIssues = (way: Way): AppFunction => changes(way, ({ items }) => items.filter(({ field }) => field === 'status').map(({ fromString, toString }) => ({ from: fromString, state: toString })))
const changedIssues = (way: Way): AppFunction => changes(way, ({ items }) => [{ changes: items.map(({ field, fromString, toString }) => ({ field, from: shortened(fromString), to: shortened(toString) })) }])
const MOST_OF_A_CHANGE = 2_000
const shortened = (value: string | null): string | null => (value !== null && value.length > MOST_OF_A_CHANGE ? `${startOf(value, MOST_OF_A_CHANGE)}…` : value)

const newComments = (way: Way): AppFunction => async (parts) => {
  const { run, limit } = parts
  const isOther = await byOthers(way, parts)
  const { all, isWhole } = await searched(way, parts, { jql: `${chosenBy(parts)}${inTime('updated', parts)} ORDER BY updated ASC`, fields: ['summary', 'project', 'issuetype', 'updated'], most: MOST_CHANGED })
  const from = Date.parse(run.since!)
  const entries: JsonObject[] = []
  for (const issue of all) {
    const comments = await commentsOf(parts, keyOf(issue), { most: 5_000, isNewestFirst: true, goesOn: (page) => Date.parse(page.at(-1)!.created) >= from })
    entries.push(...comments.filter(({ created, author }) => isInTime(created, run) && isOther(author)).map((one) => ({ issue: issue.key, project: (issue.fields.project as JsonObject).key!, kind: wordOf(issue.fields.issuetype), title: issue.fields.summary ?? '', ...commentFrom(way, one) })))
  }
  return { comments: allOrMore(entries, isWhole, limit) }
}

const functionsOf = (way: Way): Readonly<Record<string, AppFunction>> => ({
  'find-issues': findIssues(way), 'read-issue': readIssue(way), 'read-comments': readComments(way), 'read-moves': readMoves, 'read-file': readFile(way), 'find-people': findPeople(way),
  'add-file': addFile, 'remove-file': removeFile, 'delete-issue': deleteIssue, 'remove-comment': removeComment,
  'made-issue': madeIssue(way), 'changed-issue': changedNow, 'moved-issue': movedNow, commented, 'gone-issue': goneIssue, 'gone-comment': goneComment, 'added-file': addedFile, 'gone-file': goneFile,
  'new-issues': newIssues(way), 'changed-issues': changedIssues(way), 'moved-issues': movedIssues(way), 'new-comments': newComments(way),
  ...PROJECTS(way), ...BOARDS(way), ...LINKS(way), ...WORK(way), ...MANY(way),
})
const preparesOf = (way: Way): Readonly<Record<string, Prepare>> => ({ 'new-issue': newIssue(way), 'changed-issue': changedIssue(way), 'moved-issue': moved(way), comment: comment(way, false), note: comment(way, true) })

export const [RUN, PREPARE, FIELDS, CHOICES] = [functionsOf(CLOUD_WAY), preparesOf(CLOUD_WAY), fieldReader(CLOUD_WAY), offeredBy(CLOUD_WAY)]
export const [OWN_RUN, OWN_PREPARE, OWN_FIELDS, OWN_CHOICES] = [functionsOf(OWN_WAY), preparesOf(OWN_WAY), fieldReader(OWN_WAY), offeredBy(OWN_WAY)]
const showsOf = (way: Way): AppShows[string] => ({ ...PROJECT_SHOWS(way), ...BOARD_SHOWS(way), ...LINK_SHOWS(way) })
export const [SHOWS, OWN_SHOWS] = [showsOf(CLOUD_WAY), showsOf(OWN_WAY)]
