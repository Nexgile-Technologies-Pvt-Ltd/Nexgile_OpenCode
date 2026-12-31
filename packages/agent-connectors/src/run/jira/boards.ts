/**
 * Boards and sprints of Jira Software: what is planned, what goes into a sprint, its beginning and its end.
 *
 * - Boards, sprints and the backlog: https://developer.atlassian.com/cloud/jira/software/rest/api-group-board/ and /api-group-sprint/ beside it
 * - The issues of a board and of a sprint have lists of their own in the cloud, page by page with a sign, and the older ones end:
 *   https://developer.atlassian.com/cloud/jira/software/rest/api-group-board/#api-rest-software-1-0-board-boardid-issue-get
 * - A data center: https://docs.atlassian.com/jira-software/REST/9.17.0/
 *
 * Jira lets a team have two sprints of one name, and nobody could name one of them later. So a second open one is refused here, and one whose answer got
 * lost is found by its name. A sprint begins once and ends once; what goes into it can go again, and is there once.
 */
import { BadInput, NotReady } from '../../calls/fill.ts'
import { isObject, type Json, type JsonObject } from '../../json.ts'
import { ownQuestion, plainWords, quoted } from '../atlassian.ts'
import { folded, meant, mayBeWithin, nameOrNumber } from '../choices.ts'
import { isNotThere, isText, NOTHING_BEGUN, stillComing, textOrNull } from '../common.ts'
import type { AppFunction, Choice, FunctionParts } from '../index.ts'
import { type AppShows, beforeItGoes, type ShownBefore } from '../shown.ts'
import {
  asTime, CATEGORIES, eachPage, get, getWith, type Held, idsOf, inLines, type Issue, issueFrom, issueIn, isWithin, keptTo, type Many, opened, placedAll, projectIn, refusal, searched, send, stageOf, wantedOnes, type Way, within, wordOf,
} from './shared.ts'

const AGILE = 'agile'
/** "The operation to move at most 50 issues." */
const PORTION = 50

// ── Boards ────────────────────────────────────────────────────────────────────

interface Board { id: number; name: string; type: string; location?: { projectKey?: string; projectName?: string } }
interface Project { key: string; name: string }
/** With all of it when Jira was asked about it, else with what the question has. */
type KnownBoard = Pick<Board, 'id' | 'name'> & Partial<Board>
interface SetUp { columnConfig: { columns: Array<{ name: string; statuses: Array<{ id: string }>; min?: number; max?: number }> }; estimation?: { field?: { fieldId: string; displayName: string } } }
type Given = Held & Pick<FunctionParts, 'input'>

const boardShown = ({ id, name, type, location }: Board): JsonObject => ({ board: String(id), name, kind: type, project: location?.projectKey ?? null, projectName: location?.projectName ?? null })
const projectsOfBoard = (parts: Held, board: string): Promise<Project[]> => eachPage(parts, '/board/{board}/project', { board }, {}, { at: AGILE })
/** A board can show several projects. Whoever looks at it needs one of them, and a sprint belongs to all of them. */
async function isOpenTo(parts: Held, board: string, isChange: boolean): Promise<void> {
  if (keptTo(parts) === null) return
  const all = (await projectsOfBoard(parts, board)).map(({ key }) => key)
  const outside = all.find((key) => !isWithin(parts, key))
  if (outside !== undefined && (isChange || !all.some((key) => isWithin(parts, key)))) within(parts, outside)
}
/** By its number, or by its name in any letters. */
async function boardIn(parts: Held, value: Json | undefined, isChange = false): Promise<Board> {
  if (!isText(value)) throw new BadInput('Say in "board" which board it is, by its name or its number.')
  const wanted = value.trim()
  const found = /^\d+$/.test(wanted) ? await get<Board>(parts, '/board/{board}', { board: wanted }, {}, { at: AGILE }) : await named(parts, wanted)
  await isOpenTo(parts, String(found.id), isChange)
  return found
}
/** For a question about a board. Its number is enough, as Jira says itself when there is no such board or when it has no sprints. Only a connection that is held to some projects looks first which ones the board shows. */
const boardAt = async (parts: Held, value: Json | undefined, isChange = false): Promise<KnownBoard> =>
  isText(value) && /^\d+$/.test(value.trim()) && keptTo(parts) === null ? { id: Number(value), name: value.trim() } : boardIn(parts, value, isChange)
async function named(parts: Held, name: string): Promise<Board> {
  // Jira gives those that have these words in their name
  const all = await eachPage<Board>(parts, '/board', {}, { name }, { at: AGILE })
  if (all.length === 0) throw new BadInput(`Jira has no board "${name}", or the account of the connection may not see it.`)
  return numbered(meant(all.map((one) => ({ ...one, id: textOrNull(one.id) })), name, 'boards', 'Jira'))
}
const numbered = <T extends { id: string }>(one: T): Omit<T, 'id'> & { id: number } => ({ ...one, id: Number(one.id) })
async function boardsOf(parts: Held, { project, words, kind }: { project?: string; words?: string; kind?: Json }, most = Number.POSITIVE_INFINITY): Promise<Board[]> {
  const kept = keptTo(parts)
  const projects = project !== undefined ? [within(parts, project)] : kept === null ? [undefined] : [...kept]
  const all: Board[] = []
  for (const projectKeyOrId of projects) all.push(...(await eachPage<Board>(parts, '/board', {}, { projectKeyOrId, name: words, type: kind }, { at: AGILE, most })).filter(({ id }) => !all.some((one) => one.id === id)))
  return all
}
const listBoards: AppFunction = async (parts) => {
  const { input } = parts
  const all = await boardsOf(parts, { ...(input.project !== undefined && { project: projectIn(input) }), ...(isText(input.words) && { words: input.words.trim() }), kind: input.kind }, parts.limit + 1)
  return { boards: all.map(boardShown) }
}
const setUpOf = (parts: Held, { id }: Pick<Board, 'id'>): Promise<SetUp> => get(parts, '/board/{board}/configuration', { board: String(id) }, {}, { at: AGILE })
/** "The last column with statuses mapped to it is treated as the Done column." */
const doneIn = ({ columnConfig: { columns } }: SetUp): ReadonlySet<string> => new Set(columns.findLast(({ statuses }) => statuses.length > 0)?.statuses.map(({ id }) => String(id)))
const pointsIn = ({ estimation }: SetUp): string | null => estimation?.field?.fieldId ?? null
const readBoard: AppFunction = async (parts) => {
  const board = await boardIn(parts, parts.input.board)
  const setUp = await setUpOf(parts, board)
  const names = new Map((await get<Array<{ id: string; name: string }>>(parts, '/status')).map(({ id, name }) => [String(id), name]))
  return {
    ...boardShown(board), projects: (await projectsOfBoard(parts, String(board.id))).filter(({ key }) => isWithin(parts, key)).map(({ key, name }) => ({ project: key, name })),
    columns: setUp.columnConfig.columns.map((one) => ({ column: one.name, states: one.statuses.map(({ id }) => names.get(String(id)) ?? String(id)), least: one.min ?? null, most: one.max ?? null })),
    points: setUp.estimation?.field?.displayName ?? null,
  }
}

// ── Sprints ───────────────────────────────────────────────────────────────────

interface Sprint { id: number; name: string; state: string; goal?: string; startDate?: string; endDate?: string; completeDate?: string; originBoardId?: number }
const STATES: Readonly<Record<string, string>> = { planned: 'future', running: 'active', closed: 'closed' }
const stateOf = ({ state }: Sprint): string => Object.entries(STATES).find(([, theirs]) => theirs === state)?.[0] ?? state
const sprintShown = (one: Sprint): JsonObject => ({
  sprint: String(one.id), name: one.name, goal: isText(one.goal) ? one.goal : null, state: stateOf(one), startsAt: asTime(one.startDate), endsAt: asTime(one.endDate), closedAt: asTime(one.completeDate), board: one.originBoardId === undefined ? null : String(one.originBoardId),
})
async function sprintsOf(parts: Held, { id, name, type }: KnownBoard, states?: readonly string[], most?: number): Promise<Sprint[]> {
  if (type === 'kanban') throw new BadInput(`The board "${name}" is one without sprints.`)
  return eachPage(parts, '/board/{board}/sprint', { board: String(id) }, { state: states?.map((one) => STATES[one] ?? one).join(',') }, { at: AGILE, ...(most !== undefined && { most }) })
}
const sprintAt = (parts: Held, sprint: string): Promise<Sprint> => get(parts, '/sprint/{sprint}', { sprint }, {}, { at: AGILE })
/** By its number, or by its name when the board stands beside it. An open one comes before a closed one of the same name. */
async function sprintIn(parts: Given, { field = 'sprint', isChange = false }: { field?: string; isChange?: boolean } = {}): Promise<Sprint> {
  const { [field]: value, board } = parts.input
  if (!isText(value)) throw new BadInput(`Say in "${field}" which sprint it is, by its name or its number.`)
  const wanted = value.trim()
  if (/^\d+$/.test(wanted)) {
    const found = await sprintAt(parts, wanted)
    if (found.originBoardId !== undefined) await isOpenTo(parts, String(found.originBoardId), isChange)
    return found
  }
  if (!isText(board)) throw new BadInput(`Say in "board" on which board the sprint "${wanted}" is, or give its number.`)
  const on = await boardIn(parts, board, isChange)
  const open = await sprintsOf(parts, on, ['running', 'planned'])
  const all = open.some(({ name }) => folded(name) === folded(wanted)) ? open : [...open, ...(await sprintsOf(parts, on, ['closed']))]
  return numbered(meant(all.map((one) => ({ ...one, id: textOrNull(one.id) })), wanted, `sprints of the board "${on.name}"`, 'Jira'))
}
const listSprints: AppFunction = async (parts) => {
  const { input, limit } = parts
  const [board, states] = [await boardAt(parts, input.board), Array.isArray(input.state) && input.state.length > 0 ? (input.state as string[]) : undefined]
  return { sprints: (await sprintsOf(parts, board, states, limit + 1)).map(sprintShown) }
}

/** The issues of a board or a sprint, in the order that people have given them. */
async function issuesAt(way: Way, parts: Held, path: string, values: JsonObject, { fields, jql, most = Number.POSITIVE_INFINITY }: { fields: readonly string[]; jql?: string; most?: number }): Promise<Issue[]> {
  const query = { fields: fields.join(','), jql }
  if (!way.isCloud) return eachPage(parts, path, values, query, { at: AGILE, name: 'issues', most, page: 100 })
  const all: Issue[] = []
  for (let nextPageToken: string | undefined; ;) {
    const page = await get<{ issues: Issue[]; isLast?: boolean; nextPageToken?: string }>(parts, path, values, { ...query, maxResults: 100, nextPageToken }, { at: 'software' })
    all.push(...page.issues)
    if (!isText(page.nextPageToken) || all.length >= most) return all
    if (page.nextPageToken === nextPageToken) throw new TypeError('the same page again')
    nextPageToken = page.nextPageToken
  }
}
const OF_A_PLAN = ['summary', 'issuetype', 'status', 'priority', 'assignee', 'labels', 'parent', 'duedate', 'project']
const numberOf = (value: Json | undefined): number | null => (typeof value === 'number' ? value : null)
const inPlan = (way: Way, points: string | null, { key, fields: f }: Issue): JsonObject => ({
  issue: key, title: f.summary ?? '', kind: wordOf(f.issuetype), state: wordOf(f.status), stage: stageOf(f.status), assignee: isObject(f.assignee) ? ((f.assignee[way.person] ?? null) as Json) : null, assigneeName: isObject(f.assignee) ? ((f.assignee.displayName ?? null) as Json) : null,
  points: points === null ? null : numberOf(f[points]),
})
const isPart = ({ fields: { issuetype } }: Issue): boolean => isObject(issuetype) && issuetype.subtask === true
const onlySeen = (parts: Held, all: readonly Issue[]): Issue[] => all.filter(({ fields }) => isWithin(parts, String((fields.project as JsonObject).key)))

const PLACES: Readonly<Record<string, string>> = { all: '/board/{board}/issue', backlog: '/board/{board}/backlog' }
const findOnBoard = (way: Way): AppFunction => async (parts) => {
  const { input, limit } = parts
  const { where = 'all', words, jql, stage, kind } = input
  if ((where === 'sprint') !== isText(input.sprint)) throw new BadInput('"sprint" stands beside where: "sprint", and names the one whose issues are wanted.')
  const board = await boardAt(parts, input.board)
  const sprint = where === 'sprint' ? await sprintIn({ ...parts, input: { ...input, board: textOrNull(board.id) } }) : null
  const own = isText(jql) ? ownQuestion(jql, 'jql') : null
  const asked = [...(isText(words) ? [`text ~ ${quoted(plainWords(words))}`] : []), ...(isText(stage) ? [`statusCategory = ${CATEGORIES[stage]}`] : []), ...(isText(kind) ? [`issuetype = ${quoted(kind)}`] : []), ...(own && own.where !== '' ? [`(${own.where})`] : [])].join(' AND ')
  // without an order of its own the list stands as people have put it
  const question = `${asked}${own?.order && /order\s+by/i.test(String(jql)) ? ` ${own.order}` : ''}`.trim()
  const [points, wanted] = [pointsIn(await setUpOf(parts, board)), await wantedOnes(way, parts)]
  const path = sprint === null ? PLACES[String(where)]! : '/sprint/{sprint}/issue'
  const all = await issuesAt(way, parts, path, sprint === null ? { board: textOrNull(board.id) } : { sprint: textOrNull(sprint.id) }, { fields: [...OF_A_PLAN, 'sprint', 'flagged', 'resolution', 'created', 'updated', ...(points === null ? [] : [points]), ...idsOf(wanted)], ...(question !== '' && { jql: question }), most: limit + 1 })
  return { issues: onlySeen(parts, all).map((one) => ({ ...inPlan(way, points, one), ...ofPlan(way, one, wanted) })) }
}
/** What else counts when somebody plans. */
function ofPlan(way: Way, one: Issue, wanted: Parameters<typeof issueFrom>[2]): JsonObject {
  const { priority = null, labels = [], due = null, parent = null, more } = issueFrom(way, one, wanted)
  const { sprint, flagged } = one.fields
  return { priority, labels, due, parent: parent!, sprint: wordOf(sprint), isFlagged: flagged === true || (Array.isArray(flagged) && flagged.length > 0), more: more! }
}

const added = (all: ReadonlyArray<number | null>): number => all.reduce<number>((sum, one) => sum + (one ?? 0), 0)
/** A sprint with its issues, and which of them are done for its board. */
async function wholeSprint(way: Way, parts: Held, sprint: Sprint): Promise<{ issues: Issue[]; points: string | null; isDone(one: Issue): boolean }> {
  const setUp = sprint.originBoardId === undefined ? null : await setUpOf(parts, { id: sprint.originBoardId })
  const points = setUp === null ? null : pointsIn(setUp)
  const issues = await issuesAt(way, parts, '/sprint/{sprint}/issue', { sprint: textOrNull(sprint.id) }, { fields: [...OF_A_PLAN, ...(points === null ? [] : [points])] })
  const done = setUp === null ? null : doneIn(setUp)
  return { issues, points, isDone: ({ fields: { status } }) => (done === null || done.size === 0 ? stageOf(status) === 'done' : done.has(String((status as JsonObject).id))) }
}
const readSprint = (way: Way): AppFunction => async (parts) => {
  const sprint = await sprintIn(parts)
  const { issues: every, points, isDone } = await wholeSprint(way, parts, sprint)
  const issues = onlySeen(parts, every)
  const [shown, done] = [issues.map((one) => ({ ...inPlan(way, points, one), isDone: isDone(one) })), issues.filter(isDone)]
  const pointsOf = (all: readonly Issue[]) => (points === null ? null : added(all.map(({ fields }) => numberOf(fields[points]))))
  return { ...sprintShown(sprint), counts: { all: issues.length, done: done.length, open: issues.length - done.length, points: pointsOf(issues), pointsDone: pointsOf(done) }, issues: shown }
}

// ── Changes of a sprint ───────────────────────────────────────────────────────

const isSame = (one: string, other: string): boolean => one.trim().toLowerCase() === other.trim().toLowerCase()
function daysAreRight(startsAt: Json | undefined, endsAt: Json | undefined): void {
  if (isText(startsAt) && isText(endsAt) && Date.parse(endsAt) <= Date.parse(startsAt)) throw new BadInput('"endsAt" has to come after "startsAt".')
}
const sprintData = ({ name, goal, startsAt, endsAt }: JsonObject): JsonObject => ({ ...(isText(name) && { name: name.trim() }), ...(goal !== undefined && { goal: goal ?? '' }), ...(startsAt !== undefined && { startDate: startsAt }), ...(endsAt !== undefined && { endDate: endsAt }) })
const openOnes = (parts: Held, board: KnownBoard, name: string): Promise<Sprint[]> => sprintsOf(parts, board, ['running', 'planned']).then((all) => all.filter((one) => isSame(one.name, name)))
const makeSprint: AppFunction = async (parts) => {
  const { input, known, writeDown, now } = parts
  daysAreRight(input.startsAt, input.endsAt)
  const board = await boardAt(parts, input.board, true)
  const [there] = await openOnes(parts, board, String(input.name))
  if (there) throw new BadInput(`The board "${board.name}" has a sprint "${there.name}" already, with the number ${there.id}.`)
  if (known === null) await writeDown({ board: textOrNull(board.id), begunAt: now().toISOString() })
  const { value } = await send(parts, 'POST', '/sprint', {}, { ...sprintData(input), originBoardId: board.id }, { at: AGILE })
  return sprintShown(value as unknown as Sprint)
}
/** There was no open one of this name before, so one that is there now is ours. */
const madeSprint: AppFunction = async (parts) => {
  const { input, known, now } = parts
  if (!isText(known?.board)) return NOTHING_BEGUN
  const [found] = await openOnes(parts, await boardAt(parts, known.board), String(input.name))
  if (!found && stillComing(now(), known.begunAt) > 0) throw new NotReady('No answer came from Jira, and the sprint may still come.')
  return { found: found ? [sprintShown(found)] : [] }
}
const putSprint = async (parts: FunctionParts, { id }: Sprint, data: JsonObject, mayRepeat = true): Promise<Sprint> => (await send(parts, 'POST', '/sprint/{sprint}', { sprint: String(id) }, data, { at: AGILE, ...(mayRepeat && { mayRepeat: true }) })).value as unknown as Sprint
/** The number is written down: it can have another name afterwards. */
const sameSprint = (parts: FunctionParts, isChange = true): Promise<Sprint> => sprintIn(isText(parts.known?.sprint) ? { ...parts, input: { ...parts.input, sprint: parts.known.sprint } } : parts, { isChange })
const changeSprint: AppFunction = async (parts) => {
  const { input, known, writeDown } = parts
  const data = sprintData(input)
  if (Object.keys(data).length === 0) throw new BadInput('Say what to change: nothing here does.')
  const sprint = await sameSprint(parts)
  if (sprint.state === 'closed' && (data.startDate !== undefined || data.endDate !== undefined)) throw new BadInput(`The sprint "${sprint.name}" is closed. Only its name and its goal can still change.`)
  daysAreRight(input.startsAt === undefined ? sprint.startDate : input.startsAt, input.endsAt === undefined ? sprint.endDate : input.endsAt)
  const before = known !== null && isObject(known.before) ? known.before : sprintShown(sprint)
  if (known === null) await writeDown({ sprint: textOrNull(sprint.id), before }, 'before')
  return { ...sprintShown(await putSprint(parts, sprint, data)), before }
}
/** The same change is the same sprint, so it goes again at once when the sprint is not as it should be. */
const changedSprint: AppFunction = async (parts) => {
  const { input, known } = parts
  if (!isText(known?.sprint) || !isObject(known.before)) return NOTHING_BEGUN
  const [sprint, data] = [await sprintAt(parts, known.sprint), sprintData(input)]
  const isSo = Object.entries(data).every(([name, value]) => { const there = sprint[name as keyof Sprint] ?? ''; return name.endsWith('Date') ? asTime(String(there)) === asTime(String(value)) : there === value })
  return isSo ? { found: [{ ...sprintShown(sprint), before: known.before }] } : NOTHING_BEGUN
}
const mustBe = (sprint: Sprint, state: 'planned' | 'running', what: string): void => {
  if (stateOf(sprint) !== state) throw new BadInput(`The sprint "${sprint.name}" is ${stateOf(sprint) === 'planned' ? 'not begun yet' : stateOf(sprint) === 'running' ? 'running already' : 'closed'}. ${what}`)
}
const startSprint: AppFunction = async (parts) => {
  const { input, known, writeDown, now } = parts
  const sprint = await sameSprint(parts)
  if (known !== null && sprint.state === 'active') return sprintShown(sprint)
  mustBe(sprint, 'planned', 'Only one that has not begun can begin.')
  const [startDate, endDate] = [isText(input.startsAt) ? input.startsAt : (sprint.startDate ?? now().toISOString()), isText(input.endsAt) ? input.endsAt : sprint.endDate]
  if (endDate === undefined) throw new BadInput('The sprint has no end yet. Say in "endsAt" when it is over.')
  daysAreRight(startDate, endDate)
  if (known === null) await writeDown({ sprint: textOrNull(sprint.id) })
  return sprintShown(await putSprint(parts, sprint, { state: 'active', startDate, endDate }, false))
}
const startedSprint: AppFunction = async (parts) => {
  if (!isText(parts.known?.sprint)) return NOTHING_BEGUN
  const sprint = await sprintAt(parts, parts.known.sprint)
  return sprint.state === 'future' ? { found: [], goesOn: true } : { found: [sprintShown(sprint)] }
}
const deleteSprint: AppFunction = async (parts) => {
  const sprint = await sameSprint(parts)
  mustBe(sprint, 'planned', 'Only one that has not begun can be deleted here: what people did in the others would be lost.')
  if (parts.known === null) await parts.writeDown({ sprint: textOrNull(sprint.id) })
  await send(parts, 'DELETE', '/sprint/{sprint}', { sprint: textOrNull(sprint.id) }, undefined, { at: AGILE })
  return {}
}
const goneSprint: AppFunction = async (parts) => {
  if (!isText(parts.known?.sprint)) return NOTHING_BEGUN
  try {
    await sprintAt(parts, parts.known.sprint)
    return { found: [], goesOn: true }
  } catch (error) {
    if (isNotThere(error)) return { found: [{}] }
    throw error
  }
}

// ── The end of a sprint ───────────────────────────────────────────────────────

const BACKLOG = 'backlog'
async function nextIn(parts: Given, sprint: Sprint): Promise<Sprint | null> {
  const { openTo } = parts.input
  if (!isText(openTo)) throw new BadInput('Say in "openTo" where the issues go that are not done: "backlog", or the next sprint.')
  if (isSame(openTo, BACKLOG)) return null
  const board = parts.input.board ?? (sprint.originBoardId === undefined ? undefined : String(sprint.originBoardId))
  const next = await sprintIn({ ...parts, input: { ...parts.input, ...(board !== undefined && { board }) } }, { field: 'openTo', isChange: true })
  if (next.id === sprint.id) throw new BadInput('What is open cannot go into the sprint that ends.')
  if (next.state === 'closed') throw new BadInput(`The sprint "${next.name}" is closed. Take one that is still open.`)
  return next
}
interface AtTheEnd { sprint: Sprint; next: Sprint | null; issues: JsonObject[] }
async function endOf(way: Way, parts: Given): Promise<AtTheEnd> {
  const sprint = await sprintIn(parts, { isChange: true })
  mustBe(sprint, 'running', 'Only one that is running can be closed, and one that is closed cannot be opened again.')
  const next = await nextIn(parts, sprint)
  const { issues, isDone } = await wholeSprint(way, parts, sprint)
  // a part goes where its issue goes
  return { sprint, next, issues: issues.map((one) => ({ issue: one.key, title: one.fields.summary ?? '', state: wordOf(one.fields.status), isDone: isDone(one), isPart: isPart(one) })) }
}
/** Fifty at once. When Jira says no to them, one at a time, so that only those stay behind that have to. */
async function movedInto(parts: FunctionParts, sprint: number, issues: readonly string[]): Promise<Map<string, string>> {
  const left = new Map<string, string>()
  const into = (some: readonly string[]) => send(parts, 'POST', '/sprint/{sprint}/issue', { sprint: String(sprint) }, { issues: [...some] }, { at: AGILE, mayRepeat: true, takes: [400, 403, 404] })
  for (let at = 0; at < issues.length; at += PORTION) {
    const portion = issues.slice(at, at + PORTION)
    if ((await into(portion)).status < 400) continue
    for (const one of portion) {
      const { status, value } = await into([one])
      if (status >= 400) left.set(one, refusal(value))
    }
  }
  return left
}
const closeSprint = (way: Way): AppFunction => async (parts) => {
  const { known, writeDown, note } = parts
  if (known !== null && isObject(known.made)) return known.made
  let noted: JsonObject
  if (isText(known?.sprint)) noted = known
  else {
    const { sprint, next, issues } = await endOf(way, parts)
    noted = { sprint: textOrNull(sprint.id), next: next === null ? null : next.id, nextName: next?.name ?? null, issues }
    await writeDown(noted, 'before')
  }
  const [issues, nextId] = [noted.issues as Array<JsonObject & { issue: string; isDone: boolean; isPart: boolean }>, noted.next as number | null]
  let sprint = await sprintAt(parts, String(noted.sprint))
  if (sprint.state !== 'closed') sprint = await putSprint(parts, sprint, { state: 'closed' }, false)
  const open = issues.filter((one) => !one.isDone && !one.isPart).map(({ issue }) => issue)
  // without another sprint they are in the backlog as soon as this one is over
  const left = nextId === null ? new Map<string, string>() : await movedInto(parts, nextId, open)
  if (left.size > 0) note(`${left.size} of ${open.length} open issues did not go into "${String(noted.nextName)}" and are in the backlog. "reason" says why.`)
  const became = ({ issue, isDone }: (typeof issues)[number]) => (isDone ? 'done' : nextId === null || left.has(issue) ? BACKLOG : 'moved')
  const all = issues.map((one) => ({ issue: one.issue, title: one.title!, state: one.state!, became: became(one), reason: left.get(one.issue) ?? null }))
  const count = (what: string) => all.filter((one) => one.became === what).length
  const made = { ...sprintShown(sprint), openTo: nextId === null ? null : noted.nextName!, done: count('done'), moved: count('moved'), toBacklog: count(BACKLOG), issues: all }
  await writeDown({ ...noted, made }, 'before')
  return made
}
/** Its end has two steps, and both can go again. */
const closedSprint: AppFunction = async (parts) => {
  const { known } = parts
  return known !== null && isObject(known.made) && (await sprintAt(parts, String(known.sprint))).state === 'closed' ? { found: [known.made] } : NOTHING_BEGUN
}

// ── What is in it ─────────────────────────────────────────────────────────────

function issuesIn({ issues }: JsonObject): string[] {
  const all = [...new Set((issues as string[]).map((issue) => issueIn({ issue }).toUpperCase()))]
  if (all.length === 0) throw new BadInput('"issues" is empty.')
  return all
}
async function rankIn(parts: Given): Promise<JsonObject> {
  const { before, after } = parts.input
  if (before !== undefined && after !== undefined) throw new BadInput('Write "before" or "after", not both.')
  return { ...(before !== undefined && { rankBeforeIssue: await opened(parts, issueIn(parts.input, 'before')) }), ...(after !== undefined && { rankAfterIssue: await opened(parts, issueIn(parts.input, 'after')) }) }
}
const moveToSprint = (way: Way): AppFunction => async (parts) => {
  const issues = issuesIn(parts.input)
  const sprint = await sprintIn(parts, { isChange: true })
  if (sprint.state === 'closed') throw new BadInput(`The sprint "${sprint.name}" is closed, and nothing can go into it any more.`)
  await placedAll(way, parts, issues)
  const rank = await rankIn(parts)
  if (parts.known === null) await parts.writeDown({ sprint: textOrNull(sprint.id), name: sprint.name })
  await send(parts, 'POST', '/sprint/{sprint}/issue', { sprint: textOrNull(sprint.id) }, { issues, ...rank }, { at: AGILE, mayRepeat: true })
  return { sprint: textOrNull(sprint.id), name: sprint.name, issues }
}
const moveToBacklog = (way: Way): AppFunction => async (parts) => {
  const issues = issuesIn(parts.input)
  await placedAll(way, parts, issues)
  if (parts.known === null) await parts.writeDown({ isBegun: true })
  await send(parts, 'POST', '/backlog/issue', {}, { issues }, { at: AGILE, mayRepeat: true })
  return { issues }
}

const among = (issues: readonly string[]): string => `issuekey IN (${issues.map(quoted).join(', ')})`
/** Moving them twice is moving them once. In which order they stand nobody can ask, so with "before" or "after" it goes again. */
const movedToSprint = (way: Way): AppFunction => async (parts) => {
  const { input, known } = parts
  if (!isText(known?.sprint) || input.before !== undefined || input.after !== undefined) return NOTHING_BEGUN
  const issues = issuesIn(input)
  const there = await issuesAt(way, parts, '/sprint/{sprint}/issue', { sprint: known.sprint }, { fields: ['project'], jql: among(issues) })
  return there.length === issues.length ? { found: [{ sprint: known.sprint, name: known.name!, issues }] } : NOTHING_BEGUN
}
/** The field in which an issue of the cloud says all the sprints that it was in: https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issue-fields/ */
const SPRINT_FIELD = 'com.pyxis.greenhopper.jira:gh-sprint'
const movedToBacklog = (way: Way): AppFunction => async (parts) => {
  if (parts.known === null) return NOTHING_BEGUN
  const issues = issuesIn(parts.input)
  // the search of the cloud is behind, and would say for a while that they are still in the sprint. This says what is so now, for up to 100 at once
  if (way.isCloud) {
    const field = (await get<Array<{ id: string; schema?: { custom?: string } }>>(parts, '/field')).find(({ schema }) => schema?.custom === SPRINT_FIELD)?.id
    if (field === undefined) return NOTHING_BEGUN
    const { value } = await parts.ask({ method: 'POST', path: '/issue/bulkfetch', body: { issueIdsOrKeys: '${input.issues}', fields: [field] } }, { issues })
    const there = (value as unknown as { issues: Issue[] }).issues
    const isPlanned = ({ fields }: Issue) => Array.isArray(fields[field]) && (fields[field] as JsonObject[]).some(({ state }) => state === 'active' || state === 'future')
    return there.length === issues.length && !there.some(isPlanned) ? { found: [{ issues }] } : NOTHING_BEGUN
  }
  const { all } = await searched(way, parts, { jql: `${among(issues)} AND (sprint IN openSprints() OR sprint IN futureSprints())`, fields: ['project'], most: 1 })
  return all.length === 0 ? { found: [{ issues }] } : NOTHING_BEGUN
}

// ── What a person sees before a yes ───────────────────────────────────────────

const boardOf = async (parts: Held, { originBoardId }: Sprint): Promise<Board | undefined> => (originBoardId === undefined ? undefined : get<Board>(parts, '/board/{board}', { board: String(originBoardId) }, {}, { at: AGILE }))
const timesOf = (startsAt: Json | undefined, endsAt: Json | undefined): NonNullable<ShownBefore['facts']> => [...(isText(startsAt) ? [{ kind: 'begins' as const, value: startsAt }] : []), ...(isText(endsAt) ? [{ kind: 'ends' as const, value: endsAt }] : [])]
/**
 * Before a sprint begins, and before one is deleted. Whoever says yes to the start sees which sprints of the board run already. When somebody starts another one
 * between the yes and the start, this answer is no longer the same, so nothing begins and the person is asked again.
 */
const sprintWithIssues = (way: Way, { begins }: { begins: boolean }) => beforeItGoes(async (parts) => {
  const { input } = parts
  const sprint = await sprintIn(parts, { isChange: true })
  mustBe(sprint, 'planned', 'Only one that has not begun can begin or be deleted.')
  const issues = await issuesAt(way, parts, '/sprint/{sprint}/issue', { sprint: textOrNull(sprint.id) }, { fields: ['summary', 'status', 'issuetype', 'project'] })
  const board = await boardOf(parts, sprint)
  const beside = begins && board ? await sprintsOf(parts, board, ['running']) : []
  const facts = [...timesOf(input.startsAt ?? sprint.startDate, input.endsAt ?? sprint.endDate), ...beside.map(({ name }) => ({ kind: 'runs_already' as const, value: name }))]
  return { parts: [{ ...(board && { to: board.name }), title: sprint.name, ...inLines(issues) }], records: issues.length, facts }
})
/** What is not done, and where it goes. */
const sprintAtItsEnd = (way: Way) => beforeItGoes(async (parts) => {
  const { sprint, next, issues } = await endOf(way, parts)
  const open = issues.filter(({ isDone, isPart: part }) => isDone !== true && part !== true)
  const board = await boardOf(parts, sprint)
  const text = open.map(({ issue, title, state }) => `- ${String(issue)} ${String(title)} (${String(state)})`).join('\n')
  return { parts: [{ ...(board && { to: board.name }), title: sprint.name, ...(text !== '' && { text }) }], records: open.length, facts: [{ kind: 'goes_to', value: next?.name ?? 'Backlog' }, ...timesOf(sprint.startDate, sprint.endDate)] }
})

// ── What has happened ─────────────────────────────────────────────────────────

/** Jira does not say when a person has pressed "Start", so each look keeps which sprints were open. */
const sprintChanges: AppFunction = async (parts) => {
  const { input, remembered } = parts
  const board = await boardIn(parts, input.board)
  const open = await sprintsOf(parts, board, ['running', 'planned'])
  const states = Object.fromEntries(open.map(({ id, state }) => [String(id), state]))
  if (!isObject(remembered) || remembered.board !== board.id || !isObject(remembered.states)) return { changes: [], remember: { board: board.id, states } }
  const before = remembered.states as Readonly<Record<string, string>>
  const changeOf = (one: Sprint, change: 'began' | 'ended'): JsonObject => ({ ...sprintShown(one), change, at: parts.now().toISOString() })
  const all: JsonObject[] = open.filter((one) => one.state === 'active' && before[String(one.id)] !== 'active').map((one) => changeOf(one, 'began'))
  for (const [id, state] of Object.entries(before)) {
    if (Object.hasOwn(states, id)) continue
    // it is over, or somebody has deleted it
    const { status, value } = await getWith(parts, '/sprint/{sprint}', { sprint: id }, {}, { at: AGILE, takes: [404] })
    const one = value as unknown as Sprint
    if (status === 404 || one.state !== 'closed') continue
    all.push(...(state === 'active' ? [] : [changeOf(one, 'began')]), changeOf(one, 'ended'))
  }
  const wanted = all.filter(({ change }) => !isText(input.change) || input.change === change)
  // what is too much for one look comes with the next one
  for (const { sprint } of wanted.slice(parts.limit)) states[String(sprint)] = before[String(sprint)] ?? 'future'
  return { changes: wanted.slice(0, parts.limit), remember: { board: board.id, states } }
}

type Within = Held & { within: Readonly<Record<string, string>> }
export const BOARD_CHOICES = {
  board: async (parts: Within): Promise<Choice[]> => {
    const project = mayBeWithin(parts, 'project')
    return nameOrNumber((await boardsOf(parts, project === null ? {} : { project }, 1_000)).map(({ id, name, location }) => ({ id: String(id), name, about: location?.projectKey ?? null })))
  },
  sprint: async (parts: Within): Promise<Choice[]> => nameOrNumber((await sprintsOf(parts, await boardAt(parts, parts.within.board), ['running', 'planned'])).map((one) => ({ id: textOrNull(one.id), name: one.name, about: stateOf(one) }))),
}
export const BOARDS: Many = (way) => ({
  'list-boards': listBoards, 'read-board': readBoard, 'list-sprints': listSprints, 'read-sprint': readSprint(way), 'find-on-board': findOnBoard(way),
  'make-sprint': makeSprint, 'made-sprint': madeSprint, 'change-sprint': changeSprint, 'changed-sprint': changedSprint, 'start-sprint': startSprint, 'started-sprint': startedSprint, 'close-sprint': closeSprint(way), 'closed-sprint': closedSprint, 'delete-sprint': deleteSprint, 'gone-sprint': goneSprint,
  'move-to-sprint': moveToSprint(way), 'moved-to-sprint': movedToSprint(way), 'move-to-backlog': moveToBacklog(way), 'moved-to-backlog': movedToBacklog(way), 'sprint-changes': sprintChanges,
})
export const BOARD_SHOWS = (way: Way): AppShows[string] => ({ 'sprint-that-begins': sprintWithIssues(way, { begins: true }), 'sprint-with-issues': sprintWithIssues(way, { begins: false }), 'sprint-at-its-end': sprintAtItsEnd(way) })
